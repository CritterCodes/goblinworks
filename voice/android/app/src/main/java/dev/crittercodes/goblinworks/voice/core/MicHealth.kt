package dev.crittercodes.goblinworks.voice.core

/**
 * Is the held call link's mic sending anything, over a whole call? Google's recognizer reports a fixed floor (about
 * -2.12 dB) in silence, so a silent turn on a working mic looks flat too. A deaf link (one report: some phones go
 * silent over the held link) never rises above that floor: judged deaf only when the call has had two turns or more,
 * long enough to tell, and no level ever rose. Fed the recognizer's level readings (about 10 a second); one per call.
 */
class MicHealth {
    private var n = 0
    private var turns = 0
    private var low = Float.MAX_VALUE
    private var high = -Float.MAX_VALUE

    fun level(db: Float) { n++; low = minOf(low, db); high = maxOf(high, db) }

    /** A turn of the call ended. */
    fun endTurn() { turns++ }

    fun deaf(): Boolean = turns >= 2 && n >= 60 && high - low < 0.5f
}
