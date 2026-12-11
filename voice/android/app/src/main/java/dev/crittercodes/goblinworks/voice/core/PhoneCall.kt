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

    /** true: quiet on; false: the call is over, quiet off; null: change nothing. */
    fun quiet(mode: Int, ourLink: Boolean): Boolean? = when (mode) {
        IN_CALL, RINGTONE, CALL_SCREENING -> true
        IN_COMMUNICATION -> if (ourLink) null else true
        NORMAL -> false
        else -> null
    }
}
