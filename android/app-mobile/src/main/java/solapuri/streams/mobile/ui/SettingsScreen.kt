package solapuri.streams.mobile.ui

import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.foundation.layout.heightIn
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.zIndex
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import solapuri.streams.brand.Brand
import solapuri.streams.core.data.update.AppRelease
import solapuri.streams.core.designsystem.StreamsDimens
import solapuri.streams.core.designsystem.StreamsSwitch
import solapuri.streams.core.designsystem.StreamsThemeExtras
import solapuri.streams.core.player.OpenSourceNotices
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
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.MoreVert
import solapuri.streams.feature.catalog.SetText
import solapuri.streams.feature.catalog.SetToggle
import solapuri.streams.feature.catalog.SettingItem
import solapuri.streams.feature.catalog.SettingsBuilder
import solapuri.streams.feature.catalog.SettingsHost
import solapuri.streams.feature.catalog.SettingsPage
import solapuri.streams.feature.catalog.SettingsViewModel
import solapuri.streams.feature.catalog.UpdateViewModel
import solapuri.streams.feature.catalog.graphViewModel
import solapuri.streams.feature.catalog.rememberSettingsTree
import solapuri.streams.mobile.BuildConfig
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.abs

/**
 * Phone Settings, the same tree as on TV (analysis/tv-interface-spec.md › Settings). Portrait: the section list,
 * a section opens full screen with a back arrow. Landscape and tablets: sections on the left, the open section on
 * the right.
 */
