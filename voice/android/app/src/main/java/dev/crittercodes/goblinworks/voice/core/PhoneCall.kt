package dev.crittercodes.goblinworks.voice.core

/**
 * Quiet by itself during someone else's call (DECISIONS 56), from the phone's audio mode (AudioManager.MODE_*,
 * the same numbers). This app never sets the mode itself, but on some phones opening our call link (a communication
 * device) moves the phone into communication mode: while our mic or call link is open, that mode is ours.
 */
object PhoneCall {
    const val NORMAL = 0
    const val RINGTONE = 1
    const val IN_CALL = 2
    const val IN_COMMUNICATION = 3
    const val CALL_SCREENING = 4

    /** Communication mode this soon after our own link closed is still ours: the phone hasn't left it yet (round 3). */
    const val SETTLE_MS = 3_000L

    /**
     * true: quiet on; false: the call is over, quiet off; null: change nothing. `msSinceOurLink`: how long ago our own
     * mic or call link closed (ending a call flashed quiet on and off; round 3, 2026-12-11): the caller looks again after
     * SETTLE_MS.
     */
    fun quiet(mode: Int, ourLink: Boolean, msSinceOurLink: Long = Long.MAX_VALUE): Boolean? = when (mode) {
        IN_CALL, RINGTONE, CALL_SCREENING -> true
        IN_COMMUNICATION -> if (ourLink || msSinceOurLink < SETTLE_MS) null else true
        NORMAL -> false
        else -> null
    }
}
