package solapuri.streams.mobile.ui

import android.content.res.Configuration
import android.text.format.DateFormat
import android.text.format.DateUtils
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import solapuri.streams.core.data.media.MediaJob
import solapuri.streams.core.data.media.MediaKind
import solapuri.streams.core.data.media.MediaStatus
import solapuri.streams.core.designsystem.AuroraBackground
import solapuri.streams.core.designsystem.StreamsThemeExtras
import solapuri.streams.core.model.Channel
import solapuri.streams.core.model.Programme
import solapuri.streams.core.player.Playback
import solapuri.streams.feature.catalog.CatchUpState
import solapuri.streams.feature.catalog.CatchUpViewModel
import solapuri.streams.feature.catalog.graphViewModel
import java.util.Date

/**
 * Catch-up: only channels whose provider keeps an archive; for the chosen channel, every past programme of its
 * archive (usually 7 days), grouped by day, newest first. Tapping a programme plays it from its start.
 * The search button filters the list on screen: channels by name, programmes by title.
 */
@Composable
fun CatchUpScreen(onBack: () -> Unit) {
    val vm = graphViewModel { CatchUpViewModel(it) }
    val state by vm.state.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val wide = LocalConfiguration.current.let { it.screenWidthDp >= 600 || it.orientation == Configuration.ORIENTATION_LANDSCAPE }
    var searching by rememberSaveable { mutableStateOf(false) }
    // The keyboard opens for the search button only, not when moving between the lists.
    var openKeyboard by remember { mutableStateOf(false) }
    var channelQuery by rememberSaveable { mutableStateOf("") }
    var programmeQuery by rememberSaveable { mutableStateOf("") }
    val closeSearch = { searching = false; channelQuery = ""; programmeQuery = "" }
    val select: (Channel) -> Unit = { programmeQuery = ""; vm.select(it) }
    BackHandler(enabled = searching) { closeSearch() }
    BackHandler(enabled = !wide && state.selected != null) { vm.back() }
    val play: (Channel, Programme) -> Unit = { c, p -> Playback.start(context, vm.playRequest(c, p)) }
    val media = mediaViewModel()
    val jobs by media.jobs.collectAsStateWithLifecycle()
    val withPermissions = rememberSavePermissions()
    MediaMessages(media)
    val download: (Channel, Programme) -> Unit = { c, p -> withPermissions { media.downloadCatchUp(vm.playRequest(c, p), p.title, c.name) } }

    AuroraBackground(Modifier.fillMaxSize(), animate = false) {
        Column(Modifier.fillMaxSize().statusBarsPadding().imePadding()) {
            TopBar(
                title = if (!wide && state.selected != null) state.selected!!.name else "Catch-up",
                subtitle = when {
                    state.loadingChannels -> "Loading…"
                    !wide && state.selected != null -> "${state.selected!!.catchupDays} days archive"
                    else -> "${state.channels.size} channels with catch-up"
                },
                onBack = { if (!wide && state.selected != null) vm.back() else onBack() },
                searching = searching,
                onSearch = if (state.channels.isEmpty()) null else ({ if (searching) closeSearch() else { searching = true; openKeyboard = true } }),
            )
            if (searching) {
                val channels = wide || state.selected == null
                LaunchedEffect(Unit) { openKeyboard = false }
                Row(Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, bottom = 8.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    if (channels) SearchField(channelQuery, { channelQuery = it }, "Search channels", if (wide) Modifier.width(288.dp) else Modifier.weight(1f), focus = openKeyboard)
                    if (state.selected != null) SearchField(programmeQuery, { programmeQuery = it }, "Search programmes", Modifier.weight(1f), focus = openKeyboard && !channels)
                }
            }
            when {
                state.loadingChannels -> Centered { CircularProgressIndicator() }
                state.channels.isEmpty() -> Centered {
                    Text("No channel in this playlist offers catch-up.", color = StreamsThemeExtras.current.textSecondary)
                }
                wide -> Row(Modifier.fillMaxSize()) {
                    ChannelList(state, channelQuery, select, Modifier.width(300.dp).fillMaxHeight())
                    ProgrammePane(state, programmeQuery, play, Modifier.weight(1f).fillMaxHeight(), jobs, download)
                }
                state.selected == null -> ChannelList(state, channelQuery, select, Modifier.fillMaxSize())
                else -> ProgrammePane(state, programmeQuery, play, Modifier.fillMaxSize(), jobs, download)
            }
        }
    }
}

@Composable
private fun TopBar(title: String, subtitle: String, onBack: () -> Unit, searching: Boolean, onSearch: (() -> Unit)?) {
    val extras = StreamsThemeExtras.current
    Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back") }
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(subtitle, style = MaterialTheme.typography.labelMedium, color = extras.textSecondary)
        }
        if (onSearch != null) IconButton(onClick = onSearch) {
            if (searching) Icon(Icons.Filled.Close, contentDescription = "Close search") else Icon(Icons.Filled.Search, contentDescription = "Search catch-up")
        }
    }
}

@Composable
private fun SearchField(value: String, onChange: (String) -> Unit, hint: String, modifier: Modifier, focus: Boolean) {
    val requester = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    val focusNow = remember { focus }
    LaunchedEffect(Unit) { if (focusNow) requester.requestFocus() }
    OutlinedTextField(
        value = value,
        onValueChange = onChange,
        singleLine = true,
        leadingIcon = { Icon(Icons.Filled.Search, contentDescription = null) },
        placeholder = { Text(hint, maxLines = 1) },
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
        keyboardActions = KeyboardActions(onSearch = { keyboard?.hide() }),
        modifier = modifier.focusRequester(requester),
    )
}

