package solapuri.streams.feature.catalog

import androidx.compose.runtime.MutableState
import androidx.compose.runtime.Stable
import androidx.compose.runtime.mutableStateOf
import solapuri.streams.core.data.GuideOrder
import solapuri.streams.core.model.Channel
import solapuri.streams.core.model.Programme

/**
 * One channel of the guide. [key] names the row: the channel's id, with its playlist in "All favourites" (two playlists
 * can use the same id). Until [loaded] only the key is known.
 */
data class GuideRow(val channel: Channel, val programmes: List<Programme>, val key: String = channel.id, val loaded: Boolean = true)

/**
 * The guide's rows for one group and time window. Only the order is held for every channel; names and programmes are
 * read near the screen (see [GuideViewModel.showRows]) and dropped again far from it, so a group of any size opens at
 * once and stays small in memory. A row that arrives redraws only itself. Used on the main thread only.
 *
 * Reading [get] does not load anything, so do not search or map over all rows: use [indexOfKey].
 */
@Stable
class GuideRows private constructor(
    private val keys: List<String>,
    private val cells: HashMap<String, MutableState<GuideRow>>,
    private val known: Map<String, Channel>,
    val playlistId: Long,
    private val mixed: Boolean,
    val windowStart: Long,
    val windowEnd: Long,
) : AbstractList<GuideRow>() {

    override val size: Int get() = keys.size

    override fun get(index: Int): GuideRow = cell(keys[index]).value

    fun key(index: Int): String? = keys.getOrNull(index)

    fun keyOf(channel: Channel): String = keyOf(channel.playlistId, channel.id)

    fun keyOf(playlistId: Long, channelId: String): String = if (mixed) "$playlistId|$channelId" else channelId

    /** The channel ids in this order. */
    val ids: List<String> get() = if (mixed) keys.map { it.substringAfter('|') } else keys

    private var lastFound = 0

    /** Where [key] is, or -1. Looks outwards from the last one found: neighbours are found at once in a huge group. */
    fun indexOfKey(key: String?): Int {
        if (key == null) return -1
        var down = lastFound.coerceAtMost(size - 1)
        var up = down + 1
        while (down >= 0 || up < size) {
            if (down >= 0) { if (keys[down] == key) { lastFound = down; return down }; down-- }
            if (up < size) { if (keys[up] == key) { lastFound = up; return up }; up++ }
        }
        return -1
    }

    /** The same rows with one of them moved (Reorder channels). */
    fun moved(from: Int, to: Int): GuideRows {
        val order = ArrayList(keys)
        order.add(to, order.removeAt(from))
        return GuideRows(order, cells, known, playlistId, mixed, windowStart, windowEnd)
    }

    fun sameOrder(other: GuideRows): Boolean = keys == other.keys

    /** The rows to read for [first]..[last] on screen: none while the next few are there, otherwise up to [ahead] further. */
    internal fun missing(first: Int, last: Int, ahead: Int): List<GuideRow> {
        fun around(extra: Int) = (first - extra).coerceAtLeast(0)..(last + extra).coerceAtMost(size - 1)
        if (around(ahead / 2).all { cells[keys[it]]?.value?.loaded == true }) return emptyList()
        return around(ahead).map { get(it) }.filterNot { it.loaded }
    }

    /** Fills in rows that were read, and forgets those far from [first]..[last]. */
    internal fun put(rows: List<GuideRow>, first: Int, last: Int) {
        if (cells.size + rows.size > MAX_KEPT) {
            val from = (first - MAX_KEPT / 4).coerceIn(0, size)
            cells.keys.retainAll(keys.subList(from, (last + MAX_KEPT / 4).coerceIn(from, size)).toHashSet())
        }
        rows.forEach { cell(it.key).value = it }
    }

    private fun cell(key: String): MutableState<GuideRow> = cells.getOrPut(key) {
        mutableStateOf(GuideRow(known[key] ?: Channel(playlistId, key, "", null, null, null, null, 0), emptyList(), key, loaded = false))
    }

    // Two row lists are the same only when they are one object: comparing them channel by channel would read them all.
    override fun equals(other: Any?): Boolean = this === other
    private val identity = Any().hashCode()
    override fun hashCode(): Int = identity

    companion object {
        private const val MAX_KEPT = 800

        val Empty = GuideRows(emptyList(), HashMap(), emptyMap(), 0, false, 0, 0)

        operator fun invoke(order: GuideOrder, mixed: Boolean, windowStart: Long, windowEnd: Long): GuideRows {
            val keys = if (mixed) order.channels.orEmpty().map { "${it.playlistId}|${it.id}" } else order.ids
            val known = order.channels?.let { keys.zip(it).toMap() }.orEmpty()
            return GuideRows(keys, HashMap(), known, order.playlistId, mixed, windowStart, windowEnd)
        }
    }
}
