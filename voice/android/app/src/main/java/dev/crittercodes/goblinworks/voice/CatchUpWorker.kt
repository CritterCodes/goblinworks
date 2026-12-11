package dev.crittercodes.goblinworks.voice

import android.content.Context
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import dev.crittercodes.goblinworks.voice.core.Protocol
import dev.crittercodes.goblinworks.voice.core.Seen
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.util.concurrent.TimeUnit

/**
 * The backup for when Android has dropped the light connection (or stopped the service): every 15 minutes,
 * ask the server for messages from Claude and show them as notifications. It never opens the mic or plays audio.
 */
class CatchUpWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    companion object {
        private const val NAME = "catch-up"

        fun schedule(context: Context) {
            val req = PeriodicWorkRequestBuilder<CatchUpWorker>(15, TimeUnit.MINUTES)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(NAME, ExistingPeriodicWorkPolicy.KEEP, req)
        }
    }

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        if (VoiceService.instance?.isConnected == true) return@withContext Result.success()
        val settings = Settings(applicationContext)
        val server = settings.server ?: return@withContext Result.success()
        val http = OkHttpClient.Builder().callTimeout(20, TimeUnit.SECONDS).build()
        fun fetch(since: Long): String? = runCatching {
            val req = Request.Builder().url("${server.httpBase}/messages?since=$since").header("Authorization", server.authHeader).build()
            http.newCall(req).execute().use { if (it.isSuccessful) it.body?.string() else null }
        }.getOrNull()
        var body = fetch(maxOf(settings.lastSeq, settings.notifiedSeq)) ?: return@withContext Result.success()
        // A new message log (the hub's file was made again): the counts start from 0, and so does this check.
        Protocol.parseLog(body)?.let { log ->
            val before = settings.marks
            settings.marks = Seen.onLog(before, log)
            if (settings.marks != before.copy(log = log)) body = fetch(0) ?: return@withContext Result.success()
        }
        val since = maxOf(settings.lastSeq, settings.notifiedSeq)
        for (m in Protocol.parseMessages(body).filter { it.fromClaude && it.seq > since }) {
            if (!Seen.shouldNotify(m.seq, settings.notifiedSeq)) continue
            Notifications.answer(applicationContext, m.session, m.speak, m.text, null, m.seq, play = false)
            settings.notifiedSeq = maxOf(settings.notifiedSeq, m.seq)
        }
        Result.success()
    }
}
