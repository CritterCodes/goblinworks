package dev.crittercodes.goblinworks.voice

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import dev.crittercodes.goblinworks.voice.core.HeldReplies
import dev.crittercodes.goblinworks.voice.core.NotifyThreads
import java.util.UUID

/**
 * An answer's notification (IDEAS 8, 2026-12-11): Reply, Mark as read (Android Auto, a watch), or swiped away. Reply goes
 * to the running voice service; with the service off it is held (core/HeldReplies.kt) and sent once it is on and
 * connected: a Reply never starts the service (review 1). Runs on the main thread, like the service.
 */
class NotificationReceiver : BroadcastReceiver() {
    companion object {
        const val EXTRA_SWIPED = "swiped"
    }

    override fun onReceive(context: Context, intent: Intent) {
        val session = intent.getStringExtra(Notifications.EXTRA_SESSION)
        when (intent.action) {
            Notifications.ACTION_SEEN ->
                if (intent.getBooleanExtra(EXTRA_SWIPED, false)) Notifications.dismissed(session) else Notifications.seen(context, session)
            Notifications.ACTION_REPLY -> {
                session ?: return
                val words = android.app.RemoteInput.getResultsFromIntent(intent)?.getCharSequence(Notifications.KEY_REPLY)?.toString()?.trim().orEmpty()
                val service = VoiceService.instance
                if (service != null) { service.reply(session, words); return }
                val id = dev.crittercodes.goblinworks.voice.core.Protocol.sayId()
                if (words.isNotEmpty()) {
                    val s = Settings(context)
                    s.heldReplies = s.heldReplies + HeldReplies.Held(id, session, words, System.currentTimeMillis())
                }
                Notifications.replied(context, session, id, words, NotifyThreads.Reply.VOICE_OFF)
            }
        }
    }
}
