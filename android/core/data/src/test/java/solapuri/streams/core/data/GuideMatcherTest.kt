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
    fun normalisesNames() {
        assertEquals("canalplus", GuideMatcher.normalizeName("Canal+ HD"))
        assertEquals("tf1", GuideMatcher.normalizeName("TF1 (4K)"))
        assertEquals("cafe", GuideMatcher.normalizeName("Café"))
    }
}