@Composable
fun SettingsScreen(onAddPlaylist: () -> Unit, @Suppress("UNUSED_PARAMETER") onOpenParental: () -> Unit) {
    val vm = graphViewModel { SettingsViewModel(it) }
    val parental = graphViewModel { ParentalViewModel(it) }
    val updateVm = graphViewModel(key = "update") { UpdateViewModel(it) }
    val message by vm.message.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    var pinMode by remember { mutableStateOf<PinSetupMode?>(null) }
    var askUnlock by remember { mutableStateOf(false) }
    var accountFor by remember { mutableStateOf<Long?>(null) }
    var showLicences by remember { mutableStateOf(false) }
    var licenceText by remember { mutableStateOf<String?>(null) }
    var askBackup by remember { mutableStateOf(false) }
    var includeLogins by remember { mutableStateOf(false) }

    LaunchedEffect(message) {
        message?.let {
            Toast.makeText(context, it, Toast.LENGTH_LONG).show()
            vm.clearMessage()
        }
    }
    val exportLauncher = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri ->
        if (uri != null) scope.launch {
            try {
                val text = vm.exportBackup(includeLogins, "${Brand.DISPLAY_NAME} ${BuildConfig.VERSION_NAME}")
                withContext(Dispatchers.IO) {
                    context.contentResolver.openOutputStream(uri)?.use { it.write(text.toByteArray()) } ?: error("Cannot write file")
                }
                vm.report(if (includeLogins) "Backup saved (includes logins: keep the file private)." else "Backup saved.")
            } catch (e: Exception) {
                vm.reportError(e)
            }
        }
    }
    val importLauncher = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) scope.launch {
            try {
                val text = withContext(Dispatchers.IO) {
                    context.contentResolver.openInputStream(uri)?.use { it.readBytes().toString(Charsets.UTF_8) } ?: error("Cannot read file")
                }
                vm.restoreBackup(text)
            } catch (e: Exception) {
                vm.reportError(e)
            }
        }
    }

    val host = remember(onAddPlaylist) {
        object : SettingsHost {
            override fun addPlaylist() = onAddPlaylist()
            override fun showAccount(playlistId: Long) { accountFor = playlistId }
            override fun pinSetup(mode: PinSetupMode) { pinMode = mode }
            override fun unlockPin() { askUnlock = true }
            override fun licences() { showLicences = true }
            override fun openWebsite(url: String) = solapuri.streams.feature.catalog.openWebsite(context, url)
            override fun installUpdate(release: AppRelease) = updateVm.update(context, release)
            override val backup: () -> Unit = { askBackup = true }
            override val restore: () -> Unit = { importLauncher.launch(arrayOf("application/json", "text/plain", "*/*")) }
            override val clearImageCache: () -> Unit = {
                val loader = coil3.SingletonImageLoader.get(context)
                loader.memoryCache?.clear()
                scope.launch(Dispatchers.IO) { loader.diskCache?.clear() }
                vm.report("Logos cache cleared")
            }
        }
    }
    val (inputs, builder) = rememberSettingsTree("${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})", Brand.WEBSITE, host)
    val locked = inputs.options.requirePinForSettings && inputs.pinSet && !inputs.unlocked

    var stack by rememberSaveable { mutableStateOf(listOf(SettingsBuilder.ROOT)) }
    var choice by remember { mutableStateOf<SetChoice?>(null) }
    var editing by remember { mutableStateOf<SetText?>(null) }
    var confirming by remember { mutableStateOf<SetAction?>(null) }
    BackHandler(enabled = stack.size > 1) { stack = stack.dropLast(1) }
    val open: (String) -> Unit = { id -> stack = stack + id }

    if (locked) {
        Column(Modifier.fillMaxSize().padding(24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("Settings are locked", style = MaterialTheme.typography.titleMedium)
            TextButton(onClick = { askUnlock = true }) { Text("Enter PIN") }
        }
    } else {
        BoxWithConstraints(Modifier.fillMaxSize()) {
            if (maxWidth >= 600.dp) {
                // Landscape / tablet: sections left, the open section right.
                val section = stack.getOrNull(1)
                Row(Modifier.fillMaxSize()) {
                    SettingsPageList(builder.page(SettingsBuilder.ROOT, inputs), Modifier.width(300.dp).fillMaxHeight(), selected = section,
                        onOpen = { stack = listOf(SettingsBuilder.ROOT, it) }, onChoice = { choice = it }, onEdit = { editing = it }, onConfirm = { confirming = it })
                    VerticalDivider()
                    val current = if (stack.size > 1) stack.last() else "general"
                    Column(Modifier.weight(1f).fillMaxHeight()) {
                        PageHeader(builder.page(current, inputs).title, showBack = stack.size > 2) { stack = stack.dropLast(1) }
                        SettingsPageList(builder.page(current, inputs), Modifier.fillMaxSize(), onOpen = open,
                            onChoice = { choice = it }, onEdit = { editing = it }, onConfirm = { confirming = it })
                    }
                }
            } else {
                // Portrait: one page at a time.
                val page = builder.page(stack.last(), inputs)
                Column(Modifier.fillMaxSize()) {
                    if (stack.size > 1) PageHeader(page.title, showBack = true) { stack = stack.dropLast(1) }
                    SettingsPageList(page, Modifier.fillMaxSize(), onOpen = open, onChoice = { choice = it }, onEdit = { editing = it }, onConfirm = { confirming = it })
                }
            }
        }
    }

    choice?.let { c ->
        AlertDialog(
            onDismissRequest = { choice = null },
            title = { Text(c.title) },
            text = {
                // Long lists (colours, languages) scroll inside the dialog, opening at the selected option.
                // The note scrolls with them: in landscape it used to push all options but the first out of sight.
                val selectedIndex = c.options.indexOfFirst { it.first == c.selected }.coerceAtLeast(0)
                val listState = androidx.compose.foundation.lazy.rememberLazyListState(initialFirstVisibleItemIndex = (selectedIndex - 2).coerceAtLeast(0))
                LazyColumn(state = listState) {
                    items(c.options.size) { i ->
                        val (value, label) = c.options[i]
                        Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).selectable(value == c.selected, role = Role.RadioButton) { c.onPick(value); choice = null }, verticalAlignment = Alignment.CenterVertically) {
                            RadioButton(selected = value == c.selected, onClick = null, modifier = Modifier.padding(12.dp))
                            Text(label)
                        }
                    }
                    c.note?.let { item { Text(it, style = MaterialTheme.typography.bodySmall, color = StreamsThemeExtras.current.textMuted, modifier = Modifier.padding(top = 8.dp)) } }
                }
            },
            confirmButton = { TextButton(onClick = { choice = null }) { Text("Close") } },
        )
    }
    editing?.let { t ->
        var value by remember(t.id) { mutableStateOf(if (t.secret) "" else t.value) }
        AlertDialog(
            onDismissRequest = { editing = null },
            title = { Text(t.title) },
            text = {
                OutlinedTextField(
                    value = value, onValueChange = { value = it }, singleLine = true,
                    placeholder = { t.hint?.let { Text(it) } },
                    visualTransformation = if (t.secret) PasswordVisualTransformation() else VisualTransformation.None,
                    modifier = Modifier.fillMaxWidth(),
                )
            },
            confirmButton = { TextButton(onClick = { t.onSave(value.trim()); editing = null }) { Text("Save") } },
            dismissButton = { TextButton(onClick = { editing = null }) { Text("Cancel") } },
        )
    }
    confirming?.let { a ->
        AlertDialog(
            onDismissRequest = { confirming = null },
            title = { Text(a.title) },
            text = { Text(a.confirm.orEmpty()) },
            confirmButton = {
                TextButton(onClick = {
                    confirming = null
                    a.onClick()
                    if (a.destructive && stack.size > 1) stack = stack.dropLast(1)
                }) { Text(if (a.destructive) "Delete" else "OK", color = if (a.destructive) MaterialTheme.colorScheme.error else Color.Unspecified) }
            },
            dismissButton = { TextButton(onClick = { confirming = null }) { Text("Cancel") } },
        )
    }
    if (askBackup) {
        AlertDialog(
            onDismissRequest = { askBackup = false },
            title = { Text("Back up data") },
            text = {
                Column {
                    Text("Saves playlists, favourites, watch positions, locked groups and settings to a file. The PIN is never included.", style = MaterialTheme.typography.bodySmall)
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(checked = includeLogins, onCheckedChange = { includeLogins = it })
                        Text("Include logins (stored unencrypted in the file)", style = MaterialTheme.typography.bodySmall)
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = {
                    askBackup = false
                    exportLauncher.launch("${Brand.ID}-backup-${SimpleDateFormat("yyyyMMdd-HHmm", Locale.US).format(Date())}.json")
                }) { Text("Save") }
            },
            dismissButton = { TextButton(onClick = { askBackup = false }) { Text("Cancel") } },
        )
    }
    pinMode?.let { mode -> PinSetupDialog(mode, parental, onDismiss = { pinMode = null }) }
    if (askUnlock) PinDialog(title = "Parental controls", onDismiss = { askUnlock = false }, onSubmit = { parental.unlock(it) }, onSuccess = { askUnlock = false })
    accountFor?.let { id -> AccountDialog(id, onDismiss = { accountFor = null }) }
    if (showLicences) {
        AlertDialog(
            onDismissRequest = { showLicences = false },
            title = { Text("Open-source licences") },
            text = {
                LazyColumn(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    items(OpenSourceNotices.all) { n ->
                        Column {
                            Text(n.name, style = MaterialTheme.typography.titleSmall)
                            Text(n.licence, style = MaterialTheme.typography.bodySmall)
                            n.textAsset?.let { asset -> TextButton(onClick = { licenceText = OpenSourceNotices.readText(context, asset) }) { Text("View licence") } }
                        }
                    }
                }
            },
            confirmButton = { TextButton(onClick = { showLicences = false }) { Text("Close") } },
        )
    }
    licenceText?.let { text ->
        AlertDialog(
            onDismissRequest = { licenceText = null },
            text = { Text(text, style = MaterialTheme.typography.bodySmall, modifier = Modifier.verticalScroll(rememberScrollState())) },
            confirmButton = { TextButton(onClick = { licenceText = null }) { Text("Close") } },
        )
    }
}

