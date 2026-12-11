package dev.crittercodes.goblinworks.voice.core

/**
 * The whole answer, made speakable: markdown marks dropped, list items and headings as sentences, code blocks, links
 * and file paths left out (a path is said as its file name). For "Read aloud: whole answer".
 */
object Spoken {
    private val FENCE = Regex("```[\\s\\S]*?```")
    private val LINK = Regex("\\[([^\\]]+)]\\([^)]+\\)")
    private val URL = Regex("https?://\\S+?(?=[.,;:!?)]?(\\s|$))")
    private val PATH = Regex("(?<![\\w/])(?:~|/)?(?:[\\w.-]+/)+([\\w.-]+\\.[A-Za-z0-9]{1,6})(?![\\w/])")
    private val TABLE_RULE = Regex("^\\|?\\s*:?-{2,}.*$")

    fun forSpeech(markdown: String): String {
        var t = markdown.replace(FENCE, "\n(code left out)\n")
        t = t.replace(LINK, "$1").replace(URL, "a link")
        val sentences = mutableListOf<String>()
        for (raw in t.lines()) {
            var line = raw.trim()
            if (line.isEmpty() || TABLE_RULE.matches(line)) continue
            if (line.startsWith("|")) line = line.trim('|').split("|").joinToString(", ") { it.trim() }
            line = line.replace(Regex("^#+\\s*"), "").replace(Regex("^(?:[-*•]|\\d+\\.)\\s+"), "").replace(Regex("^>\\s*"), "")
            line = line.replace(PATH) { m -> m.groupValues[1] }
            line = line.replace(Regex("\\*\\*|__|`"), "").replace(Regex("(?<!\\w)[*_](?=\\S)|(?<=\\S)[*_](?!\\w)"), "")
            line = line.trim().removeSuffix(":").trim()
            if (line.isEmpty()) continue
            if (line == "(code left out)") { sentences.add(line); continue }
            sentences.add(if (line.last() in ".!?") line else "$line.")
        }
        return sentences.joinToString(" ").replace(Regex("\\s+"), " ").trim()
    }
}
