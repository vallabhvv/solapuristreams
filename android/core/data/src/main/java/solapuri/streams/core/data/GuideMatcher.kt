package solapuri.streams.core.data

import java.text.Normalizer

/**
 * Maps XMLTV channel ids to the playlist's guide keys (`epgChannelId`).
 * 1. Direct match on normalised id (case/space/punctuation-insensitive).
 * 2. For playlist channels without a guide id, match the XMLTV display names against channel names
 *    (quality tags like HD/FHD/4K and punctuation ignored). Such matches are reported in [assignedByName]
 *    so the caller can store the XMLTV id on the channel.
 * 3. Playlist channels whose guide id is not in the guide (many playlists number their channels their own way) are
 *    matched by name too: [linkByName] for every channel, once the guide's channels are known.
 * Channels are [add]ed one by one and little is kept of each: huge playlists filled the memory of small TVs here.
 */
class GuideMatcher(channels: List<Row> = emptyList()) {
    data class Row(val channelId: String, val name: String, val epgChannelId: String?)

    private val keyByNormId = HashMap<String, String>()
    private val otherSpellings = HashMap<String, MutableSet<String>>() // normalised id -> its further keys (rare)
    private val unmatched = NameIndex()
    private val resolved = HashMap<String, Set<String>>() // normalised xmltv id -> playlist keys

    // Of the guide being read: its channel ids, its channels by the hash of their names, and the keys matched by name.
    private val guideIds = HashSet<String>()
    private val guideNames = HashMap<Long, String>()
    private val linked = HashMap<String, MutableSet<String>>()

    /** Playlist keys that got programmes from a guide read before: [linkByName] leaves them alone. */
    val served = HashSet<String>()

    /** channelId -> xmltv id assigned by display-name matching. */
    val assignedByName = LinkedHashMap<String, String>()

    init {
        channels.forEach(::add)
    }

    /** Every playlist channel, before the first [onChannel]. */
    fun add(row: Row) {
        val key = row.epgChannelId?.trim()?.ifEmpty { null }
        if (key != null) {
            val norm = normalizeId(key)
            val first = keyByNormId.putIfAbsent(norm, key)
            if (first != null && first != key) otherSpellings.getOrPut(norm) { LinkedHashSet() } += key
        } else {
            normalizeName(row.name).takeIf { it.isNotEmpty() }?.let { unmatched.add(it, row.channelId) }
        }
    }

    val hasAnyKeys: Boolean get() = keyByNormId.isNotEmpty() || unmatched.size > 0

    /** Another guide is read now. */
    fun startGuide() {
        guideIds.clear()
        guideNames.clear()
        linked.clear()
        resolved.clear()
    }

    /** Called for each `<channel>`: links unmatched playlist channels by display name. */
    fun onChannel(xmltvId: String, displayNames: List<String>) {
        val norm = normalizeId(xmltvId)
        guideIds += norm
        val names = displayNames.map(::normalizeName).filter { it.isNotEmpty() }
        names.forEach { guideNames.putIfAbsent(hash(it), norm) }
        if (keyByNormId.containsKey(norm)) return
        for (name in names) {
            val ids = unmatched.take(name).ifEmpty { null } ?: continue
            ids.forEach { assignedByName[it] = xmltvId }
            keyByNormId[norm] = xmltvId
            resolved.remove(norm)
            return
        }
    }

    /** A playlist channel, after the guide's channels: when the guide does not know its id, it gets the guide of its name. */
    fun linkByName(row: Row) {
        val key = row.epgChannelId?.trim()?.ifEmpty { null } ?: return
        if (key in served || normalizeId(key) in guideIds) return
        val name = normalizeName(row.name).ifEmpty { return }
        guideNames[hash(name)]?.let { linked.getOrPut(it) { LinkedHashSet() } += key }
    }

    /** Playlist guide keys that should receive programmes of this XMLTV channel (empty if none). */
    fun keysFor(xmltvChannelId: String): Set<String> {
        val norm = normalizeId(xmltvChannelId)
        return resolved.getOrPut(norm) { setOfNotNull(keyByNormId[norm]) + otherSpellings[norm].orEmpty() + linked[norm].orEmpty() }
    }

    /** Channel ids by name, with a 64-bit hash kept in place of each name. */
    private class NameIndex {
        private var hashes = LongArray(1_024)
        private var ids = arrayOfNulls<String>(1_024)
        private var order: List<Int>? = null
        var size = 0
            private set

        fun add(name: String, id: String) {
            if (size == ids.size) {
                hashes = hashes.copyOf(size * 2)
                ids = ids.copyOf(size * 2)
            }
            hashes[size] = hash(name)
            ids[size++] = id
        }

        /** The channels with this name; each is given out once. */
        fun take(name: String): List<String> {
            val sorted = order ?: (0 until size).sortedBy { hashes[it] }.also { order = it }
            val wanted = hash(name)
            var i = sorted.binarySearchBy(wanted) { hashes[it] }
            if (i < 0) return emptyList()
            while (i > 0 && hashes[sorted[i - 1]] == wanted) i--
            return buildList {
                while (i < sorted.size && hashes[sorted[i]] == wanted) {
                    val at = sorted[i++]
                    ids[at]?.let { add(it) }
                    ids[at] = null
                }
            }
        }
    }

    companion object {
        /** FNV-1a. */
        private fun hash(s: String): Long = s.fold(-3750763034362895579L) { h, c -> (h xor c.code.toLong()) * 1099511628211L }

        fun normalizeId(id: String): String = id.trim().lowercase()

        private val qualityTags = Regex("""\b(hd|fhd|uhd|sd|4k|hevc|h265|1080p|720p)\b""")
        private val nonAlnum = Regex("""[^a-z0-9]""")
        private val diacritics = Regex("""\p{Mn}+""")

        fun normalizeName(name: String): String {
            val ascii = diacritics.replace(Normalizer.normalize(name.lowercase(), Normalizer.Form.NFD), "")
                .replace("+", "plus") // "Canal+" must not collide with "Canal"
                .replace("&", "and")
            return nonAlnum.replace(qualityTags.replace(ascii, " "), "")
        }
    }
}
