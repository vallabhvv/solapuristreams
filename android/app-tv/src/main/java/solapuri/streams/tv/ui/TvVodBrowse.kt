package solapuri.streams.tv.ui

import android.view.KeyEvent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.expandHorizontally
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkHorizontally
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.paging.LoadState
import androidx.paging.compose.LazyPagingItems
import androidx.paging.compose.collectAsLazyPagingItems
import androidx.paging.compose.itemKey
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.FavoriteBorder
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.Icons
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.foundation.lazy.layout.LazyLayoutCacheWindow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.collectLatest
import solapuri.streams.core.designsystem.PosterHandoff
import solapuri.streams.core.designsystem.StreamsThemeExtras
import solapuri.streams.core.model.Movie
import solapuri.streams.core.model.MovieDetails
import solapuri.streams.core.model.Series
import solapuri.streams.feature.catalog.BrowseViewModel
import solapuri.streams.feature.catalog.LocalAppGraph
import solapuri.streams.feature.catalog.MoviesViewModel
import solapuri.streams.feature.catalog.PinDialog
import solapuri.streams.feature.catalog.SeriesViewModel
import solapuri.streams.feature.catalog.Texts

/** The details area follows the focused poster this long after the last key press, and never while the posters scroll. */
private const val VOD_DETAILS_SETTLE_MS = 150L

/** What the details area shows for the focused poster. */
private data class VodInfo(
    val title: String,
    val meta: String?,
    val cast: String? = null,
    val director: String? = null,
    val plot: String? = null,
    val backdrop: String? = null,
)

/** Movies: groups list, then the group's posters in one row with the focused movie's details above. */
@Composable
fun TvMovieBrowse(vm: MoviesViewModel, onOpen: (Movie) -> Unit) {
    val paged = vm.items.collectAsLazyPagingItems()
    val graph = LocalAppGraph.current
    val info = remember { mutableStateOf<VodInfo?>(null) }
    val focusedMovie = remember { mutableStateOf<Movie?>(null) }
    // Details already fetched in this visit show at once when the poster is focused again.
    val cache = remember { HashMap<String, MovieDetails>() }
    // Details (plot, cast, backdrop) come from the provider: fetched once the highlight settles briefly.
    LaunchedEffect(focusedMovie.value?.id) {
        val m = focusedMovie.value ?: return@LaunchedEffect
        val d: MovieDetails = cache[m.id] ?: run {
            info.value = VodInfo(m.name, Texts.rating(m.rating))
            delay(160)
            runCatching { graph.catalog.movieDetails(m.playlistId, m.id) }.getOrNull()?.also { cache[m.id] = it }
        } ?: return@LaunchedEffect
        info.value = VodInfo(
            title = m.name,
            meta = listOfNotNull(d.releaseDate?.take(4), Texts.duration(d.durationSecs), Texts.rating(m.rating), d.genre).joinToString("  ·  ").ifEmpty { null },
            cast = d.cast,
            director = d.director,
            plot = d.plot,
            backdrop = d.backdrop ?: m.poster,
        )
    }
    var menu by remember { mutableStateOf<Pair<Movie, androidx.compose.ui.geometry.Rect?>?>(null) }
    TvVodBrowse(vm, paged, info, posterUrl = { it.poster }) { index, focus, decodeSize, badges ->
        val m = paged[index]
        TvPosterTile(
            title = m?.name ?: "",
            image = m?.poster,
            badge = m?.rating?.takeIf { it > 0 }?.let { String.format(java.util.Locale.US, "%.1f", it) },
            badges = badges,
            decodeSize = decodeSize,
            modifier = focus,
            onFocus = { if (m != null) focusedMovie.value = m },
            onClick = { if (m != null) onOpen(m) },
            onLongClick = { bounds -> if (m != null) menu = m to bounds },
        )
    }
    val group by vm.selectedCategory.collectAsStateWithLifecycle()
    menu?.let { (m, anchor) ->
        VodOptionsMenu(m.playlistId, m.id, m.name, solapuri.streams.core.model.ContentKind.MOVIE, anchor, onDismiss = { menu = null }, continueWatching = group == solapuri.streams.core.model.CategoryIds.RECENT) { media ->
            media.downloadMovie(m.playlistId, m.id)
        }
    }
}

