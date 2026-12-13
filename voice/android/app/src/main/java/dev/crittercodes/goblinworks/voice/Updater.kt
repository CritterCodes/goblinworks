package dev.crittercodes.goblinworks.voice

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build
import dev.crittercodes.goblinworks.voice.core.Release
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.security.MessageDigest
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/**
 * Updates without Tailscale file sending: the server offers the newest APK (GET /app/latest, /app/apk, with the token).
 * The download must match the offered sha256 before it is installed. Android asks the owner to confirm the first
 * time; once this app has installed itself, later updates usually go through without asking (Android 12+).
 */
object Updater {
    private const val CHECK_EVERY_MS = 6 * 3_600_000L
    private const val NOTIFY_ID = 900

    fun currentCode(context: Context): Int =
        context.packageManager.getPackageInfo(context.packageName, 0).longVersionCode.toInt()

    /** Check now if it's been a while (or `force`), on a background thread; install if there is something newer. */
    fun checkSoon(context: Context, force: Boolean = false) {
        val app = context.applicationContext
        val settings = Settings(app)
        if (!force && System.currentTimeMillis() - settings.lastUpdateCheck < CHECK_EVERY_MS) return
        settings.lastUpdateCheck = System.currentTimeMillis()
        thread(name = "update-check") {
            runCatching { check(app, settings) }.onFailure {
                AppState.update.value = if (it is java.io.IOException && !downloading) "Can't reach the hub" else "Update check failed: ${it.message}"
            }
            downloading = false
        }
    }

    @Volatile private var downloading = false

    private fun check(context: Context, settings: Settings) {
        val server = settings.server ?: run { AppState.update.value = "Not connected to a hub"; return }
        val http = OkHttpClient.Builder().callTimeout(5, TimeUnit.MINUTES).connectTimeout(10, TimeUnit.SECONDS).build()
        // No app offered (404) means nothing newer to install: up to date.
        val latest = http.newCall(Request.Builder().url("${server.httpBase}/app/latest").header("Authorization", server.authHeader).build())
            .execute().use { r -> if (r.isSuccessful) r.body?.string() else if (r.code == 404) null else error("the hub said HTTP ${r.code}") }
            ?: run { AppState.update.value = "Up to date"; return }
        downloading = true
        val release = Release.newerThan(currentCode(context), latest) ?: run { AppState.update.value = "Up to date"; return }
        AppState.update.value = "Downloading ${release.versionName}…"
        val file = File(context.cacheDir, "update.apk")
        val digest = MessageDigest.getInstance("SHA-256")
        http.newCall(Request.Builder().url("${server.httpBase}/app/apk").header("Authorization", server.authHeader).build()).execute().use { res ->
            if (!res.isSuccessful) error("download HTTP ${res.code}")
            res.body!!.byteStream().use { input ->
                file.outputStream().use { out ->
                    val buf = ByteArray(64 * 1024)
                    while (true) { val n = input.read(buf); if (n < 0) break; digest.update(buf, 0, n); out.write(buf, 0, n) }
                }
            }
        }
        val sha = digest.digest().joinToString("") { "%02x".format(it) }
        if (!release.matches(sha)) { file.delete(); error("the download did not match its fingerprint; not installed") }
        install(context, file, release)
    }

    private fun install(context: Context, apk: File, release: Release) {
        val installer = context.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
            setAppPackageName(context.packageName)
            if (Build.VERSION.SDK_INT >= 31) setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
        }
        val id = installer.createSession(params)
        installer.openSession(id).use { session ->
            session.openWrite("app.apk", 0, apk.length()).use { out -> apk.inputStream().use { it.copyTo(out) }; session.fsync(out) }
            val done = Intent(context, InstallResultReceiver::class.java).putExtra("version", release.versionName)
            session.commit(PendingIntent.getBroadcast(context, id, done, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE).intentSender)
        }
        AppState.update.value = "Installing ${release.versionName}…"
    }

    fun notify(context: Context, title: String, text: String, tap: PendingIntent) {
        Notifications.channels(context)
        val n = Notification.Builder(context, "messages").setContentTitle(title).setContentText(text)
            .setSmallIcon(R.drawable.ic_mic).setContentIntent(tap).setAutoCancel(true).build()
        context.getSystemService(NotificationManager::class.java).notify(NOTIFY_ID, n)
    }
}

/** What Android says about an install: it may need the owner's tap first. */
class InstallResultReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val version = intent.getStringExtra("version").orEmpty()
        when (intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                @Suppress("DEPRECATION")
                val confirm = intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT) ?: return
                confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                AppState.update.value = "Update $version ready to install"
                AppState.pendingInstall.value = confirm
                Updater.notify(context, "Goblinworks Voice $version is ready", "Tap to install the update",
                    PendingIntent.getActivity(context, 1, confirm, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE))
            }
            PackageInstaller.STATUS_SUCCESS -> AppState.update.value = "Updated to $version"
            else -> AppState.update.value = "Update failed: ${intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)}"
        }
    }
}

/**
 * After an update the app's process was replaced and the service is gone. Android won't let a mic service start
 * itself from the background, so: a notification, one tap, and it runs again.
 */
class UpdatedReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        val name = context.packageManager.getPackageInfo(context.packageName, 0).versionName
        Updater.notify(context, "Goblinworks Voice updated to $name", "Tap to start listening again",
            PendingIntent.getActivity(context, 2, Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE))
    }
}
