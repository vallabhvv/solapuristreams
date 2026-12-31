package solapuri.streams.core.data.media

import android.content.Context
import android.net.Uri
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.isActive
import kotlinx.coroutines.job
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import okhttp3.Call
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import solapuri.streams.core.data.AppOptions
import solapuri.streams.core.data.Opt
import solapuri.streams.core.data.PlaybackRepository
import solapuri.streams.core.data.ScheduledRecording
import solapuri.streams.core.data.StreamCookies
import solapuri.streams.core.data.UserFacingException
import solapuri.streams.core.database.ChannelEntity
import solapuri.streams.core.database.MediaJobEntity
import solapuri.streams.core.database.StreamsDatabase
import solapuri.streams.core.model.ContentKind
import solapuri.streams.core.model.PlayableItem
import solapuri.streams.core.model.PlaybackRequest
import solapuri.streams.core.model.StreamAddress
import java.io.OutputStream
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicLong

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
    val location: String get() = "Download/${MediaStorage.ROOT}/$folder" + (fileName?.let { "/$it" } ?: "")

    /** The recording scheduled for the programme that starts at [programmeStartMs]. */
    fun isScheduledFor(playlistId: Long, channelId: String, programmeStartMs: Long) =
        status == MediaStatus.SCHEDULED && this.playlistId == playlistId && itemId == channelId && startMs == programmeStartMs

    /** Plays the saved file in the app's player. */
    fun playRequest(): PlaybackRequest? = fileUri?.let { PlaybackRequest(playlistId, ContentKind.LOCAL, it, titleHint = title) }
}

/**
 * Downloads (movies, episodes, catch-up) and live recordings, saved under Download/Solapuri/. Jobs are stored in the
 * database; a foreground service keeps the app running while any job is active. Downloads run one at a time (each
 * uses a connection to the provider); recordings start at once.
 */
