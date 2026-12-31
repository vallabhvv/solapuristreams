package solapuri.streams.core.data.stalker

import androidx.paging.ExperimentalPagingApi
import androidx.paging.LoadType
import androidx.paging.PagingState
import androidx.paging.RemoteMediator
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.sync.withPermit
import solapuri.streams.core.data.PlaylistRepository
import solapuri.streams.core.data.PlaylistSource
import solapuri.streams.core.data.SyncManager
import solapuri.streams.core.database.CategoryEntity
import solapuri.streams.core.database.CategoryPrefEntity
import solapuri.streams.core.database.EpisodeEntity
import solapuri.streams.core.database.MovieEntity
import solapuri.streams.core.database.SeriesEntity
import solapuri.streams.core.database.StreamsDatabase
import solapuri.streams.core.model.CategoryIds
import solapuri.streams.core.model.ContentKind
import java.util.concurrent.ConcurrentHashMap

/**
 * Movies and shows of Stalker portals. Portals list them 14 at a time, so nothing is cut and nothing is downloaded
 * up front: a group loads its first pages when it is opened and the next ones as the list is scrolled
 * ([mediator]); search also asks the portal ([search]).
 *
 * Some portals (Ministra 5) have no separate shows section: shows are listed with the movies and marked as series.
 * They are kept as shows (in Series, in the same group) and left out of Movies; [sortGroups] puts each movie group
 * where its content belongs (shows-only groups leave Movies, movies-only groups leave Series).
 */
