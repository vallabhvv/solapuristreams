package solapuri.streams.feature.catalog

import kotlin.concurrent.Volatile
import solapuri.streams.core.data.nowMs
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.mapLatest
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import solapuri.streams.core.data.StreamsGraph
import solapuri.streams.core.data.AppOptions
import solapuri.streams.core.data.ChannelSort
import solapuri.streams.core.data.GuideOrder
import solapuri.streams.core.data.Opt
import solapuri.streams.core.model.CategoryIds
import solapuri.streams.core.model.Channel
import solapuri.streams.core.model.ContentKind
import solapuri.streams.core.model.EpgState
import solapuri.streams.core.model.PlaybackRequest
import solapuri.streams.core.model.Programme
import solapuri.streams.core.model.canCatchUp

data class GuideState(
    val loading: Boolean = true,
    val rows: GuideRows = GuideRows.Empty,
    val windowStart: Long = 0,
    val windowEnd: Long = 0,
    /** The selected category is parental-locked and the session is not unlocked. */
    val locked: Boolean = false,
    /** The group these rows belong to. */
    val playlistId: Long? = null,
    val category: String? = null,
)

/** What tapping a programme does. */
sealed interface GuideAction {
    data class Play(val request: PlaybackRequest) : GuideAction
    data object Upcoming : GuideAction
    data object NotAvailable : GuideAction
}

/** TV guide grid: channels of a category against a 12-hour timeline (scrollable in 6-hour steps). */
@OptIn(ExperimentalCoroutinesApi::class, kotlinx.coroutines.FlowPreview::class)
class GuideViewModel(private val graph: StreamsGraph) : ViewModel() {

    /** The playlist in use, and when it was last updated (its channels are then read again). */
    private val playlist = graph.playlists.activePlaylist.map { it?.id to it?.lastSyncedAt }.distinctUntilChanged()
    private val playlistId = playlist.map { it.first }.distinctUntilChanged()
    private val category = MutableStateFlow(CategoryIds.ALL)
    val selectedCategory: StateFlow<String> = category.asStateFlow()
    private val windowStart = MutableStateFlow(defaultWindowStart())

