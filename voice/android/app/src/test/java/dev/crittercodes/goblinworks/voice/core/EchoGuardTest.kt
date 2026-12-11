package dev.crittercodes.goblinworks.voice.core

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

/** Talking over Claude (2026-12-11): his words stop Claude; Claude's own voice, heard back by the mic, must not. */
class EchoGuardTest {
    private val speaking = listOf("The build passed and all forty tests are green. Want me to deploy it?")

    @Test fun `two real words of his own interrupt`() {
        assertTrue(EchoGuard.isBargeIn("wait stop", speaking))
        assertTrue(EchoGuard.isBargeIn("hold on a second", speaking))
    }

    @Test fun `one word, or only fillers, is not enough`() {
        assertFalse(EchoGuard.isBargeIn("stop", speaking))
        assertFalse(EchoGuard.isBargeIn("um uh", speaking))
        assertFalse(EchoGuard.isBargeIn("hmm okay", speaking))
        assertFalse(EchoGuard.isBargeIn("", speaking))
    }

    @Test fun `Claude's own words heard back are not him`() {
        assertFalse(EchoGuard.isBargeIn("the build passed and all", speaking))
        // the recognizer mishears the echo a little: still Claude
        assertFalse(EchoGuard.isBargeIn("the bill passed and all forty test are green", speaking))
        assertFalse(EchoGuard.isBargeIn("want me to deploy", speaking))
    }

    @Test fun `his words after the echo in the same partial result still interrupt`() {
        assertTrue(EchoGuard.isBargeIn("the build passed and all forty tests no wait", speaking))
    }

    @Test fun `the line spoken just before counts as Claude's too`() {
        val recent = listOf("Let me check the logs first.", "The build passed.")
        assertFalse(EchoGuard.isBargeIn("check the logs first", recent))
    }

    // ---- the level detector, used when the recognizer can't run while Claude talks ----

    @Test fun `steady sound with the echo level never triggers, a voice well above it for long enough does`() {
        val g = LevelGate()
        repeat(100) { assertFalse(g.frame(if (it % 2 == 0) -45.0 else -38.0, 20)) }   // two seconds of echo and room
        assertFalse(g.frame(-15.0, 20))                                                  // a click is not a voice
        repeat(5) { g.frame(-45.0, 20) }
        var fired = false
        repeat(20) { if (g.frame(-18.0, 20)) fired = true }
        assertTrue(fired)
    }

    @Test fun `nothing triggers while it is still learning the room`() {
        val g = LevelGate()
        var fired = false
        repeat(15) { if (g.frame(-10.0, 20)) fired = true }   // 300 ms, loud from the start: the chime and Claude's first word
        assertFalse(fired)
    }

    // ---- never the same words twice ----

    @Test fun `an answer is spoken once by its transcript id, one with no id always is`() {
        val s = SaidOnce()
        assertTrue(s.first("row-1"))
        assertFalse(s.first("row-1"))
        assertTrue(s.first("row-2"))
        assertTrue(s.first(null)); assertTrue(s.first(null))
    }

    @Test fun `the hub's live and said marks are read`() {
        val live = Protocol.parseMessage(JSONObject("""{"seq":4,"from":"claude","text":"Let me look.","src":"a1","live":true}"""))!!
        assertTrue(live.live); assertFalse(live.said)
        val said = Protocol.parseMessage(JSONObject("""{"seq":5,"from":"claude","text":"Done.","said":true}"""))!!
        assertTrue(said.said); assertFalse(said.live)
        assertEquals("""{"type":"call","on":true}""", Protocol.call(true))
    }

    // ---- the "mm-hm" when the hub has his words ----

    @Test fun `the acknowledgement is short, soft, two hums, and varies`() {
        val rate = 16_000
        val a = Chime.mmHm(rate, 0)
        val ms = a.size * 1000 / rate
        assertTrue("$ms ms", ms in 250..500)
        val peak = a.maxOf { abs(it.toInt()) }
        assertTrue("peak $peak", peak in 3_000..16_000)
        assertNotEquals(a.toList(), Chime.mmHm(rate, 1).toList())
        // two humps: sound, a dip, sound
        val third = a.size / 3
        val loud = { from: Int, to: Int -> (from until to).maxOf { abs(a[it].toInt()) } }
        assertTrue(loud(0, third) > 1_000 && loud(2 * third, a.size) > 1_000)
    }
}
