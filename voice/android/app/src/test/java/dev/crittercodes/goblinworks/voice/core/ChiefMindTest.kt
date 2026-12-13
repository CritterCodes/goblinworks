package dev.crittercodes.goblinworks.voice.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

/**
 * The chief's "Mind" (DECISIONS 95, 2026-12-13; the owner: "its still hard to see in bolins mind … i want it"): the
 * hub's `chiefMind` frame and the Now card's words, dot, steps and staleness. Tests first.
 */
class ChiefMindTest {
    private val now = Instant.parse("2026-12-13T18:00:00Z").toEpochMilli()
    private val min = 60_000L
    private fun mind(state: String, step: String = "", jobs: List<Protocol.CodexJob> = emptyList(), idle: Int? = null,
                     since: Long? = null, receivedAt: Long = now - min, recent: List<Protocol.MindStep> = emptyList()) =
        Protocol.Mind(state, since, step, jobs, idle, null, receivedAt, receivedAt, recent)

    @Test fun `the frame - his status, times in ms, or null for none`() {
        val f = Protocol.parse("""{"type":"chiefMind","mind":{"state":"codex","since":${now - 5 * min},"step":"waiting","codexJobs":[{"started":${now - 3 * min},"what":"photos"},{"started":null,"what":"tests"}],
            "idleMinutes":null,"inProgress":2,"at":$now,"receivedAt":$now,"recent":[{"at":$now,"step":"waiting"}],"stale":false}}""") as Protocol.Frame.ChiefMind
        val m = f.mind!!
        assertEquals("codex", m.state)
        assertEquals(now - 5 * min, m.since)
        assertEquals(listOf(Protocol.CodexJob(now - 3 * min, "photos"), Protocol.CodexJob(null, "tests")), m.codexJobs)
        assertNull(m.idleMinutes)
        assertEquals(2, m.inProgress)
        assertEquals(listOf(Protocol.MindStep(now, "waiting")), m.recent)
        assertNull((Protocol.parse("""{"type":"chiefMind","mind":null}""") as Protocol.Frame.ChiefMind).mind)
        // no state: nothing to show
        assertNull((Protocol.parse("""{"type":"chiefMind","mind":{"receivedAt":$now}}""") as Protocol.Frame.ChiefMind).mind)
    }

    @Test fun `the headline - what he is doing, in words`() {
        assertEquals("Working: listing Winter on Etsy", ChiefMind.headline(mind("working", "listing Winter on Etsy"), now))
        assertEquals("Working", ChiefMind.headline(mind("working"), now))
        assertEquals("2 Codex jobs: photos, tests", ChiefMind.headline(mind("codex", jobs = listOf(Protocol.CodexJob(null, "photos"), Protocol.CodexJob(null, "tests"))), now))
        assertEquals("1 Codex job: photos", ChiefMind.headline(mind("codex", jobs = listOf(Protocol.CodexJob(null, "photos"))), now))
        assertEquals("Waiting on Codex", ChiefMind.headline(mind("codex"), now))
        assertEquals("Idle 18 min", ChiefMind.headline(mind("idle", idle = 18), now))
        assertEquals("Idle 1 h 5 min", ChiefMind.headline(mind("idle", idle = 65), now))
        assertEquals("Idle", ChiefMind.headline(mind("idle"), now))
        // no idleMinutes: from since
        assertEquals("Idle 7 min", ChiefMind.headline(mind("idle", since = now - 7 * min), now))
        assertEquals("Out of Claude usage", ChiefMind.headline(mind("out of usage"), now))
        assertEquals("Chatting through Codex", ChiefMind.headline(mind("codex-chat"), now))
    }

    @Test fun `stale after 10 minutes without a status, said in words, its dot grey`() {
        assertFalse(ChiefMind.stale(mind("working", receivedAt = now - 10 * min), now))
        assertTrue(ChiefMind.stale(mind("working", receivedAt = now - 10 * min - 1), now))
        assertEquals(ChiefMind.Dot.WORKING, ChiefMind.dot(mind("working"), now))
        assertEquals(ChiefMind.Dot.CODEX, ChiefMind.dot(mind("codex"), now))
        assertEquals(ChiefMind.Dot.CODEX, ChiefMind.dot(mind("codex-chat"), now))
        assertEquals(ChiefMind.Dot.IDLE, ChiefMind.dot(mind("idle"), now))
        assertEquals(ChiefMind.Dot.OUT, ChiefMind.dot(mind("out of usage"), now))
        assertEquals(ChiefMind.Dot.STALE, ChiefMind.dot(mind("working", receivedAt = now - 12 * min), now))
        assertEquals("No update for 12 min: this may be out of date", ChiefMind.staleLine(mind("working", receivedAt = now - 12 * min), now))
        assertNull(ChiefMind.staleLine(mind("working"), now))
    }

    @Test fun `the steps of the last 15 minutes - his steps and his Today entries, newest first`() {
        val m = mind("working", recent = listOf(Protocol.MindStep(now - 2 * min, "listing Winter"), Protocol.MindStep(now - 20 * min, "too old")))
        val day = listOf(
            Protocol.DayEntry("d1", Instant.ofEpochMilli(now - 5 * min).toString(), "looked", "runner log: quiet\nmore", null),
            Protocol.DayEntry("d2", Instant.ofEpochMilli(now - 16 * min).toString(), "looked", "too old too", null),
            Protocol.DayEntry("d3", Instant.ofEpochMilli(now - 1 * min).toString(), "ask", "why?", "demo"))
        val steps = ChiefMind.steps(m, day, now)
        assertEquals(listOf("demo: why?", "listing Winter", "runner log: quiet"), steps.map { it.text })
        assertEquals(listOf(now - 1 * min, now - 2 * min, now - 5 * min), steps.map { it.at })
        assertEquals(emptyList<ChiefMind.Step>(), ChiefMind.steps(null, emptyList(), now))
    }
}
