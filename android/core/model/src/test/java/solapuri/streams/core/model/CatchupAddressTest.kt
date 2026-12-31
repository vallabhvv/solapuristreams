package solapuri.streams.core.model

import org.junit.Assert.assertEquals
import org.junit.Test
import java.util.TimeZone

class CatchupAddressTest {
    private val start = 1_767_106_800_000L // 2025-12-30 15:00:00 UTC, 20:30 in India
    private val end = start + 90 * 60_000L
    private val now = start + 10 * 3_600_000L

    private fun archive(url: String, mode: String = "", source: String = "", correction: String = "", extra: Map<String, String> = emptyMap()) = CatchupAddress.of(
        StreamAddress.encode(url, extra + mapOf(CatchupAddress.MODE to mode, CatchupAddress.SOURCE to source, CatchupAddress.CORRECTION to correction)),
        start, end, now, TimeZone.getTimeZone("Asia/Kolkata"),
    )?.let(StreamAddress::decode)

    @Test
    fun `append keeps the channel's headers and licence`() {
        val a = archive(
            "https://cdn.example/x/index.mpd?a=1|User-Agent=Box/1", "append", "?begin={utc:YmdTHMS}&end={utcend:YmdTHMS}",
            extra = mapOf(StreamAddress.LICENSE_TYPE to "clearkey", StreamAddress.LICENSE_KEY to "00112233445566778899aabbccddeeff:ffeeddccbbaa99887766554433221100"),
        )!!
        assertEquals("https://cdn.example/x/index.mpd?a=1&begin=20251230T150000&end=20251230T163000", a.url)
        assertEquals("Box/1", a.headers["User-Agent"])
        assertEquals(StreamDrm.CLEARKEY, a.drm?.scheme)
        assertEquals(StreamAddress.DASH_MIME, a.mimeType)
    }

    @Test
    fun `default replaces the address`() {
        assertEquals("http://h/a/1767106800/5400.m3u8", archive("http://h/live", "default", "http://h/a/\${start}/{duration}.m3u8")?.url)
        assertEquals("http://h/a?s=2025-12-30:20-30&n=600", archive("http://h/live", source = "http://h/a?s={Y}-{m}-{d}:{H}-{M}&n={offset:60}")?.url)
    }

    @Test
    fun `shift and correction`() {
        assertEquals("http://h/1.m3u8?t=5&utc=1767106800&lutc=1767142800", archive("http://h/1.m3u8?t=5", "shift")?.url)
        assertEquals("http://h/1.m3u8?utc=1767110400&lutc=1767142800", archive("http://h/1.m3u8", "shift", correction = "-1")?.url)
    }

    @Test
    fun `the server's own archive address`() {
        assertEquals("http://h:8080/timeshift/u/p/90/2025-12-30:20-30/7.ts", archive("http://h:8080/live/u/p/7.ts", "xc")?.url)
        assertEquals("http://h/ch/index-1767106800-5400.m3u8?token=t", archive("http://h/ch/index.m3u8?token=t", "flussonic")?.url)
        assertEquals("http://h/ch/timeshift_abs-1767106800.ts?token=t", archive("http://h/ch/mpegts?token=t", "fs")?.url)
        assertEquals("http://h/timeshift/u/p/90/2025-12-30:20-30/7.ts", archive("http://h/u/p/7")?.url) // only "catchup-days"
    }
}