package solapuri.streams.core.model

import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlin.test.Test

class StreamAddressTest {

    private fun props(vararg lines: Pair<String, String>): Map<String, String> =
        lines.fold(LinkedHashMap()) { acc, (kind, text) -> acc.apply { putAll(StreamAddress.propsFromLine(kind, text)) } }

    @Test
    fun onlyStreamsInOnePieceCanBeSaved() {
        fun saveable(url: String) = StreamAddress.decode(url).let { StreamAddress.saveable(it.drm, it.mimeType) }
        assertEquals(
            listOf(true, true, false, false),
            listOf("https://a.example/x/index.m3u8", "https://a.example/timeshift/1.ts", "https://a.example/x/index.mpd?t=1", "https://a.example/x.m3u8|drmScheme=widevine&drmLicense=https://lic.example/wv").map(::saveable),
        )
    }

    @Test
    fun plainAddressIsUnchanged() {
        val url = "http://tv.example:8080/live/u/p/101.ts"
        assertEquals(url, StreamAddress.encode(url, emptyMap()))
        val parsed = StreamAddress.decode(url)
        assertEquals(url, parsed.url)
        assertTrue(parsed.headers.isEmpty())
        assertNull(parsed.drm)
        assertNull(parsed.mimeType)
    }

    @Test
    fun clearKeyPairsBecomeEmeLicence() {
        val stored = StreamAddress.encode(
            "https://cdn.example/live/manifest.mpd",
            props(
                "kodi" to "inputstream.adaptive.license_type=clearkey",
                "kodi" to "inputstream.adaptive.license_key=00112233445566778899aabbccddeeff:ffeeddccbbaa99887766554433221100",
            ),
        )
        val parsed = StreamAddress.decode(stored)
        assertEquals("https://cdn.example/live/manifest.mpd", parsed.url)
        assertEquals(StreamAddress.DASH_MIME, parsed.mimeType)
        val drm = parsed.drm!!
        assertEquals(StreamDrm.CLEARKEY, drm.scheme)
        assertNull(drm.licenseUrl)
        assertEquals(
            """{"keys":[{"kty":"oct","kid":"ABEiM0RVZneImaq7zN3u_w","k":"_-7dzLuqmYh3ZlVEMyIRAA"}],"type":"temporary"}""",
            drm.clearKeyResponse,
        )
    }

    @Test
    fun widevineLicenceServerWithHeaders() {
        val stored = StreamAddress.encode(
            "https://cdn.example/a/index.mpd?token=1",
            props(
                "kodi" to "inputstream.adaptive.manifest_type=mpd",
                "kodi" to "inputstream.adaptive.license_type=com.widevine.alpha",
                "kodi" to "inputstream.adaptive.license_key=https://lic.example/wv|Referer=https%3A%2F%2Fsite.example%2F&X-Token=abc|R{SSM}|",
            ),
        )
        val drm = StreamAddress.decode(stored).drm!!
        assertEquals(StreamDrm.WIDEVINE, drm.scheme)
        assertEquals("https://lic.example/wv", drm.licenseUrl)
        assertEquals(mapOf("Referer" to "https://site.example/", "X-Token" to "abc"), drm.licenseHeaders)
    }

    @Test
    fun headersFromVlcHttpAndPipe() {
        val stored = StreamAddress.encode(
            "https://cdn.example/live.m3u8|Referer=https://site.example/&User-Agent=Pipe",
            props("vlc" to "http-user-agent=Vlc/1", "http" to """{"cookie":"a=b","origin":"https://o.example"}"""),
        )
        val parsed = StreamAddress.decode(stored)
        assertEquals("https://cdn.example/live.m3u8", parsed.url)
        assertEquals(StreamAddress.HLS_MIME, parsed.mimeType)
        // Property lines win over the address's own "|" part.
        assertEquals("Vlc/1", parsed.headers["User-Agent"])
        assertEquals("https://site.example/", parsed.headers["Referer"])
        assertEquals("a=b", parsed.headers["Cookie"])
        assertEquals("https://o.example", parsed.headers["Origin"])
    }

