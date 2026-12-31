package solapuri.streams.core.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Search that forgives spelling mistakes. */
class FuzzySearchTest {
    private val titles = listOf(
        "Avengers: Endgame (2019)", "The Avengers", "Spider-Man: No Way Home", "Baahubali 2: The Conclusion", "Pathaan",
        "Sholay", "Mirzapur", "Game of Thrones", "Money Heist", "Stranger Things", "Dangal", "KGF Chapter 2", "3 Idiots",
        "Indian Singer Sonu Nigam 4K", "The Kapil Sharma Show", "Taarak Mehta Ka Ooltah Chashmah", "Breaking Bad", "The Batman", "Manjummel Boys",
    )

    /** As the app does it: rows sharing a third of the letter groups, then ranked. */
    private fun find(text: String): List<String> {
        val groups = FuzzySearch.groups(text)
        val rows = titles.filter { t -> groups.count { t.lowercase().contains(it) } >= ((groups.size + 2) / 3).coerceAtLeast(1) }
        return FuzzySearch.rank(text, rows, 40) { it }
    }

    @Test
    fun misspeltTitlesAreFoundFirst() {
        val typed = mapOf(
            "avngers endgam" to "Avengers: Endgame (2019)", "avangers" to "The Avengers", "bahubli" to "Baahubali 2: The Conclusion",
            "pathan" to "Pathaan", "sholey" to "Sholay", "mirzpur" to "Mirzapur", "gaem of throns" to "Game of Thrones",
            "mony hiest" to "Money Heist", "stanger thigns" to "Stranger Things", "dangl" to "Dangal", "braking bad" to "Breaking Bad",
            "tarak mehta" to "Taarak Mehta Ka Ooltah Chashmah", "kapil shrma" to "The Kapil Sharma Show",
        )
        typed.forEach { (text, title) -> assertEquals(text, title, find(text).firstOrNull()) }
    }

    @Test
    fun joinedSplitAndSwappedWords() {
        assertEquals("Spider-Man: No Way Home", find("spiderman").first())
        assertEquals("The Batman", find("bat man").first())
        assertEquals("Avengers: Endgame (2019)", find("endgame avengers").first())
    }

    @Test
    fun unrelatedTextFindsNothing() {
        assertTrue("Indian Singer Sonu Nigam 4K" !in find("avngers endgam")) // seen on a real playlist
        assertTrue(find("xqzwv").isEmpty())
        assertTrue(find("football").isEmpty())
    }

    @Test
    fun distanceCountsASwapAsOneMistake() {
        assertEquals(1, FuzzySearch.distance("heist", "hiest"))
        assertEquals(1, FuzzySearch.distance("dangl", "dangal"))
        assertEquals(0, FuzzySearch.distance("", ""))
    }
}