class StalkerVod(
    private val db: StreamsDatabase,
    private val playlists: PlaylistRepository,
    private val client: StalkerClient,
    private val scope: CoroutineScope,
) {
    /** Where each group's loading has got to ("playlist/kind/group"). */
    private class Cursor(var type: String) {
        var nextPage = 1
        var total = Int.MAX_VALUE
        var seen = 0
        var movieIndex = 0
        var showIndex = 0
        var done = false
        var loadedAt = 0L
        var pageSize = 0
    }

    private val cursors = ConcurrentHashMap<String, Cursor>()
    private val locks = ConcurrentHashMap<String, Mutex>()

    /** Playlists whose portal answered that it has no shows section. */
    private val noShowsSection = ConcurrentHashMap.newKeySet<Long>()

    private suspend fun accountOf(playlistId: Long): StalkerAccount? =
        (runCatching { playlists.source(playlistId) }.getOrNull() as? PlaylistSource.Stalker)?.account

    private fun loadable(kind: ContentKind, categoryId: String) =
        (kind == ContentKind.MOVIE || kind == ContentKind.SERIES) &&
            categoryId != CategoryIds.FAVORITES && categoryId != CategoryIds.RECENT && categoryId != CategoryIds.MYLIST && categoryId != CategoryIds.ALL_FAVORITES

    /** App start: the portal session is opened in the background (see [StalkerClient.warmUp]). */
    fun warmUp(playlistId: Long) {
        scope.launch(Dispatchers.IO) { accountOf(playlistId)?.let { client.warmUp(it) } }
    }

    /** Paging hook for a movies / shows group: loads from the portal when the list opens and as it is scrolled. */
    @OptIn(ExperimentalPagingApi::class)
    fun <T : Any> mediator(playlistId: Long, kind: ContentKind, categoryId: String): RemoteMediator<Int, T> = object : RemoteMediator<Int, T>() {
        override suspend fun initialize(): InitializeAction {
            val cursor = cursors["$playlistId/$kind/$categoryId"]
            val fresh = cursor != null && System.currentTimeMillis() - cursor.loadedAt < REFRESH_MS
            // A group the playlist update already filled ([loadAll]) opens from the database; the next update refreshes it.
            return if (fresh || !loadable(kind, categoryId) || stored(playlistId, kind, categoryId) > 0) InitializeAction.SKIP_INITIAL_REFRESH
            else InitializeAction.LAUNCH_INITIAL_REFRESH
        }

        override suspend fun load(loadType: LoadType, state: PagingState<Int, T>): MediatorResult = when (loadType) {
            LoadType.PREPEND -> MediatorResult.Success(endOfPaginationReached = true)
            else -> try {
                val end = loadMore(playlistId, kind, categoryId, restart = loadType == LoadType.REFRESH)
                // Stay ahead of fast scrolling: the next titles load in the background before the list gets there.
                if (!end) scope.launch(Dispatchers.IO) { runCatching { loadMore(playlistId, kind, categoryId, restart = false) } }
                MediatorResult.Success(endOfPaginationReached = end)
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                // A failed load (slow or busy portal) must not end the list: the next scroll tries again.
                MediatorResult.Success(endOfPaginationReached = false)
            }
        }
    }

    /**
     * Loads the next titles of a group (about [BATCH] of the kind shown, stopping at the end of the group). Returns
     * true when the group has no more pages. Does nothing (true) for other playlist types.
     */
    suspend fun loadMore(playlistId: Long, kind: ContentKind, categoryId: String, restart: Boolean): Boolean {
        if (!loadable(kind, categoryId)) return true
        val account = accountOf(playlistId) ?: return true
        val key = "$playlistId/$kind/$categoryId"
        return locks.getOrPut(key) { Mutex() }.withLock {
            val cursor = cursors[key]?.takeUnless { restart } ?: Cursor(if (kind == ContentKind.MOVIE || playlistId in noShowsSection) "vod" else "series").also { cursors[key] = it }
            if (cursor.done) return@withLock true
            val portalCategory = if (categoryId == CategoryIds.ALL) "*" else categoryId
            val generation = System.currentTimeMillis()
            var found = 0
            var pages = 0
            var emptyInARow = 0
            while (found < BATCH && pages < MAX_PAGES_PER_LOAD) {
                // The group's size is known: the next pages are asked for side by side (a page takes the portal ~2 s).
                if (cursor.total != Int.MAX_VALUE && cursor.pageSize > 0) {
                    val lastPage = (cursor.total + cursor.pageSize - 1) / cursor.pageSize
                    if (cursor.nextPage > lastPage) {
                        cursor.done = true
                        break
                    }
                    val window = cursor.nextPage..minOf(cursor.nextPage + SCROLL_PAGES_AT_ONCE - 1, lastPage)
                    val results = coroutineScope { window.map { p -> async { runCatching { client.vodPage(account, cursor.type, portalCategory, p) }.getOrNull() } }.awaitAll() }
                    pages += results.size
                    // Up to the first page that did not come (the next scroll asks for it again).
                    val got = results.takeWhile { it != null }.filterNotNull()
                    val items = got.flatMap { it.items }
                    cursor.nextPage += got.size
                    cursor.seen += items.size
                    if (items.isNotEmpty()) {
                        val (movies, shows) = store(playlistId, categoryId, items, cursor, generation, cursor.type)
                        found += if (kind == ContentKind.MOVIE) movies else shows
                    }
                    if (cursor.nextPage > lastPage) cursor.done = true
                    if (cursor.done || got.size < results.size) break
                    continue
                }
                var result = client.vodPage(account, cursor.type, portalCategory, cursor.nextPage)
                if (!result.supported && cursor.type == "series") {
                    // No shows section: the shows are among the movies.
                    noShowsSection += playlistId
                    cursor.type = "vod"
                    result = client.vodPage(account, cursor.type, portalCategory, cursor.nextPage)
                }
                pages++
                if (result.items.isEmpty()) {
                    val knownMore = cursor.total != Int.MAX_VALUE && cursor.seen < cursor.total
                    if (!knownMore) {
                        cursor.done = true
                        break
                    }
                    // An empty page before the group's end (a busy portal): try it once more, then go on past it.
                    kotlinx.coroutines.delay(700)
                    result = client.vodPage(account, cursor.type, portalCategory, cursor.nextPage)
                    if (result.items.isEmpty()) {
                        cursor.nextPage++
                        if (++emptyInARow >= 3) break // stop this load; the next scroll goes on from here
                        continue
                    }
                }
                emptyInARow = 0
                cursor.total = result.totalItems
                if (result.totalItems > result.items.size) cursor.pageSize = result.pageSize.coerceAtLeast(result.items.size)
                cursor.seen += result.items.size
                cursor.nextPage++
                val (movies, shows) = store(playlistId, categoryId, result.items, cursor, generation, cursor.type)
                found += if (kind == ContentKind.MOVIE) movies else shows
                if (cursor.seen >= cursor.total) {
                    cursor.done = true
                    break
                }
            }
            cursor.loadedAt = System.currentTimeMillis()
            cursor.done
        }
    }

    /** The size the portal gives a group that is not read to its end yet (a mixed group: its share of this kind), else 0. */
    fun groupSize(playlistId: Long, kind: ContentKind, categoryId: String): Int {
        val c = cursors["$playlistId/$kind/$categoryId"]?.takeIf { !it.done && it.total != Int.MAX_VALUE } ?: return 0
        val mine = if (kind == ContentKind.MOVIE) c.movieIndex else c.showIndex
        return (c.total.toLong() * mine / (c.movieIndex + c.showIndex).coerceAtLeast(1)).toInt()
    }

    private suspend fun stored(playlistId: Long, kind: ContentKind, categoryId: String): Int = when {
        kind == ContentKind.MOVIE && categoryId == CategoryIds.ALL -> db.movies().count(playlistId)
        kind == ContentKind.MOVIE -> db.movies().countInCategory(playlistId, categoryId)
        kind == ContentKind.SERIES && categoryId == CategoryIds.ALL -> db.series().count(playlistId)
        kind == ContentKind.SERIES -> db.series().countInCategory(playlistId, categoryId)
        else -> 0
    }

    /**
     * After a playlist update, in the background: every movie and show of the portal, so the lists are complete and
     * counted like other playlists. Portals list 14 titles a page, so the speed comes from asking for several pages
     * at once: [GROUPS_AT_ONCE] groups, at most [REQUESTS_AT_ONCE] requests in flight, each group's pages fetched
     * [WINDOW] at a time and written in one go (few database writes, so open screens stay smooth). [progress] gets
     * the number of titles stored so far. Returns true when every group was read to its end (older titles may then
     * be removed). A group that could not be read to the end goes on loading while it is scrolled.
     */
    suspend fun loadAll(
        playlistId: Long,
        account: StalkerAccount,
        movieGroups: List<StalkerGenre>,
        showGroups: List<StalkerGenre>,
        generation: Long,
        progress: (Int) -> Unit,
    ): VodLoad {
        if (showGroups.isEmpty()) noShowsSection += playlistId
        sorted += playlistId // the update puts every group where its titles are (SyncManager); no probing meanwhile
        // How big the catalogue is. Big ones (some portals list 100,000+ titles, 14 a page) cannot be read whole
        // without the portal blocking the MAC for asking too often: there each group gets its first page (first titles
        // at once) and the rest loads as the group is scrolled, as other players do.
        val portalTotal = listOfNotNull(
            fetchPage(account, "vod", "*", 1)?.totalItems,
            if (showGroups.isNotEmpty()) fetchPage(account, "series", "*", 1)?.totalItems else null,
        ).takeIf { it.isNotEmpty() }?.sum()
        val whole = portalTotal != null && portalTotal <= FULL_LOAD_MAX
        val jobs = movieGroups.map { Triple(ContentKind.MOVIE, "vod", it.id) } + showGroups.map { Triple(ContentKind.SERIES, "series", it.id) }
        val stored = java.util.concurrent.atomic.AtomicInteger()
        // A big catalogue only needs each group's first page: many groups at once (the portal answers each in ~2 s).
        val groups = Semaphore(if (whole) GROUPS_AT_ONCE else FIRST_PAGES_AT_ONCE)
        val requests = Semaphore(if (whole) REQUESTS_AT_ONCE else FIRST_PAGES_AT_ONCE)
        val complete = coroutineScope {
            jobs.map { (kind, type, groupId) ->
                async(Dispatchers.IO) {
                    groups.withPermit { loadGroup(playlistId, account, kind, type, groupId, generation, requests, firstPageOnly = !whole) { n -> progress(stored.addAndGet(n)) } }
                }
            }.awaitAll().all { it }
        }
        // Big catalogue: movies and shows counted group by group from the sizes the portal gave.
        val sizes = if (whole) emptyList() else jobs.mapNotNull { (_, type, id) -> groupSizes["$playlistId|$type|$id"] }
        return VodLoad(
            complete = whole && complete,
            portalTotal = portalTotal.takeIf { !whole },
            // A mixed group adds to both, in the proportion its first page shows.
            movieTotal = sizes.takeIf { it.isNotEmpty() }?.sumOf { (total, shows) -> total - Math.round(total * shows).toInt() },
            showTotal = sizes.takeIf { it.isNotEmpty() }?.sumOf { (total, shows) -> Math.round(total * shows).toInt() },
        )
    }

    /** "playlist|type|group" -> (titles the portal says the group has, the share of shows on its first page). */
    private val groupSizes = ConcurrentHashMap<String, Pair<Int, Double>>()

    /**
     * [complete]: every title was read (older ones may be removed). [portalTotal]: a big catalogue's size as the
     * portal counts it; [movieTotal] / [showTotal]: the same split by group (each group counted by its first page).
     */
    data class VodLoad(val complete: Boolean, val portalTotal: Int?, val movieTotal: Int? = null, val showTotal: Int? = null)

    /** One whole group; true when it was read to its end without a missing page. */
    private suspend fun loadGroup(
        playlistId: Long,
        account: StalkerAccount,
        kind: ContentKind,
        type: String,
        groupId: String,
        generation: Long,
        requests: Semaphore,
        firstPageOnly: Boolean = false,
        added: (Int) -> Unit,
    ): Boolean {
        val key = "$playlistId/$kind/$groupId"
        return locks.getOrPut(key) { Mutex() }.withLock {
            val cursor = Cursor(type)
            var complete = true
            // Page 1 says how many titles the group has; the others are then asked for several at a time.
            val first = requests.withPermit { fetchPage(account, type, groupId, 1) }
            if (first == null) {
                complete = false
            } else if (first.items.isEmpty()) {
                cursor.done = true
            } else {
                cursor.total = first.totalItems
                cursor.seen = first.items.size
                cursor.nextPage = 2
                added(store(playlistId, groupId, first.items, cursor, generation, type).let { it.first + it.second })
                val pageSize = first.pageSize.coerceAtLeast(first.items.size).coerceAtLeast(1)
                // Some portals give no total: then pages are read until a short or empty one.
                val totalKnown = first.totalItems > first.items.size || first.items.size < pageSize
                if (firstPageOnly) {
                    // Big catalogue: the rest of this group loads when it is scrolled (the mediator goes on from page 2).
                    // The group counts as movies or shows by its first page (how other players count a portal).
                    cursor.pageSize = pageSize
                    groupSizes["$playlistId|$type|$groupId"] = first.totalItems to (first.items.count { it.isSeries || type == "series" }.toDouble() / first.items.size)
                    cursor.done = first.items.size >= first.totalItems && totalKnown
                    cursor.loadedAt = System.currentTimeMillis()
                    cursors[key] = cursor
                    return@withLock false
                }
                val lastPage = if (totalKnown) minOf((first.totalItems + pageSize - 1) / pageSize, MAX_PAGES_PER_GROUP) else MAX_PAGES_PER_GROUP
                var reachedEnd = cursor.nextPage > lastPage
                while (!reachedEnd) {
                    val window = cursor.nextPage..minOf(cursor.nextPage + WINDOW - 1, lastPage)
                    val pages = coroutineScope {
                        window.map { p -> async { requests.withPermit { fetchPage(account, type, groupId, p) } } }.awaitAll()
                    }
                    val items = ArrayList<StalkerVodItem>()
                    for (page in pages) {
                        when {
                            page == null -> complete = false // the portal would not give it (busy)
                            page.items.isEmpty() -> if (totalKnown) complete = false else reachedEnd = true
                            else -> {
                                items += page.items
                                if (!totalKnown && page.items.size < pageSize) reachedEnd = true
                            }
                        }
                        if (reachedEnd) break
                    }
                    cursor.seen += items.size
                    cursor.nextPage = window.last + 1
                    if (items.isNotEmpty()) added(store(playlistId, groupId, items, cursor, generation, type).let { it.first + it.second })
                    if (cursor.nextPage > lastPage) reachedEnd = true
                    // Three missing pages in a row: the portal is struggling; this group goes on when it is opened.
                    if (pages.size >= 3 && pages.all { it == null }) break
                }
                cursor.done = reachedEnd
                if (!totalKnown && reachedEnd) cursor.total = cursor.seen
            }
            cursor.loadedAt = System.currentTimeMillis()
            cursors[key] = cursor
            // Portals without a shows section: the same listing also filled this group in Series.
            if (kind == ContentKind.MOVIE && type == "vod" && playlistId in noShowsSection && cursor.done) {
                cursors["$playlistId/${ContentKind.SERIES}/$groupId"] = Cursor("vod").also { it.done = true; it.loadedAt = cursor.loadedAt }
            }
            complete && cursor.done
        }
    }

    /** A page, asked up to three times (portals often refuse a request now and then under load). */
    private suspend fun fetchPage(account: StalkerAccount, type: String, groupId: String, page: Int): StalkerVodPage? {
        repeat(3) { attempt ->
            val result = runCatching { client.vodPage(account, type, groupId, page, background = true) }.getOrNull()
            // An empty page is asked again only when the portal says there are titles (an empty group answers at once).
            if (result != null && (result.items.isNotEmpty() || result.totalItems == 0 || attempt == 2)) return result
            kotlinx.coroutines.delay(600L * (attempt + 1))
        }
        return null
    }

    /** Writes a page: movies to Movies, shows to Series (in the group they came from). Returns (movies, shows). */
    private suspend fun store(playlistId: Long, categoryId: String, items: List<StalkerVodItem>, cursor: Cursor?, generation: Long, type: String): Pair<Int, Int> {
        val (shows, movies) = items.partition { it.isSeries }
        fun groupOf(v: StalkerVodItem) = if (categoryId == CategoryIds.ALL || categoryId == SEARCH) v.categoryId ?: CategoryIds.UNCATEGORIZED else categoryId
        // Titles found by search, or listed in "All", keep their place in their groups (they only fill in what was not
        // loaded yet).
        val keepPlace = cursor == null || categoryId == CategoryIds.ALL
        val keepMovies = if (keepPlace) db.movies().existingIds(playlistId, movies.map { it.id }).toSet() else emptySet()
        val keepShows = if (keepPlace) db.series().existingIds(playlistId, shows.map { it.id }).toSet() else emptySet()
        val newMovies = movies.filterNot { it.id in keepMovies }
        val newShows = shows.filterNot { it.id in keepShows }
        if (newMovies.isNotEmpty()) {
            db.movies().upsert(newMovies.map { v ->
                MovieEntity(
                    playlistId = playlistId, id = v.id, name = v.name, poster = v.poster, categoryId = groupOf(v),
                    rating = v.rating, containerExtension = null, addedAt = v.addedAtMs,
                    directUrl = v.cmd?.let { SyncManager.STALKER_PREFIX + it },
                    sortOrder = cursor?.let { it.movieIndex++ } ?: LATE_ORDER, generation = generation,
                )
            })
        }
        if (newShows.isNotEmpty()) {
            db.series().upsert(newShows.map { v ->
                SeriesEntity(
                    playlistId = playlistId, id = v.id, name = v.name, cover = v.poster, categoryId = groupOf(v),
                    plot = v.description, rating = v.rating, genre = null, releaseDate = v.year,
                    sortOrder = cursor?.let { it.showIndex++ } ?: LATE_ORDER, generation = generation,
                )
            })
        }
        if (shows.isNotEmpty() && type == "vod") {
            // A show listed as a movie is not a movie; its group also belongs in Series.
            db.movies().deleteByIds(playlistId, shows.map { it.id })
            addShowGroups(playlistId, shows.map(::groupOf).toSet())
        }
        return movies.size to shows.size
    }

    /** Shows found in movie groups: those groups also appear in Series (once, keeping the user's group settings). */
    private suspend fun addShowGroups(playlistId: Long, groupIds: Set<String>) {
        val wanted = groupIds - CategoryIds.UNCATEGORIZED
        if (wanted.isEmpty()) return
        val existing = db.categories().list(playlistId, ContentKind.SERIES.name).mapTo(HashSet()) { it.id }
        val missing = wanted - existing
        if (missing.isEmpty()) return
        val movieGroups = db.categories().list(playlistId, ContentKind.MOVIE.name).associateBy { it.id }
        val add = missing.mapNotNull { movieGroups[it] }
        if (add.isEmpty()) return
        db.categories().upsert(add.map { CategoryEntity(playlistId, ContentKind.SERIES.name, it.id, it.name, it.sortOrder, it.generation) })
        val prefs = db.categoryPrefs().list(playlistId, ContentKind.SERIES.name)
        var next = (prefs.maxOfOrNull { it.position } ?: -1) + 1
        db.categoryPrefs().insertNew(add.map { CategoryPrefEntity(playlistId, ContentKind.SERIES.name, it.id, hidden = false, position = next++) })
    }

    // --- groups ----------------------------------------------------------------------------------

    private val sorted = ConcurrentHashMap.newKeySet<Long>()

    /**
     * Portals without a shows section: looks at the first page of every movie group once (four at a time, in the
     * background) and puts the group where its titles belong. Shows-only groups leave Movies; groups without shows
     * leave Series. The titles found fill the lists at the same time.
     */
    fun sortGroups(playlistId: Long) {
        if (!sorted.add(playlistId)) return
        scope.launch(Dispatchers.IO) {
            val account = accountOf(playlistId) ?: return@launch
            if (playlistId !in noShowsSection) {
                val hasShows = runCatching { client.vodPage(account, "series", "*", 1).supported }.getOrDefault(true)
                if (hasShows) return@launch
                noShowsSection += playlistId
            }
            val groups = db.categories().list(playlistId, ContentKind.MOVIE.name)
            val limit = Semaphore(3)
            val generation = System.currentTimeMillis()
            try {
                coroutineScope {
                    groups.map { g ->
                        async {
                            limit.withPermit {
                                val page = runCatching { client.vodPage(account, "vod", g.id, 1) }.getOrNull() ?: return@withPermit
                                if (page.items.isEmpty()) return@withPermit
                                store(playlistId, g.id, page.items, Cursor("vod"), generation, "vod")
                                // What the group holds so far (titles an earlier update loaded included).
                                val movies = db.movies().countInCategory(playlistId, g.id)
                                val shows = db.series().countInCategory(playlistId, g.id)
                                when {
                                    movies == 0 && shows > 0 ->
                                        db.categories().delete(playlistId, ContentKind.MOVIE.name, g.id)
                                    shows == 0 -> db.categories().delete(playlistId, ContentKind.SERIES.name, g.id)
                                }
                            }
                        }
                    }.awaitAll()
                }
            } catch (e: Exception) {
                sorted.remove(playlistId) // try again next time
            }
        }
    }

    // --- search ----------------------------------------------------------------------------------

    private val searched = ConcurrentHashMap<String, Long>()

    /** Asks the portal for titles matching [query] (movies and shows) and stores the ones not loaded yet. */
    suspend fun search(playlistId: Long, query: String) {
        val q = query.trim()
        if (q.length < 2) return
        val key = "$playlistId|${q.lowercase()}"
        val now = System.currentTimeMillis()
        if (now - (searched[key] ?: 0L) < REFRESH_MS) return
        val account = accountOf(playlistId) ?: return
        searched[key] = now
        val generation = now
        val types = if (playlistId in noShowsSection) listOf("vod") else listOf("vod", "series")
        // Movies and shows side by side; page 1 says how many pages match, the next ones are asked for together.
        coroutineScope {
            types.map { type ->
                async {
                    val first = runCatching { client.vodPage(account, type, "*", 1, search = q) }.getOrNull() ?: return@async
                    if (!first.supported) {
                        if (type == "series") noShowsSection += playlistId
                        return@async
                    }
                    if (first.items.isEmpty()) return@async
                    fun keep(items: List<StalkerVodItem>) = if (type == "series") items.map { it.copy(isSeries = true) } else items
                    store(playlistId, SEARCH, keep(first.items), null, generation, type)
                    val pages = ((first.totalItems + first.pageSize - 1) / first.pageSize.coerceAtLeast(1)).coerceAtMost(SEARCH_PAGES)
                    if (pages < 2) return@async
                    val more = (2..pages).map { p -> async { runCatching { client.vodPage(account, type, "*", p, search = q) }.getOrNull()?.items.orEmpty() } }
                        .flatMap { it.await() }
                    if (more.isNotEmpty()) store(playlistId, SEARCH, keep(more), null, generation, type)
                }
            }.awaitAll()
        }
    }

    // --- episodes --------------------------------------------------------------------------------

    /** A show's seasons and episodes from the portal. */
    suspend fun loadEpisodes(playlistId: Long, seriesId: String): Boolean {
        val account = accountOf(playlistId) ?: return false
        val generation = System.currentTimeMillis()
        // Ministra 5: seasons, then each season's episodes (an episode plays through its own files).
        val showSeasons = runCatching { client.showSeasons(account, seriesId) }.getOrDefault(emptyList())
        val episodes = if (showSeasons.isNotEmpty()) {
            showSeasons.flatMapIndexed { i, s ->
                val seasonNumber = s.number ?: Regex("\\d+").find(s.name)?.value?.toIntOrNull() ?: (i + 1)
                client.showEpisodes(account, seriesId, s.id).mapIndexed { j, e ->
                    val number = e.number ?: (j + 1)
                    EpisodeEntity(
                        playlistId = playlistId, id = "${s.id}/${e.id}", seriesId = seriesId, season = seasonNumber, number = number,
                        title = e.name.takeIf { it.isNotBlank() } ?: "Episode $number", containerExtension = null, plot = null, image = null,
                        durationSecs = null, directUrl = "${SyncManager.STALKER_SHOW_PREFIX}$seriesId|${s.id}|${e.id}", generation = generation,
                    )
                }
            }
        } else {
            // Older portals: each season lists its episode numbers, played through the season's command.
            val seasons = (if (playlistId in noShowsSection) null else runCatching { client.seasons(account, "series", seriesId) }.getOrNull()?.takeIf { it.isNotEmpty() })
                ?: client.seasons(account, "vod", seriesId)
            seasons.flatMapIndexed { i, s ->
                val seasonNumber = Regex("\\d+").find(s.name)?.value?.toIntOrNull() ?: (i + 1)
                s.episodes.map { n ->
                    EpisodeEntity(
                        playlistId = playlistId, id = "${s.id}#$n", seriesId = seriesId, season = seasonNumber, number = n,
                        title = "Episode $n", containerExtension = null, plot = null, image = null, durationSecs = null,
                        directUrl = "${SyncManager.STALKER_EPISODE_PREFIX}$n|${s.cmd}", generation = generation,
                    )
                }
            }
        }
        db.episodes().upsert(episodes)
        db.episodes().deleteStaleForSeries(playlistId, seriesId, generation)
        return true
    }

    private companion object {
        const val REFRESH_MS = 6 * 3_600_000L
        /** Titles of the kind on screen to add per load (the next load starts as the list nears its end). */
        const val BATCH = 84
        /** Pages read per load at most (shows can be few among the movies of a group). */
        const val MAX_PAGES_PER_LOAD = 40
        /** Pages of one group read by a playlist update at most (about 21,000 titles). */
        const val MAX_PAGES_PER_GROUP = 1_500
        /** Background loading: groups read side by side, requests in flight at most, pages per group per write. */
        const val GROUPS_AT_ONCE = 3
        const val REQUESTS_AT_ONCE = 6
        const val WINDOW = 8
        /** Catalogues up to this many titles are read whole after an update; bigger ones group by group as opened. */
        const val FULL_LOAD_MAX = 6_000
        /** Big catalogues: group first pages read at once; pages asked side by side when a group is scrolled. */
        const val FIRST_PAGES_AT_ONCE = 12
        const val SCROLL_PAGES_AT_ONCE = 4
        const val SEARCH_PAGES = 3
        /** Search results not loaded with their group yet: after the group's own titles. */
        const val LATE_ORDER = 1_000_000
        const val SEARCH = "\u0000search"
    }
}
