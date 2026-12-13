package dev.crittercodes.goblinworks.voice

import android.app.Application
import android.content.Context
import dev.crittercodes.goblinworks.voice.core.CrashReport
import java.io.File

/**
 * Crash capture (2026-12-11): any uncaught exception, on any thread, is written to the app's files (crashes/) before the
 * app dies, then handed on to Android's own handler (the "closed because this app has a bug" dialog). VoiceService
 * sends what is there to the hub on its next connect; the hub's crashSaved deletes it here. No third-party SDK.
 */
object CrashCapture {
    private const val KEEP = 10

    private fun dir(context: Context) = File(context.filesDir, "crashes")

    fun install(context: Context) {
        val app = context.applicationContext
        val version = runCatching { app.packageManager.getPackageInfo(app.packageName, 0).versionName }.getOrNull() ?: "?"
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, e ->
            runCatching { write(app, CrashReport.of(e, thread.name, version, System.currentTimeMillis())) }
            if (previous != null) previous.uncaughtException(thread, e)
            else { android.os.Process.killProcess(android.os.Process.myPid()); kotlin.system.exitProcess(10) }
        }
    }

    /** Told after [note] wrote one (VoiceService sends it at once when connected). */
    @Volatile var noted: (() -> Unit)? = null

    /** Not a crash: a report the app wants on the hub's crash list (the village's check), sent the same way. */
    fun note(context: Context, thread: String, text: String) {
        val app = context.applicationContext
        val version = runCatching { app.packageManager.getPackageInfo(app.packageName, 0).versionName }.getOrNull() ?: "?"
        val now = System.currentTimeMillis()
        runCatching { write(app, CrashReport("n-$now", version, java.time.Instant.ofEpochMilli(now).toString(), thread, text.take(CrashReport.MAX_TRACE))) }
        noted?.invoke()
    }

    /** Written synchronously, small: the process is about to die. */
    private fun write(context: Context, r: CrashReport) {
        val d = dir(context)
        d.mkdirs()
        File(d, "${r.id}.json").writeText(r.encode())
        d.listFiles { f -> f.name.endsWith(".json") }?.sortedByDescending { it.name }?.drop(KEEP)?.forEach { it.delete() }
    }

    /** The crashes not yet taken by the hub, oldest first. */
    fun pending(context: Context): List<CrashReport> = runCatching {
        dir(context).listFiles { f -> f.name.endsWith(".json") }.orEmpty().sortedBy { it.name }
            .mapNotNull { f -> CrashReport.decode(f.readText()) ?: run { f.delete(); null } }
    }.getOrDefault(emptyList())

    /** The hub has it: delete our copy. */
    fun taken(context: Context, id: String) {
        if (!Regex("^[\\w-]{1,64}$").matches(id)) return
        runCatching { File(dir(context), "$id.json").delete() }
    }
}

/** The app: crash capture first, before any activity, service or receiver runs. */
class VoiceApp : Application() {
    override fun onCreate() {
        super.onCreate()
        CrashCapture.install(this)
    }
}
