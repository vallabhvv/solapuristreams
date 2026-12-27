package solapuri.streams.feature.catalog

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import solapuri.streams.core.data.GuideOrder
import solapuri.streams.core.model.Channel

class GuideRowsTest {
    private fun channel(id: String, playlist: Long = 1) = Channel(playlist, id, "Channel $id", null, null, null, null, 0)
    private fun rows(count: Int) = GuideRows(GuideOrder(1, List(count) { "c$it" }), mixed = false, windowStart = 0, windowEnd = 1)
    private fun GuideRows.read(first: Int, last: Int, ahead: Int): Int {
        val missing = missing(first, last, ahead)
        put(missing.map { GuideRow(channel(it.key), emptyList(), it.key) }, first, last)
        return missing.size
    }

    @Test
    fun `rows load near the screen, ahead of it, and only once`() {
        val rows = rows(100_000)
        assertFalse(rows[0].loaded)
        assertEquals(90, rows.read(0, 9, ahead = 80))
        assertEquals("Channel c89", rows[89].channel.name)
        assertEquals(0, rows.read(5, 14, ahead = 80)) // the next 40 are still there
        assertTrue(rows.read(45, 54, ahead = 80) > 0)
        assertTrue(rows[134].loaded)
    }

    @Test
    fun `rows far from the screen are dropped and read again`() {
        val rows = rows(100_000)
        for (first in 0..5_000 step 40) rows.read(first, first + 9, ahead = 80)
        assertTrue(rows[5_000].loaded)
        assertFalse(rows[0].loaded)
        assertTrue(rows.read(0, 9, ahead = 80) > 0)
        assertTrue(rows[0].loaded)
    }

    @Test
    fun `finding and moving rows`() {
        val rows = rows(1_000)
        assertEquals(700, rows.indexOfKey("c700"))
        assertEquals(701, rows.indexOfKey("c701"))
        assertEquals(0, rows.indexOfKey("c0"))
        assertEquals(-1, rows.indexOfKey("other"))
        rows.read(0, 9, ahead = 10)
        val moved = rows.moved(3, 999)
        assertEquals(999, moved.indexOfKey("c3"))
        assertEquals("c4", moved.key(3))
        assertTrue(moved[999].loaded)
        assertFalse(rows.sameOrder(moved))
        assertTrue(rows.sameOrder(moved.moved(999, 3)))
        assertEquals(-1, GuideRows.Empty.indexOfKey("c0"))
    }

    @Test
    fun `all favourites keeps the same channel id of two playlists apart`() {
        val channels = listOf(channel("5", playlist = 1), channel("5", playlist = 2))
        val rows = GuideRows(GuideOrder(1, channels.map { it.id }, channels), mixed = true, windowStart = 0, windowEnd = 1)
        assertEquals(2, rows.map { it.key }.toSet().size)
        assertEquals(1, rows.indexOfKey(rows.keyOf(2, "5")))
        assertEquals(2L, rows[1].channel.playlistId)
        assertEquals(listOf("5", "5"), rows.ids)
    }
}
