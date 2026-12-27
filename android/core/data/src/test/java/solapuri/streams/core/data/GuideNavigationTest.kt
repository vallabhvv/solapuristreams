package solapuri.streams.core.data

import org.junit.Assert.assertEquals
import org.junit.Test

class GuideNavigationTest {
    @Test
    fun aHeldKeySpeedsUpOnlyInLongLists() {
        assertEquals(1, heldStep(0, 100_000))
        assertEquals(4, heldStep(3_500, 100_000))
        assertEquals(16, heldStep(60_000, 100_000))
        assertEquals(1, heldStep(60_000, 30))
        assertEquals(3, heldStep(60_000, 80))
    }

    @Test
    fun savedPositionsComeFirstAndTheRestKeepTheirOrder() {
        assertEquals(listOf("c", "a", "b", "d"), manualOrder(listOf("a", "b", "c", "d"), mapOf("c" to 0, "a" to 1)) { it })
        assertEquals(listOf("b", "a"), manualOrder(listOf("b", "a"), emptyMap()) { it })
    }
}
