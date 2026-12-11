package dev.crittercodes.goblinworks.voice.core

import dev.crittercodes.goblinworks.voice.core.Protocol.HistoryItem
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.Instant
import java.time.ZoneId
import java.util.Locale

class ChatTest {
    private fun you(text: String, ts: String, id: String? = null) = HistoryItem("you", text, ts, true, id = id)
    private fun claude(text: String, ts: String, vararg ids: String) = HistoryItem("claude", text, ts, false, ids = ids.toList())

    @Test fun `each item gets a stable key, unique even for two identical messages`() {
        val items = listOf(you("yes", "t1", "p-1"), claude("A.", "t2", "u-1", "u-2"), you("yes", "t3"), you("yes", "t3"))
        val keys = Chat.keys(items)
        assertEquals(listOf("you:p-1", "claude:u-1"), keys.take(2))
        assertEquals(keys.size, keys.toSet().size)
        assertEquals(keys, Chat.keys(items))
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

}