    val epgState: StateFlow<EpgState> = playlistId.flatMapLatest { pid ->
        if (pid == null) flowOf(EpgState.Idle) else graph.epg.state(pid)
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), EpgState.Idle)

    private val lockedLive = playlistId.flatMapLatest { pid ->
        if (pid == null) flowOf(emptySet()) else graph.parental.lockedKeys(pid)
    }.map { keys -> keys.filter { it.startsWith("LIVE:") }.map { it.substringAfter(':') }.toSet() }

    /** All, Favourites, then the provider's live categories (with lock flags). */
    val categories: StateFlow<List<CategoryItem>> = combine(
        playlistId.flatMapLatest { pid -> if (pid == null) flowOf(emptyList()) else graph.catalog.categories(pid, ContentKind.LIVE) },
        lockedLive,
        graph.options.options,
    ) { list, locked, o ->
        // Settings › Appearance › Groups: the "All channels" and "Favorites" categories can be hidden.
        listOfNotNull(
            CategoryItem(CategoryIds.ALL, "All channels").takeIf { o.bool(Opt.SHOW_ALL_GROUP) },
            CategoryItem(CategoryIds.FAVORITES, "Favourites").takeIf { o.bool(Opt.SHOW_FAVORITES_GROUP) },
        ) + list.map { CategoryItem(it.id, it.name, it.id in locked) }
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())

    val includeLocked: StateFlow<Boolean> = graph.parental.includeLocked.stateIn(viewModelScope, SharingStarted.Eagerly, false)

    suspend fun unlock(pin: String) = graph.parental.unlock(pin)

    private val favouriteChanges = graph.catalog.favouriteChanges()

    /** Bumped after a manual channel order is saved, so the guide reloads in that order. */
    private val reload = MutableStateFlow(0)

    /** The playlist whose last group has been looked up: its channels are read once, for that group. */
    private val opened = MutableStateFlow<Long?>(null)
    private val openPlaylist = combine(playlist, opened) { p, open -> p.takeIf { it.first == null || it.first == open } }.filterNotNull()

    /** The group on screen with its channels in order (null while it is locked). */
    private class Group(val playlistId: Long?, val category: String, val order: GuideOrder?)

    private val group = combine(
        combine(openPlaylist, category, reload, favouriteChanges) { (pid, synced), cat, again, favs ->
            // Favourites shows changes at once (adding or removing a channel anywhere).
            GroupKey(pid, cat, synced, again, if (cat == CategoryIds.FAVORITES || cat == CategoryIds.ALL_FAVORITES) favs else null)
        }.distinctUntilChanged(),
        graph.parental.includeLocked,
        lockedLive,
        graph.options.options.map { o -> o.guideSort to if (o.guideSort == ChannelSort.NAME) o.ownNames() else null }.distinctUntilChanged(),
    ) { key, include, locked, _ -> Triple(key, include, key.category in locked && !include) }
        .distinctUntilChanged()
        .mapLatest { (key, include, blocked) ->
            Group(key.playlistId, key.category, if (key.playlistId == null || blocked) null else graph.catalog.guideOrder(key.playlistId, key.category, include))
        }

    /** The rows on screen (reported by the grid). */
    private class Shown(val rows: GuideRows, val first: Int, val last: Int)
    private val shown = MutableStateFlow<Shown?>(null)
    private var readGroup: Pair<Long?, String>? = null

    val state: StateFlow<GuideState> = combine(
        group,
        windowStart,
        graph.epg.updates,
        graph.options.options.map { o -> o.ownNames() to o.raw.filterKeys { it.startsWith(Opt.P_CATCHUP_DAYS) } }.distinctUntilChanged(),
    ) { g, start, _, _ -> g to start }
        .mapLatest { (g, start) ->
            val end = start + WINDOW_MS
            if (g.playlistId == null) return@mapLatest GuideState(loading = false)
            if (g.order == null) return@mapLatest GuideState(false, windowStart = start, windowEnd = end, locked = true, playlistId = g.playlistId, category = g.category)
            val rows = GuideRows(g.order, mixed = g.category == CategoryIds.ALL_FAVORITES, start, end)
            // The rows on screen come with the list, so nothing blinks when the guide is read again.
            val on = shown.value?.takeIf { readGroup == g.playlistId to g.category }
            val first = (on?.first ?: 0).coerceIn(0, (rows.size - 1).coerceAtLeast(0))
            readRows(rows, first, first + FIRST_ROWS, ahead = 0)
            readGroup = g.playlistId to g.category
            GuideState(false, rows, start, end, playlistId = g.playlistId, category = g.category)
        }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), GuideState())

    /** Names and programmes of the rows [first]..[last] of [rows] that are not there yet, and up to [ahead] around them. */
    private suspend fun readRows(rows: GuideRows, first: Int, last: Int, ahead: Int) {
        val missing = rows.missing(first, last, ahead)
        if (missing.isEmpty()) return
        val read = withContext(Dispatchers.Default) {
            val o = graph.options.options.value
            val byKey = if (missing.all { it.channel.name.isNotEmpty() }) missing.associate { it.key to it.channel }
            else graph.catalog.channelsById(rows.playlistId, missing.map { it.key }).associateBy { it.id }
            val channels = missing.map { row ->
                val c = byKey[row.key] ?: row.channel
                val days = o.catchupDays(c.playlistId)
                row.key to if (days > 0 && c.catchupDays > 0) c.copy(catchupDays = days) else c
            }
            // All favourites mixes playlists: each playlist's guide is read for its own channels.
            val programmes = channels.groupBy({ it.second.playlistId }, { it.second.epgChannelId }).mapValues { (pid, keys) ->
                graph.epg.window(pid, keys.filterNotNull(), rows.windowStart, rows.windowEnd)
            }
            channels.map { (key, c) -> GuideRow(c, c.epgChannelId?.let { programmes[c.playlistId]?.get(it) }.orEmpty(), key) }
        }
        rows.put(read, first, last)
    }

    /** Before the guide jumps to [index]: its row and those around it, so the list never shows empty rows there. */
    suspend fun readAround(rows: GuideRows, index: Int) = readRows(rows, index - FIRST_ROWS, index + FIRST_ROWS, ahead = 0)

    /**
     * Reorder channels: saves [channelIds] as the order of the group on screen and switches channel sorting to
     * Manual. The guide reloads in that order.
     */
    fun saveChannelOrder(channelIds: List<String>) {
        val pid = activeId.value ?: return
        val group = category.value
        viewModelScope.launch {
            graph.catalog.saveChannelOrder(pid, group, channelIds)
            graph.options.set(Opt.GUIDE_SORT, ChannelSort.MANUAL.name)
            reload.value += 1
        }
    }

    /** Loads the guide rows again (for example My list after Manage favourites). */
    fun reloadRows() {
        reload.value += 1
    }

    fun selectCategory(id: String) {
        if (category.value == id) return
        category.value = id
        // Remembered per playlist: the guide (and Back from a channel started at app start) opens it again.
        activeId.value?.let { pid -> viewModelScope.launch { graph.options.set(Opt.P_GUIDE_GROUP + pid, id) } }
    }

    /** A group chosen in another playlist: shown once that playlist is the one in use. */
    @Volatile
    private var pendingCategory: String? = null

    /**
     * Opens [categoryId] of playlist [playlistId] (groups list with every playlist). Another playlist becomes the one
     * in use; "All favourites" works with any.
     */
    fun selectIn(playlistId: Long, categoryId: String) {
        if (playlistId == activeId.value || categoryId == CategoryIds.ALL_FAVORITES) {
            selectCategory(categoryId)
            return
        }
        pendingCategory = categoryId
        viewModelScope.launch {
            graph.playlists.setActive(playlistId)
            graph.options.set(Opt.P_GUIDE_GROUP + playlistId, categoryId)
        }
    }

    init {
        // Each playlist reopens its own last group (or the group just chosen for it).
        viewModelScope.launch {
            playlistId.filterNotNull().collect { pid ->
                val chosen = pendingCategory
                pendingCategory = null
                val keepCommon = category.value == CategoryIds.ALL_FAVORITES && chosen == null
                if (!keepCommon) {
                    category.value = chosen ?: (graph.options.load().raw[Opt.P_GUIDE_GROUP + pid] as? String) ?: CategoryIds.ALL
                }
                opened.value = pid
            }
        }
    }

    fun shiftWindow(hours: Int) {
        windowStart.value += hours * 3_600_000L
    }

    private val nowRequests = MutableStateFlow(0)

    /** Increments on every "Now" so the grid scrolls back even when the window itself is unchanged. */
    val scrollToNowRequests: StateFlow<Int> = nowRequests.asStateFlow()

    fun resetWindow() {
        windowStart.value = defaultWindowStart()
        nowRequests.value += 1
    }

    private val activeId: StateFlow<Long?> = playlistId.stateIn(viewModelScope, SharingStarted.Eagerly, null)

    /** The playlist in use (its groups are expanded in the groups list). */
    val activePlaylistId: StateFlow<Long?> get() = activeId

    /** The grid shows [first]..[last] of [rows]: the ones around them are read ahead. */
    fun showRows(rows: GuideRows, first: Int, last: Int) {
        shown.value = Shown(rows, first, last)
    }

    init {
        viewModelScope.launch { shown.filterNotNull().collect { readRows(it.rows, it.first, it.last, READ_AHEAD) } }
        // Once the list stops: portals that send the guide per channel are asked for these channels. Earlier hours on
        // screen: the channels' own archive listings fill the past days the guide has no programmes for (Xtream; the
        // XMLTV guide usually starts today).
        viewModelScope.launch {
            shown.filterNotNull().debounce(300).collect { s ->
                readRows(s.rows, s.first, s.last, READ_AHEAD)
                val channels = (s.first.coerceAtLeast(0)..(s.last + 8).coerceAtMost(s.rows.size - 1)).map { s.rows[it] }.filter { it.loaded }.map { it.channel }
                val past = s.rows.windowStart < nowMs() - 65 * 60_000L
                channels.groupBy { it.playlistId }.forEach { (pid, list) ->
                    graph.epg.requestChannels(pid, list.mapNotNull { it.epgChannelId })
                    if (past) graph.epg.requestArchive(pid, list.filter { it.catchupDays > 0 })
                }
            }
        }
    }

    /** Starts a guide import for the active playlist (no-op if one is already running). */
    fun refreshGuide() {
        activeId.value?.let { graph.epg.start(it) }
    }

    /** Live now → play live; ended within the archive window → catch-up; otherwise nothing to play yet. */
    fun actionFor(channel: Channel, programme: Programme?): GuideAction {
        val now = nowMs()
        if (programme == null || programme.isOnAt(now)) {
            return GuideAction.Play(PlaybackRequest(channel.playlistId, ContentKind.LIVE, channel.id, contextId = category.value))
        }
        if (programme.startMs > now) return GuideAction.Upcoming
        return if (channel.canCatchUp(programme, now)) {
            GuideAction.Play(
                PlaybackRequest(
                    playlistId = channel.playlistId, kind = ContentKind.CATCHUP, itemId = channel.id,
                    startMs = programme.startMs, endMs = programme.stopMs, titleHint = programme.title,
                ),
            )
        } else {
            GuideAction.NotAvailable
        }
    }

    private data class GroupKey(val playlistId: Long?, val category: String, val synced: Long?, val reload: Int, val favourites: Int?)

    private fun AppOptions.ownNames() = raw.filterKeys { it.startsWith(Opt.P_CHANNEL_NAME) }

    companion object {
        const val WINDOW_MS = 12 * 3_600_000L

        /** About a screenful of rows. */
        private const val FIRST_ROWS = 20
        /** Rows read above and below the screen. */
        private const val READ_AHEAD = 80

        /** Half an hour before now, rounded down to the half hour. */
        fun defaultWindowStart(now: Long = nowMs()): Long {
            val half = 30 * 60_000L
            return (now / half) * half - half
        }
    }
}
