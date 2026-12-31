package solapuri.streams.core.data

import okhttp3.Cookie
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.junit.Assert.assertEquals
import org.junit.Test

class StreamCookiesTest {
    @Test
    fun givenAndKeptCookiesTravelTogether() {
        assertEquals("a=1", StreamCookies.join("a=1", null))
        assertEquals("a=1; b=2; c=3", StreamCookies.join("a=1; b=2", "c=3"))
        // The server renewed "a": the old one is not sent any more.
        assertEquals("b=2; a=9", StreamCookies.join("a=1; b=2;", "a=9"))
    }

    @Test
    fun cookiesGoOnlyToTheirServer() {
        val jar = StreamCookies()
        val url = "https://cdn.example/live/a.mpd".toHttpUrl()
        jar.saveFromResponse(url, listOf(Cookie.parse(url, "token=x; path=/live")!!))
        assertEquals(listOf("token=x"), jar.loadForRequest("https://cdn.example/live/1.m4s".toHttpUrl()).map { "${it.name}=${it.value}" })
        assertEquals(0, jar.loadForRequest("https://other.example/live/1.m4s".toHttpUrl()).size)
        assertEquals(0, jar.loadForRequest("https://cdn.example/vod/1".toHttpUrl()).size)
    }
}