class MediaJobs(
    private val context: Context,
    private val db: StreamsDatabase,
    private val playback: PlaybackRepository,
    client: OkHttpClient,
    private val scope: CoroutineScope,
) {
    private val http = StreamCookies.client(client)
    private val dao get() = db.mediaJobs()
    private val storage = MediaStorage(context)
    private val running = ConcurrentHashMap<Long, Job>()
    private val calls = ConcurrentHashMap<Long, Call>()

    /** Download speed of each running download, bytes per second (shown with its progress). */
    private val speeds = ConcurrentHashMap<Long, Long>()

    /** [bytes] arrived in [ms]: updates the job's speed, smoothed so the number does not jump around. */
    private fun noteSpeed(id: Long, bytes: Long, ms: Long) {
        if (ms <= 0) return
        val now = bytes * 1000 / ms
        speeds[id] = speeds[id]?.let { (it * 3 + now * 2) / 5 } ?: now
    }
    private val stopRequested = ConcurrentHashMap.newKeySet<Long>()
    private val downloadLock = Mutex()

    /** Downloads notice a dead connection (internet gone) within half a minute instead of the usual minute. */
    private val downloadHttp = http.newBuilder().readTimeout(30, java.util.concurrent.TimeUnit.SECONDS).build()

    val jobs: StateFlow<List<MediaJob>> = dao.observeAll()
        .map { list -> list.map { it.toModel() } }
        .stateIn(scope, SharingStarted.Eagerly, emptyList())

    /** Channel ids being recorded now (the player shows REC for them). */
    val recordingChannels: Flow<Set<String>> =
        jobs.map { list -> list.filter { it.kind == MediaKind.RECORDING && it.active }.map { it.itemId }.toSet() }

    /**
     * At start: jobs left running by an earlier app process were interrupted. Downloads are paused (Resume continues
     * where they stopped); recordings end. Scheduled recordings whose time has passed were missed.
     */
    fun onAppStart() {
        val processStart = System.currentTimeMillis()
        scope.launch {
            dao.scheduled().filter { (it.stopAtMs ?: 0L) <= processStart }.forEach { missed(it) }
            dao.active().filter { it.createdAt < processStart }.forEach { job ->
                dao.update(
                    if (job.kind == MediaKind.RECORDING.name) {
                        job.copy(status = MediaStatus.FAILED.name, error = "Stopped when the app was closed.", finishedAt = System.currentTimeMillis())
                    } else {
                        job.copy(status = MediaStatus.PAUSED.name, bytes = savedBytes(job), error = null)
                    },
                )
            }
        }
    }

    /** Bytes of a download already in its file (what Resume continues from). */
    private fun savedBytes(job: MediaJobEntity): Long = job.fileUri?.let { storage.size(Uri.parse(it)) } ?: job.bytes

    /** Pauses a download; Resume continues from where it stopped. */
    fun pause(id: Long) {
        scope.launch {
            val job = dao.get(id) ?: return@launch
            if (job.kind == MediaKind.RECORDING.name || (job.status != MediaStatus.QUEUED.name && job.status != MediaStatus.RUNNING.name)) return@launch
            calls.remove(id)?.cancel()
            running.remove(id)?.cancelAndJoin() // the file is complete up to here once the download has stopped
            val latest = dao.get(id) ?: return@launch
            dao.update(latest.copy(status = MediaStatus.PAUSED.name, bytes = savedBytes(latest), error = null))
        }
    }

    /** Continues a paused, interrupted or failed download where it stopped. */
    fun resume(id: Long) = retry(id)

    // ---- starting jobs ----

    suspend fun downloadMovie(playlistId: Long, movieId: String): Long {
        val movie = db.movies().get(playlistId, movieId) ?: throw UserFacingException("Movie not found. Refresh the playlist.")
        return enqueue(
            MediaJobEntity(
                kind = MediaKind.MOVIE.name, status = MediaStatus.QUEUED.name, title = movie.name, subtitle = null, image = movie.poster,
                playlistId = playlistId, contentKind = ContentKind.MOVIE.name, itemId = movie.id, contextId = null, startMs = null, endMs = null,
                stopAtMs = null, fileUri = null, folder = MediaStorage.MOVIES, fileName = null, createdAt = System.currentTimeMillis(),
            ),
        )
    }

    suspend fun downloadEpisode(playlistId: Long, episodeId: String): Long {
        val episode = db.episodes().get(playlistId, episodeId) ?: throw UserFacingException("Episode not found. Open the series again.")
        val series = db.series().get(playlistId, episode.seriesId)
        val seriesName = series?.name ?: "Series"
        return enqueue(
            MediaJobEntity(
                kind = MediaKind.EPISODE.name, status = MediaStatus.QUEUED.name,
                title = "S%02dE%02d · %s".format(episode.season, episode.number, episode.title), subtitle = seriesName, image = episode.image ?: series?.cover,
                playlistId = playlistId, contentKind = ContentKind.EPISODE.name, itemId = episode.id, contextId = episode.seriesId, startMs = null, endMs = null,
                stopAtMs = null, fileUri = null, folder = "${MediaStorage.SERIES}/${MediaStorage.safeName(seriesName)}", fileName = null,
                createdAt = System.currentTimeMillis(),
            ),
        )
    }

    suspend fun downloadCatchUp(request: PlaybackRequest, programme: String, channelName: String): Long {
        require(request.kind == ContentKind.CATCHUP)
        return enqueue(
            MediaJobEntity(
                kind = MediaKind.CATCHUP.name, status = MediaStatus.QUEUED.name, title = programme, subtitle = "$channelName · ${stamp(request.startMs ?: 0)}",
                image = null, playlistId = request.playlistId, contentKind = ContentKind.CATCHUP.name, itemId = request.itemId, contextId = request.contextId,
                startMs = request.startMs, endMs = request.endMs, stopAtMs = null, fileUri = null, folder = MediaStorage.CATCH_UP, fileName = null,
                createdAt = System.currentTimeMillis(),
            ),
        )
    }

    /** Records a live channel from now until [stopAtMs]. */
    suspend fun record(playlistId: Long, channelId: String, stopAtMs: Long, programme: String?): Long {
        val channel = db.channels().get(playlistId, channelId) ?: throw UserFacingException("Channel not found. Refresh the playlist.")
        if (!playback.canSave(playlistId, channelId)) throw UserFacingException(PlaybackRepository.NOT_RECORDABLE)
        jobs.value.firstOrNull { it.kind == MediaKind.RECORDING && it.active && it.itemId == channelId }?.let { return it.id }
        val id = dao.insert(recordingOf(channel, MediaStatus.QUEUED, programme, System.currentTimeMillis(), null, stopAtMs))
        start(id)
        return id
    }

    private fun recordingOf(channel: ChannelEntity, status: MediaStatus, programme: String?, startMs: Long, endMs: Long?, stopAtMs: Long) = MediaJobEntity(
        kind = MediaKind.RECORDING.name, status = status.name, title = programme?.takeIf { it.isNotBlank() } ?: channel.name,
        subtitle = channel.name, image = channel.logo, playlistId = channel.playlistId, contentKind = ContentKind.LIVE.name, itemId = channel.id,
        contextId = null, startMs = startMs, endMs = endMs, stopAtMs = stopAtMs, fileUri = null,
        folder = MediaStorage.RECORDINGS, fileName = null, createdAt = System.currentTimeMillis(),
    )

    /**
     * TV guide › Schedule recording: records a programme that has not started, from Settings › Other › Recording ›
     * "start before" minutes until "stop after" minutes past its end. Until then it is in the Recordings list, where
     * it can be cancelled ([remove]).
     */
    suspend fun schedule(playlistId: Long, channelId: String, title: String, startMs: Long, endMs: Long, options: AppOptions) {
        val channel = db.channels().get(playlistId, channelId) ?: throw UserFacingException("Channel not found. Refresh the playlist.")
        if (!playback.canSave(playlistId, channelId)) throw UserFacingException(PlaybackRepository.NOT_RECORDABLE)
        if (jobs.value.any { it.isScheduledFor(playlistId, channelId, startMs) }) return
        val id = dao.insert(recordingOf(channel, MediaStatus.SCHEDULED, title, startMs, endMs, endMs + options.int(Opt.RECORD_AFTER) * 60_000L))
        ScheduledRecording.enqueue(context, id, startMs - options.int(Opt.RECORD_BEFORE) * 60_000L)
    }

    /** The time of a scheduled recording has come. */
    internal suspend fun startScheduled(id: Long) {
        val job = dao.get(id)?.takeIf { it.status == MediaStatus.SCHEDULED.name } ?: return
        val now = System.currentTimeMillis()
        if ((job.stopAtMs ?: 0L) <= now) return missed(job)
        dao.update(job.copy(status = MediaStatus.QUEUED.name, startMs = now, createdAt = now))
        start(id)
    }

    private suspend fun missed(job: MediaJobEntity) =
        dao.update(job.copy(status = MediaStatus.FAILED.name, error = "Missed: this device was off or asleep at that time.", finishedAt = System.currentTimeMillis()))

    /** The playlist is being deleted: its scheduled recordings can no longer run. */
    suspend fun cancelScheduled(playlistId: Long) = dao.scheduled().filter { it.playlistId == playlistId }.forEach {
        ScheduledRecording.cancel(context, it.id)
        dao.delete(it.id)
    }

    /** Ends a recording now and keeps what was recorded. */
    fun stopRecording(id: Long) {
        stopRequested += id
        calls[id]?.cancel()
    }

    /** Stops a job; a cancelled download's partial file is deleted. */
    fun cancel(id: Long) {
        scope.launch {
            val job = dao.get(id) ?: return@launch
            if (job.kind == MediaKind.RECORDING.name) {
                stopRecording(id)
                return@launch
            }
            running.remove(id)?.cancel()
            calls.remove(id)?.cancel()
            job.fileUri?.let { storage.delete(Uri.parse(it)) }
            dao.update(job.copy(status = MediaStatus.CANCELLED.name, fileUri = null, finishedAt = System.currentTimeMillis()))
        }
    }

    /** Continues an interrupted or failed download where it stopped. */
    fun retry(id: Long) {
        scope.launch {
            val job = dao.get(id) ?: return@launch
            if (job.kind == MediaKind.RECORDING.name || running.containsKey(id)) return@launch
            dao.update(job.copy(status = MediaStatus.QUEUED.name, error = null, finishedAt = null))
            start(id)
        }
    }

    /** Removes the entry; [deleteFile] also deletes the saved video. A scheduled recording is cancelled. */
    fun remove(id: Long, deleteFile: Boolean) {
        scope.launch {
            val job = dao.get(id) ?: return@launch
            if (job.status == MediaStatus.SCHEDULED.name) ScheduledRecording.cancel(context, id)
            running.remove(id)?.cancel()
            calls.remove(id)?.cancel()
            if (deleteFile || job.status != MediaStatus.DONE.name) job.fileUri?.let { storage.delete(Uri.parse(it)) }
            dao.delete(id)
        }
    }

    private suspend fun enqueue(entity: MediaJobEntity): Long {
        jobs.value.firstOrNull { it.kind.name == entity.kind && it.itemId == entity.itemId && it.active && entity.kind != MediaKind.CATCHUP.name }
            ?.let { return it.id } // already downloading
        jobs.value.firstOrNull { it.kind.name == entity.kind && it.itemId == entity.itemId && it.status == MediaStatus.PAUSED && it.startMs == entity.startMs }
            ?.let { resume(it.id); return it.id } // paused: continue it
        val id = dao.insert(entity)
        start(id)
        return id
    }

    private fun start(id: Long) {
        MediaJobService.start(context)
        running[id] = scope.launch(Dispatchers.IO) {
            try {
                val job = dao.get(id) ?: return@launch
                if (job.kind == MediaKind.RECORDING.name) {
                    record(job)
                } else {
                    downloadLock.withLock { download(dao.get(id) ?: return@withLock) }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                dao.get(id)?.let {
                    val failed = it.copy(status = MediaStatus.FAILED.name, error = e.userText(), finishedAt = System.currentTimeMillis())
                    dao.update(failed)
                    MediaNotifier.finished(context, failed.toModel(), ok = false)
                }
            } finally {
                running.remove(id)
                calls.remove(id)
                speeds.remove(id)
                stopRequested.remove(id)
            }
        }
    }

    // ---- downloads ----

    /**
     * One download, over a single connection to the provider (most IPTV accounts allow only one). When the connection
     * drops (no internet, the provider busy or briefly refusing), it waits and continues from where it stopped, for as
     * long as [GIVE_UP_MS] passes without any progress; then it is paused (Resume continues).
     */
    private suspend fun download(start: MediaJobEntity) {
        dao.update(start.copy(status = MediaStatus.RUNNING.name, error = null))
        var stuckSince = 0L
        var attempt = 0
        while (true) {
            val before = dao.get(start.id)?.let(::savedBytes) ?: 0L
            try {
                downloadOnce(dao.get(start.id) ?: return)
                return
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (!e.isTemporary()) throw e
                val job = dao.get(start.id) ?: return
                val now = System.currentTimeMillis()
                if (savedBytes(job) > before) {
                    stuckSince = 0L
                    attempt = 0
                }
                if (stuckSince == 0L) stuckSince = now
                if (now - stuckSince > GIVE_UP_MS) {
                    dao.update(job.copy(status = MediaStatus.PAUSED.name, bytes = savedBytes(job), error = "Paused: ${e.userText()} Tap Resume to continue."))
                    return
                }
                speeds.remove(start.id)
                dao.update(job.copy(bytes = savedBytes(job), error = "${e.userText()} Continuing by itself…"))
                attempt = (attempt + 1).coerceAtMost(5)
                delay(minOf(2_000L shl (attempt - 1), 30_000L))
            }
        }
    }

    /** A provider answer that is not a lasting refusal: try again later. */
    private class HttpFailure(val code: Int) : java.io.IOException("The provider answered $code.")

    /** The provider answered, but with nothing (or a page with a text) instead of a video. */
    private class NothingSent : Exception()

    /**
     * A request as the player makes it: with the headers the playlist asks for, and no compression (a server that
     * compresses holds a live stream back for half a minute).
     */
    private fun request(url: String, item: PlayableItem): Request.Builder =
        Request.Builder().url(url).header("Accept-Encoding", "identity").apply { item.headers.forEach { (name, value) -> header(name, value) } }

    private fun Exception.isTemporary(): Boolean = when (this) {
        is HttpFailure -> code != 400 && code != 404 && code != 410
        is java.io.IOException -> true
        else -> false
    }

    private suspend fun downloadOnce(start: MediaJobEntity) {
        val job = start.copy(status = MediaStatus.RUNNING.name)
        val item = playback.saveItem(job.toRequest()) // a fresh link each time (portal links are used once)
        try {
            saveVideo(job, item)
        } catch (e: Exception) {
            // Catch-up: the provider may use the other address format; tried when the first one gave nothing at all.
            val other = item.fallbackUrl
            val latest = dao.get(job.id) ?: throw e
            if (other == null || (e !is NothingSent && e !is HttpFailure) || savedBytes(latest) > 0) throw e
            saveVideo(latest, item.copy(url = other, fallbackUrl = null))
        }
    }

    /** Removes what was saved so far: the video starts again (or never came). */
    private suspend fun dropFile(job: MediaJobEntity): MediaJobEntity {
        job.fileUri?.let { storage.delete(Uri.parse(it)) }
        return job.copy(fileUri = null, fileName = null, bytes = 0).also { dao.update(it) }
    }

    private suspend fun saveVideo(start: MediaJobEntity, item: PlayableItem) {
        var job = start
        val url = item.url
        if (isHls(item)) {
            // HLS is saved segment by segment into a new file: an interrupted one starts again.
            saveHls(dropFile(job), item, until = { false })
            return
        }
        val extension = when (job.kind) {
            MediaKind.CATCHUP.name -> "ts"
            else -> extensionOf(url) ?: "mp4"
        }
        val uri = job.fileUri?.let(Uri::parse) ?: run {
            val (created, name) = storage.create(job.folder, fileNameFor(job, extension), MediaStorage.mimeFor(extension))
            job = job.copy(fileUri = created.toString(), fileName = name)
            dao.update(job)
            created
        }
        val have = if (job.bytes > 0) storage.size(uri) else 0L
        val call = downloadHttp.newCall(request(url, item).apply { if (have > 0) header("Range", "bytes=$have-") }.build())
        calls[job.id] = call
        val handle = currentCoroutineContext().job.invokeOnCompletion { call.cancel() }
        try { call.execute() } finally { handle.dispose() }.use { response ->
            if (response.code == 416 && have > 0) {
                // Asked to continue past the end: the file is already complete.
                finish(job.copy(bytes = have, totalBytes = have), uri)
                return
            }
            if (!response.isSuccessful) throw HttpFailure(response.code)
            val type = response.header("Content-Type").orEmpty().lowercase()
            // Something else than the video while continuing one: what is saved stays, and it is tried again later.
            if (have > 0 && ("mpegurl" in type || "text/html" in type)) throw java.io.IOException("Not the video.")
            if ("mpegurl" in type) {
                // The address leads to an HLS playlist after all.
                saveHls(dropFile(job), item.copy(url = response.request.url.toString(), mimeTypeHint = StreamAddress.HLS_MIME), until = { false })
                return
            }
            if ("text/html" in type) {
                dropFile(job)
                throw NothingSent()
            }
            // Connected again: the "continuing by itself" note goes.
            dao.get(job.id)?.takeIf { it.error != null }?.let { dao.update(it.copy(error = null)) }
            val append = response.code == 206 && have > 0
            val length = response.body.contentLength().takeIf { it > 0 }
            val total = length?.let { if (append) have + it else it }
            var done = if (append) have else 0L
            var lastSaved = System.currentTimeMillis()
            var savedDone = done
            storage.open(uri, append).buffered(BUFFER).use { out ->
                response.body.byteStream().use { input ->
                    val buffer = ByteArray(BUFFER)
                    while (true) {
                        currentCoroutineContext().ensureActive()
                        val n = input.read(buffer)
                        if (n < 0) break
                        out.write(buffer, 0, n)
                        done += n
                        val now = System.currentTimeMillis()
                        if (now - lastSaved > 1_000) {
                            noteSpeed(job.id, done - savedDone, now - lastSaved)
                            lastSaved = now
                            savedDone = done
                            dao.progress(job.id, done, total)
                        }
                    }
                }
            }
            if (total != null && done < total) throw java.io.IOException("The download stopped early.") // continues from here
            if (done == 0L) {
                dropFile(job)
                throw NothingSent()
            }
            finish(job.copy(bytes = done, totalBytes = total ?: done), uri)
        }
    }

    // ---- recordings ----

    private suspend fun record(start: MediaJobEntity) {
        var job = start.copy(status = MediaStatus.RUNNING.name)
        dao.update(job)
        val item = playback.saveItem(job.toRequest())
        val url = item.url
        val (uri, name) = storage.create(job.folder, fileNameFor(job, "ts"), MediaStorage.mimeFor("ts"))
        job = job.copy(fileUri = uri.toString(), fileName = name)
        dao.update(job)
        val written = AtomicLong()
        val out = storage.open(uri, append = false).buffered(BUFFER)
        val lock = Any()
        val write: (ByteArray, Int, Int) -> Unit = { b, o, l -> synchronized(lock) { out.write(b, o, l); written.addAndGet(l.toLong()) } }
        val stopAt = job.stopAtMs ?: (System.currentTimeMillis() + 4 * 3_600_000L)
        val shouldStop = { System.currentTimeMillis() >= stopAt || job.id in stopRequested }
        val progress = scope.launch {
            while (isActive) {
                delay(2_000)
                dao.progress(job.id, written.get(), null)
            }
        }
        var failures = 0
        try {
            while (!shouldStop()) {
                currentCoroutineContext().ensureActive()
                val before = written.get()
                try {
                    when {
                        // Watching this channel now: record the player's own stream (no second connection).
                        StreamTap.isOpen(url) -> {
                            val sink = StreamTap.Sink { b, o, l -> write(b, o, l) }
                            StreamTap.attach(url, sink)
                            try {
                                while (StreamTap.isOpen(url) && !shouldStop()) delay(250)
                            } finally {
                                StreamTap.detach(url, sink)
                            }
                        }
                        isHls(item) -> saveHls(job, item, until = shouldStop, write = write)
                        else -> streamTo(job.id, item, write, shouldStop)
                    }
                } catch (e: CancellationException) {
                    if (job.id in stopRequested) break else throw e
                } catch (e: Exception) {
                    if (shouldStop()) break
                    if (written.get() == before) failures++ else failures = 0
                    if (failures >= 8) throw UserFacingException("The channel stopped sending video (${e.userText()}).")
                    delay(1_500L * failures)
                }
            }
        } finally {
            progress.cancel()
            runCatching { synchronized(lock) { out.flush(); out.close() } }
        }
        if (written.get() == 0L) {
            storage.delete(uri)
            throw UserFacingException("Nothing was recorded: the channel sent no video.")
        }
        finish(job.copy(bytes = written.get(), totalBytes = written.get(), stopAtMs = System.currentTimeMillis()), uri)
    }

    /** Own connection to a live MPEG-TS stream, until [shouldStop]. */
    private suspend fun streamTo(id: Long, item: PlayableItem, write: (ByteArray, Int, Int) -> Unit, shouldStop: () -> Boolean) {
        val call = http.newCall(request(item.url, item).build())
        calls[id] = call
        // A blocking read cannot see the stop time: cancel the connection when it comes.
        val watchdog = scope.launch {
            while (isActive && !shouldStop()) delay(500)
            call.cancel()
        }
        try {
            call.execute().use { response ->
                if (!response.isSuccessful) throw UserFacingException("The provider answered ${response.code}.")
                response.body.byteStream().use { input ->
                    val buffer = ByteArray(BUFFER)
                    while (!shouldStop()) {
                        val n = input.read(buffer)
                        if (n < 0) break
                        write(buffer, 0, n)
                    }
                }
            }
        } catch (e: java.io.IOException) {
            if (!shouldStop()) throw e
        } finally {
            watchdog.cancel()
            calls.remove(id, call)
        }
    }

    // ---- HLS (M3U playlists that only offer .m3u8) ----

    /**
     * Saves an HLS stream's MPEG-TS segments into one file: a VOD playlist to its end, a live one until [until].
     * Encrypted streams are not saved.
     */
    private suspend fun saveHls(
        job: MediaJobEntity,
        item: PlayableItem,
        until: () -> Boolean,
        write: ((ByteArray, Int, Int) -> Unit)? = null,
    ) {
        var media = item.url.toHttpUrl()
        val first = get(media.toString(), item)
        if ("#EXT-X-STREAM-INF" in first) {
            // Master playlist: take the highest-quality variant.
            val lines = first.lines()
            val best = lines.indices.filter { lines[it].startsWith("#EXT-X-STREAM-INF") }
                .maxByOrNull { Regex("BANDWIDTH=(\\d+)").find(lines[it])?.groupValues?.get(1)?.toLongOrNull() ?: 0 }
                ?.let { i -> lines.drop(i + 1).firstOrNull { it.isNotBlank() && !it.startsWith("#") } }
                ?: throw UserFacingException("This stream has no playable variant.")
            media = media.resolve(best.trim()) ?: throw UserFacingException("This stream's address is not valid.")
        }
        var output: OutputStream? = null
        var uri: Uri? = null
        val sink: (ByteArray, Int, Int) -> Unit = write ?: run {
            val (created, name) = storage.create(job.folder, fileNameFor(job, "ts"), MediaStorage.mimeFor("ts"))
            uri = created
            dao.update(job.copy(fileUri = created.toString(), fileName = name))
            val out = storage.open(created, append = false).buffered(BUFFER)
            output = out
            val f: (ByteArray, Int, Int) -> Unit = { b, o, l -> out.write(b, o, l) }
            f
        }
        var last = -1L
        var bytes = 0L
        try {
            while (!until()) {
                currentCoroutineContext().ensureActive()
                val text = get(media.toString(), item)
                if ("#EXT-X-KEY" in text && "METHOD=NONE" !in text) throw UserFacingException("This stream is encrypted and cannot be saved.")
                if ("#EXT-X-MAP" in text) throw UserFacingException("This stream's format cannot be saved yet.")
                val sequence = Regex("#EXT-X-MEDIA-SEQUENCE:(\\d+)").find(text)?.groupValues?.get(1)?.toLongOrNull() ?: 0L
                val target = Regex("#EXT-X-TARGETDURATION:(\\d+)").find(text)?.groupValues?.get(1)?.toLongOrNull() ?: 6L
                val segments = text.lines().map { it.trim() }.filter { it.isNotEmpty() && !it.startsWith("#") }
                for ((i, segment) in segments.withIndex()) {
                    val number = sequence + i
                    if (number <= last) continue
                    if (until()) break
                    val segmentUrl = media.resolve(segment) ?: continue
                    val segmentStartBytes = bytes
                    val segmentStartMs = System.currentTimeMillis()
                    val call = http.newCall(request(segmentUrl.toString(), item).build())
                    calls[job.id] = call
                    call.execute().use { r ->
                        if (!r.isSuccessful) throw UserFacingException("The provider answered ${r.code}.")
                        r.body.byteStream().use { input ->
                            val buffer = ByteArray(BUFFER)
                            while (true) {
                                val n = input.read(buffer)
                                if (n < 0) break
                                sink(buffer, 0, n)
                                bytes += n
                            }
                        }
                    }
                    last = number
                    if (write == null) {
                        noteSpeed(job.id, bytes - segmentStartBytes, System.currentTimeMillis() - segmentStartMs)
                        dao.progress(job.id, bytes, null)
                    }
                }
                if ("#EXT-X-ENDLIST" in text) break
                delay(target * 500)
            }
        } finally {
            output?.let { runCatching { it.flush(); it.close() } }
        }
        uri?.let {
            if (bytes == 0L) {
                dropFile(dao.get(job.id) ?: job)
                throw NothingSent()
            }
            finish(job.copy(fileUri = it.toString(), bytes = bytes, totalBytes = bytes), it)
        }
    }

    private fun get(url: String, item: PlayableItem): String =
        http.newCall(request(url, item).build()).execute().use { r ->
            if (!r.isSuccessful) throw UserFacingException("The provider answered ${r.code}.")
            r.body.string()
        }

    // ---- helpers ----

    private suspend fun finish(job: MediaJobEntity, uri: Uri) {
        storage.publish(uri)
        val latest = dao.get(job.id) ?: job
        val done = job.copy(
            status = MediaStatus.DONE.name, error = null, fileName = latest.fileName ?: job.fileName,
            fileUri = uri.toString(), finishedAt = System.currentTimeMillis(),
        )
        dao.update(done)
        MediaNotifier.finished(context, done.toModel(), ok = true)
    }

    private fun fileNameFor(job: MediaJobEntity, extension: String): String {
        val base = when (job.kind) {
            MediaKind.EPISODE.name -> "${job.subtitle ?: "Series"} ${job.title.replace(" · ", " - ")}"
            MediaKind.CATCHUP.name -> "${job.subtitle?.substringBefore(" · ") ?: "Catch-up"} - ${job.title} - ${stamp(job.startMs ?: job.createdAt)}"
            MediaKind.RECORDING.name -> "${job.subtitle ?: "Recording"} - ${if (job.title != job.subtitle) "${job.title} - " else ""}${stamp(job.startMs ?: job.createdAt)}"
            else -> job.title
        }
        return MediaStorage.safeName(base) + "." + extension
    }

    private fun stamp(ms: Long): String = SimpleDateFormat("yyyy-MM-dd HHmm", Locale.US).format(Date(ms))

    private fun isHls(item: PlayableItem) = item.mimeTypeHint == StreamAddress.HLS_MIME || item.url.substringBefore('?').endsWith(".m3u8", ignoreCase = true)

    private fun extensionOf(url: String): String? =
        url.substringBefore('?').substringAfterLast('/').substringAfterLast('.', "").lowercase()
            .takeIf { it in setOf("mp4", "mkv", "avi", "m4v", "mov", "webm", "ts") }

    private fun Exception.userText(): String = (this as? UserFacingException)?.message
        ?: when (this) {
            is NothingSent -> "The provider sent no video for this."
            is java.net.UnknownHostException -> "No internet connection."
            is java.net.SocketTimeoutException -> "The provider did not answer in time."
            is java.io.IOException -> "The connection was interrupted."
            else -> message ?: "Something went wrong."
        }

    private fun MediaJobEntity.toRequest() =
        PlaybackRequest(playlistId, ContentKind.valueOf(contentKind), itemId, contextId, startMs, endMs, title)

    private fun MediaJobEntity.toModel() = MediaJob(
        id = id, kind = MediaKind.valueOf(kind), status = MediaStatus.valueOf(status), title = title, subtitle = subtitle, image = image,
        playlistId = playlistId, itemId = itemId, fileUri = fileUri, folder = folder, fileName = fileName, bytes = bytes,
        totalBytes = totalBytes, error = error, createdAt = createdAt, finishedAt = finishedAt, stopAtMs = stopAtMs, startMs = startMs, endMs = endMs,
        speedBytesPerSec = speeds[id]?.takeIf { status == MediaStatus.RUNNING.name && kind != MediaKind.RECORDING.name },
    )

    private companion object {
        const val BUFFER = 256 * 1024
        /** A download that makes no progress for this long (no internet) is paused instead of trying on. */
        const val GIVE_UP_MS = 30 * 60_000L
    }
}