/** Shows: same layout; the details come from the playlist (no extra request). */
@Composable
fun TvSeriesBrowse(vm: SeriesViewModel, onOpen: (Series) -> Unit) {
    val paged = vm.items.collectAsLazyPagingItems()
    val info = remember { mutableStateOf<VodInfo?>(null) }
    var menu by remember { mutableStateOf<Pair<Series, androidx.compose.ui.geometry.Rect?>?>(null) }
    TvVodBrowse(vm, paged, info, posterUrl = { it.cover }) { index, focus, decodeSize, badges ->
        val s = paged[index]
        TvPosterTile(
            title = s?.name ?: "",
            image = s?.cover,
            badge = s?.rating?.takeIf { it > 0 }?.let { String.format(java.util.Locale.US, "%.1f", it) },
            badges = badges,
            decodeSize = decodeSize,
            modifier = focus,
            onFocus = {
                if (s != null) {
                    info.value = VodInfo(
                        title = s.name,
                        meta = listOfNotNull(s.releaseDate?.take(4), Texts.rating(s.rating), s.genre).joinToString("  ·  ").ifEmpty { null },
                        plot = s.plot,
                        backdrop = s.cover,
                    )
                }
            },
            onClick = { if (s != null) onOpen(s) },
            onLongClick = { bounds -> if (s != null) menu = s to bounds },
        )
    }
    val group by vm.selectedCategory.collectAsStateWithLifecycle()
    menu?.let { (s, anchor) ->
        VodOptionsMenu(s.playlistId, s.id, s.name, solapuri.streams.core.model.ContentKind.SERIES, anchor, onDismiss = { menu = null }, continueWatching = group == solapuri.streams.core.model.CategoryIds.RECENT) { media ->
            media.downloadSeries(s.playlistId, s.id)
        }
    }
}

/**
 * Long press on a movie or show: a compact menu beside the poster with favourites, My list, a reminder to watch it
 * later and Download (a show downloads all its episodes, one after another).
 */
@Composable
internal fun VodOptionsMenu(
    playlistId: Long,
    id: String,
    title: String,
    kind: solapuri.streams.core.model.ContentKind,
    anchor: androidx.compose.ui.geometry.Rect?,
    onDismiss: () -> Unit,
    /** The item is shown in "Continue watching": adds "Remove from Continue watching". */
    continueWatching: Boolean = false,
    download: (solapuri.streams.feature.catalog.MediaViewModel) -> Unit,
) {
    val context = androidx.compose.ui.platform.LocalContext.current
    // The item's own playlist (search and All favourites show items of every playlist).
    val graph = LocalAppGraph.current
    val favourites by remember(playlistId, kind) { graph.catalog.favoriteIds(playlistId, kind) }.collectAsStateWithLifecycle(emptySet())
    val list by remember(playlistId, kind) { graph.catalog.listIds(playlistId, kind) }.collectAsStateWithLifecycle(emptySet())
    val media = solapuri.streams.feature.catalog.graphViewModel(key = "media") { solapuri.streams.feature.catalog.MediaViewModel(it) }
    val saveWithPermission = rememberTvSavePermissions()
    var remind by remember { mutableStateOf(false) }
    val toast = { text: String -> android.widget.Toast.makeText(context, text, android.widget.Toast.LENGTH_SHORT).show() }
    if (!remind) {
        TvOptionsMenu(
            title = title,
            subtitle = if (kind == solapuri.streams.core.model.ContentKind.MOVIE) "Movie" else "Show",
            anchor = anchor,
            onDismiss = onDismiss,
            items = listOfNotNull(
                TvMenuItem(if (id in favourites) "Remove from favourites" else "Add to favourites", if (id in favourites) Icons.Filled.Favorite else Icons.Filled.FavoriteBorder) {
                    graph.appScope.launch { graph.catalog.toggleFavorite(playlistId, kind, id) }
                    toast(if (id in favourites) "Removed from favourites" else "Added to favourites")
                },
                TvMenuItem(if (id in list) "Remove from My list" else "Add to My list", Icons.AutoMirrored.Filled.List) {
                    graph.appScope.launch { graph.catalog.toggleList(playlistId, kind, id) }
                    toast(if (id in list) "Removed from My list" else "Added to My list")
                },
                TvMenuItem("Set reminder", Icons.Filled.Notifications, keepOpen = true) { remind = true },
                TvMenuItem(if (kind == solapuri.streams.core.model.ContentKind.MOVIE) "Download" else "Download all episodes", solapuri.streams.core.designsystem.StreamsIcons.Download) {
                    saveWithPermission { download(media) }
                },
                if (continueWatching) {
                    TvMenuItem("Remove from Continue watching", solapuri.streams.core.designsystem.StreamsIcons.Delete) {
                        graph.appScope.launch { graph.catalog.removeFromContinue(playlistId, kind, id) }
                        toast("Removed from Continue watching")
                    }
                } else {
                    null
                },
            ),
        )
    } else {
        // Remind me to watch it later: a pop-up then offers to play it.
        TvOptionsMenu(
            title = "Remind me to watch",
            subtitle = title,
            anchor = anchor,
            onDismiss = onDismiss,
            items = listOf(15, 30, 60, 120, 180, 360).map { minutes ->
                val label = if (minutes < 60) "In $minutes minutes" else "In ${minutes / 60} hour" + if (minutes >= 120) "s" else ""
                TvMenuItem(label, Icons.Filled.Notifications) {
                    graph.appScope.launch { graph.reminders.set(playlistId, "${kind.name}:$id", if (kind == solapuri.streams.core.model.ContentKind.MOVIE) "Movies" else "Shows", title, System.currentTimeMillis() + minutes * 60_000L, 0) }
                    val at = android.text.format.DateFormat.getTimeFormat(context).format(java.util.Date(System.currentTimeMillis() + minutes * 60_000L))
                    toast("Reminder set for $at")
                }
            },
        )
    }
}

