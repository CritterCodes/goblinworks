package dev.crittercodes.goblinworks.voice.core

/**
 * What is being read aloud, sentence by sentence, so it can be paused (where it stopped is kept), resumed from that
 * sentence, or repeated from the start. And the few words that do that by voice: the phone answers them itself.
 */
class Playback(val text: String) {
    enum class Command { RESUME, REPEAT }

    val sentences: List<String> = split(text)
    /** The sentence being read (or the one to resume from). */
    var at = 0
    var paused = false

    fun remaining(): String = sentences.drop(at).joinToString(" ")

    companion object {
        fun split(text: String): List<String> =
            Regex("[^.!?]+[.!?]+[\"')\\]]*|[^.!?]+$").findAll(text).map { it.value.trim() }.filter { it.isNotEmpty() }.toList()
                .ifEmpty { listOf(text.trim()) }

        private fun norm(t: String) = t.lowercase().replace(Regex("[^a-z ]"), " ").replace(Regex("\\s+"), " ").trim()

        fun command(heard: String): Command? = when (norm(heard)) {
            "continue", "keep going", "go on", "resume", "carry on", "keep reading", "go ahead and continue" -> Command.RESUME
            "repeat", "repeat that", "say that again", "read it again", "start over", "say it again", "again", "repeat it" -> Command.REPEAT
            else -> null
        }
    }
}
