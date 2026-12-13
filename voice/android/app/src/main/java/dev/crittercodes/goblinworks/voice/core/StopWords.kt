package dev.crittercodes.goblinworks.voice.core

/**
 * Stop phrases (call round 2, 2026-12-11; Claude's choice under DECISIONS 56): in a call, "stop", "wait", "hold on",
 * "hang on", "shut up" or "enough" interrupts Claude on its own (talking over it otherwise needs two words of his own,
 * core/EchoGuard.kt). Said alone after interrupting, it only stops Claude, as a tap does, and is never sent as a message.
 */
object StopWords {
    val PHRASES: List<List<String>> = listOf("stop", "wait", "hold on", "hang on", "shut up", "enough").map { it.split(' ') }
    /** Said around a stop phrase without changing it ("okay stop", "stop please"). */
    private val SOFT = setOf("okay", "ok", "please", "no", "just", "claude", "hey", "um", "uh", "mm", "hmm", "oh")

    /** The words (lower case, no punctuation) are only a stop phrase, maybe repeated ("stop stop") or softened. */
    fun only(heard: String): Boolean {
        var w = EchoGuard.words(heard).filter { it !in SOFT }
        if (w.isEmpty()) return false
        while (w.isNotEmpty()) {
            val p = PHRASES.firstOrNull { w.take(it.size) == it } ?: return false
            w = w.drop(p.size)
        }
        return true
    }

    /** The phrase the words end with, if any (his words come last in a partial result). */
    fun endingIn(words: List<String>): List<String>? = PHRASES.firstOrNull { p -> words.size >= p.size && words.takeLast(p.size) == p }
}
