package solapuri.streams.ios

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.key
import androidx.compose.runtime.LaunchedEffect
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
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import platform.Foundation.NSBundle
import platform.Foundation.NSLog
import platform.Foundation.NSProcessInfo
import platform.UIKit.UIViewController
import solapuri.streams.brand.Brand
import solapuri.streams.brand.brandLogo
import solapuri.streams.core.data.IosAppGraph
import solapuri.streams.core.data.userMessage
import solapuri.streams.core.designsystem.AuroraBackground
import solapuri.streams.core.designsystem.StreamsTheme
import solapuri.streams.core.designsystem.StreamsThemeExtras
import solapuri.streams.feature.catalog.UserTheme
import solapuri.streams.core.model.CategoryIds
import solapuri.streams.core.model.ContentKind
import solapuri.streams.core.model.PlaybackRequest
import solapuri.streams.core.model.SyncState
import solapuri.streams.core.player.IosPlayerScreen
import solapuri.streams.core.player.LocalPlayerGraph
import solapuri.streams.core.player.PlayerHooks
import solapuri.streams.core.player.ReminderPopupHost
import solapuri.streams.core.player.VideoEngine
import solapuri.streams.feature.catalog.AppVersion
import solapuri.streams.feature.catalog.BrandIntro
import solapuri.streams.feature.catalog.LocalAppVersion
import solapuri.streams.feature.catalog.LocalPlay
import solapuri.streams.feature.catalog.LiveSpot
import solapuri.streams.feature.catalog.LocalStreamsGraph
import solapuri.streams.feature.catalog.RootState
import solapuri.streams.feature.catalog.RootViewModel
import solapuri.streams.feature.catalog.sharedViewModel
import solapuri.streams.mobile.ui.MainNavigation
import solapuri.streams.mobile.ui.OnboardingScreen
import solapuri.streams.mobile.ui.ToastHost

/** Entry point called from Swift (iosApp/iosApp/iOSApp.swift) with the full-screen player's VLC engine. */
fun MainViewController(engine: VideoEngine): UIViewController = ComposeUIViewController { App(engine) }

/** Like Android's "SolapuriStreams/<version> (Android; mobile)": honest app name and form factor. */
private fun userAgent(): String {
    val version = NSBundle.mainBundle.objectForInfoDictionaryKey("CFBundleShortVersionString") as? String ?: "0"
    return "${Brand.DISPLAY_NAME.replace(" ", "")}/$version (iOS; mobile)"
}

/** CFBundleShortVersionString and CFBundleVersion (iosApp/project.yml). */
private fun appVersion(): AppVersion {
    val info = NSBundle.mainBundle
    val name = info.objectForInfoDictionaryKey("CFBundleShortVersionString") as? String ?: "0"
    val code = (info.objectForInfoDictionaryKey("CFBundleVersion") as? String)?.toLongOrNull() ?: 0
    return AppVersion(name, code)
}

/** The value after [name] in the launch arguments (CI: `-demoXtream http://127.0.0.1:8085`). */
private fun launchArgument(name: String): String? {
    val args = NSProcessInfo.processInfo.arguments.map { it.toString() }
    return args.indexOf(name).takeIf { it >= 0 }?.let { args.getOrNull(it + 1) }
}

@Composable
private fun App(engine: VideoEngine) {
    val graph = remember { IosAppGraph(userAgent()).also { it.onAppStart() } }
    var playing by remember { mutableStateOf<PlaybackRequest?>(null) }
    // Same order as Android's MainActivity: graph first, then the user's colours and font size, then the theme.
    CompositionLocalProvider(
        LocalStreamsGraph provides graph,
        LocalPlayerGraph provides graph,
        LocalPlay provides { playing = it },
        LocalAppVersion provides appVersion(),
    ) {
        UserTheme(Brand.tokens) { tokens, fontScale ->
        StreamsTheme(tokens = tokens, fontScale = fontScale) {
            var intro by remember { mutableStateOf(true) }
            val root = sharedViewModel { RootViewModel(it) }
            val state by root.state.collectAsStateWithLifecycle()

            val demoServer = remember { launchArgument("-demoXtream") }
            LaunchedEffect(demoServer) { if (demoServer != null) demoTour(graph, demoServer) { playing = it } }

            // Like MobileRoot: theme background behind every screen; the start animation covers the screen underneath.
            Box(Modifier.fillMaxSize().background(StreamsThemeExtras.current.surfaces.background)) {
                // The app's screens stay underneath the player (navigation is kept); like Android's activity behind
                // the player they are stopped meanwhile, so Live TV previews and multi-screen close their streams.
                StoppedWhile(playing != null) {
                    when (val s = state) {
                        is RootState.NoPlaylists -> OnboardingScreen(firstRun = true, onDone = {}, onCancel = null)
                        is RootState.Ready -> MainNavigation(s, root, reminderPopups = { onWatch -> ReminderPopupHost(onWatch) })
                        else -> AuroraBackground(Modifier.fillMaxSize()) {}
                    }
                }
                playing?.let { request ->
                    key(request) { IosPlayerScreen(graph, engine, request, onClose = { playing = null }) }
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

/**
 * CI test path (`-demoXtream <mock server>`): signs in to the mock server and imports it, then shows Home, Live TV with
 * the first channel previewing (the TV guide on iPad), multi-screen, Settings and the full-screen player, so the
 * recording shows each.
 */
private suspend fun demoTour(graph: IosAppGraph, server: String, play: (PlaybackRequest) -> Unit) {
    runCatching {
        val id = graph.playlists.addXtream("Demo", server, "demo", "demo").id
        graph.playlists.setActive(id)
        graph.sync.start(id).join()
        (graph.sync.state(id).first() as? SyncState.Failed)?.let { NSLog("Demo import failed: %@", it.message); return }
        val first = graph.catalog.guideChannels(id, CategoryIds.ALL, includeLocked = true).firstOrNull()
            ?: run { NSLog("Demo playlist has no channels"); return }
        delay(8_000) // Home
        LiveSpot.leave(LiveSpot.Spot(id, CategoryIds.ALL, first.id, playing = true))
        PlayerHooks.returnTo.value = PlayerHooks.ReturnTarget(id, first.id, CategoryIds.ALL)
        delay(15_000) // Live TV previewing
        PlayerHooks.request(PlayerHooks.Destination.MULTIVIEW)
        delay(7_000)
        PlayerHooks.request(PlayerHooks.Destination.SETTINGS)
        delay(7_000)
        play(PlaybackRequest(id, ContentKind.LIVE, first.id, contextId = CategoryIds.ALL))
    }.onFailure { NSLog("Demo failed: %@", it.userMessage()) }
}