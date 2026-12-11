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

    sealed interface Block {
        data class Prose(val text: String) : Block
        /** A fenced code block, exactly as written (indentation and blank lines kept); `lang` from its opening fence. */
        data class Code(val code: String, val lang: String?) : Block
    }

    private val FENCE = Regex("^(\\s*)```\\s*([\\w+#.-]*)\\s*$")

    /** An answer split into prose and ``` fenced code blocks; an unclosed fence runs to the end. */
    fun blocks(text: String): List<Block> {
        val out = mutableListOf<Block>()
        val prose = StringBuilder()
        var code: StringBuilder? = null
        var lang: String? = null
        var indent = 0
        fun flushProse() { prose.toString().trim().takeIf { it.isNotEmpty() }?.let { out += Block.Prose(it) }; prose.clear() }
        fun flushCode() { out += Block.Code(code.toString().trimEnd('\n'), lang); code = null }
        for (line in text.lines()) {
            val fence = FENCE.find(line)
            val c = code
            when {
                c == null && fence != null -> {
                    flushProse()
                    code = StringBuilder(); indent = fence.groupValues[1].length; lang = fence.groupValues[2].ifEmpty { null }
                }
                c != null && line.trim() == "```" -> flushCode()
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
