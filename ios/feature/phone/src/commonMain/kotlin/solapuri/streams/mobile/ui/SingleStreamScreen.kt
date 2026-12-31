package solapuri.streams.mobile.ui

import solapuri.streams.feature.catalog.sharedViewModel
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExposedDropdownMenu
import androidx.compose.material3.ExposedDropdownMenuAnchorType
import androidx.compose.material3.ExposedDropdownMenuBox
import androidx.compose.material3.ExposedDropdownMenuDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import solapuri.streams.core.designsystem.StreamsDimens
import solapuri.streams.core.designsystem.StreamsLineIcons
import solapuri.streams.core.designsystem.StreamsMotion
import solapuri.streams.core.designsystem.StreamsThemeExtras
import solapuri.streams.core.designsystem.controlTween
import solapuri.streams.core.designsystem.pressScale
import solapuri.streams.core.designsystem.staggeredEnter
import solapuri.streams.core.model.StreamDrm
import solapuri.streams.core.model.StreamLink
import solapuri.streams.feature.catalog.HistorySort
import solapuri.streams.feature.catalog.ON_IOS
import solapuri.streams.feature.catalog.SingleStreamViewModel

/** Single stream: plays any stream by its address, without a playlist; the clock opens what was played before. */
@Composable
fun SingleStreamScreen(onBack: () -> Unit) {
    val vm = sharedViewModel { SingleStreamViewModel(it) }
    var showHistory by rememberSaveable { mutableStateOf(false) }
    PlatformBackHandler(enabled = showHistory) { showHistory = false }
    CompositionLocalProvider(LocalContentColor provides StreamsThemeExtras.current.text) {
        Box(Modifier.fillMaxSize().background(StreamsThemeExtras.current.surfaces.background).windowInsetsPadding(WindowInsets.safeDrawing)) {
            AnimatedContent(
                showHistory,
                transitionSpec = {
                    val from = if (targetState) 1 else -1
                    (fadeIn(tween(StreamsMotion.MEDIUM)) + slideInHorizontally(tween(StreamsMotion.MEDIUM, easing = StreamsMotion.Standard)) { from * it / 6 }) togetherWith
                        (fadeOut(tween(StreamsMotion.FAST)) + slideOutHorizontally(tween(StreamsMotion.MEDIUM, easing = StreamsMotion.Standard)) { -from * it / 6 })
                },
                label = "singleStream",
            ) { history ->
                if (history) StreamHistoryPage(vm, onBack = { showHistory = false }, onEdit = { link -> vm.edit { link }; showHistory = false })
                else StreamForm(vm, onBack, onHistory = { showHistory = true })
            }
        }
    }
}

