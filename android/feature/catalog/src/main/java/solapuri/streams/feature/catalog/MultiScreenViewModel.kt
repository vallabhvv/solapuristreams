package solapuri.streams.feature.catalog

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.transformLatest
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import solapuri.streams.core.data.AppGraph
import solapuri.streams.core.data.userMessage
import solapuri.streams.core.model.CategoryIds
import solapuri.streams.core.model.Channel
import solapuri.streams.core.model.ContentKind
import solapuri.streams.core.player.PlayerHandoff
import solapuri.streams.core.player.StreamsPlayers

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
    val full: Boolean get() = slots.size >= MultiScreenViewModel.MAX_SLOTS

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

/**
 * Multiview: up to nine live channels at once. Each window has its own player. Only the selected window has sound
 * and audio focus, so the players do not pause each other. Shared by the phone and TV apps.
 */
@OptIn(ExperimentalCoroutinesApi::class, FlowPreview::class, androidx.media3.common.util.UnstableApi::class)
class MultiScreenViewModel(private val graph: AppGraph) : ViewModel() {

    private val players = HashMap<Int, ExoPlayer>()
    private val listeners = HashMap<Int, SlotListener>()
    private val items = HashMap<Int, solapuri.streams.core.model.PlayableItem>()
    private val loadJobs = HashMap<Int, Job>()
    private var nextId = 1
    private val _state = MutableStateFlow(MultiScreenState())
    val state: StateFlow<MultiScreenState> = _state.asStateFlow()

    private val playlistId = graph.playlists.activePlaylist.map { it?.id }.distinctUntilChanged()

    init {
        viewModelScope.launch {
            graph.playlists.playlists.collect { all ->
                _state.update { s -> s.copy(limits = all.mapNotNull { p -> p.maxConnections?.let { p.id to it } }.toMap()) }
            }
        }
    }

    fun player(id: Int): Player? = players[id]

    /** The screen opens: what the full-screen player was showing takes the first window, still playing. */
    fun takeFromPlayer() {
        val (channel, player) = PlayerHandoff.takeForMultiview() ?: return
        _state.value.slots.firstOrNull { it.channel.isSame(channel) }?.let { remove(it.id) }
        if (_state.value.full) remove(_state.value.slots.last().id)
        open(channel, at = 0, running = player)
    }

    /** Adds [channel] in a new window, or puts it in window [replace]. */
    fun add(channel: Channel, replace: Int? = null) {
        val at = _state.value.slots.indexOfFirst { it.id == replace }
        if (at >= 0) remove(replace!!)
        if (!_state.value.full) open(channel, if (at >= 0) at else _state.value.slots.size)
    }

    private fun open(channel: Channel, at: Int, running: ExoPlayer? = null) {
        val id = nextId++
        // Before the state changes, so the window can attach its picture straight away.
        val player = running ?: newPlayer()
        connect(id, player)
        val loading = player.playbackState != Player.STATE_READY
        _state.update { s -> s.copy(slots = s.slots.toMutableList().apply { add(at.coerceAtMost(size), MultiSlot(id, channel, loading)) }) }
        // The first window has the sound, and so does the one that was full screen; more windows come in silently.
        if (_state.value.slots.size == 1 || running != null) selectAudio(id) else applyAudio()
        fitQuality()
        if (running == null) load(id, channel)
    }

    private fun newPlayer() = StreamsPlayers.create(graph.appContext, handleAudioFocus = false, small = true)

    private fun connect(id: Int, player: ExoPlayer) {
        players[id] = player
        listeners[id] = SlotListener(id).also(player::addListener)
    }

    private fun load(id: Int, channel: Channel) {
        loadJobs.remove(id)?.cancel()
        loadJobs[id] = viewModelScope.launch {
            val player = players[id] ?: return@launch
            try {
                val item = graph.playback.resolve(PlayerHandoff.requestOf(channel))
                items[id] = item
                player.setMediaItem(StreamsPlayers.mediaItem(item))
                player.prepare()
                player.playWhenReady = true
                runCatching { graph.playback.saveProgress(item, 0, 0) } // "Recently watched"
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                change(id) { it.copy(loading = false, error = e.userMessage()) }
            }
        }
    }

    fun retry(id: Int) {
        val slot = _state.value.slots.firstOrNull { it.id == id } ?: return
        change(id) { it.copy(loading = true, error = null) }
        load(id, slot.channel)
    }

