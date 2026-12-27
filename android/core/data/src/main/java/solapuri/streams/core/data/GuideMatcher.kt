package solapuri.streams.core.data

import java.text.Normalizer

/**
 * Maps XMLTV channel ids to the playlist's guide keys (`epgChannelId`).
 * 1. Direct match on normalised id (case/space/punctuation-insensitive).
 * 2. For playlist channels without a guide id, match the XMLTV display names against channel names
 *    (quality tags like HD/FHD/4K and punctuation ignored). Such matches are reported in [assignedByName]
 *    so the caller can store the XMLTV id on the channel.
 * Channels are [add]ed one by one and little is kept of each: huge playlists filled the memory of small TVs here.
 */
class GuideMatcher(channels: List<Row> = emptyList()) {
    data class Row(val channelId: String, val name: String, val epgChannelId: String?)

    private val keyByNormId = HashMap<String, String>()
    private val otherSpellings = HashMap<String, MutableSet<String>>() // normalised id -> its further keys (rare)
    private val unmatched = NameIndex()
    private val resolved = HashMap<String, Set<String>>() // normalised xmltv id -> playlist keys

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

    /** Called for each `<channel>`: links unmatched playlist channels by display name. */
    fun onChannel(xmltvId: String, displayNames: List<String>) {
        val norm = normalizeId(xmltvId)
        if (keyByNormId.containsKey(norm)) return
        for (name in displayNames) {
            val ids = unmatched.take(normalizeName(name)).ifEmpty { null } ?: continue
            ids.forEach { assignedByName[it] = xmltvId }
            keyByNormId[norm] = xmltvId
            resolved.remove(norm)
            return
        }
    }

    /** Playlist guide keys that should receive programmes of this XMLTV channel (empty if none). */
    fun keysFor(xmltvChannelId: String): Set<String> {
        val norm = normalizeId(xmltvChannelId)
        return resolved.getOrPut(norm) { keyByNormId[norm]?.let { setOf(it) + otherSpellings[norm].orEmpty() } ?: emptySet() }
    }

    val matchedKeyCount: Int get() = keyByNormId.size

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

        /** FNV-1a. */
        private fun hash(s: String): Long = s.fold(-3750763034362895579L) { h, c -> (h xor c.code.toLong()) * 1099511628211L }
    }

    companion object {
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
