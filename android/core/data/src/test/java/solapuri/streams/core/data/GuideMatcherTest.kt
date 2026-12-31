package solapuri.streams.core.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class GuideMatcherTest {

    @Test
    fun matchesIdsCaseInsensitivelyAndNamesWhenIdMissing() {
        val matcher = GuideMatcher(
            listOf(
                GuideMatcher.Row("1", "BBC One HD", "BBCOne.uk"),
                GuideMatcher.Row("2", "Sky News FHD", null),
                GuideMatcher.Row("3", "Unknown Channel", null),
                GuideMatcher.Row("4", "BBC One SD", "bbcone.uk"),
            ),
        )
        assertEquals(setOf("BBCOne.uk", "bbcone.uk"), matcher.keysFor("bbcone.UK"))
        assertTrue(matcher.keysFor("skynews.uk").isEmpty())

        matcher.onChannel("skynews.uk", listOf("Sky News"))
        assertEquals(setOf("skynews.uk"), matcher.keysFor("SkyNews.uk"))
        assertEquals(mapOf("2" to "skynews.uk"), matcher.assignedByName)

        // A channel whose id already matches is never re-assigned by name.
        matcher.onChannel("BBCOne.uk", listOf("Unknown Channel"))
        assertEquals(mapOf("2" to "skynews.uk"), matcher.assignedByName)
    }

    @Test
    fun everyChannelOfOneNameIsGivenToTheFirstGuideChannelOnly() {
        val matcher = GuideMatcher()
        repeat(5_000) { matcher.add(GuideMatcher.Row("c$it", "Channel ${it % 2_500}", null)) }
        matcher.onChannel("a", listOf("Nothing like it", "Channel 7 HD"))
        matcher.onChannel("b", listOf("Channel 7"))
        assertEquals(mapOf("c7" to "a", "c2507" to "a"), matcher.assignedByName)
        assertTrue(matcher.keysFor("b").isEmpty())
    }

    @Test
    fun channelsWithIdsTheGuideDoesNotKnowAreMatchedByName() {
        val rows = listOf(GuideMatcher.Row("1", "Aaj Tak", "173"), GuideMatcher.Row("2", "Aaj Tak HD", "x9"), GuideMatcher.Row("3", "News", "news.in"))
        val matcher = GuideMatcher(rows)
        matcher.startGuide()
        matcher.onChannel("jtv173", listOf("Aaj Tak"))
        matcher.onChannel("News.in", listOf("News"))
        matcher.onChannel("other.news", listOf("News"))
        rows.forEach(matcher::linkByName)
        assertEquals(setOf("173", "x9"), matcher.keysFor("jtv173"))
        assertEquals(setOf("news.in"), matcher.keysFor("news.in"))
        assertTrue(matcher.keysFor("other.news").isEmpty())

        // The next guide only adds to channels that have nothing yet.
        matcher.served += "173"
        matcher.startGuide()
        matcher.onChannel("tak", listOf("Aaj Tak"))
        rows.forEach(matcher::linkByName)
        assertEquals(setOf("x9"), matcher.keysFor("tak"))
        assertTrue(matcher.keysFor("jtv173").isEmpty())
    }

    @Test
    fun normalisesNames() {
        assertEquals("canalplus", GuideMatcher.normalizeName("Canal+ HD"))
        assertEquals("tf1", GuideMatcher.normalizeName("TF1 (4K)"))
        assertEquals("cafe", GuideMatcher.normalizeName("Café"))
    }
}
