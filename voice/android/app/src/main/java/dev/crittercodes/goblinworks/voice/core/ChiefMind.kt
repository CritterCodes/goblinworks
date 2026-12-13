package dev.crittercodes.goblinworks.voice.core

import java.time.Instant

/**
 * Bolin's "Mind" (DECISIONS 95, 2026-12-13; the owner: "its still hard to see in bolins mind, I still feel like hes idle
 * a lot but there's no way to know", then "i want it"): the Now card above his Today — a coloured dot, what he is doing
 * this minute in words, the steps of the last 15 minutes, and "stale" after 10 minutes with no status. Kept out of the
 * screen code to be tested.
 */
object ChiefMind {
    /** No status for this long: what the card shows may no longer be true. */
    const val STALE_MS = 10 * 60_000L
    /** The steps shown: the last 15 minutes' … */
    const val RECENT_MS = 15 * 60_000L
    /** … at most this many. */
    const val STEPS_MAX = 8

    /** The dot's colour, by meaning: green working, blue Codex, grey idle, red out of usage, hollow when stale. */
    enum class Dot { WORKING, CODEX, IDLE, OUT, STALE }

    /** One line under the headline: when, and what. */
    data class Step(val at: Long, val text: String)

    fun stale(m: Protocol.Mind, nowMs: Long): Boolean = nowMs - m.receivedAt > STALE_MS

    fun dot(m: Protocol.Mind, nowMs: Long): Dot = if (stale(m, nowMs)) Dot.STALE else when (m.state) {
        "working" -> Dot.WORKING
        "codex", "codex-chat" -> Dot.CODEX
        "out of usage" -> Dot.OUT
        else -> Dot.IDLE
    }

    /** "Working: listing Winter on Etsy", "2 Codex jobs: photos, tests", "Idle 18 min", "Out of Claude usage" … */
    fun headline(m: Protocol.Mind, nowMs: Long): String = when (m.state) {
        "working" -> if (m.step.isNotBlank()) "Working: ${m.step}" else "Working"
        "codex" -> m.codexJobs.size.let { n ->
            if (n == 0) "Waiting on Codex" else "$n Codex job${if (n == 1) "" else "s"}: ${m.codexJobs.joinToString(", ") { it.what.ifBlank { "a job" } }}"
        }
        "codex-chat" -> "Chatting through Codex"
        "out of usage" -> "Out of Claude usage"
        "idle" -> (m.idleMinutes?.toLong() ?: m.since?.let { (nowMs - it).coerceAtLeast(0) / 60_000 })?.let { "Idle ${minutes(it)}" } ?: "Idle"
        else -> m.state
    }

    /** "No update for 12 min: this may be out of date", or null while fresh. */
    fun staleLine(m: Protocol.Mind, nowMs: Long): String? =
        if (!stale(m, nowMs)) null else "No update for ${minutes((nowMs - m.receivedAt) / 60_000)}: this may be out of date"

    /** His steps and his Today entries of the last 15 minutes, newest first, at most [STEPS_MAX]. */
    fun steps(m: Protocol.Mind?, day: List<Protocol.DayEntry>, nowMs: Long): List<Step> {
        val from = nowMs - RECENT_MS
        val mine = m?.recent.orEmpty().map { Step(it.at, it.step) }
        val today = day.mapNotNull { e ->
            val at = runCatching { Instant.parse(e.at).toEpochMilli() }.getOrNull() ?: return@mapNotNull null
            Step(at, ChiefDay.firstLine(e))
        }
        return (mine + today).filter { it.at >= from && it.text.isNotBlank() }.sortedByDescending { it.at }.take(STEPS_MAX)
    }

    /** "18 min", "1 h 5 min", "2 h". */
    fun minutes(n: Long): String = when {
        n < 60 -> "$n min"
        n % 60 == 0L -> "${n / 60} h"
        else -> "${n / 60} h ${n % 60} min"
    }
}
