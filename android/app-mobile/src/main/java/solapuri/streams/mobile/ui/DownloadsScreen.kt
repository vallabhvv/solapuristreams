package solapuri.streams.mobile.ui

import solapuri.streams.core.designsystem.StreamsLineIcons
import androidx.compose.foundation.combinedClickable
import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.filled.Star
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import solapuri.streams.core.data.media.MediaJob
import solapuri.streams.core.data.media.MediaKind
import solapuri.streams.core.data.media.MediaStatus
import solapuri.streams.core.designsystem.StreamsIcons
import solapuri.streams.core.designsystem.StreamsThemeExtras
import solapuri.streams.core.player.Playback
import solapuri.streams.feature.catalog.MediaViewModel
import solapuri.streams.feature.catalog.Texts
import solapuri.streams.feature.catalog.graphViewModel

/** Shared by the Downloads screen and the Download buttons, so they show the same jobs. */
@Composable
internal fun mediaViewModel(): MediaViewModel = graphViewModel(key = "media") { MediaViewModel(it) }

/**
 * Returns an action that asks for what saving needs (the progress notification on Android 13+, storage on
 * Android 9 and older) and then runs [block]. Saving works without the notification permission too.
 */
@Composable
internal fun rememberSavePermissions(): (() -> Unit) -> Unit {
    val context = LocalContext.current
    var pending by remember { mutableStateOf<(() -> Unit)?>(null) }
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { result ->
        val storageDenied = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q && result[Manifest.permission.WRITE_EXTERNAL_STORAGE] == false
        if (storageDenied) Toast.makeText(context, "Saving needs the storage permission.", Toast.LENGTH_LONG).show() else pending?.invoke()
        pending = null
    }
    return { block ->
        val wanted = buildList {
            if (Build.VERSION.SDK_INT >= 33) add(Manifest.permission.POST_NOTIFICATIONS)
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) add(Manifest.permission.WRITE_EXTERNAL_STORAGE)
        }.filter { ContextCompat.checkSelfPermission(context, it) != PackageManager.PERMISSION_GRANTED }
        if (wanted.isEmpty()) block() else {
            pending = block
            launcher.launch(wanted.toTypedArray())
        }
    }
}

/** Asks before cancelling a download ([cancel]) and how to delete a finished one ([delete]: keep in gallery or not). */
@Composable
internal fun DownloadDialogs(vm: solapuri.streams.feature.catalog.MediaViewModel, cancel: androidx.compose.runtime.MutableState<MediaJob?>, delete: androidx.compose.runtime.MutableState<MediaJob?>) {
    cancel.value?.let { job ->
        AlertDialog(
            onDismissRequest = { cancel.value = null },
            title = { Text("Cancel download?") },
            text = { Text("\"${job.title}\" stops downloading and the part saved so far is removed.") },
            confirmButton = { TextButton(onClick = { vm.cancel(job.id); cancel.value = null }) { Text("Cancel download") } },
            dismissButton = { TextButton(onClick = { cancel.value = null }) { Text("Keep downloading") } },
        )
    }
    delete.value?.let { job ->
        val done = job.status == MediaStatus.DONE
        if (job.status == MediaStatus.SCHEDULED) return@let AlertDialog(
            onDismissRequest = { delete.value = null },
            title = { Text("Cancel this recording?") },
            text = { Text("\"${job.title}\" will not be recorded.") },
            confirmButton = { TextButton(onClick = { vm.remove(job.id, deleteFile = true); delete.value = null }) { Text("Cancel recording") } },
            dismissButton = { TextButton(onClick = { delete.value = null }) { Text("Keep") } },
        )
        AlertDialog(
            onDismissRequest = { delete.value = null },
            title = { Text("Delete \"${job.title}\"?") },
            text = { Text(if (done) "Keep the video in the gallery (Download/Solapuri) and only remove it from the app, or delete the video from the device too?" else "The entry is removed.") },
            confirmButton = {
                TextButton(onClick = { vm.remove(job.id, deleteFile = true); delete.value = null }) { Text(if (done) "Delete from gallery too" else "Delete") }
            },
            dismissButton = {
                Row {
                    if (done) TextButton(onClick = { vm.remove(job.id, deleteFile = false); delete.value = null }) { Text("Keep in gallery") }
                    TextButton(onClick = { delete.value = null }) { Text("Cancel") }
                }
            },
        )
    }
}