/**
 * Shared Movies / Shows layout: the groups list (moving onto a group loads it); Right or OK moves into the poster
 * row and hides the list (Back brings it back). Above the row: backdrop and details of the focused poster.
 */
@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable
private fun <T : Any> TvVodBrowse(
    vm: BrowseViewModel<T>,
    paged: LazyPagingItems<T>,
    info: MutableState<VodInfo?>,
    posterUrl: (T) -> String?,
    tile: @Composable (index: Int, focus: Modifier, decodeSize: androidx.compose.ui.unit.IntSize, badges: TextMeasurer) -> Unit,
) {
    val categories by vm.categories.collectAsStateWithLifecycle()
    val selected by vm.selectedCategory.collectAsStateWithLifecycle()
    val groupsVm = solapuri.streams.feature.catalog.graphViewModel(key = "tv-groups-${vm.kind.name}") { solapuri.streams.feature.catalog.PlaylistGroupsViewModel(it, vm.kind) }
    val allGroups by groupsVm.playlists.collectAsStateWithLifecycle()
    val activePlaylistId by vm.activePlaylistId.collectAsStateWithLifecycle()
    val locked by vm.selectedIsLocked.collectAsStateWithLifecycle()
    var entered by rememberSaveable { mutableStateOf(false) }
    var askPin by remember { mutableStateOf(false) }
    val groupFocus = remember { FocusRequester() }
    val rowFocus = remember { FocusRequester() }
    val scope = rememberCoroutineScope()
    val groupJob = remember { arrayOfNulls<Job>(1) }
    val position = rememberSaveable(selected, saver = androidx.compose.runtime.saveable.Saver({ it.intValue }, { mutableIntStateOf(it) })) { mutableIntStateOf(0) }
    // The poster that takes the highlight when the posters are entered: the one it left.
    var entry by remember(selected) { mutableIntStateOf(position.intValue) }
    var total by remember(selected) { mutableIntStateOf(0) }
    LaunchedEffect(selected, paged.itemCount) { total = vm.total() }
    val toGroups = { entry = position.intValue; entered = false }
    val tileDecodeSize = posterDecodeSize()
    val extras = StreamsThemeExtras.current

    // One row above and below stays composed, so a row does not have to be built in the middle of the scroll to it.
    val gridState = rememberSaveable(selected, saver = GridPlace) { posterGrid(0, 0) }
    // Laying out the plot and a new backdrop while the posters scroll made slow TV sticks stutter.
    val shown = remember { mutableStateOf(info.value) }
    LaunchedEffect(info, gridState) {
        androidx.compose.runtime.snapshotFlow { info.value }.collectLatest { value ->
            if (shown.value != null) {
                delay(VOD_DETAILS_SETTLE_MS)
                androidx.compose.runtime.snapshotFlow { gridState.isScrollInProgress }.first { !it }
            }
            shown.value = value
        }
    }
    val badges = rememberTextMeasurer(cacheSize = 64)

    androidx.activity.compose.BackHandler(enabled = entered) { toGroups() }
    // The groups stay, and keep the focus, until the posters can take it: a group chosen a moment ago still shows the
    // ones of the group before, and the focus went with them (to the menu).
    var inPosters by remember { mutableStateOf(entered) }
    LaunchedEffect(entered) {
        if (!entered) {
            inPosters = false
            delay(80)
            runCatching { groupFocus.requestFocus() }
            return@LaunchedEffect
        }
        if (locked) { entered = false; askPin = true; return@LaunchedEffect }
        var ready = false
        repeat(80) {
            delay(60)
            val now = paged.itemCount > 0 && paged.loadState.refresh is LoadState.NotLoading
            if (now && ready && runCatching { rowFocus.requestFocus() }.getOrDefault(false)) { inPosters = true; return@LaunchedEffect }
            ready = now
        }
        entered = false // nothing in this group: still in the list
    }

    // A title taken off the list (Continue watching, Favourites) had the highlight: the next one gets it, not the menu.
    val inGrid = remember { booleanArrayOf(false) }
    val counted = remember(selected) { intArrayOf(0) }
    LaunchedEffect(selected, paged.itemCount) {
        val fewer = paged.itemCount < counted[0]
        counted[0] = paged.itemCount
        if (!fewer || !entered || !inPosters) return@LaunchedEffect
        delay(120)
        if (inGrid[0]) return@LaunchedEffect
        if (paged.itemCount == 0) { toGroups(); return@LaunchedEffect }
        entry = position.intValue.coerceAtMost(paged.itemCount - 1)
        delay(60)
        runCatching { rowFocus.requestFocus() }
    }

    Row(Modifier.fillMaxSize()) {
        AnimatedVisibility(visible = !entered || !inPosters, enter = expandHorizontally() + fadeIn(), exit = shrinkHorizontally() + fadeOut()) {
            // Every playlist: "All favourites", then each playlist's groups (OK on its name expands it).
            TvPlaylistGroupList(
                playlists = allGroups,
                activePlaylistId = activePlaylistId,
                selected = selected,
                focus = groupFocus,
                onFocusGroup = { pid, id ->
                    groupJob[0]?.cancel()
                    groupJob[0] = scope.launch {
                        delay(320) // longer than the gap between key presses: groups passed on the way are not loaded
                        vm.selectIn(pid, id)
                    }
                },
                onOpen = { pid, id ->
                    vm.selectIn(pid, id)
                    entered = true
                },
            )
        }
        BoxWithConstraints(Modifier.weight(1f).fillMaxHeight()) {
            // Details of the focused title on top; below it a grid of posters scrolling vertically.
            val detailsHeight = maxHeight * 0.36f
            Column(Modifier.fillMaxSize()) {
                // An empty group has no title to describe (the last one of the group before stayed).
                val nothing = remember { mutableStateOf<VodInfo?>(null) }
                VodDetails(if (paged.itemCount == 0 && paged.loadState.refresh is LoadState.NotLoading) nothing else shown, Modifier.fillMaxWidth().height(detailsHeight).graphicsLayer())
                Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 24.dp, top = 8.dp, bottom = 6.dp)) {
                    Text(if (selected == solapuri.streams.core.model.CategoryIds.ALL_FAVORITES) "All favourites" else categories.firstOrNull { it.id == selected }?.name ?: "", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f), maxLines = 1)
                    if (paged.itemCount > 0) PositionBadge(position, maxOf(total, paged.itemCount))
                }
                when {
                    locked -> TvLocked(onUnlock = { askPin = true })
                    paged.itemCount == 0 && paged.loadState.refresh !is LoadState.Loading -> Text("Nothing in this group", color = extras.textMuted, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(start = 16.dp))
                    else -> {
                        solapuri.streams.core.player.PrefetchPosters(gridState, paged.itemCount, tileDecodeSize) { i -> paged.itemSnapshotList.getOrNull(i)?.let(posterUrl) }
                        LazyVerticalGrid(
                            columns = GridCells.Adaptive(96.dp),
                            state = gridState,
                            modifier = Modifier.fillMaxSize()
                                // From a playlist's name Right gets here without opening a group.
                                .onFocusChanged { inGrid[0] = it.hasFocus; if (it.hasFocus) entered = true }
                                // Menu, groups, posters: Left on the first poster of a row goes one step back, to the groups.
                                .onKeyEvent { e ->
                                    val k = e.nativeKeyEvent
                                    val first = k.keyCode == KeyEvent.KEYCODE_DPAD_LEFT && k.action == KeyEvent.ACTION_DOWN &&
                                        gridState.layoutInfo.visibleItemsInfo.any { it.index == position.intValue && it.column == 0 }
                                    if (first && k.repeatCount == 0) toGroups()
                                    first
                                },
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                            verticalArrangement = Arrangement.spacedBy(12.dp),
                            contentPadding = PaddingValues(start = 16.dp, end = 24.dp, top = 4.dp, bottom = 24.dp),
                        ) {
                            items(
                                count = paged.itemCount,
                                key = paged.itemKey { (it as? Movie)?.id ?: (it as? Series)?.id ?: it.hashCode() },
                                contentType = { "poster" },
                            ) { index ->
                                val focus = Modifier
                                    .then(if (index == entry) Modifier.focusRequester(rowFocus) else Modifier)
                                    .onFocusChanged { if (it.isFocused) position.intValue = index }
                                tile(index, focus, tileDecodeSize, badges)
                            }
                        }
                    }
                }
            }
        }
    }
    if (askPin) PinDialog(title = "Parental control", onDismiss = { askPin = false }, onSubmit = { vm.unlock(it) })
}

