package dev.crittercodes.goblinworks.voice.core

/** Words and shapes for the chat, kept out of the screen code so they can be tested. */
object ChatText {
    /**
     * The working line from what the session is doing (its hooks, hub: src/activity.mjs); null when nothing specific
     * is known, and the chat shows its playful "thinking" words instead.
     */
    fun doing(activity: String?): String? = when (activity) {
        "coding" -> "Editing code"
        "testing" -> "Running tests"
        "reading" -> "Reading files"
        "searching" -> "Searching the code"
        "terminal" -> "Running a command"
        "git_commit" -> "Committing"
        "git_merge" -> "Merging"
        "agent_spawn" -> "Sending out a helper"
        "needs_approval" -> "Waiting for your OK"
        "needs_input" -> "Waiting for you"
        else -> null
    }

    /** After a send the button turns to ■ as the turn starts: a second tap that quick was meant for Send, not Stop. */
    const val STOP_AFTER_SEND_MS = 1_000L
    fun canStop(nowMs: Long, lastSendMs: Long) = nowMs - lastSendMs >= STOP_AFTER_SEND_MS

    /** How long after he starts a session its Claude may take to come up before the chat calls it not running. */
    const val STARTING_FOR_MS = 90_000L

    /** The chat's line for a session whose Claude isn't connected; null when it is. */
    fun sessionLine(connected: Boolean, startedAtMs: Long?, nowMs: Long): String? = when {
        connected -> null
        startedAtMs != null && nowMs - startedAtMs < STARTING_FOR_MS -> "Starting session…"
        else -> "Session not running"
    }

    sealed interface Block {
        data class Prose(val text: String) : Block
        /** A fenced code block, exactly as written (indentation and blank lines kept); `lang` from its opening fence. */
        data class Code(val code: String, val lang: String?) : Block
    }

    private val FENCE = Regex("^(\\s*)(`{3,}|~{3,})\\s*([\\w+#.-]*)\\s*$")

    /**
     * An answer split into prose and fenced code blocks (``` or ~~~, three or more; it closes with the same mark at least
     * as long, so a longer fence can hold a shorter one); an unclosed fence runs to the end.
     */
    fun blocks(text: String): List<Block> {
        val out = mutableListOf<Block>()
        val prose = StringBuilder()
        var code: StringBuilder? = null
        var lang: String? = null
        var indent = 0
        var mark = ""
        fun closes(line: String): Boolean {
            val t = line.trim()
            return t.length >= mark.length && t.all { it == mark[0] }
        }
        fun flushProse() { prose.toString().trim().takeIf { it.isNotEmpty() }?.let { out += Block.Prose(it) }; prose.clear() }
        fun flushCode() { out += Block.Code(code.toString().trimEnd('\n'), lang); code = null }
        for (line in text.lines()) {
            val fence = FENCE.find(line)
            val c = code
            when {
                c == null && fence != null -> {
                    flushProse()
                    code = StringBuilder(); indent = fence.groupValues[1].length; mark = fence.groupValues[2]
                    lang = fence.groupValues[3].ifEmpty { null }
                }
                c != null && closes(line) -> flushCode()
                // Inside a fence: the line as is, less the fence's own indentation (a fence inside a list item).
                c != null -> { var cut = 0; while (cut < indent && cut < line.length && line[cut] == ' ') cut++; c.append(line.substring(cut)).append('\n') }
                else -> prose.append(line).append('\n')
            }
        }
        if (code != null) flushCode()
        flushProse()
        return out
    }
}
