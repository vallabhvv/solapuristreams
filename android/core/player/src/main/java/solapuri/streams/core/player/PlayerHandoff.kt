package solapuri.streams.core.player

import android.os.Handler
import android.os.Looper
import androidx.media3.exoplayer.ExoPlayer
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import solapuri.streams.core.model.Channel
import solapuri.streams.core.model.ContentKind
import solapuri.streams.core.model.PlaybackRequest

/**
 * Moves one running player between the live preview and the full-screen player, so going full screen (and
 * coming back) continues the stream instead of opening it again. Also keeps the app to one provider
 * connection: while the full-screen player is open (including picture-in-picture), previews do not open
 * streams of their own and send channel changes to that player instead.
 *
 * Main thread only.
 */
object PlayerHandoff {

    /** A player passed between screens, with what it is playing. */
    class Parked(val player: ExoPlayer, val mediaId: String, val channel: Channel?)

    private var parked: Parked? = null
    private val handler = Handler(Looper.getMainLooper())
    private val releaseUnclaimed = Runnable {
        parked?.player?.release()
        parked = null
        forMultiview = null
    }

    /**
     * The channel on its way from the full-screen player to Multiview (its running player is parked with it): previews
     * neither take that player nor open a stream of their own meanwhile.
     */
    var forMultiview: Channel? = null
        private set

    /** Gives [channel] (and [player], when it plays) to Multiview, which takes it with [takeForMultiview]. */
    fun giveToMultiview(channel: Channel, player: ExoPlayer?) {
        handler.removeCallbacks(releaseUnclaimed)
        parked?.takeIf { it.player !== player }?.player?.release()
        parked = player?.let { Parked(it, mediaIdFor(requestOf(channel)), channel) }
        forMultiview = channel
        handler.postDelayed(releaseUnclaimed, UNCLAIMED_MS)
    }

    /** TV: the channel that had the sound when Multiview was left; the guide's preview plays it. */
    @Volatile
    var fromMultiview: Channel? = null

    fun takeForMultiview(): Pair<Channel, ExoPlayer?>? {
        val channel = forMultiview ?: return null
        forMultiview = null
        return channel to take()?.player
    }

    /** What plays [channel]; a single stream is given to Multiview as a channel without a playlist. */
    fun requestOf(channel: Channel): PlaybackRequest =
        PlaybackRequest(channel.playlistId, if (channel.playlistId == NO_PLAYLIST) ContentKind.STREAM else ContentKind.LIVE, channel.id, titleHint = channel.name)

    private val _fullPlayerOpen = MutableStateFlow(false)

    /** True while the full-screen player exists (full screen or picture-in-picture). */
    val fullPlayerOpen: StateFlow<Boolean> = _fullPlayerOpen.asStateFlow()

    /** The live channel the full-screen player is showing (for previews opened while it plays elsewhere). */
    val channelInPlayer = MutableStateFlow<Channel?>(null)

    /** Set by the open full-screen player: switches it to another live channel. */
    internal var switchChannel: ((PlaybackRequest) -> Unit)? = null

    /**
     * Leaves [player] (playing [mediaId]) for the next screen to pick up. Released automatically if nobody
     * takes it within a few seconds (for example when the user left the app instead).
     */
    fun park(player: ExoPlayer, mediaId: String, channel: Channel? = null) {
        handler.removeCallbacks(releaseUnclaimed)
        parked?.takeIf { it.player !== player }?.player?.release()
        parked = Parked(player, mediaId, channel)
        handler.postDelayed(releaseUnclaimed, UNCLAIMED_MS)
    }

    /** Takes the parked player if it plays [mediaId] (any parked player when [mediaId] is null). */
    fun take(mediaId: String? = null): Parked? {
        val p = parked ?: return null
        if (forMultiview != null) return null
        if (mediaId != null && p.mediaId != mediaId) return null
        handler.removeCallbacks(releaseUnclaimed)
        parked = null
        return p
    }

    /** Sends [request] to the open full-screen player; false when none is open. */
    fun sendToFullPlayer(request: PlaybackRequest): Boolean {
        val switch = switchChannel ?: return false
        switch(request)
        return true
    }

    internal fun setFullPlayerOpen(open: Boolean) {
        _fullPlayerOpen.value = open
        if (!open) {
            switchChannel = null
            channelInPlayer.value = null
        }
    }

    /** The media id [StreamsPlayers.mediaItem] gives an item for [request] (catch-up: per programme start). */
    fun mediaIdFor(request: PlaybackRequest): String =
        "${request.kind}:${request.itemId}" + (request.startMs?.let { "@$it" } ?: "")

    private const val UNCLAIMED_MS = 4_000L
    const val NO_PLAYLIST = 0L
}
