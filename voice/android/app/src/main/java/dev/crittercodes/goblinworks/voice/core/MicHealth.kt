package dev.crittercodes.goblinworks.voice.core

/**
 * Is the mic sending anything? A live mic, even in a quiet room, wanders in level; a link that sends nothing (one report:
 * the glasses' held call link on some phones) stays flat. Fed the recognizer's level readings (about 10 a second).
 */
class MicHealth {
    private var n = 0
    private var low = Float.MAX_VALUE
    private var high = -Float.MAX_VALUE

    fun level(db: Float) { n++; low = minOf(low, db); high = maxOf(high, db) }

    /** Long enough to tell, and flat all along. */
    fun deaf(): Boolean = n >= 30 && high - low < 0.5f
}
