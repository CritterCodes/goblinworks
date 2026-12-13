package dev.crittercodes.goblinworks.voice.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SwipeHintTest {
    @Test fun `the pill shows the first three starts, never after a swipe`() {
        assertTrue(SwipeHint.show(0, swiped = false))
        assertTrue(SwipeHint.show(2, swiped = false))
        assertFalse(SwipeHint.show(3, swiped = false))
        assertFalse(SwipeHint.show(0, swiped = true))
        assertEquals("Swipe up for sessions", SwipeHint.TEXT)
    }
}
