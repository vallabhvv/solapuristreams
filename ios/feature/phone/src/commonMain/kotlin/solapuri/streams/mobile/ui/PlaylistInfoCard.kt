package solapuri.streams.mobile.ui

import solapuri.streams.feature.catalog.sharedViewModel
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import solapuri.streams.core.data.AccountInfo
import solapuri.streams.core.designsystem.StreamsDimens
import solapuri.streams.core.designsystem.StreamsThemeExtras
import solapuri.streams.core.model.PlaylistType
import solapuri.streams.feature.catalog.AccountViewModel
import solapuri.streams.feature.catalog.LocalStreamsGraph
import solapuri.streams.feature.catalog.Texts

/**
 * Live TV before a channel is chosen: the playlist in use, when it expires, how many connections are taken and how many
 * channels it has. What is known from the last update shows at once; the server is asked for the rest.
 * [compact]: the small window of the landscape guide (lines of text only).
 */
@Composable
internal fun PlaylistInfoCard(playlistId: Long?, compact: Boolean = false) {
    val extras = StreamsThemeExtras.current
    val graph = LocalStreamsGraph.current
    val playlists by graph.playlists.playlists.collectAsStateWithLifecycle(emptyList())
    val playlist = playlists.firstOrNull { it.id == playlistId }
    if (playlist == null) {
        Box(Modifier.fillMaxSize().background(extras.surfaces.container))
        return
    }
    val vm = sharedViewModel("account-${playlist.id}") { AccountViewModel(it) }
    val account by vm.state.collectAsStateWithLifecycle()
    LaunchedEffect(playlist.id) { vm.load(playlist.id) }
    val channels by produceState<Int?>(null, playlist.id, playlist.lastSyncedAt) { value = runCatching { graph.catalog.counts(playlist.id).first }.getOrNull() }

    val info = account.info
    val type = when (playlist.type) { PlaylistType.XTREAM -> "Xtream Codes"; PlaylistType.STALKER -> "Stalker portal"; else -> "M3U playlist" }
    val expiresAt = info?.expiresAtMs ?: playlist.expiresAt
    val expires = when {
        expiresAt != null -> Texts.date(expiresAt) to daysLeft(expiresAt).removePrefix(" · ")
        info != null && info.error == null && playlist.type == PlaylistType.XTREAM -> "Never" to null
        else -> null
    }
    val connections = connectionsText(info?.activeConnections, info?.maxConnections ?: playlist.maxConnections)
    val updated = playlist.lastSyncedAt?.let { "Updated ${Texts.dateTime(it)}" }

    if (compact) {
        Column(Modifier.fillMaxSize().background(extras.surfaces.container).padding(horizontal = 12.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(2.dp, Alignment.CenterVertically)) {
            Text(playlist.name, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            listOfNotNull(
                expires?.let { (date, left) -> if (left == null) "Never expires" else "Expires $date · $left" },
                connections?.let { "Connections: $it" },
                channels?.let { Texts.plural(it, "channel") },
                updated.takeIf { expires == null },
            ).forEach { Text(it, style = MaterialTheme.typography.labelSmall, color = extras.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis) }
        }
        return
    }
    Column(Modifier.fillMaxSize().background(extras.surfaces.container).padding(16.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(playlist.name, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(type, style = MaterialTheme.typography.bodySmall, color = extras.textSecondary, maxLines = 1)
            }
            (info?.status ?: playlist.accountStatus)?.let { status ->
                Text(
                    status.replaceFirstChar(Char::uppercase) + if (info?.isTrial == true) " · trial" else "",
                    style = MaterialTheme.typography.labelMedium,
                    color = extras.accentText,
                    maxLines = 1,
                    modifier = Modifier.clip(CircleShape).background(extras.selected).padding(horizontal = 12.dp, vertical = 5.dp),
                )
            }
        }
        Spacer(Modifier.height(12.dp))
        Row(Modifier.weight(1f).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            expires?.let { (date, left) -> InfoTile("Expires", date, left, Modifier.weight(1.25f)) }
            connections?.let { InfoTile("Connections", it, usedPart(info), Modifier.weight(1f)) }
            channels?.let { InfoTile("Channels", Texts.count(it), null, Modifier.weight(1f)) }
            if (expires == null) playlist.lastSyncedAt?.let { InfoTile("Updated", Texts.dateTime(it), null, Modifier.weight(1.25f)) }
        }
        Spacer(Modifier.height(10.dp))
        Text(
            "Choose a channel to start watching",
            style = MaterialTheme.typography.bodySmall,
            color = extras.textSecondary,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/** "2 of 5", or only what is known: the provider's limit or the number in use. */
internal fun connectionsText(active: Int?, max: Int?): String? = when {
    active != null && max != null -> "$active of $max"
    max != null -> "$max at most"
    active != null -> "$active"
    else -> null
}

private fun usedPart(info: AccountInfo?): String? {
    val active = info?.activeConnections ?: return null
    val max = info.maxConnections ?: return "in use"
    return if (active >= max) "all in use" else "in use"
}

@Composable
private fun InfoTile(label: String, value: String, note: String?, modifier: Modifier) {
    val extras = StreamsThemeExtras.current
    Column(
        modifier.fillMaxHeight().clip(RoundedCornerShape(StreamsDimens.RadiusControl)).background(extras.surfaces.containerMid).padding(horizontal = 12.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.Center,
    ) {
        Text(label, style = MaterialTheme.typography.labelSmall, color = extras.textSecondary, maxLines = 1)
        Spacer(Modifier.height(2.dp))
        Text(value, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold, maxLines = if (note == null) 2 else 1, overflow = TextOverflow.Ellipsis)
        note?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = extras.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis) }
    }
}