package solapuri.streams.feature.catalog

import androidx.lifecycle.ViewModel
import androidx.paging.PagingData
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import solapuri.streams.core.data.StreamsGraph
import solapuri.streams.core.model.Channel
import solapuri.streams.core.model.PlaybackRequest
import solapuri.streams.core.model.Programme

/**
 * Live TV with a preview window: the highlighted channel plays next to the list. Android plays it with ExoPlayer
 * (and hands the running stream to the full-screen player); iOS with VLC. The screens see only this.
 */
expect class LiveViewModel(graph: StreamsGraph) : BrowseViewModel<Channel> {
    override fun page(playlistId: Long, categoryId: String, includeLocked: Boolean): Flow<PagingData<Channel>>

    /** Programme on air now, keyed by channel guide key (epgChannelId). */
    val nowPlaying: StateFlow<Map<String, Programme>>

    /** The channels on screen: portals that send the guide per channel are asked for these. */
    fun showChannels(channels: List<Channel>)

    /** Zapping in the player stays within the category the channel was opened from. */
    fun playRequest(channel: Channel): PlaybackRequest

    val preview: StateFlow<LivePreviewState>
    fun preview(channel: Channel)

    /** The phone was turned: preview the channel the other screen was playing (see [LiveSpot]). */
    fun previewById(playlistId: Long, channelId: String)

    /** Previews the channel [step] places away in [order] (wrapping), for next/previous buttons. */
    fun previewNeighbour(order: List<Channel>, step: Int)

    /** Going full screen on the previewed channel: hands its running stream to the player. False = nothing handed. */
    fun handOffPreview(): Boolean

    /** Closes the preview stream (leaving the screen); the channel stays selected. */
    fun suspendPreview()

    /** The screen is visible again: continue or reopen the preview. */
    fun resumePreview()
}

/** What the live preview window shows. */
data class LivePreviewState(
    val channel: Channel? = null,
    val loading: Boolean = false,
    val error: String? = null,
    /** Playing, but with a problem worth telling the user (for example audio the device cannot decode). */
    val warning: String? = null,
    /** Current and upcoming programmes of [channel] (current first), for the now/next panel. */
    val programmes: List<Programme> = emptyList(),
    /** The stream is playing in the full-screen player or its picture-in-picture window, not here. */
    val elsewhere: Boolean = false,
)

/** Multiview windows at most: as many as this device plays smoothly (Android: nine). */
expect val MULTI_MAX_SLOTS: Int

/** One Multiview window. [id] stays with it while other windows come and go. */
data class MultiSlot(
    val id: Int,
    val channel: Channel,
    val loading: Boolean = true,
    val error: String? = null,
    /** Playing full screen: the window lets go of the player, so that it shows its picture again when it is back. */
    val away: Boolean = false,
)

data class MultiScreenState(
    val slots: List<MultiSlot> = emptyList(),
    /** The window whose sound is on; the others are muted. */
    val audioId: Int? = null,
    /** Playlist id -> simultaneous connections its provider allows (when it says so). */
    val limits: Map<Long, Int> = emptyMap(),
) {
    val full: Boolean get() = slots.size >= MULTI_MAX_SLOTS

    /** More windows from one playlist than its provider allows (the extra ones are likely to be refused): its limit. */
    val exceededLimit: Int?
        get() = slots.groupingBy { it.channel.playlistId }.eachCount().firstNotNullOfOrNull { (playlist, n) -> limits[playlist]?.takeIf { it in 1 until n } }

    companion object {
        /** Columns for [windows] on a [wide] (landscape, TV) or upright screen. */
        fun columns(windows: Int, wide: Boolean): Int = when {
            wide -> if (windows <= 1) 1 else if (windows <= 4) 2 else 3
            else -> if (windows <= 3) 1 else 2
        }
    }
}

/** Multiview: several live channels at once, each in its own player; only the selected window has sound. */
expect class MultiScreenViewModel(graph: StreamsGraph) : ViewModel {
    val state: StateFlow<MultiScreenState>

    /** The screen opens: what the full-screen player was showing takes the first window, still playing. */
    fun takeFromPlayer()

    /** Adds [channel] in a new window, or puts it in window [replace]. */
    fun add(channel: Channel, replace: Int? = null)
    fun retry(id: Int)
    fun remove(id: Int)

    /** Gives the sound to window [id]. */
    fun selectAudio(id: Int)

    /** Window [id] goes full screen with its running stream, which comes back with [resumeAll]. Returns what to play there. */
    fun toFullScreen(id: Int): PlaybackRequest?

    /** Stops every stream while the screen is not visible (closes the provider connections). */
    fun pauseAll()
    fun resumeAll()

    /** The playlists in use (a found channel's playlist is named when there are several). */
    val playlists: StateFlow<List<solapuri.streams.core.model.Playlist>>
    val includeLocked: StateFlow<Boolean>
    val pickerCategories: StateFlow<List<CategoryItem>>
    val selectedPickerCategory: StateFlow<String>
    val query: StateFlow<String>
    val pickerChannels: StateFlow<List<Channel>>
    fun selectPickerCategory(id: String)
    fun setQuery(text: String)
}
