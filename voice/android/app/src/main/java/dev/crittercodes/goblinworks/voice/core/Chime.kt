package dev.crittercodes.goblinworks.voice.core

import kotlin.math.PI
import kotlin.math.min
import kotlin.math.sin

/**
 * The listening chimes, made as sound samples: two clear notes rising when the mic starts listening ("talk now"),
 * falling when it stops ("got it"). Owner 2026-12-10: the old single beep was not obvious enough. Each note fades in
 * and out (no click), with a soft overtone so it carries over the glasses' call link (8–16 kHz audio).
 */
object Chime {
    /** E6 then A6: rising. */
    val START = listOf(1318.5, 1760.0)
    /** A6 then E6: falling. */
    val END = listOf(1760.0, 1318.5)
    /** A5 then E5: short, low and falling, below both chimes: "cancelled, nothing sent". */
    val CANCEL = listOf(880.0, 659.3)
    const val NOTE_MS = 110
    private const val LOUDNESS = 0.85

    fun wave(notes: List<Double>, rate: Int): ShortArray {
        val n = NOTE_MS * rate / 1000
        val fadeIn = rate * 6 / 1000
        val out = ShortArray(notes.size * n)
        for ((k, f) in notes.withIndex()) for (i in 0 until n) {
            val t = i.toDouble() / rate
            // quick rise, then a bell-like fall to silence at the note's end
            val env = min(1.0, i.toDouble() / fadeIn) * (1.0 - i.toDouble() / n).let { it * it }
            val s = sin(2 * PI * f * t) + 0.25 * sin(2 * PI * 2 * f * t)
            out[k * n + i] = (s / 1.25 * env * LOUDNESS * Short.MAX_VALUE).toInt().toShort()
        }
        return out
    }
}
