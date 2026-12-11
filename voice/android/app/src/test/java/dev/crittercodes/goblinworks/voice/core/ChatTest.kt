package dev.crittercodes.goblinworks.voice.core

import dev.crittercodes.goblinworks.voice.core.Protocol.HistoryItem
import dev.crittercodes.goblinworks.voice.core.Protocol.Message
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.Instant
import java.time.ZoneId
import java.util.Locale

class ChatTest {
    private fun you(text: String, ts: String, id: String? = null) = HistoryItem("you", text, ts, true, id = id)
    private fun claude(text: String, ts: String, vararg ids: String) = HistoryItem("claude", text, ts, false, ids = ids.toList())
    private fun hub(seq: Long, from: String, text: String, ts: String, id: String? = null, src: String? = null, session: String = "demo") =
        Message(seq, from, text, text, null, false, ts, session, id = id, src = src)

    private fun shown(items: List<HistoryItem>) = items.map { it.role to it.text }

    @Test fun `the hub's copy of the last answer is not shown again when the record has it by id`() {
        val history = listOf(you("status?", "2026-12-11T10:00:00.000Z", "p-1"), claude("Checking.\n\nAll green.", "2026-12-11T10:00:09.000Z", "u-1", "u-2"))
        val live = listOf(hub(5, "you", "status?", "2026-12-11T10:00:00.000Z", id = "p-1"), hub(6, "claude", "All green.", "2026-12-11T10:00:10.000Z", src = "u-2"))
        assertEquals(shown(history), shown(Chat.merge(history, live.associateBy { it.seq }.values, "demo")))
    }

    @Test fun `without an id, an answer contained in a recent Claude item is not shown again`() {
        val history = listOf(you("go", "2026-12-11T10:00:00.000Z"), claude("Working on it.\n\nDone, all pass.", "2026-12-11T10:00:09.000Z"))
        val live = listOf(hub(6, "claude", "Done, all  pass.", "2026-12-11T10:00:10.000Z"))
        assertEquals(shown(history), shown(Chat.merge(history, live, "demo")))
    }

    @Test fun `a new answer not in the record yet is shown after it`() {
        val history = listOf(claude("Old.", "2026-12-11T10:00:00.000Z", "u-1"))
        val live = listOf(hub(7, "claude", "New.", "2026-12-11T10:01:00.000Z", src = "toolu_9"))
        assertEquals(listOf("claude" to "Old.", "claude" to "New."), shown(Chat.merge(history, live, "demo")))
    }

    @Test fun `his message stays until its id is in the record, even if its time is older than the record's last item`() {
        // He spoke while Claude was mid-answer: the record's last item is newer than his message.
        val history = listOf(you("fix it", "2026-12-11T10:00:00.000Z", "p-1"), claude("Fixing.", "2026-12-11T10:00:20.000Z", "u-1"))
        val live = listOf(hub(8, "you", "and the tests", "2026-12-11T10:00:10.000Z", id = "p-2"))
        assertEquals(listOf("you" to "fix it", "you" to "and the tests", "claude" to "Fixing."), shown(Chat.merge(history, live, "demo")))
    }

    @Test fun `a hub item the record lacks goes in its place by time, not at the bottom`() {
        val history = listOf(you("a", "2026-12-11T10:00:00.000Z", "p-1"), claude("A.", "2026-12-11T10:00:05.000Z", "u-1"),
            you("b", "2026-12-11T10:02:00.000Z", "p-3"), claude("B.", "2026-12-11T10:02:05.000Z", "u-3"))
        val live = listOf(hub(4, "claude", "Spoken first.", "2026-12-11T10:01:00.000Z", src = "toolu_7"))
        assertEquals(listOf("you" to "a", "claude" to "A.", "claude" to "Spoken first.", "you" to "b", "claude" to "B."), shown(Chat.merge(history, live, "demo")))
    }

    @Test fun `his message that never reached the record, long before its latest item, is dropped`() {
        val history = listOf(you("a", "2026-12-11T10:00:00.000Z", "p-1"), claude("A.", "2026-12-11T10:30:00.000Z", "u-1"))
        val live = listOf(hub(4, "you", "lost", "2026-12-11T10:05:00.000Z", id = "p-2"), hub(5, "you", "recent", "2026-12-11T10:25:00.000Z", id = "p-3"))
        assertEquals(listOf("you" to "a", "you" to "recent", "claude" to "A."), shown(Chat.merge(history, live, "demo")))
    }

    @Test fun `each item gets a stable key, unique even for two identical messages`() {
        val items = listOf(you("yes", "t1", "p-1"), claude("A.", "t2", "u-1", "u-2"), you("yes", "t3"), you("yes", "t3"))
        val keys = Chat.keys(items)
        assertEquals(listOf("you:p-1", "claude:u-1"), keys.take(2))
        assertEquals(keys.size, keys.toSet().size)
        assertEquals(keys, Chat.keys(items))
    }

