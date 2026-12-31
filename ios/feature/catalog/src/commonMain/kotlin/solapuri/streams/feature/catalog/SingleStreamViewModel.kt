package solapuri.streams.feature.catalog

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import solapuri.streams.core.data.StreamsGraph
import solapuri.streams.core.data.Opt
import solapuri.streams.core.model.ContentKind
import solapuri.streams.core.model.PlaybackRequest
import solapuri.streams.core.model.StreamLink
import solapuri.streams.core.player.PlayerHooks

/** Order of the single stream history. */
enum class HistorySort(val label: String) { NEWEST("Newest first"), OLDEST("Oldest first"), NAME("By name") }

/** Plays one stream by its address, with the headers and licence its server wants; no playlist needed. */
class SingleStreamViewModel(private val graph: StreamsGraph) : ViewModel() {
    private val _form = MutableStateFlow(StreamLink())
    val form: StateFlow<StreamLink> = _form.asStateFlow()

    /** Why it was not played, shown until something is changed. */
    private val _error = MutableStateFlow<String?>(null)
    val error: StateFlow<String?> = _error.asStateFlow()

    private val _sort = MutableStateFlow(HistorySort.NEWEST)
    val sort: StateFlow<HistorySort> = _sort.asStateFlow()

    val history: StateFlow<List<StreamLink>> = combine(graph.streamHistory.items, _sort) { list, sort ->
        when (sort) {
            HistorySort.NEWEST -> list.sortedByDescending { it.playedAt }
            HistorySort.OLDEST -> list.sortedBy { it.playedAt }
            HistorySort.NAME -> list.sortedBy { it.name.lowercase() }
        }
    }.stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())

    /** Settings › Other › Single stream › Save history. */
    val savesHistory: StateFlow<Boolean> = graph.options.options.map { it.bool(Opt.STREAM_HISTORY) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), true)

    fun edit(change: (StreamLink) -> StreamLink) {
        _error.value = null
        _form.update(change)
    }

    fun setSort(sort: HistorySort) { _sort.value = sort }
    fun remove(link: StreamLink) = graph.streamHistory.remove(link)
    fun clearHistory() = graph.streamHistory.clear()

    /** What to play for [link] (it goes to the top of the history), or null: [error] says what is missing. */
    fun request(link: StreamLink = _form.value): PlaybackRequest? {
        _error.value = link.problem
        if (link.problem != null) return null
        graph.streamHistory.add(link)
        return PlaybackRequest(PlayerHooks.NO_PLAYLIST, ContentKind.STREAM, link.address, titleHint = link.name)
    }
}