    fun remove(id: Int) {
        loadJobs.remove(id)?.cancel()
        _state.update { s -> s.copy(slots = s.slots.filterNot { it.id == id }) }
        players.remove(id)?.release()
        listeners.remove(id)
        items.remove(id)
        if (_state.value.audioId == id) _state.value.slots.firstOrNull()?.let { selectAudio(it.id) }
        fitQuality()
    }

    /**
     * Window [id] goes full screen: its running player moves to the full-screen player and comes back with
     * [resumeAll]. Returns what to play there.
     */
    fun toFullScreen(id: Int): solapuri.streams.core.model.PlaybackRequest? {
        val slot = _state.value.slots.firstOrNull { it.id == id } ?: return null
        val request = PlayerHandoff.requestOf(slot.channel)
        selectAudio(id)
        if (slot.error == null) players.remove(id)?.let { p ->
            listeners.remove(id)?.let(p::removeListener)
            p.trackSelectionParameters = p.trackSelectionParameters.buildUpon().clearVideoSizeConstraints().build()
            PlayerHandoff.park(p, PlayerHandoff.mediaIdFor(request), slot.channel)
            change(id) { it.copy(away = true) }
        }
        return request
    }

    /** The channel of the window with the sound, when it belongs to a playlist. */
    fun soundChannel(): Channel? = _state.value.let { s -> s.slots.firstOrNull { it.id == s.audioId } }?.channel?.takeIf { it.playlistId != PlayerHandoff.NO_PLAYLIST }

    /** Gives the sound (and audio focus) to window [id]. */
    fun selectAudio(id: Int) {
        _state.update { it.copy(audioId = id) }
        applyAudio()
    }

    /**
     * Stops every stream while the screen is not visible: this closes the provider connections (pausing live TV
     * would keep them open and fall behind live). The channels stay; [resumeAll] reconnects.
     */
    fun pauseAll() = players.values.forEach { it.stop() }

    fun resumeAll() {
        // Back from full screen: that window gets its player again, unless another channel was chosen there.
        _state.value.slots.filter { it.id !in players }.forEach { slot ->
            val wanted = PlayerHandoff.mediaIdFor(PlayerHandoff.requestOf(slot.channel))
            val back = PlayerHandoff.take()
            if (back != null && back.mediaId != wanted) back.player.release()
            val same = back?.player?.takeIf { back.mediaId == wanted }
            connect(slot.id, same ?: newPlayer())
            change(slot.id) { it.copy(loading = same?.playbackState != Player.STATE_READY, error = null, away = false) }
            if (same == null) load(slot.id, slot.channel)
            applyAudio()
            fitQuality()
        }
        players.forEach { (id, p) ->
            if (p.mediaItemCount > 0 && p.playbackState == Player.STATE_IDLE && p.playerError == null) {
                // Show the spinner while reconnecting rather than a black window.
                change(id) { it.copy(loading = true, error = null) }
                p.seekToDefaultPosition() // live again, not where it was left
                p.prepare()
                p.play()
            }
        }
    }

    private fun applyAudio() {
        val audio = _state.value.audioId
        players.forEach { (id, p) ->
            p.volume = if (id == audio) 1f else 0f
            p.setAudioAttributes(StreamsPlayers.audioAttributes, id == audio)
        }
    }

    /** Streams that offer several qualities play one that suits the size of a window: less to decode and to load. */
    private fun fitQuality() {
        val n = players.size
        val (w, h) = when { n <= 1 -> Int.MAX_VALUE to Int.MAX_VALUE; n <= 4 -> 1280 to 720; else -> 854 to 480 }
        players.values.forEach { p -> p.trackSelectionParameters = p.trackSelectionParameters.buildUpon().setMaxVideoSize(w, h).build() }
    }

    private fun change(id: Int, edit: (MultiSlot) -> MultiSlot) = _state.update { s -> s.copy(slots = s.slots.map { if (it.id == id) edit(it) else it }) }

    private fun Channel.isSame(other: Channel) = playlistId == other.playlistId && id == other.id

