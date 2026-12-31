package solapuri.streams.feature.catalog

import androidx.compose.animation.core.animateIntOffsetAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import solapuri.streams.core.designsystem.StreamsMotion

/**
 * Multiview's windows: as large as they fit, a shorter last row in the middle. [ids] are the windows in order (the
 * "add a channel" window has an id of its own). A window keeps its picture while others come and go, and glides to
 * its new place.
 */
@Composable
fun MultiGrid(ids: List<Int>, wide: Boolean, gap: Dp, modifier: Modifier = Modifier, window: @Composable (id: Int) -> Unit) {
    BoxWithConstraints(modifier) {
        val columns = MultiScreenState.columns(ids.size, wide)
        val rows = (ids.size + columns - 1) / columns
        val space = with(LocalDensity.current) { gap.roundToPx() }
        val width = (constraints.maxWidth - space * (columns - 1)) / columns
        val height = (constraints.maxHeight - space * (rows - 1)) / rows.coerceAtLeast(1)
        ids.forEachIndexed { i, id ->
            key(id) {
                val row = i / columns
                val inRow = minOf(columns, ids.size - row * columns)
                val indent = (columns - inRow) * (width + space) / 2
                val place by animateIntOffsetAsState(IntOffset(indent + (i % columns) * (width + space), row * (height + space)), tween(StreamsMotion.MEDIUM, easing = StreamsMotion.Standard), label = "window")
                val density = LocalDensity.current
                Box(Modifier.offset { place }.size(with(density) { width.toDp() }, with(density) { height.toDp() })) { window(id) }
            }
        }
    }
}
