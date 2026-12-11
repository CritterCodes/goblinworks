package dev.crittercodes.goblinworks.voice.core

/**
 * The conversation an answer's notification shows (IDEAS 8, 2026-12-11): per session, Claude's recent answers and the
 * owner's replies from the notification, oldest first, so a watch or Android Auto reads them as one conversation. Cleared
 * when he opens or hears that session. Main thread only (the service and the backup check both post on it).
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

        /** The long-lived conversation shortcut of a session (Android 11+ conversations, Auto, Wear). */
        fun shortcutId(session: String?) = "session-" + (session ?: "")
    }

    /** One line: Claude's answer (`seq` > 0 when it has a message number) or his reply. `at`: ms. */
    data class Line(val fromClaude: Boolean, val text: String, val at: Long, val seq: Long = 0)

    private val bySession = HashMap<String, ArrayDeque<Line>>()

    fun add(session: String?, line: Line): List<Line> {
        val q = bySession.getOrPut(session ?: "") { ArrayDeque() }
        if (line.seq > 0 && q.any { it.seq == line.seq }) return q.toList()
        q.addLast(line)
        while (q.size > max) q.removeFirst()
        return q.toList()
    }

    fun lines(session: String?): List<Line> = bySession[session ?: ""]?.toList().orEmpty()

    fun clear(session: String?) { bySession.remove(session ?: "") }
}
