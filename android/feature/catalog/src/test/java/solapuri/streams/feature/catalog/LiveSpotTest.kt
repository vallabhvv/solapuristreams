package solapuri.streams.feature.catalog

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LiveSpotTest {

    @Test
    fun spotLeftByTurningThePhoneIsTakenOnce() {
        LiveSpot.leave(LiveSpot.Spot(playlistId = 3, groupId = "news", channelId = "c42", playing = true))
        val spot = LiveSpot.take()
        assertEquals(3L, spot?.playlistId)
        assertEquals("news", spot?.groupId)
        assertEquals("c42", spot?.channelId)
        assertTrue(spot!!.playing)
        assertNull(LiveSpot.take())
    }

    @Test
    fun nothingToTakeWithoutATurn() {
        LiveSpot.take()
        assertNull(LiveSpot.take())
    }
}
