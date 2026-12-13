package dev.crittercodes.goblinworks.voice.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The bottom bar's look after the owner's picture (2026-12-12): two pieces around Bolin, a clear gap all round him. */
class NavLayoutTest {
    @Test fun `the circle rises only a little above the bar, its centre between the bar's middle and its top`() {
        assertEquals(26f, NavLayout.centreY, 0.001f)
        assertTrue(NavLayout.centreY > 0f && NavLayout.centreY < NavLayout.BAR / 2)
        assertEquals(NavLayout.BAR + 10f, NavLayout.total, 0.001f)
    }

    @Test fun `the notch keeps the gap all round the circle and splits the bar in two`() {
        assertEquals(NavLayout.GOBLIN / 2 + 8f, NavLayout.notchRadius, 0.001f)
        assertTrue(NavLayout.splits)
        // at the circle's own height the notch is its widest: the circle plus the gap each side
        assertEquals(NavLayout.notchRadius, NavLayout.notchHalfWidth(NavLayout.centreY), 0.001f)
        assertEquals(2 * NavLayout.notchRadius, NavLayout.middle, 0.001f)
        assertEquals(0f, NavLayout.notchHalfWidth(NavLayout.centreY + NavLayout.notchRadius + 1f), 0.001f)
    }

    @Test fun `a swipe counts only from the bar's visible shape - not the notch, the strip above or the corners`() {
        val w = 360f
        assertTrue(NavLayout.onBar(60f, NavLayout.BAR / 2, w))            // on the left piece
        assertTrue(NavLayout.onBar(w - 60f, NavLayout.BAR - 4f, w))       // on the right piece
        assertTrue(!NavLayout.onBar(w / 2, NavLayout.BAR - 2f, w))        // in the notch under Bolin
        assertTrue(!NavLayout.onBar(60f, -4f, w))                         // above the bar
        assertTrue(!NavLayout.onBar(2f, 2f, w))                           // the rounded end's corner
        assertTrue(!NavLayout.onBar(60f, NavLayout.BAR + 1f, w))          // below it
    }
}