@Composable
private fun PageHeader(title: String, showBack: Boolean, onBack: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        if (showBack) IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back") }
        Text(title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(start = if (showBack) 0.dp else 16.dp))
    }
    HorizontalDivider()
}

@Composable
private fun SettingsPageList(
    page: SettingsPage,
    modifier: Modifier,
    selected: String? = null,
    onOpen: (String) -> Unit,
    onChoice: (SetChoice) -> Unit,
    onEdit: (SetText) -> Unit,
    onConfirm: (SetAction) -> Unit,
) {
    // Each page opens at its top (not at the scroll position of the page shown before).
    val listState = androidx.compose.runtime.remember(page.id) { androidx.compose.foundation.lazy.LazyListState() }
    val drag = remember(listState) { RowDrag(listState) }
    LaunchedEffect(drag.key) { if (drag.key != null) drag.scrollAtEdges() }
    val items by rememberUpdatedState(page.items)
    val haptics = LocalHapticFeedback.current
    val dragging = if (page.items.none { it is SetMove }) Modifier else Modifier.pointerInput(drag) {
        detectDragGesturesAfterLongPress(
            onDragStart = { at -> if (drag.start(at.y, items)) haptics.performHapticFeedback(HapticFeedbackType.LongPress) },
            onDrag = { change, by ->
                change.consume()
                drag.moveBy(by)
            },
            onDragEnd = drag::stop,
            onDragCancel = drag::stop,
        )
    }
    // While a row is held, the finger moves the row and not the list.
    LazyColumn(modifier.then(dragging), state = listState, contentPadding = PaddingValues(bottom = 24.dp), userScrollEnabled = drag.key == null) {
        items(page.items, key = { page.id + it.id }, contentType = { it::class }) { item ->
            val key = page.id + item.id
            val move = when {
                item !is SetMove -> Modifier
                // The row under the finger follows it; the others slide aside.
                drag.key == key -> Modifier.zIndex(1f).graphicsLayer {
                    translationY = drag.offset
                    rotationZ = drag.lean
                    rotationX = -drag.tilt
                    // A little smaller than the full-width row, so it looks like a card in the hand.
                    scaleX = 1f - 0.05f * drag.lifted
                    scaleY = 1f - 0.05f * drag.lifted
                    shadowElevation = 14.dp.toPx() * drag.lifted
                    shape = RoundedCornerShape(StreamsDimens.RadiusCard)
                    clip = true
                }.background(StreamsThemeExtras.current.surfaces.containerHigh)
                else -> Modifier.animateItem(fadeInSpec = null, fadeOutSpec = null)
            }
            Box(move) {
                SettingListItem(item, selected = item is SetLink && item.target == selected, onOpen, onChoice, onEdit, onConfirm)
            }
        }
    }
}

