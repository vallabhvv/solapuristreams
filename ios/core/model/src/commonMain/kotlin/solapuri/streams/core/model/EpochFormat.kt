package solapuri.streams.core.model

/** [epochMs] written with [pattern] (letters as in java.text.SimpleDateFormat) in time zone [zoneId]; null = the device's. */
expect fun formatEpoch(epochMs: Long, pattern: String, zoneId: String?): String
