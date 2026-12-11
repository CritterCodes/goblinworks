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
    /** Answers while quiet: shown, without sound or a pop-up. */
    private const val QUIET_CHANNEL = "messages-quiet"
    /** On the intent that opens the app: the session to show. */
    const val EXTRA_SESSION = "session"
    /**
     * A request code per session, so one session's buttons never overwrite another's (no hash collisions), kept in
     * the app's preferences so they stay the same across restarts.
     */
    @Synchronized
    private fun codeOf(context: Context, session: String?): Int {
        val p = context.getSharedPreferences("notification-codes", Context.MODE_PRIVATE)
        val key = "s:" + (session ?: "")
        p.getInt(key, 0).let { if (it > 0) return it }
        val next = p.getInt("next", 1)
        p.edit().putInt(key, next).putInt("next", next + 1).apply()
        return next
    }

    fun channels(context: Context) {
        val nm = context.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(SERVICE_CHANNEL, "Listening for taps", NotificationManager.IMPORTANCE_LOW))
        nm.createNotificationChannel(NotificationChannel(MESSAGE_CHANNEL, "Messages from Claude", NotificationManager.IMPORTANCE_HIGH))
        nm.createNotificationChannel(NotificationChannel(QUIET_CHANNEL, "Messages from Claude while quiet", NotificationManager.IMPORTANCE_LOW))
    }

    private fun openApp(context: Context) = PendingIntent.getActivity(
        context, 0, Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE,
    )

    private fun toService(context: Context, code: Int, action: String) = PendingIntent.getService(
        context, code, Intent(context, VoiceService::class.java).setAction(action), PendingIntent.FLAG_IMMUTABLE,
    )

    /** What the service's notification shows. */
    data class ServiceView(val text: String, val inCall: Boolean = false, val quiet: Boolean = false, val speaking: Boolean = false)

    /** The controls on the service's notification: Talk (Stop while Claude speaks), End call (in a call), Quiet, Exit. */
    private fun serviceActions(context: Context, v: ServiceView): List<Notification.Action> = buildList {
        add(Notification.Action.Builder(null, if (v.speaking) "Stop" else "Talk", toService(context, 2, VoiceService.ACTION_TAP)).build())
        if (v.inCall) add(Notification.Action.Builder(null, "End call", toService(context, 3, VoiceService.ACTION_END_CALL)).build())
        add(Notification.Action.Builder(null, if (v.quiet) "Quiet off" else "Quiet", toService(context, 4, VoiceService.ACTION_QUIET)).build())
        add(Notification.Action.Builder(null, "Exit", toService(context, 1, VoiceService.ACTION_STOP)).build())
    }

    fun service(context: Context, v: ServiceView): Notification =
        Notification.Builder(context, SERVICE_CHANNEL)
            .setContentTitle(if (v.quiet) "Goblinworks Voice · Quiet" else "Goblinworks Voice")
            .setContentText(v.text)
            .setSmallIcon(R.drawable.ic_mic)
            .setContentIntent(openApp(context))
            .setActions(*serviceActions(context, v).toTypedArray())
            .setOngoing(true)
            .build()

    fun updateService(context: Context, v: ServiceView) =
        context.getSystemService(NotificationManager::class.java).notify(SERVICE_ID, service(context, v))

    /**
     * Claude answered in a session: one notification per session, replaced by its next answer, so nothing is missed
     * and nothing piles up. A tap opens Goblinworks on that session (DECISIONS 56); "Open in Claude" beside it when
     * its Remote Control link is known. `seq` > 0 (the service is running): a Play button reads it aloud. `quiet`: no
     * sound, no pop-up.
     */
    fun answer(context: Context, session: String?, speak: String, text: String, rcUrl: String?, seq: Long = 0, quiet: Boolean = false) {
        if (!Settings(context).notifyAnswers) return
        val title = if (session != null) "Claude · $session" else "Goblinworks"
        val code = codeOf(context, session) % 4_000
        val tap = PendingIntent.getActivity(context, 100 + code,
            Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP).putExtra(EXTRA_SESSION, session),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val inClaude = rcUrl?.let { PendingIntent.getActivity(context, 5000 + code,
            Intent(Intent.ACTION_VIEW, android.net.Uri.parse(it)), PendingIntent.FLAG_IMMUTABLE) }
        val n = Notification.Builder(context, if (quiet) QUIET_CHANNEL else MESSAGE_CHANNEL)
            .setContentTitle(title)
            .setContentText(speak)
            .setStyle(Notification.BigTextStyle().bigText(if (text != speak) "$speak\n\n$text" else speak))
            .setSmallIcon(R.drawable.ic_mic)
            .setContentIntent(tap)
            .setAutoCancel(true)
            .apply { if (seq > 0) addAction(Notification.Action.Builder(null, "Play", playIntent(context, seq)).build()) }
            .apply { if (inClaude != null) addAction(Notification.Action.Builder(null, "Open in Claude", inClaude).build()) }
            .build()
        context.getSystemService(NotificationManager::class.java).notify(2000 + ((session ?: "").hashCode() and 0xffff), n)
    }

    /**
     * A permission prompt or one of Claude's questions (DECISIONS 56): Approve / Deny (or the question's options) right
     * on the notification, each needing the phone unlocked, so nobody answers from the lock screen. A tap opens the
     * session's chat. One per session, replaced by its next prompt, gone when the prompt is.
     */
    fun prompt(context: Context, session: String, p: dev.crittercodes.goblinworks.voice.core.Protocol.Prompt, quiet: Boolean = false) {
        val code = codeOf(context, session) % 4_000
        val tap = PendingIntent.getActivity(context, 20_000 + code,
            Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP).putExtra(EXTRA_SESSION, session),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val body = dev.crittercodes.goblinworks.voice.core.Prompts.body(p).ifBlank { "Open the chat to see it" }
        val all = dev.crittercodes.goblinworks.voice.core.Prompts.buttons(p)
        // A notification shows three actions at most: the first options, then Cancel / Deny.
        val shown = if (all.size > 3) all.take(2) + all.last() else all
        val n = Notification.Builder(context, if (quiet) QUIET_CHANNEL else MESSAGE_CHANNEL)
            .setContentTitle(dev.crittercodes.goblinworks.voice.core.Prompts.title(session, p))
            .setContentText(body)
            .setStyle(Notification.BigTextStyle().bigText(body))
            .setSmallIcon(R.drawable.ic_mic)
            .setContentIntent(tap)
            .setAutoCancel(true)
            .setCategory(Notification.CATEGORY_REMINDER)
            .apply {
                shown.forEachIndexed { i, (label, choice) ->
                    addAction(Notification.Action.Builder(null, label, answerIntent(context, session, p.id, choice, code * 10 + i))
                        .setAuthenticationRequired(true).build())
                }
            }
            .build()
        context.getSystemService(NotificationManager::class.java).notify(promptId(session), n)
    }

    fun cancelPrompt(context: Context, session: String) =
        context.getSystemService(NotificationManager::class.java).cancel(promptId(session))

    private fun promptId(session: String) = 3000 + (session.hashCode() and 0xffff)

    private fun answerIntent(context: Context, session: String, id: String, choice: String, code: Int) = PendingIntent.getService(
        context, 30_000 + code,
        Intent(context, VoiceService::class.java).setAction(VoiceService.ACTION_ANSWER)
            .putExtra(EXTRA_SESSION, session).putExtra(VoiceService.EXTRA_PROMPT, id).putExtra(VoiceService.EXTRA_CHOICE, choice),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    private fun playIntent(context: Context, seq: Long) = PendingIntent.getService(
        context, 10_000 + (seq % 100_000).toInt(),
        Intent(context, VoiceService::class.java).setAction(VoiceService.ACTION_PLAY).putExtra(VoiceService.EXTRA_SEQ, seq),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )
}
