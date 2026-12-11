package dev.crittercodes.goblinworks.voice.core

/**
 * Talking over Claude in a call (2026-12-11, the owner: *"it doesn't let me interrupt you right now"*): while Claude
 * speaks, the recognizer keeps listening, and his words stop Claude. But the mic also hears Claude's own voice back
 * (the glasses' speakers are close to their mic; echo cancellation takes most, not all). So a partial result interrupts
 * only when its last few words hold at least two real words (not "um", "mm") that are not in what Claude is saying
 * now or said just before, allowing for the recognizer mishearing Claude's words a little ("test" for "tests").
 * Only the last few words are looked at: one partial result can hold Claude's echo and then his own words.
 * A stop phrase ("stop", "wait", "hold on" …, core/StopWords.kt) ending the words interrupts on its own, unless its
 * words are Claude's own (call round 2, 2026-12-11).
 */
object EchoGuard {
    /** Sounds the recognizer writes down that are not words he means. */
    private val FILLERS = setOf("um", "uh", "uhm", "umm", "mm", "mmm", "hmm", "hm", "mhm", "ah", "oh", "er", "erm", "huh")
    /** His words come last in a partial result: look at this many. */
    private const val TAIL = 4
    /** Of those, this many not Claude's: him. */
    private const val NEED = 2

    fun words(s: String): List<String> =
        s.lowercase().split(Regex("[^\\p{L}\\p{N}']+")).map { it.trim('\'') }.filter { w -> w.any { it.isLetterOrDigit() } }

    private fun real(w: String) = w !in FILLERS

    /** `heard`: the recognizer's words so far. `speaking`: what Claude is saying now, and what it said just before. */
    fun isBargeIn(heard: String, speaking: List<String>): Boolean {
        val said = words(heard).filter(::real)
        val claude = speaking.flatMap(::words).toSet()
        // A stop phrase ending what he said interrupts on its own (round 2), unless it is Claude's own words heard back.
        StopWords.endingIn(said)?.let { p -> if (p.any { !echo(it, claude) }) return true }
        if (said.size < NEED) return false
        val tail = said.takeLast(TAIL)
        return tail.count { !echo(it, claude) } >= NEED
    }

    /**
     * One of Claude's words, maybe misheard a little: another ending of it ("test" for "tests", "deploy" for "deployed"),
     * or one letter off in a word of 5 letters or more. Shorter words must match: "wait" is not "want".
     */
    private fun echo(w: String, claude: Set<String>): Boolean = w in claude || claude.any { c ->
        val (short, long) = if (c.length <= w.length) c to w else w to c
        (short.length >= 4 && long.startsWith(short) && long.length - short.length <= 2) ||
            (short.length >= 5 && long.length - short.length <= 1 && editDistance(c, w) <= 1)
    }

    private fun editDistance(a: String, b: String): Int {
        var prev = IntArray(b.length + 1) { it }
        for (i in 1..a.length) {
            val cur = IntArray(b.length + 1)
            cur[0] = i
            for (j in 1..b.length) cur[j] = minOf(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + if (a[i - 1] == b[j - 1]) 0 else 1)
            prev = cur
        }
        return prev[b.length]
    }
}

/**
 * The fallback when the recognizer can't run while Claude talks (some phones refuse two at once): a voice detector on
 * the mic's level. It learns the room's level (the echo of Claude's voice that is left after echo cancellation
 * included: the floor follows the quiet moments, and rises slowly), and fires when a sound stays well above it for long
 * enough (`needMs` of the last `windowMs`); never while it is still learning (`warmupMs`). It can't tell his words
 * from Claude's, so it is a fallback only: echo cancellation must do the rest.
 */
class LevelGate(
    private val marginDb: Double = 15.0,
    private val needMs: Int = 300,
    private val windowMs: Int = 600,
    private val warmupMs: Int = 400,
    /** Below this a sound is never a voice (dBFS). */
    private val minDb: Double = -50.0,
) {
    private var floor = Double.NaN
    private var elapsed = 0
    private val recent = ArrayDeque<Pair<Int, Boolean>>()

    /** One frame of `ms` at `db` (dBFS, 0 = full scale). True: a voice, stop Claude. */
    fun frame(db: Double, ms: Int): Boolean {
        elapsed += ms
        if (floor.isNaN() || db < floor) floor = db else floor += (db - floor) * 0.01
        val voiced = db > floor + marginDb && db > minDb
        recent.addLast(ms to voiced)
        var total = recent.sumOf { it.first }
        while (total > windowMs && recent.size > 1) { total -= recent.removeFirst().first }
        if (elapsed < warmupMs) return false
        val loud = recent.filter { it.second }.sumOf { it.first }
        if (loud < needMs) return false
        recent.clear()
        return true
    }
}

/** Each answer spoken once (2026-12-11): the hub marks what it already spoke, and this catches a repeat of the same transcript id. */
class SaidOnce(private val keep: Int = 200) {
    private val seen = LinkedHashSet<String>()

    /** True the first time `src` comes (and always for an answer with no id). */
    fun first(src: String?): Boolean {
        if (src.isNullOrEmpty()) return true
        if (!seen.add(src)) return false
        if (seen.size > keep) seen.remove(seen.first())
        return true
    }
}
