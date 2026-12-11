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