@Composable
private fun StreamForm(vm: SingleStreamViewModel, onBack: () -> Unit, onHistory: () -> Unit) {
    val link by vm.form.collectAsStateWithLifecycle()
    val error by vm.error.collectAsStateWithLifecycle()
    val saves by vm.savesHistory.collectAsStateWithLifecycle()
    val start = solapuri.streams.feature.catalog.LocalPlay.current
    val play = { vm.request()?.let { start(it) }; Unit }
    Box(Modifier.fillMaxSize().imePadding(), contentAlignment = Alignment.TopCenter) {
        Column(Modifier.fillMaxSize()) {
            StreamsTopBar(
                title = "Single stream",
                navigationIcon = StreamsLineIcons.ArrowLeft, navigationDescription = "Back", onNavigation = onBack,
            ) { if (saves) BarIconButton(StreamsLineIcons.History, "History", onHistory) }
            Column(
                Modifier.widthIn(max = 640.dp).fillMaxWidth().align(Alignment.CenterHorizontally).verticalScroll(rememberScrollState()).padding(horizontal = StreamsDimens.ScreenMargin).padding(top = 8.dp, bottom = 96.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                StreamField("Media stream URL", link.url, Modifier.staggeredEnter(0), error = error, onGo = play) { v -> vm.edit { it.copy(url = v) } }
                StreamField("Cookie", link.cookie, Modifier.staggeredEnter(1)) { v -> vm.edit { it.copy(cookie = v) } }
                StreamField("Referer", link.referer, Modifier.staggeredEnter(2), onGo = if (ON_IOS) play else null) { v -> vm.edit { it.copy(referer = v) } }
                // iPhone and iPad: VLC sends no Origin and plays no protected streams.
                if (!ON_IOS) StreamField("Origin", link.origin, Modifier.staggeredEnter(3)) { v -> vm.edit { it.copy(origin = v) } }
                if (!ON_IOS) StreamField(if (link.drmScheme == StreamDrm.CLEARKEY) "DRM license URL or keys (kid:key)" else "DRM license URL", link.license, Modifier.staggeredEnter(4), onGo = play) { v -> vm.edit { it.copy(license = v) } }
                Row(Modifier.staggeredEnter(5), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    StreamChoice("User-Agent", link.agent, StreamLink.AGENTS.keys.toList(), Modifier.weight(1f)) { v -> vm.edit { it.copy(agent = v) } }
                    if (!ON_IOS) StreamChoice("DRM scheme", link.drmScheme, StreamLink.DRM_SCHEMES, Modifier.weight(1f), { s -> s.replaceFirstChar { it.uppercase() } }) { v -> vm.edit { it.copy(drmScheme = v) } }
                }
                AnimatedVisibility(link.agent == StreamLink.CUSTOM, enter = expandVertically() + fadeIn(), exit = shrinkVertically() + fadeOut()) {
                    StreamField("Your User-Agent", link.customAgent, onGo = play) { v -> vm.edit { it.copy(customAgent = v) } }
                }
                Text("Only the address is needed. Fill in the rest when the stream asks for it.", style = MaterialTheme.typography.bodySmall, color = StreamsThemeExtras.current.textMuted, modifier = Modifier.staggeredEnter(6))
            }
        }
        PlayButton(ready = link.url.isNotBlank(), onClick = play, modifier = Modifier.align(Alignment.BottomEnd).padding(20.dp).staggeredEnter(6))
    }
}

@Composable
private fun StreamField(label: String, value: String, modifier: Modifier = Modifier, error: String? = null, onGo: (() -> Unit)? = null, onChange: (String) -> Unit) {
    OutlinedTextField(
        value = value, onValueChange = { onChange(it.replace("\n", "").replace("\r", "")) },
        label = { Text(label) },
        // Long addresses stay readable; Enter plays instead of starting a new line.
        maxLines = 3,
        isError = error != null,
        supportingText = error?.let { { Text(it) } },
        trailingIcon = if (value.isEmpty()) null else ({ IconButton(onClick = { onChange("") }) { Icon(StreamsLineIcons.Close, contentDescription = "Clear $label", modifier = Modifier.size(StreamsDimens.IconList)) } }),
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = if (onGo != null) ImeAction.Go else ImeAction.Next, autoCorrectEnabled = false),
        keyboardActions = KeyboardActions(onGo = { onGo?.invoke() }),
        shape = RoundedCornerShape(StreamsDimens.RadiusControl),
        modifier = modifier.fillMaxWidth(),
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun StreamChoice(label: String, value: String, options: List<String>, modifier: Modifier, name: (String) -> String = { it }, onPick: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    ExposedDropdownMenuBox(open, { open = it }, modifier) {
        OutlinedTextField(
            value = name(value), onValueChange = {}, readOnly = true, singleLine = true, label = { Text(label) },
            trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(open) },
            shape = RoundedCornerShape(StreamsDimens.RadiusControl),
            modifier = Modifier.menuAnchor(ExposedDropdownMenuAnchorType.PrimaryNotEditable).fillMaxWidth(),
        )
        ExposedDropdownMenu(open, { open = false }, containerColor = StreamsThemeExtras.current.surfaces.containerHigh, matchAnchorWidth = false) {
            options.forEach { o ->
                DropdownMenuItem(
                    text = { Text(name(o), color = if (o == value) StreamsThemeExtras.current.accentText else StreamsThemeExtras.current.text) },
                    onClick = { onPick(o); open = false },
                )
            }
        }
    }
}

/** The big play button; it takes the theme's colour once there is an address. */
@Composable
private fun PlayButton(ready: Boolean, onClick: () -> Unit, modifier: Modifier) {
    val extras = StreamsThemeExtras.current
    val interaction = remember { MutableInteractionSource() }
    val fill by animateColorAsState(if (ready) extras.primary else extras.surfaces.containerHigh, controlTween(), label = "playFill")
    val tint by animateColorAsState(if (ready) extras.onPrimary else extras.textMuted, controlTween(), label = "playTint")
    val shape = RoundedCornerShape(18.dp)
    Box(
        modifier.pressScale(interaction, 0.9f).size(64.dp).shadow(8.dp, shape).background(fill, shape)
            .clickable(interactionSource = interaction, indication = null, role = Role.Button, onClickLabel = "Play", onClick = onClick),
        contentAlignment = Alignment.Center,
    ) { Icon(StreamsLineIcons.Play, contentDescription = "Play", tint = tint, modifier = Modifier.size(28.dp)) }
}

@Composable
private fun StreamHistoryPage(vm: SingleStreamViewModel, onBack: () -> Unit, onEdit: (StreamLink) -> Unit) {
    val history by vm.history.collectAsStateWithLifecycle()
    val sort by vm.sort.collectAsStateWithLifecycle()
    val extras = StreamsThemeExtras.current
    val start = solapuri.streams.feature.catalog.LocalPlay.current
    var sorting by remember { mutableStateOf(false) }
    var clearing by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxSize()) {
        StreamsTopBar(title = "History", navigationIcon = StreamsLineIcons.ArrowLeft, navigationDescription = "Back", onNavigation = onBack) {
            Box {
                BarIconButton(StreamsLineIcons.Sort, "Sort", { sorting = true }, enabled = history.size > 1)
                DropdownMenu(sorting, { sorting = false }, containerColor = extras.surfaces.containerHigh) {
                    HistorySort.entries.forEach { s ->
                        DropdownMenuItem(text = { Text(s.label, color = if (s == sort) extras.accentText else extras.text) }, onClick = { vm.setSort(s); sorting = false })
                    }
                }
            }
            BarIconButton(Icons.Filled.Delete, "Delete all", { clearing = true }, enabled = history.isNotEmpty())
        }
        if (history.isEmpty()) {
            EmptyMessage("No streams yet", "The streams you play here are listed on this page.")
        } else LazyColumn(contentPadding = PaddingValues(bottom = 24.dp)) {
            items(history, key = { it.address }) { link ->
                Row(
                    Modifier.animateItem().fillMaxWidth()
                        .combinedClickable(onClick = { vm.request(link)?.let { start(it) } }, onLongClick = { onEdit(link) }, onClickLabel = "Play", onLongClickLabel = "Edit")
                        .padding(start = 16.dp, end = 4.dp, top = 8.dp, bottom = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(Modifier.size(40.dp).background(extras.surfaces.containerMid, RoundedCornerShape(StreamsDimens.RadiusControl)), contentAlignment = Alignment.Center) {
                        Icon(StreamsLineIcons.Play, contentDescription = null, tint = extras.accentText, modifier = Modifier.size(18.dp))
                    }
                    Column(Modifier.weight(1f).padding(horizontal = 12.dp)) {
                        Text(link.name, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(solapuri.streams.feature.catalog.Texts.ago(link.playedAt), style = MaterialTheme.typography.bodySmall, color = extras.textSecondary, maxLines = 1)
                    }
                    HistoryAction(Icons.Filled.Edit, "Edit") { onEdit(link) }
                    HistoryAction(Icons.Filled.Delete, "Delete") { vm.remove(link) }
                }
            }
        }
    }
    if (clearing) AlertDialog(
        onDismissRequest = { clearing = false },
        title = { Text("Delete the whole history?") },
        confirmButton = { StreamsTextButton("Delete all", onClick = { vm.clearHistory(); clearing = false }) },
        dismissButton = { StreamsTextButton("Cancel", onClick = { clearing = false }) },
    )
}

@Composable
private fun HistoryAction(icon: ImageVector, label: String, onClick: () -> Unit) {
    IconButton(onClick = onClick) { Icon(icon, contentDescription = label, tint = StreamsThemeExtras.current.textSecondary, modifier = Modifier.size(StreamsDimens.IconList)) }
}
