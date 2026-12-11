package dev.crittercodes.goblinworks.voice.core

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * Test drive round 4 (2026-12-11): a reply from a notification to a session removed meanwhile ran in the active one.
 * The hub now refuses it ({type:"error", id, final:true}); the phone stops sending it and its line says "not sent".
 */
class Round4Test {
    private val refusal = """{"type":"error","error":"There's no session called other.","id":"p-1","final":true}"""

    @Test fun `an error naming a say id, final, parses with both, and a plain one as before`() {
        assertEquals(Protocol.Frame.Error("There's no session called other.", id = "p-1", final = true), Protocol.parse(refusal))
        assertEquals(Protocol.Frame.Error("empty text"), Protocol.parse("""{"type":"error","error":"empty text"}"""))
    }

    @Test fun `words refused for good are not sent again but words the hub could not take this time are`() {
        val u = Unechoed()
        u.sent("""{"type":"say","id":"p-1","text":"delete the branch","session":"other"}""", now = 0)
        u.sent("""{"type":"say","id":"p-2","text":"and push"}""", now = 0)
        u.received(refusal)
        u.received("""{"type":"error","error":"Not taken: disk full","id":"p-2"}""")
        assertEquals(listOf("p-2"), u.toResend(now = 1_000).map { JSONObject(it).getString("id") })
    }

    @Test fun `a notification reply the hub refused for good is found by its id once, and its line says not sent`() {
        val s = HeldReplies.Sent()
        s.add(HeldReplies.Held("p-1", "other", "delete the branch", at = 0))
        assertEquals("other", s.refused("p-1")?.session)
        assertNull(s.refused("p-1"))
        assertNull(s.refused("p-9"))
        assertEquals("delete the branch (not sent: there's no session called other)",
            NotifyThreads.replyText("delete the branch", NotifyThreads.Reply.NO_SESSION, session = "other"))
    }

    @Test fun `only the newest sent replies are remembered`() {
        val s = HeldReplies.Sent(max = 2)
        for (i in 1..3) s.add(HeldReplies.Held("p-$i", "demo", "w$i", at = 0))
        assertNull(s.refused("p-1"))
        assertEquals("w3", s.refused("p-3")?.text)
    }
}
