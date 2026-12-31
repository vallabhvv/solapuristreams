package solapuri.streams.core.model

import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * Catch-up of M3U playlists. The playlist says how a channel's archive is played (`catchup`, `catchup-source`,
 * `catchup-correction`, as Kodi and TiviMate read them); this is stored with the channel's address (see
 * [StreamAddress]) and turned into the address of one past programme by [of].
 */
object CatchupAddress {
    const val MODE = "catchup"
    const val SOURCE = "catchup_source"
    const val CORRECTION = "catchup_correction"

    /**
     * The address that plays [startMs]..[endMs] of the channel stored as [stored], with the channel's own headers and
     * licence; null when it cannot be told.
     */
    fun of(stored: String, startMs: Long, endMs: Long, nowMs: Long, local: TimeZone = TimeZone.getDefault()): String? {
        val lines = stored.split('\n')
        val props = lines.drop(1).filter { '=' in it }.associate { it.substringBefore('=') to it.substringAfter('=') }
        val (url, tail) = splitTail(lines.first().trim())
        val source = props[SOURCE].orEmpty()
        val mode = props[MODE]?.lowercase().orEmpty()
        val made = when {
            mode == "append" -> join(url, source)
            mode == "shift" || mode == "timeshift" || mode == "siptv" -> join(url, SHIFT)
            mode.startsWith("flussonic") || mode == "fs" || mode.startsWith("fs-") -> flussonic(url) ?: join(url, SHIFT)
            mode == "xc" -> xtream(url)
            source.contains("://") -> source
            source.isNotEmpty() -> join(url, source)
            // The playlist only says that there is an archive: the kind of server shows in the address.
            else -> xtream(url) ?: flussonic(url) ?: join(url, SHIFT)
        } ?: return null
        val shift = ((props[CORRECTION]?.toDoubleOrNull() ?: 0.0) * 3_600_000).toLong()
        val filled = fill(made, startMs - shift, endMs - shift, nowMs, local)
        val own = '|' in filled // the archive address brings its own headers
        return (listOf(if (own) filled else filled + tail) + lines.drop(1)).joinToString("\n")
    }

    private const val SHIFT = "?utc={utc}&lutc={lutc}"

    /** "address|headers" in two parts. */
    private fun splitTail(address: String): Pair<String, String> {
        val pipe = address.indexOf('|')
        return if (pipe > 0) address.substring(0, pipe) to address.substring(pipe) else address to ""
    }

    /** [part] added to [url]; a second "?" becomes "&" (and the other way round). */
    private fun join(url: String, part: String): String = when {
        part.startsWith("?") && '?' in url -> url + "&" + part.drop(1)
        part.startsWith("&") && '?' !in url -> url + "?" + part.drop(1)
        else -> url + part
    }

    private val FLUSSONIC = Regex("""^(https?://[^/]+/.+)/([^/?]*?)(mpegts|\.m3u8)(\?.*)?$""", RegexOption.IGNORE_CASE)

    private fun flussonic(url: String): String? = FLUSSONIC.find(url)?.destructured?.let { (channel, list, type, query) ->
        if (type.startsWith(".")) "$channel/$list-{utc}-{duration}.m3u8$query" else "$channel/timeshift_abs-{utc}.ts$query"
    }

    private val XTREAM = Regex("""^(https?://[^/]+)/(?:live/)?([^/]+)/([^/]+)/(\d+)(?:\.m3u8?|\.ts)?(\?.*)?$""", RegexOption.IGNORE_CASE)

    private fun xtream(url: String): String? = XTREAM.find(url)?.destructured?.let { (host, user, password, id) ->
        "$host/timeshift/$user/$password/{duration:60}/{Y}-{m}-{d}:{H}-{M}/$id.ts"
    }

    private val TOKEN = Regex("""\$?\{([A-Za-z]+)(?::([^}]*))?\}""")

    /** Replaces `{utc}`, `${start}`, `{duration:60}`, `{utc:YmdTHMS}`, `{Y}`... by the programme's times. */
    private fun fill(template: String, start: Long, end: Long, now: Long, local: TimeZone): String = TOKEN.replace(template) { m ->
        val (name, format) = m.destructured
        val time = when (name.lowercase()) {
            "utc", "start" -> start
            "utcend", "end" -> end
            "lutc", "now", "timestamp" -> now
            else -> null
        }
        when {
            time != null && format.isEmpty() -> (time / 1000).toString()
            time != null -> date(time, format, if ("utc" in name.lowercase()) TimeZone.getTimeZone("UTC") else local)
            name == "duration" -> ((end - start) / 1000 / (format.toLongOrNull()?.coerceAtLeast(1) ?: 1)).toString()
            name == "offset" -> ((now - start) / 1000 / (format.toLongOrNull()?.coerceAtLeast(1) ?: 1)).toString()
            name.length == 1 && name[0] in PARTS -> date(start, name, local)
            else -> m.value
        }
    }

    private val PARTS = mapOf('Y' to "yyyy", 'm' to "MM", 'd' to "dd", 'H' to "HH", 'M' to "mm", 'S' to "ss")

    /** [format] in the short form (`YmdTHMS`, `Y-m-d:H-M`), or as `yyyyMMddHHmmss`. */
    private fun date(time: Long, format: String, zone: TimeZone): String {
        val pattern = if ("yy" in format) format else format.map { c -> PARTS[c] ?: if (c.isLetter()) "'$c'" else c.toString() }.joinToString("")
        return runCatching { SimpleDateFormat(pattern, Locale.US).apply { timeZone = zone }.format(Date(time)) }.getOrDefault("")
    }
}