    private inner class SlotListener(private val id: Int) : Player.Listener {
        private var retries = 0

        override fun onPlaybackStateChanged(playbackState: Int) {
            if (playbackState == Player.STATE_READY) {
                retries = 0
                change(id) { it.copy(loading = false, error = null) }
            }
        }

        override fun onPlayerError(error: PlaybackException) {
            if (StreamsPlayers.rejoinLive(players[id], error)) return
            // Providers often refuse a connection for a moment when several are opened at once.
            if (StreamsPlayers.isRetryable(error) && retries < 2) {
                retries++
                loadJobs[id] = viewModelScope.launch {
                    kotlinx.coroutines.delay(1_500L * retries)
                    players[id]?.let { it.prepare(); it.play() }
                }
                return
            }
            // An address that does not say what it is: look at it once, then play it as what it is (DASH, HLS...).
            val item = items[id]
            if (error.errorCode == PlaybackException.ERROR_CODE_PARSING_CONTAINER_UNSUPPORTED && item != null) {
                viewModelScope.launch { if (graph.playback.learnType(item)) retry(id) else change(id) { it.copy(loading = false, error = StreamsPlayers.describe(error)) } }
                return
            }
            val tooMany = error.errorCode == PlaybackException.ERROR_CODE_DECODER_INIT_FAILED || error.errorCode == PlaybackException.ERROR_CODE_DECODER_QUERY_FAILED
            val message = if (tooMany && _state.value.slots.size > 1) "This device can't play more pictures at the same time." else StreamsPlayers.describe(error)
            change(id) { it.copy(loading = false, error = message) }
        }
    }
    // ---- Channel picker ----

    val includeLocked: StateFlow<Boolean> = graph.parental.includeLocked.stateIn(viewModelScope, SharingStarted.Eagerly, false)

    private val lockedLive = playlistId.flatMapLatest { pid ->
        if (pid == null) flowOf(emptySet()) else graph.parental.lockedKeys(pid)
    }.map { keys -> keys.filter { it.startsWith("LIVE:") }.map { it.substringAfter(':') }.toSet() }

    /** All, Favourites, then live categories; locked categories are left out until the PIN is entered. */
    val pickerCategories: StateFlow<List<CategoryItem>> = combine(
        playlistId.flatMapLatest { pid -> if (pid == null) flowOf(emptyList()) else graph.catalog.categories(pid, ContentKind.LIVE) },
        lockedLive,
        includeLocked,
    ) { list, locked, include ->
        listOf(CategoryItem(CategoryIds.ALL, "All"), CategoryItem(CategoryIds.FAVORITES, "Favourites")) +
            list.filter { include || it.id !in locked }.map { CategoryItem(it.id, it.name) }
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())

    private val pickerCategory = MutableStateFlow(CategoryIds.ALL)
    val selectedPickerCategory: StateFlow<String> = pickerCategory.asStateFlow()
    private val pickerQuery = MutableStateFlow("")
    val query: StateFlow<String> = pickerQuery.asStateFlow()

    /** The playlists in use (a found channel's playlist is named when there are several). */
    val playlists: StateFlow<List<solapuri.streams.core.model.Playlist>> = combine(graph.playlists.playlists, graph.options.options) { all, o -> all.filter { o.playlistEnabled(it.id) } }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())

    val pickerChannels: StateFlow<List<Channel>> = combine(
        playlistId,
        pickerCategory,
        pickerQuery.debounce(250),
        includeLocked,
        playlists,
    ) { pid, cat, q, include, all -> PickerParams(pid, cat, q.trim(), include, all.map { it.id }) }
        .transformLatest { p ->
            when {
                p.pid == null -> emit(emptyList())
                p.query.length >= 2 -> {
                    // Every playlist, the one in use first; shown as they are found.
                    var found = emptyList<Channel>()
                    (listOf(p.pid) + (p.playlists - p.pid)).forEach { id ->
                        val more = graph.catalog.searchChannels(id, p.query, p.include, limit = 100)
                        found = found + more
                        if (more.isNotEmpty()) emit(found)
                    }
                    if (found.isEmpty()) emit(found)
                }
                else -> emit(graph.catalog.guideChannels(p.pid, p.category, p.include, limit = 500))
            }
        }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())

    fun selectPickerCategory(id: String) {
        pickerCategory.value = id
    }

    fun setQuery(text: String) {
        pickerQuery.value = text
    }

    private data class PickerParams(val pid: Long?, val category: String, val query: String, val include: Boolean, val playlists: List<Long>)

    override fun onCleared() {
        players.values.forEach { it.release() }
        players.clear()
        super.onCleared()
    }

    companion object {
        const val MAX_SLOTS = 9
    }
}
