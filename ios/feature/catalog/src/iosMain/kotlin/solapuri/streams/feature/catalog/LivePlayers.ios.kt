package solapuri.streams.feature.catalog

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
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
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import solapuri.streams.core.player.unplayable
import solapuri.streams.core.player.open
import solapuri.streams.core.player.PlayerHooks
import solapuri.streams.core.player.EngineHandoff
import solapuri.streams.core.model.Playlist
import solapuri.streams.core.model.PlayableItem
import solapuri.streams.core.data.noInternet
import solapuri.streams.core.data.IosNetwork
import platform.Foundation.NSProcessInfo
import kotlinx.coroutines.flow.transformLatest
import kotlinx.coroutines.flow.drop
import solapuri.streams.core.data.StreamsGraph
import solapuri.streams.core.data.nowMs
import solapuri.streams.core.data.userMessage
import solapuri.streams.core.model.CategoryIds
import solapuri.streams.core.model.Channel
import solapuri.streams.core.model.ContentKind
import solapuri.streams.core.model.PlaybackRequest
import solapuri.streams.core.model.Programme
import solapuri.streams.core.player.VideoEngine
import solapuri.streams.core.player.VideoEngineListener
import solapuri.streams.core.player.VideoEngines

private const val NO_PICTURE = "The stream could not be played."

/**
 * iOS Live TV: the preview plays in a VLC engine. Same rules as Android's: one provider connection at a time, two
 * quick retries (providers refuse a new connection while the old one closes), "no signal" after 15 s without picture,
 * the running stream goes to the full-screen player and comes back from it ([EngineHandoff]).
 */
