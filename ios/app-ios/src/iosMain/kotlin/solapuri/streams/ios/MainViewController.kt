package solapuri.streams.ios

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.key
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.window.ComposeUIViewController
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import platform.Foundation.NSBundle
import platform.UIKit.UIViewController
import solapuri.streams.brand.Brand
import solapuri.streams.brand.brandLogo
import solapuri.streams.core.data.IosAppGraph
import solapuri.streams.core.designsystem.AuroraBackground
import solapuri.streams.core.designsystem.StreamsTheme
import solapuri.streams.core.designsystem.StreamsThemeExtras
import solapuri.streams.feature.catalog.UserTheme
import solapuri.streams.core.model.PlaybackRequest
import solapuri.streams.core.player.IosPlayerScreen
import solapuri.streams.core.player.LocalPlayerGraph
import solapuri.streams.core.player.PlayerHooks
import solapuri.streams.core.player.ReminderPopupHost
import solapuri.streams.feature.catalog.AppVersion
import solapuri.streams.feature.catalog.BrandIntro
import solapuri.streams.feature.catalog.LocalAppVersion
import solapuri.streams.feature.catalog.LocalPlay
import solapuri.streams.feature.catalog.LocalStreamsGraph
import solapuri.streams.feature.catalog.RootState
import solapuri.streams.feature.catalog.RootViewModel
import solapuri.streams.feature.catalog.sharedViewModel
import solapuri.streams.mobile.ui.MainNavigation
import solapuri.streams.mobile.ui.NoPlaylistScreen
import solapuri.streams.mobile.ui.PlayerSettingsPanel
import solapuri.streams.mobile.ui.ToastHost

/** Entry point called from Swift (iosApp/iosApp/iOSApp.swift). */
fun MainViewController(): UIViewController = ComposeUIViewController { App() }

/** As in Android's User-Agent (see UserAgents): "Solapuristreams v0.2.1". */
private fun agentName(): String = Brand.DISPLAY_NAME.replace(" ", "").lowercase().replaceFirstChar(Char::uppercase) + " v" + appVersion().name

/** CFBundleShortVersionString and CFBundleVersion (iosApp/project.yml). */
private fun appVersion(): AppVersion {
    val info = NSBundle.mainBundle
    val name = info.objectForInfoDictionaryKey("CFBundleShortVersionString") as? String ?: "0"
    val code = (info.objectForInfoDictionaryKey("CFBundleVersion") as? String)?.toLongOrNull() ?: 0
    return AppVersion(name, code)
}

@Composable
private fun App() {
    val graph = remember { IosAppGraph(agentName()).also { g ->
        g.onAppStart()
        solapuri.streams.core.player.VideoEngines.agentFor = g::agentFor
        coil3.SingletonImageLoader.setSafe { context -> solapuri.streams.core.player.iosImageLoader(context, g::agentFor) }
    } }
    var playing by remember { mutableStateOf<PlaybackRequest?>(null) }
    // Same order as Android's MainActivity: graph first, then the user's colours and font size, then the theme.
    CompositionLocalProvider(
        LocalStreamsGraph provides graph,
        LocalPlayerGraph provides graph,
        LocalPlay provides { request, caller -> PlayerHooks.caller = caller; playing = request },
        LocalAppVersion provides appVersion(),
    ) {
        UserTheme(Brand.tokens) { tokens, fontScale ->
        StreamsTheme(tokens = tokens, fontScale = fontScale) {
            var intro by remember { mutableStateOf(true) }
            val root = sharedViewModel { RootViewModel(it) }
            val state by root.state.collectAsStateWithLifecycle()

            // Like MobileRoot: theme background behind every screen; the start animation covers the screen underneath.
            // Settings beside the full-screen video (the overlay is drawn inside this theme already).
            remember {
                PlayerHooks.settingsPanel = { onClose, openInApp -> PlayerSettingsPanel(onAddPlaylist = { openInApp(PlayerHooks.Destination.ADD_PLAYLIST) }, onClose = onClose) }
            }
            LaunchedEffect(playing != null) { solapuri.streams.core.player.VideoEngines.fullScreen(playing != null) }
            Box(Modifier.fillMaxSize().background(StreamsThemeExtras.current.surfaces.background)) {
                // The app's screens stay underneath the player (navigation is kept); like Android's activity behind
                // the player they are stopped meanwhile, so Live TV previews and multi-screen close their streams.
                StoppedWhile(playing != null) {
                    when (val s = state) {
                        is RootState.NoPlaylists -> NoPlaylistScreen()
                        is RootState.Ready -> MainNavigation(s, root, reminderPopups = { onWatch -> ReminderPopupHost(onWatch) })
                        else -> AuroraBackground(Modifier.fillMaxSize()) {}
                    }
                }
                playing?.let { request ->
                    key(request) { IosPlayerScreen(graph, request, onClose = { playing = null }) }
                }
                ToastHost()
                if (intro) {
                    BrandIntro(
                        logoImage = brandLogo(),
                        name = Brand.DISPLAY_NAME,
                        tagline = Brand.TAGLINE,
                        tv = false,
                        onContentGone = { 0L },
                        onFinished = { intro = false },
                        website = Brand.WEBSITE.ifEmpty { null },
                        websiteInvite = Brand.WEBSITE_INVITE,
                    )
                }
            }
        }
        }
    }
}

/** Gives [content] a lifecycle that goes to CREATED (stopped) while [stopped], and otherwise follows the screen's. */
@Composable
private fun StoppedWhile(stopped: Boolean, content: @Composable () -> Unit) {
    val parent = LocalLifecycleOwner.current
    val owner = remember(parent) {
        object : LifecycleOwner {
            val registry = LifecycleRegistry(this)
            override val lifecycle: Lifecycle get() = registry
        }
    }
    DisposableEffect(parent, stopped) {
        fun sync() {
            val state = parent.lifecycle.currentState
            owner.registry.currentState = if (stopped && state > Lifecycle.State.CREATED) Lifecycle.State.CREATED else state
        }
        val observer = LifecycleEventObserver { _, _ -> sync() }
        parent.lifecycle.addObserver(observer)
        sync()
        onDispose { parent.lifecycle.removeObserver(observer) }
    }
    CompositionLocalProvider(LocalLifecycleOwner provides owner, content = content)
}
