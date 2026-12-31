package solapuri.streams.core.data

import org.junit.Assert.assertEquals
import org.junit.Test

class ListScrollTest {
    // 100 rows of 10, 50 on screen, 20 kept beyond the highlighted row.
    private fun to(row: Int, from: Int) = listScroll(row * 10, row * 10 + 10, from, height = 50, margin = 20, end = 1000)

    @Test
    fun `scrolls only as far as needed`() {
        assertEquals(100, to(row = 12, from = 100)) // in view with room on both sides
        assertEquals(110, to(row = 13, from = 100))
        assertEquals(90, to(row = 11, from = 100))
        assertEquals(480, to(row = 50, from = 0)) // a jump
    }

    @Test
    fun `stays inside the list`() {
        assertEquals(0, to(row = 0, from = 30))
        assertEquals(950, to(row = 99, from = 940))
        assertEquals(0, listScroll(10, 20, 0, height = 50, margin = 20, end = 30)) // shorter than the screen
    }
}