package solapuri.streams.mobile.ui

import android.content.res.Configuration
import androidx.annotation.OptIn
import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.Role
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
import solapuri.streams.core.designsystem.StreamsDimens
import solapuri.streams.core.designsystem.StreamsLineIcons
import solapuri.streams.core.designsystem.StreamsThemeExtras
import solapuri.streams.core.designsystem.controlTween
import solapuri.streams.core.designsystem.pressScale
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
 * Phone/tablet Multiview: up to nine live channels that share the screen. Tap a window for its sound; the buttons on
 * top then act on it. Opened from the full-screen player, its channel is already in the first window.
 */
@Composable
fun MultiScreenScreen(onBack: () -> Unit) {
    val vm = graphViewModel(key = "multi") { MultiScreenViewModel(it) }
    val state by vm.state.collectAsStateWithLifecycle()
    val extras = StreamsThemeExtras.current
    val context = LocalContext.current
    // The picker is open: for a new window (ADD_WINDOW), or to change the channel of a window.
    // Saved: turning the phone keeps it open.
    var pickerFor by androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf<Int?>(null) }

    // Stop using provider connections while the screen is not visible; keep the display on while watching.
    // Turning the phone also stops the screen for a moment: the streams play on.
    val activity = androidx.activity.compose.LocalActivity.current
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { if (activity?.isChangingConfigurations != true) vm.pauseAll() }
    LifecycleEventEffect(Lifecycle.Event.ON_START) {
        vm.takeFromPlayer()
        vm.resumeAll()
    }
    val view = LocalView.current
    DisposableEffect(view) {
        view.keepScreenOn = true
        onDispose { view.keepScreenOn = false }
    }

    val config = LocalConfiguration.current
    val wide = config.orientation == Configuration.ORIENTATION_LANDSCAPE || config.screenWidthDp >= 600
    CompositionLocalProvider(LocalContentColor provides extras.text) {
        Column(Modifier.fillMaxSize().background(Color.Black).windowInsetsPadding(WindowInsets.safeDrawing)) {
            Row(Modifier.fillMaxWidth().height(56.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = onBack) { Icon(StreamsLineIcons.ArrowLeft, contentDescription = "Back", modifier = Modifier.size(StreamsDimens.IconBar)) }
                Text("Multiview", style = MaterialTheme.typography.titleLarge, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f).padding(start = 4.dp))
                val chosen = state.slots.firstOrNull { it.id == state.audioId }
                if (chosen != null) {
                    BarAction(StreamsLineIcons.Expand, "Full screen") {
                        vm.toFullScreen(chosen.id)?.let {
                            Playback.start(context, it, caller = PlayerHooks.Caller.MULTIVIEW)
                        }
                    }
                    BarAction(StreamsLineIcons.Tv, "Change") { pickerFor = chosen.id }
                    BarAction(StreamsLineIcons.Close, "Remove") { vm.remove(chosen.id) }
                }
                BarAction(StreamsLineIcons.Plus, "Add", enabled = !state.full, accent = true) { pickerFor = ADD_WINDOW }
            }
            state.exceededLimit?.let { limit ->
                Text(
                    "Your provider allows ${Texts.plural(limit, "stream")} at a time. Some windows may not play.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.error,
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp),
                )
            }
            val windows = state.slots.map { it.id } + if (state.slots.size < 2) listOf(ADD_WINDOW) else emptyList()
            MultiGrid(windows, wide, gap = 4.dp, modifier = Modifier.weight(1f).fillMaxWidth().padding(4.dp)) { id ->
                val slot = state.slots.firstOrNull { it.id == id }
                if (slot == null) {
                    AddWindow { pickerFor = ADD_WINDOW }
                } else {
                    SlotView(slot, vm.player(id), hasAudio = state.audioId == id, onSelect = { vm.selectAudio(id) }, onRetry = { vm.retry(id) })
                }
            }
        }
    }

    pickerFor?.let { target ->
        ChannelPickerSheet(
            vm = vm,
            onPick = { channel ->
                vm.add(channel, replace = target)
                pickerFor = null
            },
            onDismiss = { pickerFor = null },
        )
    }
}

