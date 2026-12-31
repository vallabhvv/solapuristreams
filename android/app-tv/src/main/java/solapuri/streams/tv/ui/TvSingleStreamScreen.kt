package solapuri.streams.tv.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.tv.material3.Button
import androidx.tv.material3.ButtonDefaults
import androidx.tv.material3.Icon
import androidx.tv.material3.ListItem
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import kotlinx.coroutines.delay
import solapuri.streams.core.designsystem.StreamsIcons
import solapuri.streams.core.designsystem.StreamsLineIcons
import solapuri.streams.core.designsystem.StreamsThemeExtras
import solapuri.streams.core.model.StreamDrm
import solapuri.streams.core.model.StreamLink
import solapuri.streams.core.player.Playback
import solapuri.streams.feature.catalog.HistorySort
import solapuri.streams.feature.catalog.SingleStreamViewModel
import solapuri.streams.feature.catalog.graphViewModel

/** Single stream: plays any stream by its address, without a playlist. What was played before is on the right. */
@Composable
fun TvSingleStreamScreen() {
    val vm = graphViewModel { SingleStreamViewModel(it) }
    val link by vm.form.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    val saves by vm.savesHistory.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val play: (StreamLink) -> Unit = { l -> vm.request(l)?.let { Playback.start(context, it) } }
    // Options beside the row that opened them (User-Agent, DRM scheme, a history entry).
    var menu by remember { mutableStateOf<Triple<String, List<TvMenuItem>, Rect?>?>(null) }
    val first = remember { FocusRequester() }
    LaunchedEffect(Unit) { delay(320); runCatching { first.requestFocus() } }

    Row(Modifier.fillMaxSize(), horizontalArrangement = Arrangement.spacedBy(24.dp)) {
        Column(Modifier.weight(1.5f).fillMaxHeight().verticalScroll(rememberScrollState()).padding(4.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("Single stream", style = MaterialTheme.typography.titleLarge)
            Box(Modifier.focusRequester(first)) {
                CompactField("Media stream URL", link.url, { v -> vm.edit { it.copy(url = v) } }, true, "http://…  .m3u8  .mpd  .ts  rtsp://…", keyboard = KeyboardType.Uri)
            }
            error?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.error) }
            FieldRow(
                { CompactField("Cookie", link.cookie, { v -> vm.edit { it.copy(cookie = v) } }, true, keyboard = KeyboardType.Uri) },
                { CompactField("Referer", link.referer, { v -> vm.edit { it.copy(referer = v) } }, true, keyboard = KeyboardType.Uri) },
            )
            FieldRow(
                { CompactField("Origin", link.origin, { v -> vm.edit { it.copy(origin = v) } }, true, keyboard = KeyboardType.Uri) },
                { CompactField(if (link.drmScheme == StreamDrm.CLEARKEY) "DRM license URL or keys (kid:key)" else "DRM license URL", link.license, { v -> vm.edit { it.copy(license = v) } }, true, keyboard = KeyboardType.Uri) },
            )
            FieldRow(
                {
                    ChoiceField("User-Agent", link.agent) { at ->
                        menu = Triple("User-Agent", StreamLink.AGENTS.keys.map { a -> TvMenuItem(a, StreamsLineIcons.Check.takeIf { a == link.agent }) { vm.edit { it.copy(agent = a) } } }, at)
                    }
                },
                {
                    ChoiceField("DRM scheme", link.drmScheme.replaceFirstChar { it.uppercase() }) { at ->
                        menu = Triple("DRM scheme", StreamLink.DRM_SCHEMES.map { d -> TvMenuItem(d.replaceFirstChar { it.uppercase() }, StreamsLineIcons.Check.takeIf { d == link.drmScheme }) { vm.edit { it.copy(drmScheme = d) } } }, at)
                    }
                },
            )
            if (link.agent == StreamLink.CUSTOM) CompactField("Your User-Agent", link.customAgent, { v -> vm.edit { it.copy(customAgent = v) } }, true, last = true)
            Button(onClick = { play(link) }, colors = tvButtonColors(), shape = ButtonDefaults.shape(TvRowShape), border = tvButtonBorder(), scale = tvButtonScale(), contentPadding = PaddingValues(horizontal = 24.dp, vertical = 10.dp), modifier = Modifier.padding(top = 4.dp)) {
                Icon(StreamsLineIcons.Play, contentDescription = null, modifier = Modifier.padding(end = 8.dp).size(20.dp))
                Text("Play", style = MaterialTheme.typography.titleSmall)
            }
        }
        if (saves) History(vm, Modifier.weight(1f).fillMaxHeight(), onPlay = play) { menu = it }
    }
    menu?.let { (title, items, anchor) -> TvOptionsMenu(title = title, subtitle = null, items = items, anchor = anchor, onDismiss = { menu = null }) }
}

