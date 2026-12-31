package solapuri.streams.tv.ui

import androidx.tv.material3.Icon
import androidx.compose.foundation.border
import androidx.compose.foundation.background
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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.focus.focusProperties
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.tv.material3.ClickableSurfaceDefaults
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Surface
import androidx.tv.material3.Text
import kotlinx.coroutines.delay
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.graphics.graphicsLayer
import kotlinx.coroutines.launch
import solapuri.streams.brand.Brand
import solapuri.streams.core.designsystem.StreamsThemeExtras
import solapuri.streams.core.player.OpenSourceNotices
import solapuri.streams.feature.catalog.AccountViewModel
import solapuri.streams.feature.catalog.ParentalViewModel
import solapuri.streams.feature.catalog.PinDialog
import solapuri.streams.feature.catalog.PinSetupDialog
import solapuri.streams.feature.catalog.PinSetupMode
import solapuri.streams.feature.catalog.SetAction
import solapuri.streams.feature.catalog.SetChoice
import solapuri.streams.feature.catalog.SetHeader
import solapuri.streams.feature.catalog.SetInfo
import solapuri.streams.feature.catalog.SetLink
import solapuri.streams.feature.catalog.SetMove
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.onPreviewKeyEvent
import solapuri.streams.feature.catalog.SetText
import solapuri.streams.feature.catalog.SetToggle
import solapuri.streams.feature.catalog.SettingItem
import solapuri.streams.feature.catalog.SettingsBuilder
import solapuri.streams.feature.catalog.SettingsHost
import solapuri.streams.feature.catalog.SettingsViewModel
import solapuri.streams.feature.catalog.Texts
import solapuri.streams.feature.catalog.graphViewModel
import solapuri.streams.feature.catalog.rememberSettingsTree
import solapuri.streams.tv.BuildConfig

/**
 * TV Settings (analysis/tv-interface-spec.md › Settings): a panel on the right, drawn over whatever is on screen
 * (the guide with its preview, or the full-screen player), so the stream keeps playing behind it. OK opens a page,
 * a choice list (radio buttons) or an edit box; Back goes up one step, and at the top closes Settings ([onClose]).
 */
