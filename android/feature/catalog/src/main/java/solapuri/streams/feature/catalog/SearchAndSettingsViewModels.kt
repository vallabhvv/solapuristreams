package solapuri.streams.feature.catalog

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.mapLatest
import kotlinx.coroutines.flow.onCompletion
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.coroutines.async
import solapuri.streams.core.data.AppGraph
import solapuri.streams.core.data.PinResult
import solapuri.streams.core.data.RestoreResult
import solapuri.streams.core.data.SearchResults
import solapuri.streams.core.data.userMessage
import solapuri.streams.core.model.Channel
import solapuri.streams.core.model.ContentKind
import solapuri.streams.core.model.EpgState
import solapuri.streams.core.model.GuideSource
import solapuri.streams.core.model.PlaybackRequest
import solapuri.streams.core.model.PlayerMode
import solapuri.streams.core.model.Playlist
import solapuri.streams.core.model.StreamFormat
import solapuri.streams.core.model.SyncState

/** Search results: [results] for the playlist in use (phone), [byPlaylist] for every playlist (TV pills). */
data class SearchState(
    val query: String = "",
    val searching: Boolean = false,
    val results: SearchResults? = null,
    val byPlaylist: List<Pair<Playlist, SearchResults>> = emptyList(),
    /** Nothing had the words as typed: these are the closest titles. */
    val close: Boolean = false,
)

/** Fewer results than this as typed: close matches are looked for too. */
private const val FEW_RESULTS = 5

@OptIn(FlowPreview::class, ExperimentalCoroutinesApi::class)
class SearchViewModel(private val graph: AppGraph) : ViewModel() {
    private val query = MutableStateFlow("")
    val queryText: StateFlow<String> = query.asStateFlow()

