package solapuri.streams.core.player

import android.content.Context
import android.media.MediaFormat
import android.os.Handler
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.VideoSize
import androidx.media3.common.util.UnstableApi
import androidx.media3.container.ParsableNalUnitBitArray
import androidx.media3.decoder.DecoderInputBuffer
import androidx.media3.exoplayer.DecoderReuseEvaluation
import androidx.media3.exoplayer.mediacodec.MediaCodecAdapter
import androidx.media3.exoplayer.mediacodec.MediaCodecInfo
import androidx.media3.exoplayer.video.MediaCodecVideoRenderer

/**
 * The normal video renderer, except that after a break in the stream's data ([BreakMarks]) the last good picture
 * stays on screen until a picture that decodes on its own arrives (a keyframe, or for H.264 any I-frame), like a
 * set-top box. The frames in between are still decoded (the decoder stays in step and playback never waits) but not
 * shown, because they refer to the lost picture and hardware decoders paint them green / grey.
 *
 * [hide] is false for the deinterlacing pipeline, which must receive every decoded frame.
 *
 * Every player also gets a fresh decoder when the picture size or the video setup changes ([needsNewDecoder]).
 */
@OptIn(UnstableApi::class)
internal class DamageHidingVideoRenderer(
    builder: MediaCodecVideoRenderer.Builder,
    private val scan: StreamScan,
    private val hide: Boolean,
    /** The deinterlacing pipeline does not report the picture size (Media3 1.11): told here instead. */
    private val onSize: ((VideoSize) -> Unit)? = null,
) : MediaCodecVideoRenderer(builder) {
    private val hider = DamageHider(scan.breaks)

    override fun onOutputFormatChanged(format: Format, mediaFormat: MediaFormat?) {
        super.onOutputFormatChanged(format, mediaFormat)
        if (onSize != null && format.width > 0 && format.height > 0) onSize.invoke(squarePixels(format.width, format.height, format.pixelWidthHeightRatio))
    }

    override fun canReuseCodec(codecInfo: MediaCodecInfo, oldFormat: Format, newFormat: Format, flag: Boolean): DecoderReuseEvaluation =
        if (needsNewDecoder(oldFormat, newFormat)) {
            DecoderReuseEvaluation(codecInfo.name, oldFormat, newFormat, DecoderReuseEvaluation.REUSE_RESULT_NO, DecoderReuseEvaluation.DISCARD_REASON_APP_OVERRIDE)
        } else {
            super.canReuseCodec(codecInfo, oldFormat, newFormat, flag)
        }

    override fun onQueueInputBuffer(buffer: DecoderInputBuffer) {
        super.onQueueInputBuffer(buffer)
        if (!hide || buffer.isEndOfStream) return
        val h264 = codecInputFormat?.sampleMimeType == MimeTypes.VIDEO_H264
        val key = buffer.isKeyFrame
        val episodes = hider.episodes
        hider.onInput(buffer.timeUs - streamOffsetUs, key, idrKey = key && h264) { h264 && isIntraH264(buffer.data) }
        if (hider.episodes != episodes) {
            scan.heldPictures++
            ScanLog.i("holding the picture over damaged frames from t=${(buffer.timeUs - streamOffsetUs) / 1000}ms")
        }
    }

    override fun renderOutputBufferV21(codec: MediaCodecAdapter, index: Int, presentationTimeUs: Long, releaseTimeNs: Long) {
        if (hider.shouldHide(presentationTimeUs)) skipOutputBuffer(codec, index, presentationTimeUs)
        else super.renderOutputBufferV21(codec, index, presentationTimeUs, releaseTimeNs)
    }

    override fun renderOutputBuffer(codec: MediaCodecAdapter, index: Int, presentationTimeUs: Long) {
        if (hider.shouldHide(presentationTimeUs)) skipOutputBuffer(codec, index, presentationTimeUs)
        else super.renderOutputBuffer(codec, index, presentationTimeUs)
    }

    override fun onPositionReset(positionUs: Long, joining: Boolean, sampleStreamIsResetToKeyFrame: Boolean) {
        super.onPositionReset(positionUs, joining, sampleStreamIsResetToKeyFrame)
        hider.reset()
    }

    override fun onDisabled() {
        hider.reset()
        super.onDisabled()
    }

    companion object {
        /** The renderer with the same settings DefaultRenderersFactory gives its own video renderer. */
        fun create(
            context: Context,
            codecAdapterFactory: MediaCodecAdapter.Factory,
            selector: androidx.media3.exoplayer.mediacodec.MediaCodecSelector,
            enableDecoderFallback: Boolean,
            eventHandler: Handler,
            eventListener: androidx.media3.exoplayer.video.VideoRendererEventListener,
            allowedJoiningTimeMs: Long,
            scan: StreamScan,
            hide: Boolean,
        ) = DamageHidingVideoRenderer(
            MediaCodecVideoRenderer.Builder(context)
                .setCodecAdapterFactory(codecAdapterFactory)
                .setMediaCodecSelector(selector)
                .setAllowedJoiningTimeMs(allowedJoiningTimeMs)
                .setEnableDecoderFallback(enableDecoderFallback)
                .setEventHandler(eventHandler)
                .setEventListener(eventListener)
                .setMaxDroppedFramesToNotify(50),
            scan,
            hide,
            onSize = if (hide) null else { size -> eventHandler.post { eventListener.onVideoSizeChanged(size) } },
        )

        /** The size the effects pipeline gives its pictures: pixels that are not square are widened (or heightened). */
        internal fun squarePixels(width: Int, height: Int, ratio: Float): VideoSize =
            if (ratio > 1f) VideoSize((width * ratio).toInt(), height) else if (ratio > 0f && ratio < 1f) VideoSize(width, (height / ratio).toInt()) else VideoSize(width, height)

        /**
         * Media3 keeps the running decoder when the stream switches quality. Some decoders then paint green / coloured
         * stripes over everything that follows. A new size or SPS starts a fresh one; the last picture stays meanwhile.
         * A changed PPS alone keeps it: some encoders alternate them, and each new decoder costs a moment.
         */
        internal fun needsNewDecoder(old: Format, new: Format): Boolean =
            old.width != new.width || old.height != new.height ||
                !old.initializationData.firstOrNull().contentEquals(new.initializationData.firstOrNull())

        /** True when the first slice of an Annex-B H.264 sample is an I (or SI) slice. */
        private fun isIntraH264(data: java.nio.ByteBuffer?): Boolean {
            data ?: return false
            val end = minOf(data.limit(), data.position() + 64 * 1024)
            var i = data.position()
            while (i + 4 < end) {
                if (data.get(i).toInt() != 0 || data.get(i + 1).toInt() != 0 || data.get(i + 2).toInt() != 1) {
                    i++
                    continue
                }
                val type = data.get(i + 3).toInt() and 0x1F
                if (type == 1 || type == 5) {
                    val n = minOf(16, end - (i + 4))
                    val bytes = ByteArray(n) { data.get(i + 4 + it) }
                    return runCatching {
                        val bits = ParsableNalUnitBitArray(bytes, 0, n)
                        bits.readUnsignedExpGolombCodedInt() // first_mb_in_slice
                        val sliceType = bits.readUnsignedExpGolombCodedInt() % 5
                        sliceType == 2 || sliceType == 4
                    }.getOrDefault(false)
                }
                i += 3
            }
            return false
        }
    }
}