@Composable
fun TvSettingsPanel(onAddPlaylist: () -> Unit, onClose: () -> Unit) {
    val context = LocalContext.current
    val extras = StreamsThemeExtras.current
    val settingsVm = graphViewModel { SettingsViewModel(it) }
    val parental = graphViewModel { ParentalViewModel(it) }
    val updateVm = graphViewModel(key = "update") { solapuri.streams.feature.catalog.UpdateViewModel(it) }
    val message by settingsVm.message.collectAsStateWithLifecycle()
    // Results (backup saved, restore summary, errors) stay on screen until OK: toasts are easy to miss on a TV.
    var notice by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(message) {
        message?.let {
            notice = it
            settingsVm.clearMessage()
        }
    }
    notice?.let { text ->
        AlertDialog(
            onDismissRequest = { notice = null },
            title = { androidx.compose.material3.Text(if (text.startsWith("Restored")) "Restore complete" else if (text.startsWith("Backup saved")) "Backup complete" else "Settings") },
            text = { androidx.compose.material3.Text(text) },
            confirmButton = { TextButton(onClick = { notice = null }) { androidx.compose.material3.Text("OK") } },
        )
    }

    var pinMode by remember { mutableStateOf<PinSetupMode?>(null) }
    var askUnlock by remember { mutableStateOf(false) }
    var accountFor by remember { mutableStateOf<Long?>(null) }
    var showLicences by remember { mutableStateOf(false) }
    // Back up / restore: a file in Download/Solapuri/Backup (TV boxes often have no file picker).
    var askBackup by remember { mutableStateOf(false) }
    var askRestore by remember { mutableStateOf(false) }
    val scope = androidx.compose.runtime.rememberCoroutineScope()
    val withStorage = rememberTvSavePermissions()
    val storage = remember { solapuri.streams.core.data.media.MediaStorage(context.applicationContext) }
    val host = remember(onAddPlaylist) {
        object : SettingsHost {
            override fun addPlaylist() = onAddPlaylist()
            override fun showAccount(playlistId: Long) { accountFor = playlistId }
            override fun pinSetup(mode: PinSetupMode) { pinMode = mode }
            override fun unlockPin() { askUnlock = true }
            override fun licences() { showLicences = true }
            override fun openWebsite(url: String) = solapuri.streams.feature.catalog.openWebsite(context, url)
            override fun installUpdate(release: solapuri.streams.core.data.update.AppRelease) = updateVm.update(context, release)
            override val backup: (() -> Unit) = { askBackup = true }
            override val restore: (() -> Unit) = { askRestore = true }
            override val clearImageCache: (() -> Unit) = {
                val loader = coil3.SingletonImageLoader.get(context)
                loader.memoryCache?.clear()
                scope.launch(kotlinx.coroutines.Dispatchers.IO) { loader.diskCache?.clear() }
                settingsVm.report("Logos cache cleared")
            }
            override val isTv: Boolean = true
        }
    }
    val doBackup: (Boolean) -> Unit = { logins ->
        withStorage {
            scope.launch {
                try {
                    val text = settingsVm.exportBackup(logins, "${Brand.DISPLAY_NAME} ${BuildConfig.VERSION_NAME}")
                    val stamp = java.text.SimpleDateFormat("yyyy-MM-dd_HH-mm", java.util.Locale.US).format(java.util.Date())
                    val name = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
                        storage.writeText(solapuri.streams.core.data.media.MediaStorage.BACKUP, "solapuri-backup-$stamp.json", "application/json", text)
                    }
                    settingsVm.report("Backup saved to Download/Solapuri/Backup/$name" + if (logins) " (includes logins: keep it private)" else "")
                } catch (e: Exception) {
                    settingsVm.reportError(e)
                }
            }
        }
    }
    val doRestore = rememberTvRestore(onText = { settingsVm.restoreBackup(it) }, onError = settingsVm::reportError)
    val (inputs, builder) = rememberSettingsTree("${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})", Brand.WEBSITE, host)

    val stack = remember { mutableStateListOf(SettingsBuilder.ROOT) }
    var choice by remember { mutableStateOf<SetChoice?>(null) }
    var editing by remember { mutableStateOf<SetText?>(null) }
    var confirming by remember { mutableStateOf<SetAction?>(null) }
    // Reorder groups: the row picked up with OK (Up/Down move it, OK drops it).
    var moving by remember { mutableStateOf<String?>(null) }
    val firstFocus = remember { FocusRequester() }
    val page = builder.page(stack.last(), inputs)
    // Settings locked by the parental PIN (Settings › Parental controls › Require PIN to open Settings).
    val locked = inputs.options.requirePinForSettings && inputs.pinSet && !inputs.unlocked

    val back: () -> Unit = {
        when {
            moving != null -> moving = null
            choice != null -> choice = null
            stack.size > 1 -> stack.removeAt(stack.lastIndex)
            else -> onClose()
        }
    }
    androidx.activity.compose.BackHandler(onBack = back)
    // The row each page was left from: going back highlights it again.
    val leftAt = remember { HashMap<String, String>() }
    // The row that takes the highlight: the choice in use, the row left from, or the first one that can (a page may start
    // with a switch that is off limits, like "Enable playlist" for the playlist in use).
    val startRow = choice?.let { c -> c.options.indexOfFirst { it.first == c.selected }.coerceAtLeast(0) }
        ?: page.items.indexOfFirst { it.id == leftAt[page.id] && it.takesFocus }.takeIf { it >= 0 }
        ?: page.items.indexOfFirst { it.takesFocus }.coerceAtLeast(0)
    val listState = androidx.compose.foundation.lazy.rememberLazyListState()
    LaunchedEffect(stack.size, stack.last(), choice?.id, locked) {
        // The row that takes the highlight has to be on screen (otherwise the highlight could fall through to the guide
        // behind Settings).
        listState.scrollToItem(if (locked || startRow < 6) 0 else startRow - 3)
        delay(60)
        runCatching { firstFocus.requestFocus() }
    }
    // The page behind can take the highlight while it is being built (back from Add playlist): the panel takes it back.
    val inPanel = remember { booleanArrayOf(false) }
    LaunchedEffect(Unit) {
        repeat(8) {
            delay(150)
            if (!inPanel[0]) runCatching { firstFocus.requestFocus() }
        }
    }
    // Reorder groups: the list follows the group being moved, keeping two rows above and below it in view. One loop for the
    // whole move, closing part of the distance in every frame: a held key glides (an animation per step kept restarting).
    val movingIndex by androidx.compose.runtime.rememberUpdatedState(moving?.let { id -> page.items.indexOfFirst { it.id == id } } ?: -1)
    val movingFocus = remember { FocusRequester() }
    LaunchedEffect(moving) {
        if (moving == null) return@LaunchedEffect
        while (true) {
            androidx.compose.runtime.withFrameNanos { }
            val index = movingIndex
            val info = listState.layoutInfo
            val row = info.visibleItemsInfo.firstOrNull { it.index == index }
            if (row == null) {
                if (index >= 0) {
                    listState.scrollToItem((index - 2).coerceAtLeast(0))
                    // Moved to the top or bottom, the row left the screen for a moment and lost the highlight.
                    androidx.compose.runtime.withFrameNanos { }
                    runCatching { movingFocus.requestFocus() }
                }
                continue
            }
            val upper = info.viewportStartOffset + row.size * 2
            val lower = info.viewportEndOffset - row.size * 2
            val by = when {
                row.offset < upper -> row.offset - upper
                row.offset + row.size > lower -> row.offset + row.size - lower
                else -> 0
            }
            if (by != 0) listState.scrollBy(if (kotlin.math.abs(by) < 4) by.toFloat() else by * 0.3f)
        }
    }

    // Settings › Appearance › User interface transparency: 100 = solid panel.
    val panelAlpha = inputs.options.uiOpacity / 100f
    Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.25f))) {
        Column(
            Modifier
                .align(Alignment.CenterEnd)
                .width(solapuri.streams.core.designsystem.StreamsDimens.TvSettingsPanelWidth)
                .fillMaxHeight()
                .background(extras.surfaces.container.copy(alpha = panelAlpha.coerceAtLeast(0.55f)))
                // The D-pad stays inside the panel (the guide behind it is not focusable while Settings is open).
                .focusProperties { onExit = { cancelFocusChange() } }
                .focusGroup()
                .onFocusChanged { inPanel[0] = it.hasFocus }
                // Left goes one step back, like everywhere (a group being moved uses the key itself).
                .onKeyEvent { e ->
                    val k = e.nativeKeyEvent
                    val left = k.keyCode == android.view.KeyEvent.KEYCODE_DPAD_LEFT && k.action == android.view.KeyEvent.ACTION_DOWN
                    if (left && k.repeatCount == 0) back()
                    left
                }
                // Slides in from the right when Settings opens.
                .enterAnimation(Unit, fromX = 80.dp, durationMs = 220),
        ) {
            Text(
                choice?.title ?: if (locked) "Settings" else page.title,
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.fillMaxWidth().padding(start = 28.dp, end = 22.dp, top = 24.dp, bottom = 12.dp),
            )
            val c = choice
            // Pages slide in from the right when opened and from the left when going back.
            val depth = stack.size + if (c != null) 1 else 0
            val lastDepth = remember { intArrayOf(depth) }
            val forward = depth >= lastDepth[0]
            SideEffect { lastDepth[0] = depth }
            LazyColumn(
                state = listState,
                contentPadding = PaddingValues(vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp),
                modifier = Modifier.enterAnimation(stack.last() + "|" + c?.id, fromX = if (forward) 36.dp else (-36).dp, durationMs = 180),
            ) {
                when {
                    locked -> item {
                        SettingRow("Settings are locked", "Enter the parental PIN", Modifier.focusRequester(firstFocus)) { askUnlock = true }
                    }
                    c != null -> {
                        itemsIndexed(c.options, key = { _, o -> o.first }) { index, (value, label) ->
                            SettingRow(label, null, if (index == startRow) Modifier.focusRequester(firstFocus) else Modifier, trailing = { Radio(value == c.selected) }) {
                                c.onPick(value)
                                choice = null
                            }
                        }
                        c.note?.let { note -> item { Text(note, style = MaterialTheme.typography.bodySmall, color = extras.textMuted, modifier = Modifier.padding(horizontal = 22.dp, vertical = 12.dp)) } }
                    }
                    else -> itemsIndexed(page.items, key = { _, it -> page.id + it.id }) { index, item ->
                        val focus = if (index == startRow) Modifier.focusRequester(firstFocus) else Modifier
                        // Reorder groups: the other rows slide aside as a group moves.
                        val slide = if (item is SetMove) Modifier.animateItem(fadeInSpec = null, fadeOutSpec = null) else Modifier
                        SettingItemRow(item, slide.then(focus).then(if (item.id == moving) Modifier.focusRequester(movingFocus) else Modifier), moving, onMoving = { moving = it }, onMoved = {
                            // The list would otherwise follow its first row, which may be the one that moved.
                            listState.requestScrollToItem(listState.firstVisibleItemIndex, listState.firstVisibleItemScrollOffset)
                        }, rowCount = page.items.size, onOpen = { leftAt[page.id] = item.id; leftAt.remove(it); stack.add(it) }, onChoice = { leftAt[page.id] = item.id; choice = it }, onEdit = { editing = it }, onConfirm = { confirming = it })
                    }
                }
            }
        }
    }

    editing?.let { t -> TextEditDialog(t, onDismiss = { editing = null }) }
    confirming?.let { a ->
        AlertDialog(
            onDismissRequest = { confirming = null },
            title = { androidx.compose.material3.Text(a.title) },
            text = { androidx.compose.material3.Text(a.confirm.orEmpty()) },
            confirmButton = { TextButton(onClick = { confirming = null; a.onClick(); if (a.destructive) stack.removeAt(stack.lastIndex) }) { androidx.compose.material3.Text(if (a.destructive) "Delete" else "OK") } },
            dismissButton = { TextButton(onClick = { confirming = null }) { androidx.compose.material3.Text("Cancel") } },
        )
    }
    if (askBackup) {
        AlertDialog(
            onDismissRequest = { askBackup = false },
            title = { androidx.compose.material3.Text("Back up data") },
            text = { androidx.compose.material3.Text("Saves playlists, favourites, watch positions, locked groups and settings to Download/Solapuri/Backup. The PIN is never included. Logins are stored unencrypted if you include them.") },
            confirmButton = { TextButton(onClick = { askBackup = false; doBackup(true) }) { androidx.compose.material3.Text("With logins") } },
            dismissButton = { TextButton(onClick = { askBackup = false; doBackup(false) }) { androidx.compose.material3.Text("Without logins") } },
        )
    }
    if (askRestore) {
        AlertDialog(
            onDismissRequest = { askRestore = false },
            title = { androidx.compose.material3.Text("Restore data") },
            text = { androidx.compose.material3.Text("Restores the newest backup in Download/Solapuri/Backup. Playlists already on this device are kept.") },
            confirmButton = { TextButton(onClick = { askRestore = false; doRestore() }) { androidx.compose.material3.Text("Restore") } },
            dismissButton = { TextButton(onClick = { askRestore = false }) { androidx.compose.material3.Text("Cancel") } },
        )
    }
    pinMode?.let { mode -> PinSetupDialog(mode, parental, onDismiss = { pinMode = null }) }
    if (askUnlock) PinDialog(title = "Parental controls", onDismiss = { askUnlock = false }, onSubmit = { parental.unlock(it) }, onSuccess = { askUnlock = false })
    accountFor?.let { id -> TvAccountDialog(id) { accountFor = null } }
    if (showLicences) {
        AlertDialog(
            onDismissRequest = { showLicences = false },
            title = { androidx.compose.material3.Text("Open-source licences") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    OpenSourceNotices.all.forEach { n -> androidx.compose.material3.Text("${n.name} · ${n.licence}") }
                }
            },
            confirmButton = { TextButton(onClick = { showLicences = false }) { androidx.compose.material3.Text("Close") } },
        )
    }
}

