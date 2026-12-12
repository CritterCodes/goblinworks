package dev.crittercodes.goblinworks.voice.core

/**
 * Permission prompts and Claude's questions (DECISIONS 56, 2026-12-11): said and shown ("demo needs your OK") with
 * buttons in the chat, on the Waiting screen and on a notification. They are answered only by those buttons, never by
 * voice, where a misheard word could approve. The hub sends the keys, and only while the session still shows the prompt.
 */
object Prompts {
    const val MAX_BODY = 400

    /** The buttons, as (label, choice): Approve / Deny; a question's options and Cancel; none when it can't be picked here. */
    fun buttons(p: Protocol.Prompt): List<Pair<String, String>> = when {
        p.kind == "approval" -> listOf("Approve" to "approve", "Deny" to "deny")
        p.options.isEmpty() -> emptyList()
        else -> p.options.mapIndexed { i, o -> o to "${i + 1}" } + ("Cancel" to "deny")
    }

    fun title(session: String, p: Protocol.Prompt) =
        if (p.kind == "question") "$session is asking you something" else "$session needs your OK"

    /** What it is about: the tool and its command or file; a question's words. */
    fun body(p: Protocol.Prompt): String {
        val t = if (p.kind == "question") p.question.orEmpty()
            else listOfNotNull(p.tool, p.detail?.takeIf { it.isNotBlank() }).joinToString(": ")
        return if (t.length > MAX_BODY) t.take(MAX_BODY - 1) + "…" else t
    }

    /** Which prompts have had a notification: each once; one that went is cleared. Main thread only. */
    class Notified {
        private val shown = HashMap<String, String>()   // session → prompt id

        /** The sessions' prompts now → (new ones to notify, sessions whose notification goes). */
        fun update(now: Map<String, Protocol.Prompt>): Pair<List<Pair<String, Protocol.Prompt>>, List<String>> {
            val gone = shown.keys.filter { now[it] == null }
            gone.forEach { shown.remove(it) }
            val fresh = now.entries.filter { shown[it.key] != it.value.id }.map { it.key to it.value }
            fresh.forEach { (s, p) -> shown[s] = p.id }
            return fresh to gone
        }
    }
}

/**
 * Bolin's proposals (DECISIONS 66, 2026-12-12: "a path for me to give him explicit permission on a plan"): a message for
 * a session that waits for the owner's OK, shown with the prompts (the Waiting tab, a notification) with Approve / Deny.
 * Answered with the prompts' own answer frame; only Approve sends it to the session, as his word. Also the words of the
 * quiet notification for Bolin's small requests to sessions (nudge_session).
 */
object Proposals {
    val buttons = listOf("Approve" to "approve", "Deny" to "deny")

    /** The hub's proposal ids start "p-" (a prompt's "a-"; the phone's own message ids "s-"): what an answer is for. */
    fun isProposal(id: String) = id.startsWith("p-")

    /** The longest why the notification shows whole. */
    const val MAX_WHY_SHOWN = 200

    /**
     * The whole proposal fits on its notification (review, 2026-12-12: he must never approve words he can't see): only
     * then does it carry Approve / Deny; otherwise a tap opens the Waiting tab, where all of it shows.
     */
    fun fitsNotification(p: Protocol.Proposal) =
        "${p.session}: ${p.text}".length <= Prompts.MAX_BODY && (p.why?.length ?: 0) <= MAX_WHY_SHOWN

    /** Each Approve / Deny intent its own (the intent's data), so one notification's button never answers another's. */
    fun answerUri(session: String, id: String, choice: String) = "goblinworks://answer/$session/$id/$choice"

    /** A notification's answer is sent only while that proposal still waits, for that session. */
    fun stillWaiting(list: List<Protocol.Proposal>, id: String, session: String) = list.any { it.id == id && it.session == session }

    private fun named(name: String) = name.replaceFirstChar { it.uppercase() }

    fun title(p: Protocol.Proposal) = "${named(p.from)} asks your OK"

    /** The session and the message it would get. */
    fun body(p: Protocol.Proposal): String {
        val t = "${p.session}: ${p.text}"
        return if (t.length > Prompts.MAX_BODY) t.take(Prompts.MAX_BODY - 1) + "…" else t
    }

    fun why(p: Protocol.Proposal): String? = p.why?.takeIf { it.isNotBlank() }?.let { "Why: $it" }

    /** The notification's one line: "Bolin asks your OK: demo: merge the nav branch". */
    fun notificationText(p: Protocol.Proposal) = "${title(p)}: ${body(p)}"

    /** "Bolin asked demo: re-run the failed build". */
    fun nudgeText(n: Protocol.Frame.Nudge) = "${named(n.from)} asked ${n.session}: ${n.request}"

    /** Which proposals have had a notification: each once; one answered or gone is cleared. Main thread only. */
    class Notified {
        private val shown = LinkedHashSet<String>()

        /** The proposals now → (new ones to notify, ids whose notification goes). */
        fun update(now: List<Protocol.Proposal>): Pair<List<Protocol.Proposal>, List<String>> {
            val ids = now.map { it.id }.toSet()
            val gone = shown.filter { it !in ids }
            shown.removeAll(gone.toSet())
            val fresh = now.filter { it.id !in shown }
            fresh.forEach { shown += it.id }
            return fresh to gone
        }
    }
}
