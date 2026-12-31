package solapuri.streams.core.data

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import java.util.concurrent.TimeUnit

/** Starts the scheduled recordings of [solapuri.streams.core.data.media.MediaJobs] when their time comes. */
internal object ScheduledRecording {
    fun enqueue(context: Context, jobId: Long, beginMs: Long) {
        val work = OneTimeWorkRequestBuilder<ScheduledRecordWorker>()
            .setInitialDelay((beginMs - System.currentTimeMillis()).coerceAtLeast(0), TimeUnit.MILLISECONDS)
            .setInputData(workDataOf("job" to jobId))
            .build()
        WorkManager.getInstance(context).enqueueUniqueWork(name(jobId), ExistingWorkPolicy.REPLACE, work)
    }

    fun cancel(context: Context, jobId: Long) {
        WorkManager.getInstance(context).cancelUniqueWork(name(jobId))
    }

    private fun name(jobId: Long) = "record-job-$jobId"
}

class ScheduledRecordWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val media = applicationContext.appGraph.media
        val job = inputData.getLong("job", -1)
        if (job >= 0) {
            media.startScheduled(job)
            return Result.success()
        }
        // Scheduled by an older version of the app: no entry in the list.
        val pid = inputData.getLong("pid", -1)
        val cid = inputData.getString("cid") ?: return Result.success()
        val stop = inputData.getLong("stop", 0)
        if (pid < 0 || stop <= System.currentTimeMillis()) return Result.success()
        runCatching { media.record(pid, cid, stop, inputData.getString("title")) }
        return Result.success()
    }
}
