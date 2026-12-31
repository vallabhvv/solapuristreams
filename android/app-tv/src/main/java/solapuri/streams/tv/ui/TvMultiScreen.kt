package solapuri.streams.tv.ui

import androidx.activity.compose.BackHandler
import androidx.annotation.OptIn
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.focusGroup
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
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import androidx.tv.material3.Border
import androidx.tv.material3.Button
import androidx.tv.material3.ButtonDefaults
import androidx.tv.material3.ClickableSurfaceDefaults
import androidx.tv.material3.Icon
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Surface
import androidx.tv.material3.Text
import kotlinx.coroutines.delay
import solapuri.streams.core.designsystem.StreamsLineIcons
import solapuri.streams.core.designsystem.StreamsThemeExtras
import solapuri.streams.core.model.Channel
import solapuri.streams.core.player.Playback
import solapuri.streams.core.player.PlayerHooks
import solapuri.streams.feature.catalog.MultiGrid
import solapuri.streams.feature.catalog.MultiScreenViewModel
import solapuri.streams.feature.catalog.MultiSlot
import solapuri.streams.feature.catalog.Texts
import solapuri.streams.feature.catalog.graphViewModel

/** The window that adds a channel, among the windows with one (their ids start at 1). */
private const val ADD_WINDOW = 0

/**
 * TV Multiview: up to nine live channels that share the screen. OK on a window gives it the sound; holding OK opens
 * its options. Opened from the full-screen player, its channel is already in the first window. Streams stop when
 * this section is left.
 */
@Composable
fun TvMultiScreen() {
    val vm = graphViewModel(key = "tv-multi") { MultiScreenViewModel(it) }
    val state by vm.state.collectAsStateWithLifecycle()
    val extras = StreamsThemeExtras.current
    val context = LocalContext.current
    // The picker is open: for a new window (ADD_WINDOW), or to change the channel of a window.
    var pickerFor by remember { mutableStateOf<Int?>(null) }
    var menuFor by remember { mutableStateOf<Pair<MultiSlot, Rect?>?>(null) }

    // The view model outlives this section on TV, so release the provider connections when it is left.
    DisposableEffect(Unit) {
        vm.takeFromPlayer()
        vm.resumeAll()
        onDispose {
            // The guide goes on with the channel that had the sound.
            solapuri.streams.core.player.PlayerHandoff.fromMultiview = vm.soundChannel()
            vm.pauseAll()
        }
    }
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { vm.pauseAll() }
    LifecycleEventEffect(Lifecycle.Event.ON_START) { vm.resumeAll() }
    val view = LocalView.current
    DisposableEffect(view) {
        view.keepScreenOn = true
        onDispose { view.keepScreenOn = false }
    }

    val first = remember { FocusRequester() }
    // The highlight starts on the first window, and comes back to the windows when the picker or a window closes.
    LaunchedEffect(pickerFor == null, state.slots.size) {
        if (pickerFor != null) return@LaunchedEffect
        delay(80)
        runCatching { first.requestFocus() }
    }

    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                Text("Multiview", style = MaterialTheme.typography.titleLarge)
                Button(onClick = { pickerFor = ADD_WINDOW }, enabled = !state.full, colors = tvButtonColors(), shape = ButtonDefaults.shape(TvRowShape), border = tvButtonBorder(), scale = tvButtonScale(), contentPadding = PaddingValues(horizontal = 14.dp, vertical = 6.dp)) {
                    Icon(StreamsLineIcons.Plus, contentDescription = null, modifier = Modifier.padding(end = 6.dp).size(18.dp))
                    Text("Add channel", style = MaterialTheme.typography.labelLarge)
                }
                val limit = state.exceededLimit
                Text(
                    if (limit != null) "Your provider allows ${Texts.plural(limit, "stream")} at a time. Some windows may not play." else "OK: sound  ·  Hold OK: full screen, change, remove",
                    style = MaterialTheme.typography.bodySmall,
                    color = if (limit != null) MaterialTheme.colorScheme.error else extras.textSecondary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            Spacer(Modifier.height(12.dp))
            val windows = state.slots.map { it.id } + if (state.slots.size < 2) listOf(ADD_WINDOW) else emptyList()
            MultiGrid(windows, wide = true, gap = 8.dp, modifier = Modifier.weight(1f).fillMaxWidth()) { id ->
                val slot = state.slots.firstOrNull { it.id == id }
                val focus = if (id == windows.first()) Modifier.focusRequester(first) else Modifier
                if (slot == null) {
                    Window(hasAudio = false, onClick = { pickerFor = ADD_WINDOW }, onLongClick = {}, modifier = focus) {
                        Column(Modifier.align(Alignment.Center), horizontalAlignment = Alignment.CenterHorizontally) {
                            Icon(StreamsLineIcons.Plus, contentDescription = null, tint = extras.accentText, modifier = Modifier.size(32.dp))
                            Text("Add channel", style = MaterialTheme.typography.titleMedium, color = extras.textSecondary, modifier = Modifier.padding(top = 6.dp))
                        }
                    }
                } else {
                    TvSlot(
                        slot, vm.player(id), hasAudio = state.audioId == id,
                        onClick = { if (slot.error != null) vm.retry(id) else vm.selectAudio(id) },
                        onLongClick = { menuFor = slot to it },
                        modifier = focus,
                    )
                }
            }
        }
        pickerFor?.let { target ->
            TvChannelPicker(vm, onPick = { vm.add(it, replace = target); pickerFor = null }, onClose = { pickerFor = null })
        }
    }
    menuFor?.let { (slot, bounds) ->
        TvOptionsMenu(
            title = slot.channel.name, subtitle = "Multiview", anchor = bounds, onDismiss = { menuFor = null },
            items = listOf(
                TvMenuItem("Full screen", StreamsLineIcons.Expand) {
                    vm.toFullScreen(slot.id)?.let {
                        Playback.start(context, it, caller = PlayerHooks.Caller.MULTIVIEW)
                    }
                },
                TvMenuItem("Change channel", StreamsLineIcons.Tv) { pickerFor = slot.id },
                TvMenuItem("Remove", StreamsLineIcons.Close) { vm.remove(slot.id) },
            ),
        )
    }
}

