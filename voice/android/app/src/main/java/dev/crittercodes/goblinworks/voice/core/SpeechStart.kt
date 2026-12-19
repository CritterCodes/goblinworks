package dev.crittercodes.goblinworks.voice.core

/**
 * The phone's speech engine can hang: it takes the sentences, then never starts one and never reports an error, so
 * the app waited for ever on "1 of 21" after its chime (the owner, 2026-12-19). A sentence must start within
 * WAIT_MS of being due; if not, the app binds the engine again once and goes on from that sentence, and after
 * that gives up with the problem tone and a note, so he is never left waiting in silence.
 */
object SpeechStart {
    const val WAIT_MS = 6_000L

    enum class Step { REBIND, GIVE_UP }

    fun onStuck(rebinds: Int): Step = if (rebinds < 1) Step.REBIND else Step.GIVE_UP
}
