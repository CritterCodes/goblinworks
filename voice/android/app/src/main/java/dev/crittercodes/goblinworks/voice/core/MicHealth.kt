package dev.crittercodes.goblinworks.voice.core

import kotlin.math.abs

/**
 * Is the held call link's mic sending anything, over a whole call? Google's recognizer reports a fixed floor (about
 * -2.12 dB) in silence, so a silent turn on a working mic looks flat too. A deaf link (one report: some phones go
 * silent over the held link) never rises above that floor: judged deaf only when the call has had two turns or more,
 * long enough to tell, and no level ever rose. Fed the recognizer's level readings (about 10 a second); one per call.
 *
 * Early (call round 2, 2026-12-11; the idea from VisionClaw's pull request 60, written afresh): a turn whose first 3 s
 * are dead flat at the floor (or exactly zero) while the recognizer hears nothing, on a link that has not shown a
 * sound yet in this call, is deaf at once; waiting a whole turn lost his first message. Stricter than the whole-call
 * rule (a spread under 0.1 dB, not 0.5), and never once the link has shown it works, so a quiet speaker isn't judged deaf.
 */
class MicHealth {
    companion object {
        const val EARLY_MS = 3_000L
        /** Google's silence floor is about -2.12 dB: at or under this is "the floor". */
        private const val FLOOR_DB = -2.0f
        private const val EARLY_SPREAD_DB = 0.1f
        private const val EARLY_READINGS = 20
    }

    private var n = 0
    private var turns = 0
    private var low = Float.MAX_VALUE
    private var high = -Float.MAX_VALUE

    // this turn's first readings
    private var turnStart = -1L
    private var turnN = 0
    private var turnLow = Float.MAX_VALUE
    private var turnHigh = -Float.MAX_VALUE
    private var lastAt = -1L
    private var heard = false

    fun level(db: Float) { n++; low = minOf(low, db); high = maxOf(high, db) }

    /** A reading at `atMs` (any clock): counted for the whole call and, within its first 3 s, for this turn. */
    fun level(db: Float, atMs: Long) {
        level(db)
        if (turnStart < 0 || atMs - turnStart > EARLY_MS) return
        turnN++; turnLow = minOf(turnLow, db); turnHigh = maxOf(turnHigh, db); lastAt = atMs
    }

    /** A turn's mic opens at `atMs`. */
    fun startTurn(atMs: Long) {
        turnStart = atMs; turnN = 0; turnLow = Float.MAX_VALUE; turnHigh = -Float.MAX_VALUE; lastAt = -1L; heard = false
    }

    /** The recognizer heard something this turn (speech began, words came). */
    fun heard() { heard = true }

    /** A turn of the call ended. */
    fun endTurn() { turns++; turnStart = -1L }

    fun deaf(): Boolean = turns >= 2 && n >= 60 && high - low < 0.5f

    /** The first 3 s of this turn: dead flat, at the floor or zero, nothing heard, and the link never showed a sound. */
    fun deafEarly(nowMs: Long): Boolean {
        if (turnStart < 0 || heard || nowMs - turnStart < EARLY_MS || turnN < EARLY_READINGS) return false
        if (lastAt - turnStart < EARLY_MS - 500) return false            // readings stopped early: can't tell
        if (high - low >= 0.5f) return false                             // the link has shown a sound in this call
        if (turnHigh - turnLow >= EARLY_SPREAD_DB) return false
        return turnHigh <= FLOOR_DB || (abs(turnHigh) < 0.01f && abs(turnLow) < 0.01f)
    }
}