/** The items whose [text] contains the query; worked out off the main thread (long lists). */
@Composable
private fun <T> filtered(list: List<T>, query: String, text: (T) -> String): List<T> {
    val q = query.trim()
    val result by produceState(list, list, q) {
        value = if (q.isEmpty()) list else withContext(Dispatchers.Default) { list.filter { text(it).contains(q, ignoreCase = true) } }
    }
    return if (q.isEmpty()) list else result
}

@Composable
private fun Centered(content: @Composable () -> Unit) {
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { content() }
}

@Composable
private fun ChannelList(state: CatchUpState, query: String, onSelect: (Channel) -> Unit, modifier: Modifier) {
    val extras = StreamsThemeExtras.current
    val channels = filtered(state.channels, query) { it.name }
    if (channels.isEmpty()) {
        Box(modifier, contentAlignment = Alignment.Center) { Text("No channel found for \"${query.trim()}\".", color = extras.textSecondary, modifier = Modifier.padding(24.dp)) }
        return
    }
    LazyColumn(modifier, contentPadding = PaddingValues(start = 8.dp, end = 8.dp, bottom = 24.dp)) {
        items(channels, key = { it.id }) { c ->
            val selected = c.id == state.selected?.id
            Row(
                Modifier
                    .fillMaxWidth()
                    .padding(vertical = 2.dp)
                    .background(if (selected) extras.surfaces.containerHigh else androidx.compose.ui.graphics.Color.Transparent, MaterialTheme.shapes.medium)
                    .clickable { onSelect(c) }
                    .padding(horizontal = 10.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                LogoBadge(c.logo, c.name, 40.dp)
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) {
                    Text(c.name, style = MaterialTheme.typography.titleSmall, fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    Text("${c.catchupDays} days", style = MaterialTheme.typography.labelSmall, color = extras.textSecondary)
                }
            }
        }
    }
}

@Composable
private fun ProgrammePane(
    state: CatchUpState,
    query: String,
    onPlay: (Channel, Programme) -> Unit,
    modifier: Modifier,
    jobs: List<MediaJob> = emptyList(),
    onDownload: (Channel, Programme) -> Unit = { _, _ -> },
) {
    val extras = StreamsThemeExtras.current
    val context = LocalContext.current
    val timeFormat = remember { DateFormat.getTimeFormat(context) }
    val channel = state.selected
    val programmes = filtered(state.programmes, query) { it.title }
    Box(modifier) {
        when {
            channel == null -> Centered { Text("Choose a channel", color = extras.textSecondary) }
            // Spinner only until the first days arrive; the older days add to the list as they come.
            state.loadingProgrammes && state.programmes.isEmpty() -> Centered { CircularProgressIndicator() }
            state.error != null -> Centered { Text(state.error!!, color = MaterialTheme.colorScheme.error) }
            state.programmes.isEmpty() -> Centered {
                Text("No past programmes for this channel in the guide.", color = extras.textSecondary, modifier = Modifier.padding(24.dp))
            }
            programmes.isEmpty() -> Centered {
                // The older days may still bring a match.
                if (state.loadingProgrammes) CircularProgressIndicator() else Text("No programme found for \"${query.trim()}\".", color = extras.textSecondary, modifier = Modifier.padding(24.dp))
            }
            else -> {
                // Grouped by day: Today, Yesterday, then the date. Worked out off the main thread (a 7-day archive can
                // hold thousands of programmes); used only once it belongs to the list on screen.
                val grouped by produceState<Pair<List<Programme>, Map<String, List<Programme>>>?>(null, programmes) {
                    value = programmes to withContext(Dispatchers.Default) { programmes.groupBy { dayLabel(it.startMs) } }
                }
                val byDay = grouped?.takeIf { it.first === programmes }?.second
                if (byDay == null) Centered { CircularProgressIndicator() } else LazyColumn(contentPadding = PaddingValues(start = 12.dp, end = 12.dp, bottom = 24.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    byDay.forEach { (day, list) ->
                        item(key = "h-$day", contentType = "day") {
                            Text(day, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold, color = extras.focusRing, modifier = Modifier.padding(top = 14.dp, bottom = 6.dp, start = 4.dp))
                        }
                        items(list, key = { "p-${it.startMs}" }, contentType = { "programme" }) { p ->
                            Row(
                                Modifier
                                    .fillMaxWidth()
                                    .background(extras.surfaces.containerLow, MaterialTheme.shapes.small)
                                    .clickable(onClickLabel = "Watch") { onPlay(channel, p) }
                                    .padding(horizontal = 12.dp, vertical = 10.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Column(Modifier.width(86.dp)) {
                                    Text(timeFormat.format(Date(p.startMs)), style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
                                    Text("${(p.durationMs / 60_000)} min", style = MaterialTheme.typography.labelSmall, color = extras.textSecondary)
                                }
                                Column(Modifier.weight(1f)) {
                                    Text(p.title, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    p.description?.let { Text(it.take(200), style = MaterialTheme.typography.bodySmall, color = extras.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis) }
                                }
                                DownloadIcon(jobs.firstOrNull { it.kind == MediaKind.CATCHUP && it.itemId == channel.id && it.startMs == p.startMs && it.status != MediaStatus.CANCELLED }) {
                                    onDownload(channel, p)
                                }
                                Icon(Icons.Filled.PlayArrow, contentDescription = "Watch", tint = extras.focusRing, modifier = Modifier.size(22.dp))
                            }
                        }
                    }
                }
            }
        }
    }
}

private fun dayLabel(ms: Long): String = when {
    DateUtils.isToday(ms) -> "Today"
    DateUtils.isToday(ms + 86_400_000L) -> "Yesterday"
    else -> DateFormat.format("EEEE, d MMM", ms).toString()
}