@Composable
private fun History(vm: SingleStreamViewModel, modifier: Modifier, onPlay: (StreamLink) -> Unit, onMenu: (Triple<String, List<TvMenuItem>, Rect?>) -> Unit) {
    val history by vm.history.collectAsStateWithLifecycle()
    val sort by vm.sort.collectAsStateWithLifecycle()
    val extras = StreamsThemeExtras.current
    Column(modifier) {
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 4.dp, bottom = 8.dp)) {
            Text("History", style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
            if (history.isNotEmpty()) {
                Anchored { at, place ->
                    TvRowSurface(onClick = {
                        onMenu(Triple("Sort", HistorySort.entries.map { s -> TvMenuItem(s.label, StreamsLineIcons.Check.takeIf { s == sort }) { vm.setSort(s) } }, at()))
                    }, modifier = place.size(40.dp)) { Box(contentAlignment = Alignment.Center) { Icon(StreamsLineIcons.Sort, contentDescription = "Sort", modifier = Modifier.size(20.dp)) } }
                }
                Spacer(Modifier.width(4.dp))
                Anchored { at, place ->
                    TvRowSurface(onClick = {
                        onMenu(Triple("Delete the whole history?", listOf(TvMenuItem("Cancel") {}, TvMenuItem("Delete all", StreamsIcons.Delete, danger = true) { vm.clearHistory() }), at()))
                    }, modifier = place.size(40.dp)) { Box(contentAlignment = Alignment.Center) { Icon(StreamsIcons.Delete, contentDescription = "Delete all", modifier = Modifier.size(20.dp)) } }
                }
            }
        }
        if (history.isEmpty()) Text("The streams you play here are listed on this side.", style = MaterialTheme.typography.bodySmall, color = extras.textMuted)
        LazyColumn(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            items(history, key = { it.address }) { link ->
                Anchored { at, place ->
                    ListItem(
                        selected = false,
                        onClick = { onPlay(link) },
                        onLongClick = {
                            onMenu(Triple(link.name, listOf(
                                TvMenuItem("Play", StreamsLineIcons.Play) { onPlay(link) },
                                TvMenuItem("Edit", StreamsLineIcons.Sliders) { vm.edit { link } },
                                TvMenuItem("Delete", StreamsIcons.Delete, danger = true) { vm.remove(link) },
                            ), at()))
                        },
                        modifier = place.fillMaxWidth(),
                        colors = tvListColors(),
                        headlineContent = { Text(link.name, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                        supportingContent = { Text(solapuri.streams.feature.catalog.Texts.ago(link.playedAt), style = MaterialTheme.typography.labelSmall, maxLines = 1) },
                    )
                }
            }
        }
        if (history.isNotEmpty()) Text("Hold OK: edit or delete", style = MaterialTheme.typography.labelSmall, color = extras.textMuted)
    }
}

/** A field whose value is chosen from a list. */
@Composable
private fun ChoiceField(label: String, value: String, onOpen: (Rect?) -> Unit) {
    val extras = StreamsThemeExtras.current
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(label, style = MaterialTheme.typography.labelMedium, color = extras.textSecondary, modifier = Modifier.padding(start = 2.dp))
        Anchored { at, place ->
            TvRowSurface(onClick = { onOpen(at()) }, modifier = place.fillMaxWidth().height(44.dp), colors = TvRowColors(extras.surfaces.containerLow, extras.text, extras.textMuted)) {
                Row(Modifier.fillMaxSize().padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(value, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                    Icon(StreamsLineIcons.ChevronDown, contentDescription = null, modifier = Modifier.size(18.dp))
                }
            }
        }
    }
}

/** Gives [content] a modifier that notes where it is, and a way to ask for that place (for a menu beside it). */
@Composable
private fun Anchored(content: @Composable (at: () -> Rect?, place: Modifier) -> Unit) {
    val bounds = remember { arrayOfNulls<Rect>(1) }
    content({ bounds[0] }, Modifier.onGloballyPositioned { bounds[0] = it.boundsInWindow() })
}
