package solapuri.streams.core.data

/**
 * Finds titles although the words are misspelt, joined, split or in another order ("avngers endgam", "spiderman",
 * "bahubli"). Two steps, so it stays fast with 100,000 titles on a slow TV: [TitleIndex.close] picks the titles that share
 * most letter groups with the query ([groups]), then those few hundred are compared word by word ([rank]).
 */
internal object FuzzySearch {
    /** How alike a title must be, 0..1. */
    private const val CLOSE_ENOUGH = 0.74f
    private const val MAX_GROUPS = 24

    fun words(text: String): List<String> = text.lowercase().split(NOT_WORD).filter { it.isNotEmpty() }

    /** The query's letter groups: three letters, or two for short words. */
    fun groups(text: String): List<String> = words(text).flatMap { w ->
        val n = if (w.length <= 4) 2 else 3
        if (w.length <= n) listOf(w) else (0..w.length - n).map { w.substring(it, it + n) }
    }.filter { it.length >= 2 }.distinct().take(MAX_GROUPS)

    fun <T> rank(text: String, rows: List<T>, limit: Int, name: (T) -> String): List<T> {
        val wanted = words(text)
        return rows.map { it to likeness(wanted, words(name(it))) }
            .filter { it.second >= CLOSE_ENOUGH }
            .sortedWith(compareByDescending<Pair<T, Float>> { it.second }.thenBy { name(it.first).length })
            .take(limit).map { it.first }
    }

    /** How well the title has every word of the query, longer words counting more. */
    fun likeness(wanted: List<String>, title: List<String>): Float {
        if (wanted.isEmpty() || title.isEmpty()) return 0f
        // "spiderman" also finds "Spider-Man", and "spider man" finds "Spiderman".
        val names = title + title.zipWithNext { a, b -> a + b }
        val byWord = wanted.sumOf { w -> names.maxOf { alike(w, it) }.toDouble() * w.length } / wanted.sumOf { it.length }
        val joined = if (wanted.size > 1) names.maxOf { alike(wanted.joinToString(""), it) } else 0f
        return maxOf(byWord.toFloat(), joined)
    }

    /** 1 = the same; the beginning of a longer word counts almost as much (still typing). */
    private fun alike(a: String, b: String): Float {
        if (a == b) return 1f
        val whole = 1f - distance(a, b).toFloat() / maxOf(a.length, b.length)
        if (b.length <= a.length || a.length < 3) return whole
        val start = 1f - distance(a, b.substring(0, a.length)).toFloat() / a.length - 0.05f
        return maxOf(whole, start)
    }

    /** Letters to change, add, remove or swap with their neighbour to get from [a] to [b]. */
    fun distance(a: String, b: String): Int {
        var before = IntArray(b.length + 1)
        var last = IntArray(b.length + 1) { it }
        for (i in 1..a.length) {
            val row = IntArray(b.length + 1)
            row[0] = i
            for (j in 1..b.length) {
                val same = a[i - 1] == b[j - 1]
                row[j] = minOf(last[j] + 1, row[j - 1] + 1, last[j - 1] + if (same) 0 else 1)
                if (i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1]) row[j] = minOf(row[j], before[j - 2] + 1)
            }
            before = last
            last = row
        }
        return last[b.length]
    }

    private val NOT_WORD = Regex("[^\\p{L}\\p{N}]+")
}
