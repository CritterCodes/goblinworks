package dev.crittercodes.goblinworks.voice.core

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** A held call link whose mic sends nothing: some phones (one report) go silent over it. */
class MicHealthTest {
    @Test fun `a flat level for long enough is a deaf link`() {
        val h = MicHealth()
        repeat(40) { h.level(-2.12f) }
        assertTrue(h.deaf())
    }

    @Test fun `room noise is a live mic, even in silence`() {
        val h = MicHealth()
        repeat(40) { h.level(if (it % 3 == 0) -1.2f else -2.0f) }
        assertFalse(h.deaf())
    }

    @Test fun `too short to tell`() {
        val h = MicHealth()
        repeat(5) { h.level(-2.12f) }
        assertFalse(h.deaf())
    }
}
