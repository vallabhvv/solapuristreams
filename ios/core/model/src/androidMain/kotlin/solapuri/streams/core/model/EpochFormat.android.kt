package solapuri.streams.core.model

import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

actual fun formatEpoch(epochMs: Long, pattern: String, zoneId: String?): String =
    SimpleDateFormat(pattern, Locale.US).apply { if (zoneId != null) timeZone = TimeZone.getTimeZone(zoneId) }.format(Date(epochMs))
