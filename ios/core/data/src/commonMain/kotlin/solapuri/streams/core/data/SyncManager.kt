package solapuri.streams.core.data

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.IO
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import solapuri.streams.source.xtream.SourceHttp
import solapuri.streams.source.xtream.toHttpUrlOrNull
import kotlin.math.roundToLong
import solapuri.streams.core.database.CategoryEntity
import solapuri.streams.core.database.CategoryPrefEntity
import solapuri.streams.core.database.ChannelEntity
import solapuri.streams.core.database.EpisodeEntity
import solapuri.streams.core.database.MovieEntity
import solapuri.streams.core.database.SeriesEntity
import solapuri.streams.core.database.StreamsDatabase
import solapuri.streams.core.model.CategoryIds
import solapuri.streams.core.model.ContentKind
import solapuri.streams.core.model.CatchupAddress
import solapuri.streams.core.model.StreamAddress
import solapuri.streams.core.model.SyncCounts
import solapuri.streams.core.model.SyncStage
import solapuri.streams.core.model.SyncState
import solapuri.streams.source.m3u.M3uClassifier
import solapuri.streams.source.m3u.M3uKind
import solapuri.streams.source.m3u.M3uReader
import solapuri.streams.source.xtream.XtreamClient
import solapuri.streams.source.xtream.XtreamCredentials
import solapuri.streams.source.xtream.XtreamSection

/**
 * Downloads a playlist's catalogue into the database. Runs in the app scope so it survives screen changes.
 * Each sync writes rows with a new generation and removes older rows only after a section completes.
 */