/** Whether the row can take the highlight (headers and rows that are off limits cannot). */
private val SettingItem.takesFocus: Boolean
    get() = when (this) {
        is SetHeader -> false
        is SetLink -> enabled
        is SetToggle -> enabled
        is SetChoice -> enabled
        else -> true
    }

@Composable
private fun SettingItemRow(
    item: SettingItem,
    modifier: Modifier,
    moving: String?,
    onMoving: (String?) -> Unit,
    onMoved: () -> Unit,
    rowCount: Int,
    onOpen: (String) -> Unit,
    onChoice: (SetChoice) -> Unit,
    onEdit: (SetText) -> Unit,
    onConfirm: (SetAction) -> Unit,
) {
    val extras = StreamsThemeExtras.current
    when (item) {
        is SetHeader -> Text(item.text, style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.Medium, color = extras.accentText, modifier = Modifier.padding(start = 28.dp, top = 16.dp, bottom = 4.dp))
        is SetLink -> SettingRow(item.title, item.subtitle, modifier, enabled = item.enabled, trailing = { Icon(solapuri.streams.core.designsystem.StreamsLineIcons.ChevronRight, contentDescription = null, modifier = Modifier.size(18.dp)) }) { onOpen(item.target) }
        is SetToggle -> SettingRow(item.title, item.subtitle, modifier, enabled = item.enabled, trailing = { TvSwitch(item.checked) }) { item.onChange(!item.checked) }
        is SetChoice -> SettingRow(item.title, item.selectedLabel, modifier, enabled = item.enabled) { onChoice(item) }
        is SetText -> SettingRow(item.title, item.display ?: if (item.secret) "••••••" else item.value.ifEmpty { item.hint ?: "Not set" }, modifier) { onEdit(item) }
        is SetAction -> SettingRow(item.title, item.subtitle, modifier, danger = item.destructive, accent = item.highlight) { if (item.confirm != null) onConfirm(item) else item.onClick() }
        is SetInfo -> SettingRow(item.title, item.value, modifier) {}
        is SetMove -> {
            val active = moving == item.id
            // The row in the hand is lifted and tips the way it moves, then swings back.
            val lifted = androidx.compose.animation.core.animateFloatAsState(if (active) 1f else 0f, solapuri.streams.core.designsystem.StreamsMotion.bouncy(), label = "lift")
            val tilt = remember { androidx.compose.animation.core.Animatable(0f) }
            val scope = rememberCoroutineScope()
            val move = { step: Int ->
                item.onMove(step)
                onMoved()
                scope.launch {
                    tilt.animateTo(if (step > 0) -9f else 9f, androidx.compose.animation.core.tween(70))
                    tilt.animateTo(0f, solapuri.streams.core.designsystem.StreamsMotion.bouncy())
                }
                Unit
            }
            val side = remember { solapuri.streams.core.data.RemotePress() }
            SettingRow(
                item.title,
                if (active) "▲ ▼ move · Hold ◀︎ top, ▶︎ bottom · OK drop" else null,
                modifier.graphicsLayer {
                    rotationX = tilt.value
                    rotationZ = tilt.value * 0.08f
                    scaleX = 1f + 0.03f * lifted.value
                    scaleY = 1f + 0.03f * lifted.value
                }.onPreviewKeyEvent { e ->
                    if (!active) return@onPreviewKeyEvent false
                    val k = e.nativeKeyEvent
                    val down = k.action == android.view.KeyEvent.ACTION_DOWN
                    val step = if (k.repeatCount > 0) solapuri.streams.core.data.heldStep(k.eventTime - k.downTime, rowCount) else 1
                    when (k.keyCode) {
                        android.view.KeyEvent.KEYCODE_DPAD_UP -> { if (down) move(-step); true }
                        android.view.KeyEvent.KEYCODE_DPAD_DOWN -> { if (down) move(step); true }
                        android.view.KeyEvent.KEYCODE_DPAD_LEFT, android.view.KeyEvent.KEYCODE_DPAD_RIGHT -> side.handle(k, hasLong = true) { long ->
                            if (long) move(if (k.keyCode == android.view.KeyEvent.KEYCODE_DPAD_LEFT) -rowCount else rowCount)
                            true
                        }
                        else -> false
                    }
                },
                accent = active,
                trailing = { Text("⇅", color = extras.textMuted) },
            ) { onMoving(if (active) null else item.id) }
        }
    }
}

