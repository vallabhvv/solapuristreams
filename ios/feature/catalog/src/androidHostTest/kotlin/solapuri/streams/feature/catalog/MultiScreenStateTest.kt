package solapuri.streams.feature.catalog

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import solapuri.streams.core.model.Channel

class MultiScreenStateTest {
    private fun slots(vararg playlists: Long) = playlists.mapIndexed { i, p ->
        MultiSlot(i, Channel(playlistId = p, id = "$i", name = "C$i", logo = null, categoryId = null, number = null, epgChannelId = null, catchupDays = 0))
    }

    @Test
    fun theConnectionLimitIsCountedPerPlaylist() {
        val limits = mapOf(1L to 2, 2L to 1)
        assertNull(MultiScreenState(slots(1, 1, 2), limits = limits).exceededLimit)
        assertEquals(2, MultiScreenState(slots(1, 1, 1), limits = limits).exceededLimit)
        assertEquals(1, MultiScreenState(slots(2, 2), limits = limits).exceededLimit)
    }

    @Test
    fun unknownOrZeroLimitNeverWarns() {
        assertNull(MultiScreenState(slots(1, 1, 1, 1)).exceededLimit)
        assertNull(MultiScreenState(slots(1, 1, 1, 1), limits = mapOf(1L to 0)).exceededLimit)
    }

    @Test
    fun nineWindowsFitTheScreen() {
        assertFalse(MultiScreenState(slots(1, 1, 1, 1, 1, 1, 1, 1)).full)
        assertTrue(MultiScreenState(slots(1, 1, 1, 1, 1, 1, 1, 1, 1)).full)
        assertEquals(listOf(1, 2, 2, 2, 3, 3, 3, 3, 3), (1..9).map { MultiScreenState.columns(it, wide = true) })
        assertEquals(listOf(1, 1, 1, 2, 2, 2, 2, 2, 2), (1..9).map { MultiScreenState.columns(it, wide = false) })
    }
}