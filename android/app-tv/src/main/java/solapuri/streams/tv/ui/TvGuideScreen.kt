package solapuri.streams.tv.ui

import android.text.format.DateFormat
import android.view.KeyEvent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.expandHorizontally
import androidx.compose.animation.shrinkHorizontally
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.animateScrollBy
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.FavoriteBorder
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.Icons
import solapuri.streams.core.designsystem.StreamsIcons
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull
import solapuri.streams.core.designsystem.StreamsThemeExtras
import solapuri.streams.core.model.CategoryIds
import solapuri.streams.core.model.Channel
import solapuri.streams.core.model.ContentKind
import solapuri.streams.core.model.PlaybackRequest
import solapuri.streams.core.model.Programme
import solapuri.streams.core.player.Playback
import solapuri.streams.feature.catalog.GuideAction
import solapuri.streams.feature.catalog.GuideCell
import solapuri.streams.feature.catalog.GuideRow
import solapuri.streams.feature.catalog.GuideRows
import solapuri.streams.feature.catalog.guideCells
import solapuri.streams.feature.catalog.GuideViewModel
import solapuri.streams.feature.catalog.LocalAppGraph
import solapuri.streams.feature.catalog.PlaylistGroupsViewModel
import solapuri.streams.core.data.GuideKeyAction
import solapuri.streams.core.data.RemoteKey
import solapuri.streams.core.data.RemoteMap
import solapuri.streams.core.data.heldStep
import solapuri.streams.feature.catalog.LiveViewModel
import solapuri.streams.feature.catalog.MediaViewModel
import solapuri.streams.feature.catalog.PinDialog
import solapuri.streams.feature.catalog.graphViewModel
import java.util.Date

/**
 * TV guide (see analysis/tv-interface-spec.md): live preview and the focused programme's details on top, the guide
 * below. OK on a live programme plays it full screen, on a past one plays catch-up; a long press offers
 * Watch / Record / Catch-up / My list. Back, or Left at the start of the timeline, slides in the menu and the groups
 * list over the guide; moving onto a group shows its channels at once. Number keys open that channel.
 *
 * Kept cheap for slow TV boxes: a D-pad move only redraws the two cells involved and the details panel.
 */
