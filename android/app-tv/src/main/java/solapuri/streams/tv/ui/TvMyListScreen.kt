package solapuri.streams.tv.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.tv.material3.Card
import androidx.tv.material3.CardDefaults
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import kotlinx.coroutines.delay
import solapuri.streams.core.designsystem.StreamsThemeExtras
import solapuri.streams.core.model.CategoryIds
import solapuri.streams.core.model.Channel
import solapuri.streams.core.model.ContentKind
import solapuri.streams.core.model.Movie
import solapuri.streams.core.model.PlaybackRequest
import solapuri.streams.core.model.Series
import solapuri.streams.core.player.Playback
import solapuri.streams.feature.catalog.MoviesViewModel
import solapuri.streams.feature.catalog.MyListViewModel
import solapuri.streams.feature.catalog.SeriesViewModel
import solapuri.streams.feature.catalog.Texts
import solapuri.streams.feature.catalog.graphViewModel

/**
 * My list: the channels, movies and shows the user added (long press › Add to My list), one row each. OK plays a
 * channel or opens a movie / show; long press gives the same options as everywhere else.
 */
@Composable
fun TvMyListScreen(onOpenMovie: (Movie) -> Unit, onOpenSeries: (Series) -> Unit) {
    val vm = graphViewModel { MyListViewModel(it) }
    val state by vm.state.collectAsStateWithLifecycle()
    val moviesVm = graphViewModel { MoviesViewModel(it) }
    val seriesVm = graphViewModel { SeriesViewModel(it) }
    val context = LocalContext.current
    val extras = StreamsThemeExtras.current
    var channelMenu by remember { mutableStateOf<Pair<Channel, Rect?>?>(null) }
    var movieMenu by remember { mutableStateOf<Pair<Movie, Rect?>?>(null) }
    var seriesMenu by remember { mutableStateOf<Pair<Series, Rect?>?>(null) }
    val first = remember { FocusRequester() }
    // Back from a movie or show: the poster it was opened from.
    var opened by rememberSaveable { mutableStateOf<String?>(null) }
    val openedFocus = remember { FocusRequester() }
    // Also after an item is taken off the list: the highlight stays on the page.
    LaunchedEffect(state.loading, state.channels.size, state.movies.size, state.series.size) {
        if (!state.loading && !state.isEmpty) {
            delay(250)
            if (opened == null || !runCatching { openedFocus.requestFocus() }.getOrDefault(false)) runCatching { first.requestFocus() }
        }
    }

    Column(Modifier.fillMaxSize().padding(start = 20.dp, top = 18.dp)) {
        Text("My list", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.ExtraBold)
        Spacer(Modifier.height(12.dp))
        when {
            state.loading -> Unit
            state.isEmpty -> TvEmpty("Your list is empty", "Long-press OK on a channel, movie or show and choose Add to My list.")
            else -> LazyColumn(contentPadding = PaddingValues(bottom = 32.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                if (state.channels.isNotEmpty()) {
                    item { Text("Channels", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold) }
                    item {
                        LazyRow(horizontalArrangement = Arrangement.spacedBy(10.dp), contentPadding = PaddingValues(vertical = 6.dp, horizontal = 2.dp)) {
                            items(state.channels, key = { "c" + it.id }) { c ->
                                val coords = remember { arrayOfNulls<LayoutCoordinates>(1) }
                                Card(
                                    onClick = { Playback.start(context, PlaybackRequest(c.playlistId, ContentKind.LIVE, c.id, contextId = CategoryIds.FAVORITES)) },
                                    onLongClick = { channelMenu = c to coords[0]?.takeIf { it.isAttached }?.boundsInWindow() },
                                    modifier = Modifier.width(128.dp).height(78.dp).onGloballyPositioned { coords[0] = it }
                                        .then(if (c.id == state.channels.first().id) Modifier.focusRequester(first) else Modifier),
                                    colors = CardDefaults.colors(containerColor = extras.surfaces.containerLow, focusedContainerColor = extras.surfaces.containerHigh),
                                    scale = CardDefaults.scale(focusedScale = 1.04f),
                                ) {
                                    Column(Modifier.padding(8.dp)) {
                                        TvLogo(c.logo, c.name, 30.dp)
                                        Spacer(Modifier.height(4.dp))
                                        Text(c.name, style = MaterialTheme.typography.labelMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    }
                                }
                            }
                        }
                    }
                }
                if (state.movies.isNotEmpty()) {
                    item { Text("Movies", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold) }
                    item {
                        LazyRow(horizontalArrangement = Arrangement.spacedBy(12.dp), contentPadding = PaddingValues(vertical = 6.dp, horizontal = 2.dp)) {
                            items(state.movies, key = { "m" + it.id }) { m ->
                                val coords = remember { arrayOfNulls<LayoutCoordinates>(1) }
                                TvPosterCard(
                                    m.name, m.poster, Texts.rating(m.rating), false,
                                    onClick = { opened = "m" + m.id; onOpenMovie(m) },
                                    onLongClick = { movieMenu = m to coords[0]?.takeIf { it.isAttached }?.boundsInWindow() },
                                    modifier = Modifier.width(96.dp).onGloballyPositioned { coords[0] = it }
                                        .then(if (opened == "m" + m.id) Modifier.focusRequester(openedFocus) else Modifier)
                                        .then(if (state.channels.isEmpty() && m.id == state.movies.first().id) Modifier.focusRequester(first) else Modifier),
                                )
                            }
                        }
                    }
                }
                if (state.series.isNotEmpty()) {
                    item { Text("Shows", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold) }
                    item {
                        LazyRow(horizontalArrangement = Arrangement.spacedBy(12.dp), contentPadding = PaddingValues(vertical = 6.dp, horizontal = 2.dp)) {
                            items(state.series, key = { "s" + it.id }) { s ->
                                val coords = remember { arrayOfNulls<LayoutCoordinates>(1) }
                                TvPosterCard(
                                    s.name, s.cover, s.genre, false,
                                    onClick = { opened = "s" + s.id; onOpenSeries(s) },
                                    onLongClick = { seriesMenu = s to coords[0]?.takeIf { it.isAttached }?.boundsInWindow() },
                                    modifier = Modifier.width(96.dp).onGloballyPositioned { coords[0] = it }
                                        .then(if (opened == "s" + s.id) Modifier.focusRequester(openedFocus) else Modifier)
                                        .then(if (state.channels.isEmpty() && state.movies.isEmpty() && s.id == state.series.first().id) Modifier.focusRequester(first) else Modifier),
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    channelMenu?.let { (c, anchor) ->
        ChannelOptionsMenu(c, anchor, onWatch = { Playback.start(context, PlaybackRequest(c.playlistId, ContentKind.LIVE, c.id, contextId = CategoryIds.FAVORITES)) }, onDismiss = { channelMenu = null })
    }
    movieMenu?.let { (m, anchor) ->
        VodOptionsMenu(m.playlistId, m.id, m.name, ContentKind.MOVIE, anchor, onDismiss = { movieMenu = null }) { media -> media.downloadMovie(m.playlistId, m.id) }
    }
    seriesMenu?.let { (s, anchor) ->
        VodOptionsMenu(s.playlistId, s.id, s.name, ContentKind.SERIES, anchor, onDismiss = { seriesMenu = null }) { media -> media.downloadSeries(s.playlistId, s.id) }
    }
}