/** One settings row: title, small grey value under it, optional control on the right; brand fill when focused. */
@Composable
private fun SettingRow(
    title: String,
    subtitle: String?,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    danger: Boolean = false,
    accent: Boolean = false,
    trailing: (@Composable () -> Unit)? = null,
    onClick: () -> Unit,
) {
    TvRowSurface(
        onClick = onClick,
        enabled = enabled,
        // The fill follows the row's content: one-line rows get a snug highlight, two-line rows grow with the text.
        modifier = modifier.fillMaxWidth().padding(horizontal = 14.dp),
        colors = tvRowColors(selected = accent, content = if (danger) StreamsThemeExtras.current.live else StreamsThemeExtras.current.text),
    ) {
        Row(Modifier.fillMaxWidth().heightIn(min = 40.dp).padding(horizontal = 14.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(title, style = MaterialTheme.typography.bodyMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                subtitle?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = androidx.tv.material3.LocalContentColor.current.copy(alpha = 0.7f), maxLines = 3, overflow = TextOverflow.Ellipsis) }
            }
            trailing?.let {
                Spacer(Modifier.width(10.dp))
                it()
            }
        }
    }
}

@Composable
private fun Radio(on: Boolean) {
    val extras = StreamsThemeExtras.current
    // Ring and dot follow the row colour, so they stay visible on the focused (primary) fill.
    val content = androidx.tv.material3.LocalContentColor.current
    val ring = if (on) (if (content == TvFocusText) content else extras.primary) else content.copy(alpha = 0.6f)
    Box(Modifier.size(20.dp).border(1.75.dp, ring, CircleShape), contentAlignment = Alignment.Center) {
        if (on) Box(Modifier.size(10.dp).clip(CircleShape).background(ring))
    }
}

