package dev.crittercodes.goblinworks.voice.core

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * IDEAS 8 and 10 (2026-12-11): answers as a conversation with an inline reply, and reconnect polish (a refused key
 * stops the retries; each connection problem is its own plain state).
 */
class NotifyRoundTest {
    // ---- the conversation in an answer's notification ----

    @Test fun `answers pile up per session, oldest first, and a session's own list is cleared alone`() {
        val t = NotifyThreads()
        t.add("demo", NotifyThreads.Line(fromClaude = true, text = "one", at = 1))
        t.add("goblin", NotifyThreads.Line(fromClaude = true, text = "other", at = 2))
        t.add("demo", NotifyThreads.Line(fromClaude = false, text = "my reply", at = 3))
        assertEquals(listOf("one", "my reply"), t.lines("demo").map { it.text })
        t.clear("demo")
        assertTrue(t.lines("demo").isEmpty())
        assertEquals(listOf("other"), t.lines("goblin").map { it.text })
    }

    @Test fun `only the most recent lines are kept`() {
        val t = NotifyThreads(max = 3)
        for (i in 1..5) t.add("demo", NotifyThreads.Line(true, "a$i", i.toLong()))
        assertEquals(listOf("a3", "a4", "a5"), t.lines("demo").map { it.text })
    }

    @Test fun `a message with no session has its own list`() {
        val t = NotifyThreads()
        t.add(null, NotifyThreads.Line(true, "notice", 1))
        assertEquals(listOf("notice"), t.lines(null).map { it.text })
        assertTrue(t.lines("demo").isEmpty())
    }

    @Test fun `the same answer posted twice (service and backup check) shows once`() {
        val t = NotifyThreads()
        t.add("demo", NotifyThreads.Line(true, "done", 1, seq = 7))
        t.add("demo", NotifyThreads.Line(true, "done", 2, seq = 7))
        assertEquals(1, t.lines("demo").size)
    }

    @Test fun `an answer's line is its spoken summary, then the full text when it differs, capped`() {
        assertEquals("Done.", NotifyThreads.answerText("Done.", "Done."))
        assertEquals("Done.\n\nAll 12 tests pass.", NotifyThreads.answerText("Done.", "All 12 tests pass."))
        assertEquals("All 12 tests pass.", NotifyThreads.answerText("", "All 12 tests pass."))
        val long = NotifyThreads.answerText("Short.", "x".repeat(5_000))
        assertTrue(long.length <= NotifyThreads.MAX_CHARS)
        assertTrue(long.endsWith("…"))
    }

    @Test fun `a session's shortcut id is stable and readable`() {
        assertEquals("session-demo", NotifyThreads.shortcutId("demo"))
        assertEquals("session-", NotifyThreads.shortcutId(null))
    }

    @Test fun `a reply goes to the named session, typed`() {
        val j = JSONObject(Protocol.say("p-1", "ship it", typed = true, session = "demo"))
        assertEquals("demo", j.getString("session"))
        assertEquals(true, j.getBoolean("typed"))
        assertFalse(JSONObject(Protocol.say("p-1", "ship it")).has("session"))
    }

    @Test fun `a reply re-sent after a reconnect keeps its own session`() {
        val u = Unechoed()
        u.received("""{"type":"sessions","active":"goblin","list":[]}""")
        u.sent(Protocol.say("p-9", "ship it", typed = true, session = "demo"), now = 0)
        assertEquals("demo", JSONObject(u.toResend(now = 0).single()).getString("session"))
    }

    // ---- review 1: a reply's line says where it is; replies held across the service being off ----

    @Test fun `a reply's line says plainly whether it went`() {
        assertEquals("ship it", NotifyThreads.replyText("ship it", NotifyThreads.Reply.SENT))
        assertEquals("ship it (sends when the hub is back)", NotifyThreads.replyText("ship it", NotifyThreads.Reply.HELD))
        assertEquals("ship it (sends when Goblinworks Voice is on)", NotifyThreads.replyText("ship it", NotifyThreads.Reply.VOICE_OFF))
        assertEquals("ship it (not sent: the hub refused this phone's key)", NotifyThreads.replyText("ship it", NotifyThreads.Reply.REFUSED))
        assertEquals("ship it (not sent: too long without the hub)", NotifyThreads.replyText("ship it", NotifyThreads.Reply.DROPPED))
    }

    @Test fun `a held reply's line is redrawn once it is sent`() {
        val t = NotifyThreads()
        t.add("demo", NotifyThreads.Line(false, NotifyThreads.replyText("ship it", NotifyThreads.Reply.HELD), 1, id = "p-1"))
        assertTrue(t.update("demo", "p-1", "ship it"))
        assertEquals("ship it", t.lines("demo").single().text)
        assertFalse(t.update("demo", "p-2", "x"))
    }

    @Test fun `held replies survive as text, and old ones are told apart from due ones`() {
        val a = HeldReplies.Held("p-1", "demo", "ship it", at = 0)
        val b = HeldReplies.Held("p-2", "goblin", "and push \"now\"", at = 9 * 60_000L)
        val back = HeldReplies.decode(HeldReplies.encode(listOf(a, b)))
        assertEquals(listOf(a, b), back)
        val (due, old) = HeldReplies.split(back, now = 11 * 60_000L)
        assertEquals(listOf(b), due); assertEquals(listOf(a), old)
        assertTrue(HeldReplies.decode("not json").isEmpty())
        assertTrue(HeldReplies.decode(null).isEmpty())
    }

