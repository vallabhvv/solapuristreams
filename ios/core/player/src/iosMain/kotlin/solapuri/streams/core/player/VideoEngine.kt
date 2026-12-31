package solapuri.streams.core.player

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.UIKitInteropProperties
import androidx.compose.ui.viewinterop.UIKitView
import kotlinx.cinterop.ExperimentalForeignApi
import kotlinx.cinterop.readValue
import platform.CoreGraphics.CGRectZero
import platform.UIKit.UIColor
import platform.UIKit.UIView
import solapuri.streams.core.data.AppOptions
import solapuri.streams.core.data.BufferSize
import solapuri.streams.core.data.Opt
import solapuri.streams.core.model.PlayableItem

/**
 * The iOS video engine: MobileVLCKit (libVLC 3), written in Swift (iosApp/iosApp/VlcEngine.swift) so no Kotlin bindings
 * to VLC are needed. All calls come on the main thread; [VideoEngineListener] calls are made on it too.
 */
interface VideoEngine {
    /** The view the picture is drawn into (shown by [EngineView]). */
    val view: UIView

    fun setListener(listener: VideoEngineListener?)

    /**
     * Plays [url] with the playlist's [headers] (User-Agent, Referer and Cookie; libVLC 3 has no other headers) from
     * [startMs]. [options]: see [vlcOptions]. The picture on screen stays until the new stream shows its first frame
     * (set-top-box style zapping).
     */
    fun open(url: String, headers: Map<String, String>, startMs: Long, options: List<String>)
    fun play()
    fun pause()
    fun stop()
    fun seekTo(positionMs: Long)
    fun positionMs(): Long
    /** 0 for live streams. */
    fun durationMs(): Long
    fun isPlaying(): Boolean

    fun audioTracks(): List<String>
    /** Index in [audioTracks], -1 if unknown. */
    fun currentAudio(): Int
    fun selectAudio(index: Int)
    fun subtitleTracks(): List<String>
    /** Index in [subtitleTracks], -1 = off. */
    fun currentSubtitle(): Int
    fun selectSubtitle(index: Int)

    /** Multiview: only the window with the sound is heard. */
    fun setMuted(muted: Boolean)
    /** 0..1 of the device's own volume. */
    fun setVolume(level: Float)
    fun setRate(rate: Float)
    fun setAudioDelayMs(ms: Int)
    /** A display mode by its id ([AspectModes]). */
    fun setAspect(mode: String)
    fun info(): EngineInfo
}

/** What is playing; 0 and "" where VLC does not know (yet). */
data class EngineInfo(
    val width: Int, val height: Int, val fps: Double, val videoCodec: String,
    val audioCodec: String, val channels: Int, val sampleRate: Int, val shown: Int, val lost: Int,
)

/** Makes the engines (set from Swift at start: `{ VlcEngine() }`). */
object VideoEngines {
    lateinit var create: () -> VideoEngine
    /** The full-screen player opens or closes: Swift turns the phone and hides the status bar. */
    var fullScreen: (Boolean) -> Unit = {}
    /** The User-Agent for an address (IosAppGraph.agentFor), for streams that bring none of their own; else VLC says "VLC". */
    var agentFor: (String) -> String = { "" }
}

interface VideoEngineListener {
    fun onOpening()
    fun onBuffering(buffering: Boolean)
    fun onPlaying(playing: Boolean)
    /** The new stream's first picture is on screen. */
    fun onFirstFrame()
    /** Audio, video or subtitle tracks were found. */
    fun onTracks()
    fun onEnded()
    fun onError(message: String)
}

/** VLC's options for one stream, from Settings › Playback. [small]: a Multiview window. */
internal fun vlcOptions(o: AppOptions, small: Boolean = false): List<String> = buildList {
    add(
        ":network-caching=" + when (o.bufferSize) {
            BufferSize.NONE -> 300
            BufferSize.SMALL -> 1_000
            BufferSize.MEDIUM -> 2_000
            BufferSize.LARGE -> 4_000
            BufferSize.VERY_LARGE -> 8_000
        },
    )
    // Interlaced channels (1080i): VLC finds out by itself which streams are ("auto"), like Android's automatic mode.
    when (o.string(Opt.DEINTERLACE)) {
        "on" -> add(":deinterlace=1")
        "off" -> { add(":deinterlace=0"); add(":no-videotoolbox-temporal-deinterlacing") }
        else -> add(":deinterlace=-1")
    }
    add(":deinterlace-mode=" + if (small) "discard" else "auto") // half the lines are plenty for a small window
    if (o.softwareVideo) add(":codec=avcodec,all")
    // Streams with several qualities: one that suits the window.
    if (small) add(":adaptive-maxheight=720")
}

/** Opens [item] in this engine with the user's settings. */
fun VideoEngine.open(item: PlayableItem, o: AppOptions, startMs: Long = 0, small: Boolean = false) =
    open(item.url, withAgent(item.headers, VideoEngines.agentFor(item.url)), startMs, vlcOptions(o, small))

internal fun withAgent(headers: Map<String, String>, agent: String): Map<String, String> =
    if (agent.isBlank() || headers.keys.any { it.equals("User-Agent", ignoreCase = true) }) headers else headers + ("User-Agent" to agent)

/** Why [item] cannot play on iPhone and iPad at all, or null. */
fun unplayable(item: PlayableItem): String? =
    if (item.drm != null) "This stream is protected (DRM). iPhone and iPad can't play it here." else null

/** The engine's picture. The engine can move between pages while it plays: whichever page shows it last has the view. */
@OptIn(ExperimentalForeignApi::class)
@Composable
fun EngineView(engine: VideoEngine, modifier: Modifier) = UIKitView(
    factory = { EngineHolder() },
    update = { it.show(engine.view) },
    modifier = modifier,
    // Not interactive: taps go to the Compose page.
    properties = UIKitInteropProperties(interactionMode = null),
)

@OptIn(ExperimentalForeignApi::class)
private class EngineHolder : UIView(frame = CGRectZero.readValue()) {
    private var shown: UIView? = null

    init {
        backgroundColor = UIColor.blackColor
        clipsToBounds = true
    }

    fun show(view: UIView) {
        if (shown === view && view.superview === this) return
        shown?.takeIf { it !== view && it.superview === this }?.removeFromSuperview()
        shown = view
        view.setFrame(bounds)
        addSubview(view)
    }

    override fun layoutSubviews() {
        super.layoutSubviews()
        shown?.takeIf { it.superview === this }?.setFrame(bounds)
    }
}
