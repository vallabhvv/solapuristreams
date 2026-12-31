package solapuri.streams.core.player

import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import solapuri.streams.core.model.Channel
import solapuri.streams.core.model.PlayableItem
import solapuri.streams.core.model.PlaybackRequest

/**
 * Gives a running stream from one page to the next (preview, full screen, Multiview) without starting it again, as
 * Android's PlayerHandoff does. A stream nobody takes within [UNCLAIMED_MS] ends. Main thread only.
 */
object EngineHandoff {
    class Parked(val engine: VideoEngine, val item: PlayableItem, val channel: Channel?)

    private const val UNCLAIMED_MS = 4_000L
    private val scope = MainScope()
    private var parked: Parked? = null
    private var expiry: Job? = null

    /** The channel on its way from the full-screen player to Multiview (with its stream, when that plays). */
    private var forMultiview: Channel? = null

    fun park(stream: Parked) {
        drop(except = stream.engine)
        stream.engine.setListener(null)
        parked = stream
        expiry = scope.launch {
            delay(UNCLAIMED_MS)
            drop()
        }
    }

    /** Ends what is waiting. */
    private fun drop(except: VideoEngine? = null) {
        expiry?.cancel()
        parked?.engine?.takeIf { it !== except }?.stop()
        parked = null
        forMultiview = null
    }

    /** The waiting stream when it plays [request]. */
    fun take(request: PlaybackRequest): Parked? = takeIf { same(it.item.request, request) }

    /** The waiting live channel, whichever it is (the preview goes on with it). */
    fun takeLive(): Parked? = takeIf { it.item.isLive && it.channel != null }

    private fun takeIf(wanted: (Parked) -> Boolean): Parked? {
        val p = parked?.takeIf { forMultiview == null && wanted(it) } ?: return null
        expiry?.cancel()
        parked = null
        return p
    }

    fun giveToMultiview(channel: Channel, stream: Parked?) {
        if (stream != null) park(stream) else drop()
        forMultiview = channel
    }

    fun takeForMultiview(): Pair<Channel, Parked?>? {
        val channel = forMultiview ?: return null
        forMultiview = null
        val stream = parked
        expiry?.cancel()
        parked = null
        return channel to stream
    }

    internal fun same(a: PlaybackRequest, b: PlaybackRequest) =
        a.playlistId == b.playlistId && a.kind == b.kind && a.itemId == b.itemId && a.startMs == b.startMs
}
