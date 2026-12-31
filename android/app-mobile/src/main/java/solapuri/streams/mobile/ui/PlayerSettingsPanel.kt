package solapuri.streams.mobile.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.MutableTransitionState
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.unit.dp
import solapuri.streams.core.designsystem.StreamsDimens
import solapuri.streams.core.designsystem.StreamsLineIcons
import solapuri.streams.core.designsystem.StreamsMotion
import solapuri.streams.core.designsystem.StreamsThemeExtras

/**
 * Settings beside the full-screen video, on the right like on TV: the stream keeps playing next to it. A tap on the
 * video, Back or the X closes it.
 */
@Composable
fun PlayerSettingsPanel(onAddPlaylist: () -> Unit, onClose: () -> Unit) {
    val extras = StreamsThemeExtras.current
    val shown = remember { MutableTransitionState(false).apply { targetState = true } }
    val close = { shown.targetState = false }
    LaunchedEffect(shown.isIdle) { if (shown.isIdle && !shown.currentState) onClose() }
    BackHandler(onBack = close)
    Box(Modifier.fillMaxSize().clickable(interactionSource = remember { MutableInteractionSource() }, indication = null, onClickLabel = "Close settings", onClick = close)) {
        AnimatedVisibility(
            shown,
            Modifier.align(Alignment.CenterEnd),
            enter = slideInHorizontally(tween(StreamsMotion.SLOW, easing = StreamsMotion.Standard)) { it } + fadeIn(tween(StreamsMotion.FAST)),
            exit = slideOutHorizontally(tween(StreamsMotion.MEDIUM, easing = StreamsMotion.Standard)) { it } + fadeOut(tween(StreamsMotion.MEDIUM)),
        ) {
            val screen = LocalConfiguration.current.screenWidthDp
            Surface(
                color = extras.surfaces.background.copy(alpha = 0.94f),
                contentColor = extras.text,
                shape = RoundedCornerShape(topStart = StreamsDimens.RadiusSheet, bottomStart = StreamsDimens.RadiusSheet),
                // Taps on the panel stay in the panel.
                modifier = Modifier.width(minOf(420, screen * 9 / 20).coerceAtLeast(320).dp).fillMaxHeight().clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) {},
            ) {
                Column(Modifier.windowInsetsPadding(WindowInsets.displayCutout.only(WindowInsetsSides.End))) {
                    Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp, top = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text("Settings", style = MaterialTheme.typography.titleLarge, modifier = Modifier.weight(1f))
                        BarIconButton(StreamsLineIcons.Close, "Close settings", close)
                    }
                    SettingsScreen(onAddPlaylist = onAddPlaylist, onOpenParental = {})
                }
            }
        }
    }
}
