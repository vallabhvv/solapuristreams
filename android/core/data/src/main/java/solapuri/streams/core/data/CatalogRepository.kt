package solapuri.streams.core.data

import androidx.paging.Pager
import androidx.paging.PagingConfig
import androidx.paging.PagingData
import androidx.paging.map
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import solapuri.streams.core.database.CategoryPrefEntity
import solapuri.streams.core.database.EpisodeEntity
import solapuri.streams.core.database.FavoriteEntity
import solapuri.streams.core.database.StreamsDatabase
import solapuri.streams.core.database.toModel
import solapuri.streams.core.model.Category
import solapuri.streams.core.model.CategoryIds
import solapuri.streams.core.model.Channel
import solapuri.streams.core.model.ContentKind
import solapuri.streams.core.model.ContinueItem
import solapuri.streams.core.model.Movie
import solapuri.streams.core.model.MovieDetails
import solapuri.streams.core.model.Series
import solapuri.streams.core.model.SeriesDetails
import solapuri.streams.core.model.WatchProgress

private val SEARCHED = listOf(ContentKind.LIVE, ContentKind.MOVIE, ContentKind.SERIES)

/** A group in Manage groups. [position] is its place in the manual order. */
data class ManagedGroup(val category: Category, val hidden: Boolean, val position: Int)

data class SearchResults(
    val channels: List<Channel>,
    val movies: List<Movie>,
    val series: List<Series>,
) {
    val size: Int get() = channels.size + movies.size + series.size
    val isEmpty: Boolean get() = size == 0

    /** These results, then those of [more] not among them. */
    operator fun plus(more: SearchResults) = SearchResults(
        (channels + more.channels).distinctBy { it.id }, (movies + more.movies).distinctBy { it.id }, (series + more.series).distinctBy { it.id },
    )
}

/**
 * A group's channels in the guide's order. Only ids, so a group of any size opens at once; a channel's details are read
 * when it comes near the screen. Favourites are short lists and come with their [channels].
 */
class GuideOrder(val playlistId: Long, val ids: List<String>, val channels: List<Channel>? = null)

/** Reorder channels: saved positions first; channels without one keep their place after them. */
internal fun <T> manualOrder(items: List<T>, positions: Map<String, Int>, id: (T) -> String): List<T> =
    if (positions.isEmpty()) items else items.sortedBy { positions[id(it)] ?: Int.MAX_VALUE }