@Composable
private fun Window(hasAudio: Boolean, onClick: () -> Unit, onLongClick: () -> Unit, modifier: Modifier, content: @Composable androidx.compose.foundation.layout.BoxScope.() -> Unit) {
    val extras = StreamsThemeExtras.current
    val shape = MaterialTheme.shapes.small
    Surface(
        onClick = onClick,
        onLongClick = onLongClick,
        modifier = modifier.fillMaxSize(),
        shape = ClickableSurfaceDefaults.shape(shape),
        colors = ClickableSurfaceDefaults.colors(containerColor = Color.Black, focusedContainerColor = Color.Black),
        border = ClickableSurfaceDefaults.border(
            border = Border(BorderStroke(if (hasAudio) 2.dp else 1.dp, if (hasAudio) extras.focusRing.copy(alpha = 0.6f) else Color.White.copy(alpha = 0.12f)), shape = shape),
            focusedBorder = Border(BorderStroke(3.dp, extras.focusRing), shape = shape),
        ),
        scale = ClickableSurfaceDefaults.scale(focusedScale = 1f),
    ) { Box(Modifier.fillMaxSize(), content = content) }
}

@OptIn(UnstableApi::class)
@Composable
private fun TvSlot(slot: MultiSlot, player: Player?, hasAudio: Boolean, onClick: () -> Unit, onLongClick: (Rect?) -> Unit, modifier: Modifier) {
    val extras = StreamsThemeExtras.current
    val bounds = remember { arrayOfNulls<Rect>(1) }
    Window(hasAudio, onClick, { onLongClick(bounds[0]) }, modifier.onGloballyPositioned { bounds[0] = it.boundsInWindow() }) {
        if (player != null) {
            AndroidView(
                factory = { ctx ->
                    PlayerView(ctx).apply {
                        useController = false
                        resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
                        setShutterBackgroundColor(android.graphics.Color.BLACK)
                        isFocusable = false
                        descendantFocusability = android.view.ViewGroup.FOCUS_BLOCK_DESCENDANTS
                    }
                },
                update = { it.player = player },
                onRelease = { it.player = null },
                modifier = Modifier.fillMaxSize(),
            )
        }
        when {
            slot.error != null -> Text(
                slot.error + "\nOK to retry",
                style = MaterialTheme.typography.bodyMedium,
                color = Color.White,
                textAlign = TextAlign.Center,
                modifier = Modifier.align(Alignment.Center).background(Color.Black.copy(alpha = 0.7f)).padding(12.dp),
            )
            slot.loading -> androidx.compose.material3.CircularProgressIndicator(Modifier.align(Alignment.Center).size(32.dp), color = extras.primary, strokeWidth = 3.dp)
        }
        Row(
            Modifier.align(Alignment.BottomStart).padding(8.dp).background(Color.Black.copy(alpha = 0.6f), CircleShape).padding(horizontal = 10.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (hasAudio) Icon(StreamsLineIcons.Sound, contentDescription = "Sound on", tint = extras.accentText, modifier = Modifier.padding(end = 6.dp).size(16.dp))
            Text(slot.channel.name, style = MaterialTheme.typography.labelMedium, color = Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

/** Choose a channel over the windows (they go on playing): by name in every playlist, or by group. */
@Composable
private fun TvChannelPicker(vm: MultiScreenViewModel, onPick: (Channel) -> Unit, onClose: () -> Unit) {
    val categories by vm.pickerCategories.collectAsStateWithLifecycle()
    val selected by vm.selectedPickerCategory.collectAsStateWithLifecycle()
    val channels by vm.pickerChannels.collectAsStateWithLifecycle()
    val playlists by vm.playlists.collectAsStateWithLifecycle()
    val query by vm.query.collectAsStateWithLifecycle()
    val extras = StreamsThemeExtras.current
    val keyboard = LocalSoftwareKeyboardController.current
    val searching = query.trim().length >= 2
    BackHandler { if (query.isNotEmpty()) vm.setQuery("") else onClose() }
    val box = remember { FocusRequester() }
    val firstChannel = remember { FocusRequester() }
    var toResults by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        vm.setQuery("")
        delay(60)
        runCatching { box.requestFocus() }
    }
    LaunchedEffect(toResults, channels) {
        if (!toResults) return@LaunchedEffect
        delay(350) // the search itself
        if (channels.isNotEmpty()) runCatching { firstChannel.requestFocus() }
        toResults = false
    }
    val list = rememberLazyListState()
    LaunchedEffect(selected, query) { list.scrollToItem(0) }

    Column(
        Modifier
            .fillMaxSize()
            .background(extras.surfaces.background)
            .focusProperties { onExit = { cancelFocusChange() } }
            .focusGroup(),
    ) {
        Text("Choose a channel", style = MaterialTheme.typography.titleLarge)
        Spacer(Modifier.height(10.dp))
        TvEditable(Modifier.fillMaxWidth(0.6f).focusRequester(box), shape = TvRowShape) { field ->
            androidx.compose.material3.OutlinedTextField(
                value = query,
                onValueChange = vm::setQuery,
                singleLine = true,
                shape = TvRowShape,
                placeholder = { androidx.compose.material3.Text(if (playlists.size > 1) "Search channels in all playlists" else "Search channels", color = extras.textMuted) },
                colors = androidx.compose.material3.OutlinedTextFieldDefaults.colors(
                    unfocusedBorderColor = Color.White.copy(alpha = 0.14f),
                    focusedBorderColor = extras.focusRing,
                    unfocusedContainerColor = extras.surfaces.containerLow,
                    focusedContainerColor = extras.surfaces.containerLow,
                ),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                keyboardActions = KeyboardActions(onSearch = { keyboard?.hide(); toResults = true }),
                modifier = field.fillMaxWidth(),
            )
        }
        Spacer(Modifier.height(10.dp))
        Row(Modifier.fillMaxSize()) {
            if (!searching) {
                LazyColumn(Modifier.width(260.dp).fillMaxHeight()) {
                    items(categories, key = { it.id }) { c ->
                        TvRowSurface(onClick = { vm.selectPickerCategory(c.id) }, modifier = Modifier.fillMaxWidth().height(40.dp), colors = tvRowColors(selected = c.id == selected)) {
                            Box(Modifier.padding(horizontal = 14.dp), contentAlignment = Alignment.CenterStart) { Text(c.name, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis) }
                        }
                    }
                }
                Spacer(Modifier.width(16.dp))
            }
            LazyColumn(Modifier.weight(1f).fillMaxHeight(), state = list) {
                if (channels.isEmpty()) item(key = "empty") { Text(if (searching) "No channel found for \"${query.trim()}\"" else "No channels", color = extras.textSecondary, modifier = Modifier.padding(16.dp)) }
                itemsIndexed(channels, key = { _, c -> "${c.playlistId}/${c.id}" }) { i, c ->
                    TvRowSurface(onClick = { onPick(c) }, modifier = Modifier.fillMaxWidth().height(48.dp).then(if (i == 0) Modifier.focusRequester(firstChannel) else Modifier)) {
                        Row(Modifier.fillMaxSize().padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                            TvLogo(c.logo, c.name, 32.dp)
                            Spacer(Modifier.width(12.dp))
                            Text(c.name, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                            if (searching && playlists.size > 1) playlists.firstOrNull { it.id == c.playlistId }?.let { Text(it.name, style = MaterialTheme.typography.labelMedium, maxLines = 1) }
                        }
                    }
                }
            }
        }
    }
}