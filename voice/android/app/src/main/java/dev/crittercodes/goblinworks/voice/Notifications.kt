package dev.crittercodes.goblinworks.voice

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent

object Notifications {
    const val SERVICE_ID = 1
    private const val SERVICE_CHANNEL = "service"
    private const val MESSAGE_CHANNEL = "messages"

    fun channels(context: Context) {
        val nm = context.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(SERVICE_CHANNEL, "Listening for taps", NotificationManager.IMPORTANCE_LOW))
        nm.createNotificationChannel(NotificationChannel(MESSAGE_CHANNEL, "Messages from Claude", NotificationManager.IMPORTANCE_HIGH))
    }

    private fun openApp(context: Context) = PendingIntent.getActivity(
        context, 0, Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE,
    )

    private fun toService(context: Context, code: Int, action: String) = PendingIntent.getService(
        context, code, Intent(context, VoiceService::class.java).setAction(action), PendingIntent.FLAG_IMMUTABLE,
    )

    /** The controls on the service's notification: Talk (a tap), End call (in a call), Stop the app. */
    private fun serviceActions(context: Context, inCall: Boolean): List<Notification.Action> = buildList {
        add(Notification.Action.Builder(null, "Talk", toService(context, 2, VoiceService.ACTION_TAP)).build())
        if (inCall) add(Notification.Action.Builder(null, "End call", toService(context, 3, VoiceService.ACTION_END_CALL)).build())
        // A "Quiet" (do-not-disturb) button goes here when that mode is decided.
        add(Notification.Action.Builder(null, "Stop", toService(context, 1, VoiceService.ACTION_STOP)).build())
    }

    fun service(context: Context, text: String, inCall: Boolean = false): Notification =
        Notification.Builder(context, SERVICE_CHANNEL)
            .setContentTitle("Goblinworks Voice")
            .setContentText(text)
            .setSmallIcon(R.drawable.ic_mic)
            .setContentIntent(openApp(context))
            .setActions(*serviceActions(context, inCall).toTypedArray())
            .setOngoing(true)
            .build()

    fun updateService(context: Context, text: String, inCall: Boolean = false) =
        context.getSystemService(NotificationManager::class.java).notify(SERVICE_ID, service(context, text, inCall))

    /**
     * Claude answered in a session: one notification per session, replaced by its next answer, so nothing is missed
     * and nothing piles up. A tap opens that session in the Claude app when its link is known.
     */
    /** `seq` > 0 (the service is running): a Play button reads that answer aloud. */
    fun answer(context: Context, session: String?, speak: String, text: String, rcUrl: String?, seq: Long = 0) {
        if (!Settings(context).notifyAnswers) return
        val title = if (session != null) "Claude · $session" else "Goblinworks"
        val tap = if (rcUrl != null) PendingIntent.getActivity(context, 100 + (session?.hashCode() ?: 0) % 1000,
            Intent(Intent.ACTION_VIEW, android.net.Uri.parse(rcUrl)), PendingIntent.FLAG_IMMUTABLE) else openApp(context)
        val n = Notification.Builder(context, MESSAGE_CHANNEL)
            .setContentTitle(title)
            .setContentText(speak)
            .setStyle(Notification.BigTextStyle().bigText(if (text != speak) "$speak\n\n$text" else speak))
            .setSmallIcon(R.drawable.ic_mic)
            .setContentIntent(tap)
            .setAutoCancel(true)
            .apply { if (seq > 0) addAction(Notification.Action.Builder(null, "Play", playIntent(context, seq)).build()) }
            .build()
        context.getSystemService(NotificationManager::class.java).notify(2000 + ((session ?: "").hashCode() and 0xffff), n)
    }

    private fun playIntent(context: Context, seq: Long) = PendingIntent.getService(
        context, 10_000 + (seq % 100_000).toInt(),
        Intent(context, VoiceService::class.java).setAction(VoiceService.ACTION_PLAY).putExtra(VoiceService.EXTRA_SEQ, seq),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )
}
