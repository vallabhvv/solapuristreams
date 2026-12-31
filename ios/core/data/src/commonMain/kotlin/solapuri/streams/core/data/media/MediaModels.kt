package solapuri.streams.core.data.media

import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.StateFlow
import solapuri.streams.core.data.AppOptions
import solapuri.streams.core.model.ContentKind
import solapuri.streams.core.model.PlaybackRequest

/** Where the user finds downloads and recordings (Android: "Download/Solapuri", iOS: the Files app). */
expect val SAVED_FOLDER: String

/** The folder downloads and recordings go to (Android: Download/Solapuri/...). */
const val MEDIA_ROOT = "Solapuri"

enum class MediaKind { RECORDING, MOVIE, EPISODE, CATCHUP }
enum class MediaStatus { SCHEDULED, QUEUED, RUNNING, PAUSED, DONE, FAILED, CANCELLED }

/** A download or recording as shown in the app. */
data class MediaJob(
    val id: Long,
    val kind: MediaKind,
    val status: MediaStatus,
    val title: String,
    val subtitle: String?,
    val image: String?,
    val playlistId: Long,
    val itemId: String,
    val fileUri: String?,
    val folder: String,
    val fileName: String?,
    val bytes: Long,
    val totalBytes: Long?,
    val error: String?,
    val createdAt: Long,
    val finishedAt: Long?,
    val stopAtMs: Long?,
    /** Catch-up and scheduled recordings: programme start; other recordings: when recording began. */
    val startMs: Long? = null,
    val endMs: Long? = null,
    /** A running download's speed, bytes per second. */
    val speedBytesPerSec: Long? = null,
) {
    val active: Boolean get() = status == MediaStatus.QUEUED || status == MediaStatus.RUNNING
    val progress: Float? get() = totalBytes?.takeIf { it > 0 }?.let { (bytes.toFloat() / it).coerceIn(0f, 1f) }
    val location: String get() = "$SAVED_FOLDER/$folder" + (fileName?.let { "/$it" } ?: "")

    /** The recording scheduled for the programme that starts at [programmeStartMs]. */
    fun isScheduledFor(playlistId: Long, channelId: String, programmeStartMs: Long) =
        status == MediaStatus.SCHEDULED && this.playlistId == playlistId && itemId == channelId && startMs == programmeStartMs

    /** Plays the saved file in the app's player. */
    fun playRequest(): PlaybackRequest? = fileUri?.let { PlaybackRequest(playlistId, ContentKind.LOCAL, it, titleHint = title) }
}

/**
 * Downloads (movies, episodes, catch-up) and live recordings, as the screens use them.
 * Android: MediaJobs (foreground service, Download/Solapuri); iOS: IosMediaDownloads.
 */
interface MediaDownloads {
    val jobs: StateFlow<List<MediaJob>>
    /** Channel ids being recorded now (the player shows REC for them). */
    val recordingChannels: Flow<Set<String>>
    suspend fun downloadMovie(playlistId: Long, movieId: String): Long
    suspend fun downloadEpisode(playlistId: Long, episodeId: String): Long
    suspend fun downloadCatchUp(request: PlaybackRequest, programme: String, channelName: String): Long
    suspend fun record(playlistId: Long, channelId: String, stopAtMs: Long, programme: String?): Long
    /** Records a programme that has not started; until then it is in the list (SCHEDULED) and [remove] cancels it. */
    suspend fun schedule(playlistId: Long, channelId: String, title: String, startMs: Long, endMs: Long, options: AppOptions)
    /** The playlist is being deleted: its scheduled recordings can no longer run. */
    suspend fun cancelScheduled(playlistId: Long)
    fun pause(id: Long)
    /** Continues a paused, interrupted or failed download where it stopped. */
    fun resume(id: Long) = retry(id)
    fun stopRecording(id: Long)
    fun cancel(id: Long)
    fun retry(id: Long)
    fun remove(id: Long, deleteFile: Boolean)
}