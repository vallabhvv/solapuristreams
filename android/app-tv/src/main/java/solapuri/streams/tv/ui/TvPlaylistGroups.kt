package solapuri.streams.tv.ui

import android.os.SystemClock
import android.view.KeyEvent
import androidx.compose.animation.core.tween
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.animateScrollBy
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.tv.material3.MaterialTheme
import kotlinx.coroutines.launch
import solapuri.streams.core.data.RemoteKey
import solapuri.streams.core.data.RemotePress
import solapuri.streams.core.data.heldStep
import solapuri.streams.core.data.listScroll
import solapuri.streams.core.designsystem.StreamsThemeExtras
import solapuri.streams.core.model.CategoryIds
import solapuri.streams.feature.catalog.PlaylistGroups

/** One row of the groups list: "All favourites", a playlist name, or a group of a playlist. */
private sealed interface GroupRow {
    val key: String
    val name: String
    data object Common : GroupRow { override val key = "common"; override val name = "All favourites" }
    data class Header(val groups: PlaylistGroups, val expanded: Boolean) : GroupRow { override val key = "p${groups.playlist.id}"; override val name = groups.playlist.name }
    data class Group(val playlistId: Long, val id: String, override val name: String, val locked: Boolean) : GroupRow { override val key = "g$playlistId/$id" }
}

/**
 * Groups of every playlist: "All favourites" (every playlist's favourites) on top, then each playlist by name.
 * OK on a playlist name expands or collapses its groups (the playlist in use starts expanded); OK or Right on a group
 * opens it; Left goes to the menu, a held Left to the first group of that playlist. [focus] goes to the group in use.
 *
 * Like the guide, the list is one focusable element with one highlight: a step redraws two rows and searches for
 * nothing, which on a Fire TV Stick is twice as fast as a focusable row per group.
 */