    @Test fun `a held reply goes as a typed say to its own session, under its own id`() {
        val j = JSONObject(HeldReplies.Held("p-1", "demo", "ship it", at = 0).frame())
        assertEquals("p-1", j.getString("id")); assertEquals("demo", j.getString("session")); assertEquals(true, j.getBoolean("typed"))
    }

    // ---- reconnect polish ----

    @Test fun `401 and 403 on the upgrade are a refused key, anything else is not`() {
        assertTrue(LinkState.refused(401))
        assertTrue(LinkState.refused(403))
        assertFalse(LinkState.refused(null))
        assertFalse(LinkState.refused(500))
        assertFalse(LinkState.refused(502))
    }

    @Test fun `each problem is its own state, the refused key first`() {
        assertEquals(LinkState.Link.NOT_SET_UP, LinkState.of(setUp = false, network = true, refused = false, up = false))
        assertEquals(LinkState.Link.REFUSED, LinkState.of(setUp = true, network = true, refused = true, up = false))
        assertEquals(LinkState.Link.REFUSED, LinkState.of(setUp = true, network = false, refused = true, up = false))
        assertEquals(LinkState.Link.OFFLINE, LinkState.of(setUp = true, network = false, refused = false, up = false))
        assertEquals(LinkState.Link.UNREACHABLE, LinkState.of(setUp = true, network = true, refused = false, up = false))
        assertEquals(LinkState.Link.UP, LinkState.of(setUp = true, network = true, refused = false, up = true))
    }

    @Test fun `each state says itself plainly`() {
        assertEquals("The hub refused this phone's key; pair again", LinkState.text(LinkState.Link.REFUSED, glasses = true))
        assertEquals("Offline: no network · trying again when it's back", LinkState.text(LinkState.Link.OFFLINE, glasses = true))
        assertEquals("Hub unreachable · retry in 8 s", LinkState.text(LinkState.Link.UNREACHABLE, glasses = true, retryS = 8))
        assertEquals("Hub unreachable · retrying", LinkState.text(LinkState.Link.UNREACHABLE, glasses = true))
        assertEquals("Connected · tap your glasses to talk", LinkState.text(LinkState.Link.UP, glasses = true))
        assertEquals("Connected · glasses not connected", LinkState.text(LinkState.Link.UP, glasses = false))
        assertEquals("Not set up: pair with the server", LinkState.text(LinkState.Link.NOT_SET_UP, glasses = true))
    }

    // Critic (2026-12-11): the status line said "Connected" after the hub dropped mid-call, and one-off events
    // ("demo needs your OK", "Queued for demo.") stuck in it. It is now worked out from the state each time.
    @Test fun `the status line comes from the state, the connection first`() {
        val up = LinkState.Link.UP; val down = LinkState.Link.UNREACHABLE
        assertEquals("Hub unreachable · retry in 4 s", LinkState.statusLine(down, glasses = true, retryS = 4, inCall = true, quiet = true, held = 2))
        assertEquals("Conversation on · say \"goodbye\" to end it", LinkState.statusLine(up, glasses = true, inCall = true, quiet = false, held = 0))
        assertEquals("Quiet · 2 waiting", LinkState.statusLine(up, glasses = true, inCall = false, quiet = true, held = 2))
        assertEquals("Quiet · answers wait without a sound", LinkState.statusLine(up, glasses = true, inCall = false, quiet = true, held = 0))
        assertEquals("Connected · glasses not connected", LinkState.statusLine(up, glasses = false, inCall = false, quiet = false, held = 0))
        assertEquals("Connected · tap your glasses to talk", LinkState.statusLine(up, glasses = true, inCall = false, quiet = false, held = 0))
        assertEquals("Connecting…", LinkState.statusLine(null, glasses = true, inCall = false, quiet = false, held = 0))
    }

    @Test fun `an empty chat while offline says the hub, not that there are no sessions`() {
        assertEquals("Can't reach the hub", LinkState.noSessionsTitle(connected = false))
        assertEquals("No voice session yet", LinkState.noSessionsTitle(connected = true))
    }

    @Test fun `Settings shows the hub and the glasses on their own lines`() {
        assertEquals("Glasses not connected", LinkState.glassesLine(glasses = false))
        assertEquals("Glasses connected", LinkState.glassesLine(glasses = true))
        assertEquals("Hub connected", LinkState.hubLine(LinkState.Link.UP))
        assertEquals("Hub unreachable · retry in 4 s", LinkState.hubLine(LinkState.Link.UNREACHABLE, retryS = 4))
    }

    @Test fun `the chat's line says the problem and what a tap does`() {
        assertEquals("The hub refused this phone's key · tap to pair again", LinkState.chatLine(LinkState.Link.REFUSED))
        assertEquals("Offline: no network", LinkState.chatLine(LinkState.Link.OFFLINE))
        assertEquals("Hub unreachable · reconnecting… (tap to retry)", LinkState.chatLine(LinkState.Link.UNREACHABLE))
        assertEquals("Offline · reconnecting… (tap to retry)", LinkState.chatLine(null))
        assertEquals("Not set up · tap to pair", LinkState.chatLine(LinkState.Link.NOT_SET_UP))
    }
}
