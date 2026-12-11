package dev.crittercodes.goblinworks.voice.core

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import java.time.ZoneOffset

/** Claude usage on the dashboard (2026-12-11): the hub's `usage` frame and the card's words. Made-up accounts only. */
class UsageTest {
    private val frame = """{"type":"usage","available":true,"at":"2026-12-11T10:05:00Z","accounts":[
        {"number":1,"label":"work","plan":"Max 20x","active":true,"status":"ok","stale":false,
         "fiveHour":{"pct":42,"resetsAt":"2026-12-11T12:00:00Z"},
         "sevenDay":{"pct":30.5,"resetsAt":"2026-12-14T09:00:00Z","expectedPct":20,"aheadOfPace":true,"projectedExhaustionAt":"2026-12-13T16:00:00Z","willLastToReset":false},
         "scoped":[{"name":"Opus","pct":12,"resetsAt":"2026-12-14T09:00:00Z"}],
         "today":4.5,"week":[{"day":"2026-12-05","pct":0},{"day":"2026-12-06","pct":3},{"day":"2026-12-07","pct":0},{"day":"2026-12-08","pct":1},{"day":"2026-12-09","pct":0},{"day":"2026-12-10","pct":7},{"day":"2026-12-11","pct":4.5}],
         "fetchedAt":"2026-12-11T10:00:00Z","ageSeconds":300},
        {"number":2,"label":"home","plan":null,"active":false,"status":"token_expired","stale":true,"fiveHour":null,"sevenDay":null,"scoped":[],"today":0,"week":[]}
    ]}"""

    @Test fun `the usage frame parses every account, its windows, pace, scoped limits and week`() {
        val u = Protocol.parse(frame) as Protocol.Frame.Usage
        assertTrue(u.available)
        assertEquals(2, u.accounts.size)
        val a = u.accounts[0]
        assertEquals("work", a.label); assertEquals("Max 20x", a.plan); assertTrue(a.active); assertFalse(a.stale)
        assertEquals(42.0, a.fiveHour!!.pct!!, 0.0); assertEquals("2026-12-11T12:00:00Z", a.fiveHour!!.resetsAt)
        assertEquals(30.5, a.sevenDay!!.pct!!, 0.0); assertEquals(20.0, a.sevenDay!!.expectedPct!!, 0.0)
        assertEquals(false, a.sevenDay!!.willLastToReset); assertEquals("2026-12-13T16:00:00Z", a.sevenDay!!.projectedExhaustionAt)
        assertEquals(listOf("Opus"), a.scoped.map { it.name })
        assertEquals(4.5, a.today, 0.0); assertEquals(7, a.week.size); assertEquals(7.0, a.week[5].pct, 0.0)
        assertEquals(300L, a.ageSeconds)
        val b = u.accounts[1]
        assertNull(b.plan); assertNull(b.fiveHour); assertTrue(b.stale); assertEquals("token_expired", b.status)
    }

    @Test fun `a hub without a source says so, garbage accounts are skipped`() {
        assertEquals(Protocol.Frame.Usage(false, emptyList()), Protocol.parse("""{"type":"usage","available":false}"""))
        val u = Protocol.parse("""{"type":"usage","available":true,"accounts":[{"nope":1},"x",{"label":"ok"}]}""") as Protocol.Frame.Usage
        assertEquals(listOf("ok"), u.accounts.map { it.label })
    }

    @Test fun `asking for usage`() {
        assertEquals("usage?", JSONObject(Protocol.usage()).getString("type"))
    }

    @Test fun `reset countdowns`() {
        val now = Instant.parse("2026-12-11T10:00:00Z").toEpochMilli()
        assertEquals("2h 0m", Usage.countdown("2026-12-11T12:00:00Z", now))
        assertEquals("45m", Usage.countdown("2026-12-11T10:45:10Z", now))
        assertEquals("2d 23h", Usage.countdown("2026-12-14T09:00:00Z", now))
        assertEquals("now", Usage.countdown("2026-12-11T09:00:00Z", now))
        assertNull(Usage.countdown(null, now)); assertNull(Usage.countdown("garbage", now))
    }

    @Test fun `the pace warning only when the week will not last, red inside a day`() {
        val now = Instant.parse("2026-12-11T10:00:00Z").toEpochMilli()
        val a = (Protocol.parse(frame) as Protocol.Frame.Usage).accounts[0]
        val w = Usage.paceWarning(a.sevenDay, now, ZoneOffset.UTC)!!
        assertEquals("At this pace runs out Sun 4pm", w.text); assertFalse(w.urgent)
        val soon = a.sevenDay!!.copy(projectedExhaustionAt = "2026-12-11T19:30:00Z")
        val s = Usage.paceWarning(soon, now, ZoneOffset.UTC)!!
        assertEquals("At this pace runs out today 7:30pm", s.text); assertTrue(s.urgent)
        assertNull(Usage.paceWarning(a.sevenDay!!.copy(willLastToReset = true), now, ZoneOffset.UTC))
        assertNull(Usage.paceWarning(a.sevenDay!!.copy(projectedExhaustionAt = null), now, ZoneOffset.UTC))
        assertNull(Usage.paceWarning(null, now, ZoneOffset.UTC))
    }

    @Test fun `data age in words`() {
        assertEquals("just now", Usage.age(20)); assertEquals("5 min ago", Usage.age(300)); assertEquals("2 h ago", Usage.age(7300))
        assertNull(Usage.age(null))
    }
}