@Composable
internal fun TvPlaylistGroupList(
    playlists: List<PlaylistGroups>,
    activePlaylistId: Long?,
    selected: String,
    focus: FocusRequester,
    onOpen: (playlistId: Long, categoryId: String) -> Unit,
    modifier: Modifier = Modifier,
    /** Moving onto a group of the playlist in use (the guide shows it as the highlight settles). */
    onFocusGroup: (playlistId: Long, categoryId: String) -> Unit = { _, _ -> },
    onLeft: (() -> Unit)? = null,
) {
    val extras = StreamsThemeExtras.current
    val expanded = remember { mutableStateMapOf<Long, Boolean>() }
    val rows = remember(playlists, activePlaylistId, expanded.toMap()) {
        buildList {
            add(GroupRow.Common)
            playlists.forEach { p ->
                val open = expanded[p.playlist.id] ?: (p.playlist.id == activePlaylistId)
                add(GroupRow.Header(p, open))
                if (open) p.groups.forEach { g -> add(GroupRow.Group(p.playlist.id, g.id, g.name, g.locked)) }
            }
        }
    }
    val selectedIndex = remember(rows, selected, activePlaylistId) {
        rows.indexOfFirst {
            (selected == CategoryIds.ALL_FAVORITES && it is GroupRow.Common) ||
                (it is GroupRow.Group && it.playlistId == activePlaylistId && it.id == selected)
        }.coerceAtLeast(0)
    }
    val density = LocalDensity.current
    val rowPx = with(density) { ROW_HEIGHT.roundToPx() }
    // Where each row starts in the list (playlist names have a gap above), and where the last one ends.
    val tops = remember(rows, density) {
        val gap = with(density) { HEADER_GAP.roundToPx() }
        rows.runningFold(0) { y, row -> y + rowPx + if (row is GroupRow.Header) gap else 0 }
    }
    val listState = rememberLazyListState(initialFirstVisibleItemIndex = (selectedIndex - 4).coerceAtLeast(0))
    val scope = rememberCoroutineScope()
    val focusManager = LocalFocusManager.current
    val focused = remember { mutableStateOf(false) }
    val highlight = remember { mutableStateOf(rows[selectedIndex].key) }
    // Until the user moves, the highlight stays on the group in use (also when the groups arrive later).
    val moved = remember { booleanArrayOf(false) }

    // Keeps some rows visible beyond row [index]: gliding, or at once ([jump]: a held key, a first look).
    val showRow: (Int, Boolean) -> Unit = { index, jump ->
        val info = listState.layoutInfo
        val from = tops.getOrElse(listState.firstVisibleItemIndex) { 0 } + listState.firstVisibleItemScrollOffset
        val to = listScroll(tops[index], tops[index + 1], from, info.viewportEndOffset - info.afterContentPadding, 3 * rowPx, tops.last())
        if (jump) {
            val first = tops.indexOfLast { it <= to }.coerceIn(0, rows.size - 1)
            listState.requestScrollToItem(first, to - tops[first])
        } else if (to != from) {
            scope.launch { listState.animateScrollBy((to - from).toFloat()) }
        }
    }
    val goTo: (Int, Boolean) -> Unit = { index, jump ->
        val row = rows[index]
        if (row.key != highlight.value) {
            moved[0] = true
            highlight.value = row.key
            showRow(index, jump)
            when {
                activePlaylistId == null -> Unit
                row is GroupRow.Common -> onFocusGroup(activePlaylistId, CategoryIds.ALL_FAVORITES)
                row is GroupRow.Group && row.playlistId == activePlaylistId -> onFocusGroup(row.playlistId, row.id)
            }
        }
    }
    val open: (GroupRow) -> Unit = { row ->
        when (row) {
            is GroupRow.Common -> activePlaylistId?.let { onOpen(it, CategoryIds.ALL_FAVORITES) }
            is GroupRow.Header -> expanded[row.groups.playlist.id] = !row.expanded
            is GroupRow.Group -> onOpen(row.playlistId, row.id)
        }
    }
    val current: () -> Int = { rows.indexOfFirst { it.key == highlight.value }.coerceAtLeast(0) }
    DisposableEffect(rows, selectedIndex) {
        if (!moved[0] && highlight.value != rows[selectedIndex].key) {
            highlight.value = rows[selectedIndex].key
            showRow(selectedIndex, true)
        }
        onDispose { }
    }

    val leftPress = remember { RemotePress() }
    // A press counts only when it began here (its release may come from the screen before).
    val pressed = remember { mutableSetOf<Int>() }
    LazyColumn(
        modifier.width(224.dp).fillMaxHeight()
            .focusRequester(focus)
            .onFocusChanged {
                if (it.isFocused && !focused.value) {
                    moved[0] = false
                    highlight.value = rows[selectedIndex].key
                    showRow(selectedIndex, true)
                }
                focused.value = it.isFocused
            }
            // Screen readers: the highlighted row.
            .semantics {
                liveRegion = LiveRegionMode.Polite
                contentDescription = rows.firstOrNull { it.key == highlight.value }?.name.orEmpty()
            }
            .onKeyEvent { e ->
                val k = e.nativeKeyEvent
                val down = k.action == KeyEvent.ACTION_DOWN
                val held = down && k.repeatCount > 0
                if (down && !held) pressed += k.keyCode
                val mine = if (down) k.keyCode in pressed else pressed.remove(k.keyCode)
                when {
                    k.keyCode == KeyEvent.KEYCODE_DPAD_UP || k.keyCode == KeyEvent.KEYCODE_DPAD_DOWN -> {
                        // Repeats that queued up while the screen was busy are dropped: the list stops with the key.
                        if (down && !(held && SystemClock.uptimeMillis() - k.eventTime > STALE_REPEAT_MS)) {
                            val step = if (held) heldStep(k.eventTime - k.downTime, rows.size) else 1
                            goTo((current() + if (k.keyCode == KeyEvent.KEYCODE_DPAD_UP) -step else step).coerceIn(0, rows.size - 1), held)
                        }
                        true
                    }
                    // The posters or the guide are to the right of a playlist's name too.
                    k.keyCode == KeyEvent.KEYCODE_DPAD_RIGHT -> rows[current()].let { row ->
                        if (row is GroupRow.Header) false else { if (down && !held) open(row); true }
                    }
                    k.keyCode == KeyEvent.KEYCODE_DPAD_LEFT -> {
                        if (mine) leftPress.handle(k, hasLong = true) { long ->
                            if (long) {
                                val header = rows.take(current() + 1).indexOfLast { it is GroupRow.Header }.coerceAtLeast(0)
                                (header until rows.size).firstOrNull { rows[it] is GroupRow.Group }?.let { goTo(it, true) }
                            } else {
                                onLeft?.invoke() ?: focusManager.moveFocus(FocusDirection.Left)
                            }
                            true
                        }
                        true
                    }
                    RemoteKey.of(k.keyCode) == RemoteKey.OK -> { if (!down && mine) open(rows[current()]); true }
                    else -> false
                }
            }
            .focusable(),
        state = listState,
        contentPadding = PaddingValues(start = 8.dp, end = 8.dp, top = 18.dp, bottom = 18.dp),
    ) {
        itemsIndexed(rows, key = { _, row -> row.key }) { index, row ->
            val inUse = index == selectedIndex && row !is GroupRow.Header && (row !is GroupRow.Common || selected == CategoryIds.ALL_FAVORITES)
            val on = remember(row.key) { derivedStateOf { focused.value && highlight.value == row.key } }
            GroupEntry(
                text = when (row) {
                    is GroupRow.Common -> "★  " + row.name
                    is GroupRow.Header -> (if (row.expanded) "▾  " else "▸  ") + row.name
                    is GroupRow.Group -> (if (row.locked) "🔒 " else "") + row.name
                },
                inUse = inUse,
                highlighted = on,
                bold = row !is GroupRow.Group,
                color = when {
                    inUse -> extras.accentText
                    row is GroupRow.Header && row.groups.playlist.id != activePlaylistId -> extras.textMuted
                    row is GroupRow.Group -> extras.textSecondary
                    else -> extras.text
                },
                // Expanding / collapsing a playlist: its groups fade in and slide into place (and out again).
                modifier = Modifier.animateItem(fadeInSpec = tween(200), placementSpec = tween(220), fadeOutSpec = tween(150))
                    .padding(top = if (row is GroupRow.Header) HEADER_GAP else 0.dp)
                    .pointerInput(row) { detectTapGestures { open(row) } },
                indent = row is GroupRow.Group,
            )
        }
    }
}

private val ROW_HEIGHT = 36.dp
private val HEADER_GAP = 6.dp

/** The look of a [TvRowSurface]; [highlighted] is read while drawing, so a step does not compose anything. */
@Composable
private fun GroupEntry(text: String, inUse: Boolean, highlighted: State<Boolean>, bold: Boolean, color: Color, indent: Boolean, modifier: Modifier) {
    val look = rememberTvRowLook()
    val container = if (inUse) StreamsThemeExtras.current.selected else Color.Transparent
    Box(
        modifier.fillMaxWidth().height(ROW_HEIGHT)
            .drawWithContent { scale(if (highlighted.value) 1.02f else 1f) { drawTvRow(look, highlighted.value, container); this@drawWithContent.drawContent() } }
            .padding(start = if (indent) 20.dp else 12.dp, end = 10.dp),
        contentAlignment = Alignment.CenterStart,
    ) {
        BasicText(
            text,
            style = MaterialTheme.typography.bodyMedium.copy(fontWeight = if (bold || inUse) FontWeight.SemiBold else FontWeight.Normal),
            color = { if (highlighted.value) look.focusText else color },
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}
