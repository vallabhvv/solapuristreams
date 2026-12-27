package solapuri.streams.tv

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.CompositionLocalProvider
import solapuri.streams.brand.Brand
import solapuri.streams.core.data.HeldKeyRepeat
import solapuri.streams.core.data.RemoteKey
import solapuri.streams.core.data.appGraph
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.launch
import solapuri.streams.core.designsystem.StreamsTheme
import solapuri.streams.feature.catalog.LocalAppGraph
import solapuri.streams.feature.catalog.UserTheme
import solapuri.streams.tv.ui.TvRoot

class TvMainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val graph = appGraph
        if (savedInstanceState == null) {
            // A new opening of the app: the last channel starts again (Settings › General).
            solapuri.streams.core.player.LastChannelStart.done = false
            solapuri.streams.feature.catalog.BrandIntro.pending = true
            solapuri.streams.tv.ui.TvUpdatePrompt.reopened(graph)
            playFromReminder(intent)
        }
        setContent {
            CompositionLocalProvider(LocalAppGraph provides graph) {
                // Material 3 theme for text fields/dialogs, tv-material theme for focusable TV components.
                UserTheme(Brand.tokens) { tokens, fontScale ->
                    StreamsTheme(tokens = tokens, fontScale = fontScale, tv = true) {
                        StreamsTvTheme(tokens = tokens, fontScale = fontScale) {
                            TvRoot()
                        }
                    }
                }
            }
        }
    }

    /** Back from the home screen after pressing Home while a channel played full screen: play it again. */
    override fun onRestart() {
        // Coming back from the home screen (the app was not on screen): continue the channel that was playing, or
        // start the last channel. Returning from the app's own player does not count (the app stayed visible).
        val fromBackground = !appGraph.appVisible.value
        super.onRestart()
        val resume = solapuri.streams.core.player.PlayerHooks.resumeOnReturn
        solapuri.streams.core.player.PlayerHooks.resumeOnReturn = null
        // Back from the home screen counts as reopening: a newer version is offered first, the channel waits for it.
        if (fromBackground) solapuri.streams.tv.ui.TvUpdatePrompt.reopened(appGraph)
        val held = fromBackground && solapuri.streams.tv.ui.TvUpdatePrompt.holdChannel(appGraph)
        when {
            held -> Unit
            resume != null -> solapuri.streams.core.player.Playback.start(this, resume)
            fromBackground -> lifecycleScope.launch { solapuri.streams.core.player.LastChannelStart.start(this@TvMainActivity) }
        }
    }

    // Held keys work the same on remotes that send no key repeats (posters, lists, guide, menus).
    private val heldKeys =
        HeldKeyRepeat(setOf(RemoteKey.OK, RemoteKey.LEFT, RemoteKey.RIGHT, RemoteKey.BACK)) { dispatchKeyEvent(it) }

    override fun onPause() {
        heldKeys.cancel()
        super.onPause()
    }

    /** The remote's Search key opens the app's own search (not the system's). */
    override fun dispatchKeyEvent(event: android.view.KeyEvent): Boolean {
        heldKeys.onKey(event)
        // During the start animation the remote's keys do not reach the screen underneath; a key ends it sooner, and
        // OK opens the website shown on it, if the brand has one.
        if (solapuri.streams.feature.catalog.BrandIntro.showing.value && event.keyCode != android.view.KeyEvent.KEYCODE_HOME) {
            if (event.action == android.view.KeyEvent.ACTION_UP) {
                if (Brand.WEBSITE.isNotEmpty() && isOkKey(event.keyCode)) openIntroWebsite()
                solapuri.streams.feature.catalog.BrandIntro.skip()
            }
            return true
        }
        if (event.keyCode == android.view.KeyEvent.KEYCODE_SEARCH) {
            if (event.action == android.view.KeyEvent.ACTION_UP) {
                solapuri.streams.core.player.PlayerHooks.request(solapuri.streams.core.player.PlayerHooks.Destination.SEARCH)
            }
            return true
        }
        return super.dispatchKeyEvent(event)
    }

    private fun isOkKey(code: Int) = code == android.view.KeyEvent.KEYCODE_DPAD_CENTER || code == android.view.KeyEvent.KEYCODE_ENTER ||
        code == android.view.KeyEvent.KEYCODE_NUMPAD_ENTER || code == android.view.KeyEvent.KEYCODE_BUTTON_A

    /** The website from the start animation, in the TV's browser (a short message when the TV has none). */
    private fun openIntroWebsite() {
        try {
            startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(Brand.WEBSITE)))
            solapuri.streams.feature.catalog.BrandIntro.leftForWebsite = true
        } catch (_: android.content.ActivityNotFoundException) {
            android.widget.Toast.makeText(this, "No browser app found to open ${Brand.WEBSITE}", android.widget.Toast.LENGTH_LONG).show()
        }
    }

    override fun onSearchRequested(): Boolean {
        solapuri.streams.core.player.PlayerHooks.request(solapuri.streams.core.player.PlayerHooks.Destination.SEARCH)
        return true
    }

    override fun onNewIntent(intent: android.content.Intent) {
        super.onNewIntent(intent)
        playFromReminder(intent)
    }

    /** A tapped reminder notification opens its channel. */
    private fun playFromReminder(intent: android.content.Intent?) {
        val channel = intent?.getStringExtra(solapuri.streams.core.data.ReminderRepository.EXTRA_PLAY_CHANNEL) ?: return
        val playlist = intent.getLongExtra(solapuri.streams.core.data.ReminderRepository.EXTRA_PLAY_PLAYLIST, -1)
        intent.removeExtra(solapuri.streams.core.data.ReminderRepository.EXTRA_PLAY_CHANNEL)
        if (playlist < 0) return
        solapuri.streams.core.player.Playback.start(this, solapuri.streams.core.model.PlaybackRequest(playlist, solapuri.streams.core.model.ContentKind.LIVE, channel))
    }
}
