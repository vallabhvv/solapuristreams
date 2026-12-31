package solapuri.streams.core.player

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DamageHiderTest {
    private val breaks = java.util.concurrent.ConcurrentLinkedQueue<Long>()
    private val hider = DamageHider(breaks)

    private fun input(t: Long, key: Boolean = false, idr: Boolean = key, intra: Boolean = false) =
        hider.onInput(t, key, idr) { intra }

    @Test
    fun framesAfterABreakAreHiddenUntilAnIdr() {
        input(0, key = true)
        input(40_000)
        breaks.add(120_000) // frame at 80 ms was lost
        input(120_000)
        input(160_000)
        input(200_000, key = true)
        input(240_000)
        assertFalse(hider.shouldHide(40_000))
        assertTrue(hider.shouldHide(120_000))
        assertTrue(hider.shouldHide(160_000))
        assertFalse(hider.shouldHide(200_000))
        assertFalse(hider.shouldHide(240_000))
        assertEquals(1, hider.episodes)
    }

    @Test
    fun resumesAtAnIFrameAndHidesItsLeadingPictures() {
        breaks.add(400_000)
        input(400_000) // P after the break
        input(520_000, intra = true) // non-IDR I-frame (open GOP)
        input(440_000) // B shown before the I: may refer to the lost picture
        input(480_000)
        input(640_000) // P after the I
        input(560_000) // B between the I and the P
        assertTrue(hider.shouldHide(400_000))
        assertFalse(hider.shouldHide(520_000))
        assertTrue(hider.shouldHide(440_000))
        assertTrue(hider.shouldHide(480_000))
        assertFalse(hider.shouldHide(640_000))
        assertFalse(hider.shouldHide(560_000))
    }

    @Test
    fun aBreakRightBeforeAKeyframeHidesNothing() {
        breaks.add(1_000_000)
        input(1_000_000, key = true)
        input(1_040_000)
        assertFalse(hider.shouldHide(1_000_000))
        assertFalse(hider.shouldHide(1_040_000))
        assertEquals(0, hider.episodes)
    }

    @Test
    fun neverHoldsLongerThanAFewSeconds() {
        breaks.add(0)
        for (t in 0L..4_000_000L step 40_000L) input(t)
        assertTrue(hider.shouldHide(2_000_000))
        assertFalse(hider.shouldHide(3_800_000))
    }

    @Test
    fun staleMarksAreDropped() {
        breaks.add(10_000) // its sample never reached the decoder
        input(5_000_000)
        input(5_040_000)
        assertTrue(breaks.isEmpty())
        assertFalse(hider.shouldHide(5_040_000))
    }
}
