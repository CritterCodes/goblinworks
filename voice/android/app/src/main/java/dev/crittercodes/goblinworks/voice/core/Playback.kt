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
        /**
         * Sentences, each spoken as its own piece (a pause between). A sentence ends at . ! ? followed by a space and
         * not a lower-case word, so "1.5 s", "0.19.2" and "e.g. this" are not cut apart (2026-12-11: "0.19.2" was read
         * as three sentences). The hub's `voice/server/src/ear.mjs` splits the same way.
         */
        fun split(text: String): List<String> =
            text.trim().split(SENTENCE_END).map { it.trim() }.filter { it.isNotEmpty() }.ifEmpty { listOf(text.trim()) }

        private val SENTENCE_END = Regex("(?<=[.!?…][\"')\\]]{0,3})\\s+(?=[^a-z\\s])")

        private fun norm(t: String) = t.lowercase().replace(Regex("[^a-z ]"), " ").replace(Regex("\\s+"), " ").trim()

        fun command(heard: String): Command? = when (norm(heard)) {
            "continue", "keep going", "go on", "resume", "carry on", "keep reading", "go ahead and continue" -> Command.RESUME
            "repeat", "repeat that", "say that again", "read it again", "start over", "say it again", "again", "repeat it" -> Command.REPEAT
            else -> null
        }
    }
}
