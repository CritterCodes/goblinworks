package dev.crittercodes.goblinworks.voice.core

/**
 * One spoken message, possibly in pieces. Android's recognizer ends at the first pause; with a grace period the mic
 * stays open a moment longer, and if the owner goes on, the next piece joins the same message. With a grace period the
 * recognizer's partial words also restart a silence timer: when none come for that long, what was said is sent (the
 * idea from VisionClaude's speech manager, written here afresh). `patient` (a call): silence before any word keeps
 * listening until the mic's time limit, instead of ending the turn at the recognizer's first short timeout.
 */
class Utterance(private val graceMs: Long, private val patient: Boolean = false) {
    sealed interface Next {
        /** Keep the mic open this long for more; send if nothing comes. */
        data class ListenMore(val ms: Long) : Next
        /** Keep listening; (re)start the silence timer at this. */
        data class Wait(val ms: Long) : Next
        data object Nothing : Next
        data class Send(val text: String) : Next
        data class NotHeard(val reason: String) : Next
        data object TimedOut : Next
    }

    private val parts = mutableListOf<String>()
    /** The words of the piece still being heard (partial results), replaced by its final result. */
    private var pending = ""
    val text: String get() = (parts + pending).filter { it.isNotEmpty() }.joinToString(" ")

    /** The recognizer's words so far for the current piece. */
    fun partial(words: String): Next {
        if (graceMs <= 0) return Next.Nothing
        pending = words.trim()
        return if (text.isEmpty()) Next.Nothing else Next.Wait(graceMs)
    }

    /** The recognizer returned a piece. */
    fun heard(piece: String): Next {
        pending = ""
        val p = piece.trim()
        if (p.isNotEmpty()) parts.add(p)
        return when {
            parts.isEmpty() -> Next.NotHeard("Didn't catch that")
            graceMs > 0 -> Next.ListenMore(graceMs)
            else -> Next.Send(text)
        }
    }

    /** The grace period passed in silence. */
    fun graceOver(): Next = if (text.isEmpty()) Next.NotHeard("Didn't catch that") else Next.Send(text)

    /**
     * The recognizer failed (often: nothing more was said; `silence` says that is all it was). What was already heard
     * is still sent. In a call, silence before any word listens again (until the time limit).
     */
    fun failed(reason: String, silence: Boolean = false): Next = when {
        text.isNotEmpty() -> Next.Send(text)
        patient && silence -> Next.ListenMore(0)
        else -> Next.NotHeard(reason)
    }

    /** The mic's time limit. */
    fun timeLimit(): Next = if (text.isEmpty()) Next.TimedOut else Next.Send(text)
}
