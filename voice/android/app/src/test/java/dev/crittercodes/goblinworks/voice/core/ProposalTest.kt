package dev.crittercodes.goblinworks.voice.core

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Bolin's upgrades (DECISIONS 66, 2026-12-12): his proposals wait for the owner's OK with the prompts (Approve / Deny,
 * a notification), his small requests to sessions show as a quiet notification, an approved message shows in the
 * session's chat "via Bolin", and the mic on his tab sends to him.
 */
class ProposalTest {
    private val frame = """{"type":"proposals","list":[
        {"id":"p-1","kind":"proposal","from":"bolin","session":"demo","text":"merge the nav branch","why":"tests pass","at":1000,"expiresAt":86401000},
        {"id":"p-2","kind":"proposal","from":"bolin","session":"goblin","text":"rebase","why":null},
        {"kind":"proposal","session":"x","text":"no id"},
        {"id":"p-3","kind":"proposal","from":"bolin","text":"no session"}]}"""

    @Test fun `the proposals frame parses, items without an id or a session are dropped`() {
        val f = Protocol.parse(frame) as Protocol.Frame.Proposals
        assertEquals(listOf("p-1", "p-2"), f.list.map { it.id })
        assertEquals(Protocol.Proposal("p-1", "bolin", "demo", "merge the nav branch", "tests pass"), f.list[0])
        assertNull(f.list[1].why)
        assertEquals(emptyList<Protocol.Proposal>(), (Protocol.parse("""{"type":"proposals","list":[]}""") as Protocol.Frame.Proposals).list)
    }

    @Test fun `the announce of a new proposal is marked, not taken for a permission prompt`() {
        val a = Protocol.parse("""{"type":"announce","said":"Bolin asks your OK for demo.","kind":"proposal","session":"demo",
            "prompt":{"id":"p-1","kind":"proposal","from":"bolin","session":"demo","text":"merge it","why":"green"}}""") as Protocol.Frame.Announce
        assertTrue(a.proposal)
        assertNull(a.prompt)
        assertFalse((Protocol.parse("""{"type":"announce","said":"Switched to demo.","kind":"switched","session":"demo"}""") as Protocol.Frame.Announce).proposal)
    }

    @Test fun `a nudge frame parses`() {
        val n = Protocol.parse("""{"type":"nudge","id":"n-1","from":"bolin","session":"demo","request":"re-run the failed build"}""") as Protocol.Frame.Nudge
        assertEquals(Protocol.Frame.Nudge("n-1", "bolin", "demo", "re-run the failed build"), n)
        assertNull(Protocol.parse("""{"type":"nudge","from":"bolin","request":"x"}"""))
    }

    @Test fun `a proposal's card and notification say who asks, for which session, what and why`() {
        val p = Protocol.Proposal("p-1", "bolin", "demo", "merge the nav branch", "tests pass")
        assertEquals("Bolin asks your OK", Proposals.title(p))
        assertEquals("demo: merge the nav branch", Proposals.body(p))
        assertEquals("Why: tests pass", Proposals.why(p))
        assertNull(Proposals.why(p.copy(why = null)))
        assertEquals("Bolin asks your OK: demo: merge the nav branch", Proposals.notificationText(p))
        assertEquals(listOf("Approve" to "approve", "Deny" to "deny"), Proposals.buttons)
        assertTrue(Proposals.body(p.copy(text = "x".repeat(2000))).length <= Prompts.MAX_BODY)
    }

    @Test fun `Approve on a proposal sends the prompts' own answer frame, for its session`() {
        val a = JSONObject(Protocol.answer("demo", "p-1", "approve"))
        assertEquals("answer", a.getString("type")); assertEquals("demo", a.getString("session"))
        assertEquals("p-1", a.getString("id")); assertEquals("approve", a.getString("choice"))
        assertTrue(Proposals.isProposal("p-1")); assertFalse(Proposals.isProposal("a-1"))
    }

    @Test fun `each proposal is notified once, one answered or gone is cleared`() {
        val n = Proposals.Notified()
        val p1 = Protocol.Proposal("p-1", "bolin", "demo", "a", null)
        val p2 = Protocol.Proposal("p-2", "bolin", "goblin", "b", null)
        assertEquals(listOf(p1) to emptyList<String>(), n.update(listOf(p1)))
        assertEquals(listOf(p2) to emptyList<String>(), n.update(listOf(p1, p2)))
        assertEquals(emptyList<Protocol.Proposal>() to listOf("p-1"), n.update(listOf(p2)))
        assertEquals(emptyList<Protocol.Proposal>() to listOf("p-2"), n.update(emptyList()))
    }

    @Test fun `a nudge's quiet notification says what Bolin asked of which session`() {
        assertEquals("Bolin asked demo: re-run the failed build", Proposals.nudgeText(Protocol.Frame.Nudge("n-1", "bolin", "demo", "re-run the failed build")))
    }

    @Test fun `an approved message shows as the owner's, via Bolin`() {
        val h = Protocol.historyItem(JSONObject("""{"key":"p-1","seq":4,"role":"you","text":"merge it","via":"bolin","id":"p-1"}"""))!!
        assertTrue(h.viaBolin); assertFalse(h.viaVoice)
        assertFalse(Protocol.historyItem(JSONObject("""{"key":"m-1","seq":5,"role":"you","text":"hi","via":"voice"}"""))!!.viaBolin)
    }

    @Test fun `the mic on Bolin's tab sends that one utterance to him, any other mic start does not`() {
        val t = MicTarget()
        assertNull(t.take())
        t.aim("bolin"); assertEquals("bolin", t.take()); assertNull("one utterance only", t.take())
        t.aim("bolin"); t.aim(null); assertNull("a mic started elsewhere clears it", t.take())
        t.aim("bolin"); t.clear(); assertNull("listening cancelled clears it", t.take())
    }
}
