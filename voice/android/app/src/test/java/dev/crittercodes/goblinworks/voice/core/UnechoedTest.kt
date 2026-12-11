package dev.crittercodes.goblinworks.voice.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Item 11 (2026-12-11): words sent just before the phone dropped off Tailscale were lost without a word. */
class UnechoedTest {
    private val say1 = """{"type":"say","id":"p-1","text":"run the tests"}"""
    private val say2 = """{"type":"say","id":"p-2","text":"and push"}"""

    @Test fun `words sent but not echoed back are sent again in order, echoed ones are not`() {
        val u = Unechoed()
        u.sent(say1, now = 0); u.sent(say2, now = 0)
        u.sent("""{"type":"switch","session":"demo"}""", now = 0)          // only words are tracked
        u.received("""{"type":"message","seq":4,"from":"you","id":"p-1","text":"run the tests"}""")
        assertEquals(listOf(say2), u.toResend(now = 1_000))
    }

    @Test fun `an echo from Claude or without an id changes nothing`() {
        val u = Unechoed()
        u.sent(say1, now = 0)
        u.received("""{"type":"message","seq":5,"from":"claude","id":"p-1","text":"x"}""")
        u.received("""{"type":"status","state":"idle"}""")
        u.received("not json")
        assertEquals(listOf(say1), u.toResend(now = 0))
    }

    @Test fun `old words are not sent again, and only the last few are kept`() {
        val u = Unechoed()
        u.sent(say1, now = 0)
        assertEquals(emptyList<String>(), u.toResend(now = Unechoed.MAX_AGE_MS + 1))
        repeat(Unechoed.MAX_KEPT + 5) { u.sent("""{"type":"say","id":"p-x$it","text":"w"}""", now = 0) }
        assertEquals(Unechoed.MAX_KEPT, u.toResend(now = 0).size)
    }

    @Test fun `the id of a say frame`() {
        assertEquals("p-1", Unechoed.sayId(say1))
        assertNull(Unechoed.sayId("""{"type":"hello","since":0}"""))
    }
}
