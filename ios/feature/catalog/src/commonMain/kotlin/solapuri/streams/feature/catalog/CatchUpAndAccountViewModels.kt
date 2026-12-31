package solapuri.streams.feature.catalog

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import solapuri.streams.core.data.AccountInfo
import solapuri.streams.core.data.StreamsGraph
import solapuri.streams.core.data.userMessage
import solapuri.streams.core.model.Channel
import solapuri.streams.core.model.ContentKind
import solapuri.streams.core.model.PlaybackRequest
import solapuri.streams.core.model.Programme

data class CatchUpState(
    val loadingChannels: Boolean = true,
    /** Only channels whose provider keeps an archive. */
    val channels: List<Channel> = emptyList(),
    val selected: Channel? = null,
    val loadingProgrammes: Boolean = false,
    /** Playable past programmes of [selected], newest first. */
    val programmes: List<Programme> = emptyList(),
    val error: String? = null,
    /** Whether programmes of [selected] can be downloaded (not when its stream comes in separate or locked pieces). */
    val canSave: Boolean = true,
)

/** Catch-up screen: channels with an archive, then the programmes of the chosen channel over its whole archive. */
class CatchUpViewModel(private val graph: StreamsGraph) : ViewModel() {
    private val _state = MutableStateFlow(CatchUpState())
    val state: StateFlow<CatchUpState> = _state.asStateFlow()
    private var programmesJob: Job? = null

    init {
        viewModelScope.launch {
            graph.playlists.activePlaylist.map { it?.id }.distinctUntilChanged().collect { pid ->
                _state.value = CatchUpState(loadingChannels = true)
                if (pid == null) {
                    _state.value = CatchUpState(loadingChannels = false)
                    return@collect
                }
                val channels = runCatching { graph.catchUp.channels(pid) }.getOrDefault(emptyList())
                _state.value = CatchUpState(loadingChannels = false, channels = channels)
            }
        }
    }

    fun select(channel: Channel) {
        programmesJob?.cancel()
        _state.update { it.copy(selected = channel, loadingProgrammes = true, programmes = emptyList(), error = null) }
        programmesJob = viewModelScope.launch {
            try {
                val canSave = graph.playback.canSave(channel.playlistId, channel.id, ContentKind.CATCHUP)
                _state.update { if (it.selected?.id == channel.id) it.copy(canSave = canSave) else it }
                val list = graph.catchUp.programmes(channel) { recent ->
                    // The latest days first, while the older ones load.
                    _state.update { if (it.selected?.id == channel.id) it.copy(programmes = recent) else it }
                }
                _state.update { if (it.selected?.id == channel.id) it.copy(loadingProgrammes = false, programmes = list) else it }
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                _state.update { it.copy(loadingProgrammes = false, error = e.userMessage()) }
            }
        }
    }

    fun back() {
        programmesJob?.cancel()
        _state.update { it.copy(selected = null, programmes = emptyList(), loadingProgrammes = false, error = null) }
    }

    fun playRequest(channel: Channel, p: Programme) =
        PlaybackRequest(channel.playlistId, ContentKind.CATCHUP, channel.id, contextId = channel.categoryId, startMs = p.startMs, endMs = p.stopMs, titleHint = p.title)
}

data class AccountState(val loading: Boolean = true, val info: AccountInfo? = null, val error: String? = null)

/** Account information of one playlist (asks the server for the current connections and status). */
class AccountViewModel(private val graph: StreamsGraph) : ViewModel() {
    private val _state = MutableStateFlow(AccountState(loading = false))
    val state: StateFlow<AccountState> = _state.asStateFlow()

    fun load(playlistId: Long) {
        _state.update { it.copy(loading = true, error = null) }
        viewModelScope.launch {
            try {
                _state.value = AccountState(loading = false, info = graph.playlists.accountInfo(playlistId))
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                _state.value = AccountState(loading = false, error = e.userMessage())
            }
        }
    }
}