    @Test
    fun hexJsonClearKeysAndUnknownTypes() {
        val json = StreamAddress.drmOf("org.w3.clearkey", """{"00112233445566778899aabbccddeeff":"ffeeddccbbaa99887766554433221100"}""")
        assertEquals(StreamDrm.CLEARKEY, json?.scheme)
        assertTrue(json?.clearKeyResponse!!.contains("\"kid\":\"ABEiM0RVZneImaq7zN3u_w\""))
        assertNull(StreamAddress.drmOf("com.example.unknown", "x"))
        assertNull(StreamAddress.drmOf(null, null))
    }

    @Test
    fun keysWrittenAfterThePipeAreALicenceNotHeaders() {
        val parsed = StreamAddress.decode("https://cdn.example/a/index.mpd?|drmScheme=clearkey&drmLicense=00112233445566778899aabbccddeeff:ffeeddccbbaa99887766554433221100&User-Agent=Box/1")
        assertEquals("https://cdn.example/a/index.mpd?", parsed.url)
        assertEquals(StreamAddress.DASH_MIME, parsed.mimeType)
        assertEquals(mapOf("User-Agent" to "Box/1"), parsed.headers)
        assertEquals(StreamDrm.CLEARKEY, parsed.drm?.scheme)
        assertTrue(parsed.drm?.clearKeyResponse!!.contains("ABEiM0RVZneImaq7zN3u_w"))
    }

    @Test
    fun licenceServerAfterThePipeKeepsItsOwnParameters() {
        val parsed = StreamAddress.decode("https://cdn.example/a.mpd|drmScheme=widevine&drmLicense=https://lic.example/wv?id=7&provider=x&Referer=https://site.example/")
        assertEquals("https://lic.example/wv?id=7&provider=x", parsed.drm?.licenseUrl)
        assertEquals(mapOf("Referer" to "https://site.example/"), parsed.headers)
    }

    @Test
    fun newestKodiDrmProperty() {
        val keys = props("kodi" to """inputstream.adaptive.drm={"org.w3.clearkey":{"license":{"keyids":{"00112233445566778899aabbccddeeff":"ffeeddccbbaa99887766554433221100"}}}}""")
        assertEquals(StreamDrm.CLEARKEY, StreamAddress.decode(StreamAddress.encode("https://a.example/x.mpd", keys)).drm?.scheme)
        val server = props("kodi" to """inputstream.adaptive.drm={"com.widevine.alpha":{"license":{"server_url":"https:\/\/lic.example\/wv"}}}""")
        assertEquals("https://lic.example/wv", StreamAddress.decode(StreamAddress.encode("https://a.example/x.mpd", server)).drm?.licenseUrl)
    }

    @Test
    fun singleStreamLinksAndManifestDetection() {
        listOf("https://a.example/x/index.mpd?t=1", "rtsp://cam.example/1", "rtmp://a.example/live/1", "http://a.example/f/Manifest.ism/manifest", "http://a.example/m.ts").forEach { assertTrue(StreamAddress.isSingleStream(it), it) }
        listOf("http://a.example/list.m3u", "http://a.example/list.m3u8", "http://a.example/get.php?type=m3u_plus&output=ts").forEach { assertEquals(false, StreamAddress.isSingleStream(it), it) }
        assertEquals(StreamAddress.DASH_MIME, StreamAddress.manifestType("<?xml version=\"1.0\"?>\n<MPD xmlns=\"urn:mpeg:dash:schema:mpd:2011\">"))
        assertEquals(StreamAddress.HLS_MIME, StreamAddress.manifestType("#EXTM3U\n#EXT-X-VERSION:3\n"))
        assertNull(StreamAddress.manifestType("#EXTM3U\n#EXTINF:-1 tvg-id=\"a\",A channel\nhttp://a.example/1\n"))
    }

    @Test
    fun base64UrlWithoutPadding() {
        assertEquals("", StreamAddress.base64Url(ByteArray(0)))
        assertEquals("Zg", StreamAddress.base64Url("f".encodeToByteArray()))
        assertEquals("Zm8", StreamAddress.base64Url("fo".encodeToByteArray()))
        assertEquals("Zm9v", StreamAddress.base64Url("foo".encodeToByteArray()))
        assertEquals("-_8", StreamAddress.base64Url(byteArrayOf(0xFB.toByte(), 0xFF.toByte())))
    }
}
