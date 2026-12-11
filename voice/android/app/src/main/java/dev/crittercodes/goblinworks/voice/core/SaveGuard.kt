package dev.crittercodes.goblinworks.voice.core

/**
 * The Questions page's guard against a second send (S1d review 2). A save runs in a scope that outlives the activity,
 * its result kept in AppState as a [Pending]; the page also keeps what it sent (stance and words) in saved state until
 * the outcome is applied. When the page comes (back) to a question, [next] says what to do — never "send again" while
 * the first may have landed.
 */
object SaveGuard {
    /** A save sent for one question: its stance and words, and its reply once it came (null while on its way). */
    data class Pending(val stance: String, val words: String, val result: BoardClient.Reply<Board.Answer>?)

    sealed interface Next {
        /** Nothing was sent: the page is free. */
        data object Idle : Next
        /** On its way: the page stays locked. */
        data object Waiting : Next
        /** Saved: clear those words and say so. */
        data class Saved(val stance: String, val words: String) : Next
        /** Not saved (refused, or never sent): say why; the draft stays. */
        data class Failed(val message: String) : Next
        /** It may have landed (the reply lost, or the app gone mid-save): read the board and look before anything else. */
        data class Check(val stance: String, val words: String) : Next
    }

    /** `sent`: the stance and words the page's saved state says were sent and not yet settled. */
    fun next(pending: Pending?, sent: Pair<String, String>?): Next {
        if (pending != null) {
            val r = pending.result ?: return Next.Waiting
            return when {
                r is BoardClient.Reply.Ok -> Next.Saved(pending.stance, pending.words)
                r is BoardClient.Reply.Failed && r.problem.kind == BoardClient.Kind.MAYBE_SAVED -> Next.Check(pending.stance, pending.words)
                r is BoardClient.Reply.Failed -> Next.Failed(r.problem.message)
                else -> Next.Check(pending.stance, pending.words)
            }
        }
        return if (sent != null) Next.Check(sent.first, sent.second) else Next.Idle
    }
}
