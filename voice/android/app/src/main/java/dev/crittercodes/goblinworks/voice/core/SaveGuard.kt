package dev.crittercodes.goblinworks.voice.core

/**
 * The Questions page's guard against a second send (S1d reviews 2–3). A save — sending it and judging its reply — runs
 * in a scope that outlives the activity, its [Outcome] kept in AppState as a [Pending]; the page also keeps what it sent
 * ([Sent]) in saved state until the outcome is applied, so even a process that died mid-save is judged on return. When
 * the page comes (back) to a question, [next] says what to do — never "send again" while the first may have landed.
 */
object SaveGuard {
    /** What was sent for one question, and the ids of the answers to it on the board just before. */
    data class Sent(val stance: String, val words: String, val before: Set<String>)

    /** A save under way (outcome null) or judged. `told`: its outcome was already said while he was elsewhere. */
    data class Pending(val stance: String, val words: String, val before: Set<String>, val outcome: Outcome?, val told: Boolean = false)

    sealed interface Outcome {
        val message: String
        /** It is on the hub: clear the words that were sent. */
        data class Saved(override val message: String) : Outcome
        /** Refused, or never sent: say why; the draft stays. */
        data class NotSaved(override val message: String) : Outcome
        /** It may have landed and could not be found: say so before he sends again; the draft stays. */
        data class Unsure(override val message: String) : Outcome
    }

    sealed interface Next {
        data object Idle : Next
        data object Waiting : Next
        data class Apply(val outcome: Outcome) : Next
        /** The app was gone mid-save: judge it as a lost reply (read the board, look). */
        data class Check(val sent: Sent) : Next
    }

    const val SAVED = "Saved. It waits to be recorded in the docs."
    const val FOUND = "It was saved: it is in the list."
    const val UNSURE = "It may have been saved — check the list before sending again."

    fun next(pending: Pending?, sent: Sent?): Next = when {
        pending != null -> pending.outcome?.let { Next.Apply(it) } ?: Next.Waiting
        sent != null -> Next.Check(sent)
        else -> Next.Idle
    }

    /**
     * A save's reply judged. A lost one (MAYBE_SAVED) is looked up on a board read now ([board], blocking: a fresh read,
     * never the one in memory) against the answers there before the send ([before]).
     */
    fun judge(reply: BoardClient.Reply<Board.Answer>, board: () -> BoardClient.Reply<Board.View>, question: String, stance: String, words: String, before: Set<String>): Outcome =
        when {
            reply is BoardClient.Reply.Ok -> Outcome.Saved(SAVED)
            reply is BoardClient.Reply.Failed && reply.problem.kind != BoardClient.Kind.MAYBE_SAVED -> Outcome.NotSaved(reply.problem.message)
            else -> {
                val now = try { board() } catch (_: Exception) { null }
                if (now is BoardClient.Reply.Ok && Board.savedAlready(now.value, question, stance, words, before)) Outcome.Saved(FOUND)
                else Outcome.Unsure(UNSURE)
            }
        }
}