@OptIn(ExperimentalCoroutinesApi::class)
actual class LiveViewModel actual constructor(graph: StreamsGraph) : BrowseViewModel<Channel>(graph, ContentKind.LIVE) {

    actual override fun page(playlistId: Long, categoryId: String, includeLocked: Boolean) =
        graph.catalog.channels(playlistId, categoryId, includeLocked)

    actual val nowPlaying: StateFlow<Map<String, Programme>> = playlistId.flatMapLatest { pid ->
        if (pid == null) flowOf(emptyMap()) else graph.epg.nowPlaying(pid)
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyMap())

    actual fun showChannels(channels: List<Channel>) {
        channels.groupBy { it.playlistId }.forEach { (pid, list) -> graph.epg.requestChannels(pid, list.mapNotNull { it.epgChannelId }) }
    }

    actual fun playRequest(channel: Channel): PlaybackRequest =
        PlaybackRequest(channel.playlistId, ContentKind.LIVE, channel.id, contextId = selectedCategory.value)

    private val _preview = MutableStateFlow(LivePreviewState())
    actual val preview: StateFlow<LivePreviewState> = _preview.asStateFlow()

    private val _engine = MutableStateFlow<VideoEngine?>(null)

    /** The preview's engine (its view is shown by the screen); null until a channel was previewed. */
    val engine: StateFlow<VideoEngine?> = _engine.asStateFlow()

    private var previewJob: Job? = null
    private var noSignalJob: Job? = null
    private var attempt = 0
    private var stopped = false
    private var item: PlayableItem? = null

    private val listener = object : VideoEngineListener {
        override fun onOpening() = Unit
        override fun onBuffering(buffering: Boolean) = Unit
        override fun onPlaying(playing: Boolean) {
            if (playing) shown()
        }
        override fun onFirstFrame() = shown()
        override fun onTracks() = Unit
        override fun onEnded() = failed() // live streams have no end: the connection broke
        override fun onError(message: String) = failed()
    }

    private fun shown() {
        noSignalJob?.cancel()
        _preview.update { it.copy(loading = false, error = null) }
    }

    private fun failed() {
        val current = _preview.value.channel ?: return
        if (attempt < PREVIEW_RETRIES) {
            val next = attempt + 1
            previewJob = viewModelScope.launch {
                delay(1_200L * next)
                if (_preview.value.channel?.id == current.id) preview(current, next)
            }
            return
        }
        _preview.update { it.copy(loading = false, error = noInternet() ?: NO_PICTURE) }
    }

    init {
        // The internet is back: the preview goes on by itself.
        viewModelScope.launch {
            IosNetwork.online.drop(1).collect { online -> if (online && !stopped && _preview.value.error != null) _preview.value.channel?.let(::preview) }
        }
    }

    actual fun preview(channel: Channel) = preview(channel, 0)

    actual fun previewById(playlistId: Long, channelId: String) {
        if (_preview.value.channel?.id == channelId) return
        viewModelScope.launch {
            val channel = runCatching { graph.catalog.channel(playlistId, channelId) }.getOrNull() ?: return@launch
            if (_preview.value.channel?.id != channelId) preview(channel)
        }
    }

    private fun preview(channel: Channel, attempt: Int) {
        previewJob?.cancel()
        this.attempt = attempt
        _preview.value = LivePreviewState(channel = channel, loading = true, programmes = if (attempt > 0) _preview.value.programmes else emptyList())
        loadProgrammes(channel)
        previewJob = viewModelScope.launch {
            try {
                val item = graph.playback.resolve(playRequest(channel))
                unplayable(item)?.let { reason ->
                    _engine.value?.stop()
                    _preview.update { it.copy(loading = false, error = reason) }
                    return@launch
                }
                this@LiveViewModel.item = item
                kotlinx.coroutines.delay(if (attempt == 0) 250 else 0) // quick presses open only the last channel
                val engine = _engine.value ?: VideoEngines.create().also {
                    it.setListener(listener)
                    _engine.value = it
                }
                engine.setMuted(false)
                engine.setAspect("normal")
                engine.open(item, graph.options.options.value)
                runCatching { graph.playback.saveProgress(item, 0, 0) } // "Recently watched"
                armNoSignal(channel)
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                _preview.update { it.copy(loading = false, error = e.userMessage()) }
            }
        }
    }

    private fun armNoSignal(channel: Channel) {
        noSignalJob?.cancel()
        noSignalJob = viewModelScope.launch {
            delay(15_000)
            val s = _preview.value
            if (s.loading && s.channel?.id == channel.id) {
                _preview.update { it.copy(loading = false, error = noInternet() ?: "No signal: this channel isn't sending a picture right now.") }
            }
        }
    }

    actual fun previewNeighbour(order: List<Channel>, step: Int) {
        val current = _preview.value.channel
        if (current == null) {
            order.firstOrNull()?.let(::preview)
            return
        }
        val index = order.indexOfFirst { it.id == current.id }
        if (index < 0 || order.isEmpty()) return
        preview(order[(index + step).mod(order.size)])
    }

    private fun loadProgrammes(channel: Channel) {
        viewModelScope.launch {
            val key = channel.epgChannelId ?: return@launch
            runCatching { graph.epg.ensureChannels(channel.playlistId, listOf(key)) }
            val now = nowMs()
            val list = runCatching { graph.epg.schedule(channel.playlistId, key, now - 12 * 3_600_000L, now + 12 * 3_600_000L) }
                .getOrDefault(emptyList())
                .sortedBy { it.startMs }
            _preview.update { if (it.channel?.id == channel.id) it.copy(programmes = list) else it }
        }
    }

    actual fun handOffPreview(): Boolean {
        val s = _preview.value
        val engine = _engine.value ?: return false
        val playing = item?.takeIf { it.request.itemId == s.channel?.id && !s.loading && s.error == null } ?: return false
        previewJob?.cancel()
        noSignalJob?.cancel()
        _engine.value = null
        EngineHandoff.park(EngineHandoff.Parked(engine, playing, s.channel))
        return true
    }

    actual fun suspendPreview() {
        stopped = true
        previewJob?.cancel()
        noSignalJob?.cancel()
        _engine.value?.stop()
    }

    actual fun resumePreview() {
        // The player gives its running channel back: the preview goes on with it.
        EngineHandoff.takeLive()?.let { back ->
            stopped = false
            previewJob?.cancel()
            _engine.value?.takeIf { it !== back.engine }?.stop()
            back.engine.setListener(listener)
            item = back.item
            attempt = 0
            _engine.value = back.engine
            _preview.value = LivePreviewState(channel = back.channel)
            back.channel?.let(::loadProgrammes)
            return
        }
        val channel = _preview.value.channel ?: return
        if (stopped) {
            stopped = false
            preview(channel)
        }
    }

    override fun onCleared() {
        _engine.value?.let {
            it.setListener(null)
            it.stop()
        }
        _engine.value = null
        super.onCleared()
    }

    private companion object {
        const val PREVIEW_RETRIES = 2
    }
}

/**
 * As many pictures as this device decodes smoothly: iPhones and iPads with little memory (iPhone 8 to XR, SE) four,
 * up to iPhone 13 six, newer ones nine.
 */
actual val MULTI_MAX_SLOTS: Int = (NSProcessInfo.processInfo.physicalMemory / 1_000_000_000uL).toInt().let { gb -> if (gb < 3) 4 else if (gb < 5) 6 else 9 }

