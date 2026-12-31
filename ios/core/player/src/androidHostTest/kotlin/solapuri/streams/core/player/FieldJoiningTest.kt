package solapuri.streams.core.player

import androidx.media3.common.VideoSize
import org.junit.Assert.assertEquals
import org.junit.Test
import solapuri.streams.core.player.DamageHidingVideoRenderer.Companion.squarePixels

/** Which decoders get both fields of an interlaced frame in one sample (green lines on Samsung when they do). */
class FieldJoiningTest {

    @Test
    fun onlyDecodersKnownToNeedItGetJoinedFields() {
        assertEquals(true, FieldJoining.wantedBy("OMX.qcom.video.decoder.avc"))
        assertEquals(true, FieldJoining.wantedBy("c2.qti.avc.decoder"))
        assertEquals(true, FieldJoining.wantedBy("OMX.MTK.VIDEO.DECODER.AVC"))
        assertEquals(true, FieldJoining.wantedBy("c2.mtk.avc.decoder"))
        // Samsung and Google Tensor, then everyone else: one field per sample, as Android's own player does.
        assertEquals(false, FieldJoining.wantedBy("OMX.Exynos.avc.dec"))
        assertEquals(false, FieldJoining.wantedBy("c2.exynos.h264.decoder"))
        assertEquals(false, FieldJoining.wantedBy("OMX.amlogic.avc.decoder.awesome"))
        assertEquals(false, FieldJoining.wantedBy("c2.android.avc.decoder"))
    }

    @Test
    fun deinterlacedPictureSizeHasSquarePixels() {
        assertEquals(VideoSize(1920, 1080), squarePixels(1920, 1080, 1f))
        assertEquals(VideoSize(1024, 576), squarePixels(720, 576, 64f / 45f))
        assertEquals(VideoSize(720, 540), squarePixels(720, 480, 8f / 9f))
    }
}
