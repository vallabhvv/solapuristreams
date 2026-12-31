package solapuri.streams.feature.catalog

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import solapuri.streams.core.data.StreamsGraph
import solapuri.streams.core.data.media.MediaJob
import solapuri.streams.core.data.media.MediaKind
import solapuri.streams.core.data.media.SAVED_FOLDER
import solapuri.streams.core.data.userMessage
import solapuri.streams.core.model.Channel
import solapuri.streams.core.model.PlaybackRequest
import solapuri.streams.core.model.Programme

/**
 * Downloads and recordings: the Downloads screen and the Download buttons (phone and TV). Each action says in a short
 * message that it started, or why it could not.
 */
class MediaViewModel(private val graph: StreamsGraph) : ViewModel() {
    private val media = graph.media
    val jobs: StateFlow<List<MediaJob>> = media.jobs

    /** The newest job for an item (to show its download state next to it). */
    fun jobFor(list: List<MediaJob>, kind: MediaKind, itemId: String): MediaJob? =
        list.firstOrNull { it.kind == kind && it.itemId == itemId && it.status.name != "CANCELLED" }

    fun downloadMovie(playlistId: Long, movieId: String) = launch("Downloading to $SAVED_FOLDER/Movie") { media.downloadMovie(playlistId, movieId) }
    fun downloadEpisode(playlistId: Long, episodeId: String) = launch("Downloading to $SAVED_FOLDER/Series") { media.downloadEpisode(playlistId, episodeId) }
    /** Every episode of a show, one after another (downloads run one at a time). */
    fun downloadSeries(playlistId: Long, seriesId: String) = launch("Downloading the show's episodes to $SAVED_FOLDER/Series") {
        graph.catalog.refreshSeries(playlistId, seriesId)
        val episodes = graph.catalog.seriesDetails(playlistId, seriesId).first()?.episodes.orEmpty()
        if (episodes.isEmpty()) throw solapuri.streams.core.data.UserFacingException("No episodes found for this show.")
        episodes.forEach { media.downloadEpisode(playlistId, it.id) }
    }

    fun downloadCatchUp(request: PlaybackRequest, programme: String, channelName: String) =
        launch("Downloading to $SAVED_FOLDER/Catch-Up") { media.downloadCatchUp(request, programme, channelName) }

    /** Quick-record control used by the TV live preview; the player still offers programme-end and other durations. */
    fun recordLive(playlistId: Long, channelId: String, stopAtMs: Long, programme: String?) =
        launch("Recording to $SAVED_FOLDER/Recordings") {
            // Settings › Other › Recording › Stop recording after program end (only when recording a programme).
            val pad = if (programme != null) graph.options.options.value.int(solapuri.streams.core.data.Opt.RECORD_AFTER) * 60_000L else 0L
            media.record(playlistId, channelId, stopAtMs + pad, programme)
        }

    /** Records [p], which has not started yet; scheduled already: cancels that. */
    fun toggleSchedule(channel: Channel, p: Programme) {
        val job = scheduled(jobs.value, channel, p)
        launch(if (job != null) "Scheduled recording cancelled" else "Recording scheduled for ${Texts.time(p.startMs)}" + if (ON_IOS) ". The app must be open then." else "") {
            if (job != null) media.remove(job.id, deleteFile = true)
            else media.schedule(channel.playlistId, channel.id, p.title, p.startMs, p.stopMs, graph.options.options.value)
        }
    }

    fun scheduled(list: List<MediaJob>, channel: Channel, p: Programme): MediaJob? = list.firstOrNull { it.isScheduledFor(channel.playlistId, channel.id, p.startMs) }

    fun stopRecording(id: Long) = media.stopRecording(id)
    fun cancel(id: Long) = media.cancel(id)
    fun retry(id: Long) = media.retry(id)
    fun pause(id: Long) = media.pause(id)
    fun resume(id: Long) = media.resume(id)
    fun remove(id: Long, deleteFile: Boolean) = media.remove(id, deleteFile)

    private fun launch(done: String, block: suspend () -> Unit) {
        viewModelScope.launch {
            val text = try {
                block()
                done
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                e.userMessage()
            }
            showToast(graph, text)
        }
    }
}
