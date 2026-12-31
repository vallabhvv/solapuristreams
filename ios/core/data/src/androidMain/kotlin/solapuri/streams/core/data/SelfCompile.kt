package solapuri.streams.core.data

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.IBinder
import android.os.Parcel
import android.os.ParcelFileDescriptor
import android.os.ResultReceiver
import androidx.profileinstaller.ProfileInstaller
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Asks Android to compile the app right after an install or update. Android does that by itself only some night
 * later; until then every screen runs interpreted, on a Fire TV Stick 3 with 4 s of freezes at the start instead of
 * 1.2 s. It runs when the app is not on screen (it takes the processor for half a minute); the next start is fast.
 *
 * This is `cmd package compile -m speed-profile` for the app itself. Android has no official call for it, so a device
 * that refuses simply keeps to its own schedule.
 */
object SelfCompile {
    private const val PREFS = "self_compile"
    private const val DONE_FOR = "done_for"

    suspend fun runIfDue(context: Context) = withContext(Dispatchers.IO) {
        runCatching {
            val app = context.applicationContext
            val prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val installed = app.packageManager.getPackageInfo(app.packageName, 0).lastUpdateTime
            if (prefs.getLong(DONE_FOR, 0) == installed) return@runCatching
            prefs.edit().putLong(DONE_FOR, installed).commit() // once per install, whatever comes of it
            // What to compile: the list in the app (baseline-prof.txt), normally put in place some seconds after the first start.
            val written = CompletableDeferred<Unit>()
            ProfileInstaller.writeProfile(app, { it.run() }, object : ProfileInstaller.DiagnosticsCallback {
                override fun onDiagnosticReceived(code: Int, data: Any?) = Unit
                override fun onResultReceived(code: Int, data: Any?) { written.complete(Unit) }
            })
            withTimeoutOrNull(5_000) { written.await() }
            val answer = packageCommand("compile", "-m", "speed-profile", "-f", app.packageName)
            android.util.Log.i("SelfCompile", answer.trim().ifEmpty { "no answer" })
        }
    }

    /** `cmd package <args>`: the command goes to the package manager like the shell sends it. */
    private fun packageCommand(vararg args: String): String {
        val manager = Class.forName("android.os.ServiceManager").getMethod("getService", String::class.java).invoke(null, "package") as IBinder
        val (read, write) = ParcelFileDescriptor.createPipe()
        val nothing = ParcelFileDescriptor.open(java.io.File("/dev/null"), ParcelFileDescriptor.MODE_READ_ONLY)
        val data = Parcel.obtain()
        val reply = Parcel.obtain()
        try {
            data.writeFileDescriptor(nothing.fileDescriptor)
            data.writeFileDescriptor(write.fileDescriptor)
            data.writeFileDescriptor(write.fileDescriptor)
            data.writeStringArray(args)
            data.writeStrongBinder(null)
            ResultReceiver(null).writeToParcel(data, 0)
            manager.transact(SHELL_COMMAND, data, reply, 0)
            reply.readException()
            write.close()
            data.recycle() // it holds copies of the pipe's writing end: without this the reading never ends
            return ParcelFileDescriptor.AutoCloseInputStream(read).bufferedReader().use { it.readText() }
        } finally {
            nothing.close()
            reply.recycle()
        }
    }

    private const val SHELL_COMMAND = ('_'.code shl 24) or ('C'.code shl 16) or ('M'.code shl 8) or 'D'.code
}

/** The app was updated: compile the new version before it is opened. */
class UpdatedReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        val pending = goAsync()
        val scope = context.appGraph.appScope
        // Its own job, not a child of the wait: the call blocks until Android is done, longer than a receiver may take
        // ("app isn't responding"). The compiling goes on in the system.
        val compile = scope.launch { SelfCompile.runIfDue(context) }
        scope.launch {
            withTimeoutOrNull(8_000) { compile.join() }
            pending.finish()
        }
    }
}