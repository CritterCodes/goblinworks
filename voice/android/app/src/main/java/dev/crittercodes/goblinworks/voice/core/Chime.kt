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
     * A soft hummed "mm-hm" (2026-12-11): played the moment the hub has his words in a call, so he knows he was heard
     * at once (the owner: *"it takes you a long time to say something back"*). Two low hums, the second a little
     * higher, like a nod; `variant` changes the pitch, the step and the lengths a little, so it never sounds canned.
     * Rich in overtones (a voice, not a beep) so it carries over the call link's narrow band; smooth edges, no click.
     */
    fun mmHm(rate: Int, variant: Int, loudness: Double = 0.3): ShortArray {
        val v = Math.floorMod(variant, 4)
        val base = doubleArrayOf(220.0, 233.1, 246.9, 207.7)[v]
        val step = doubleArrayOf(1.19, 1.26, 1.12, 1.33)[v]
        val firstMs = intArrayOf(130, 115, 145, 120)[v]
        val gapMs = intArrayOf(55, 65, 50, 70)[v]
        val secondMs = intArrayOf(175, 195, 160, 185)[v]
        val out = ShortArray((firstMs + gapMs + secondMs) * rate / 1000)
        fun hum(at: Int, ms: Int, f0: Double, f1: Double) {
            val n = ms * rate / 1000
            var phase = 0.0
            for (i in 0 until n) {
                val x = i.toDouble() / n
                val f = f0 + (f1 - f0) * x                       // a small glide, as a voice does
                phase += 2 * PI * f / rate
                val env = sin(PI * x).let { it * it }            // rises and falls smoothly
                val s = sin(phase) + 0.6 * sin(2 * phase) + 0.35 * sin(3 * phase) + 0.2 * sin(4 * phase)
                out[at + i] = (s / 2.15 * env * loudness * Short.MAX_VALUE).toInt().toShort()
            }
        }
        hum(0, firstMs, base, base * 0.97)
        hum((firstMs + gapMs) * rate / 1000, secondMs, base * step * 0.97, base * step * 1.04)
        return out
    }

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
