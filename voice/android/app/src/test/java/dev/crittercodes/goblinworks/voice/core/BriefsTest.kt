package dev.crittercodes.goblinworks.voice.core

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import java.time.ZoneId

/**
 * Bolin's briefs (DECISIONS 76, 2026-12-13): kept by the hub in full, dated, 30 days; listed on his tab's Briefs, the
 * newest unopened pinned at the top of Today until opened; opened on one phone, opened on all. Tests first.
 */
class BriefsTest {
    private val zone = ZoneId.of("America/Chicago")
    // Sat 2026-12-12 08:00 in Chicago (2026-12-13 is a Sunday)
    private val eight = Instant.parse("2026-12-12T14:00:00Z")
    private fun b(id: String, at: Instant, kind: String = "morning", opened: Boolean = false) =
        Protocol.Brief(id, at.toString(), kind, "spoken $id", "# text $id", opened)

    @Test fun `the briefs frame - a whole list or one added, ms times made ISO`() {
        val f = Protocol.parse("""{"type":"briefs","list":[{"id":"b-2","at":${eight.toEpochMilli()},"kind":"evening","spoken":"A quiet day.","text":"# Evening\n- all quiet","opened":true},{"id":"b-1","at":${eight.toEpochMilli() - 60_000},"kind":"morning","spoken":"Morning.","text":"x"},{"kind":"other"}]}""") as Protocol.Frame.Briefs
        assertFalse(f.added)
        assertEquals(listOf("b-2", "b-1"), f.list.map { it.id })
        assertEquals(eight.toString(), f.list[0].at)
        assertEquals("evening", f.list[0].kind)
        assertEquals("A quiet day.", f.list[0].spoken)
        assertEquals("# Evening\n- all quiet", f.list[0].text)
        assertTrue(f.list[0].opened)
        assertFalse(f.list[1].opened)
        val one = Protocol.parse("""{"type":"briefs","added":true,"list":[{"id":"b-3","at":${eight.toEpochMilli()},"kind":"other","spoken":"s","text":"t"}]}""") as Protocol.Frame.Briefs
        assertTrue(one.added)
    }

    @Test fun `opened on another phone - the briefOpened frame, asking and marking`() {
        assertEquals("b-1", (Protocol.parse("""{"type":"briefOpened","id":"b-1"}""") as Protocol.Frame.BriefOpened).id)
        assertNull(Protocol.parse("""{"type":"briefOpened"}"""))
        assertEquals("briefs", JSONObject(Protocol.briefs()).getString("type"))
        val o = JSONObject(Protocol.briefOpened("b-9"))
        assertEquals("briefOpened", o.getString("type")); assertEquals("b-9", o.getString("id"))
    }

    @Test fun `dated - Morning brief, Evening brief, Brief, with the day and time`() {
        assertEquals("Morning brief · Sat Dec 12, 8:00 AM", Briefs.title(b("a", eight), zone))
        assertEquals("Evening brief · Sat Dec 12, 8:00 AM", Briefs.title(b("a", eight, "evening"), zone))
        assertEquals("Brief · Sat Dec 12, 8:00 AM", Briefs.title(b("a", eight, "other"), zone))
        assertEquals("Morning brief", Briefs.name("morning"))
    }

    @Test fun `merged by id, newest first, opened stays opened`() {
        val have = listOf(b("a", eight.minusSeconds(3600), opened = true), b("b", eight.minusSeconds(7200)))
        val more = listOf(b("c", eight), b("a", eight.minusSeconds(3600), opened = false))
        val list = Briefs.merge(have, more)
        assertEquals(listOf("c", "a", "b"), list.map { it.id })
        assertTrue(list.first { it.id == "a" }.opened)
        assertTrue(Briefs.markOpened(list, "b").first { it.id == "b" }.opened)
        assertEquals(list, Briefs.markOpened(list, "nope"))
    }

    @Test fun `pinned on Today - only the newest brief, while it is unopened (never an older one)`() {
        val list = Briefs.merge(emptyList(), listOf(b("old", eight.minusSeconds(86_400)), b("new", eight), b("mid", eight.minusSeconds(3600), opened = true)))
        assertEquals("new", Briefs.pinned(list)?.id)
        // the newest opened: nothing pinned, not the older unopened one (review, 2026-12-13)
        assertNull(Briefs.pinned(Briefs.markOpened(list, "new")))
        assertNull(Briefs.pinned(emptyList()))
    }

    @Test fun `the list comes without text - fetched on open, one brief in full`() {
        val f = Protocol.parse("""{"type":"briefs","list":[{"id":"b-1","at":${eight.toEpochMilli()},"kind":"morning","spoken":"Morning.","opened":false}]}""") as Protocol.Frame.Briefs
        assertNull(f.list[0].text)
        val one = Protocol.parse("""{"type":"brief","id":"b-1","brief":{"id":"b-1","at":${eight.toEpochMilli()},"kind":"morning","spoken":"Morning.","text":"# All quiet","opened":true}}""") as Protocol.Frame.BriefFull
        assertEquals("# All quiet", one.brief?.text)
        assertNull((Protocol.parse("""{"type":"brief","id":"b-9","brief":null}""") as Protocol.Frame.BriefFull).brief)
        val ask = JSONObject(Protocol.brief("b-1"))
        assertEquals("brief", ask.getString("type")); assertEquals("b-1", ask.getString("id"))
        // its text joins the list; a list answer later keeps the text already fetched
        val withText = Briefs.merge(f.list, listOf(one.brief!!))
        assertEquals("# All quiet", withText[0].text)
        assertEquals("# All quiet", Briefs.merge(withText, f.list)[0].text)
    }

    @Test fun `back from a brief - to Today when opened from its card, else to the list`() {
        assertEquals("today", Briefs.backTo("today"))
        assertEquals("briefs", Briefs.backTo(null))
        assertEquals("briefs", Briefs.backTo("briefs"))
    }

    @Test fun `his day names a brief`() {
        assertEquals("Brief", ChiefDay.label("brief"))
    }
}
