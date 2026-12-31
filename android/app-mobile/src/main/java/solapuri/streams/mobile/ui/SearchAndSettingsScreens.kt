package solapuri.streams.mobile.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import solapuri.streams.core.designsystem.StreamsThemeExtras
import solapuri.streams.core.model.Movie
import solapuri.streams.core.model.Series
import solapuri.streams.core.player.Playback
import solapuri.streams.feature.catalog.SearchViewModel
import solapuri.streams.feature.catalog.Texts
import solapuri.streams.feature.catalog.graphViewModel

@Composable
fun SearchScreen(onOpenMovie: (Movie) -> Unit, onOpenSeries: (Series) -> Unit) {
    val vm = graphViewModel { SearchViewModel(it) }
    val query by vm.queryText.collectAsStateWithLifecycle()
    val state by vm.state.collectAsStateWithLifecycle()
    val pending by vm.pending.collectAsStateWithLifecycle()
    val extras = StreamsThemeExtras.current
    val context = LocalContext.current
    val history by vm.history.collectAsStateWithLifecycle()
    val results = state.results
    val busy = pending || state.searching
    // Back from the player returns here, to the results.
    val watch: (solapuri.streams.core.model.Channel) -> Unit = { c ->
        vm.rememberSearch()
        Playback.start(context, vm.playRequest(c), caller = solapuri.streams.core.player.PlayerHooks.Caller.SEARCH)
    }

    val box = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    val list = rememberLazyListState()
    // Ready to type at once; coming back to results keeps them in view. Scrolling them puts the keyboard away.
    LaunchedEffect(Unit) { if (vm.queryText.value.isEmpty()) box.requestFocus() }
    LaunchedEffect(list.isScrollInProgress) { if (list.isScrollInProgress) keyboard?.hide() }

    Column(Modifier.fillMaxSize()) {
        OutlinedTextField(
            value = query,
            onValueChange = vm::setQuery,
            singleLine = true,
            leadingIcon = { Icon(Icons.Filled.Search, contentDescription = null) },
            trailingIcon = if (query.isEmpty()) null else ({ IconButton(onClick = { vm.setQuery(""); box.requestFocus(); keyboard?.show() }) { Icon(Icons.Filled.Close, contentDescription = "Clear search") } }),
            placeholder = { Text("Channels, movies, series") },
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { vm.rememberSearch(); keyboard?.hide() }),
            modifier = Modifier
                .focusRequester(box)
                .fillMaxWidth()
                .padding(16.dp),
        )
        var channelMenu by remember { mutableStateOf<solapuri.streams.core.model.Channel?>(null) }
        var vodMenu by remember { mutableStateOf<Pair<solapuri.streams.core.model.ContentKind, Triple<Long, String, String>>?>(null) }
        when {
            query.trim().length < 2 -> if (history.isEmpty()) EmptyMessage("Search your playlists", "Type at least 2 letters.") else SearchHistory(history, onPick = { keyboard?.hide(); vm.setQuery(it) }, onClear = vm::clearHistory)
            // Until the first results: a loading animation (portals can take a few seconds to answer).
            results == null || (busy && state.byPlaylist.isEmpty()) -> Column(
                Modifier.fillMaxWidth().padding(top = 64.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                androidx.compose.material3.CircularProgressIndicator(Modifier.size(36.dp), color = extras.primary, strokeWidth = 3.dp)
                Spacer(Modifier.height(14.dp))
                Text("Searching for \"${query.trim()}\"…", style = MaterialTheme.typography.bodyMedium, color = extras.textSecondary)
            }
            state.byPlaylist.isEmpty() -> EmptyMessage("Nothing found for \"${query.trim()}\"", "Try another word or check the spelling.")
            else -> {
                // More results may still come from the portal: a thin bar shows it is still searching.
                if (busy) androidx.compose.material3.LinearProgressIndicator(Modifier.fillMaxWidth().padding(horizontal = 16.dp), color = extras.primary, trackColor = extras.surfaces.containerHigh)
                // Each section: a chip per playlist that has results in it; the chosen playlist's results below.
                val all = state.byPlaylist
                val channelLists = all.filter { it.second.channels.isNotEmpty() }
                val movieLists = all.filter { it.second.movies.isNotEmpty() }
                val seriesLists = all.filter { it.second.series.isNotEmpty() }
                var channelPick by remember(state.query) { mutableStateOf<Long?>(null) }
                var moviePick by remember(state.query) { mutableStateOf<Long?>(null) }
                var seriesPick by remember(state.query) { mutableStateOf<Long?>(null) }
                val channels = (channelLists.firstOrNull { it.first.id == channelPick } ?: channelLists.firstOrNull())?.second?.channels.orEmpty()
                val movies = (movieLists.firstOrNull { it.first.id == moviePick } ?: movieLists.firstOrNull())?.second?.movies.orEmpty()
                val series = (seriesLists.firstOrNull { it.first.id == seriesPick } ?: seriesLists.firstOrNull())?.second?.series.orEmpty()
                LazyColumn(state = list, contentPadding = PaddingValues(bottom = 24.dp)) {
                    if (state.close) item { Text(Texts.closeMatches(state.query), style = MaterialTheme.typography.bodyMedium, color = extras.textSecondary, modifier = Modifier.padding(horizontal = 16.dp)) }
                    if (channels.isNotEmpty()) {
                        item { SectionTitle("Channels") }
                        item { PlaylistChips(channelLists.map { it.first }, channelPick ?: channelLists.first().first.id) { channelPick = it } }
                        items(channels, key = { "c${it.playlistId}/${it.id}" }) { channel ->
                            Row(
                                Modifier
                                    .fillMaxWidth()
                                    .combinedClickable(onClick = { watch(channel) }, onLongClick = { channelMenu = channel })
                                    .padding(horizontal = 16.dp, vertical = 8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                LogoBadge(channel.logo, channel.name, 40.dp)
                                Spacer(Modifier.width(12.dp))
                                Text(channel.name, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                        }
                    }
                    if (movies.isNotEmpty()) {
                        item { SectionTitle("Movies") }
                        item { PlaylistChips(movieLists.map { it.first }, moviePick ?: movieLists.first().first.id) { moviePick = it } }
                        item {
                            LazyRow(contentPadding = PaddingValues(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                items(movies, key = { "m${it.playlistId}/${it.id}" }) { movie ->
                                    Column(Modifier.width(112.dp)) {
                                        PosterCard(movie.name, movie.poster, Texts.rating(movie.rating), false, onLongClick = { vodMenu = solapuri.streams.core.model.ContentKind.MOVIE to Triple(movie.playlistId, movie.id, movie.name) }) { vm.rememberSearch(); onOpenMovie(movie) }
                                    }
                                }
                            }
                        }
                    }
                    if (series.isNotEmpty()) {
                        item { SectionTitle("Series") }
                        item { PlaylistChips(seriesLists.map { it.first }, seriesPick ?: seriesLists.first().first.id) { seriesPick = it } }
                        item {
                            LazyRow(contentPadding = PaddingValues(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                items(series, key = { "s${it.playlistId}/${it.id}" }) { s ->
                                    Column(Modifier.width(112.dp)) {
                                        PosterCard(s.name, s.cover, s.genre, false, onLongClick = { vodMenu = solapuri.streams.core.model.ContentKind.SERIES to Triple(s.playlistId, s.id, s.name) }) { vm.rememberSearch(); onOpenSeries(s) }
                                    }
                                }
                            }
                        }
                    }
                    item {
                        Text(
                            "Showing up to 40 results per section and playlist. Long-press for options. Locked categories are hidden until unlocked.",
                            style = MaterialTheme.typography.labelSmall,
                            color = extras.textMuted,
                            modifier = Modifier.padding(16.dp),
                        )
                    }
                }
            }
        }
        channelMenu?.let { c -> ChannelOptionsSheet(c, onWatch = { watch(c) }, onDismiss = { channelMenu = null }) }
        vodMenu?.let { (kind, item) -> VodOptionsSheet(item.first, item.second, item.third, kind, onDismiss = { vodMenu = null }) }
    }
}

/** The last searches, newest first: a tap searches again. */
@Composable
private fun SearchHistory(words: List<String>, onPick: (String) -> Unit, onClear: () -> Unit) {
    val extras = StreamsThemeExtras.current
    LazyColumn(contentPadding = PaddingValues(bottom = 24.dp)) {
        item {
            Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("Recent searches", style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
                StreamsTextButton("Clear", onClick = onClear)
            }
        }
        items(words, key = { it }) { word ->
            Row(
                Modifier.animateItem().fillMaxWidth().clickable { onPick(word) }.padding(horizontal = 16.dp, vertical = 14.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(solapuri.streams.core.designsystem.StreamsLineIcons.History, contentDescription = null, tint = extras.textSecondary, modifier = Modifier.size(20.dp))
                Spacer(Modifier.width(14.dp))
                Text(word, style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

/** One chip per playlist with results (search across playlists). */
@Composable
private fun PlaylistChips(playlists: List<solapuri.streams.core.model.Playlist>, selected: Long, onPick: (Long) -> Unit) {
    LazyRow(contentPadding = PaddingValues(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(bottom = 6.dp)) {
        items(playlists, key = { it.id }) { p ->
            androidx.compose.material3.FilterChip(selected = p.id == selected, onClick = { onPick(p.id) }, label = { Text(p.name) })
        }
    }
}
@Composable
internal fun SectionTitle(text: String) {
    Text(text, style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(start = 16.dp, top = 16.dp, bottom = 8.dp))
}