@Composable
fun TvGuideScreen(
    section: TvSection,
    playlistName: String,
    onSelectSection: (TvSection) -> Unit,
    onBackAtMenu: () -> Unit,
    /** False while Settings is open over the guide: the guide keeps playing but takes no focus or Back. */
    active: Boolean = true,
) {
    val vm = graphViewModel(key = "tv-guide") { GuideViewModel(it) }
    val liveVm = graphViewModel(key = "tv-guide-preview") { LiveViewModel(it) }
    val state by vm.state.collectAsStateWithLifecycle()
    val categories by vm.categories.collectAsStateWithLifecycle()
    val groupsVm = graphViewModel(key = "tv-guide-groups") { PlaylistGroupsViewModel(it, ContentKind.LIVE) }
    val allGroups by groupsVm.playlists.collectAsStateWithLifecycle()
    val activePlaylistId by vm.activePlaylistId.collectAsStateWithLifecycle()
    val selected by vm.selectedCategory.collectAsStateWithLifecycle()
    val nowKey by vm.scrollToNowRequests.collectAsStateWithLifecycle()
    val previewState = liveVm.preview.collectAsStateWithLifecycle()
    val playingId by remember { derivedStateOf { previewState.value.channel?.id } }
    val extras = StreamsThemeExtras.current
    val context = LocalContext.current
    val timeFormat = remember { DateFormat.getTimeFormat(context) }
    val scope = rememberCoroutineScope()

    // Back steps: guide -> groups beside the menu icons (1) -> menu opened, focus on it (2) -> "press back again to close".
    var menuLevel by rememberSaveable { mutableStateOf(0) }
    val menuOpen = menuLevel > 0
    val railFocus = remember { FocusRequester() }
    val focusInfo = remember { mutableStateOf<Pair<Channel, Programme?>?>(null) }
    var menuFor by remember { mutableStateOf<Pair<Channel, Programme?>?>(null) }
    var askPin by remember { mutableStateOf(false) }
    var digits by remember { mutableStateOf("") }
    var digitJob by remember { mutableStateOf<Job?>(null) }
    // Moving through the groups changes the guide once the highlight settles (not on every step).
    val groupJob = remember { arrayOfNulls<Job>(1) }
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    val groupFocus = remember { FocusRequester() }
    val graph = LocalAppGraph.current
    val options by graph.options.options.collectAsStateWithLifecycle()
    val look = remember(options) { GuideLook.from(options) }
    val density = androidx.compose.ui.platform.LocalDensity.current
    val timeline = remember(state.windowStart, state.windowEnd, density) { TvTimeline(state.windowStart, state.windowEnd, with(density) { 2.8.dp.toPx() }) }
    val timelineRef = remember { arrayOfNulls<TvTimeline>(1) }
    timelineRef[0] = timeline

    // The guide has one highlight, [selection]: on a channel's name or on one of its programmes. The whole grid is one
    // focusable element, so a step only moves the highlight (no focus search, no waiting for rows to be laid out).
    // Up/Down keep the time position: the programme in the next row that is on at the same time (the live one while
    // browsing now), not whichever block happens to be nearest. [anchor] is that time (-1 = now).
    val anchor = remember { longArrayOf(-1L) }
    val guidePress = remember { solapuri.streams.core.data.RemotePress() }
    val selection = remember { mutableStateOf<GuideSelection?>(null) }
    val gridFocus = remember { FocusRequester() }
    val gridFocused = remember { mutableStateOf(false) }
    // Where each row's programmes are on screen (the options menu pops out beside the highlighted one).
    val rowStrips = remember { HashMap<String, androidx.compose.ui.layout.LayoutCoordinates>() }
    // What the details panel shows (follows [focusInfo], held back while a key repeats).
    val detailsInfo = remember { mutableStateOf<Pair<Channel, Programme?>?>(null) }
    val detailsJob = remember { arrayOfNulls<Job>(1) }
    val lastSelect = remember { longArrayOf(0L) }

    // Long press › Manage favourites: a star beside every channel, OK adds or removes it, Back finishes.
    var favMode by remember { mutableStateOf(false) }
    val favourites by liveVm.favoriteIds.collectAsStateWithLifecycle()
    // Long press › Reorder channels: the picked channel moves with Up/Down (hold Left / Right: to the top / bottom); OK
    // (or Back) drops it and saves.
    var reorderRows by remember { mutableStateOf<GuideRows?>(null) }
    var movingKey by remember { mutableStateOf<String?>(null) }
    val listState = androidx.compose.foundation.lazy.rememberLazyListState()
    val rows = reorderRows ?: state.rows
    // The newest rows, for work that started before they arrived.
    val currentRows: () -> GuideRows = { reorderRows ?: vm.state.value.rows }
    val currentIndex: () -> Int = { currentRows().indexOfKey(selection.value?.key) }
    val currentRow: () -> GuideRow? = { currentRows().getOrNull(currentIndex()) }
    val cellsOf: (GuideRow) -> List<GuideCell> = { row -> currentRows().let { guideCells(row.programmes, it.windowStart, it.windowEnd) } }
    val currentCell: (GuideRow) -> GuideCell? = { row -> cellsOf(row).firstOrNull { it.startMs == selection.value?.start } }

    // Highlights [cell] of [row], or the row's channel name (the details then show [cell], its programme on air).
    val highlightedRow = remember { arrayOfNulls<GuideRow>(1) }
    val select: (GuideRow, GuideCell, Boolean) -> Unit = { row, cell, onName ->
        highlightedRow[0] = row
        selection.value = GuideSelection(row.key, cell.startMs, cell.endMs, onName)
        val info = row.channel to cell.programme
        focusInfo.value = info
        // The details panel follows at once, or once a held key stops (no text layout on every step).
        val t = android.os.SystemClock.uptimeMillis()
        val burst = t - lastSelect[0] < DETAILS_SETTLE_MS
        lastSelect[0] = t
        detailsJob[0]?.cancel()
        if (burst) detailsJob[0] = scope.launch { delay(DETAILS_SETTLE_MS); detailsInfo.value = info } else detailsInfo.value = info
        scope.launch { timelineRef[0]?.show(cell.startMs, cell.endMs, look.animated) }
    }
    // Highlights row [index] at the time position, on its name or on its programme.
    val highlight: (Int, Boolean) -> Unit = { index, onName ->
        currentRows().getOrNull(index)?.let { row ->
            val t = if (anchor[0] < 0) System.currentTimeMillis() else anchor[0]
            val cells = cellsOf(row)
            (cells.firstOrNull { t >= it.startMs && t < it.endMs } ?: if (t < (cells.firstOrNull()?.startMs ?: 0L)) cells.firstOrNull() else cells.lastOrNull())
                ?.let { select(row, it, onName) }
        }
    }

    // Up/Down held down (the list then jumps a row at a time instead of gliding).
    val holding = remember { booleanArrayOf(false) }
    val rowPx = with(density) { GUIDE_ROW_HEIGHT.roundToPx() }
    // Moves the list just enough to show row [index]: gliding (Settings › Appearance › TV guide › Animated channels
    // scrolling), or at once ([jump]). All rows have the same height, so this is arithmetic at any distance.
    val showRow: (Int, Boolean) -> Unit = { index, jump ->
        val info = listState.layoutInfo
        val height = info.viewportEndOffset - info.viewportStartOffset - info.afterContentPadding
        val from = listState.firstVisibleItemIndex * rowPx + listState.firstVisibleItemScrollOffset
        val to = when {
            index * rowPx < from -> index * rowPx
            (index + 1) * rowPx > from + height -> ((index + 1) * rowPx - height).coerceAtLeast(0)
            else -> from
        }
        when {
            jump || kotlin.math.abs(to - from) > 2 * height -> listState.requestScrollToItem(to / rowPx, to % rowPx)
            to != from -> scope.launch { listState.animateScrollBy((to - from).toFloat()) }
        }
    }
    val moveHighlight: (Int) -> Unit = { step ->
        val list = currentRows()
        val from = currentIndex()
        val to = (from + step).coerceIn(0, (list.size - 1).coerceAtLeast(0))
        if (to != from) {
            highlight(to, selection.value?.onName != false)
            showRow(to, holding[0] || !look.animated)
        }
    }
    // Goes to row [index], however far: its details are read first, so no empty rows show.
    val jumping = remember { booleanArrayOf(false) }
    val goTo: (Int) -> Unit = { index ->
        if (!jumping[0]) scope.launch {
            jumping[0] = true
            try { vm.readAround(currentRows(), index) } finally { jumping[0] = false }
            highlight(index, selection.value?.onName != false)
            showRow(index, true)
        }
    }

    // The channel to open the next group at (Back from full screen); otherwise a group opens at its first channel.
    val openAt = remember { arrayOfNulls<Pair<Long, String>>(1) }
    val enterGroup: () -> Unit = {
        val list = currentRows()
        val index = openAt[0]?.let { (playlist, channel) -> list.indexOfKey(list.keyOf(playlist, channel)) }?.coerceAtLeast(0) ?: 0
        openAt[0] = null
        anchor[0] = -1L
        highlight(index, true)
        listState.requestScrollToItem((index - 2).coerceAtLeast(0))
    }
    // Rows arrived: another group is entered; the same group again (guide updated, other hours, order saved) keeps the
    // highlight. Before the frame is laid out, so the list never shows the old position in a new group.
    val shownGroup = remember { arrayOfNulls<Pair<Long?, String?>>(1) }
    DisposableEffect(state.rows) {
        val group = state.playlistId to state.category
        if (state.rows.isNotEmpty() && shownGroup[0] != group) {
            shownGroup[0] = group
            movingKey = null
            reorderRows = null
            enterGroup()
        } else if (movingKey == null && reorderRows?.let { it.size != state.rows.size || it.sameOrder(state.rows) } == true) {
            reorderRows = null // the saved order has arrived: the guide's own rows again
        }
        onDispose { }
    }
    // The highlighted row's details arrived or changed, or its programme on air ended: highlight and details follow.
    LaunchedEffect(Unit) {
        snapshotFlow { (reorderRows ?: state.rows).let { it.getOrNull(it.indexOfKey(selection.value?.key)) } }
            .collect { row -> if (row != null && row !== highlightedRow[0]) highlight(currentIndex(), selection.value?.onName != false) }
    }
    LaunchedEffect(now) { if (selection.value?.onName == true) highlight(currentIndex(), true) }

    val dropChannel: () -> Unit = {
        reorderRows?.let { vm.saveChannelOrder(it.ids) }
        movingKey = null
    }
    val moveChannel: (Int) -> Unit = move@{ step ->
        val list = currentRows()
        val from = list.indexOfKey(movingKey)
        val to = (from + step).coerceIn(0, (list.size - 1).coerceAtLeast(0))
        if (from < 0 || to == from) return@move
        reorderRows = list.moved(from, to)
        // Always set the position: the list would otherwise follow its first row, which may be the one that moved.
        showRow(to, true)
    }
    // Long press › Set reminder: the programme waiting for a "minutes before" choice.
    var reminderFor by remember { mutableStateOf<Pair<Channel, Programme>?>(null) }
    val pinSet by graph.parental.pinSet.collectAsStateWithLifecycle(false)
    val unlocked by graph.parental.unlocked.collectAsStateWithLifecycle()
    var pendingMenu by remember { mutableStateOf<Pair<Channel, Programme?>?>(null) }
    var renameFor by remember { mutableStateOf<Channel?>(null) }
    // Where the long-pressed block is on screen: the options menu pops out beside it.
    val menuAnchor = remember { arrayOfNulls<androidx.compose.ui.geometry.Rect>(1) }
    val pid = state.playlistId
    val reminderKeys by remember(pid) { if (pid == null) kotlinx.coroutines.flow.flowOf(emptySet()) else graph.reminders.keys(pid) }.collectAsStateWithLifecycle(emptySet())

    LaunchedEffect(Unit) {
        while (true) {
            delay(60_000)
            now = System.currentTimeMillis()
        }
    }

    // The player closes on Back's key-down; its key-up then reaches this screen. Ignore a Back that arrives just
    // as the guide comes back, so it does not open the menu by itself.
    val resumedAt = remember { longArrayOf(0L) }
    LifecycleEventEffect(androidx.lifecycle.Lifecycle.Event.ON_RESUME) { resumedAt[0] = System.currentTimeMillis() }
    // The state of a Left or Right press, and of Back (see the key handling below).
    val sidePressed = remember { booleanArrayOf(false) }
    val sideHeld = remember { booleanArrayOf(false) }
    val backHeld = remember { booleanArrayOf(false) }
    // From the programmes back to the channel's name, and to now (scrolling there smoothly).
    val toName: () -> Unit = {
        anchor[0] = -1L
        if (vm.state.value.windowStart != GuideViewModel.defaultWindowStart()) vm.resetWindow()
        highlight(currentIndex(), true)
    }
    androidx.activity.compose.BackHandler(enabled = active) {
        if (System.currentTimeMillis() - resumedAt[0] <= 700) return@BackHandler
        if (movingKey != null) { dropChannel(); return@BackHandler }
        if (favMode) { favMode = false; vm.reloadRows(); return@BackHandler }
        // Settings › Appearance › TV guide › Use Back to return to current programs: off = Back opens the groups at once
        // from the programme on air (from any other programme it still returns first).
        if (menuLevel == 0 && selection.value?.onName == false && (look.backToNow || anchor[0] >= 0)) {
            toName()
            return@BackHandler
        }
        if (menuLevel < 2) menuLevel++ else onBackAtMenu()
    }
    DisposableEffect(Unit) {
        liveVm.resumePreview()
        onDispose { liveVm.suspendPreview() }
    }
    LifecycleEventEffect(androidx.lifecycle.Lifecycle.Event.ON_STOP) { liveVm.suspendPreview() }
    LifecycleEventEffect(androidx.lifecycle.Lifecycle.Event.ON_START) { liveVm.resumePreview() }
    LaunchedEffect(menuLevel, state.rows.isNotEmpty(), active) {
        if (!active) return@LaunchedEffect
        delay(80)
        val target = when (menuLevel) { 1 -> groupFocus; 2 -> railFocus; else -> gridFocus }
        runCatching { if (!target.requestFocus()) { delay(120); target.requestFocus() } }
    }

    // The new long presses, shown the first few times each part of the guide is used.
    var keyHint by remember { mutableStateOf<String?>(null) }
    val hintFor = when {
        !active || state.rows.isEmpty() || menuLevel == 2 -> null
        menuLevel == 1 -> "groups" to "Hold ◀︎ first group"
        selection.value?.onName == false -> "programmes" to "◀︎ ▶︎ earlier and later programmes  ·  Back to the channel name"
        else -> "channels" to "▶︎ programmes  ·  Hold ◀︎ first channel  ·  Hold OK options  ·  Hold Back full screen"
    }
    LaunchedEffect(hintFor?.first) {
        keyHint = null
        val (place, text) = hintFor ?: return@LaunchedEffect
        delay(600)
        val key = solapuri.streams.core.data.Opt.TV_HINT + place
        val times = graph.options.load().int(key)
        if (times >= HINT_TIMES) return@LaunchedEffect
        keyHint = text
        delay(HINT_MS)
        keyHint = null
        graph.options.set(key, times + 1)
    }
    // A channel from outside the open group (a typed number) zaps in its own group.
    val liveRequest: (Channel) -> PlaybackRequest = { c ->
        val inOpenGroup = vm.state.value.rows.let { r -> r.indexOfKey(r.keyOf(c)) >= 0 }
        PlaybackRequest(c.playlistId, ContentKind.LIVE, c.id, contextId = if (inOpenGroup) vm.selectedCategory.value else c.categoryId)
    }
    // Full screen grows out of the preview window (zoom in); Back shrinks it into the preview again.
    val view = androidx.compose.ui.platform.LocalView.current
    val previewBounds = remember { arrayOfNulls<android.graphics.Rect>(1) }
    // Full screen was opened with a held Back: Back returns to the place in the guide, not to the channel playing.
    val keepPlace = remember { booleanArrayOf(false) }
    val openFullScreen: (Channel, Boolean) -> Unit = { channel, keep ->
        // The channel already in the preview continues without reloading; otherwise the preview stops first.
        if (liveVm.preview.value.channel?.id != channel.id || !liveVm.handOffPreview()) liveVm.suspendPreview()
        keepPlace[0] = keep
        Playback.start(context, liveRequest(channel), from = if (look.preview) view else null, bounds = if (look.preview) previewBounds[0] else null)
    }
    // Back from full screen (also a channel opened from Search, or started at app start): the guide opens that
    // channel's group (its playlist if another) and highlights the channel.
    val returnTarget by solapuri.streams.core.player.PlayerHooks.returnTo.collectAsStateWithLifecycle()
    LaunchedEffect(returnTarget, active) {
        val target = returnTarget ?: return@LaunchedEffect
        if (!active) return@LaunchedEffect
        solapuri.streams.core.player.PlayerHooks.returnTo.value = null
        val keep = keepPlace[0]
        keepPlace[0] = false
        if (!target.fresh || keep) return@LaunchedEffect
        menuLevel = 0
        openAt[0] = target.playlistId to target.channelId
        // The channel's group (for example a number typed in full screen that went to another group).
        val group = target.groupId ?: CategoryIds.ALL
        if (target.playlistId != vm.activePlaylistId.value || vm.selectedCategory.value != group) vm.selectIn(target.playlistId, group)
        else if (vm.state.value.category == group) enterGroup()
    }

    // OK on a live programme: first it plays in the preview, OK again (on the same channel) goes full screen.
    // OK on a past programme plays catch-up full screen.
    val play: (Channel, Programme?) -> Unit = { channel, p ->
        val t = System.currentTimeMillis()
        val inPreview = liveVm.preview.value.let { it.channel?.id == channel.id && it.error == null && !it.elsewhere }
        when {
            // A past programme plays from the channel's archive (catch-up), or says why it cannot.
            p != null && p.stopMs <= t ->
                (vm.actionFor(channel, p) as? GuideAction.Play)?.let { Playback.start(context, it.request) } ?: android.widget.Toast.makeText(
                    context,
                    if (channel.catchupDays > 0) "This programme is older than the channel's catch-up (${channel.catchupDays} days)" else "Catch-up is not available on ${channel.name}",
                    android.widget.Toast.LENGTH_SHORT,
                ).show()
            inPreview || !look.preview -> openFullScreen(channel, false)
            else -> liveVm.preview(channel)
        }
    }
    val onDigit: (Int) -> Unit = { d ->
        if (digits.length < solapuri.streams.core.player.PlayerActivity.MAX_DIGITS) digits += d
        digitJob?.cancel()
        digitJob = scope.launch {
            delay(1_400)
            val n = digits.toIntOrNull()
            digits = ""
            // The channel with that number in the playlist in use (numbers are 1–N per playlist), in any group; Back
            // then shows it in its group.
            val target = n?.let { num ->
                vm.activePlaylistId.value?.let { p -> runCatching { graph.catalog.channelByNumber(p, num, graph.parental.includeLocked.first()) }.getOrNull() }
            }
            if (target != null) openFullScreen(target, false)
            else if (n != null) android.widget.Toast.makeText(context, "No channel $n in this playlist", android.widget.Toast.LENGTH_SHORT).show()
        }
    }
    val groupName = if (selected == CategoryIds.ALL_FAVORITES) "All favourites" else categories.firstOrNull { it.id == selected }?.name

    // Two hours earlier / later (back over the whole archive, at least 7 days, for catch-up; forward up to 7 days),
    // staying on the same channel.
    val shifting = remember { booleanArrayOf(false) }
    val shiftTimeline: (Channel, Int) -> Unit = shift@{ channel, hours ->
        if (shifting[0]) return@shift
        val s = vm.state.value
        val t = System.currentTimeMillis()
        if (hours < 0 && s.windowStart <= t - maxOf(7, channel.catchupDays) * 86_400_000L) return@shift
        if (hours > 0 && s.windowEnd >= t + 7 * 86_400_000L) return@shift
        anchor[0] = if (hours < 0) s.windowStart - 30 * 60_000L else s.windowEnd + 30 * 60_000L
        val target = s.windowStart + hours * 3_600_000L
        vm.shiftWindow(hours)
        shifting[0] = true
        scope.launch {
            try {
                withTimeoutOrNull(5_000) { vm.state.first { it.windowStart == target && !it.loading } }
                delay(80) // the new timeline is laid out
                highlight(currentIndex(), false)
            } finally {
                shifting[0] = false
            }
        }
    }
    // Along a row: the next or previous programme (held: not faster than the eye can follow); over the ends of the
    // timeline two hours earlier / later.
    val lastStep = remember { longArrayOf(0L) }
    val alongRow: (Int, Boolean) -> Unit = along@{ step, held ->
        val t = System.currentTimeMillis()
        if (held && t - lastStep[0] < 90) return@along
        lastStep[0] = t
        val row = currentRow() ?: return@along
        val cells = cellsOf(row)
        val next = cells.getOrNull(cells.indexOfFirst { it.startMs == selection.value?.start } + step)
        if (next == null) shiftTimeline(row.channel, 2 * step) else {
            anchor[0] = if (next.startMs <= t && next.endMs > t) -1L else next.startMs
            select(row, next, false)
        }
    }

    // The highlighted channel's options pop out beside the highlighted block (held OK, or a remote key).
    val columnPx = with(density) { GUIDE_CHANNEL_COLUMN.toPx() }
    val showOptions: () -> Unit = options@{
        if (movingKey != null || favMode) return@options
        val sel = selection.value ?: return@options
        val row = currentRow() ?: return@options
        val cell = currentCell(row)
        menuAnchor[0] = rowStrips[sel.key]?.takeIf { it.isAttached }?.boundsInWindow()?.let { b ->
            val line = timelineRef[0]
            if (sel.onName || line == null) androidx.compose.ui.geometry.Rect(b.left - columnPx, b.top, b.left, b.bottom)
            else androidx.compose.ui.geometry.Rect(
                (b.left + line.xOf(sel.start) - line.x.value).coerceIn(b.left, b.right), b.top,
                (b.left + line.xOf(sel.end) - line.x.value).coerceIn(b.left, b.right), b.bottom,
            )
        }
        // A past gap offers its time from the archive ("Watch catch-up").
        val target = row.channel to (cell?.programme ?: cell?.playable(row.channel, System.currentTimeMillis()))
        // Parental controls › Require PIN for › Channel options.
        if (options.bool(solapuri.streams.core.data.Opt.PIN_CHANNEL_OPTIONS) && pinSet && !unlocked) pendingMenu = target else menuFor = target
    }

    // Page scroll: a screenful of channels up or down, keeping the time position.
    val pageBy: (Int) -> Unit = { step ->
        val size = (listState.layoutInfo.visibleItemsInfo.size - 1).coerceAtLeast(1)
        if (rows.isNotEmpty()) goTo((currentIndex() + step * size).coerceIn(0, rows.size - 1))
    }
    val runGuideAction: (GuideKeyAction) -> Boolean = { action ->
        val focused = focusInfo.value
        when (action) {
            GuideKeyAction.NONE -> false
            GuideKeyAction.OPTIONS -> { showOptions(); focused != null }
            GuideKeyAction.MENU -> { menuLevel = 2; true }
            GuideKeyAction.GROUPS -> { menuLevel = 1; true }
            GuideKeyAction.PAGE_UP -> { pageBy(-1); true }
            GuideKeyAction.PAGE_DOWN -> { pageBy(1); true }
            GuideKeyAction.RETURN_TO_PLAYER -> { (liveVm.preview.value.channel ?: focused?.first)?.let { openFullScreen(it, false) }; true }
            GuideKeyAction.FAVOURITE -> {
                focused?.first?.let { c ->
                    val adding = c.id !in favourites
                    liveVm.toggleFavorite(c.id)
                    android.widget.Toast.makeText(context, if (adding) "Added to My list" else "Removed from My list", android.widget.Toast.LENGTH_SHORT).show()
                }
                true
            }
            GuideKeyAction.REMINDER -> {
                focused?.let { (c, p) ->
                    val t = System.currentTimeMillis()
                    val target = p?.takeIf { it.startMs > t } ?: currentRow()?.programmes?.filter { it.startMs > t }?.minByOrNull { it.startMs }
                    if (target != null) reminderFor = c to target
                    else android.widget.Toast.makeText(context, "No upcoming programme in the guide", android.widget.Toast.LENGTH_SHORT).show()
                }
                true
            }
            GuideKeyAction.NOW -> { toName(); true }
            GuideKeyAction.SEARCH -> { onSelectSection(TvSection.SEARCH); true }
            GuideKeyAction.RECORDINGS -> { onSelectSection(TvSection.DOWNLOADS); true }
            GuideKeyAction.SETTINGS -> { onSelectSection(TvSection.SETTINGS); true }
        }
    }

    Box(
        Modifier.fillMaxSize().onPreviewKeyEvent { e ->
            val k = e.nativeKeyEvent
            val code = k.keyCode
            val down = k.action == KeyEvent.ACTION_DOWN
            val held = down && k.repeatCount > 0
            // Hold Back: the channel playing in the preview goes full screen; Back there returns to this very place.
            if (code == KeyEvent.KEYCODE_BACK && active) {
                if (down && !held) backHeld[0] = false
                if (held && !backHeld[0] && movingKey == null && !favMode) {
                    liveVm.preview.value.channel?.let { backHeld[0] = true; openFullScreen(it, true) }
                }
                return@onPreviewKeyEvent backHeld[0]
            }
            if (menuLevel == 0 && (code == KeyEvent.KEYCODE_DPAD_UP || code == KeyEvent.KEYCODE_DPAD_DOWN)) {
                holding[0] = held
                // Held key: repeats that queued up while the guide was busy are dropped, so it stops as soon as the
                // key is released (no running on by itself).
                if (down && !(held && android.os.SystemClock.uptimeMillis() - k.eventTime > STALE_REPEAT_MS)) {
                    val rowsAtOnce = if (held) heldStep(k.eventTime - k.downTime, rows.size) else 1
                    val step = if (code == KeyEvent.KEYCODE_DPAD_UP) -rowsAtOnce else rowsAtOnce
                    if (movingKey != null) moveChannel(step) else moveHighlight(step)
                }
                return@onPreviewKeyEvent true
            }
            // Left / Right:
            //  - on a channel's name: Right = its programmes, Left = the groups, hold Left = the first channel;
            //  - on a programme: along the row, also into the past and over the ends of the timeline (Back = the name);
            //  - reordering: hold Left = to the top, hold Right = to the bottom.
            if (menuLevel == 0 && active && (code == KeyEvent.KEYCODE_DPAD_LEFT || code == KeyEvent.KEYCODE_DPAD_RIGHT)) {
                val right = code == KeyEvent.KEYCODE_DPAD_RIGHT
                if (down && !held) { sidePressed[0] = true; sideHeld[0] = false }
                when {
                    // The rest of a press that began in the groups or a menu.
                    !sidePressed[0] -> Unit
                    movingKey != null -> if (held && !sideHeld[0]) moveChannel(if (right) rows.size else -rows.size)
                    selection.value?.onName != false -> when {
                        right -> if (down) currentIndex().let { if (it >= 0) highlight(it, false) }
                        held -> if (!sideHeld[0]) goTo(0)
                        !down && !sideHeld[0] -> menuLevel = 1
                    }
                    down -> alongRow(if (right) 1 else -1, held)
                }
                if (held) sideHeld[0] = true
                if (!down) sidePressed[0] = false
                return@onPreviewKeyEvent true
            }
            // Settings › Remote control › TV guide: colour, media and other keys.
            val remote = RemoteKey.of(code)
            if (remote != null && !remote.navigation && menuLevel == 0 && movingKey == null && active) {
                val o = graph.options.options.value
                val long = RemoteMap.guide(o, remote, true)
                return@onPreviewKeyEvent guidePress.handle(e.nativeKeyEvent, long != GuideKeyAction.NONE) { isLong ->
                    runGuideAction(if (isLong) long else RemoteMap.guide(o, remote, false))
                }
            }
            val digit = when (code) {
                in KeyEvent.KEYCODE_0..KeyEvent.KEYCODE_9 -> code - KeyEvent.KEYCODE_0
                in KeyEvent.KEYCODE_NUMPAD_0..KeyEvent.KEYCODE_NUMPAD_9 -> code - KeyEvent.KEYCODE_NUMPAD_0
                else -> return@onPreviewKeyEvent false
            }
            if (e.nativeKeyEvent.action == KeyEvent.ACTION_DOWN) onDigit(digit)
            true
        },
    ) {
        // Groups or menu open: the guide stays visible beside them, dimmed a little more as the menu opens, so the
        // channels and programmes of the group are always in view.
        val programmesAlpha = animateFloatAsState(when { menuLevel >= 2 -> 0.45f; menuLevel == 1 -> 0.55f; else -> 1f }, tween(220), label = "programmesAlpha")
        val channelsAlpha = animateFloatAsState(if (menuLevel >= 2) 0.75f else 1f, tween(220), label = "channelsAlpha")
        // While the menu is open the guide slides right (drawn shifted, not re-laid out), so the preview stays visible.
        val shift by animateDpAsState(if (menuLevel == 2) MENU_WIDTH else if (menuLevel == 1) GROUPS_WIDTH else 0.dp, tween(200), label = "guideShift")
        BoxWithConstraints(Modifier.fillMaxSize().graphicsLayer { translationX = shift.toPx() }) {
            val topHeight = maxHeight * 0.36f
            Column(Modifier.fillMaxSize()) {
                Row(Modifier.fillMaxWidth().height(topHeight).padding(start = 20.dp, end = 24.dp, top = 14.dp, bottom = 10.dp)) {
                    if (look.preview) {
                        GuidePreview(
                            liveVm,
                            Modifier.fillMaxHeight().aspectRatio(16f / 9f).onGloballyPositioned { c ->
                                val b = c.boundsInWindow()
                                previewBounds[0] = android.graphics.Rect(b.left.toInt(), b.top.toInt(), b.right.toInt(), b.bottom.toInt())
                            },
                        )
                        Spacer(Modifier.width(20.dp))
                    }
                    // Own drawing layer: the details change on every step without redrawing the guide.
                    GuideDetails(detailsInfo, liveVm, listOfNotNull(playlistName, groupName).joinToString("  ·  "), timeFormat, Modifier.weight(1f).fillMaxHeight().graphicsLayer())
                }
                when {
                    state.locked -> TvLocked(onUnlock = { askPin = true })
                    !state.loading && state.rows.isEmpty() -> TvEmpty(if (selected == CategoryIds.FAVORITES || selected == CategoryIds.ALL_FAVORITES) "No favourites yet" else "No channels in this group", if (selected == CategoryIds.FAVORITES || selected == CategoryIds.ALL_FAVORITES) "Long-press OK on a channel and choose Add to favourites, or press the Red key." else null)
                    else -> {
                        val measurer = androidx.compose.ui.text.rememberTextMeasurer(cacheSize = 0)
                        val titleStyle = if (look.twoLineTitles) MaterialTheme.typography.labelSmall else MaterialTheme.typography.labelMedium
                        val focusFill = TvFocusFill
                        val focusText = TvFocusText
                        val stripStyle = remember(look, titleStyle, extras, focusFill, focusText) {
                            StripStyle(
                                text = titleStyle,
                                maxLines = if (look.twoLineTitles) 2 else 1,
                                muted = extras.textMuted,
                                focusFill = focusFill,
                                focusText = focusText,
                                nowLine = if (look.nowLine) extras.focusRing else Color.Transparent,
                                highlightChannel = look.highlightChannel,
                                highlightNow = look.highlightNow,
                                progressOnly = look.progressOnly,
                                dimPast = look.dimPast,
                            )
                        }
                        val longFired = remember { booleanArrayOf(false) }
                        TvGuideGrid(
                            rows = rows,
                            timeline = timeline,
                            now = now,
                            channelColumnWidth = GUIDE_CHANNEL_COLUMN,
                            listState = listState,
                            scrollToNowKey = nowKey,
                            animated = look.animated,
                            onVisibleRows = vm::showRows,
                            timelineAlpha = { programmesAlpha.value },
                            modifier = Modifier.padding(start = 10.dp)
                                .focusRequester(gridFocus)
                                .onFocusChanged { gridFocused.value = it.isFocused }
                                // Screen readers: the highlighted channel and programme, spoken as the highlight settles.
                                .semantics {
                                    liveRegion = LiveRegionMode.Polite
                                    detailsInfo.value?.let { (c, p) -> contentDescription = listOfNotNull(c.number?.toString(), c.name, p?.title).joinToString(", ") }
                                }
                                // OK = click, held OK = the options (the release of a long press goes to the menu that opened).
                                .onKeyEvent { e ->
                                    val k = e.nativeKeyEvent
                                    if (RemoteKey.of(k.keyCode) != RemoteKey.OK) return@onKeyEvent false
                                    // Remotes without key repeats get one from HeldKeyRepeat (TvMainActivity).
                                    if (k.action == KeyEvent.ACTION_DOWN && k.repeatCount == 0) longFired[0] = false
                                    if (k.action == KeyEvent.ACTION_DOWN && k.repeatCount > 0 && !longFired[0]) {
                                        longFired[0] = true
                                        showOptions()
                                    } else if (k.action == KeyEvent.ACTION_UP) {
                                        val row = currentRow()
                                        if (!longFired[0] && row != null) when {
                                            movingKey != null -> dropChannel()
                                            favMode -> liveVm.toggleFavorite(row.channel.id)
                                            selection.value?.onName != false -> play(row.channel, null)
                                            // A past gap plays that time from the archive.
                                            else -> play(row.channel, currentCell(row)?.playable(row.channel, System.currentTimeMillis()))
                                        }
                                        longFired[0] = false
                                    }
                                    true
                                }
                                .focusable(),
                            corner = {
                                Box(Modifier.fillMaxSize().padding(start = 8.dp), contentAlignment = Alignment.CenterStart) {
                                    Text(
                                        DateFormat.format("EEE, d MMM", now).toString() + ", " + timeFormat.format(Date(now)),
                                        style = MaterialTheme.typography.labelMedium,
                                        color = extras.focusRing,
                                    )
                                }
                            },
                            timeLabel = { t -> Text(timeFormat.format(Date(t)), style = MaterialTheme.typography.labelMedium, color = extras.textMuted) },
                        ) { row ->
                            // The programmes are drawn by ProgrammeStrip; only the rows whose [highlighted] changes redraw.
                            val channel = row.channel
                            val cells = remember(row.programmes, timeline) { guideCells(row.programmes, timeline.windowStart, timeline.windowEnd) }
                            DisposableEffect(row.key) { onDispose { rowStrips.remove(row.key) } }
                            val highlighted by remember(row.key) { derivedStateOf { selection.value?.takeIf { gridFocused.value && it.key == row.key } } }
                            val reminded = remember(cells, reminderKeys) {
                                cells.mapNotNull { c -> c.programme?.takeIf { solapuri.streams.core.data.ReminderRepository.key(channel.id, it.startMs) in reminderKeys }?.let { c.startMs } }.toSet()
                            }
                            Row(Modifier.height(GUIDE_ROW_HEIGHT).fillMaxWidth()) {
                                Box(Modifier.width(GUIDE_CHANNEL_COLUMN).fillMaxHeight().graphicsLayer { alpha = channelsAlpha.value; compositingStrategy = androidx.compose.ui.graphics.CompositingStrategy.ModulateAlpha }) {
                                    GuideChannelCell(
                                        channel, playing = playingId == channel.id, look,
                                        star = if (favMode) channel.id in favourites else null,
                                        moving = row.key == movingKey,
                                        rowFocused = highlighted != null,
                                        nameFocused = highlighted?.onName == true,
                                    )
                                }
                                ProgrammeStrip(
                                    cells = cells,
                                    timeline = timeline,
                                    now = now,
                                    selectedStart = highlighted?.takeIf { !it.onName }?.start,
                                    rowPlaying = playingId == channel.id,
                                    reminded = reminded,
                                    measurer = measurer,
                                    style = stripStyle,
                                    alpha = { programmesAlpha.value },
                                    modifier = Modifier.weight(1f).fillMaxHeight().onPlaced { rowStrips[row.key] = it },
                                )
                            }
                        }
                    }
                }
            }
        }

        // Menu + groups, sliding over the guide (the guide itself is not re-laid out).
        AnimatedVisibility(
            visible = menuOpen,
            enter = slideInHorizontally(tween(200)) { -it } + fadeIn(tween(160)),
            exit = slideOutHorizontally(tween(180)) { -it } + fadeOut(tween(140)),
        ) {
            val railWidth = remember { RailWidth() }
            Row(Modifier.fillMaxHeight().background(extras.surfaces.container)) {
                // The menu's icons stay visible beside the groups; it widens with labels when it has focus.
                TvRail(
                    selected = section,
                    focus = railFocus,
                    onRight = { menuLevel = 1 },
                    onHasFocus = { if (it) menuLevel = 2 },
                    width = railWidth,
                    onSelect = { s -> menuLevel = 0; onSelectSection(s) },
                )
                // Every playlist: "All favourites", then each playlist's groups (OK on its name expands it).
                TvPlaylistGroupList(
                    modifier = Modifier.besideRail(railWidth).background(extras.surfaces.container),
                    playlists = allGroups,
                    activePlaylistId = activePlaylistId,
                    selected = selected,
                    focus = groupFocus,
                    onLeft = { menuLevel = 2 },
                    onFocusGroup = { pid, id ->
                        groupJob[0]?.cancel()
                        groupJob[0] = scope.launch {
                            delay(320) // longer than the gap between key presses: groups passed on the way are not loaded
                            vm.selectIn(pid, id)
                        }
                    },
                    onOpen = { pid, id -> vm.selectIn(pid, id); menuLevel = 0 },
                )
            }
        }

        val hint = when {
            movingKey != null -> "Reorder channels:  ▲ ▼ move  ·  Hold ◀︎ to the top  ·  Hold ▶︎ to the bottom  ·  OK to drop it"
            favMode -> "Manage favourites:  OK adds or removes a channel  ·  Back to finish"
            else -> keyHint
        }
        if (hint != null) {
            Text(
                hint,
                style = MaterialTheme.typography.labelLarge,
                color = Color.White,
                // At the end: the channel names (and the one being moved) stay readable.
                modifier = Modifier.align(Alignment.BottomEnd).padding(end = 20.dp, bottom = 18.dp).clip(RoundedCornerShape(50)).background(Color.Black.copy(alpha = 0.8f)).padding(horizontal = 18.dp, vertical = 8.dp),
            )
        }
        if (digits.isNotEmpty()) {
            Text(
                digits,
                style = MaterialTheme.typography.headlineMedium,
                fontWeight = FontWeight.Bold,
                color = Color.White,
                modifier = Modifier.align(Alignment.BottomStart).padding(28.dp).clip(RoundedCornerShape(8.dp)).background(Color.Black.copy(alpha = 0.8f)).padding(horizontal = 18.dp, vertical = 8.dp),
            )
        }
    }

    menuFor?.let { (channel, programme) ->
        // Set reminder: the programme itself if it has not started, otherwise the next one on that channel.
        val nowMs = System.currentTimeMillis()
        val reminderTarget = programme?.takeIf { it.startMs > nowMs }
            ?: currentRow()?.programmes?.filter { it.startMs > nowMs }?.minByOrNull { it.startMs }
        val reminded = reminderTarget?.let { solapuri.streams.core.data.ReminderRepository.key(channel.id, it.startMs) in reminderKeys } == true
        GuideActionsDialog(
            channel, programme, menuAnchor[0], vm, liveVm,
            onWatch = { menuFor = null; play(channel, programme) },
            onDismiss = { menuFor = null },
            onManageFavourites = { menuFor = null; favMode = true },
            onReorder = {
                menuFor = null
                movingKey = state.rows.keyOf(channel)
                toName()
            },
            reminded = reminded,
            reminderTarget = reminderTarget,
            onRename = if (options.bool(solapuri.streams.core.data.Opt.CHANNEL_NAMES_EDITOR)) ({ renameFor = channel }) else null,
            onReminder = { p ->
                if (reminded) {
                    graph.appScope.launch { graph.reminders.remove(channel.playlistId, channel.id, p.startMs) }
                    android.widget.Toast.makeText(context, "Reminder removed", android.widget.Toast.LENGTH_SHORT).show()
                } else {
                    reminderFor = channel to p
                }
            },
        )
    }
    reminderFor?.let { (channel, p) ->
        ReminderDialog(p, timeFormat, defaultMinutes = options.int(solapuri.streams.core.data.Opt.REMIND_BEFORE), anchor = menuAnchor[0], onDismiss = { reminderFor = null }) { minutes ->
            reminderFor = null
            graph.appScope.launch { graph.reminders.set(channel.playlistId, channel.id, channel.name, p.title, p.startMs, minutes) }
            val at = timeFormat.format(Date(p.startMs - minutes * 60_000L))
            android.widget.Toast.makeText(context, "Reminder set for $at", android.widget.Toast.LENGTH_SHORT).show()
        }
    }
    if (askPin) PinDialog(title = "Parental control", onDismiss = { askPin = false }, onSubmit = { vm.unlock(it) })
    // Channel names editor: the user's own name for a channel (empty = the playlist's name again).
    renameFor?.let { channel ->
        var name by remember(channel.id) { mutableStateOf(channel.name) }
        AlertDialog(
            onDismissRequest = { renameFor = null },
            title = { androidx.compose.material3.Text("Rename channel") },
            text = {
                TvEditable(Modifier.fillMaxWidth()) { m ->
                    androidx.compose.material3.OutlinedTextField(value = name, onValueChange = { name = it }, singleLine = true, placeholder = { androidx.compose.material3.Text("Leave empty for the original name") }, modifier = m.fillMaxWidth())
                }
            },
            confirmButton = {
                TextButton(onClick = {
                    renameFor = null
                    graph.appScope.launch { graph.catalog.renameChannel(channel.playlistId, channel.id, name) }
                }) { androidx.compose.material3.Text("Save") }
            },
            dismissButton = { TextButton(onClick = { renameFor = null }) { androidx.compose.material3.Text("Cancel") } },
        )
    }
    pendingMenu?.let { target ->
        PinDialog(title = "Channel options", message = "Enter the parental PIN", onDismiss = { pendingMenu = null }, onSubmit = { vm.unlock(it) }, onSuccess = { menuFor = target })
    }
}

