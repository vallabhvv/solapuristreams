package solapuri.streams.core.data

/**
 * The titles of one playlist's channels, movies or shows, held in memory while Search is open: about 4 MB for 100,000
 * titles. Reading them from the database for every key press took seconds with several big playlists (Galaxy A30,
 * 7 playlists, 338 MB); going through this takes a few hundredths of a second.
 *
 * Titles are kept in small letters with everything but letters and digits as one space, so "Spider-Man: No Way" is found
 * by "spider man no way", and "K.G.F" by "kgf".
 */
internal class TitleIndex private constructor(private val text: ByteArray, private val starts: IntArray, private val rows: LongArray) {
    val size: Int get() = rows.size

    class Builder(expected: Int) {
        private var text = ByteArray((expected * 32).coerceIn(1_024, 8_000_000))
        private var length = 0
        private var starts = IntArray(expected.coerceAtLeast(16) + 1)
        private var rows = LongArray(expected.coerceAtLeast(16))
        private var count = 0

        /** [chars] 0 until [n]: the title of database row [row]. */
        fun add(row: Long, chars: CharArray, n: Int) {
            if (count == rows.size) {
                rows = rows.copyOf(count * 2)
                starts = starts.copyOf(count * 2 + 1)
            }
            starts[count] = length
            rows[count++] = row
            // At most 3 bytes for a character, the first space and the end mark.
            if (length + n * 3 + 2 > text.size) text = text.copyOf(maxOf(text.size * 2, length + n * 3 + 2))
            length = normalise(chars, n, text, length)
            text[length++] = END
        }

        fun build(): TitleIndex {
            starts[count] = length
            return TitleIndex(text.copyOf(length), starts.copyOf(count + 1), rows.copyOf(count))
        }
    }

    /** Rows with [query] in the title as typed: those where a word starts with it first, then in list order. */
    fun containing(query: String, limit: Int): List<Long> {
        val wanted = normalised(query)
        if (wanted.isEmpty()) return emptyList()
        val first = wanted[0]
        val wordStarts = ArrayList<Long>()
        val inside = ArrayList<Long>()
        var title = 0
        var i = 0
        val last = text.size - wanted.size
        while (i <= last && wordStarts.size < limit) {
            if (text[i] != first || !matches(wanted, i)) {
                i++
                continue
            }
            while (starts[title + 1] <= i) title++
            if (i == starts[title] || text[i - 1] == SPACE) wordStarts += rows[title] else if (inside.size < limit) inside += rows[title]
            i = starts[title + 1] // one hit per title
        }
        return (wordStarts + inside).take(limit)
    }

    private fun matches(wanted: ByteArray, at: Int): Boolean {
        for (k in 1 until wanted.size) if (text[at + k] != wanted[k]) return false
        return true
    }

    /**
     * Rows whose title looks like [query] although it is misspelt, best first. The titles sharing most letter groups
     * with it are compared word by word ([FuzzySearch.likeness]).
     */
    fun close(query: String, limit: Int): List<Long> {
        val wanted = String(normalised(query), Charsets.UTF_8)
        val groups = FuzzySearch.groups(wanted)
        if (groups.isEmpty()) return emptyList()
        // Which groups start with a pair / are a triple of letters, as bits; looked up by a small hash of the letters.
        val pairs = IntArray(1 shl 10)
        val triples = IntArray(1 shl 15)
        groups.forEachIndexed { bit, g ->
            val b = g.toByteArray()
            if (b.size == 2) pairs[key(0, b[0], b[1])] = pairs[key(0, b[0], b[1])] or (1 shl bit) else triples[key(b[0], b[1], b[2])] = triples[key(b[0], b[1], b[2])] or (1 shl bit)
        }
        val hits = ByteArray(size)
        val enough = ((groups.size + 2) / 3).coerceAtLeast(1)
        val howMany = IntArray(groups.size + 1)
        for (title in 0 until size) {
            var found = 0
            var a: Byte = 0
            var b: Byte = 0
            for (i in starts[title] until starts[title + 1]) {
                val c = text[i]
                found = found or pairs[key(0, b, c)] or triples[key(a, b, c)]
                a = b
                b = c
            }
            val n = Integer.bitCount(found)
            hits[title] = n.toByte()
            howMany[n]++
        }
        // The few hundred titles with most groups (the shorter ones first where many have as many).
        var least = groups.size
        var sum = howMany[least]
        while (least > enough && sum < CANDIDATES) sum += howMany[--least]
        val candidates = (0 until size).filter { hits[it] >= least }
            .sortedWith(compareByDescending<Int> { hits[it] }.thenBy { starts[it + 1] - starts[it] }).take(CANDIDATES)
        return FuzzySearch.rank(wanted, candidates, limit) { String(text, starts[it], starts[it + 1] - starts[it] - 1, Charsets.UTF_8) }.map { rows[it] }
    }

    private fun key(a: Byte, b: Byte, c: Byte): Int = (a.toInt() and 31 shl 10) or (b.toInt() and 31 shl 5) or (c.toInt() and 31)

    companion object {
        private const val END: Byte = 10
        private const val SPACE: Byte = 32

        /** Titles compared word by word for one search. */
        private const val CANDIDATES = 400

        fun normalised(text: String): ByteArray {
            val out = ByteArray(text.length * 3 + 1)
            return out.copyOf(normalise(text.toCharArray(), text.length, out, 0))
        }

        /** Writes [chars] in searchable form to [out] from [at]; returns the end. */
        private fun normalise(chars: CharArray, n: Int, out: ByteArray, at: Int): Int {
            var end = at
            var gap = false
            var run = 0 // letters since the last space or dot
            for (i in 0 until n) {
                val c = chars[i]
                if (!c.isLetterOrDigit() && Character.getType(c) != Character.NON_SPACING_MARK.toInt() && Character.getType(c) != Character.COMBINING_SPACING_MARK.toInt()) {
                    // "K.G.F": single letters with dots are one word.
                    if (c == '.' && run == 1) run = 0 else gap = true
                    continue
                }
                if (gap) {
                    if (end > at) out[end++] = SPACE
                    gap = false
                    run = 0
                }
                run++
                val l = if (c in 'A'..'Z') c + 32 else if (c.code < 128) c else c.lowercaseChar()
                val u = l.code
                when {
                    u < 0x80 -> out[end++] = u.toByte()
                    u < 0x800 -> { out[end++] = (0xC0 or (u shr 6)).toByte(); out[end++] = (0x80 or (u and 0x3F)).toByte() }
                    else -> { out[end++] = (0xE0 or (u shr 12)).toByte(); out[end++] = (0x80 or (u shr 6 and 0x3F)).toByte(); out[end++] = (0x80 or (u and 0x3F)).toByte() }
                }
            }
            return end
        }
    }
}
