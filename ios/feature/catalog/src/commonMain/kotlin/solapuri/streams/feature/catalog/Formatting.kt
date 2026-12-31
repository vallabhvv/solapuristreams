package solapuri.streams.feature.catalog

import solapuri.streams.core.data.nowMs
import solapuri.streams.core.model.EpgState
import solapuri.streams.core.model.Playlist
import solapuri.streams.core.model.PlaylistType
import solapuri.streams.core.model.SyncStage
import solapuri.streams.core.model.SyncState

/** User-facing text shared by the phone and TV screens. */
object Texts {
    /** Stalker portals: shown on the add form, and after an update while movies and series still load. */
    const val STALKER_TAKES_TIME = "Movies and series take a few minutes to load. You can watch meanwhile."
    const val STALKER_LOADING = "Movies and series are still loading. You can watch meanwhile."

    /** Above search results when nothing had the words as typed. */
    fun closeMatches(query: String) = "No exact match for \"${query.trim()}\". These are the closest titles."

    /** "Just now", "5 minutes ago", "Yesterday"... */
    fun ago(time: Long): String =
        if (nowMs() - time < 60_000) "Just now" else formatAgo(time)

    fun sync(state: SyncState): String = when (state) {
        SyncState.Idle -> ""
        is SyncState.Running -> when (state.stage) {
            SyncStage.CONNECTING -> "Connecting to the server…"
            SyncStage.LIVE -> "Importing live channels… ${count(state.itemsDone)}"
            SyncStage.MOVIES -> "Importing movies… ${count(state.itemsDone)}"
            SyncStage.SERIES -> "Importing series… ${count(state.itemsDone)}"
            SyncStage.FINISHING -> "Finishing… ${count(state.itemsDone)} items"
        }
        is SyncState.Done -> "Updated: ${plural(state.counts.live, "channel")}, ${plural(state.counts.movies, "movie")}, " +
            "${count(state.counts.series)} series" + if (state.loadingMore) ". $STALKER_LOADING" else ""
        is SyncState.Failed -> "Update failed: ${state.message}"
    }

    fun guide(state: EpgState): String = when (state) {
        EpgState.Idle -> ""
        EpgState.NoSource -> "This playlist has no TV guide. You can add a guide link in Settings › EPG."
        is EpgState.Running -> "Updating TV guide… ${count(state.programmes)} programmes"
        is EpgState.Done -> buildString {
            append("TV guide: ${plural(state.programmes, "programme")} for ${plural(state.channelsMatched, "channel")}")
            if (state.warnings.isNotEmpty()) append(" (${state.warnings.size} source error${if (state.warnings.size == 1) "" else "s"})")
        }
        is EpgState.Failed -> "TV guide update failed: ${state.message}"
    }

    fun playlistSummary(p: Playlist): String {
        val type = when (p.type) { PlaylistType.XTREAM -> "Xtream Codes"; PlaylistType.STALKER -> "Stalker portal"; else -> "M3U playlist" }
        val parts = mutableListOf(type)
        p.username?.let { parts += it }
        p.expiresAt?.let { parts += "expires ${date(it)}" }
        p.maxConnections?.let { parts += "$it connection" + if (it == 1) "" else "s" }
        p.lastSyncedAt?.let { parts += "updated ${dateTime(it)}" } ?: run { parts += "not yet imported" }
        return parts.joinToString(" · ")
    }

    fun count(n: Int): String = formatCount(n)

    /** "1 movie", "2 movies". */
    fun plural(n: Int, singular: String): String = "${count(n)} $singular" + if (n == 1) "" else "s"

    fun date(epochMs: Long): String = formatDate(epochMs)

    fun dateTime(epochMs: Long): String = formatDateTime(epochMs)

    fun time(epochMs: Long): String = formatTime(epochMs)

    /** A recording that has not begun: "Scheduled · 31 Dec 2026 21:00–22:00" (the programme's times). */
    fun scheduled(job: solapuri.streams.core.data.media.MediaJob): String =
        "Scheduled · " + dateTime(job.startMs ?: 0L) + (job.endMs?.let { "–${time(it)}" } ?: "")

    /** File size: "820 KB", "412 MB", "1.84 GB". */
    fun bytes(n: Long): String = when {
        n >= 1L shl 30 -> formatDecimal(n / (1L shl 30).toDouble(), 2) + " GB"
        n >= 1L shl 20 -> formatDecimal(n / (1L shl 20).toDouble(), 0) + " MB"
        else -> "${n / 1024} KB"
    }

    /** A download's progress: "45% · 450 MB / 1.00 GB · 2.3 MB/s" (what is not known yet is left out). */
    fun downloadProgress(done: Long, total: Long?, speedPerSec: Long?): String = listOfNotNull(
        total?.takeIf { it > 0 }?.let { "${(done * 100 / it).coerceIn(0, 100)}%" },
        if (total != null && total > 0) "${bytes(done)} / ${bytes(total)}" else bytes(done),
        speedPerSec?.takeIf { it > 0 }?.let { speed(it) },
    ).joinToString(" · ")

    private fun speed(perSec: Long): String = when {
        perSec >= 1L shl 20 -> formatDecimal(perSec / (1L shl 20).toDouble(), 1) + " MB/s"
        else -> "${perSec / 1024} KB/s"
    }

    fun duration(secs: Int?): String? {
        if (secs == null || secs <= 0) return null
        val h = secs / 3600
        val m = (secs % 3600) / 60
        return if (h > 0) "${h}h ${m}m" else "${m}m"
    }

    fun rating(value: Double?): String? = value?.takeIf { it > 0 }?.let { "★ " + formatDecimal(it, 1, deviceLocale = false) }

    /**
     * Up to two initials for a placeholder tile, taken from words that start with a letter or digit, so
     * "Class (1983)" gives "C1" rather than "C(" and "#MenToo" gives "M".
     */
    fun initials(title: String): String =
        title.split(' ', '-', '_', '|', '.', ':')
            .mapNotNull { word -> word.firstOrNull { it.isLetterOrDigit() } }
            .take(2)
            .joinToString("") { it.uppercase() }
            .ifEmpty { "•" }
}

// Device-language number and date formats (Android: String.format / java.text.DateFormat, as before).
internal expect fun formatCount(n: Int): String
/** "5 minutes ago", "Yesterday". */
internal expect fun formatAgo(epochMs: Long): String
internal expect fun formatDate(epochMs: Long): String
internal expect fun formatDateTime(epochMs: Long): String
internal expect fun formatTime(epochMs: Long): String
/** [value] with [digits] decimals, in the device's language or (deviceLocale = false) with a '.' point. */
internal expect fun formatDecimal(value: Double, digits: Int, deviceLocale: Boolean = true): String