/** Download button for a movie: Download, progress while saving (with Cancel), or Downloaded (with Delete). */
@Composable
internal fun DownloadButton(job: MediaJob?, onDownload: () -> Unit, modifier: Modifier = Modifier, onCancel: (() -> Unit)? = null, onDelete: (() -> Unit)? = null) {
    val extras = StreamsThemeExtras.current
    val vm = mediaViewModel()
    when {
        job == null || job.status == MediaStatus.FAILED || job.status == MediaStatus.CANCELLED ->
            OutlinedButton(onClick = onDownload, modifier = modifier) {
                Icon(StreamsIcons.Download, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(8.dp))
                Text(if (job?.status == MediaStatus.FAILED) "Download again" else "Download")
            }
        job.status == MediaStatus.PAUSED -> Column(modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(statusText(job), style = MaterialTheme.typography.bodySmall, color = extras.textSecondary, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                TextButton(onClick = { vm.resume(job.id) }) { Text("Resume") }
                if (onCancel != null) TextButton(onClick = onCancel) { Text("Cancel") }
            }
            job.progress?.let { p -> LinearProgressIndicator(progress = { p }, modifier = Modifier.fillMaxWidth(), color = extras.textMuted) }
        }
        job.active -> Column(modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    job.error ?: if (job.status == MediaStatus.QUEUED) "Waiting to download…" else "Downloading · ${Texts.downloadProgress(job.bytes, job.totalBytes, job.speedBytesPerSec)}",
                    style = MaterialTheme.typography.bodySmall,
                    color = extras.textSecondary,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                TextButton(onClick = { vm.pause(job.id) }) { Text("Pause") }
                if (onCancel != null) TextButton(onClick = onCancel) { Text("Cancel") }
            }
            val p = job.progress
            if (p != null) LinearProgressIndicator(progress = { p }, modifier = Modifier.fillMaxWidth(), color = extras.focusRing)
            else LinearProgressIndicator(Modifier.fillMaxWidth(), color = extras.focusRing)
        }
        else -> Row(modifier, verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Filled.Check, contentDescription = null, tint = extras.focusRing, modifier = Modifier.size(18.dp))
            Spacer(Modifier.width(8.dp))
            Text("Downloaded · ${job.location}", style = MaterialTheme.typography.bodySmall, color = extras.textSecondary, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            if (onDelete != null) TextButton(onClick = onDelete) { Text("Delete") }
        }
    }
}

/** Small round download control for list rows (episodes, catch-up programmes). */
@Composable
internal fun DownloadIcon(job: MediaJob?, onCancel: (() -> Unit)? = null, onDelete: (() -> Unit)? = null, onDownload: () -> Unit) {
    val extras = StreamsThemeExtras.current
    val vm = mediaViewModel()
    // Tapping the progress pauses (a long press cancels); a paused download continues on a tap; the tick asks to delete.
    val tap: (() -> Unit)? = when {
        job != null && job.active -> { { vm.pause(job.id) } }
        job != null && job.status == MediaStatus.PAUSED -> { { vm.resume(job.id) } }
        job != null && job.status == MediaStatus.DONE -> onDelete
        else -> null
    }
    val hold = if (job != null && (job.active || job.status == MediaStatus.PAUSED)) onCancel else null
    Box(
        Modifier.size(40.dp).then(
            if (tap != null) Modifier.clip(CircleShape).combinedClickable(onLongClick = hold, onClick = tap) else Modifier,
        ),
        contentAlignment = Alignment.Center,
    ) {
        when {
            job != null && job.status == MediaStatus.PAUSED -> {
                job.progress?.let { p -> CircularProgressIndicator(progress = { p }, modifier = Modifier.size(24.dp), strokeWidth = 2.5.dp, color = extras.textMuted) }
                Icon(StreamsLineIcons.Play, contentDescription = "Resume download", tint = extras.focusRing, modifier = Modifier.size(14.dp))
            }
            job != null && job.active -> {
                val p = job.progress
                if (p != null) CircularProgressIndicator(progress = { p }, modifier = Modifier.size(24.dp), strokeWidth = 2.5.dp, color = extras.focusRing)
                else CircularProgressIndicator(Modifier.size(24.dp), strokeWidth = 2.5.dp, color = extras.focusRing)
                Icon(StreamsLineIcons.Pause, contentDescription = "Pause download", tint = extras.focusRing, modifier = Modifier.size(12.dp))
            }
            job != null && job.status == MediaStatus.DONE -> Icon(Icons.Filled.Check, contentDescription = "Downloaded", tint = extras.focusRing, modifier = Modifier.size(20.dp))
            else -> IconButton(onClick = onDownload) {
                Icon(StreamsIcons.Download, contentDescription = "Download", tint = extras.textSecondary, modifier = Modifier.size(20.dp))
            }
        }
    }
}

