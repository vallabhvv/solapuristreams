package solapuri.streams.core.player

import android.view.SurfaceView
import androidx.annotation.OptIn
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.common.VideoSize
import androidx.media3.common.util.UnstableApi
import androidx.media3.ui.PlayerView
import java.util.WeakHashMap
import solapuri.streams.core.data.appGraph

/**
 * Keeps a view's last picture while the same stream moves between views (preview ↔ full screen), but blanks it as
 * soon as a different channel or video starts, so the old picture never stays under the new name (also when the
 * new stream fails). The picture returns with the new stream's first frame.
 */
object PictureGuard {
    private val guards = WeakHashMap<PlayerView, Guard>()

    /**
     * Use instead of `view.player = player`. [engine]: the ExoPlayer inside [player] when that is a wrapper (Cast).
     * [scales]: the view can show the picture in another shape than its own (the full-screen player's Full, Zoom...).
     */
    fun setPlayer(view: PlayerView, player: Player?, engine: Player? = player, scales: Boolean = false) {
        val guard = guards.getOrPut(view) { Guard(view) }
        view.player?.removeListener(guard)
        view.setKeepContentOnPlayerReset(true)
        view.player = player
        guard.lastId = player?.currentMediaItem?.mediaId
        player?.addListener(guard)
        guard.engine = engine
        guard.scales = scales
        guard.fitSurface()
    }

    private class Guard(private val view: PlayerView) : Player.Listener {
        var lastId: String? = null
        var engine: Player? = null
        var scales = false

        /**
         * The deinterlacing pipeline draws its picture into the surface with black bars around it. With a surface of the
         * video's own size there are none, and the view scales it (Full, Zoom, 4:3...) like every other channel's.
         * A preview has the video's shape already. Between two streams (no size yet) nothing changes: the last picture
         * would jump into a corner until the new one comes.
         */
        @OptIn(UnstableApi::class)
        fun fitSurface() {
            if (!scales) return
            val holder = (view.videoSurfaceView as? SurfaceView)?.holder ?: return
            val size = engine?.videoSize?.takeIf { it.width > 0 } ?: return
            if (StreamsPlayers.deinterlacing(engine)) holder.setFixedSize(size.width, size.height) else holder.setSizeFromLayout()
        }

        override fun onVideoSizeChanged(videoSize: VideoSize) = fitSurface()

        override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
            val id = mediaItem?.mediaId
            // Like a set-top box, the last picture stays until the next channel's first frame (the player's veil
            // fades it if that takes long, and an error clears it). Settings › "Show black screen when switching
            // channels" closes the shutter instead: black until the first frame.
            val black = runCatching { view.context.appGraph.options.options.value.bool(solapuri.streams.core.data.Opt.BLACK_ON_SWITCH) }.getOrDefault(false)
            if (id != lastId && black) view.setKeepContentOnPlayerReset(false)
            lastId = id
        }

        override fun onPlayerError(error: androidx.media3.common.PlaybackException) {
            // A stream that fails must not leave the previous channel's picture under the new name.
            view.setKeepContentOnPlayerReset(false)
        }

        override fun onRenderedFirstFrame() = view.setKeepContentOnPlayerReset(true)
    }
}
