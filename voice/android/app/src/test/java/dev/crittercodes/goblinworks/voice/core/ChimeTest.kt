package dev.crittercodes.goblinworks.voice.core

import kotlin.math.abs
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The listening chimes (owner 2026-12-10: "a more obvious chime" at the start, and "the chime at the end"). */
class ChimeTest {
    private val rate = 16_000

    @Test fun startRisesAndEndFalls() {
        assertTrue(Chime.START.first() < Chime.START.last())
        assertTrue(Chime.END.first() > Chime.END.last())
    }

    @Test fun lengthIsTheNotesTogether() {
        val w = Chime.wave(Chime.START, rate)
        assertEquals(Chime.START.size * Chime.NOTE_MS * rate / 1000, w.size)
    }

    @Test fun loudButNeverClipped() {
        val peak = Chime.wave(Chime.START, rate).maxOf { abs(it.toInt()) }
        assertTrue("peak $peak", peak in 18_000..Short.MAX_VALUE.toInt())
    }

    @Test fun noClickAtTheEdgesOfEachNote() {
        val w = Chime.wave(Chime.END, rate)
        val n = Chime.NOTE_MS * rate / 1000
        for (k in 0 until Chime.END.size) {
            assertTrue(abs(w[k * n].toInt()) < 500)          // starts from silence
            assertTrue(abs(w[k * n + n - 1].toInt()) < 2_000) // fades out
        }
    }

    @Test fun cancelIsItsOwnShortLowSound() {
        assertTrue(Chime.CANCEL != Chime.START && Chime.CANCEL != Chime.END)
        assertTrue(Chime.CANCEL.max() < Chime.END.min())
        assertTrue(Chime.CANCEL.first() > Chime.CANCEL.last())
    }

    @Test fun linkTonesAndTickAreTheirOwn() {
        val all = listOf(Chime.START, Chime.END, Chime.CANCEL, Chime.LINK_LOST, Chime.LINK_BACK, Chime.TICK)
        assertEquals(all.size, all.toSet().size)
        assertTrue(Chime.LINK_LOST.first() > Chime.LINK_LOST.last())
        assertTrue(Chime.LINK_BACK.first() < Chime.LINK_BACK.last())
        assertEquals(1, Chime.TICK.size)
    }

    @Test fun mediaTonesStartWithSilenceSoTheGlassesWakeFirst() {
        val w = Chime.wave(Chime.TICK, rate, leadMs = 200, notesMs = 30, loudness = 0.3)
        assertEquals((200 + 30) * rate / 1000, w.size)
        assertTrue(w.take(200 * rate / 1000).all { it.toInt() == 0 })
        assertTrue(w.maxOf { abs(it.toInt()) } < 0.35 * Short.MAX_VALUE)
    }
}
