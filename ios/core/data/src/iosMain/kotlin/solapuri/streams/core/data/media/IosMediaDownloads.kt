@file:OptIn(kotlinx.cinterop.ExperimentalForeignApi::class, kotlinx.cinterop.BetaInteropApi::class)

package solapuri.streams.core.data.media

import kotlinx.cinterop.readBytes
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
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import platform.Foundation.NSData
import platform.Foundation.NSDate
import platform.Foundation.NSDateFormatter
import platform.Foundation.NSDocumentDirectory
import platform.Foundation.NSError
import platform.Foundation.NSFileHandle
import platform.Foundation.NSFileManager
import platform.Foundation.NSFileSize
import platform.Foundation.NSHTTPURLResponse
import platform.Foundation.NSHTTPCookie
import platform.Foundation.NSHTTPCookieDomain
import platform.Foundation.NSHTTPCookieName
import platform.Foundation.NSHTTPCookiePath
import platform.Foundation.NSHTTPCookieValue
import platform.Foundation.NSLocale
import platform.Foundation.NSMutableURLRequest
import platform.Foundation.NSNumber
import platform.Foundation.NSString
import platform.Foundation.NSURLErrorCannotFindHost
import platform.Foundation.NSURLErrorNotConnectedToInternet
import platform.Foundation.NSURLErrorTimedOut
import platform.Foundation.NSUTF8StringEncoding
import platform.Foundation.NSSearchPathForDirectoriesInDomains
import platform.Foundation.NSURL
import platform.Foundation.NSURLResponse
import platform.Foundation.NSURLSession
import platform.Foundation.NSURLSessionConfiguration
import platform.Foundation.NSURLSessionDataDelegateProtocol
import platform.Foundation.NSURLSessionDataTask
import platform.Foundation.NSURLSessionResponseAllow
import platform.Foundation.NSURLSessionResponseCancel
import platform.Foundation.NSURLSessionResponseDisposition
import platform.Foundation.NSURLSessionTask
import platform.Foundation.NSUserDomainMask
import platform.Foundation.closeFile
import platform.Foundation.create
import platform.Foundation.dataTaskWithRequest
import platform.Foundation.dateWithTimeIntervalSince1970
import platform.Foundation.fileHandleForWritingAtPath
import platform.Foundation.seekToEndOfFile
import platform.Foundation.setValue
import platform.Foundation.truncateFileAtOffset
import platform.Foundation.writeData
import platform.UIKit.UIApplication
import platform.UIKit.UIBackgroundTaskInvalid
import platform.darwin.NSObject
import solapuri.streams.core.data.PlaybackRepository
import solapuri.streams.core.data.AppOptions
import solapuri.streams.core.data.Opt
import solapuri.streams.core.data.OptionsRepository
import solapuri.streams.core.data.cancelNotice
import solapuri.streams.core.data.notifyAt
import solapuri.streams.core.data.UserFacingException
import solapuri.streams.core.data.nowMs
import solapuri.streams.core.database.MediaJobEntity
import solapuri.streams.core.database.ChannelEntity
import solapuri.streams.core.database.StreamsDatabase
import solapuri.streams.core.model.ContentKind
import solapuri.streams.core.model.PlayableItem
import solapuri.streams.core.model.StreamAddress
import solapuri.streams.core.model.PlaybackRequest
import kotlin.concurrent.Volatile

/**
 * iOS downloads (movies, episodes, catch-up) and live recordings, saved in the app's Documents/Solapuri/ (visible in
 * the Files app), following Android's MediaJobs: jobs in the database, one download at a time, recordings at once,
 * an interrupted download continues by itself where it stopped (HTTP Range), HLS is saved piece by piece.
 * shortcut: jobs run while the app is open plus the short time iOS allows after leaving it (background task), and a
 * recording always opens its own provider connection (Android taps the player's stream).
 */
