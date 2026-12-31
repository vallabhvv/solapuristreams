package solapuri.streams.core.model

import platform.Foundation.NSDate
import platform.Foundation.NSDateFormatter
import platform.Foundation.NSLocale
import platform.Foundation.NSTimeZone
import platform.Foundation.dateWithTimeIntervalSince1970
import platform.Foundation.timeZoneWithName

actual fun formatEpoch(epochMs: Long, pattern: String, zoneId: String?): String = NSDateFormatter().apply {
    locale = NSLocale(localeIdentifier = "en_US_POSIX")
    dateFormat = pattern
    zoneId?.let { id -> NSTimeZone.timeZoneWithName(id)?.let { timeZone = it } }
}.stringFromDate(NSDate.dateWithTimeIntervalSince1970(epochMs / 1000.0))
