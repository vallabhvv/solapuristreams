package solapuri.streams.core.data

import solapuri.streams.core.data.media.HlsPieces
import solapuri.streams.core.data.media.hlsVariant
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull

class HlsPiecesTest {
    @Test
    fun piecesKeepTheirNumbers() {
        val live = HlsPieces.of("#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXT-X-MEDIA-SEQUENCE:17\n#EXTINF:4,\na.ts\n\n#EXTINF:4,\nb.ts?t=1\r\n")
        assertEquals(listOf(17L to "a.ts", 18L to "b.ts?t=1"), live.pieces)
        assertEquals(4L, live.targetSecs)
        assertEquals(false, live.ended)
        assertEquals(true, HlsPieces.of("#EXTM3U\n#EXTINF:4,\na.ts\n#EXT-X-ENDLIST").ended)
    }

    @Test
    fun lockedOrOtherFormatsAreRefused() {
        assertFailsWith<UserFacingException> { HlsPieces.of("#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI=\"k\"\na.ts") }
        assertFailsWith<UserFacingException> { HlsPieces.of("#EXTM3U\n#EXT-X-MAP:URI=\"init.mp4\"\na.m4s") }
        assertEquals(1, HlsPieces.of("#EXTM3U\n#EXT-X-KEY:METHOD=NONE\na.ts").pieces.size)
    }

    @Test
    fun theBestVariantIsTaken() {
        val master = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360\nlow.m3u8\n#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=9,BANDWIDTH=5000000\n\nhigh/index.m3u8\n"
        assertEquals("high/index.m3u8", hlsVariant(master))
        assertNull(hlsVariant("#EXTM3U\n#EXTINF:4,\na.ts"))
    }
}
