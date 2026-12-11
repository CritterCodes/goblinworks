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

    /**
     * A save under way (outcome null) or judged. `told`: its outcome was already said while he was elsewhere. `orphan`: it
     * was under way when the process died (brought back from saved state): nothing runs for it, so it is judged on return.
     */
    data class Pending(val stance: String, val words: String, val before: Set<String>, val outcome: Outcome?, val told: Boolean = false, val orphan: Boolean = false)

    /** The reply a save brought back after the process died is judged as: lost (it may have landed). */
    val restoredReply: BoardClient.Reply<Board.Answer> =
        BoardClient.Reply.Failed(BoardClient.Problem(BoardClient.Kind.MAYBE_SAVED, "The app was closed while saving."))

    /** The saves, for the activity's saved state (they outlive the process: his words, the ids before, the outcome). */
    fun encode(saves: Map<String, Pending>): String {
        val all = org.json.JSONObject()
        for ((k, s) in saves) all.put(k, org.json.JSONObject().put("stance", s.stance).put("words", s.words)
            .put("before", org.json.JSONArray(s.before.toList())).put("told", s.told)
            .apply {
                when (val o = s.outcome) {
                    is Outcome.Saved -> put("outcome", "saved").put("message", o.message)
                    is Outcome.NotSaved -> put("outcome", "notSaved").put("message", o.message)
                    is Outcome.Unsure -> put("outcome", "unsure").put("message", o.message)
                    null -> {}
                }
            })
        return all.toString()
    }

    /** The saves brought back; one that was under way comes back an [Pending.orphan]. Anything unreadable: none. */
    fun decode(raw: String?): Map<String, Pending> {
        val all = try { org.json.JSONObject(raw ?: return emptyMap()) } catch (_: Exception) { return emptyMap() }
        return all.keys().asSequence().mapNotNull { k ->
            val j = all.optJSONObject(k) ?: return@mapNotNull null
            val before = j.optJSONArray("before")?.let { a -> (0 until a.length()).map { a.optString(it) }.filter { it.isNotEmpty() }.toSet() } ?: emptySet()
            val message = j.optString("message")
            val outcome = when (j.optString("outcome")) {
                "saved" -> Outcome.Saved(message); "notSaved" -> Outcome.NotSaved(message); "unsure" -> Outcome.Unsure(message); else -> null
            }
            k to Pending(j.optString("stance", "answer"), j.optString("words"), before, outcome, j.optBoolean("told"), orphan = outcome == null)
        }.toMap()
    }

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
        pending != null -> pending.outcome?.let { Next.Apply(it) }
            ?: if (pending.orphan) Next.Check(Sent(pending.stance, pending.words, pending.before)) else Next.Waiting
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
