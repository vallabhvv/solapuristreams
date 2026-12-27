package solapuri.streams.source.xmltv

import java.util.Calendar
import java.util.TimeZone

/**
 * XMLTV timestamps: `YYYYMMDDhhmmss +hhmm` (offset optional, UTC if absent). Shorter forms
 * (`YYYYMMDDhhmm`, `YYYYMMDDhh`, `YYYYMMDD`) are accepted. Returns epoch milliseconds or null.
 */
object XmltvTime {
    private val utc: TimeZone = TimeZone.getTimeZone("UTC")

    fun parse(value: String?): Long? {
        val text = value?.trim() ?: return null
        if (text.length < 8) return null
        val digits = text.takeWhile { it.isDigit() }
        if (digits.length < 8) return null
        val rest = text.substring(digits.length).trim()

        fun part(from: Int, len: Int, default: Int): Int =
            if (digits.length >= from + len) digits.substring(from, from + len).toInt() else default

        val calendar = Calendar.getInstance(utc).apply {
            clear()
            set(part(0, 4, 1970), part(4, 2, 1) - 1, part(6, 2, 1), part(8, 2, 0), part(10, 2, 0), part(12, 2, 0))
        }
        var millis = calendar.timeInMillis
        val offset = parseOffset(rest) ?: return if (rest.isEmpty() || rest.equals("Z", true) || rest.equals("UTC", true) || rest.equals("GMT", true)) millis else null
        millis -= offset
        return millis
    }

    /** "+0100" / "-0530" / "+01:00" → offset in ms; null if absent or malformed. */
    private fun parseOffset(text: String): Long? {
        if (text.isEmpty()) return null
        val sign = when (text[0]) {
            '+' -> 1
            '-' -> -1
            else -> return null
        }
        val digits = text.substring(1).replace(":", "")
        if (digits.length != 4 || !digits.all { it.isDigit() }) return null
        val hours = digits.substring(0, 2).toInt()
        val minutes = digits.substring(2, 4).toInt()
        return sign * (hours * 3_600_000L + minutes * 60_000L)
    }
}