/** Edit box for a text setting; the keyboard opens on OK in the field. */
@Composable
private fun TextEditDialog(item: SetText, onDismiss: () -> Unit) {
    var value by remember(item.id) { mutableStateOf(if (item.secret) "" else item.value) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { androidx.compose.material3.Text(item.title) },
        text = {
            TvEditable(Modifier.fillMaxWidth()) { m ->
                OutlinedTextField(
                    value = value,
                    onValueChange = { value = it },
                    singleLine = true,
                    placeholder = { item.hint?.let { androidx.compose.material3.Text(it) } },
                    visualTransformation = if (item.secret) PasswordVisualTransformation() else androidx.compose.ui.text.input.VisualTransformation.None,
                    modifier = m.fillMaxWidth(),
                )
            }
        },
        confirmButton = { TextButton(onClick = { item.onSave(value.trim()); onDismiss() }) { androidx.compose.material3.Text("Save") } },
        dismissButton = { TextButton(onClick = onDismiss) { androidx.compose.material3.Text("Cancel") } },
    )
}

/** Account information of a playlist (connections, expiry, status), asked from the server. */
@Composable
private fun TvAccountDialog(playlistId: Long, onDismiss: () -> Unit) {
    val vm = graphViewModel(key = "account-$playlistId") { AccountViewModel(it) }
    val state by vm.state.collectAsStateWithLifecycle()
    LaunchedEffect(playlistId) { vm.load(playlistId) }
    val info = state.info
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { androidx.compose.material3.Text(info?.name ?: "Account") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                when {
                    state.loading -> androidx.compose.material3.Text("Loading…")
                    info == null -> androidx.compose.material3.Text(state.error ?: "No details.")
                    else -> {
                        androidx.compose.material3.Text("${info.type} · ${info.server}")
                        info.username?.let { androidx.compose.material3.Text("User: $it") }
                        info.status?.let { androidx.compose.material3.Text("Status: $it") }
                        info.expiresAtMs?.let { androidx.compose.material3.Text("Expires: ${Texts.date(it)}") }
                        val conn = when {
                            info.activeConnections != null && info.maxConnections != null -> "${info.activeConnections} / ${info.maxConnections} in use"
                            info.maxConnections != null -> "${info.maxConnections} allowed"
                            else -> null
                        }
                        conn?.let { androidx.compose.material3.Text("Connections: $it") }
                        info.error?.let { androidx.compose.material3.Text(it) }
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { androidx.compose.material3.Text("Close") } },
    )
}