    val state: StateFlow<SearchState> = combine(query.debounce(200), graph.playlists.activePlaylist, graph.playlists.playlists, graph.parental.includeLocked) { q, p, all, include ->
        SearchParams(q, p, all, include)
    }.flatMapLatest { (q, playlist, all, include) ->
        if (playlist == null) return@flatMapLatest flowOf(SearchState(query = q))
        // Every enabled playlist, the one in use first.
        val o = graph.options.options.value
        val playlists = (listOf(playlist) + all.filter { it.id != playlist.id }).filter { o.playlistEnabled(it.id) || it.id == playlist.id }
        graph.catalog.openSearch(playlists.map { it.id }, include)
        if (q.trim().length < 2) return@flatMapLatest flowOf(SearchState(query = q))
        kotlinx.coroutines.flow.flow {
            val none = SearchResults(emptyList(), emptyList(), emptyList())
            val exact = HashMap<Long, SearchResults>()
            val close = HashMap<Long, SearchResults>()
            fun few() = exact.values.sumOf { it.size } < FEW_RESULTS
            suspend fun show(searching: Boolean) {
                val found = playlists.associateWith { p -> (exact[p.id] ?: none) + (close[p.id] ?: none) }
                emit(SearchState(q, searching, found[playlist] ?: none, found.filterValues { !it.isEmpty }.toList(), close = exact.values.all { it.isEmpty }))
            }
            // The playlist in use answers first, the others fill in.
            playlists.forEach { p ->
                exact[p.id] = searchIn(p.id, q, include)
                // Hardly anything as typed: probably a spelling mistake. The closest titles follow what was found.
                if (p == playlist && few()) close[p.id] = graph.catalog.searchClose(p.id, q, include)
                if (exact.getValue(p.id).size + (close[p.id]?.size ?: 0) > 0) show(searching = true)
            }
            // Stalker portals are asked as well (their titles are not all loaded), and the list fills in when they answer.
            val portals = playlists.filter { graph.catalog.searchesPortal(it.id) }
            if (portals.isNotEmpty()) {
                show(searching = true)
                kotlinx.coroutines.delay(250) // still typing: a newer query replaces this one before the portal is asked
                kotlinx.coroutines.coroutineScope { portals.map { p -> async { graph.catalog.searchPortal(p.id, q); exact[p.id] = searchIn(p.id, q, include) } }.forEach { it.await() } }
            }
            if (few()) playlists.drop(1).forEach { p ->
                close[p.id] = graph.catalog.searchClose(p.id, q, include)
                if (!close.getValue(p.id).isEmpty) show(searching = true)
            }
            show(searching = false)
        }
    }.onCompletion { graph.catalog.closeSearch() }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), SearchState())

    /** True while the query typed is not searched yet (the debounce): the screen shows the loading animation. */
    val pending: StateFlow<Boolean> = combine(query, state) { q, s -> q.trim().length >= 2 && (q != s.query || s.results == null) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), false)

    private data class SearchParams(val q: String, val playlist: Playlist?, val all: List<Playlist>, val include: Boolean)

    private suspend fun searchIn(playlistId: Long, q: String, include: Boolean): SearchResults {
        val found = graph.catalog.searchLocal(playlistId, q, include)
        // Settings › Other › Search › Show favorite channels first.
        return if (graph.options.options.value.bool(solapuri.streams.core.data.Opt.SEARCH_FAVORITES_FIRST)) {
            val favourites = graph.catalog.favoriteIds(playlistId, ContentKind.LIVE).first()
            found.copy(channels = found.channels.sortedBy { it.id !in favourites })
        } else {
            found
        }
    }

    fun setQuery(value: String) {
        query.value = value
    }

    private val prefs = graph.appContext.getSharedPreferences("tv_search", android.content.Context.MODE_PRIVATE)
    private val searched = MutableStateFlow(prefs.getString("history", "").orEmpty().split('\n').filter { it.isNotBlank() })

    /** What was searched last, newest first; empty with Settings › Other › Search › Show search history off. */
    val history: StateFlow<List<String>> = combine(searched, graph.options.options) { list, o -> if (o.bool(solapuri.streams.core.data.Opt.SEARCH_HISTORY)) list else emptyList() }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), if (graph.options.options.value.bool(solapuri.streams.core.data.Opt.SEARCH_HISTORY)) searched.value else emptyList())

    /** The search was finished (the keyboard's Search key, or a result was opened): remembered, the last 12. */
    fun rememberSearch() {
        val q = query.value.trim()
        if (q.length < 2 || !graph.options.options.value.bool(solapuri.streams.core.data.Opt.SEARCH_HISTORY)) return
        save((listOf(q) + searched.value.filterNot { it.equals(q, ignoreCase = true) }).take(12))
    }

    fun clearHistory() = save(emptyList())

    private fun save(list: List<String>) {
        searched.value = list
        prefs.edit().putString("history", list.joinToString("\n")).apply()
    }

    fun playRequest(channel: Channel) = PlaybackRequest(channel.playlistId, ContentKind.LIVE, channel.id)
}

data class PlaylistRow(val playlist: Playlist, val active: Boolean, val sync: SyncState, val epg: EpgState)

@OptIn(ExperimentalCoroutinesApi::class)
class SettingsViewModel(private val graph: AppGraph) : ViewModel() {

    val rows: StateFlow<List<PlaylistRow>> = combine(
        graph.playlists.playlists,
        graph.playlists.activePlaylist,
        graph.sync.states,
        graph.epg.states,
    ) { all, active, syncStates, epgStates ->
        all.map { PlaylistRow(it, it.id == active?.id, syncStates[it.id] ?: SyncState.Idle, epgStates[it.id] ?: EpgState.Idle) }
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())

    private val activeId: StateFlow<Long?> = graph.playlists.activePlaylist.map { it?.id }
        .stateIn(viewModelScope, SharingStarted.Eagerly, null)

    /** Guide sources of the active playlist. */
    val guideSources: StateFlow<List<GuideSource>> = activeId.flatMapLatest { pid ->
        if (pid == null) flowOf(emptyList()) else graph.epg.sources(pid)
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())

