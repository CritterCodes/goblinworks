package dev.crittercodes.goblinworks.voice.core

import dev.crittercodes.goblinworks.voice.core.Protocol.HistoryItem
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.ZoneOffset

/**
 * The crash of 2026-12-11 (app 0.22.x, no log): what the app reads and keys checked against the shapes it really gets,
 * and the crash report it now sends. Account labels made up; the shape is the hub's own (voice/server/src/usage.mjs
 * buildFrame over a real Claude Swap listing, with its microsecond "+00:00" reset times).
 */
class CrashRoundTest {
    private val real = """{"type":"usage","available":true,"at":"2026-12-11T21:08:05.527Z","accounts":[
        {"number":1,"label":"acct1","plan":"Team","active":false,"status":"ok","stale":false,
         "fiveHour":{"pct":7,"resetsAt":"2026-12-11T21:50:00.273174+00:00"},
         "sevenDay":{"pct":97,"resetsAt":"2026-12-16T07:00:00.273197+00:00","expectedPct":36.9,"aheadOfPace":true,"projectedExhaustionAt":"2026-12-11T22:55:13Z","willLastToReset":false},
         "scoped":[{"name":"Fable","pct":9,"resetsAt":"2026-12-16T07:00:00.273494+00:00","expectedPct":36.9,"aheadOfPace":false,"projectedExhaustionAt":"2027-01-06T23:55:12Z","willLastToReset":true}],
         "today":0,"week":[{"day":"2026-12-05","pct":0},{"day":"2026-12-06","pct":0},{"day":"2026-12-07","pct":0},{"day":"2026-12-08","pct":0},{"day":"2026-12-09","pct":0},{"day":"2026-12-10","pct":0},{"day":"2026-12-11","pct":0}],
         "fetchedAt":"2026-12-11T21:00:10.000Z","ageSeconds":476},
        {"number":2,"label":"acct2","plan":"Team","active":true,"status":"ok","stale":false,
         "fiveHour":{"pct":86,"resetsAt":"2026-12-11T22:00:00.394710+00:00"},
         "sevenDay":{"pct":62,"resetsAt":"2026-12-17T10:00:00.394732+00:00","expectedPct":20.9,"aheadOfPace":true,"projectedExhaustionAt":"2026-12-12T18:40:08Z","willLastToReset":false},
         "scoped":[{"name":"Fable","pct":0,"resetsAt":"2026-12-17T10:00:00+00:00","expectedPct":20.9,"aheadOfPace":false,"willLastToReset":true}],
         "today":2,"week":[{"day":"2026-12-05","pct":0},{"day":"2026-12-06","pct":0},{"day":"2026-12-07","pct":0},{"day":"2026-12-08","pct":0},{"day":"2026-12-09","pct":0},{"day":"2026-12-10","pct":0},{"day":"2026-12-11","pct":2}],
         "fetchedAt":"2026-12-11T21:08:05.000Z","ageSeconds":1}]}"""
    private val now = java.time.Instant.parse("2026-12-11T21:08:05Z").toEpochMilli()

    @Test fun `the real usage frame parses, and every word the card shows is worked out without a throw`() {
        val u = Protocol.parse(real) as Protocol.Frame.Usage
        assertEquals(2, u.accounts.size)
        for (a in u.accounts) {
            for (w in listOfNotNull(a.fiveHour, a.sevenDay) + a.scoped) assertNotNull(Usage.countdown(w.resetsAt, now))
            Usage.paceWarning(a.sevenDay, now, ZoneOffset.UTC)
            Usage.age(a.ageSeconds)
            assertEquals(7, a.week.size)
        }
        assertEquals("41m", Usage.countdown(u.accounts[0].fiveHour!!.resetsAt, now))
        assertEquals("At this pace runs out today 10:55pm", Usage.paceWarning(u.accounts[0].sevenDay, now, ZoneOffset.UTC)!!.text)
        assertNull(Usage.paceWarning(u.accounts[0].scoped[0], now, ZoneOffset.UTC))
    }

