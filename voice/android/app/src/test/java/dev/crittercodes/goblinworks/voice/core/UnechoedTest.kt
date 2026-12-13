package dev.crittercodes.goblinworks.voice.core

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Item 11 (2026-12-11): words sent just before the phone dropped off Tailscale were lost without a word. */
class UnechoedTest {
    private val say1 = """{"type":"say","id":"p-1","text":"run the tests"}"""
    private val say2 = """{"type":"say","id":"p-2","text":"and push"}"""
    private fun ids(frames: List<String>) = frames.map { JSONObject(it).getString("id") }

    @Test fun `words sent but not acked are sent again in order, acked ones are not`() {
        val u = Unechoed()
        u.sent(say1, now = 0); u.sent(say2, now = 0)
        u.sent("""{"type":"switch","session":"demo"}""", now = 0)          // only words are tracked
        u.received("""{"type":"ack","id":"p-1"}""")
        assertEquals(listOf("p-2"), ids(u.toResend(now = 1_000)))
    }

    // Review 1 (2026-12-11): a spoken command is never stored, so never echoed; it was replayed on every reconnect
    // ("go back" switched his session, "hang up" ended a call). The hub acks every say, commands included.
    @Test fun `a command is cleared by its ack, though no message echoes it`() {
        val u = Unechoed()
        u.sent("""{"type":"say","id":"p-3","text":"go back"}""", now = 0)
        u.received("""{"type":"ack","id":"p-3"}""")
        assertEquals(emptyList<String>(), u.toResend(now = 0))
    }

    @Test fun `a re-send names the session the words were spoken to, not the one active now`() {
        val u = Unechoed()
        u.received("""{"type":"sessions","active":"demo","list":[]}""")
        u.sent(say1, now = 0)
        u.received("""{"type":"sessions","active":"goblin","list":[]}""")
        u.sent(say2, now = 0)
        val again = u.toResend(now = 0).map { JSONObject(it) }
        assertEquals(listOf("demo", "goblin"), again.map { it.getString("session") })
        assertEquals("run the tests", again[0].getString("text"))
    }

    @Test fun `an echoed message from him also clears it, other frames change nothing`() {
        val u = Unechoed()
        u.sent(say1, now = 0); u.sent(say2, now = 0)
        u.received("""{"type":"message","seq":4,"from":"you","id":"p-1","text":"run the tests"}""")
        u.received("""{"type":"message","seq":5,"from":"claude","id":"p-2","text":"x"}""")
        u.received("""{"type":"status","state":"idle"}""")
        u.received("not json")
        assertEquals(listOf("p-2"), ids(u.toResend(now = 0)))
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
