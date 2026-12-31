package solapuri.streams.core.player

import androidx.media3.common.Format
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** A quality switch must get a fresh decoder: a reused one painted green stripes over the picture. */
class NewDecoderTest {
    private fun format(width: Int, height: Int, sps: Int = 1, pps: Int = 1) = Format.Builder()
        .setSampleMimeType("video/avc").setWidth(width).setHeight(height)
        .setInitializationData(listOf(byteArrayOf(sps.toByte()), byteArrayOf(pps.toByte()))).build()

    private fun new(a: Format, b: Format) = DamageHidingVideoRenderer.needsNewDecoder(a, b)

    @Test
    fun newDecoderOnlyWhenTheVideoSetupChanges() {
        assertTrue(new(format(512, 288), format(1280, 720)))
        assertTrue(new(format(1280, 720), format(1280, 720, sps = 2)))
        assertFalse(new(format(1280, 720), format(1280, 720)))
        assertFalse(new(format(1280, 720), format(1280, 720, pps = 2)))
        assertFalse(new(Format.Builder().build(), Format.Builder().build()))
    }
}