/**
 * Hold and drag of a [SetMove] row: the order changes as the row passes the middle of its neighbours. The held row
 * lifts, tilts with the finger's movement like a card in the hand, and glides into its place when let go.
 */
private class RowDrag(private val list: LazyListState) {
    /** The row being dragged, and how far it is drawn from its place in the list. */
    var key by mutableStateOf<String?>(null)
        private set
    var offset by mutableFloatStateOf(0f)
        private set
    private var item: SetMove? = null

    /** The held row's look: tilt up/down and lean sideways in degrees, and how far it is lifted (0..1). */
    var tilt by mutableFloatStateOf(0f)
        private set
    var lean by mutableFloatStateOf(0f)
        private set
    var lifted by mutableFloatStateOf(0f)
        private set
    private var pull = Offset.Zero
    private var held = false

    /** Picks up the row at [y]; false when it is not one that moves. */
    fun start(y: Float, items: List<SettingItem>): Boolean {
        val row = list.layoutInfo.visibleItemsInfo.firstOrNull { y >= it.offset && y < it.offset + it.size } ?: return false
        item = items.getOrNull(row.index) as? SetMove ?: return false
        offset = 0f
        pull = Offset.Zero
        held = true
        key = row.key as String
        return true
    }

    fun moveBy(by: Offset) {
        if (!held) return
        offset += by.y
        pull += by
        swap()
    }

    /** Let go: the row glides into its place (see [scrollAtEdges]), then it is a normal row again. */
    fun stop() {
        held = false
    }

    private fun settle() {
        pull *= 0.8f
        tilt += ((pull.y * 0.45f).coerceIn(-12f, 12f) - tilt) * 0.25f
        lean += ((pull.x * 0.12f + pull.y * 0.05f).coerceIn(-4f, 4f) - lean) * 0.25f
        lifted += ((if (held) 1f else 0f) - lifted) * 0.25f
        if (held) return
        pull = Offset.Zero
        offset *= 0.72f
        if (abs(offset) < 0.5f && lifted < 0.02f) {
            key = null
            tilt = 0f
            lean = 0f
            lifted = 0f
        }
    }

    private fun swap() {
        val rows = list.layoutInfo.visibleItemsInfo
        val own = rows.firstOrNull { it.key == key } ?: return
        val middle = own.offset + offset + own.size / 2f
        val target = rows.firstOrNull { it.index != own.index && it.contentType == own.contentType && middle >= it.offset && middle < it.offset + it.size } ?: return
        val step = target.index - own.index
        // The row stays under the finger: its place in the list moves by this much.
        offset -= if (step > 0) target.offset + target.size - own.offset - own.size else target.offset - own.offset
        item?.onMove(step)
        // The list would otherwise follow its first row, which may be the one that moved.
        list.requestScrollToItem(list.firstVisibleItemIndex, list.firstVisibleItemScrollOffset)
    }