/** iOS Multiview: one VLC engine per window; the window with the sound is the only one not muted. */
@OptIn(ExperimentalCoroutinesApi::class, FlowPreview::class)
actual class MultiScreenViewModel actual constructor(private val graph: StreamsGraph) : ViewModel() {

    private val engines = HashMap<Int, VideoEngine>()
    private val items = HashMap<Int, PlayableItem>()
    private val loadJobs = HashMap<Int, Job>()
    private var nextId = 1
    private val _state = MutableStateFlow(MultiScreenState())
    actual val state: StateFlow<MultiScreenState> = _state.asStateFlow()

    private val playlistId = graph.playlists.activePlaylist.map { it?.id }.distinctUntilChanged()

    init {
        viewModelScope.launch {
            graph.playlists.playlists.collect { all -> _state.update { s -> s.copy(limits = all.mapNotNull { p -> p.maxConnections?.let { p.id to it } }.toMap()) } }
        }
        viewModelScope.launch {
            IosNetwork.online.drop(1).collect { online -> if (online && !paused) _state.value.slots.filter { it.error != null }.forEach { retry(it.id) } }
        }
    }

    /** The engine of window [id] (its picture), or null. */
    fun engine(id: Int): VideoEngine? = engines[id]

    actual fun takeFromPlayer() {
        val (channel, running) = EngineHandoff.takeForMultiview() ?: return
        _state.value.slots.firstOrNull { it.channel.isSame(channel) }?.let { remove(it.id) }
        if (_state.value.full) remove(_state.value.slots.last().id)
        open(channel, at = 0, running = running)
    }

    actual fun add(channel: Channel, replace: Int?) {
        val at = _state.value.slots.indexOfFirst { it.id == replace }
        if (at >= 0) remove(replace!!)
        if (!_state.value.full) open(channel, if (at >= 0) at else _state.value.slots.size)
    }

    private fun open(channel: Channel, at: Int, running: EngineHandoff.Parked? = null) {
        val id = nextId++
        connect(id, running)
        _state.update { s -> s.copy(slots = s.slots.toMutableList().apply { add(at.coerceAtMost(size), MultiSlot(id, channel, loading = running == null)) }) }
        // The first window has the sound, and so does the one that was full screen; more windows come in silently.
        if (_state.value.slots.size == 1 || running != null) selectAudio(id) else applyAudio()
        if (running == null) load(id, channel)
    }

    private fun connect(id: Int, running: EngineHandoff.Parked?) {
        val engine = running?.engine ?: VideoEngines.create()
        engine.setListener(SlotListener(id))
        engines[id] = engine
        running?.let { items[id] = it.item }
    }

    private fun load(id: Int, channel: Channel) {
        loadJobs.remove(id)?.cancel()
        loadJobs[id] = viewModelScope.launch {
            try {
                val item = graph.playback.resolve(PlayerHooks.requestOf(channel))
                unplayable(item)?.let { reason ->
                    change(id) { it.copy(loading = false, error = reason) }
                    return@launch
                }
                items[id] = item
                play(id)
                runCatching { graph.playback.saveProgress(item, 0, 0) } // "Recently watched"
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                change(id) { it.copy(loading = false, error = e.userMessage()) }
            }
        }
    }

    private fun play(id: Int) {
        val engine = engines[id] ?: return
        engine.open(items[id] ?: return, graph.options.options.value, small = engines.size > 1)
        applyAudio()
    }

    actual fun retry(id: Int) {
        val slot = _state.value.slots.firstOrNull { it.id == id } ?: return
        change(id) { it.copy(loading = true, error = null) }
        load(id, slot.channel)
    }

    actual fun remove(id: Int) {
        loadJobs.remove(id)?.cancel()
        _state.update { s -> s.copy(slots = s.slots.filterNot { it.id == id }) }
        engines.remove(id)?.let {
            it.setListener(null)
            it.stop()
        }
        items.remove(id)
        if (_state.value.audioId == id) _state.value.slots.firstOrNull()?.let { selectAudio(it.id) }
    }

    actual fun toFullScreen(id: Int): PlaybackRequest? {
        val slot = _state.value.slots.firstOrNull { it.id == id } ?: return null
        selectAudio(id)
        val item = items[id]
        if (slot.error == null && !slot.loading && item != null) engines.remove(id)?.let { engine ->
            EngineHandoff.park(EngineHandoff.Parked(engine, item, slot.channel.takeIf { it.playlistId != PlayerHooks.NO_PLAYLIST }))
            change(id) { it.copy(away = true) }
        }
        return PlayerHooks.requestOf(slot.channel)
    }

    actual fun selectAudio(id: Int) {
        _state.update { it.copy(audioId = id) }
        applyAudio()
    }

    private var paused = false

    actual fun pauseAll() {
        paused = true
        loadJobs.values.forEach { it.cancel() }
        engines.values.forEach { it.stop() }
    }

    actual fun resumeAll() {
        // Back from full screen: that window gets its stream again, unless another channel was chosen there.
        _state.value.slots.filter { it.id !in engines }.forEach { slot ->
            val back = EngineHandoff.take(PlayerHooks.requestOf(slot.channel))
            connect(slot.id, back)
            change(slot.id) { it.copy(loading = back == null, error = null, away = false) }
            if (back == null && !paused) load(slot.id, slot.channel)
        }
        if (paused) {
            paused = false
            val back = _state.value.slots.filter { !it.loading && it.error == null && engines[it.id]?.isPlaying() == true }.map { it.id }
            _state.value.slots.filter { it.id !in back }.forEach { retry(it.id) }
        }
        applyAudio()
    }

    private fun applyAudio() {
        val audio = _state.value.audioId
        engines.forEach { (id, e) -> e.setMuted(id != audio) }
    }

    private fun change(id: Int, edit: (MultiSlot) -> MultiSlot) = _state.update { s -> s.copy(slots = s.slots.map { if (it.id == id) edit(it) else it }) }

    private fun Channel.isSame(other: Channel) = playlistId == other.playlistId && id == other.id

    private inner class SlotListener(private val id: Int) : VideoEngineListener {
        private var retries = 0

        override fun onOpening() = Unit
        override fun onBuffering(buffering: Boolean) = Unit
        override fun onPlaying(playing: Boolean) = Unit
        override fun onTracks() = Unit
        override fun onFirstFrame() {
            retries = 0
            change(id) { it.copy(loading = false, error = null) }
        }
        override fun onEnded() = broken()
        override fun onError(message: String) = broken()

        /** Providers often refuse a connection for a moment when several are opened at once. */
        private fun broken() {
            if (retries < 2) {
                retries++
                change(id) { it.copy(loading = true) }
                loadJobs[id] = viewModelScope.launch {
                    delay(1_500L * retries)
                    play(id)
                }
                return
            }
            change(id) { it.copy(loading = false, error = noInternet() ?: NO_PICTURE) }
        }
    }

    // ---- Channel picker (as on Android) ----

    actual val includeLocked: StateFlow<Boolean> = graph.parental.includeLocked.stateIn(viewModelScope, SharingStarted.Eagerly, false)

    private val lockedLive = playlistId.flatMapLatest { pid ->
        if (pid == null) flowOf(emptySet()) else graph.parental.lockedKeys(pid)
    }.map { keys -> keys.filter { it.startsWith("LIVE:") }.map { it.substringAfter(':') }.toSet() }

    actual val pickerCategories: StateFlow<List<CategoryItem>> = combine(
        playlistId.flatMapLatest { pid -> if (pid == null) flowOf(emptyList()) else graph.catalog.categories(pid, ContentKind.LIVE) },
        lockedLive,
        includeLocked,
    ) { list, locked, include ->
        listOf(CategoryItem(CategoryIds.ALL, "All"), CategoryItem(CategoryIds.FAVORITES, "Favourites")) +
            list.filter { include || it.id !in locked }.map { CategoryItem(it.id, it.name) }
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())

    private val pickerCategory = MutableStateFlow(CategoryIds.ALL)
    actual val selectedPickerCategory: StateFlow<String> = pickerCategory.asStateFlow()
    private val pickerQuery = MutableStateFlow("")
    actual val query: StateFlow<String> = pickerQuery.asStateFlow()

    actual val playlists: StateFlow<List<Playlist>> = combine(graph.playlists.playlists, graph.options.options) { all, o -> all.filter { o.playlistEnabled(it.id) } }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())

    actual val pickerChannels: StateFlow<List<Channel>> = combine(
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

    actual fun selectPickerCategory(id: String) {
        pickerCategory.value = id
    }

    actual fun setQuery(text: String) {
        pickerQuery.value = text
    }

    private data class PickerParams(val pid: Long?, val category: String, val query: String, val include: Boolean, val playlists: List<Long>)

    override fun onCleared() {
        engines.values.forEach {
            it.setListener(null)
            it.stop()
        }
        engines.clear()
        super.onCleared()
    }
}