/** A button of the bar with its name under it. */
@Composable
private fun BarAction(icon: ImageVector, label: String, enabled: Boolean = true, accent: Boolean = false, onClick: () -> Unit) {
    val extras = StreamsThemeExtras.current
    val interaction = remember { MutableInteractionSource() }
    val color = when { !enabled -> extras.textMuted; accent -> extras.accentText; else -> extras.text }
    Column(
        Modifier
            .pressScale(interaction, 0.9f)
            .clip(RoundedCornerShape(StreamsDimens.RadiusControl))
            .clickable(interactionSource = interaction, indication = null, enabled = enabled, role = Role.Button, onClick = onClick)
            .widthIn(min = 52.dp)
            .fillMaxHeight()
            .padding(horizontal = 6.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Icon(icon, contentDescription = null, tint = color, modifier = Modifier.size(20.dp))
        Text(label, style = MaterialTheme.typography.labelSmall, color = color, maxLines = 1, modifier = Modifier.padding(top = 2.dp))
    }
}

@Composable
private fun AddWindow(onClick: () -> Unit) {
    val extras = StreamsThemeExtras.current
    val interaction = remember { MutableInteractionSource() }
    val shape = RoundedCornerShape(StreamsDimens.RadiusCard)
    Column(
        Modifier
            .fillMaxSize()
            .pressScale(interaction)
            .clip(shape)
            .background(extras.surfaces.container)
            .border(1.dp, extras.divider, shape)
            .clickable(interactionSource = interaction, indication = null, role = Role.Button, onClick = onClick),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Icon(StreamsLineIcons.Plus, contentDescription = null, tint = extras.accentText, modifier = Modifier.size(28.dp))
        Text("Add channel", style = MaterialTheme.typography.titleSmall, color = extras.textSecondary, modifier = Modifier.padding(top = 6.dp))
    }
}

@OptIn(UnstableApi::class)
@Composable
private fun SlotView(slot: MultiSlot, player: Player?, hasAudio: Boolean, onSelect: () -> Unit, onRetry: () -> Unit) {
    val extras = StreamsThemeExtras.current
    val shape = RoundedCornerShape(StreamsDimens.RadiusPoster)
    val ring by animateColorAsState(if (hasAudio) extras.focusRing else Color.White.copy(alpha = 0.12f), controlTween(), label = "ring")
    Box(
        Modifier
            .fillMaxSize()
            .clip(shape)
            .background(Color.Black)
            .clickable(onClickLabel = "Turn sound on", onClick = onSelect),
    ) {
        if (player != null) {
            AndroidView(
                factory = { ctx ->
                    PlayerView(ctx).apply {
                        useController = false
                        resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
                        setShutterBackgroundColor(android.graphics.Color.BLACK)
                        isClickable = false
                        isFocusable = false
                    }
                },
                update = { it.player = player },
                onRelease = { it.player = null },
                modifier = Modifier.fillMaxSize(),
            )
        }
        when {
            slot.error != null -> Column(
                Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.7f)).padding(8.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center,
            ) {
                Text(slot.error!!, style = MaterialTheme.typography.bodySmall, color = Color.White, textAlign = TextAlign.Center, maxLines = 3, overflow = TextOverflow.Ellipsis)
                StreamsTextButton("Retry", onClick = onRetry)
            }
            slot.loading -> CircularProgressIndicator(Modifier.align(Alignment.Center).size(28.dp), color = extras.primary, strokeWidth = 2.5.dp)
        }
        Row(
            Modifier.align(Alignment.BottomStart).padding(6.dp).background(Color.Black.copy(alpha = 0.6f), CircleShape).padding(horizontal = 8.dp, vertical = 3.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (hasAudio) Icon(StreamsLineIcons.Sound, contentDescription = "Sound on", tint = extras.accentText, modifier = Modifier.padding(end = 4.dp).size(14.dp))
            Text(slot.channel.name, style = MaterialTheme.typography.labelSmall, color = Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Box(Modifier.fillMaxSize().border(if (hasAudio) 2.dp else 1.dp, ring, shape))
    }
}

/** Choose a channel: by group, or by name in every playlist. */
@kotlin.OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ChannelPickerSheet(vm: MultiScreenViewModel, onPick: (Channel) -> Unit, onDismiss: () -> Unit) {
    val categories by vm.pickerCategories.collectAsStateWithLifecycle()
    val selected by vm.selectedPickerCategory.collectAsStateWithLifecycle()
    val channels by vm.pickerChannels.collectAsStateWithLifecycle()
    val playlists by vm.playlists.collectAsStateWithLifecycle()
    val query by vm.query.collectAsStateWithLifecycle()
    val extras = StreamsThemeExtras.current
    val keyboard = LocalSoftwareKeyboardController.current
    val list = rememberLazyListState()
    var opened by androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        if (!opened) vm.setQuery("")
        opened = true
    }
    LaunchedEffect(list.isScrollInProgress) { if (list.isScrollInProgress) keyboard?.hide() }
    StreamsBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.fillMaxWidth().fillMaxHeight(0.92f).imePadding()) {
            OutlinedTextField(
                value = query,
                onValueChange = vm::setQuery,
                singleLine = true,
                leadingIcon = { Icon(StreamsLineIcons.Search, contentDescription = null, modifier = Modifier.size(StreamsDimens.IconList)) },
                trailingIcon = if (query.isEmpty()) null else ({ IconButton(onClick = { vm.setQuery("") }) { Icon(StreamsLineIcons.Close, contentDescription = "Clear search", modifier = Modifier.size(StreamsDimens.IconList)) } }),
                placeholder = { Text(if (playlists.size > 1) "Search channels in all playlists" else "Search channels") },
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                keyboardActions = KeyboardActions(onSearch = { keyboard?.hide() }),
                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 8.dp),
            )
            val searching = query.trim().length >= 2
            if (!searching) CategoryChips(categories, selected, vm::selectPickerCategory)
            if (channels.isEmpty()) EmptyMessage(if (searching) "No channel found for \"${query.trim()}\"" else "No channels")
            LazyColumn(Modifier.fillMaxWidth(), state = list) {
                items(channels, key = { "${it.playlistId}/${it.id}" }) { c ->
                    Row(
                        Modifier.fillMaxWidth().clickable { onPick(c) }.padding(horizontal = 16.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        LogoBadge(c.logo, c.name, 40.dp)
                        Column {
                            Text(c.name, style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            if (searching && playlists.size > 1) playlists.firstOrNull { it.id == c.playlistId }?.let {
                                Text(it.name, style = MaterialTheme.typography.bodySmall, color = extras.textSecondary, maxLines = 1)
                            }
                        }
                    }
                }
            }
        }
    }
}