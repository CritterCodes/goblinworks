package dev.crittercodes.goblinworks.voice.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The owner, 2026-12-19: "it still just beeps and then doesn't talk … stays on number 1 of 21". */
class SpeechStartTest {
    @Test fun `a speech engine that never starts is rebound once, then given up on`() {
        assertEquals(SpeechStart.Step.REBIND, SpeechStart.onStuck(rebinds = 0))
        assertEquals(SpeechStart.Step.GIVE_UP, SpeechStart.onStuck(rebinds = 1))
        assertEquals(SpeechStart.Step.GIVE_UP, SpeechStart.onStuck(rebinds = 5))
    }

    @Test fun `the wait is long enough for a network voice and short enough to notice`() {
        assertTrue(SpeechStart.WAIT_MS in 4_000L..10_000L)
    }
}
