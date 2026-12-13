package dev.crittercodes.goblinworks.voice.core

/**
 * What Bolin does, from real events only (docs/BOLIN.md, DECISIONS 32: "driven by actual session events, not
 * arbitrary timers. If Claude is working for 20 minutes without responding, Bolin should still be working. If the
 * connection drops, his animation should reflect that."). Two layers: a body clip and a face clip, played together.
 */
object Bolin {
    data class Inputs(
        val hubConnected: Boolean,      // the app reaches the hub
        val sessionConnected: Boolean,  // the session's bridge is up
        val working: Boolean,           // a turn is running (the session's hooks)
        val activity: String?,          // what it's doing, from its hooks (hub: src/activity.mjs)
        val listening: Boolean,         // the mic is open
        val speaking: Boolean,          // Claude's answer is being spoken
        val calling: Boolean,           // in a call
        val answerWaiting: Boolean,     // an answer he hasn't heard
        val quietMinutes: Int,          // since anything at all happened
    )
    data class Pose(val body: String, val face: String)

    const val SLEEP_AFTER_MINUTES = 10

    fun pose(i: Inputs): Pose = when {
        // Offline he dozes (the chat says "Offline · reconnecting…"): looking busy would say Claude is working.
        !i.hubConnected -> Pose("disconnected", "face_asleep")
        !i.sessionConnected -> Pose("connecting", "face_blink")
        i.speaking -> Pose("talking", "face_blink")
        i.listening -> Pose("listening", "face_blink")
        i.activity?.startsWith("needs_") == true -> Pose("wave", "face_blink")
        i.working -> Pose("thinking", "face_focused")
        i.answerWaiting -> Pose("wave", "face_blink")
        i.quietMinutes >= SLEEP_AFTER_MINUTES -> Pose("asleep", "face_asleep")
        else -> Pose("idle", "face_blink")
    }

    /** Until the model has a move (docs/BOLIN.md, phases), the nearest one it has. */
    private val FALLBACK = mapOf(
        "listening" to "idle", "connecting" to "thinking", "disconnected" to "asleep",
        "coding" to "thinking", "working" to "thinking", "celebrate" to "happy", "success" to "happy",
    )

    fun playable(clip: String, have: Set<String>): String {
        var c = clip
        repeat(4) { if (c in have) return c; c = FALLBACK[c] ?: "idle" }
        return if (c in have) c else "idle"
    }
}
