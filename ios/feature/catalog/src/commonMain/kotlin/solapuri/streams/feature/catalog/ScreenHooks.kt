package solapuri.streams.feature.catalog

import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewmodel.compose.viewModel
import solapuri.streams.core.data.StreamsGraph
import solapuri.streams.core.model.PlaybackRequest
import solapuri.streams.core.player.PlayerHooks

/** The app graph for shared screens (Android: the AppGraph, also provided as LocalAppGraph; iOS: IosAppGraph). */
val LocalStreamsGraph = staticCompositionLocalOf<StreamsGraph> { error("LocalStreamsGraph not provided") }

/** Starts full-screen playback (Android: PlayerActivity through Playback.start; iOS: the VLC player). */
fun interface StartPlayer {
    /** [caller]: the page Back returns to. */
    fun start(request: PlaybackRequest, caller: PlayerHooks.Caller?)
    operator fun invoke(request: PlaybackRequest, caller: PlayerHooks.Caller? = null) = start(request, caller)
}

val LocalPlay = staticCompositionLocalOf<StartPlayer> { error("LocalPlay not provided") }

/** Opens a web address in the browser. */
@Composable
internal expect fun rememberOpenWebsite(): (String) -> Unit

/** A short message on screen, whatever page is open (Android: Toast). */
internal expect fun showToast(graph: StreamsGraph, text: String, long: Boolean = false)


/** Like graphViewModel, for view models that need only the shared graph (same view model store and keys). */
@Composable
inline fun <reified VM : ViewModel> sharedViewModel(key: String? = null, crossinline create: (StreamsGraph) -> VM): VM {
    val graph = LocalStreamsGraph.current
    return viewModel(key = key) { create(graph) }
}
/** A TV (Android TV, Fire TV; DeviceKind on Android). Never on iPhone/iPad. */
@Composable
expect fun isTvDevice(): Boolean

/** iPhone and iPad: Settings and the pages leave out what iOS or its player (VLC) cannot do. */
expect val ON_IOS: Boolean

/** The app's version (Android: BuildConfig of the app module; iOS: the bundle's version). */
data class AppVersion(val name: String, val code: Long)

val LocalAppVersion = staticCompositionLocalOf { AppVersion("", 0) }
