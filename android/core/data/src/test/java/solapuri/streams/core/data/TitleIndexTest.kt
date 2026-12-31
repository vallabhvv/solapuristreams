package solapuri.streams.core.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Search's title list in memory. */
class TitleIndexTest {
    private val titles = listOf(
        "Avengers: Endgame (2019)", "The Avengers", "Spider-Man: No Way Home", "Baahubali 2: The Conclusion", "K.G.F: Chapter 2",
        "Pathaan", "IN: SONY SAB (4K).", "Mr. Bean", "Personal Shopper", "रामायण", "Mirzapur", "Amélie", "",
    )
    private val index = TitleIndex.Builder(2).apply { titles.forEachIndexed { i, t -> add(100L + i, t.toCharArray(), t.length) } }.build()

    private fun List<Long>.names() = map { titles[(it - 100).toInt()] }

    @Test
    fun findsWordsWhateverIsBetweenThem() {
        assertEquals(titles.size, index.size)
        assertEquals(listOf("Avengers: Endgame (2019)"), index.containing("avengers endgame", 40).names())
        assertEquals(listOf("Spider-Man: No Way Home"), index.containing("Spider Man", 40).names())
        assertEquals(listOf("K.G.F: Chapter 2"), index.containing("kgf", 40).names())
        assertEquals(listOf("K.G.F: Chapter 2"), index.containing("K.G.F", 40).names())
        assertEquals(listOf("Mr. Bean"), index.containing("mr bean", 40).names())
        assertEquals(listOf("IN: SONY SAB (4K)."), index.containing("sony", 40).names())
    }

    @Test
    fun otherAlphabets() {
        assertEquals(listOf("रामायण"), index.containing("रामा", 40).names())
        assertEquals(listOf("Amélie"), index.containing("AMÉL", 40).names())
    }

    @Test
    fun beginningsOfWordsComeFirst() {
        // "son" starts a word in SONY, and is inside "Personal".
        assertEquals(listOf("IN: SONY SAB (4K).", "Personal Shopper"), index.containing("son", 40).names())
        assertEquals(1, index.containing("a", 1).size)
        assertTrue(index.containing("  ", 40).isEmpty())
    }

    @Test
    fun misspeltTitles() {
        assertEquals("Avengers: Endgame (2019)", index.close("avngers endgam", 40).names().first())
        assertEquals("Baahubali 2: The Conclusion", index.close("bahubli", 40).names().first())
        assertEquals("Mirzapur", index.close("mirzpur", 40).names().first())
        assertEquals("Spider-Man: No Way Home", index.close("spiderman", 40).names().first())
        assertTrue(index.close("xqzwv", 40).isEmpty())
    }

    @Test
    fun aRareMatchIsNotLostAmongThousandsOfWeakOnes() {
        // Thousands of titles share a third of the letter groups; the right one shares more.
        val many = TitleIndex.Builder(10).apply {
            repeat(5_000) { i -> "Passengers of the endless game $i".let { add(i.toLong(), it.toCharArray(), it.length) } }
            "Avengers Endgame".let { add(9_999L, it.toCharArray(), it.length) }
        }.build()
        assertEquals(9_999L, many.close("avngers endgam", 40).first())
    }
}