/** Menu icons (56) + groups (224), and the opened menu (188) + groups: the guide moves right by this much. */
private val GROUPS_WIDTH = TV_RAIL_COLLAPSED + 224.dp
private val MENU_WIDTH = TV_RAIL_EXPANDED + 224.dp

/** Long-press menu (compact, beside the programme): Watch, Record, Catch-up, Reminder, My list, Favourites, Reorder. */
@Composable
private fun GuideActionsDialog(
    channel: Channel,
    p: Programme?,
    anchor: androidx.compose.ui.geometry.Rect?,
    vm: GuideViewModel,
    liveVm: LiveViewModel,
    onWatch: () -> Unit,
    onDismiss: () -> Unit,
    onManageFavourites: () -> Unit,
    onReorder: () -> Unit,
    reminded: Boolean,
    reminderTarget: Programme?,
    onReminder: (Programme) -> Unit,
    onRename: (() -> Unit)? = null,
) {
    val context = LocalContext.current
    val media = graphViewModel(key = "media") { MediaViewModel(it) }
    val favourites by liveVm.favoriteIds.collectAsStateWithLifecycle()
    val saveWithPermission = rememberTvSavePermissions()
    val timeFormat = remember { DateFormat.getTimeFormat(context) }
    val graph = solapuri.streams.feature.catalog.LocalAppGraph.current
    val jobs by media.jobs.collectAsStateWithLifecycle()
    val canRecord by androidx.compose.runtime.produceState(false, channel.playlistId, channel.id) { value = graph.playback.canSave(channel.playlistId, channel.id) }
    val now = System.currentTimeMillis()
    val catchUp = p?.takeIf { it.stopMs <= now }?.let { vm.actionFor(channel, it) as? GuideAction.Play }
    val items = buildList {
        if (p == null || p.stopMs > now) add(TvMenuItem(if (p != null && p.startMs > now) "Watch channel" else "Watch", Icons.Filled.PlayArrow, onClick = onWatch))
        if (catchUp != null) add(TvMenuItem("Watch catch-up", StreamsIcons.CatchUp) { Playback.start(context, catchUp.request) })
        if (canRecord && (p == null || p.isOnAt(now))) {
            val stopAt = p?.stopMs ?: (now + 60 * 60_000L)
            add(TvMenuItem("Record until ${timeFormat.format(Date(stopAt))}", dot = solapuri.streams.core.designsystem.StreamsPalette.live) {
                saveWithPermission { media.recordLive(channel.playlistId, channel.id, stopAt, p?.title) }
            })
        }
        if (canRecord && p != null && p.startMs > now) {
            val scheduled = media.scheduled(jobs, channel, p) != null
            add(TvMenuItem(if (scheduled) "Cancel scheduled recording" else "Schedule recording", dot = solapuri.streams.core.designsystem.StreamsPalette.live) {
                saveWithPermission { media.toggleSchedule(channel, p) }
            })
        }
        if (reminderTarget != null) {
            val next = if (reminderTarget.startMs != p?.startMs) " · ${timeFormat.format(Date(reminderTarget.startMs))} ${reminderTarget.title}" else ""
            add(TvMenuItem((if (reminded) "Remove reminder" else "Set reminder") + next, Icons.Filled.Notifications) { onReminder(reminderTarget) })
        }
        add(TvMenuItem(if (channel.id in favourites) "Remove from My list" else "Add to My list", if (channel.id in favourites) Icons.Filled.Favorite else Icons.Filled.FavoriteBorder) {
            liveVm.toggleFavorite(channel.id)
        })
        add(TvMenuItem("Manage favourites", Icons.Filled.Star, onClick = onManageFavourites))
        add(TvMenuItem("Reorder channels", Icons.AutoMirrored.Filled.List, onClick = onReorder))
        onRename?.let { add(TvMenuItem("Rename channel", Icons.Filled.Edit, onClick = it)) }
    }
    TvOptionsMenu(
        title = p?.title ?: channel.name,
        subtitle = channel.name + (p?.let { " · ${timeFormat.format(Date(it.startMs))}–${timeFormat.format(Date(it.stopMs))}" } ?: ""),
        items = items,
        anchor = anchor,
        onDismiss = onDismiss,
    )
}

