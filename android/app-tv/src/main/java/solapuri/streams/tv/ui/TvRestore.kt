package solapuri.streams.tv.ui

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.ContextCompat
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import solapuri.streams.brand.Brand
import solapuri.streams.core.data.UserFacingException
import solapuri.streams.core.data.media.MediaStorage
import solapuri.streams.tv.BuildConfig

/**
 * Reads the newest backup in Download/Solapuri/Backup (TV boxes often have no file picker) and hands its text to
 * [onText]. Android 11+ hides files saved by an earlier install of the app: only then the user is asked to switch on
 * "All files access", and the restore goes on when they come back.
 */
@Composable
fun rememberTvRestore(onText: (String) -> Unit, onError: (Throwable) -> Unit): () -> Unit {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val storage = remember { MediaStorage(context.applicationContext) }
    var askAccess by remember { mutableStateOf(false) }

    fun read(mayAsk: Boolean) {
        scope.launch {
            try {
                val text = withContext(Dispatchers.IO) { storage.newest(MediaStorage.BACKUP, ".json")?.let(storage::readText) }
                when {
                    text != null -> onText(text)
                    // Play builds do not declare the permission.
                    mayAsk && BuildConfig.DISTRIBUTION == "direct" && Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager() -> askAccess = true
                    !mayAsk && Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager() ->
                        throw UserFacingException("${Brand.DISPLAY_NAME} is still switched off on that page, so older backups stay hidden. Press Restore again to try once more.")
                    else -> throw UserFacingException("No backup found in Download/Solapuri/Backup. Copy your backup file (.json) into that folder and try again.")
                }
            } catch (e: Exception) {
                onError(e)
            }
        }
    }

    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { read(mayAsk = true) }
    val accessPage = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { read(mayAsk = false) }

    if (askAccess && Build.VERSION.SDK_INT >= 30) {
        AlertDialog(
            onDismissRequest = { askAccess = false },
            title = { Text("Find your backup") },
            text = { Text("No backup can be seen yet. After a new install, Android hides older backups until you allow it.\n\nOn the next page, go down to ${Brand.DISPLAY_NAME} and switch it on (leave the other apps as they are), then press Back. You can switch it off again afterwards.") },
            confirmButton = {
                TextButton(onClick = {
                    askAccess = false
                    try {
                        accessPage.launch(Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:${context.packageName}")))
                    } catch (e: ActivityNotFoundException) {
                        onError(UserFacingException("This device has no \"All files access\" page, so older backups can't be opened."))
                    }
                }) { Text("Continue") }
            },
            dismissButton = { TextButton(onClick = { askAccess = false }) { Text("Cancel") } },
        )
    }

    return {
        val needed = when {
            Build.VERSION.SDK_INT < 29 -> Manifest.permission.WRITE_EXTERNAL_STORAGE
            Build.VERSION.SDK_INT == 29 -> Manifest.permission.READ_EXTERNAL_STORAGE
            else -> null
        }
        if (needed == null || ContextCompat.checkSelfPermission(context, needed) == PackageManager.PERMISSION_GRANTED) read(mayAsk = true) else permission.launch(needed)
    }
}