@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
private fun posterGrid(index: Int, offset: Int) = LazyGridState(LazyLayoutCacheWindow(ahead = 170.dp, behind = 170.dp), index, offset)

/** Keeps the place in the posters while a movie or show is open. */
private val GridPlace = androidx.compose.runtime.saveable.listSaver<LazyGridState, Int>(
    save = { listOf(it.firstVisibleItemIndex, it.firstVisibleItemScrollOffset) },
    restore = { posterGrid(it[0], it[1]) },
)

@Composable
private fun PositionBadge(position: androidx.compose.runtime.State<Int>, total: Int) {
    Text("${position.value + 1} / $total", style = MaterialTheme.typography.labelMedium, color = StreamsThemeExtras.current.textMuted)
}

@Composable
private fun VodDetails(info: MutableState<VodInfo?>, modifier: Modifier) {
    val extras = StreamsThemeExtras.current
    // The area keeps its height while nothing is focused, so the group title and grid below never jump or clip.
    val i = info.value ?: run { Box(modifier); return }
    val backdropSize = remember { androidx.compose.ui.unit.IntSize(640, 360) }
    Box(modifier) {
        // Backdrop on the right, fading into the background on the left and bottom.
        Box(Modifier.align(Alignment.TopEnd).fillMaxHeight().fillMaxWidth(0.62f)) {
            TvArtwork(i.backdrop, i.title, Modifier.fillMaxSize(), backdrop = true, decodeSize = backdropSize)
            // Only as large as each fade: see-through pixels cost a slow TV stick as much as visible ones.
            Box(Modifier.fillMaxHeight().fillMaxWidth(0.45f).background(Brush.horizontalGradient(listOf(extras.surfaces.background, Color.Transparent))))
            Box(Modifier.align(Alignment.BottomCenter).fillMaxWidth().fillMaxHeight(0.45f).background(Brush.verticalGradient(listOf(Color.Transparent, extras.surfaces.background))))
        }
        Column(Modifier.fillMaxWidth(0.5f).padding(start = 18.dp, top = 22.dp)) {
            Text(i.title, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis)
            i.meta?.let {
                Spacer(Modifier.height(6.dp))
                Text(it, style = MaterialTheme.typography.labelMedium, color = extras.textSecondary, maxLines = 1)
            }
            i.cast?.let {
                Spacer(Modifier.height(8.dp))
                Text("Cast  $it", style = MaterialTheme.typography.labelMedium, color = extras.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            i.director?.let { Text("Director  $it", style = MaterialTheme.typography.labelMedium, color = extras.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis) }
            i.plot?.let {
                Spacer(Modifier.height(8.dp))
                Text(it, style = MaterialTheme.typography.bodySmall, color = extras.textSecondary, maxLines = 4, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

/** Posters are decoded at one size (tiles and the prefetch alike), so a prefetched poster is not decoded again. */
@Composable
private fun posterDecodeSize(): androidx.compose.ui.unit.IntSize {
    val density = androidx.compose.ui.platform.LocalDensity.current
    return remember(density) { with(density) { androidx.compose.ui.unit.IntSize(112.dp.roundToPx(), 140.dp.roundToPx()) } }
}

/** Light poster tile: image, title under it, light border when focused; OK opens, held OK = favourite. */
@Composable
private fun TvPosterTile(
    title: String,
    image: String?,
    badge: String?,
    badges: TextMeasurer,
    decodeSize: androidx.compose.ui.unit.IntSize,
    modifier: Modifier,
    onFocus: () -> Unit,
    onClick: () -> Unit,
    onLongClick: (androidx.compose.ui.geometry.Rect?) -> Unit,
) {
    val extras = StreamsThemeExtras.current
    val badgeStyle = MaterialTheme.typography.labelSmall.copy(color = solapuri.streams.core.designsystem.StreamsPalette.onPrimary)
    var focused by remember { mutableStateOf(false) }
    val longFired = remember { booleanArrayOf(false) }
    val coords = remember { arrayOfNulls<androidx.compose.ui.layout.LayoutCoordinates>(1) }
    val picture = remember { arrayOfNulls<androidx.compose.ui.layout.LayoutCoordinates>(1) }
    Column(
        modifier
            .fillMaxWidth()
            .graphicsLayer() // scrolling moves the drawn tile instead of drawing it again
            .onPlaced { coords[0] = it }
            .onFocusChanged {
                focused = it.isFocused
                if (it.isFocused) onFocus()
            }
            .onKeyEvent { e ->
                val k = e.nativeKeyEvent
                if (k.keyCode != KeyEvent.KEYCODE_DPAD_CENTER && k.keyCode != KeyEvent.KEYCODE_ENTER) return@onKeyEvent false
                // A new press starts clean (the release of a long press goes to the menu that opened).
                if (k.action == KeyEvent.ACTION_DOWN && k.repeatCount == 0) longFired[0] = false
                if (k.action == KeyEvent.ACTION_DOWN && k.repeatCount > 0 && !longFired[0]) {
                    longFired[0] = true
                    onLongClick(coords[0]?.takeIf { it.isAttached }?.boundsInWindow())
                } else if (k.action == KeyEvent.ACTION_UP) {
                    if (!longFired[0]) {
                        PosterHandoff.leave(picture[0]?.takeIf { it.isAttached }?.boundsInWindow())
                        onClick()
                    }
                    longFired[0] = false
                }
                true
            }
            .focusable(),
    ) {
        Box(
            Modifier
                .onPlaced { picture[0] = it }
                .fillMaxWidth()
                .height(140.dp)
                .clip(RoundedCornerShape(5.dp))
                .drawWithContent {
                    drawContent()
                    // The rating, drawn straight onto the picture (a Text of its own on every poster is slow to build).
                    if (badge != null) {
                        val text = badges.measure(badge, badgeStyle)
                        val pad = 4.dp.toPx()
                        val line = 1.dp.toPx()
                        val box = Size(text.size.width + 2 * pad, text.size.height + 2 * line)
                        val at = Offset(pad, size.height - pad - box.height)
                        drawRoundRect(solapuri.streams.core.designsystem.StreamsPalette.primary, at, box, CornerRadius(3.dp.toPx()))
                        drawText(text, topLeft = at + Offset(pad, line))
                    }
                }
                .then(if (focused) Modifier.border(2.dp, TvFocusFill, RoundedCornerShape(5.dp)) else Modifier),
        ) {
            TvArtwork(image, title, Modifier.fillMaxSize(), decodeSize = decodeSize)
        }
        Spacer(Modifier.height(4.dp))
        Text(title, style = MaterialTheme.typography.labelSmall, color = if (focused) Color.White else extras.textSecondary, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.tvTitleMarquee(focused))
    }
}