    val playerMode: StateFlow<PlayerMode> = graph.settings.playerMode
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), PlayerMode.BUILT_IN)

    private val _message = MutableStateFlow<String?>(null)
    /** One-off feedback (guide link added, backup restored, errors). */
    val message: StateFlow<String?> = _message.asStateFlow()
    fun clearMessage() { _message.value = null }

    fun setActive(id: Long) = viewModelScope.launch { graph.playlists.setActive(id) }

    fun refresh(id: Long) {
        graph.sync.start(id)
    }

    fun refreshGuide(id: Long) {
        graph.epg.start(id)
    }

    fun delete(id: Long) = viewModelScope.launch {
        graph.sync.cancel(id)
        graph.media.cancelScheduled(id)
        graph.playlists.delete(id)
    }

    fun setLiveFormat(id: Long, format: StreamFormat) = viewModelScope.launch { graph.playlists.setLiveFormat(id, format) }

    fun setPlayerMode(mode: PlayerMode) = viewModelScope.launch { graph.settings.setPlayerMode(mode) }

    fun addGuideSource(url: String) = viewModelScope.launch {
        val pid = activeId.value ?: return@launch
        try {
            graph.epg.addCustomSource(pid, url)
            _message.value = "Guide link added. Updating the guide…"
            graph.epg.start(pid)
        } catch (e: Exception) {
            _message.value = e.userMessage()
        }
    }

    fun removeGuideSource(id: Long) = viewModelScope.launch { graph.epg.removeSource(id) }

    // --- backup ----------------------------------------------------------------------------------

    suspend fun exportBackup(includeLogins: Boolean, appLabel: String): String = graph.backup.export(includeLogins, appLabel)

    fun restoreBackup(text: String) = viewModelScope.launch {
        try {
            val result: RestoreResult = graph.backup.restore(text)
            result.createdPlaylistIds.forEach { graph.sync.start(it) }
            _message.value = result.summary()
        } catch (e: Exception) {
            _message.value = e.userMessage()
        }
    }

    fun reportError(e: Throwable) {
        _message.value = e.userMessage()
    }

    fun report(text: String) {
        _message.value = text
    }
}

/** A lockable category row in parental settings. */
data class LockableCategory(val kind: ContentKind, val id: String, val name: String, val locked: Boolean)

@OptIn(ExperimentalCoroutinesApi::class)
class ParentalViewModel(private val graph: AppGraph) : ViewModel() {

    val pinSet: StateFlow<Boolean> = graph.parental.pinSet.stateIn(viewModelScope, SharingStarted.Eagerly, false)
    val unlocked: StateFlow<Boolean> = graph.parental.unlocked

    private val activeId = graph.playlists.activePlaylist.map { it?.id }

    /** All categories of the active playlist with their lock state (live, then movies, then series). */
    val categories: StateFlow<List<LockableCategory>> = activeId.flatMapLatest { pid ->
        if (pid == null) {
            flowOf(emptyList())
        } else {
            combine(
                graph.catalog.allCategories(pid, ContentKind.LIVE),
                graph.catalog.allCategories(pid, ContentKind.MOVIE),
                graph.catalog.allCategories(pid, ContentKind.SERIES),
                graph.parental.lockedKeys(pid),
            ) { live, movies, series, locked ->
                (live + movies + series).map { c -> LockableCategory(c.kind, c.id, c.name, "${c.kind.name}:${c.id}" in locked) }
            }
        }
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())

    suspend fun setPin(current: String?, newPin: String): PinResult = graph.parental.setPin(current, newPin)
    suspend fun clearPin(current: String): PinResult = graph.parental.clearPin(current)
    suspend fun unlock(pin: String): PinResult = graph.parental.unlock(pin)
    fun lockNow() = graph.parental.lock()

    fun toggle(category: LockableCategory) = viewModelScope.launch {
        val pid = activeId.first() ?: return@launch
        graph.parental.setLocked(pid, category.kind, category.id, !category.locked)
    }
}
