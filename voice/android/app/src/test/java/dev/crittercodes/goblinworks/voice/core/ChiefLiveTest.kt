package dev.crittercodes.goblinworks.voice.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import java.time.ZoneId

/**
 * Bolin's live line and his day (DECISIONS 74, 2026-12-13): the hub's `chief` frame carries his state and step from his
 * own hooks; `chiefDay` frames carry his day. Tests first.
 */
class ChiefLiveTest {
    private val zone = ZoneId.of("America/Chicago")
    // 2026-12-12 18:20 in Chicago
    private val now = Instant.parse("2026-12-13T00:20:00Z")

    @Test fun `the chief frame carries his state, step and when either changed`() {
        val f = Protocol.parse("""{"type":"chief","name":"bolin","connected":true,"lastActivity":null,"state":"thinking","activity":"testing","activityAt":${now.toEpochMilli()}}""") as Protocol.Frame.Chief
        assertEquals("thinking", f.chief?.state)
        assertEquals("testing", f.chief?.activity)
        assertEquals(now.toString(), f.chief?.activityAt)
        // an older hub: none of it
        val old = Protocol.parse("""{"type":"chief","name":"bolin","connected":true,"lastActivity":null}""") as Protocol.Frame.Chief
        assertNull(old.chief?.state); assertNull(old.chief?.activity); assertNull(old.chief?.activityAt)
    }

    @Test fun `his live line - thinking, his step in plain words, idle since a time, else as before`() {
        val c = Protocol.Chief("bolin", true, null)
        assertEquals("Thinking…", Overview.chiefLine(c.copy(state = "thinking"), now, zone))
        assertEquals("Running tests…", Overview.chiefLine(c.copy(state = "thinking", activity = "testing"), now, zone))
        assertEquals("Reading files…", Overview.chiefLine(c.copy(state = "thinking", activity = "reading"), now, zone))
        assertEquals("Compacting his memory…", Overview.chiefLine(c.copy(state = "thinking", activity = "compacting"), now, zone))
        // 18:05 Chicago
        val idleAt = "2026-12-13T00:05:00Z"
        assertEquals("Idle since 6:05 PM", Overview.chiefLine(c.copy(state = "idle", activityAt = idleAt), now, zone))
        // idle since another day: the day too
        assertEquals("Idle since Dec 11, 6:05 PM", Overview.chiefLine(c.copy(state = "idle", activityAt = "2026-12-12T00:05:00Z"), now, zone))
        assertEquals("Idle", Overview.chiefLine(c.copy(state = "idle"), now, zone))
        // nothing reported yet: the old line
        assertEquals("Connected · active 10 min ago", Overview.chiefLine(c.copy(lastActivity = "2026-12-13T00:10:00Z"), now, zone))
        // away: offline whatever was last reported
        assertEquals("Offline", Overview.chiefLine(c.copy(connected = false, state = "thinking", activity = "testing"), now, zone))
    }

    @Test fun `his day - entries parsed, a whole answer or one added`() {
        val f = Protocol.parse("""{"type":"chiefDay","since":1,"entries":[{"id":"d-2","at":${now.toEpochMilli()},"kind":"quiet","text":"runner alert: paused on purpose\nmore"},{"id":"d-1","at":${now.toEpochMilli() - 60_000},"kind":"ask","text":"why?","session":"demo"},{"kind":"other"}]}""") as Protocol.Frame.ChiefDay
        assertFalse(f.added)
        assertEquals(listOf("d-2", "d-1"), f.entries.map { it.id })
        assertEquals("demo", f.entries[1].session)
        assertEquals(now.toString(), f.entries[0].at)
        val one = Protocol.parse("""{"type":"chiefDay","added":true,"entries":[{"id":"d-3","at":${now.toEpochMilli()},"kind":"built","text":"stuck finder"}]}""") as Protocol.Frame.ChiefDay
        assertTrue(one.added)
        val ask = org.json.JSONObject(Protocol.chiefDay(5))
        assertEquals("chiefDay", ask.getString("type")); assertEquals(5L, ask.getLong("since"))
        assertFalse(org.json.JSONObject(Protocol.chiefDay()).has("since"))
    }

    @Test fun `today - merged by id, newest first, only since his midnight`() {
        val e = { id: String, at: String -> Protocol.DayEntry(id, at, "other", id, null) }
        val list = ChiefDay.merge(listOf(e("a", "2026-12-12T23:00:00Z"), e("b", "2026-12-12T05:00:00Z")),
            listOf(e("c", "2026-12-13T00:10:00Z"), e("a", "2026-12-12T23:00:00Z")))
        assertEquals(listOf("c", "a", "b"), list.map { it.id })
        // today in Chicago started 2026-12-12 06:00Z
        assertEquals(listOf("c", "a"), ChiefDay.today(list, now, zone).map { it.id })
        assertEquals(Instant.parse("2026-12-12T06:00:00Z").toEpochMilli(), ChiefDay.midnight(now, zone))
    }

    @Test fun `each entry - one line, its time, and words for its kind`() {
        val q = Protocol.DayEntry("d", "2026-12-13T00:05:00Z", "quiet", "runner alert: paused on purpose\nthe rest", null)
        assertEquals("runner alert: paused on purpose", ChiefDay.firstLine(q))
        assertTrue(ChiefDay.hasMore(q))
        assertFalse(ChiefDay.hasMore(q.copy(text = "one line")))
        // one long line (cut off on the row) opens too (review, 2026-12-13)
        assertTrue(ChiefDay.hasMore(q.copy(text = "x".repeat(ChiefDay.LONG_LINE + 1))))
        assertFalse(ChiefDay.hasMore(q.copy(text = "x".repeat(ChiefDay.LONG_LINE))))
        assertEquals("6:05 PM", ChiefDay.time(q, zone))
        assertEquals("demo: why?", ChiefDay.firstLine(q.copy(kind = "ask", text = "why?", session = "demo")))
        for (k in listOf("alert", "tell", "ask", "nudge", "proposal", "outcome", "reply", "looked", "quiet", "built", "other", "new-kind")) {
            assertTrue(k, ChiefDay.label(k).isNotBlank())
        }
        assertEquals("Stayed quiet", ChiefDay.label("quiet"))
    }
}