/**
 * Which pictures [DamageHidingVideoRenderer] keeps off the screen. Input samples come in decode order with their
 * times; [breaks] holds the times of the first sample after each break in the data.
 */
internal class DamageHider(private val breaks: java.util.Queue<Long>) {
    private var hiding = false
    private var hideStartUs = 0L
    /** After resuming at a picture that is not an H.264 IDR: pictures decoded after it but shown before it are hidden too. */
    private var resumeUs = C.TIME_UNSET
    private var counted = false
    private val hidden = HashSet<Long>()

    /** Breaks whose picture was hidden. */
    var episodes = 0
        private set

    /** One input sample. [intra]: whether it is an I-frame (asked only while hiding). */
    fun onInput(timeUs: Long, keyframe: Boolean, idrKey: Boolean, intra: () -> Boolean) {
        // Marks for samples that never reached the decoder (left before a keyframe, or before a seek) are dropped.
        while (true) {
            val b = breaks.peek() ?: break
            if (b < timeUs - STALE_US) breaks.poll() else break
        }
        if (breaks.peek() == timeUs) {
            breaks.poll()
            if (!hiding) {
                hiding = true
                hideStartUs = timeUs
                resumeUs = C.TIME_UNSET
                counted = false
            }
        }
        if (hiding) {
            // Never hold longer than a few seconds (a stream whose keyframes are rare or not recognised).
            val overdue = timeUs - hideStartUs > MAX_HOLD_US || timeUs < hideStartUs - STALE_US
            if (keyframe || overdue || intra()) {
                hiding = false
                resumeUs = if (idrKey || overdue) C.TIME_UNSET else timeUs
            } else {
                hide(timeUs)
            }
            return
        }
        if (resumeUs != C.TIME_UNSET) {
            if (timeUs < resumeUs) hide(timeUs) else resumeUs = C.TIME_UNSET
        }
    }

    /** For a decoded picture: true when it must not be shown. */
    fun shouldHide(presentationTimeUs: Long): Boolean = hidden.remove(presentationTimeUs)

    fun reset() {
        hiding = false
        resumeUs = C.TIME_UNSET
        hidden.clear()
    }

    private fun hide(timeUs: Long) {
        if (!counted) {
            counted = true
            episodes++
        }
        if (hidden.size > 2_000) hidden.clear() // pictures the decoder dropped as late never come back
        hidden.add(timeUs)
    }

    private companion object {
        const val MAX_HOLD_US = 3_000_000L
        const val STALE_US = 2_000_000L
    }
}