    @Test fun `odd usage frames - nulls, missing fields, empty arrays, NaN and wrong types - never throw`() {
        val odd = listOf(
            """{"type":"usage"}""",
            """{"type":"usage","available":true,"accounts":null}""",
            """{"type":"usage","available":true,"accounts":[]}""",
            """{"type":"usage","available":true,"accounts":[null,1,"x",{}]}""",
            """{"type":"usage","available":true,"accounts":[{"label":"a","number":null,"fiveHour":null,"sevenDay":{},"scoped":null,"week":null,"today":null,"ageSeconds":null}]}""",
            """{"type":"usage","available":true,"accounts":[{"label":"a","fiveHour":{"pct":"NaN","resetsAt":5},"sevenDay":{"pct":NaN,"resetsAt":"later","willLastToReset":false,"projectedExhaustionAt":"soon"},"scoped":[{},{"name":null}],"week":[{},{"day":"2026-12-11","pct":"x"}]}]}""",
            """{"type":"usage","available":true,"accounts":[{"label":"a","number":"two","active":"yes","stale":1,"plan":{"label":"x"},"fetchedAt":"bad","ageSeconds":"x"}]}""",
        )
        for (raw in odd) {
            val u = Protocol.parse(raw) as Protocol.Frame.Usage
            for (a in u.accounts) {
                for (w in listOfNotNull(a.fiveHour, a.sevenDay) + a.scoped) {
                    Usage.countdown(w.resetsAt, now); assertTrue(w.pct == null || !w.pct.isNaN())
                }
                Usage.paceWarning(a.sevenDay, now); Usage.age(a.ageSeconds)
                assertFalse(a.today.isNaN()); for (d in a.week) assertFalse(d.pct.isNaN())
            }
        }
    }

    private fun item(seq: Long, key: String?, role: String = "claude", id: String? = null) = HistoryItem(role, "t", "", false, id = id, key = key, seq = seq)

    @Test fun `list keys never repeat, even when a numbered repeat meets a real key of the same text`() {
        // "claude:a" twice makes "claude:a#2", which an item whose own key is "a#2" also makes: a duplicate key crashes Compose.
        val items = listOf(item(1, "a"), item(2, "a"), item(3, "a#2"), item(4, null, id = "x"), item(5, null, id = "x"), item(6, "x"))
        val keys = Chat.keys(items)
        assertEquals(items.size, keys.toSet().size)
        assertEquals("claude:a", keys[0])
    }

    @Test fun `the voice picker's choices never repeat a name (they are its list keys)`() {
        val v = TtsVoices.Info("en-us-x-iol-local", "en", "United States", 500, false, true)
        val choices = TtsVoices.choices(listOf(v, v.copy(quality = 400), v.copy(name = "")), "en")
        assertEquals(listOf("en-us-x-iol-local"), choices.map { it.name })
    }

    @Test fun `a crash report carries the trace, version, time and thread, and round-trips to the hub's frame`() {
        val e = IllegalStateException("boom", RuntimeException("cause"))
        val r = CrashReport.of(e, "main", "0.22.3", now)
        assertTrue(r.trace.contains("IllegalStateException: boom")); assertTrue(r.trace.contains("cause"))
        assertEquals("2026-12-11T21:08:05Z", r.at); assertEquals("main", r.thread); assertEquals("0.22.3", r.version)
        assertTrue(Regex("^[\\w-]{1,64}$").matches(r.id))
        assertEquals(r, CrashReport.decode(r.encode()))
        val f = JSONObject(r.frame()!!)
        assertEquals("crash", f.getString("type")); assertEquals(r.id, f.getString("id")); assertEquals(r.trace, f.getString("trace"))
        assertNull(CrashReport.decode("not json")); assertNull(CrashReport.decode("""{"id":"x"}"""))
        val long = CrashReport.of(RuntimeException("x".repeat(CrashReport.MAX_TRACE * 2)), "t", "v", now)
        assertEquals(CrashReport.MAX_TRACE, long.trace.length)
        // escaping and non-ASCII text: the frame is cut to fit the hub's 64 KB websocket limit, in bytes
        for (msg in listOf("\u0001".repeat(40_000), "\u00e9\u4e2d".repeat(20_000))) {
            val big = CrashReport.of(RuntimeException(msg), "t", "v", now).frame()!!
            assertTrue(big.toByteArray(Charsets.UTF_8).size < CrashReport.MAX_FRAME_BYTES)
            assertTrue(JSONObject(big).getString("trace").startsWith("java.lang.RuntimeException"))
        }
    }

    @Test fun `the hub says crashSaved`() {
        assertEquals(Protocol.Frame.CrashSaved("c-1"), Protocol.parse("""{"type":"crashSaved","id":"c-1"}"""))
        assertNull(Protocol.parse("""{"type":"crashSaved"}"""))
    }
}