class SyncManager(
    private val db: StreamsDatabase,
    private val playlists: PlaylistRepository,
    private val xtream: XtreamClient,
    private val http: SourceHttp,
    private val scope: CoroutineScope,
    private val epg: EpgRepository,
    private val options: OptionsRepository,
    private val stalker: solapuri.streams.core.data.stalker.StalkerClient,
    private val stalkerVod: solapuri.streams.core.data.stalker.StalkerVod? = null,
) {
    private val _states = MutableStateFlow<Map<Long, SyncState>>(emptyMap())
    val states: StateFlow<Map<Long, SyncState>> = _states.asStateFlow()
    private val jobs = HashMap<Long, Job>()

    fun state(playlistId: Long): Flow<SyncState> =
        states.map { it[playlistId] ?: SyncState.Idle }.distinctUntilChanged()

    /** Starts a sync unless one is already running for this playlist. */
    @JvmSynchronized
    fun start(playlistId: Long): Job {
        jobs[playlistId]?.takeIf { it.isActive }?.let { return it }
        val job = scope.launch(Dispatchers.IO) {
            try {
                set(playlistId, SyncState.Running(SyncStage.CONNECTING, 0))
                val counts = when (val source = playlists.source(playlistId)) {
                    is PlaylistSource.Xtream -> syncXtream(playlistId, source.credentials)
                    is PlaylistSource.M3uUrl -> syncM3u(playlistId) { openPlaylist(StreamAddress.decode(source.url)) }
                    is PlaylistSource.M3uFile -> syncM3u(playlistId) { playlists.openM3uFile(source) }
                    is PlaylistSource.Stalker -> syncStalker(playlistId, source.account)
                }
                set(playlistId, SyncState.Done(counts, nowMs(), loadingMore = stalkerVodLoading(playlistId)))
                // Refresh the TV guide against the new channel list (runs separately; failures don't affect the sync).
                if (counts.live > 0) epg.start(playlistId)
            } catch (e: CancellationException) {
                set(playlistId, SyncState.Idle)
                throw e
            } catch (e: Exception) {
                set(playlistId, SyncState.Failed(e.userMessage()))
            }
        }
        jobs[playlistId] = job
        return job
    }

    fun cancel(playlistId: Long) {
        jobs.remove(playlistId)?.cancel()
        vodLock.withLock { stalkerVodJobs.remove(playlistId)?.cancel() }
    }

    private fun set(id: Long, state: SyncState) = _states.update { it + (id to state) }

    // --- Xtream ----------------------------------------------------------------------------------

    private suspend fun syncXtream(pid: Long, c: XtreamCredentials): SyncCounts {
        val generation = nowMs()
        val account = xtream.authenticate(c)

        val o = options.load() // read from storage: include options set just before the first import must apply
        set(pid, SyncState.Running(SyncStage.LIVE, 0))
        saveCategories(pid, ContentKind.LIVE, generation, if (o.includeLive(pid)) xtream.categories(c, XtreamSection.LIVE).map { it.id to it.name } else emptyList())
        val live = Batcher<ChannelEntity>(db.channels()::upsert) { set(pid, SyncState.Running(SyncStage.LIVE, it)) }
        if (o.includeLive(pid)) xtream.liveStreams(c).collect { s ->
            live.add(
                ChannelEntity(
                    playlistId = pid, id = s.streamId, name = s.name, logo = s.icon,
                    categoryId = s.categoryId ?: CategoryIds.UNCATEGORIZED, number = live.count + 1, // 1–N in playlist order
                    epgChannelId = s.epgChannelId, catchupDays = s.archiveDays, directUrl = null,
                    sortOrder = live.count, generation = generation,
                ),
            )
        }
        live.flush()
        db.channels().deleteStale(pid, generation)

        set(pid, SyncState.Running(SyncStage.MOVIES, 0))
        saveCategories(pid, ContentKind.MOVIE, generation, if (o.includeVod(pid)) xtream.categories(c, XtreamSection.VOD).map { it.id to it.name } else emptyList())
        val movies = Batcher<MovieEntity>(db.movies()::upsert) { set(pid, SyncState.Running(SyncStage.MOVIES, it)) }
        if (o.includeVod(pid)) xtream.vodStreams(c).collect { v ->
            movies.add(
                MovieEntity(
                    playlistId = pid, id = v.streamId, name = v.name, poster = v.icon,
                    categoryId = v.categoryId ?: CategoryIds.UNCATEGORIZED, rating = v.rating,
                    containerExtension = v.containerExtension, addedAt = v.addedEpochSec?.times(1000),
                    directUrl = null, sortOrder = movies.count, generation = generation,
                ),
            )
        }
        movies.flush()
        db.movies().deleteStale(pid, generation)

        set(pid, SyncState.Running(SyncStage.SERIES, 0))
        saveCategories(pid, ContentKind.SERIES, generation, if (o.includeVod(pid)) xtream.categories(c, XtreamSection.SERIES).map { it.id to it.name } else emptyList())
        val series = Batcher<SeriesEntity>(db.series()::upsert) { set(pid, SyncState.Running(SyncStage.SERIES, it)) }
        if (o.includeVod(pid)) xtream.seriesList(c).collect { s ->
            series.add(
                SeriesEntity(
                    playlistId = pid, id = s.seriesId, name = s.name, cover = s.cover,
                    categoryId = s.categoryId ?: CategoryIds.UNCATEGORIZED, plot = s.plot, rating = s.rating,
                    genre = s.genre, releaseDate = s.releaseDate, sortOrder = series.count, generation = generation,
                ),
            )
        }
        series.flush()
        db.series().deleteStale(pid, generation)

        set(pid, SyncState.Running(SyncStage.FINISHING, live.count + movies.count + series.count))
        db.playlists().updateSyncInfo(
            id = pid,
            syncedAt = nowMs(),
            expiresAt = account.expiresAtEpochSec?.times(1000),
            maxConnections = account.maxConnections,
            status = account.status,
            serverTimezone = catchupTimezone(account.serverTimezone, account.serverTimeNow),
        )
        epg.registerProviderSources(pid, listOf(null)) // derived xmltv.php
        return SyncCounts(live.count, movies.count, series.count)
    }

    // --- Stalker portal --------------------------------------------------------------------------

    /**
     * Stalker portal: live groups and channels, then every movie and show, group by group ([StalkerVod.loadAll]; the
     * portal lists them 14 at a time, so this part takes a while: the channels can be watched meanwhile).
     */
    private suspend fun syncStalker(pid: Long, account: solapuri.streams.core.data.stalker.StalkerAccount): SyncCounts {
        val generation = nowMs()
        val o = options.load() // read from storage: include options set just before the first import must apply
        val info = runCatching { stalker.accountInfo(account) }.getOrNull()
        set(pid, SyncState.Running(SyncStage.LIVE, 0))
        val live = Batcher<ChannelEntity>(db.channels()::upsert) { set(pid, SyncState.Running(SyncStage.LIVE, it)) }
        if (o.includeLive(pid)) {
            val genres = stalker.genres(account)
            val channels = stalker.channels(account, genres)
            // A busy portal can answer with part of the list: far fewer channels than last time keeps the saved list.
            val before = db.channels().count(pid)
            if (before >= 100 && channels.size < before * 7 / 10) {
                throw UserFacingException("The portal sent only ${channels.size} of $before channels (it may be busy). The channel list was kept; try the update again later.")
            }
            // Channels whose group the portal does not list go to "Other" (instead of only showing under All).
            val known = genres.mapTo(HashSet()) { it.id }
            val groupOf = { c: solapuri.streams.core.data.stalker.StalkerChannel -> c.genreId?.takeIf { it in known } ?: CategoryIds.UNCATEGORIZED }
            val other = if (channels.any { groupOf(it) == CategoryIds.UNCATEGORIZED }) listOf(CategoryIds.UNCATEGORIZED to "Other") else emptyList()
            saveCategories(pid, ContentKind.LIVE, generation, genres.map { it.id to it.title } + other)
            channels.forEach { c ->
                live.add(
                    ChannelEntity(
                        playlistId = pid, id = c.id, name = c.name, logo = c.logo, categoryId = groupOf(c),
                        number = live.count + 1, epgChannelId = c.id, catchupDays = c.archiveDays, directUrl = STALKER_PREFIX + c.cmd,
                        sortOrder = live.count, generation = generation,
                    ),
                )
            }
        } else {
            saveCategories(pid, ContentKind.LIVE, generation, emptyList())
        }
        live.flush()
        db.channels().deleteStale(pid, generation)
        // The channels are ready: the app opens on them while the movies and shows load.
        db.playlists().updateSyncInfo(pid, nowMs(), info?.expiresAtMs, null, info?.status, null)
        set(pid, SyncState.Running(SyncStage.MOVIES, 0))
        if (o.includeVod(pid)) {
            val portalMovieGroups = stalker.vodCategories(account, "vod")
            val portalShowGroups = stalker.vodCategories(account, "series")
            if (portalShowGroups.isNotEmpty()) {
                saveCategories(pid, ContentKind.MOVIE, generation, portalMovieGroups.map { it.id to it.title })
                saveCategories(pid, ContentKind.SERIES, generation, portalShowGroups.map { it.id to it.title })
            } else {
                // No shows section: shows are listed with the movies. What was learnt while browsing is kept: groups
                // found to hold only shows stay out of Movies, groups found to hold only movies stay out of Series.
                // New groups appear in both lists by name until they are looked at (StalkerVod.sortGroups).
                val known = db.categories().list(pid, ContentKind.SERIES.name).mapTo(HashSet()) { it.id }
                val showsOnly = HashSet<String>()
                val moviesOnly = HashSet<String>()
                portalMovieGroups.forEach { g ->
                    val movies = db.movies().countInCategory(pid, g.id)
                    val shows = db.series().countInCategory(pid, g.id)
                    if (movies == 0 && shows > 0) showsOnly += g.id
                    if (movies > 0 && shows == 0) moviesOnly += g.id
                }
                saveCategories(pid, ContentKind.MOVIE, generation, portalMovieGroups.filterNot { it.id in showsOnly }.map { it.id to it.title })
                val showGroups = portalMovieGroups.filter { (it.id in known || it.id in showsOnly || SHOW_GROUP_NAME.containsMatchIn(it.title)) && it.id !in moviesOnly }
                saveCategories(pid, ContentKind.SERIES, generation, showGroups.map { it.id to it.title })
            }
            // The update ends here; the movies and shows load in the background (see startStalkerVod).
            if (stalkerVod != null) startStalkerVod(pid, account, portalMovieGroups, portalShowGroups, generation, live.count)
        }
        set(pid, SyncState.Running(SyncStage.FINISHING, live.count))
        db.playlists().updateSyncInfo(pid, nowMs(), info?.expiresAtMs, null, info?.status, null)
        return SyncCounts(live.count, db.movies().count(pid), db.series().count(pid))
    }

    /** Stalker movies / shows loading after an update, per playlist (a newer update or removal replaces it). */
    private val stalkerVodJobs = HashMap<Long, Job>()
    private val vodLock = PlatformLock()

    private fun stalkerVodLoading(pid: Long) = vodLock.withLock { stalkerVodJobs[pid]?.isActive == true }

    /**
     * Every movie and show of a Stalker portal, in the background: the playlist is ready as soon as its channels are,
     * and the lists fill while the app is used. It runs on low-priority threads ([StalkerVod.loadAll]), so the screens
     * and playback come first. The playlist's "Updated" line counts the titles as they arrive.
     */
    private fun startStalkerVod(
        pid: Long,
        account: solapuri.streams.core.data.stalker.StalkerAccount,
        movieGroups: List<solapuri.streams.core.data.stalker.StalkerGenre>,
        showGroups: List<solapuri.streams.core.data.stalker.StalkerGenre>,
        generation: Long,
        liveCount: Int,
    ) {
        val vod = stalkerVod ?: return
        val job = scope.launch(Dispatchers.IO, start = kotlinx.coroutines.CoroutineStart.LAZY) {
            // Big catalogues load group by group as opened: the portal's own count stands for the titles not loaded yet.
            var portalTotal: Int? = null
            var split: Pair<Int, Int>? = null
            suspend fun showCounts(loading: Boolean = true) {
                // Only over a finished update's line (a new update in progress shows its own).
                if (_states.value[pid] is SyncState.Done) {
                    // Big catalogues: the portal's own sizes, group by group (movies / shows), as other players show them.
                    val shows = db.series().count(pid).let { known -> split?.let { maxOf(known, it.second) } ?: known }
                    val movies = db.movies().count(pid).let { known -> split?.let { maxOf(known, it.first) } ?: portalTotal?.let { maxOf(known, it - shows) } ?: known }
                    set(pid, SyncState.Done(SyncCounts(liveCount, movies, shows), nowMs(), loading))
                }
            }
            val ticker = launch {
                while (true) {
                    delay(3_000)
                    showCounts()
                }
            }
            try {
                val load = vod.loadAll(pid, account, movieGroups, showGroups, generation) { }
                portalTotal = load.portalTotal
                split = if (load.movieTotal != null && load.showTotal != null) load.movieTotal to load.showTotal else null
                // Kept for the home screen's counts (CatalogRepository.counts); removed once every title is loaded.
                options.set(PORTAL_COUNTS + pid, split?.let { "${it.first},${it.second}" } ?: "")
                if (load.complete) {
                    db.movies().deleteStale(pid, generation)
                    db.series().deleteStale(pid, generation)
                    if (showGroups.isEmpty()) {
                        // Shows listed with the movies: each group goes where its titles are (both lists when mixed).
                        saveCategories(pid, ContentKind.MOVIE, generation, movieGroups.filter { db.movies().countInCategory(pid, it.id) > 0 }.map { it.id to it.title })
                        saveCategories(pid, ContentKind.SERIES, generation, movieGroups.filter { db.series().countInCategory(pid, it.id) > 0 }.map { it.id to it.title })
                    }
                } else if (showGroups.isEmpty() && load.portalTotal != null) {
                    // Big catalogue, first page of each group read: groups whose titles so far are all shows go to Series
                    // only; groups with shows also appear in Series; the rest stay in Movies.
                    val shows = movieGroups.associate { it.id to db.series().countInCategory(pid, it.id) }
                    val movies = movieGroups.associate { it.id to db.movies().countInCategory(pid, it.id) }
                    saveCategories(pid, ContentKind.MOVIE, generation, movieGroups.filter { (movies[it.id] ?: 0) > 0 || (shows[it.id] ?: 0) == 0 }.map { it.id to it.title })
                    saveCategories(pid, ContentKind.SERIES, generation, movieGroups.filter { (shows[it.id] ?: 0) > 0 }.map { it.id to it.title })
                }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // A portal that stops answering: what was loaded stays; groups go on loading when opened.
            } finally {
                ticker.cancel()
            }
            showCounts(loading = false)
        }
        vodLock.withLock { stalkerVodJobs.put(pid, job)?.cancel() }
        job.start()
    }

    // --- M3U -------------------------------------------------------------------------------------

    /** The playlist file at [address]; a link that turns out to be one stream (a DASH or HLS manifest) is refused with a hint. */
    private fun openPlaylist(address: StreamAddress.Parsed): TextLines {
        val lines = openUrl(address.url, address.headers)
        val head = ArrayDeque<String>()
        var length = 0
        while (length < 4_096) {
            val line = lines.readLine() ?: break
            head += line
            length += line.length + 1
        }
        if (StreamAddress.manifestType(head.joinToString("\n").take(4_096)) != null) {
            lines.close()
            throw UserFacingException(ONE_STREAM)
        }
        return TextLines({ head.removeFirstOrNull() ?: lines.readLine() }, lines::close)
    }

    private fun openUrl(url: String, headers: Map<String, String>): TextLines {
        // Like OkHttp's Request.Builder().url(String): an address that is not http(s) is an IllegalArgumentException.
        val response = http.get(url.toHttpUrlOrNull() ?: throw IllegalArgumentException("Not an http(s) address"), headers)
        if (!response.isSuccessful) {
            val code = response.code
            response.close()
            throw UserFacingException("The playlist server answered HTTP $code.")
        }
        return TextLines(response.lineReader(), response::close)
    }

    /** The entry's address with its playback properties (headers, DRM licence, manifest type), see StreamAddress. */
    private fun stored(entry: solapuri.streams.source.m3u.M3uEntry): String =
        StreamAddress.encode(
            entry.url,
            entry.props.fold(LinkedHashMap<String, String>()) { acc, (kind, text) -> acc.apply { putAll(StreamAddress.propsFromLine(kind, text)) } }.apply {
                entry.catchup?.let { put(CatchupAddress.MODE, it) }
                entry.catchupSource?.let { put(CatchupAddress.SOURCE, it) }
                entry.catchupCorrection?.let { put(CatchupAddress.CORRECTION, it) }
            },
        )

    private suspend fun syncM3u(pid: Long, open: () -> TextLines): SyncCounts {
        val generation = nowMs()
        val liveGroups = LinkedHashMap<String, Int>()
        val movieGroups = LinkedHashMap<String, Int>()
        val seriesGroups = LinkedHashMap<String, Int>()
        val seriesSeen = HashMap<String, Int>() // seriesId -> episodes without SxxEyy (running number)

        set(pid, SyncState.Running(SyncStage.LIVE, 0))
        val live = Batcher<ChannelEntity>(db.channels()::upsert) { set(pid, SyncState.Running(SyncStage.LIVE, it)) }
        val movies = Batcher<MovieEntity>(db.movies()::upsert) { }
        val series = Batcher<SeriesEntity>(db.series()::upsert) { }
        val episodes = Batcher<EpisodeEntity>(db.episodes()::upsert) { }

        var guideUrls: List<String> = emptyList()
        val o = options.load()
        val withLive = o.includeLive(pid)
        val withVod = o.includeVod(pid)
        withContext(Dispatchers.IO) { open() }.use { lines ->
            val m3u = M3uReader(lines.readLine)
            while (true) {
                val entry = withContext(Dispatchers.IO) { m3u.next() } ?: break
                val group = entry.group ?: CategoryIds.UNCATEGORIZED
                val kind = M3uClassifier.classify(entry)
                if (kind == M3uKind.LIVE && !withLive || kind != M3uKind.LIVE && !withVod) continue // left out by the playlist's include options
                when (kind) {
                    M3uKind.LIVE -> {
                        if (group !in liveGroups) liveGroups[group] = liveGroups.size
                        live.add(
                            ChannelEntity(
                                playlistId = pid, id = stableId("live", entry.title, entry.url), name = entry.title,
                                logo = entry.logo, categoryId = group, number = live.count + 1,
                                epgChannelId = entry.tvgId, catchupDays = entry.catchupDays, directUrl = stored(entry),
                                sortOrder = live.count, generation = generation,
                            ),
                        )
                    }
                    M3uKind.MOVIE -> {
                        if (group !in movieGroups) movieGroups[group] = movieGroups.size
                        movies.add(
                            MovieEntity(
                                playlistId = pid, id = stableId("movie", entry.title, entry.url), name = entry.title,
                                poster = entry.logo, categoryId = group, rating = null,
                                containerExtension = M3uClassifier.extension(entry.url), addedAt = null,
                                directUrl = stored(entry), sortOrder = movies.count, generation = generation,
                            ),
                        )
                    }
                    M3uKind.EPISODE -> {
                        val ref = M3uClassifier.episodeRef(entry.title)
                        val seriesName = ref?.seriesName ?: entry.group ?: entry.title
                        val seriesId = stableId("series", seriesName.lowercase(), "")
                        if (seriesId !in seriesSeen) {
                            if (group !in seriesGroups) seriesGroups[group] = seriesGroups.size
                            seriesSeen[seriesId] = 0
                            series.add(
                                SeriesEntity(
                                    playlistId = pid, id = seriesId, name = seriesName, cover = entry.logo,
                                    categoryId = group, plot = null, rating = null, genre = null, releaseDate = null,
                                    sortOrder = series.count, generation = generation,
                                ),
                            )
                        }
                        val running = (seriesSeen[seriesId] ?: 0) + 1
                        seriesSeen[seriesId] = running
                        episodes.add(
                            EpisodeEntity(
                                playlistId = pid, id = stableId("episode", entry.title, entry.url), seriesId = seriesId,
                                season = ref?.season ?: 1, number = ref?.episode ?: running,
                                title = solapuri.streams.core.model.EpisodeTitles.clean(entry.title, seriesName, ref?.episode ?: running),
                                containerExtension = M3uClassifier.extension(entry.url), plot = null, image = entry.logo,
                                durationSecs = entry.durationSecs.takeIf { it > 0 }, directUrl = stored(entry),
                                generation = generation,
                            ),
                        )
                    }
                }
            }
            if (m3u.entries == 0) throw UserFacingException("No channels or videos were found in this playlist.")
            guideUrls = m3u.guideUrls
        }
        live.flush(); movies.flush(); series.flush(); episodes.flush()

        set(pid, SyncState.Running(SyncStage.FINISHING, live.count + movies.count + series.count))
        saveCategories(pid, ContentKind.LIVE, generation, liveGroups.keys.map { it to groupName(it) })
        saveCategories(pid, ContentKind.MOVIE, generation, movieGroups.keys.map { it to groupName(it) })
        saveCategories(pid, ContentKind.SERIES, generation, seriesGroups.keys.map { it to groupName(it) })
        db.channels().deleteStale(pid, generation)
        db.movies().deleteStale(pid, generation)
        db.series().deleteStale(pid, generation)
        db.episodes().deleteStaleM3u(pid, generation)
        db.playlists().updateSyncInfo(pid, nowMs(), null, null, null, null)
        epg.registerProviderSources(pid, guideUrls)
        return SyncCounts(live.count, movies.count, series.count)
    }

    /**
     * The time zone catch-up start times are written in. The server's own clock (`time_now`, its local time) is
     * compared with this device's clock to get its UTC offset; that is used when the reported `timezone` is
     * missing, unknown or does not match the clock (otherwise catch-up asks for the wrong time and some servers
     * then play the live stream).
     */
    private fun catchupTimezone(reported: String?, timeNow: String?): String? {
        // A reported id that is a real zone counts only when its offset matches the server's clock.
        val serverLocal = timeNow?.let { parseDateTime(it, "yyyy-MM-dd HH:mm:ss", "UTC") } ?: return reported
        val now = nowMs()
        // Offset of the server's local time from UTC, rounded to a quarter of an hour.
        val quarter = 15 * 60_000L
        val offset = ((serverLocal - now).toDouble() / quarter).roundToLong() * quarter
        if (kotlin.math.abs(offset) > 14 * 3_600_000L) return reported
        val namedOffset = reported?.takeIf { it.isNotBlank() }?.let { timeZoneOffsetMs(it, now) }
        if (namedOffset != null && namedOffset.toLong() == offset) return reported
        val minutes = kotlin.math.abs(offset / 60_000L)
        return "GMT" + (if (offset < 0) "-" else "+") + (minutes / 60).toString().padStart(2, '0') + ":" + (minutes % 60).toString().padStart(2, '0')
    }

    companion object {
        /** Stored instead of a stream address: the portal command, turned into a link when played. */
        const val STALKER_PREFIX = "stalker:"

        /** Option key + playlist id: "movies,shows" as a big Stalker portal counts them (empty when all are loaded). */
        const val PORTAL_COUNTS = "stalker_portal_counts_"

        /** Movie group names that suggest shows (Stalker portals that list shows with the movies). */
        private val SHOW_GROUP_NAME = Regex("seri|show|season|drama|episod|novela|anime|\\btv\\b|web", RegexOption.IGNORE_CASE)
        /** Stalker episode: "stalker-ep:<episode>|<season command>". */
        const val STALKER_EPISODE_PREFIX = "stalker-ep:"

        /** Stalker (Ministra 5) episode, played through its own files: "stalker-show:<show>|<season>|<episode>". */
        const val STALKER_SHOW_PREFIX = "stalker-show:"
    }

    private fun groupName(group: String) = if (group == CategoryIds.UNCATEGORIZED) "Other" else group

    private suspend fun saveCategories(pid: Long, kind: ContentKind, generation: Long, items: List<Pair<String, String>>) {
        db.categories().upsert(
            items.mapIndexed { index, (id, name) ->
                CategoryEntity(pid, kind.name, id, name, sortOrder = index, generation = generation)
            },
        )
        db.categories().deleteStale(pid, kind.name, generation)
        // Manage groups: remember every group; groups new since the last sync start hidden when
        // "Show newly added groups" is off (never on the very first import).
        val prefs = db.categoryPrefs().list(pid, kind.name)
        val known = prefs.mapTo(HashSet()) { it.categoryId }
        val hideNew = prefs.isNotEmpty() && !options.options.value.showNewGroups(pid, kind.name)
        var next = (prefs.maxOfOrNull { it.position } ?: -1) + 1
        val fresh = items.filter { it.first !in known }.map { (id, _) -> CategoryPrefEntity(pid, kind.name, id, hidden = hideNew, position = next++) }
        if (fresh.isNotEmpty()) db.categoryPrefs().insertNew(fresh)
    }

    /** 64-bit stable id so favourites and progress survive re-syncs (query strings/tokens are ignored). */
    private fun stableId(kind: String, title: String, url: String): String {
        return digestHex("SHA-256", "$kind|$title|${url.substringBefore('?')}").take(16)
    }

    /** Buffers rows and writes them in batches of [size]. */
    private class Batcher<T>(
        private val write: suspend (List<T>) -> Unit,
        private val size: Int = 500,
        private val onProgress: (Int) -> Unit,
    ) {
        private val buffer = ArrayList<T>(size)
        var count = 0
            private set

        suspend fun add(item: T) {
            buffer += item
            count++
            if (buffer.size >= size) flush()
        }

        suspend fun flush() {
            if (buffer.isEmpty()) return
            write(ArrayList(buffer))
            buffer.clear()
            onProgress(count)
        }
    }
}
