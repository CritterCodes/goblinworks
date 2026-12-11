package dev.crittercodes.goblinworks.voice.core

/**
 * The conversation an answer's notification shows (IDEAS 8, 2026-12-11): per session, Claude's recent answers and the
 * owner's replies from the notification, oldest first, so a watch or Android Auto reads them as one conversation. Cleared
 * when he opens or hears that session. Not thread-safe: Notifications holds its lock around it.
 */
class NotifyThreads(private val max: Int = 8) {
    companion object {
        /** An answer's line is capped: a watch or the car reads it out whole. */
        const val MAX_CHARS = 700

        /** What an answer's line says: the spoken summary, then the full text when it says more. */
        fun answerText(speak: String, text: String): String {
            val s = speak.trim(); val t = text.trim()
            val all = when {
                s.isEmpty() -> t
                t.isEmpty() || t == s -> s
                else -> "$s\n\n$t"
            }
            return if (all.length <= MAX_CHARS) all else all.take(MAX_CHARS - 1).trimEnd() + "…"
        }

        /** What his reply's line adds: where the words are (review 1: never "will send" for words that won't). */
        fun replyText(text: String, r: Reply, session: String? = null): String = when (r) {
            Reply.SENT -> text
            Reply.HELD -> "$text (sends when the hub is back)"
            Reply.VOICE_OFF -> "$text (sends when Goblinworks Voice is on)"
            Reply.REFUSED -> "$text (not sent: the hub refused this phone's key)"
            Reply.DROPPED -> "$text (not sent: too long without the hub)"
            Reply.NO_SESSION -> "$text (not sent: there's no session called ${session ?: "that"})"
        }

        /** The long-lived conversation shortcut of a session (Android 11+ conversations, Auto, Wear). */
        fun shortcutId(session: String?) = "session-" + (session ?: "")
    }

    /** Where a reply from the notification is: sent, held (the hub away, or the voice service off), or not sent. */
    enum class Reply { SENT, HELD, VOICE_OFF, REFUSED, DROPPED, NO_SESSION }

    /** One line: Claude's answer (`seq` > 0 when it has a message number) or his reply (`id`: its say id). `at`: ms. */
    data class Line(val fromClaude: Boolean, val text: String, val at: Long, val seq: Long = 0, val id: String? = null)

    private val bySession = HashMap<String, ArrayDeque<Line>>()

    fun add(session: String?, line: Line): List<Line> {
        val q = bySession.getOrPut(session ?: "") { ArrayDeque() }
        if (line.seq > 0 && q.any { it.seq == line.seq }) return q.toList()
        q.addLast(line)
        while (q.size > max) q.removeFirst()
        return q.toList()
    }

    /** A reply's line says something new (it went, or never will). False: it is no longer shown. */
    fun update(session: String?, id: String, text: String): Boolean {
        val q = bySession[session ?: ""] ?: return false
        val i = q.indexOfFirst { it.id == id }
        if (i < 0) return false
        q[i] = q[i].copy(text = text)
        return true
    }

    fun lines(session: String?): List<Line> = bySession[session ?: ""]?.toList().orEmpty()

    fun clear(session: String?) { bySession.remove(session ?: "") }
}
