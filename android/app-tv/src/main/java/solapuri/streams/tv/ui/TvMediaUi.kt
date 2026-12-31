package solapuri.streams.tv.ui

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.tv.material3.Button
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import solapuri.streams.core.data.media.MediaJob
import solapuri.streams.core.data.media.MediaStatus
import solapuri.streams.core.designsystem.StreamsThemeExtras
import solapuri.streams.feature.catalog.Texts

/**
 * Requests only the permissions that storage/notifications need on the device version in use.
 * Android TV devices on Android 10+ save through MediaStore without a storage permission.
 */
@Composable
fun rememberTvSavePermissions(): (() -> Unit) -> Unit {
    val context = LocalContext.current
    var pending by remember { mutableStateOf<(() -> Unit)?>(null) }
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { result ->
        val storageDenied = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q && result[Manifest.permission.WRITE_EXTERNAL_STORAGE] == false
        if (storageDenied) {
            Toast.makeText(context, "Saving needs storage permission.", Toast.LENGTH_LONG).show()
        } else {
            pending?.invoke()
        }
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

/** A focusable TV-safe download control shared by detail and episode screens. */
@Composable
fun TvDownloadButton(job: MediaJob?, onDownload: () -> Unit, modifier: Modifier = Modifier) {
    val extras = StreamsThemeExtras.current
    when {
        job == null || job.status == MediaStatus.FAILED || job.status == MediaStatus.CANCELLED -> Button(
            onClick = onDownload,
            colors = tvButtonColors(),
            border = tvButtonBorder(androidx.compose.foundation.shape.CircleShape),
            scale = tvButtonScale(),
            modifier = modifier,
        ) { Text(if (job?.status == MediaStatus.FAILED) "Download again" else "Download", textAlign = androidx.compose.ui.text.style.TextAlign.Center, modifier = Modifier.widthIn(min = 92.dp)) }

        // Running: the button pauses; paused: it continues from where it stopped.
        job.active || job.status == MediaStatus.PAUSED -> {
            val vm = solapuri.streams.feature.catalog.graphViewModel(key = "media") { solapuri.streams.feature.catalog.MediaViewModel(it) }
            val paused = job.status == MediaStatus.PAUSED
            Column(modifier.widthIn(min = 172.dp, max = 280.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Button(
                    onClick = { if (paused) vm.resume(job.id) else vm.pause(job.id) },
                    colors = tvButtonColors(),
                    border = tvButtonBorder(androidx.compose.foundation.shape.CircleShape),
                    scale = tvButtonScale(),
                    modifier = Modifier.widthIn(min = 132.dp),
                ) { Text(if (paused) "Resume download" else "Pause download") }
                // Above the bar: "45% · 450 MB / 1.00 GB · 2.3 MB/s", or why it is waiting.
                val note = job.error ?: when {
                    job.status == MediaStatus.QUEUED -> "Waiting to download…"
                    paused -> "Paused · " + Texts.downloadProgress(job.bytes, job.totalBytes, null)
                    else -> Texts.downloadProgress(job.bytes, job.totalBytes, job.speedBytesPerSec)
                }
                Text(note, style = MaterialTheme.typography.labelMedium, color = extras.textSecondary, maxLines = 2)
                val color = if (paused) extras.textMuted else extras.focusRing
                val p = job.progress
                if (p != null) LinearProgressIndicator(progress = { p }, modifier = Modifier.fillMaxWidth(), color = color)
                else if (!paused) LinearProgressIndicator(modifier = Modifier.fillMaxWidth(), color = color)
            }
        }

        else -> Text("Saved", style = MaterialTheme.typography.labelMedium, color = extras.focusRing, modifier = modifier)
    }
}