/** Set reminder: how many minutes before the programme starts (a compact list). */
@Composable
private fun ReminderDialog(p: Programme, timeFormat: java.text.DateFormat, defaultMinutes: Int, anchor: androidx.compose.ui.geometry.Rect?, onDismiss: () -> Unit, onPick: (Int) -> Unit) {
    val now = System.currentTimeMillis()
    val choices = listOf(0, 1, 2, 5, 10, 15, 30, 60).filter { it == 0 || p.startMs - it * 60_000L > now }
    // The default choice first, so OK at once sets it.
    val ordered = choices.sortedBy { if (it == defaultMinutes) -1 else it }
    TvOptionsMenu(
        title = "Remind me",
        subtitle = "${p.title} · ${timeFormat.format(Date(p.startMs))}",
        items = ordered.map { m -> TvMenuItem(if (m == 0) "When it starts" else "$m min before", Icons.Filled.Notifications) { onPick(m) } },
        anchor = anchor,
        onDismiss = onDismiss,
    )
}

/** Steps closer together than this count as a held key (the details panel waits for the last one). */
private const val DETAILS_SETTLE_MS = 150L

/** The highlight: a row, one of its programmes (its times), and whether the channel's name is highlighted instead. */
private data class GuideSelection(val key: String, val start: Long, val end: Long, val onName: Boolean)