    /** Dragging near the top or bottom scrolls the list, faster closer to the edge. */
    suspend fun scrollAtEdges() {
        while (key != null) {
            withFrameNanos { }
            settle()
            if (!held) continue
            val info = list.layoutInfo
            val own = info.visibleItemsInfo.firstOrNull { it.key == key } ?: continue
            val top = own.offset + offset
            val above = info.viewportStartOffset + own.size - top
            val below = top + 2 * own.size - info.viewportEndOffset
            val by = when { above > 0 -> -above; below > 0 -> below; else -> continue } / 6f
            offset += list.scrollBy(by)
            swap()
        }
    }
}

/** More steps than any list has rows: the move stops at the first or last place. */
private const val MOVE_TO_END = 1_000_000

@Composable
private fun SettingListItem(
    item: SettingItem,
    selected: Boolean,
    onOpen: (String) -> Unit,
    onChoice: (SetChoice) -> Unit,
    onEdit: (SetText) -> Unit,
    onConfirm: (SetAction) -> Unit,
) {
    val extras = StreamsThemeExtras.current
    val colors = ListItemDefaults.colors(
        containerColor = if (selected) extras.surfaces.containerHigh else Color.Transparent,
        supportingColor = extras.textSecondary,
    )
    @Composable
    fun row(title: String, subtitle: String?, color: Color = Color.Unspecified, trailing: (@Composable () -> Unit)? = null, checked: Boolean? = null, onClick: (() -> Unit)?) {
        ListItem(
            headlineContent = { Text(title, color = color) },
            supportingContent = subtitle?.let { { Text(it, maxLines = 3) } },
            trailingContent = trailing,
            colors = colors,
            modifier = when {
                onClick == null -> Modifier
                checked != null -> Modifier.toggleable(checked, role = Role.Switch) { onClick() }
                else -> Modifier.clickable(onClick = onClick)
            },
        )
    }
    when (item) {
        is SetHeader -> Text(item.text, style = MaterialTheme.typography.labelLarge, color = extras.focusRing, modifier = Modifier.padding(start = 16.dp, top = 16.dp, bottom = 4.dp))
        is SetLink -> row(item.title, item.subtitle, color = if (item.enabled) Color.Unspecified else extras.textMuted, trailing = { Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, contentDescription = null) }) { if (item.enabled) onOpen(item.target) }
        is SetToggle -> row(item.title, item.subtitle, checked = item.checked.takeIf { item.enabled }, trailing = { StreamsSwitch(item.checked, enabled = item.enabled) }) {
            if (item.enabled) item.onChange(!item.checked)
        }
        is SetChoice -> row(item.title, item.selectedLabel, color = if (item.enabled) Color.Unspecified else extras.textMuted) { if (item.enabled) onChoice(item) }
        is SetText -> row(item.title, item.display ?: if (item.secret) "••••••" else item.value.ifEmpty { item.hint ?: "Not set" }) { onEdit(item) }
        is SetMove -> row(item.title, null, trailing = {
            Row {
                IconButton(onClick = { item.onMove(-1) }) { Icon(Icons.Filled.KeyboardArrowUp, contentDescription = "Move up") }
                IconButton(onClick = { item.onMove(1) }) { Icon(Icons.Filled.KeyboardArrowDown, contentDescription = "Move down") }
                var more by remember { mutableStateOf(false) }
                Box {
                    IconButton(onClick = { more = true }) { Icon(Icons.Filled.MoreVert, contentDescription = "More for ${item.title}") }
                    DropdownMenu(expanded = more, onDismissRequest = { more = false }) {
                        DropdownMenuItem(text = { Text("To the top") }, onClick = { more = false; item.onMove(-MOVE_TO_END) })
                        DropdownMenuItem(text = { Text("To the bottom") }, onClick = { more = false; item.onMove(MOVE_TO_END) })
                    }
                }
            }
        }, onClick = null)
        is SetAction -> row(item.title, item.subtitle, color = when { item.destructive -> MaterialTheme.colorScheme.error; item.highlight -> MaterialTheme.colorScheme.primary; else -> Color.Unspecified }) {
            if (item.confirm != null) onConfirm(item) else item.onClick()
        }
        is SetInfo -> row(item.title, item.value, onClick = null)
    }
}
