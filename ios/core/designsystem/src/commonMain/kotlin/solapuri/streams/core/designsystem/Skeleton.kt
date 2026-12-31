package solapuri.streams.core.designsystem

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.animation.core.withInfiniteAnimationFrameMillis
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay

// Skeleton handoff: a page opens at once with what is already known (the tapped poster glides to its place, the title
// is there), grey shapes stand where the rest will be, and they hand over to the real content when it arrives.

private const val SWEEP_MS = 1_400L

/**
 * Placeholder fill with a soft light passing over it; all placeholders on a screen move together. The light is one
 * prepared gradient that is only shifted, and [alpha] is applied while drawing: a grid full of loading posters must
 * still scroll smoothly.
 */
@Composable
fun Modifier.skeleton(alpha: () -> Float = { 1f }): Modifier {
    val x = StreamsThemeExtras.current
    val phase = remember { mutableFloatStateOf(0f) }
    LaunchedEffect(Unit) { while (true) withInfiniteAnimationFrameMillis { phase.floatValue = (it % SWEEP_MS) / SWEEP_MS.toFloat() } }
    return drawWithCache {
        val width = size.width * 0.8f
        val light = Brush.linearGradient(listOf(x.surfaces.containerMid, x.surfaces.containerHigh, x.surfaces.containerMid), Offset.Zero, Offset(width, size.height * 0.4f))
        onDrawBehind {
            val shift = -width + (size.width + 2 * width) * phase.floatValue
            translate(left = shift) { drawRect(light, topLeft = Offset(-shift, 0f), size = size, alpha = alpha()) }
        }
    }
}

/**
 * Covers its box until [ready]. Nothing in the first moments (a picture already in memory is there at once); a
 * slower one gets the skeleton, which fades away over the content.
 */
@Composable
fun BoxScope.SkeletonCover(ready: Boolean) {
    var slow by remember { mutableStateOf(false) }
    LaunchedEffect(ready) {
        if (!ready) {
            delay(160)
            slow = true
        }
    }
    if (!slow) return // most pictures: no animation is even set up
    val shown = remember { Animatable(0f) }
    LaunchedEffect(ready) { shown.animateTo(if (ready) 0f else 1f, tween(240)) }
    val cover = shown.asState()
    val covered by remember { derivedStateOf { cover.value > 0f || !ready } }
    if (covered) Box(Modifier.matchParentSize().skeleton { cover.value })
}

/** Lines of text still loading; the last one is shorter. */
@Composable
fun SkeletonLines(count: Int, modifier: Modifier = Modifier, height: Dp = 13.dp) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(9.dp)) {
        repeat(count) { i -> Box(Modifier.fillMaxWidth(if (i == count - 1) 0.55f else 1f).height(height).clip(CircleShape).skeleton()) }
    }
}

/** Where the poster was that has just been tapped, for the page it opens. */
object PosterHandoff {
    private var from: Rect? = null
    private var at: kotlin.time.TimeMark? = null

    fun leave(bounds: Rect?) {
        from = bounds
        at = kotlin.time.TimeSource.Monotonic.markNow()
    }

    /** The bounds left just now; null when the page was opened another way (a reminder, the player). */
    fun take(): Rect? = from?.takeIf { (at?.elapsedNow()?.inWholeMilliseconds ?: 700) < 700 }.also { from = null }
}

/** A page's poster starts where the tapped one was ([from], in the window) and glides to its own place. */
@Composable
fun Modifier.posterHandoff(from: Rect?): Modifier {
    if (from == null || from.width <= 0f) return this
    val travelled = remember { Animatable(0f) }
    var own by remember { mutableStateOf<Rect?>(null) }
    LaunchedEffect(own != null) { if (own != null) travelled.animateTo(1f, tween(StreamsMotion.MEDIUM, easing = StreamsMotion.Standard)) }
    return this
        .onGloballyPositioned { if (own == null && it.size.width > 0) own = it.boundsInWindow() }
        .graphicsLayer {
            val left = 1f - travelled.value
            val to = own
            if (to == null) {
                alpha = 0f
            } else if (left > 0f) {
                transformOrigin = TransformOrigin(0f, 0f)
                translationX = (from.left - to.left) * left
                translationY = (from.top - to.top) * left
                scaleX = 1f + (from.width / to.width - 1f) * left
                scaleY = 1f + (from.height / to.height - 1f) * left
            }
        }
}