@Composable
private fun GuidePreview(liveVm: LiveViewModel, modifier: Modifier) {
    val state by liveVm.preview.collectAsStateWithLifecycle()
    val player by liveVm.previewPlayer.collectAsStateWithLifecycle()
    // Back from full screen: the same player returns to this view, but its picture went to the full-screen
    // surface. Attach it to the preview again (otherwise only the sound continues until the screen redraws).
    val viewRef = remember { arrayOfNulls<PlayerView>(1) }
    val scope = rememberCoroutineScope()
    LifecycleEventEffect(androidx.lifecycle.Lifecycle.Event.ON_RESUME) {
        scope.launch {
            delay(120)
            viewRef[0]?.let { v ->
                val p = liveVm.previewPlayer.value ?: v.player
                solapuri.streams.core.player.PictureGuard.setPlayer(v, null)
                solapuri.streams.core.player.PictureGuard.setPlayer(v, p)
            }
        }
    }
    Box(modifier.clip(RoundedCornerShape(6.dp)).background(Color.Black)) {
        val p = player
        if (p != null && !state.elsewhere) {
            AndroidView(
                factory = { ctx ->
                    PlayerView(ctx).apply {
                        useController = false
                        resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
                        setShutterBackgroundColor(android.graphics.Color.BLACK)
                        setKeepContentOnPlayerReset(true)
                        isFocusable = false
                        descendantFocusability = android.view.ViewGroup.FOCUS_BLOCK_DESCENDANTS
                    }.also { viewRef[0] = it }
                },
                update = { if (it.player !== p) solapuri.streams.core.player.PictureGuard.setPlayer(it, p) },
                onRelease = { solapuri.streams.core.player.PictureGuard.setPlayer(it, null); if (viewRef[0] === it) viewRef[0] = null },
                modifier = Modifier.fillMaxSize(),
            )
        }
        when {
            state.error != null -> Text(state.error!!, style = MaterialTheme.typography.labelMedium, color = Color.White, maxLines = 3, modifier = Modifier.align(Alignment.Center).padding(12.dp))
            state.loading -> Box(Modifier.align(Alignment.Center)) { solapuri.streams.core.designsystem.ShowWhenSlow { androidx.compose.material3.CircularProgressIndicator(Modifier.width(22.dp).height(22.dp), strokeWidth = 2.dp, color = StreamsThemeExtras.current.focusRing) } }
        }
    }
}

