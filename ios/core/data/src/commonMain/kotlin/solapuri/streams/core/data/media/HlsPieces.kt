package solapuri.streams.core.data.media

import solapuri.streams.core.data.UserFacingException

/** What an HLS media playlist lists: its pieces with their numbers, in order. Used to save a stream as one file (iOS). */
internal class HlsPieces private constructor(val pieces: List<Pair<Long, String>>, val targetSecs: Long, val ended: Boolean) {
    companion object {
        fun of(text: String): HlsPieces {
            if ("#EXT-X-KEY" in text && "METHOD=NONE" !in text) throw UserFacingException("This stream is encrypted and cannot be saved.")
            if ("#EXT-X-MAP" in text) throw UserFacingException("This stream's format cannot be saved yet.")
            val first = Regex("#EXT-X-MEDIA-SEQUENCE:(\\d+)").find(text)?.groupValues?.get(1)?.toLongOrNull() ?: 0L
            return HlsPieces(
                pieces = text.lines().map { it.trim() }.filter { it.isNotEmpty() && !it.startsWith("#") }.mapIndexed { i, piece -> first + i to piece },
                targetSecs = Regex("#EXT-X-TARGETDURATION:(\\d+)").find(text)?.groupValues?.get(1)?.toLongOrNull() ?: 6L,
                ended = "#EXT-X-ENDLIST" in text,
            )
        }
    }
}

/** The best-quality variant of an HLS master playlist; null when [text] is no master playlist. */
internal fun hlsVariant(text: String): String? {
    if ("#EXT-X-STREAM-INF" !in text) return null
    val lines = text.lines()
    return lines.indices.filter { lines[it].startsWith("#EXT-X-STREAM-INF") }
        .maxByOrNull { Regex("[:,]BANDWIDTH=(\\d+)").find(lines[it])?.groupValues?.get(1)?.toLongOrNull() ?: 0 }
        ?.let { i -> lines.drop(i + 1).firstOrNull { it.isNotBlank() && !it.startsWith("#") } }?.trim()
        ?: throw UserFacingException("This stream has no playable variant.")
}
