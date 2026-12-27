package solapuri.streams.tv.ui

import android.view.KeyEvent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.tv.material3.Button
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import solapuri.streams.core.data.update.AppRelease
import solapuri.streams.core.data.update.UpdateState
import solapuri.streams.core.designsystem.StreamsThemeExtras
import solapuri.streams.feature.catalog.UpdateViewModel
import solapuri.streams.feature.catalog.graphViewModel

/**
 * TV updates: at every opening of the app (and every return to it from the home screen) a newer version is offered
 * in a dialog, before the last channel starts. Cancel keeps the installed version until the next opening.
 */
object TvUpdatePrompt {
    /** Cancel was chosen for this opening of the app. */
    val dismissed = MutableStateFlow(false)

    /** The last channel waits behind the dialog; it starts when the dialog is cancelled. */
    @Volatile
    var channelHeld = false

    /** A new opening of the app (or a return from the home screen): offer the update again. */
    fun reopened(graph: solapuri.streams.core.data.AppGraph) {
        dismissed.value = false
        graph.updater.checkOnOpen()
    }

    /** True while the dialog is (or is about to be) on screen: the last channel must not start over it. */
    fun showing(graph: solapuri.streams.core.data.AppGraph): Boolean = !dismissed.value && graph.updater.state.value.offered != null

    /** Holds the last channel if the dialog is to be shown; true when held. */
    fun holdChannel(graph: solapuri.streams.core.data.AppGraph): Boolean = showing(graph).also { if (it) channelHeld = true }
}

/** The version offered while the dialog is due: on offer, waiting for the install permission, downloading or installing. */
private val UpdateState.offered: AppRelease?
    get() = when (this) {
        is UpdateState.Available -> release
        is UpdateState.Downloading -> release
        is UpdateState.NeedsPermission -> release
        is UpdateState.Installing -> release
        is UpdateState.Failed -> release
        else -> null
    }

/** "New update available": Update now / Cancel, then the download and install progress. */
@Composable
internal fun TvUpdateDialog() {
    val vm = graphViewModel(key = "update") { UpdateViewModel(it) }
    val state by vm.state.collectAsStateWithLifecycle()
    val dismissed by TvUpdatePrompt.dismissed.collectAsStateWithLifecycle()
    val context = LocalContext.current
    // Back from Android's "Install unknown apps" page: continue when it was allowed.
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { vm.resumeIfPermitted() }
    val s = state
    val release = s.offered ?: return
    if (dismissed) return
    val extras = StreamsThemeExtras.current
    val cancel = {
        TvUpdatePrompt.dismissed.value = true
        if (TvUpdatePrompt.channelHeld) {
            TvUpdatePrompt.channelHeld = false
            // The activity's scope: the dialog leaves the screen at once, the channel opening goes on.
            (context as? androidx.activity.ComponentActivity)?.lifecycleScope?.launch { solapuri.streams.core.player.LastChannelStart.start(context) }
        }
    }
    val busy = s is UpdateState.Downloading || s is UpdateState.Installing
    Dialog(onDismissRequest = { if (!busy) cancel() }, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        val first = remember { FocusRequester() }
        LaunchedEffect(busy) { if (!busy) runCatching { first.requestFocus() } }
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(14.dp),
            modifier = Modifier
                .width(520.dp)
                .clip(RoundedCornerShape(16.dp))
                .background(extras.surfaces.containerLow)
                .padding(horizontal = 36.dp, vertical = 30.dp)
                // Back closes the dialog like Cancel (not while the update is being installed).
                .onPreviewKeyEvent { e ->
                    val k = e.nativeKeyEvent
                    if (k.keyCode == KeyEvent.KEYCODE_BACK) {
                        if (k.action == KeyEvent.ACTION_UP && !busy) cancel()
                        true
                    } else {
                        false
                    }
                },
        ) {
            Text("New update available", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold, color = extras.text)
            Text("Version ${release.versionName.substringBefore('-')}", style = MaterialTheme.typography.titleMedium, color = extras.accentText)
            release.notes?.takeIf { it.isNotBlank() }?.let {
                Text(it, style = MaterialTheme.typography.bodyMedium, color = extras.textSecondary, textAlign = TextAlign.Center, maxLines = 4)
            }
            when (s) {
                is UpdateState.Downloading -> {
                    Text("Downloading update…" + (s.progress?.let { " ${(it * 100).toInt()}%" } ?: ""), style = MaterialTheme.typography.bodyMedium, color = extras.textSecondary)
                    val p = s.progress
                    if (p != null) LinearProgressIndicator(progress = { p }, modifier = Modifier.fillMaxWidth().clip(CircleShape), color = extras.primary)
                    else LinearProgressIndicator(Modifier.fillMaxWidth().clip(CircleShape), color = extras.primary)
                }
                is UpdateState.Installing -> Text("Installing… confirm on the screen that opens.", style = MaterialTheme.typography.bodyMedium, color = extras.textSecondary)
                else -> {
                    when (s) {
                        is UpdateState.NeedsPermission -> "Allow installs for this app in the settings that opened, then come back."
                        is UpdateState.Failed -> s.message
                        else -> null
                    }?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = extras.textSecondary, textAlign = TextAlign.Center) }
                    Row(horizontalArrangement = Arrangement.spacedBy(14.dp), modifier = Modifier.padding(top = 6.dp)) {
                        Button(
                            onClick = { vm.update(context, release) },
                            colors = tvButtonColors(),
                            border = tvButtonBorder(CircleShape),
                            scale = tvButtonScale(),
                            modifier = Modifier.focusRequester(first),
                        ) { Text("Update Now") }
                        Button(onClick = cancel, colors = tvButtonColors(), border = tvButtonBorder(CircleShape), scale = tvButtonScale()) { Text("Cancel") }
                    }
                }
            }
        }
    }
}
