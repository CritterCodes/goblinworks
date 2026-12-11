package dev.crittercodes.goblinworks.voice.core

/**
 * One spoken message, possibly in pieces. Android's recognizer ends at the first pause; with a grace period the mic
 * stays open a moment longer, and if the owner goes on, the next piece joins the same message.
 */
class Utterance(private val graceMs: Long) {
    sealed interface Next {
        /** Keep the mic open this long for more; send if nothing comes. */
        data class ListenMore(val ms: Long) : Next
        data class Send(val text: String) : Next
        data class NotHeard(val reason: String) : Next
        data object TimedOut : Next
    }

    private val parts = mutableListOf<String>()
    val text: String get() = parts.joinToString(" ")

    /** The recognizer returned a piece. */
    fun heard(piece: String): Next {
        val p = piece.trim()
        if (p.isNotEmpty()) parts.add(p)
        return when {
            parts.isEmpty() -> Next.NotHeard("Didn't catch that")
            graceMs > 0 -> Next.ListenMore(graceMs)
            else -> Next.Send(text)
        }
    }

    /** The grace period passed in silence. */
    fun graceOver(): Next = if (parts.isEmpty()) Next.NotHeard("Didn't catch that") else Next.Send(text)

    /** The recognizer failed (often: nothing more was said). What was already heard is still sent. */
    fun failed(reason: String): Next = if (parts.isEmpty()) Next.NotHeard(reason) else Next.Send(text)

    /** The mic's time limit. */
    fun timeLimit(): Next = if (parts.isEmpty()) Next.TimedOut else Next.Send(text)
}