/** Downloads and recordings: progress, play, stop, retry and delete. */
@Composable
fun DownloadsScreen(onBack: () -> Unit) {
    val vm = mediaViewModel()
    val jobs by vm.jobs.collectAsStateWithLifecycle()
    val extras = StreamsThemeExtras.current
    val context = LocalContext.current
    val confirmDelete = remember { mutableStateOf<MediaJob?>(null) }
    val confirmCancel = remember { mutableStateOf<MediaJob?>(null) }
    var folder by rememberSaveable { mutableStateOf<Folder?>(null) }
    BackHandler(enabled = folder != null) { folder = null }

    CompositionLocalProvider(LocalContentColor provides MaterialTheme.colorScheme.onBackground) {
        Column(Modifier.fillMaxSize().background(extras.surfaces.background).windowInsetsPadding(WindowInsets.statusBars)) {
            val open = folder
            Row(Modifier.padding(horizontal = 8.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = { if (open != null) folder = null else onBack() }) {
                    Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back")
                }
                Column {
                    Text(open?.label ?: "Downloads", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                    Text(
                        if (open != null) "Download/Solapuri/${open.diskName}" else "Saved in Download/Solapuri on this device",
                        style = MaterialTheme.typography.bodySmall,
                        color = extras.textSecondary,
                    )
                }
            }
            val visible = jobs.filter { it.status != MediaStatus.CANCELLED }
            if (open == null) {
                // Top level: one folder each, like Download/Solapuri on the device.
                LazyColumn(contentPadding = PaddingValues(start = 12.dp, end = 12.dp, bottom = 32.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    items(Folder.entries.toList(), key = { it.name }) { f ->
                        FolderRow(f, visible.filter { it.kind == f.kind }) { folder = f }
                    }
                    if (visible.isEmpty()) {
                        item {
                            EmptyMessage(
                                "Nothing saved yet",
                                "Download movies, episodes and catch-up from their pages, or record a live channel: play it, tap the picture, then Record.",
                            )
                        }
                    }
                }
            } else {
                val inFolder = visible.filter { it.kind == open.kind }
                // Series: grouped by series name, like the Series/<name> folders.
                val groups = if (open == Folder.SERIES) inFolder.groupBy { it.subtitle ?: "Series" } else mapOf("" to inFolder)
                LazyColumn(contentPadding = PaddingValues(start = 12.dp, end = 12.dp, bottom = 32.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (inFolder.isEmpty()) item { EmptyMessage("This folder is empty", open.emptyHint) }
                    groups.forEach { (group, list) ->
                        if (group.isNotEmpty()) {
                            item(key = "g-$group") {
                                Text(group, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, color = extras.focusRing, modifier = Modifier.padding(start = 4.dp, top = 8.dp))
                            }
                        }
                        items(list, key = { it.id }) { job ->
                            JobRow(
                                job = job,
                                onPlay = { job.playRequest()?.let { Playback.start(context, it) } },
                                onStop = { vm.stopRecording(job.id) },
                                onCancel = { confirmCancel.value = job },
                                onRetry = { vm.retry(job.id) },
                                onDelete = { confirmDelete.value = job },
                                onPause = { vm.pause(job.id) },
                            )
                        }
                    }
                }
            }
        }
    }

    DownloadDialogs(vm, confirmCancel, confirmDelete)
}

/** The four folders under Download/Solapuri. */
private enum class Folder(val label: String, val diskName: String, val kind: MediaKind, val emptyHint: String) {
    RECORDINGS("Recordings", "Recordings", MediaKind.RECORDING, "Play a live channel, tap the picture, then Record."),
    MOVIES("Movies", "Movie", MediaKind.MOVIE, "Open a movie and tap Download."),
    SERIES("Series", "Series", MediaKind.EPISODE, "Open a series and tap the download icon next to an episode."),
    CATCH_UP("Catch-Up", "Catch-Up", MediaKind.CATCHUP, "Open Catch-up and tap the download icon next to a programme."),
}

@Composable
private fun FolderRow(folder: Folder, jobs: List<MediaJob>, onOpen: () -> Unit) {
    val extras = StreamsThemeExtras.current
    val active = jobs.filter { it.active }
    val saved = jobs.filter { it.status == MediaStatus.DONE }
    val scheduled = jobs.count { it.status == MediaStatus.SCHEDULED }
    Row(
        Modifier
            .fillMaxWidth()
            .clip(MaterialTheme.shapes.large)
            .background(extras.surfaces.containerLow)
            .clickable(onClick = onOpen)
            .padding(horizontal = 14.dp, vertical = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(46.dp).clip(MaterialTheme.shapes.medium).background(extras.accentGradient), contentAlignment = Alignment.Center) {
            when (folder) {
                Folder.RECORDINGS -> Box(Modifier.size(16.dp).clip(CircleShape).background(Color.White))
                Folder.MOVIES -> Icon(Icons.Filled.Star, contentDescription = null, tint = Color.White, modifier = Modifier.size(24.dp))
                Folder.SERIES -> Icon(Icons.AutoMirrored.Filled.List, contentDescription = null, tint = Color.White, modifier = Modifier.size(24.dp))
                Folder.CATCH_UP -> Icon(StreamsIcons.CatchUp, contentDescription = null, tint = Color.White, modifier = Modifier.size(24.dp))
            }
        }
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Text(folder.label, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
            Text(
                listOfNotNull(
                    if (saved.isEmpty()) null else "${saved.size} saved · ${Texts.bytes(saved.sumOf { it.bytes })}",
                    if (scheduled == 0) null else "$scheduled scheduled",
                ).joinToString(" · ").ifEmpty { "Empty" },
                style = MaterialTheme.typography.bodySmall,
                color = extras.textSecondary,
            )
        }
        if (active.isNotEmpty()) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (folder == Folder.RECORDINGS) BreathingDot()
                Spacer(Modifier.width(6.dp))
                Text(
                    if (folder == Folder.RECORDINGS) "Recording" else "${active.size} downloading",
                    style = MaterialTheme.typography.labelMedium,
                    color = if (folder == Folder.RECORDINGS) solapuri.streams.core.designsystem.StreamsPalette.live else extras.focusRing,
                )
            }
        }
    }
}

/** Small breathing red dot: something is being recorded now. */
@Composable
internal fun BreathingDot(size: androidx.compose.ui.unit.Dp = 9.dp) {
    val alpha by rememberInfiniteTransition(label = "rec").animateFloat(
        0.3f, 1f, infiniteRepeatable(tween(900), RepeatMode.Reverse), label = "alpha",
    )
    Box(Modifier.size(size).clip(CircleShape).background(solapuri.streams.core.designsystem.StreamsPalette.live.copy(alpha = alpha)))
}

@Composable
private fun JobRow(
    job: MediaJob,
    onPlay: () -> Unit,
    onStop: () -> Unit,
    onCancel: () -> Unit,
    onRetry: () -> Unit,
    onDelete: () -> Unit,
    onPause: () -> Unit,
) {
    val extras = StreamsThemeExtras.current
    val done = job.status == MediaStatus.DONE
    Row(
        Modifier
            .fillMaxWidth()
            .clip(MaterialTheme.shapes.large)
            .background(extras.surfaces.containerLow)
            .clickable(enabled = done, onClick = onPlay)
            .padding(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(48.dp).clip(MaterialTheme.shapes.medium).background(extras.surfaces.containerMid), contentAlignment = Alignment.Center) {
            Artwork(job.image, job.title, Modifier.fillMaxSize())
            if (job.kind == MediaKind.RECORDING && job.active) {
                Box(Modifier.align(Alignment.TopEnd).padding(4.dp)) { BreathingDot() }
            }
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(job.title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Text(
                listOfNotNull(kindLabel(job.kind), job.subtitle).joinToString(" · "),
                style = MaterialTheme.typography.labelSmall,
                color = extras.textMuted,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(statusText(job), style = MaterialTheme.typography.bodySmall, color = if (job.status == MediaStatus.FAILED) MaterialTheme.colorScheme.error else extras.textSecondary, maxLines = 2, overflow = TextOverflow.Ellipsis)
            if ((job.active || job.status == MediaStatus.PAUSED) && job.kind != MediaKind.RECORDING) {
                Spacer(Modifier.height(4.dp))
                val p = job.progress
                val color = if (job.status == MediaStatus.PAUSED) extras.textMuted else extras.focusRing
                if (p != null) LinearProgressIndicator(progress = { p }, modifier = Modifier.fillMaxWidth(), color = color)
                else if (job.active) LinearProgressIndicator(Modifier.fillMaxWidth(), color = color)
            }
        }
        Spacer(Modifier.width(4.dp))
        when {
            done -> RowIcon(Icons.Filled.PlayArrow, "Play", onPlay)
            job.active && job.kind == MediaKind.RECORDING -> RowIcon(StreamsIcons.Stop, "Stop recording", onStop)
            job.active -> {
                RowIcon(StreamsLineIcons.Pause, "Pause download", onPause)
                RowIcon(Icons.Filled.Close, "Cancel download", onCancel)
            }
            job.status == MediaStatus.PAUSED -> RowIcon(StreamsLineIcons.Play, "Resume download", onRetry)
            job.status == MediaStatus.FAILED && job.kind != MediaKind.RECORDING -> RowIcon(Icons.Filled.Refresh, "Retry", onRetry)
        }
        if (job.status == MediaStatus.SCHEDULED) RowIcon(Icons.Filled.Close, "Cancel recording", onDelete)
        else if (!job.active) RowIcon(StreamsIcons.Delete, "Delete", onDelete)
    }
}

@Composable
private fun RowIcon(icon: ImageVector, label: String, onClick: () -> Unit) {
    IconButton(onClick = onClick) { Icon(icon, contentDescription = label, modifier = Modifier.size(22.dp)) }
}

private fun kindLabel(kind: MediaKind) = when (kind) {
    MediaKind.RECORDING -> "Recording"
    MediaKind.MOVIE -> "Movie"
    MediaKind.EPISODE -> "Episode"
    MediaKind.CATCHUP -> "Catch-up"
}

private fun statusText(job: MediaJob): String = when (job.status) {
    MediaStatus.SCHEDULED -> Texts.scheduled(job)
    MediaStatus.QUEUED -> "Waiting…"
    MediaStatus.RUNNING -> when (job.kind) {
        MediaKind.RECORDING -> "Recording · ${Texts.bytes(job.bytes)}" + (job.stopAtMs?.let { " · until ${Texts.time(it)}" } ?: "")
        else -> job.error ?: ("Downloading · " + Texts.downloadProgress(job.bytes, job.totalBytes, job.speedBytesPerSec))
    }
    MediaStatus.PAUSED -> job.error ?: ("Paused · " + Texts.downloadProgress(job.bytes, job.totalBytes, null))
    MediaStatus.DONE -> "${Texts.bytes(job.bytes)} · ${job.location}"
    MediaStatus.FAILED -> job.error ?: "Failed"
    MediaStatus.CANCELLED -> "Cancelled"
}
