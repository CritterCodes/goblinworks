package dev.crittercodes.goblinworks.voice.core

import dev.crittercodes.goblinworks.voice.core.Protocol.Session
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.Instant

/** The Projects tab and Bolin's tab (DECISIONS 64): grouping, the "doing now" line, and the hub's `chief` frame. */
class OverviewTest {
    private val now = Instant.parse("2026-12-12T12:00:00Z")
    private fun s(name: String, dir: String = "/w/a", working: Boolean = false, connected: Boolean = true, activity: String? = null,
                  prompt: Protocol.Prompt? = null) = Session(name, dir, working, connected, null, activity, prompt)

    @Test fun `sessions are grouped by project in the hub's order, and the chief is never among them`() {
        val list = listOf(s("a1", "/w/a"), s("b1", "/w/b"), s("bolin", "/w/chief"), s("a2", "/w/a"))
        val g = Overview.groups(list, chief = "bolin")
        assertEquals(listOf("/w/a", "/w/b"), g.map { it.first })
        assertEquals(listOf("a1", "a2"), g[0].second.map { it.name })
        assertEquals(listOf("a1", "b1", "a2"), Overview.withoutChief(list, "bolin").map { it.name })
        assertEquals(4, Overview.withoutChief(list, null).size)
    }

    @Test fun `a prompt waiting for him comes first`() {
        val approval = Protocol.Prompt("1", "approval", "Bash", "rm -rf build", null, emptyList())
        assertEquals("Waiting for your OK: Bash", Overview.nowLine(s("a", working = true, prompt = approval), "Done.", null, null, now))
        val question = Protocol.Prompt("2", "question", null, null, "Which?", listOf("x", "y"))
        assertEquals("Asking you a question", Overview.nowLine(s("a", prompt = question), null, null, null, now))
    }

    @Test fun `not running, then what its hooks say while it works`() {
        assertEquals("Session not running", Overview.nowLine(s("a", connected = false), "Done.", null, null, now))
        assertEquals("Starting session…", Overview.nowLine(s("a", connected = false), null, null, now.toEpochMilli() - 5_000, now))
        assertEquals("Running tests…", Overview.nowLine(s("a", working = true, activity = "testing"), null, null, null, now))
        assertEquals("Compacting its memory…", Overview.nowLine(s("a", working = true, activity = "compacting"), null, null, null, now))
        assertEquals("Working…", Overview.nowLine(s("a", working = true), null, null, null, now))
    }

    @Test fun `idle - its last answer's first line and when, else idle`() {
        assertEquals("Tests pass. · 5 min ago", Overview.nowLine(s("a"), "## Tests pass.\nMore detail", "2026-12-12T11:55:00Z", null, now))
        assertEquals("All done.", Overview.nowLine(s("a"), "All done.", null, null, now))
        assertEquals("Idle", Overview.nowLine(s("a"), null, null, null, now))
        assertEquals("Last message 2 h ago", Overview.nowLine(s("a"), "  ", "2026-12-12T10:00:00Z", null, now))
    }

    @Test fun `Bolin's answers are said in full, as the answer only when he waits on him, other sessions' get the cue`() {
        assertEquals(Overview.Voice.ANSWER, Overview.voiceFor("demo", active = "demo", chief = "bolin"))
        assertEquals(Overview.Voice.ANSWER, Overview.voiceFor(null, active = "demo", chief = "bolin"))   // a script's notice
        // Bolin unprompted, or in a call (the turn is the active session's): his full words, as another session's line
        assertEquals(Overview.Voice.ASIDE, Overview.voiceFor("bolin", active = "demo", chief = "bolin"))
        assertEquals(Overview.Voice.ASIDE, Overview.voiceFor("bolin", active = "demo", chief = "bolin", repliesToHim = true, inCall = true))
        // Bolin answering words typed to him, outside a call: the answer
        assertEquals(Overview.Voice.ANSWER, Overview.voiceFor("bolin", active = "demo", chief = "bolin", repliesToHim = true))
        assertEquals(Overview.Voice.CUE, Overview.voiceFor("other", active = "demo", chief = "bolin"))
        assertEquals(Overview.Voice.CUE, Overview.voiceFor("bolin", active = "demo", chief = null))     // no chief: a session like any
    }

    @Test fun `in a call Bolin's line is held over a barge and leaves the active session's turn alone`() {
        val m = TurnMachine().also { it.on(TurnMachine.Input.Connection(true)); it.on(TurnMachine.Input.Conversation(true)) }
        m.on(TurnMachine.Input.Heard("check the build"))
        assertEquals(1, m.awaiting)
        // the active session is mid-turn: one block said
        m.on(TurnMachine.Input.Incoming("Looking.", more = true))
        // Bolin speaks up (as ASIDE: Cue.OTHER_SESSION): it waits behind the block and the turn is untouched
        m.on(TurnMachine.Input.Incoming("The runner is down.", TurnMachine.Cue.OTHER_SESSION, seq = 9))
        assertEquals(1, m.awaiting)
        // he talks over Claude: the active session's block is dropped, Bolin's line is held, not lost
        m.on(TurnMachine.Input.BargeIn)
        assertEquals(1, m.heldCount)
    }

    @Test fun `a search result in Bolin's chat opens his tab, never the chat as a session`() {
        assertEquals(Overview.Opens.CHIEF, Overview.searchOpens("bolin", active = "demo", chief = "bolin"))
        assertEquals(Overview.Opens.ACTIVE, Overview.searchOpens("demo", active = "demo", chief = "bolin"))
        assertEquals(Overview.Opens.READ, Overview.searchOpens("other", active = "demo", chief = "bolin"))
        assertEquals(Overview.Opens.READ, Overview.searchOpens("bolin", active = "demo", chief = null))
    }

    @Test fun `ago reads ISO times and says nothing for none`() {
        assertEquals("just now", Overview.ago("2026-12-12T11:59:30Z", now))
        assertEquals("1 day ago", Overview.ago("2026-12-11T11:00:00Z", now))
        assertEquals("3 days ago", Overview.ago("2026-12-09T11:00:00Z", now))
        assertNull(Overview.ago(null, now))
        assertNull(Overview.ago("yesterday", now))
    }

    @Test fun `the chief frame - a name, connected and last activity, and no name means no chief`() {
        val f = Protocol.parse("""{"type":"chief","name":"bolin","connected":true,"lastActivity":"2026-12-12T11:50:00Z"}""") as Protocol.Frame.Chief
        assertEquals(Protocol.Chief("bolin", true, "2026-12-12T11:50:00Z"), f.chief)
        assertEquals("Connected · active 10 min ago", Overview.chiefLine(f.chief!!, now))
        val ms = Protocol.parse("""{"type":"chief","name":"bolin","connected":false,"lastActivity":${now.toEpochMilli()}}""") as Protocol.Frame.Chief
        assertEquals(now.toString(), ms.chief?.lastActivity)
        assertEquals("Offline · active just now", Overview.chiefLine(ms.chief!!, now))
        assertEquals(Protocol.Frame.Chief(null), Protocol.parse("""{"type":"chief","name":null}"""))
        assertEquals(Protocol.Frame.Chief(null), Protocol.parse("""{"type":"chief"}"""))
        assertEquals("Connected", Overview.chiefLine(Protocol.Chief("bolin", true, null), now))
    }
}
