package solapuri.streams.core.model

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class StreamLinkTest {
    @Test
    fun everyFieldReachesThePlayer() {
        val link = StreamLink("https://cdn.example/a.mpd", "a=1; b=2", "https://site.example/", "https://site.example", "https://lic.example/wv?x=1&y=2", StreamDrm.WIDEVINE, "iPhone")
        val parsed = StreamAddress.decode(link.address)
        assertEquals("https://cdn.example/a.mpd", parsed.url)
        assertEquals("a=1; b=2", parsed.headers["Cookie"])
        assertEquals("https://site.example/", parsed.headers["Referer"])
        assertEquals("https://site.example", parsed.headers["Origin"])
        assertEquals(StreamLink.AGENTS["iPhone"], parsed.headers["User-Agent"])
        assertEquals("https://lic.example/wv?x=1&y=2", parsed.drm?.licenseUrl)
    }

    @Test
    fun emptyFieldsAddNothingAndTypedOnesWinOverTheAddress() {
        assertEquals("http://a.example/1.ts", StreamLink(" http://a.example/1.ts ").address)
        val both = StreamLink("http://a.example/1.ts|User-Agent=Box&Referer=http://old.example/", referer = "http://new.example/")
        assertEquals(mapOf("Referer" to "http://new.example/", "User-Agent" to "Box"), StreamAddress.decode(both.address).headers)
    }

    @Test
    fun problemsAreSaidBeforePlaying() {
        assertNotNull(StreamLink("").problem)
        assertNotNull(StreamLink("example.com/a.mpd").problem)
        assertNotNull(StreamLink("http://a.example/1", agent = StreamLink.CUSTOM).problem)
        assertNotNull(StreamLink("http://a.example/1", license = "nonsense", drmScheme = StreamDrm.CLEARKEY).problem)
        assertNull(StreamLink("rtmp://a.example/live/1").problem)
        assertNull(StreamLink("http://a.example/1", license = "00112233445566778899aabbccddeeff:ffeeddccbbaa99887766554433221100", drmScheme = StreamDrm.CLEARKEY).problem)
    }

    @Test
    fun namesAreReadable() {
        assertEquals("index.mpd · cdn.example", StreamLink("https://cdn.example/x/index.mpd?token=1").name)
        assertEquals("cdn.example:8080", StreamLink("http://cdn.example:8080/").name)
    }

    @Test
    fun historySurvivesStoring() {
        val list = listOf(StreamLink("http://a.example/1", cookie = "k=v", playedAt = 5), StreamLink("http://b.example/2|Referer=x", agent = StreamLink.CUSTOM, customAgent = "Me/1"))
        assertEquals(list, StreamLink.read(StreamLink.write(list)))
        assertEquals(emptyList<StreamLink>(), StreamLink.read(""))
    }
}
