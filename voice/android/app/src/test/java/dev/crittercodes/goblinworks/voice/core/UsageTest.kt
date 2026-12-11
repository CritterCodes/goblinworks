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
        assertEquals("3 days ago", Usage.age(3 * 86400 + 5))
        assertNull(Usage.age(null))
    }

    // ---- 2026-12-11 review, read as the owner glances at it ----

    @Test fun `percentages never round a nearly full window up to full, nor some use down to none`() {
        assertEquals("–", Usage.pct(null)); assertEquals("0%", Usage.pct(0.0)); assertEquals("<1%", Usage.pct(0.4))
        assertEquals("43%", Usage.pct(42.5)); assertEquals("99%", Usage.pct(99.6)); assertEquals("100%", Usage.pct(100.0))
        assertEquals("120%", Usage.pct(120.0))
    }

    @Test fun `a window past its reset says so, with no stale number, and no pace warning`() {
        val now = Instant.parse("2026-12-11T12:30:00Z").toEpochMilli()
        val w = Protocol.UsageWindow(86.0, "2026-12-11T12:00:00Z", willLastToReset = false, projectedExhaustionAt = "2026-12-11T12:10:00Z")
        assertTrue(Usage.hasReset(w, now)); assertEquals("reset since this reading", Usage.resetWords(w, now))
        assertNull(Usage.paceWarning(w, now, ZoneOffset.UTC))
        assertEquals("resets in <1m", Usage.resetWords(w.copy(resetsAt = "2026-12-11T12:30:30Z"), now))
        assertEquals("At this pace runs out any minute",
            Usage.paceWarning(w.copy(resetsAt = "2026-12-14T00:00:00Z"), now, ZoneOffset.UTC)!!.text)
    }

    private fun acct(status: String? = "ok", stale: Boolean = false, login: String? = null, five: Double? = 10.0) =
        Protocol.UsageAccount(2, "home", null, false, status, stale, five?.let { Protocol.UsageWindow(it, null) }, null, emptyList(),
            0.0, emptyList(), null, null, loginExpiresAt = login)

    @Test fun `an account's trouble in plain words, signed out in red, a refreshing login in amber, a login running out`() {
        val now = Instant.parse("2026-12-11T10:00:00Z").toEpochMilli()
        assertNull(Usage.trouble(acct(), now, ZoneOffset.UTC))
        assertNull(Usage.trouble(acct(login = "2026-12-27T00:00:00Z"), now, ZoneOffset.UTC))
        val out = Usage.trouble(acct("relogin_required", true), now, ZoneOffset.UTC)!!
        assertEquals("Signed out: run claude-swap login 2; showing the last reading", out.text); assertTrue(out.urgent)
        val ref = Usage.trouble(acct("token_expired", true, five = null), now, ZoneOffset.UTC)!!
        assertEquals("Login refreshing, retried by itself", ref.text); assertFalse(ref.urgent)
        assertEquals("Could not read usage; showing the last reading", Usage.trouble(acct("unavailable", true), now, ZoneOffset.UTC)!!.text)
        val soon = Usage.trouble(acct(login = "2026-12-12T09:00:00Z"), now, ZoneOffset.UTC)!!
        assertEquals("Login expires tomorrow 9am: run claude-swap login 2", soon.text); assertTrue(soon.urgent)
        assertFalse(Usage.trouble(acct(login = "2026-12-13T09:00:00Z"), now, ZoneOffset.UTC)!!.urgent)
        assertTrue(Usage.trouble(acct(login = "2026-12-10T09:00:00Z"), now, ZoneOffset.UTC)!!.text.startsWith("Login expired"))
    }

    @Test fun `the auto-switch point, the account's own first, and the new frame fields parse`() {
        val u = Protocol.parse("""{"type":"usage","available":true,"zone":"America/Chicago","day":"2026-12-10",
            "autoSwitch":{"threshold":90,"weeklyThreshold":97},"accounts":[{"label":"a","active":true,"loginExpiresAt":"2026-12-27T00:00:00Z"},
            {"label":"b","disabled":true,"threshold":85}]}""") as Protocol.Frame.Usage
        assertEquals("America/Chicago", u.zone); assertEquals("2026-12-10", u.day); assertEquals(Protocol.AutoSwitch(90.0, 97.0), u.autoSwitch)
        assertEquals("2026-12-27T00:00:00Z", u.accounts[0].loginExpiresAt)
        assertTrue(u.accounts[1].disabled); assertEquals(85.0, u.accounts[1].threshold!!, 0.0)
        assertEquals("Auto-switches away at 90% (weekly 97%)", Usage.switchHint(u.accounts[0], u.autoSwitch))
        assertEquals("Out of auto-switch rotation", Usage.switchHint(u.accounts[1], u.autoSwitch))
        assertEquals("Auto-switches away at 85% (weekly 97%)", Usage.switchHint(u.accounts[1].copy(disabled = false), u.autoSwitch))
        assertNull(Usage.switchHint(u.accounts[0], null))
        assertEquals("Europe/Berlin", JSONObject(Protocol.usage("Europe/Berlin")).getString("zone"))
    }

    @Test fun `today is labelled as the hub's day when the hub cut it elsewhere`() {
        val now = Instant.parse("2026-12-11T03:00:00Z").toEpochMilli()
        assertEquals("Today", Usage.todayLabel("2026-12-11", now, ZoneOffset.UTC))
        assertEquals("Today", Usage.todayLabel(null, now, ZoneOffset.UTC))
        assertEquals("Thu (hub's day)", Usage.todayLabel("2026-12-10", now, ZoneOffset.UTC))
    }
}