/** Focused programme, or what the preview channel is showing: title, time and progress, description. */
@Composable
private fun GuideDetails(
    focusInfo: MutableState<Pair<Channel, Programme?>?>,
    liveVm: LiveViewModel,
    where: String,
    timeFormat: java.text.DateFormat,
    modifier: Modifier,
) {
    val extras = StreamsThemeExtras.current
    val preview by liveVm.preview.collectAsStateWithLifecycle()
    val now = System.currentTimeMillis()
    val info = focusInfo.value ?: preview.channel?.let { c -> c to preview.programmes.firstOrNull { it.isOnAt(now) } }
    val (channel, p) = info ?: (null to null)
    Column(modifier) {
        Row(verticalAlignment = Alignment.Top) {
            Text(
                p?.title ?: if (channel != null) "No information" else "",
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.SemiBold,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            Spacer(Modifier.width(12.dp))
            Text(where, style = MaterialTheme.typography.labelMedium, color = extras.textMuted, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.width(240.dp).padding(top = 4.dp))
        }
        if (p != null) {
            Spacer(Modifier.height(6.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("${timeFormat.format(Date(p.startMs))} – ${timeFormat.format(Date(p.stopMs))}", style = MaterialTheme.typography.labelMedium, color = extras.textSecondary)
                if (p.isOnAt(now)) {
                    Spacer(Modifier.width(10.dp))
                    val f = ((now - p.startMs).toFloat() / p.durationMs.coerceAtLeast(1)).coerceIn(0f, 1f)
                    Box(Modifier.width(48.dp).height(2.dp).background(Color.White.copy(alpha = 0.18f))) {
                        Box(Modifier.fillMaxWidth(f).fillMaxHeight().background(Color.White))
                    }
                    Spacer(Modifier.width(10.dp))
                    Text("${((p.stopMs - now) / 60_000).coerceAtLeast(0)} min", style = MaterialTheme.typography.labelMedium, color = extras.textSecondary)
                }
            }
            p.description?.takeIf { it.isNotBlank() }?.let {
                Spacer(Modifier.height(8.dp))
                Text(it, style = MaterialTheme.typography.bodySmall, color = extras.textSecondary, maxLines = 3, overflow = TextOverflow.Ellipsis)
            }
        }
        channel?.let {
            Spacer(Modifier.weight(1f))
            Text(listOfNotNull(it.number?.toString(), it.name).joinToString("  "), style = MaterialTheme.typography.labelMedium, color = extras.textMuted, maxLines = 1)
        }
    }
}

@Composable
private fun GuideChannelCell(channel: Channel, playing: Boolean, look: GuideLook, star: Boolean?, moving: Boolean, rowFocused: Boolean, nameFocused: Boolean) {
    val extras = StreamsThemeExtras.current
    val onFill = nameFocused && !moving
    val text = if (onFill) TvFocusText else Color.White
    val muted = if (onFill) TvFocusText else extras.textMuted
    val accent = if (playing && look.highlightChannel && !onFill) extras.focusRing else null
    val fill = when { moving -> TvFocusFill.copy(alpha = 0.35f); nameFocused -> TvFocusFill; else -> null }
    Row(
        Modifier.fillMaxSize().padding(vertical = 1.dp).then(if (fill != null) Modifier.background(fill, RoundedCornerShape(4.dp)) else Modifier).padding(end = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // Manage favourites: a star on the left of every channel (filled = in favourites).
        if (star != null) Text(if (star) "★" else "☆", style = MaterialTheme.typography.titleSmall, color = if (star && !onFill) extras.focusRing else muted, modifier = Modifier.padding(start = 4.dp, end = 2.dp))
        if (moving) Text("⇅", style = MaterialTheme.typography.titleSmall, color = Color.White, modifier = Modifier.padding(start = 4.dp, end = 2.dp))
        if (look.numbers) {
            Text(
                channel.number?.toString() ?: "",
                style = MaterialTheme.typography.labelMedium,
                color = accent ?: muted,
                maxLines = 1,
                softWrap = false,
                // Room for 5-digit numbers (big playlists); longer ones are written smaller.
                fontSize = if ((channel.number ?: 0) > 99_999) androidx.compose.ui.unit.TextUnit(10f, androidx.compose.ui.unit.TextUnitType.Sp) else androidx.compose.ui.unit.TextUnit.Unspecified,
                modifier = Modifier.width(48.dp).padding(start = 4.dp),
            )
        } else {
            Spacer(Modifier.width(6.dp))
        }
        TvLogo(channel.logo, channel.name, 24.dp)
        Spacer(Modifier.width(8.dp))
        if (look.names) {
            Text(
                channel.name,
                style = if (look.twoLineNames) MaterialTheme.typography.labelSmall else MaterialTheme.typography.labelLarge,
                fontWeight = if (playing) FontWeight.SemiBold else FontWeight.Normal,
                color = accent ?: text,
                // The highlighted channel shows its full name: it scrolls when it does not fit.
                maxLines = if (look.twoLineNames && !rowFocused) 2 else 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f).tvTitleMarquee(rowFocused),
            )
        } else {
            Spacer(Modifier.weight(1f))
        }
        if (look.catchupIcon && channel.catchupDays > 0) Text("⟲", style = MaterialTheme.typography.labelSmall, color = muted, modifier = Modifier.padding(end = 4.dp))
        if (playing) Text("▶︎", style = MaterialTheme.typography.labelSmall, color = accent ?: text)
    }
}

/** Width of the guide's channel column (number, logo and name); wide enough for most names in full. */
private val GUIDE_CHANNEL_COLUMN = 250.dp

/** Every row has this height: the list is moved by arithmetic. */
private val GUIDE_ROW_HEIGHT = 32.dp

/** The key hints show this many times in each part of the guide, for this long. */
private const val HINT_TIMES = 4
private const val HINT_MS = 7_000L
/** A held key's repeats older than this are dropped (the guide stops as soon as the key is released). */
internal const val STALE_REPEAT_MS = 90L

/** Settings › Appearance › TV guide, read once per change. */
internal data class GuideLook(
    val preview: Boolean, val numbers: Boolean, val names: Boolean, val twoLineNames: Boolean, val catchupIcon: Boolean,
    val highlightChannel: Boolean, val twoLineTitles: Boolean, val highlightNow: Boolean, val progressOnly: Boolean,
    val dimPast: Boolean, val nowLine: Boolean, val animated: Boolean, val backToNow: Boolean,
) {
    companion object {
        fun from(o: solapuri.streams.core.data.AppOptions) = with(solapuri.streams.core.data.Opt) {
            GuideLook(
                o.bool(GUIDE_PREVIEW), o.bool(GUIDE_NUMBERS), o.bool(GUIDE_NAMES), o.bool(GUIDE_TWO_LINE_NAMES), o.bool(GUIDE_CATCHUP_ICON),
                o.bool(GUIDE_HIGHLIGHT_CHANNEL), o.bool(GUIDE_TWO_LINE_TITLES), o.bool(GUIDE_HIGHLIGHT_NOW), o.bool(GUIDE_PROGRESS_ONLY),
                o.bool(GUIDE_DIM_PAST), o.bool(GUIDE_NOW_LINE), o.bool(GUIDE_ANIMATED), o.bool(GUIDE_BACK_TO_NOW),
            )
        }
    }
}

