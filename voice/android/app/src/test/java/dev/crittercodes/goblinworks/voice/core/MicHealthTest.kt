package dev.crittercodes.goblinworks.voice.core

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A held call link whose mic sends nothing (one report: some phones go silent over it). Google's recognizer reports a
 * fixed floor (about -2.12 dB) in silence, so one flat turn says nothing: only a whole call, two turns or more, that
 * never rose above the floor is a deaf link (review of 5fcf2bc, 2026-12-11).
 */
class MicHealthTest {
    private fun flatTurn(h: MicHealth) { repeat(40) { h.level(-2.12f) }; h.endTurn() }

    @Test fun `one silent turn on a working mic is not deaf`() {
        val h = MicHealth()
        flatTurn(h)
        assertFalse(h.deaf())
    }

    @Test fun `two turns that never rose above the floor are deaf`() {
        val h = MicHealth()
        flatTurn(h); flatTurn(h)
        assertTrue(h.deaf())
    }

    @Test fun `a call that ever rose above the floor is a live mic, however quiet after`() {
        val h = MicHealth()
        repeat(10) { h.level(-2.12f) }; h.level(4.5f); h.endTurn()
        flatTurn(h); flatTurn(h)
        assertFalse(h.deaf())
    }

    @Test fun `too short to tell`() {
        val h = MicHealth()
        repeat(5) { h.level(-2.12f) }; h.endTurn()
        repeat(5) { h.level(-2.12f) }; h.endTurn()
        assertFalse(h.deaf())
    }
}
