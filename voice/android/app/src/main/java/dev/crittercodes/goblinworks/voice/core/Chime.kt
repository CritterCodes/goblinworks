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
    /** G5 then C5: falling, lower than the mic's chimes: "lost the link to the server". */
    val LINK_LOST = listOf(784.0, 523.3)
    /** C5 then G5: rising: "back". */
    val LINK_BACK = listOf(523.3, 784.0)
    /** One short, soft high note: "still working on it" (a call, while the session is busy). */
    val TICK = listOf(1975.5)
    const val NOTE_MS = 110
    private const val LOUDNESS = 0.85

    /**
     * `leadMs` of silence first: a tone played as media wakes the glasses' speakers, which clip the first moment.
     * `notesMs` per note, at `loudness` (0..1).
     */
    fun wave(notes: List<Double>, rate: Int, leadMs: Int = 0, notesMs: Int = NOTE_MS, loudness: Double = LOUDNESS): ShortArray {
        val n = notesMs * rate / 1000
        val lead = leadMs * rate / 1000
        val fadeIn = minOf(rate * 6 / 1000, n / 4)
        val out = ShortArray(lead + notes.size * n)
        for ((k, f) in notes.withIndex()) for (i in 0 until n) {
            val t = i.toDouble() / rate
            // quick rise, then a bell-like fall to silence at the note's end
            val env = min(1.0, i.toDouble() / fadeIn) * (1.0 - i.toDouble() / n).let { it * it }
            val s = sin(2 * PI * f * t) + 0.25 * sin(2 * PI * 2 * f * t)
            out[lead + k * n + i] = (s / 1.25 * env * loudness * Short.MAX_VALUE).toInt().toShort()
        }
        return out
    }
}