class IosMediaDownloads(
    private val db: StreamsDatabase,
    private val playback: PlaybackRepository,
    private val options: OptionsRepository,
    private val scope: CoroutineScope,
    private val userAgent: (String) -> String,
) : MediaDownloads {
    private val dao get() = db.mediaJobs()
    private val running = solapuri.streams.core.data.concurrentMapOf<Long, Job>()
    private val stopRequested = solapuri.streams.core.data.concurrentSetOf<Long>()
    private val downloadLock = Mutex()

    /** Download speed of each running download, bytes per second (shown with its progress). */
    private val speeds = solapuri.streams.core.data.concurrentMapOf<Long, Long>()

    /** [bytes] arrived in [ms]: updates the job's speed, smoothed so the number does not jump around. */
    private fun noteSpeed(id: Long, bytes: Long, ms: Long) {
        if (ms <= 0 || bytes < 0) return
        val now = bytes * 1000 / ms
        speeds[id] = speeds[id]?.let { (it * 3 + now * 2) / 5 } ?: now
    }

    /** Cookies the providers set, for all requests of the downloads (the pieces of a stream need the playlist's). */
    private val cookies = NSURLSessionConfiguration.ephemeralSessionConfiguration.HTTPCookieStorage

    /** "host|name" -> the value the playlist gave last: only a new one replaces what the server has set since. */
    private val givenCookies = solapuri.streams.core.data.concurrentMapOf<String, String>()

    override val jobs: StateFlow<List<MediaJob>> = dao.observeAll()
        .map { list -> list.map { it.toModel() } }
        .stateIn(scope, SharingStarted.Eagerly, emptyList())

    override val recordingChannels: Flow<Set<String>> =
        jobs.map { list -> list.filter { it.kind == MediaKind.RECORDING && it.active }.map { it.itemId }.toSet() }

    /**
     * At start: jobs left running when the app was closed were interrupted. Downloads are paused (Resume continues where
     * they stopped); recordings end. Then planned recordings are started when their time comes.
     */
    fun onAppStart() {
        val processStart = nowMs()
        scope.launch {
            dao.active().filter { it.createdAt < processStart }.forEach { job ->
                dao.update(
                    if (job.kind == MediaKind.RECORDING.name) {
                        job.copy(status = MediaStatus.FAILED.name, error = "Stopped when the app was closed.", finishedAt = nowMs())
                    } else {
                        job.copy(status = MediaStatus.PAUSED.name, bytes = savedBytes(job), error = null)
                    },
                )
            }
            while (true) {
                runCatching { dao.scheduled().forEach { startIfDue(it) } }
                delay(5_000)
            }
        }
    }

    private suspend fun startIfDue(job: MediaJobEntity) {
        val now = nowMs()
        if ((job.startMs ?: 0L) - options.options.value.int(Opt.RECORD_BEFORE) * 60_000L > now) return
        cancelNotice(noticeId(job.id))
        if ((job.stopAtMs ?: 0L) <= now) {
            dao.update(job.copy(status = MediaStatus.FAILED.name, error = "Missed: the app was not open at that time.", finishedAt = now))
            return
        }
        dao.update(job.copy(status = MediaStatus.QUEUED.name, startMs = now, createdAt = now))
        start(job.id)
    }

    private fun noticeId(id: Long) = "recording-$id"

    /** Bytes of a download already in its file (what Resume continues from). */
    private fun savedBytes(job: MediaJobEntity): Long = job.fileUri?.let { sizeOf(pathOf(it)) } ?: job.bytes

    override fun pause(id: Long) {
        scope.launch {
            val job = dao.get(id) ?: return@launch
            if (job.kind == MediaKind.RECORDING.name || (job.status != MediaStatus.QUEUED.name && job.status != MediaStatus.RUNNING.name)) return@launch
            running.remove(id)?.cancelAndJoin() // the file is complete up to here once the download has stopped
            val latest = dao.get(id) ?: return@launch
            dao.update(latest.copy(status = MediaStatus.PAUSED.name, bytes = savedBytes(latest), error = null))
        }
    }

    override suspend fun downloadMovie(playlistId: Long, movieId: String): Long {
        val movie = db.movies().get(playlistId, movieId) ?: throw UserFacingException("Movie not found. Refresh the playlist.")
        return enqueue(
            MediaJobEntity(
                kind = MediaKind.MOVIE.name, status = MediaStatus.QUEUED.name, title = movie.name, subtitle = null, image = movie.poster,
                playlistId = playlistId, contentKind = ContentKind.MOVIE.name, itemId = movie.id, contextId = null, startMs = null, endMs = null,
                stopAtMs = null, fileUri = null, folder = MOVIES, fileName = null, createdAt = nowMs(),
            ),
        )
    }

    override suspend fun downloadEpisode(playlistId: Long, episodeId: String): Long {
        val episode = db.episodes().get(playlistId, episodeId) ?: throw UserFacingException("Episode not found. Open the series again.")
        val series = db.series().get(playlistId, episode.seriesId)
        val seriesName = series?.name ?: "Series"
        return enqueue(
            MediaJobEntity(
                kind = MediaKind.EPISODE.name, status = MediaStatus.QUEUED.name,
                title = "S${two(episode.season)}E${two(episode.number)} · ${episode.title}", subtitle = seriesName, image = episode.image ?: series?.cover,
                playlistId = playlistId, contentKind = ContentKind.EPISODE.name, itemId = episode.id, contextId = episode.seriesId, startMs = null, endMs = null,
                stopAtMs = null, fileUri = null, folder = "$SERIES/${safeName(seriesName)}", fileName = null, createdAt = nowMs(),
            ),
        )
    }

    override suspend fun downloadCatchUp(request: PlaybackRequest, programme: String, channelName: String): Long {
        require(request.kind == ContentKind.CATCHUP)
        return enqueue(
            MediaJobEntity(
                kind = MediaKind.CATCHUP.name, status = MediaStatus.QUEUED.name, title = programme, subtitle = "$channelName · ${stamp(request.startMs ?: 0)}",
                image = null, playlistId = request.playlistId, contentKind = ContentKind.CATCHUP.name, itemId = request.itemId, contextId = request.contextId,
                startMs = request.startMs, endMs = request.endMs, stopAtMs = null, fileUri = null, folder = CATCH_UP, fileName = null, createdAt = nowMs(),
            ),
        )
    }

    override suspend fun record(playlistId: Long, channelId: String, stopAtMs: Long, programme: String?): Long {
        val channel = db.channels().get(playlistId, channelId) ?: throw UserFacingException("Channel not found. Refresh the playlist.")
        if (!playback.canSave(playlistId, channelId)) throw UserFacingException(PlaybackRepository.NOT_RECORDABLE)
        jobs.value.firstOrNull { it.kind == MediaKind.RECORDING && it.active && it.itemId == channelId }?.let { return it.id }
        val id = dao.insert(recordingOf(channel, MediaStatus.QUEUED, programme, nowMs(), null, stopAtMs))
        start(id)
        return id
    }

    private fun recordingOf(channel: ChannelEntity, status: MediaStatus, programme: String?, startMs: Long, endMs: Long?, stopAtMs: Long) = MediaJobEntity(
        kind = MediaKind.RECORDING.name, status = status.name, title = programme?.takeIf { it.isNotBlank() } ?: channel.name,
        subtitle = channel.name, image = channel.logo, playlistId = channel.playlistId, contentKind = ContentKind.LIVE.name, itemId = channel.id,
        contextId = null, startMs = startMs, endMs = endMs, stopAtMs = stopAtMs, fileUri = null,
        folder = RECORDINGS, fileName = null, createdAt = nowMs(),
    )

    /** iOS records only while the app is open: a notification says so when the time comes and the app is not. */
    override suspend fun schedule(playlistId: Long, channelId: String, title: String, startMs: Long, endMs: Long, options: AppOptions) {
        val channel = db.channels().get(playlistId, channelId) ?: throw UserFacingException("Channel not found. Refresh the playlist.")
        if (!playback.canSave(playlistId, channelId)) throw UserFacingException(PlaybackRepository.NOT_RECORDABLE)
        if (jobs.value.any { it.isScheduledFor(playlistId, channelId, startMs) }) return
        val id = dao.insert(recordingOf(channel, MediaStatus.SCHEDULED, title, startMs, endMs, endMs + options.int(Opt.RECORD_AFTER) * 60_000L))
        notifyAt(noticeId(id), "Time to record: $title", "Open Solapuri Streams to record ${channel.name}.", startMs - options.int(Opt.RECORD_BEFORE) * 60_000L)
    }

    override suspend fun cancelScheduled(playlistId: Long) = dao.scheduled().filter { it.playlistId == playlistId }.forEach {
        cancelNotice(noticeId(it.id))
        dao.delete(it.id)
    }

    override fun stopRecording(id: Long) {
        stopRequested += id
    }

    override fun cancel(id: Long) {
        scope.launch {
            val job = dao.get(id) ?: return@launch
            if (job.kind == MediaKind.RECORDING.name) {
                stopRecording(id)
                return@launch
            }
            running.remove(id)?.cancel()
            job.fileUri?.let(::deleteFile)
            dao.update(job.copy(status = MediaStatus.CANCELLED.name, fileUri = null, finishedAt = nowMs()))
        }
    }

    override fun retry(id: Long) {
        scope.launch {
            val job = dao.get(id) ?: return@launch
            if (job.kind == MediaKind.RECORDING.name || running.containsKey(id)) return@launch
            dao.update(job.copy(status = MediaStatus.QUEUED.name, error = null, finishedAt = null))
            start(id)
        }
    }

    override fun remove(id: Long, deleteFile: Boolean) {
        scope.launch {
            val job = dao.get(id) ?: return@launch
            if (job.status == MediaStatus.SCHEDULED.name) cancelNotice(noticeId(id))
            running.remove(id)?.cancel()
            if (deleteFile || job.status != MediaStatus.DONE.name) job.fileUri?.let(::deleteFile)
            dao.delete(id)
        }
    }

    private suspend fun enqueue(entity: MediaJobEntity): Long {
        jobs.value.firstOrNull { it.kind.name == entity.kind && it.itemId == entity.itemId && it.active && entity.kind != MediaKind.CATCHUP.name }
            ?.let { return it.id }
        jobs.value.firstOrNull { it.kind.name == entity.kind && it.itemId == entity.itemId && it.status == MediaStatus.PAUSED && it.startMs == entity.startMs }
            ?.let { resume(it.id); return it.id } // paused: continue it
        val id = dao.insert(entity)
        start(id)
        return id
    }

    private fun start(id: Long) {
        running[id] = scope.launch {
            val background = withContext(Dispatchers.Main) { beginBackground() }
            try {
                val job = dao.get(id) ?: return@launch
                if (job.kind == MediaKind.RECORDING.name) record(job) else downloadLock.withLock { download(dao.get(id) ?: return@withLock) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                dao.get(id)?.let { dao.update(it.copy(status = MediaStatus.FAILED.name, error = e.message ?: "Something went wrong", finishedAt = nowMs())) }
            } finally {
                running.remove(id)
                stopRequested.remove(id)
                speeds.remove(id)
                withContext(Dispatchers.Main + kotlinx.coroutines.NonCancellable) { endBackground(background) }
            }
        }
    }

    /**
     * One download, over a single connection to the provider. When the connection drops (no internet, the provider busy
     * or briefly refusing), it waits and continues from where it stopped, until [GIVE_UP_MS] pass without any progress;
     * then it is paused (Resume continues).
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
                if (e !is Interrupted && (e !is HttpFailure || e.code in setOf(400, 404, 410))) throw e
                val job = dao.get(start.id) ?: return
                val now = nowMs()
                if (savedBytes(job) > before) {
                    stuckSince = 0L
                    attempt = 0
                }
                if (stuckSince == 0L) stuckSince = now
                if (now - stuckSince > GIVE_UP_MS) {
                    dao.update(job.copy(status = MediaStatus.PAUSED.name, bytes = savedBytes(job), error = "Paused: ${e.message} Tap Resume to continue."))
                    return
                }
                speeds.remove(start.id)
                dao.update(job.copy(bytes = savedBytes(job), error = "${e.message} Continuing by itself…"))
                attempt = (attempt + 1).coerceAtMost(5)
                delay(minOf(2_000L shl (attempt - 1), 30_000L))
            }
        }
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
        job.fileUri?.let(::deleteFile)
        return job.copy(fileUri = null, fileName = null, bytes = 0).also { dao.update(it) }
    }

    private suspend fun newFile(job: MediaJobEntity, extension: String): Pair<MediaJobEntity, String> {
        val path = createFile(job.folder, fileNameFor(job, extension))
        return job.copy(fileUri = uriOf(path), fileName = path.substringAfterLast('/')).also { dao.update(it) } to path
    }

    private suspend fun saveVideo(start: MediaJobEntity, item: PlayableItem) {
        if (isHls(item)) {
            // HLS is saved piece by piece into a new file: an interrupted one starts again.
            val (job, path) = newFile(dropFile(start), "ts")
            return saveHls(job, item, path, until = { false })
        }
        val extension = if (start.kind == MediaKind.CATCHUP.name) "ts" else extensionOf(item.url) ?: "mp4"
        val (job, path) = start.fileUri?.let { start to pathOf(it) } ?: newFile(start, extension)
        val have = if (job.bytes > 0) sizeOf(path) else 0L
        val answer = fetch(job.id, item.url, item, path, have) { bytes, length ->
            dao.progress(job.id, bytes, length)
        }
        when {
            // Asked to continue past the end: the file is already complete.
            answer.status == 416 && have > 0 -> return finish(job.copy(bytes = have, totalBytes = have))
            // Something else than the video while continuing one: what is saved stays, and it is tried again later.
            answer.playlist && have > 0 || answer.page && have > 0 -> throw Interrupted("The provider did not send the video.")
            // The address leads to an HLS playlist after all.
            answer.playlist -> {
                val (again, target) = newFile(dropFile(job), "ts")
                return saveHls(again, item.copy(url = answer.address ?: item.url), target, until = { false })
            }
            answer.page || answer.bytes == 0L -> {
                dropFile(job)
                throw NothingSent()
            }
            answer.total != null && answer.bytes < answer.total!! -> throw Interrupted("The download stopped early.")
        }
        finish(job.copy(bytes = answer.bytes, totalBytes = answer.total ?: answer.bytes))
    }

    private suspend fun record(start: MediaJobEntity) {
        dao.update(start.copy(status = MediaStatus.RUNNING.name))
        val item = playback.saveItem(start.toRequest())
        val (job, path) = newFile(start.copy(status = MediaStatus.RUNNING.name), "ts")
        val stopAt = job.stopAtMs ?: (nowMs() + 4 * 3_600_000L)
        val shouldStop = { nowMs() >= stopAt || job.id in stopRequested }
        var hls = isHls(item)
        var failures = 0
        while (!shouldStop()) {
            val before = sizeOf(path)
            try {
                if (hls) saveHls(job, item, path, until = shouldStop, live = true)
                else fetch(job.id, item.url, item, path, before, live = true, shouldStop = shouldStop) { bytes, _ -> dao.progress(job.id, bytes, null) }.let { answer ->
                    if (answer.playlist) hls = true
                    if (answer.page) throw NothingSent()
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (shouldStop()) break
                if (e is UserFacingException) throw e
                if (sizeOf(path) == before) failures++ else failures = 0
                if (failures >= 8) {
                    if (before > 0) break // what was recorded is kept
                    deleteFile(job.fileUri!!)
                    throw UserFacingException("The channel stopped sending video. ${e.message}")
                }
                delay(1_500L * failures)
            }
        }
        val written = sizeOf(path)
        if (written == 0L) {
            deleteFile(job.fileUri!!)
            throw UserFacingException("Nothing was recorded: the channel sent no video.")
        }
        finish(job.copy(bytes = written, totalBytes = written, stopAtMs = nowMs()))
    }

    /** Saves an HLS stream's MPEG-TS pieces into [path]: a film to its end, a [live] channel until [until]. Encrypted streams are not saved. */
    private suspend fun saveHls(job: MediaJobEntity, item: PlayableItem, path: String, until: () -> Boolean, live: Boolean = false) {
        var (text, address) = playlistText(item.url, item)
        hlsVariant(text)?.let { best ->
            val (variant, at) = playlistText(resolveUrl(address, best), item)
            text = variant
            address = at
        }
        var last = -1L
        var bytes = sizeOf(path)
        while (!until()) {
            currentCoroutineContext().ensureActive()
            val list = HlsPieces.of(text)
            for ((number, piece) in list.pieces) {
                if (number <= last) continue
                if (until()) break
                val answer = fetch(job.id, resolveUrl(address, piece), item, path, bytes, live = true, shouldStop = if (live) until else null) { n, _ -> dao.progress(job.id, n, null) }
                if (answer.status >= 400) throw HttpFailure(answer.status)
                bytes = answer.bytes
                last = number
            }
            if (list.ended) break
            delay(list.targetSecs * 500)
            text = playlistText(address, item).first
        }
        if (live) return
        if (bytes == 0L) {
            dropFile(dao.get(job.id) ?: job)
            throw NothingSent()
        }
        finish(job.copy(bytes = bytes, totalBytes = bytes))
    }

    /** The text of an HLS playlist and the address it finally came from (its pieces count from there). */
    private suspend fun playlistText(url: String, item: PlayableItem): Pair<String, String> {
        val session = NSURLSession.sessionWithConfiguration(configuration())
        try {
            return suspendCancellableCoroutine { cont ->
                val task = session.dataTaskWithRequest(request(url, item)) { data, response, error ->
                    val status = (response as? NSHTTPURLResponse)?.statusCode?.toInt() ?: 200
                    val result = when {
                        error != null -> Result.failure(interrupted(error))
                        status >= 400 -> Result.failure(HttpFailure(status))
                        else -> Result.success((data?.let { NSString.create(it, NSUTF8StringEncoding)?.toString() }.orEmpty()) to (response?.URL?.absoluteString ?: url))
                    }
                    if (cont.isActive) cont.resumeWith(result)
                }
                cont.invokeOnCancellation { task.cancel() }
                task.resume()
            }
        } finally {
            session.finishTasksAndInvalidate()
        }
    }

    private fun configuration() = NSURLSessionConfiguration.ephemeralSessionConfiguration.apply {
        timeoutIntervalForRequest = 30.0 // a dead connection (internet gone) is noticed within half a minute
        HTTPCookieStorage = cookies
    }

    /**
     * A request as the player makes it: with the headers the playlist asks for, and no compression (a server that
     * compresses holds a live stream back). Given cookies join the ones the server sets (a newer one of a name wins).
     */
    private fun request(url: String, item: PlayableItem): NSMutableURLRequest {
        val address = NSURL.URLWithString(url) ?: throw UserFacingException("This address is not valid.")
        val request = NSMutableURLRequest(uRL = address)
        request.setValue(userAgent(url), forHTTPHeaderField = "User-Agent")
        request.setValue("identity", forHTTPHeaderField = "Accept-Encoding")
        item.headers.forEach { (name, value) -> if (!name.equals("Cookie", ignoreCase = true)) request.setValue(value, forHTTPHeaderField = name) }
        val given = item.headers.entries.firstOrNull { it.key.equals("Cookie", ignoreCase = true) }?.value
        if (given != null) {
            given.split(';').map { it.trim() }.filter { '=' in it }.forEach { pair ->
                val key = "${address.host}|${pair.substringBefore('=')}"
                if (givenCookies[key] == pair) return@forEach
                givenCookies[key] = pair
                NSHTTPCookie.cookieWithProperties(
                    mapOf<Any?, Any?>(NSHTTPCookieName to pair.substringBefore('='), NSHTTPCookieValue to pair.substringAfter('='), NSHTTPCookieDomain to address.host, NSHTTPCookiePath to "/"),
                )?.let { cookies?.setCookie(it) }
            }
        }
        return request
    }

    /**
     * Streams [url] into [path] from byte [have] (Range when > 0) until it ends or [shouldStop]; [progress] about once a
     * second. [live]: continues the file whatever the server answers. An answer that is no video is not written.
     */
    private suspend fun fetch(
        id: Long,
        url: String,
        item: PlayableItem,
        path: String,
        have: Long,
        live: Boolean = false,
        shouldStop: (() -> Boolean)? = null,
        progress: suspend (Long, Long?) -> Unit,
    ): FileSink {
        val sink = FileSink(path, have, live)
        val request = request(url, item)
        if (have > 0 && !live) request.setValue("bytes=$have-", forHTTPHeaderField = "Range")
        val session = NSURLSession.sessionWithConfiguration(configuration(), delegate = sink, delegateQueue = null)
        val task = session.dataTaskWithRequest(request)
        val watcher = scope.launch {
            var last = have
            var at = nowMs()
            while (isActive) {
                delay(1_000)
                if (shouldStop?.invoke() == true) task.cancel()
                if (sink.bytes != last) {
                    val now = nowMs()
                    noteSpeed(id, sink.bytes - last, now - at)
                    // Connected again: the "continuing by itself" note goes.
                    if (last == have) dao.get(id)?.takeIf { it.error != null }?.let { dao.update(it.copy(error = null)) }
                    last = sink.bytes
                    at = now
                    progress(sink.bytes, sink.total)
                }
            }
        }
        try {
            val error = suspendCancellableCoroutine { cont ->
                sink.onDone = { error -> if (cont.isActive) cont.resumeWith(Result.success(error)) }
                cont.invokeOnCancellation { task.cancel() }
                task.resume()
            }
            if (sink.pieces) throw UserFacingException(PlaybackRepository.NOT_RECORDABLE)
            if (sink.full) throw UserFacingException("There is not enough free space on this device.")
            if (sink.status == 416 || sink.playlist || sink.page) return sink
            if (sink.status >= 400) throw HttpFailure(sink.status)
            if (error != null && shouldStop?.invoke() != true) throw interrupted(error)
        } finally {
            watcher.cancel()
            sink.close()
            session.finishTasksAndInvalidate()
        }
        progress(sink.bytes, sink.total)
        return sink
    }

    private suspend fun finish(job: MediaJobEntity) {
        val latest = dao.get(job.id) ?: job
        dao.update(job.copy(status = MediaStatus.DONE.name, error = null, fileUri = latest.fileUri ?: job.fileUri, fileName = latest.fileName ?: job.fileName, finishedAt = nowMs()))
    }

    private fun fileNameFor(job: MediaJobEntity, extension: String): String {
        val base = when (job.kind) {
            MediaKind.EPISODE.name -> "${job.subtitle ?: "Series"} ${job.title.replace(" · ", " - ")}"
            MediaKind.CATCHUP.name -> "${job.subtitle?.substringBefore(" · ") ?: "Catch-up"} - ${job.title} - ${stamp(job.startMs ?: job.createdAt)}"
            MediaKind.RECORDING.name -> "${job.subtitle ?: "Recording"} - ${if (job.title != job.subtitle) "${job.title} - " else ""}${stamp(job.startMs ?: job.createdAt)}"
            else -> job.title
        }
        return safeName(base) + "." + extension
    }

    private fun MediaJobEntity.toRequest() =
        PlaybackRequest(playlistId, ContentKind.valueOf(contentKind), itemId, contextId, startMs, endMs, title)

    private fun MediaJobEntity.toModel() = MediaJob(
        id = id, kind = MediaKind.valueOf(kind), status = MediaStatus.valueOf(status), title = title, subtitle = subtitle, image = image,
        playlistId = playlistId, itemId = itemId, fileUri = fileUri?.let { uriOf(pathOf(it)) }, folder = folder, fileName = fileName, bytes = bytes,
        totalBytes = totalBytes, error = error, createdAt = createdAt, finishedAt = finishedAt, stopAtMs = stopAtMs, startMs = startMs, endMs = endMs,
        speedBytesPerSec = speeds[id]?.takeIf { status == MediaStatus.RUNNING.name && kind != MediaKind.RECORDING.name },
    )

    private companion object {
        const val MOVIES = "Movie"
        const val SERIES = "Series"
        const val CATCH_UP = "Catch-Up"
        const val RECORDINGS = "Recordings"
        /** A download that makes no progress for this long (no internet) is paused instead of trying on. */
        const val GIVE_UP_MS = 30 * 60_000L
    }
}

actual val SAVED_FOLDER: String = "Files › Solapuri Streams › $MEDIA_ROOT"

/** The provider answered with an error. */
private class HttpFailure(val code: Int) : Exception("The provider answered $code.")

/** The connection broke: worth trying again. */
private class Interrupted(message: String) : Exception(message)

/** The provider answered, but with nothing (or a page with a text) instead of a video. */
private class NothingSent : Exception("The provider sent no video for this.")

private fun interrupted(error: NSError) = Interrupted(
    when (error.code) {
        NSURLErrorNotConnectedToInternet, NSURLErrorCannotFindHost -> "No internet connection."
        NSURLErrorTimedOut -> "The provider did not answer in time."
        else -> "The connection was interrupted."
    },
)

/** Receives a data task's bytes into a file (on the session's own queue). */
private class FileSink(private val path: String, private val have: Long, private val live: Boolean) : NSObject(), NSURLSessionDataDelegateProtocol {
    @Volatile var bytes = have
    @Volatile var total: Long? = null
    @Volatile var status = 0
    /** The answer is an HLS playlist / a web page, not a video (nothing is written then). */
    @Volatile var playlist = false
    @Volatile var page = false
    /** A DASH or SmoothStreaming manifest: the video comes in separate pieces. */
    @Volatile var pieces = false
    private var looked = false
    @Volatile var address: String? = null
    @Volatile var full = false
    var onDone: (NSError?) -> Unit = {}
    private var handle: NSFileHandle? = null

    override fun URLSession(session: NSURLSession, dataTask: NSURLSessionDataTask, didReceiveResponse: NSURLResponse, completionHandler: (NSURLSessionResponseDisposition) -> Unit) {
        status = (didReceiveResponse as? NSHTTPURLResponse)?.statusCode?.toInt() ?: 200
        address = didReceiveResponse.URL?.absoluteString
        val type = didReceiveResponse.MIMEType.orEmpty().lowercase()
        playlist = status < 400 && "mpegurl" in type
        page = status < 400 && "text/html" in type
        if (status >= 400 || playlist || page) {
            completionHandler(NSURLSessionResponseCancel)
            return
        }
        val file = NSFileHandle.fileHandleForWritingAtPath(path)
        val append = live || (status == 206 && have > 0)
        if (append) file?.seekToEndOfFile() else {
            file?.truncateFileAtOffset(0u)
            bytes = 0
        }
        handle = file
        total = didReceiveResponse.expectedContentLength.takeIf { it > 0 && !live }?.let { if (append) have + it else it }
        completionHandler(NSURLSessionResponseAllow)
    }

    override fun URLSession(session: NSURLSession, dataTask: NSURLSessionDataTask, didReceiveData: NSData) {
        // Servers do not always say what they send: the first bytes do.
        if (!looked && !playlist) {
            looked = true
            val head = didReceiveData.bytes?.readBytes(minOf(didReceiveData.length.toLong(), 1_024L).toInt())?.decodeToString().orEmpty()
            playlist = head.trimStart('\uFEFF', ' ', '\r', '\n').startsWith("#EXTM3U")
            pieces = StreamAddress.manifestType(head).let { it == StreamAddress.DASH_MIME || it == StreamAddress.SMOOTH_MIME }
        }
        if (playlist || pieces) {
            dataTask.cancel()
            return
        }
        // writeData without "error" ends the app when the disk is full.
        if (handle?.writeData(didReceiveData, error = null) != true) {
            full = true
            dataTask.cancel()
            return
        }
        bytes += didReceiveData.length.toLong()
    }

    override fun URLSession(session: NSURLSession, task: NSURLSessionTask, didCompleteWithError: NSError?) = onDone(didCompleteWithError)

    fun close() {
        handle?.closeFile()
        handle = null
    }
}

private fun two(n: Int) = n.toString().padStart(2, '0')

private fun safeName(text: String): String =
    text.replace(Regex("[\\\\/:*?\"<>|\\p{Cntrl}]"), " ").replace(Regex("\\s+"), " ").trim().take(120).ifEmpty { "Video" }

private fun stamp(ms: Long): String = NSDateFormatter().apply {
    locale = NSLocale(localeIdentifier = "en_US_POSIX")
    dateFormat = "yyyy-MM-dd HHmm"
}.stringFromDate(NSDate.dateWithTimeIntervalSince1970(ms / 1000.0))

private fun isHls(item: PlayableItem) = item.mimeTypeHint == StreamAddress.HLS_MIME || item.url.substringBefore('?').endsWith(".m3u8", ignoreCase = true)

/** [part] of an HLS playlist, as a full address. */
private fun resolveUrl(playlist: String, part: String): String =
    NSURL.URLWithString(part, relativeToURL = NSURL.URLWithString(playlist))?.absoluteString ?: throw UserFacingException("This stream's address is not valid.")

private fun extensionOf(url: String): String? =
    url.substringBefore('?').substringAfterLast('/').substringAfterLast('.', "").lowercase()
        .takeIf { it in setOf("mp4", "mkv", "avi", "m4v", "mov", "webm", "ts") }

/** Documents/Solapuri/<folder>/<name>, with " (2)" etc. when the name is taken. */
private fun createFile(folder: String, name: String): String {
    val dir = "${documents()}/$MEDIA_ROOT/$folder"
    val files = NSFileManager.defaultManager
    files.createDirectoryAtPath(dir, withIntermediateDirectories = true, attributes = null, error = null)
    val stem = name.substringBeforeLast('.')
    val ext = name.substringAfterLast('.', "")
    var path = "$dir/$name"
    var n = 2
    while (files.fileExistsAtPath(path)) path = "$dir/$stem (${n++}).$ext"
    files.createFileAtPath(path, contents = null, attributes = null)
    return path
}

private fun uriOf(path: String): String = NSURL.fileURLWithPath(path).absoluteString ?: "file://$path"

/** iOS moves the app's folders with every new version: a saved file is looked for in today's Documents folder. */
private fun pathOf(uri: String): String {
    val saved = NSURL.URLWithString(uri)?.path ?: uri.removePrefix("file://")
    val inside = saved.substringAfter("/Documents/$MEDIA_ROOT/", "")
    return if (inside.isEmpty()) saved else "${documents()}/$MEDIA_ROOT/$inside"
}

private fun documents() = NSSearchPathForDirectoriesInDomains(NSDocumentDirectory, NSUserDomainMask, true).first() as String

private fun sizeOf(path: String): Long =
    (NSFileManager.defaultManager.attributesOfItemAtPath(path, error = null)?.get(NSFileSize) as? NSNumber)?.longLongValue ?: 0L

private fun deleteFile(uri: String) {
    NSFileManager.defaultManager.removeItemAtPath(pathOf(uri), error = null)
}

/** A little more time to finish after the user leaves the app (iOS decides how long). */
private fun beginBackground(): ULong {
    val app = UIApplication.sharedApplication
    var id: ULong = UIBackgroundTaskInvalid
    id = app.beginBackgroundTaskWithExpirationHandler {
        app.endBackgroundTask(id)
        id = UIBackgroundTaskInvalid
    }
    return id
}

private fun endBackground(id: ULong) {
    if (id != UIBackgroundTaskInvalid) UIApplication.sharedApplication.endBackgroundTask(id)
}
