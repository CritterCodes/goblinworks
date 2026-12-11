package dev.crittercodes.goblinworks.voice

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * An answer's notification read (Mark as read, from Android Auto or a watch) or swiped away (IDEAS 8, 2026-12-11): its
 * conversation starts again with the next answer. Needs no service.
 */
class NotificationReceiver : BroadcastReceiver() {
    companion object {
        const val EXTRA_SWIPED = "swiped"
    }

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Notifications.ACTION_SEEN) return
        val session = intent.getStringExtra(Notifications.EXTRA_SESSION)
        if (intent.getBooleanExtra(EXTRA_SWIPED, false)) Notifications.dismissed(session) else Notifications.seen(context, session)
    }
}