    @Test fun `an answer with a source id is matched by id only, never by its text`() {
        val history = listOf(claude("Done.", "2026-12-11T10:00:00.000Z", "u-1"))
        val live = listOf(hub(6, "claude", "Done.", "2026-12-11T10:01:00.000Z", src = "toolu_new"))
        assertEquals(listOf("claude" to "Done.", "claude" to "Done."), shown(Chat.merge(history, live, "demo")))
    }

    @Test fun `a repeated yes is two messages, matched by id not by text`() {
        val history = listOf(you("yes", "2026-12-11T10:00:00.000Z", "p-1"), claude("Shall I push?", "2026-12-11T10:00:05.000Z", "u-1"))
        val live = listOf(hub(9, "you", "yes", "2026-12-11T10:00:30.000Z", id = "p-2"))
        assertEquals(shown(history) + ("you" to "yes"), shown(Chat.merge(history, live, "demo")))
    }

    @Test fun `hub messages from before the record's window, or of another session, are left out`() {
        val history = listOf(you("hi", "2026-12-11T10:00:00.000Z", "p-5"))
        val live = listOf(hub(1, "you", "ancient", "2026-12-10T09:00:00.000Z", id = "p-0"), hub(2, "claude", "elsewhere", "2026-12-11T10:00:01.000Z", session = "other"))
        assertEquals(shown(history), shown(Chat.merge(history, live, "demo")))
    }

    @Test fun `with no record yet, what was said through Goblinworks shows`() {
        val live = listOf(hub(1, "you", "hello", "2026-12-11T10:00:00.000Z", id = "p-1"), hub(2, "claude", "Hi.", "2026-12-11T10:00:01.000Z"))
        assertEquals(listOf("you" to "hello", "claude" to "Hi."), shown(Chat.merge(emptyList(), live, "demo")))
    }

    private val zone = ZoneId.of("America/Chicago")
    private val now = Instant.parse("2026-12-11T18:00:00Z")

    @Test fun `day dividers say today, yesterday, then the date`() {
        assertEquals("Today", Chat.dayLabel("2026-12-11T15:00:00Z", now, zone, Locale.US))
        assertEquals("Yesterday", Chat.dayLabel("2026-12-11T05:00:00Z", now, zone, Locale.US)) // still the 10th in Chicago
        assertEquals("Tue, Dec 8", Chat.dayLabel("2026-12-08T15:00:00Z", now, zone, Locale.US))
        assertEquals("Mon, Dec 8, 2025", Chat.dayLabel("2025-12-08T15:00:00Z", now, zone, Locale.US))
        assertEquals(null, Chat.dayLabel("not a time", now, zone, Locale.US))
    }

    @Test fun `a divider goes before the first item of each day`() {
        val items = listOf("2026-12-10T15:00:00Z", "2026-12-10T16:00:00Z", "2026-12-11T15:00:00Z", "").map { HistoryItem("you", "x", it, false) }
        assertEquals(listOf(true, false, true, false), items.indices.map { Chat.startsDay(items, it, zone) })
    }

    @Test fun `each item's time is short`() {
        assertEquals("9:05 AM", Chat.timeLabel("2026-12-11T15:05:00Z", zone, Locale.US))
        assertEquals("", Chat.timeLabel("", zone, Locale.US))
    }

    @Test fun `load earlier - an older page goes above, items already shown (by id) not twice`() {
        val shown = listOf(you("now", "2026-12-11T10:05:00Z", "p-5"), claude("ok", "2026-12-11T10:05:30Z", "u-5"))
        val page = listOf(you("old", "2026-12-11T10:01:00Z", "p-1"), claude("old answer", "2026-12-11T10:01:30Z", "u-1"),
            you("now", "2026-12-11T10:05:00Z", "p-5"))
        assertEquals(listOf("old", "old answer", "now", "ok"), Chat.withEarlier(shown, page).map { it.text })
    }

    @Test fun `the latest page read again keeps the older pages above it, without repeats`() {
        val held = listOf(you("old", "2026-12-11T10:01:00Z", "p-1"), claude("old answer", "2026-12-11T10:01:30Z", "u-1"),
            you("now", "2026-12-11T10:05:00Z", "p-5"))
        val latest = listOf(claude("old answer", "2026-12-11T10:01:30Z", "u-1"), you("now", "2026-12-11T10:05:00Z", "p-5"),
            claude("done", "2026-12-11T10:06:00Z", "u-6"))
        assertEquals(listOf("old", "old answer", "now", "done"), Chat.withLatest(held, latest).map { it.text })
        assertEquals(latest, Chat.withLatest(emptyList(), latest))
    }

    @Test fun `the merge with the hub's messages works over loaded pages too`() {
        val withPage = Chat.withEarlier(listOf(you("now", "2026-12-11T10:05:00Z", "p-5")), listOf(you("old", "2026-12-11T10:01:00Z", "p-1")))
        // A hub copy of the old message (same id) is not shown twice once its page is loaded.
        val merged = Chat.merge(withPage, listOf(hub(1, "you", "old", "2026-12-11T10:01:00Z", id = "p-1")), "demo")
        assertEquals(listOf("old", "now"), merged.map { it.text })
    }
}
