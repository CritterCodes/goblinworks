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

    fun service(context: Context, text: String): Notification {
        val stop = PendingIntent.getService(
            context, 1, Intent(context, VoiceService::class.java).setAction(VoiceService.ACTION_STOP), PendingIntent.FLAG_IMMUTABLE,
        )
        return Notification.Builder(context, SERVICE_CHANNEL)
            .setContentTitle("Goblinworks Voice")
            .setContentText(text)
            .setSmallIcon(R.drawable.ic_mic)
            .setContentIntent(openApp(context))
            .addAction(Notification.Action.Builder(null, "Stop", stop).build())
            .setOngoing(true)
            .build()
    }

    fun updateService(context: Context, text: String) =
        context.getSystemService(NotificationManager::class.java).notify(SERVICE_ID, service(context, text))

    /**
     * Claude answered in a session: one notification per session, replaced by its next answer, so nothing is missed
     * and nothing piles up. A tap opens that session in the Claude app when its link is known.
     */
    fun answer(context: Context, session: String?, speak: String, text: String, rcUrl: String?) {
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
            .setOnlyAlertOnce(true)   // the same session's notification updated: no second sound
            .build()
        context.getSystemService(NotificationManager::class.java).notify(2000 + ((session ?: "").hashCode() and 0xffff), n)
    }
}