/** Read access to a synced catalogue plus favourites and watch progress. */
class CatalogRepository(
    private val db: StreamsDatabase,
    private val playlists: PlaylistRepository,
    private val xtream: solapuri.streams.source.xtream.XtreamClient,
    private val options: OptionsRepository,
    /** Stalker portals: loads a movies / shows group when it is opened. */
    private val stalkerVod: solapuri.streams.core.data.stalker.StalkerVod? = null,
) {
    private val pagingConfig = PagingConfig(pageSize = 60, prefetchDistance = 30, enablePlaceholders = false)

    /** The groups shown in the app: hidden ones left out, in the order chosen in Manage groups. */
    fun categories(playlistId: Long, kind: ContentKind): Flow<List<Category>> =
        managedGroups(playlistId, kind).map { list -> list.filterNot { it.hidden }.map { it.category } }
            // Stalker portals that list shows with the movies: put each movie group where its titles belong (once).
            .onStart { if (kind == ContentKind.MOVIE || kind == ContentKind.SERIES) stalkerVod?.sortGroups(playlistId) }

    /** Every group, hidden or not (parental locks). */
    fun allCategories(playlistId: Long, kind: ContentKind): Flow<List<Category>> =
        db.categories().observe(playlistId, kind.name).map { list -> list.map { it.toModel() } }

    /** Settings › Playlists › Manage groups: every group with its visibility, in the current sort order. */
    fun managedGroups(playlistId: Long, kind: ContentKind): Flow<List<ManagedGroup>> = combine(
        db.categories().observe(playlistId, kind.name),
        db.categoryPrefs().observe(playlistId, kind.name),
        options.options.map { it.groupSort(playlistId, kind.name) }.distinctUntilChanged(),
    ) { cats, prefs, sort ->
        val byId = prefs.associateBy { it.categoryId }
        val groups = cats.map { c -> ManagedGroup(c.toModel(), byId[c.id]?.hidden == true, byId[c.id]?.position ?: (100_000 + c.sortOrder)) }
        when (sort) {
            GroupSort.NAME -> groups.sortedBy { it.category.name.lowercase() }
            GroupSort.MANUAL -> groups.sortedBy { it.position }
            else -> groups
        }
    }

    suspend fun setGroupHidden(playlistId: Long, kind: ContentKind, categoryId: String, hidden: Boolean) {
        ensureGroupPrefs(playlistId, kind)
        db.categoryPrefs().setHidden(playlistId, kind.name, categoryId, hidden)
    }

    suspend fun setAllGroupsHidden(playlistId: Long, kind: ContentKind, hidden: Boolean) {
        ensureGroupPrefs(playlistId, kind)
        db.categoryPrefs().setAllHidden(playlistId, kind.name, hidden)
    }

    /** Manual order: saves [categoryIds] (top first) as the groups' order in one write; hidden groups stay hidden. */
    suspend fun saveGroupOrder(playlistId: Long, kind: ContentKind, categoryIds: List<String>) {
        ensureGroupPrefs(playlistId, kind)
        val hidden = db.categoryPrefs().list(playlistId, kind.name).associate { it.categoryId to it.hidden }
        db.categoryPrefs().upsert(categoryIds.mapIndexed { i, id -> CategoryPrefEntity(playlistId, kind.name, id, hidden[id] == true, i) })
    }

    /** Rows for groups imported before Manage groups existed. */
    private suspend fun ensureGroupPrefs(playlistId: Long, kind: ContentKind) {
        val cats = db.categories().list(playlistId, kind.name)
        db.categoryPrefs().insertNew(cats.map { CategoryPrefEntity(playlistId, kind.name, it.id, hidden = false, position = it.sortOrder) })
    }

    /** [includeLocked]: false hides parental-locked categories from All/Favourites/Recent. */
    /** Settings › Appearance › TV guide › Channel names editor: the user's own name for a channel. */
    private fun Channel.renamed(): Channel = ownName(playlistId, id)?.let { copy(name = it) } ?: this

    private fun ownName(playlistId: Long, channelId: String): String? =
        (options.options.value.raw[Opt.P_CHANNEL_NAME + playlistId + "_" + channelId] as? String)?.takeIf { it.isNotBlank() }

    suspend fun renameChannel(playlistId: Long, channelId: String, name: String) {
        options.set(Opt.P_CHANNEL_NAME + playlistId + "_" + channelId, name.trim())
    }

    fun channels(playlistId: Long, categoryId: String, includeLocked: Boolean): Flow<PagingData<Channel>> = Pager(pagingConfig) {
        val dao = db.channels()
        when (categoryId) {
            CategoryIds.ALL -> dao.pageAll(playlistId, includeLocked)
            CategoryIds.FAVORITES -> dao.pageFavorites(playlistId, includeLocked)
            CategoryIds.ALL_FAVORITES -> db.allPlaylists().pageFavouriteChannels(includeLocked)
            // Settings › Appearance › Player › History › History day count.
            CategoryIds.RECENT -> dao.pageRecent(playlistId, includeLocked, System.currentTimeMillis() - options.options.value.int(Opt.HISTORY_DAYS).coerceAtLeast(1) * 86_400_000L)
            else -> dao.pageByCategory(playlistId, categoryId)
        }
    }.flow.map { page -> page.map { it.toModel().renamed() } }

    @OptIn(androidx.paging.ExperimentalPagingApi::class)
    fun movies(playlistId: Long, categoryId: String, includeLocked: Boolean): Flow<PagingData<Movie>> = Pager(
        pagingConfig,
        // Stalker portals: the group loads from the portal as it is scrolled (nothing is cut).
        remoteMediator = stalkerVod?.mediator(playlistId, ContentKind.MOVIE, categoryId),
    ) {
        movieRows(playlistId, categoryId, includeLocked)
    }.flow.map { page -> page.map { it.toModel() } }

    private fun movieRows(playlistId: Long, categoryId: String, includeLocked: Boolean) = db.movies().let { dao ->
        when (categoryId) {
            CategoryIds.ALL -> dao.pageAll(playlistId, includeLocked)
            CategoryIds.FAVORITES -> dao.pageFavorites(playlistId, includeLocked)
            CategoryIds.MYLIST -> dao.pageSaved(playlistId, listKind(ContentKind.MOVIE), includeLocked)
            CategoryIds.ALL_FAVORITES -> db.allPlaylists().pageMovies(ContentKind.MOVIE.name, includeLocked)
            CategoryIds.RECENT -> dao.pageRecent(playlistId, includeLocked)
            else -> dao.pageByCategory(playlistId, categoryId)
        }
    }

    @OptIn(androidx.paging.ExperimentalPagingApi::class)
    fun series(playlistId: Long, categoryId: String, includeLocked: Boolean): Flow<PagingData<Series>> = Pager(
        pagingConfig,
        remoteMediator = stalkerVod?.mediator(playlistId, ContentKind.SERIES, categoryId),
    ) {
        seriesRows(playlistId, categoryId, includeLocked)
    }.flow.map { page -> page.map { it.toModel() } }

    private fun seriesRows(playlistId: Long, categoryId: String, includeLocked: Boolean) = db.series().let { dao ->
        when (categoryId) {
            CategoryIds.ALL -> dao.pageAll(playlistId, includeLocked)
            CategoryIds.FAVORITES -> dao.pageFavorites(playlistId, includeLocked)
            CategoryIds.MYLIST -> dao.pageSaved(playlistId, listKind(ContentKind.SERIES), includeLocked)
            CategoryIds.ALL_FAVORITES -> db.allPlaylists().pageSeries(ContentKind.SERIES.name, includeLocked)
            CategoryIds.RECENT -> dao.pageRecent(playlistId, includeLocked)
            else -> dao.pageByCategory(playlistId, categoryId)
        }
    }

    /** How many movies or shows a group has: the lists themselves are read in parts, so they only know the loaded ones. */
    suspend fun titleCount(playlistId: Long, kind: ContentKind, categoryId: String, includeLocked: Boolean): Int {
        val rows: androidx.paging.PagingSource<Int, *> =
            if (kind == ContentKind.MOVIE) movieRows(playlistId, categoryId, includeLocked) else seriesRows(playlistId, categoryId, includeLocked)
        val page = rows.load(androidx.paging.PagingSource.LoadParams.Refresh(null, 1, true)) as? androidx.paging.PagingSource.LoadResult.Page ?: return 0
        val stored = page.data.size + page.itemsBefore.coerceAtLeast(0) + page.itemsAfter.coerceAtLeast(0)
        return maxOf(stored, stalkerVod?.groupSize(playlistId, kind, categoryId) ?: 0)
    }

    /** Channels whose provider keeps an archive (catch-up). */
    suspend fun catchupChannels(playlistId: Long, includeLocked: Boolean): List<Channel> =
        db.channels().listCatchup(playlistId, includeLocked).map { it.toModel().renamed() }

    /** Every channel of a group in the guide's order (see [GuideOrder]). */
    suspend fun guideOrder(playlistId: Long, categoryId: String, includeLocked: Boolean): GuideOrder = withContext(Dispatchers.Default) {
        if (categoryId == CategoryIds.FAVORITES || categoryId == CategoryIds.ALL_FAVORITES) {
            val channels = guideChannels(playlistId, categoryId, includeLocked, limit = Int.MAX_VALUE)
            return@withContext GuideOrder(playlistId, channels.map { it.id }, channels)
        }
        val dao = db.channels()
        val all = categoryId == CategoryIds.ALL || categoryId == CategoryIds.RECENT
        suspend fun ids() = if (all) dao.allIds(playlistId, includeLocked) else dao.idsInCategory(playlistId, categoryId)
        // shortcut: these two sorts hold every name of the group for a moment, move them into SQL if a group nears a million channels.
        suspend fun sortRows() = if (all) dao.allSortRows(playlistId, includeLocked) else dao.sortRowsInCategory(playlistId, categoryId)
        val ids = when (options.options.value.guideSort) {
            ChannelSort.PLAYLIST -> ids()
            ChannelSort.MANUAL -> manualOrder(ids(), savedPositions(playlistId, categoryId)) { it }
            ChannelSort.NUMBER -> sortRows().sortedWith(compareBy(nullsLast()) { it.number }).map { it.id }
            ChannelSort.NAME -> sortRows().map { it.id to (ownName(playlistId, it.id) ?: it.name).lowercase() }.sortedBy { it.second }.map { it.first }
        }
        GuideOrder(playlistId, ids)
    }

    /** The channels with these ids (in no particular order). */
    suspend fun channelsById(playlistId: Long, ids: List<String>): List<Channel> =
        ids.chunked(900).flatMap { db.channels().byIds(playlistId, it) }.map { it.toModel().renamed() }

    private suspend fun savedPositions(playlistId: Long, groupId: String): Map<String, Int> =
        db.channelOrder().list(playlistId, groupId).associate { it.channelId to it.position }

    /** A group's channels all at once, at most [limit] (the player's channel list, the multi-screen picker). */
    suspend fun guideChannels(playlistId: Long, categoryId: String, includeLocked: Boolean, limit: Int): List<Channel> {
        val dao = db.channels()
        val rows = when (categoryId) {
            CategoryIds.ALL, CategoryIds.RECENT -> dao.listAll(playlistId, includeLocked, limit)
            CategoryIds.FAVORITES -> dao.listFavorites(playlistId, includeLocked, limit)
            CategoryIds.ALL_FAVORITES -> db.allPlaylists().favouriteChannels(includeLocked, limit)
            else -> dao.listByCategory(playlistId, categoryId, limit)
        }
        val channels = rows.map { it.toModel().renamed() }
        // Settings › Appearance › TV guide › Channels sorting (also used by the player's channel list and zapping).
        return when (options.options.value.guideSort) {
            ChannelSort.NUMBER -> channels.sortedWith(compareBy(nullsLast()) { it.number })
            ChannelSort.NAME -> channels.sortedBy { it.name.lowercase() }
            ChannelSort.MANUAL -> manualOrder(channels, savedPositions(playlistId, categoryId)) { it.id }
            ChannelSort.PLAYLIST -> channels
        }
    }

    /** Saves the order of a group's channels (TV guide › Reorder channels). */
    suspend fun saveChannelOrder(playlistId: Long, groupId: String, channelIds: List<String>) {
        db.channelOrder().replace(playlistId, groupId, channelIds.mapIndexed { i, id -> solapuri.streams.core.database.ChannelOrderEntity(playlistId, groupId, id, i) })
    }

    fun latestMovies(playlistId: Long, includeLocked: Boolean, limit: Int = 12): Flow<List<Movie>> =
        db.movies().observeLatest(playlistId, includeLocked, limit).map { rows -> rows.map { it.toModel() } }

    fun topRatedSeries(playlistId: Long, includeLocked: Boolean, limit: Int = 12): Flow<List<Series>> =
        db.series().observeTopRated(playlistId, includeLocked, limit).map { rows -> rows.map { it.toModel() } }

    fun continueWatching(playlistId: Long, includeLocked: Boolean, limit: Int = 15): Flow<List<ContinueItem>> =
        db.userData().observeContinueWatching(playlistId, includeLocked, limit).map { rows ->
            rows.mapNotNull { p ->
                val kind = runCatching { ContentKind.valueOf(p.kind) }.getOrNull() ?: return@mapNotNull null
                ContinueItem(p.playlistId, kind, p.itemId, p.parentId, p.title, p.image, p.positionMs, p.durationMs)
            }
        }

    suspend fun counts(playlistId: Long): Triple<Int, Int, Int> {
        val movies = db.movies().count(playlistId)
        val shows = db.series().count(playlistId)
        // Big Stalker portals load titles as groups are opened: their own sizes stand for the whole catalogue.
        val portal = (options.options.value.raw[SyncManager.PORTAL_COUNTS + playlistId] as? String)?.split(",")?.mapNotNull { it.toIntOrNull() }?.takeIf { it.size == 2 }
        return Triple(db.channels().count(playlistId), maxOf(movies, portal?.get(0) ?: 0), maxOf(shows, portal?.get(1) ?: 0))
    }

    /** Channels with [query] in their name (picking a channel for multi-screen). */
    suspend fun searchChannels(playlistId: Long, query: String, includeLocked: Boolean, limit: Int): List<Channel> =
        db.channels().search(playlistId, query.trim().lowercase(), limit, includeLocked).map { it.toModel().renamed() }

    /** Stalker portals: logs in ahead so the first channel, catch-up or search answers sooner. */
    fun warmUpPortal(playlistId: Long) = stalkerVod?.warmUp(playlistId)

    /** True for playlists whose titles are also searched on the server (Stalker portals: not all are loaded). */
    suspend fun searchesPortal(playlistId: Long): Boolean = stalkerVod != null && playlists.source(playlistId) is PlaylistSource.Stalker

    /** Stalker portals: asks the portal for titles matching [query] and stores them (a few seconds at most). */
    suspend fun searchPortal(playlistId: Long, query: String) {
        if (query.trim().length < 2 || !searchesPortal(playlistId)) return
        kotlinx.coroutines.withTimeoutOrNull(10_000) { runCatching { stalkerVod?.search(playlistId, query) } }
    }

    // Search goes through the titles in memory (TitleIndex), read once when the Search page opens.
    private val titleLists = HashMap<String, Deferred<TitleIndex>>()
    private val titleReader = CoroutineScope(SupervisorJob() + Dispatchers.IO.limitedParallelism(2))

    /** The Search page opened: reads the titles of [playlistIds] (in this order) while the user types. */
    fun openSearch(playlistIds: List<Long>, includeLocked: Boolean) {
        titleReader.launch { runCatching { playlistIds.forEach { id -> SEARCHED.forEach { titles(id, it, includeLocked) } } } }
    }

    /** The Search page closed: frees the titles. */
    fun closeSearch() = synchronized(titleLists) {
        titleLists.values.forEach { it.cancel() }
        titleLists.clear()
    }

    private suspend fun titles(playlistId: Long, kind: ContentKind, includeLocked: Boolean): TitleIndex {
        val count = when (kind) { ContentKind.LIVE -> db.channels().count(playlistId); ContentKind.MOVIE -> db.movies().count(playlistId); else -> db.series().count(playlistId) }
        // Read again when the playlist was updated, or a portal's titles are still coming in.
        val list = "$playlistId|$kind|"
        val key = "$list$includeLocked|$count|${playlists.get(playlistId)?.lastSyncedAt}"
        return synchronized(titleLists) {
            titleLists[key] ?: titleReader.async { readTitles(playlistId, kind, includeLocked, count) }.also {
                titleLists.keys.removeAll { old -> old.startsWith(list) }
                titleLists[key] = it
            }
        }.await()
    }

    private fun readTitles(playlistId: Long, kind: ContentKind, includeLocked: Boolean, count: Int): TitleIndex {
        val table = when (kind) { ContentKind.LIVE -> "channel"; ContentKind.MOVIE -> "movie"; else -> "series" }
        // The same rule as the other lists (Daos.kt): no hidden groups, and no locked ones without the PIN.
        fun outside(groups: String) = "(categoryId IS NULL OR categoryId NOT IN (SELECT categoryId FROM $groups AND playlistId = $playlistId AND kind = '${kind.name}'))"
        val visible = outside("category_pref WHERE hidden = 1") + if (includeLocked) "" else " AND " + outside("locked_category WHERE 1")
        val titles = TitleIndex.Builder(count)
        val name = android.database.CharArrayBuffer(256)
        db.query("SELECT rowid, name FROM $table WHERE playlistId = ? AND $visible ORDER BY sortOrder", arrayOf<Any?>(playlistId)).use { rows ->
            while (rows.moveToNext()) {
                rows.copyStringToBuffer(1, name)
                titles.add(rows.getLong(0), name.data, name.sizeCopied)
            }
        }
        return titles.build()
    }

    /** What the app already has with [query] in its name. */
    suspend fun searchLocal(playlistId: Long, query: String, includeLocked: Boolean, limit: Int = 40): SearchResults =
        found(playlistId, includeLocked) { it.containing(query, limit) }

    /** Titles that look like [query] although it is misspelt (used when hardly anything has it as typed). */
    suspend fun searchClose(playlistId: Long, query: String, includeLocked: Boolean, limit: Int = 40): SearchResults =
        found(playlistId, includeLocked) { it.close(query, limit) }

    private suspend fun found(playlistId: Long, includeLocked: Boolean, look: (TitleIndex) -> List<Long>): SearchResults = coroutineScope {
        val (channels, movies, series) = SEARCHED.map { kind -> async(Dispatchers.Default) { look(titles(playlistId, kind, includeLocked)) } }.map { it.await() }
        // In the order found.
        fun <T, R> List<Long>.placed(items: List<T>, at: (T) -> Long, item: (T) -> R): List<R> = items.associateBy(at).let { byRow -> mapNotNull { row -> byRow[row]?.let(item) } }
        SearchResults(
            channels = channels.placed(db.channels().at(channels), { it.at }) { it.item.toModel().renamed() },
            movies = movies.placed(db.movies().at(movies), { it.at }) { it.item.toModel() },
            series = series.placed(db.series().at(series), { it.at }) { it.item.toModel() },
        )
    }

    suspend fun channel(playlistId: Long, id: String): Channel? = db.channels().get(playlistId, id)?.toModel()?.renamed()

    /** The channel with this number in the playlist (typed on the remote's number keys). */
    suspend fun channelByNumber(playlistId: Long, number: Int, includeLocked: Boolean): Channel? =
        db.channels().byNumber(playlistId, number, includeLocked)?.toModel()?.renamed()

    /** The movie as the playlist has it, at once; [movieDetails] adds the plot, cast and backdrop from the server. */
    suspend fun movieNow(playlistId: Long, movieId: String): MovieDetails? =
        db.movies().get(playlistId, movieId)?.toModel()?.let { MovieDetails(it, null, null, null, null, null, null, null) }

    /** Movie with extra details from the server (Xtream). M3U movies only have what the playlist provided. */
    suspend fun movieDetails(playlistId: Long, movieId: String): MovieDetails? {
        val movie = db.movies().get(playlistId, movieId)?.toModel() ?: return null
        val source = playlists.source(playlistId)
        if (source !is PlaylistSource.Xtream) {
            return MovieDetails(movie, null, null, null, null, null, null, null)
        }
        val info = runCatching { xtream.vodInfo(source.credentials, movieId) }.getOrNull()
        currentCoroutineContext().ensureActive() // no longer wanted is not the same as "no details": nothing to show or remember
        return MovieDetails(
            movie = movie.copy(
                rating = movie.rating ?: info?.rating,
                containerExtension = movie.containerExtension ?: info?.containerExtension,
            ),
            plot = info?.plot,
            genre = info?.genre,
            director = info?.director,
            cast = info?.cast,
            releaseDate = info?.releaseDate,
            durationSecs = info?.durationSecs,
            backdrop = info?.backdrop,
        )
    }

    /** Cached series details; call [refreshSeries] to (re)load episodes from an Xtream server. */
    fun seriesDetails(playlistId: Long, seriesId: String): Flow<SeriesDetails?> =
        combine(
            db.episodes().observeForSeries(playlistId, seriesId),
            kotlinx.coroutines.flow.flow { emit(db.series().get(playlistId, seriesId)) },
        ) { episodes, series ->
            series?.let {
                SeriesDetails(
                    series = it.toModel(),
                    seasons = episodes.map { e -> e.season }.distinct().sorted(),
                    episodes = episodes.map { e -> e.toModel() },
                    backdrop = null,
                )
            }
        }

    /** Loads the episode list from the server and caches it. Returns the backdrop/plot details if any. */
    suspend fun refreshSeries(playlistId: Long, seriesId: String): SeriesExtras? {
        val any = playlists.source(playlistId)
        if (any is PlaylistSource.Stalker) {
            stalkerVod?.loadEpisodes(playlistId, seriesId)
            val s = db.series().get(playlistId, seriesId)
            return SeriesExtras(plot = s?.plot, genre = s?.genre, backdrop = null)
        }
        val source = any as? PlaylistSource.Xtream ?: return null
        val info = xtream.seriesInfo(source.credentials, seriesId)
        val generation = System.currentTimeMillis()
        val seriesName = db.series().get(playlistId, seriesId)?.name
        db.episodes().upsert(
            info.episodes.map { e ->
                EpisodeEntity(
                    playlistId = playlistId, id = e.id, seriesId = seriesId, season = e.season, number = e.episodeNumber,
                    title = solapuri.streams.core.model.EpisodeTitles.clean(e.title, seriesName, e.episodeNumber), containerExtension = e.containerExtension, plot = e.plot, image = e.image,
                    durationSecs = e.durationSecs, directUrl = null, generation = generation,
                )
            },
        )
        db.episodes().deleteStaleForSeries(playlistId, seriesId, generation)
        return SeriesExtras(plot = info.plot, genre = info.genre, backdrop = info.backdrop)
    }

    data class SeriesExtras(val plot: String?, val genre: String?, val backdrop: String?)

    // --- favourites & progress -------------------------------------------------------------------

    fun isFavorite(playlistId: Long, kind: ContentKind, itemId: String): Flow<Boolean> =
        db.userData().observeIsFavorite(playlistId, kind.name, itemId)

    suspend fun toggleFavorite(playlistId: Long, kind: ContentKind, itemId: String) {
        val dao = db.userData()
        if (dao.isFavorite(playlistId, kind.name, itemId)) {
            dao.deleteFavorite(playlistId, kind.name, itemId)
        } else {
            dao.upsertFavorite(FavoriteEntity(playlistId, kind.name, itemId, System.currentTimeMillis()))
        }
    }

    /** "My list" for movies and shows: kept in the favourite table under its own kind. */
    private fun listKind(kind: ContentKind) = "LIST_" + kind.name

    /** My list across all playlists: favourite channels, and movies and shows saved to My list. */
    fun allListChannels(includeLocked: Boolean): Flow<List<Channel>> =
        db.allPlaylists().observeFavouriteChannels(includeLocked).map { list -> list.map { it.toModel().renamed() } }

    fun allListMovies(includeLocked: Boolean): Flow<List<Movie>> =
        db.allPlaylists().observeMovies(listKind(ContentKind.MOVIE), includeLocked).map { list -> list.map { it.toModel() } }

    fun allListSeries(includeLocked: Boolean): Flow<List<Series>> =
        db.allPlaylists().observeSeries(listKind(ContentKind.SERIES), includeLocked).map { list -> list.map { it.toModel() } }

    /** Changes whenever a favourite or My list entry is added or removed in any playlist. */
    fun favouriteChanges(): Flow<Int> = db.allPlaylists().observeFavouriteCount()

    /** My list screen: favourite channels and the movies and shows saved to My list. */
    fun myListChannels(playlistId: Long, includeLocked: Boolean): Flow<List<Channel>> =
        db.channels().observeFavorites(playlistId, includeLocked).map { list -> list.map { it.toModel().renamed() } }

    fun myListMovies(playlistId: Long, includeLocked: Boolean): Flow<List<Movie>> =
        db.movies().observeSaved(playlistId, listKind(ContentKind.MOVIE), includeLocked).map { list -> list.map { it.toModel() } }

    fun myListSeries(playlistId: Long, includeLocked: Boolean): Flow<List<Series>> =
        db.series().observeSaved(playlistId, listKind(ContentKind.SERIES), includeLocked).map { list -> list.map { it.toModel() } }

    fun listIds(playlistId: Long, kind: ContentKind): Flow<Set<String>> =
        db.userData().observeFavoriteIds(playlistId, listKind(kind)).map { it.toSet() }

    suspend fun toggleList(playlistId: Long, kind: ContentKind, itemId: String) {
        val dao = db.userData()
        val k = listKind(kind)
        if (dao.isFavorite(playlistId, k, itemId)) dao.deleteFavorite(playlistId, k, itemId)
        else dao.upsertFavorite(FavoriteEntity(playlistId, k, itemId, System.currentTimeMillis()))
    }

    fun favoriteIds(playlistId: Long, kind: ContentKind): Flow<Set<String>> =
        db.userData().observeFavoriteIds(playlistId, kind.name).map { it.toSet() }

    /** Long press › Remove from Continue watching: forgets where a movie (or every episode of a show) was stopped. */
    suspend fun removeFromContinue(playlistId: Long, kind: ContentKind, itemId: String) {
        val dao = db.userData()
        if (kind == ContentKind.SERIES) dao.deleteSeriesProgress(playlistId, itemId)
        else dao.deleteItemProgress(playlistId, kind.name, itemId)
    }

    fun progress(playlistId: Long, kind: ContentKind, itemId: String): Flow<WatchProgress?> =
        db.userData().observeProgress(playlistId, kind.name, itemId).map { it?.toModel() }

    fun episodeProgress(playlistId: Long, seriesId: String): Flow<Map<String, WatchProgress>> =
        db.userData().observeEpisodeProgress(playlistId, seriesId).map { list -> list.associate { it.itemId to it.toModel() } }
}
