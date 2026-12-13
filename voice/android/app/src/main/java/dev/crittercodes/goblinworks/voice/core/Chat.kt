package dev.crittercodes.goblinworks.voice.core

import dev.crittercodes.goblinworks.voice.core.Protocol.HistoryItem
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * The chat's thread: the hub's chat list (2026-12-11, DECISIONS 56), one list keyed by stable ids, shown as it is.
 * (Round 3: the merging an older hub needed is gone; the hub and the app ship together.)
 */
object Chat {
    // An item's `key` is its id in the list and `seq` its place; nothing is merged here.

    /** Items added or changed ([changed], from a `chat` frame) put into [list]: in place by key, new ones by seq. */
    fun upsert(list: List<HistoryItem>, changed: List<HistoryItem>): List<HistoryItem> =
        list.toMutableList().also { upsertInto(it, changed) }

    /**
     * The same, into [list] itself (the chat's observable list, round 3): only the items that changed are set, so the
     * rest of the chat isn't redrawn; a new item goes in at its place by seq. Whether anything changed.
     */
    fun upsertInto(list: MutableList<HistoryItem>, changed: List<HistoryItem>): Boolean {
        if (changed.isEmpty()) return false
        val at = HashMap<String, Int>(list.size * 2)
        list.forEachIndexed { i, it -> it.key?.let { k -> at[k] = i } }
        var any = false
        for (c in changed) {
            val k = c.key ?: continue
            val i = at[k]
            if (i != null) { if (list[i] != c) { list[i] = c; any = true }; continue }
            // Older than the oldest shown: its page isn't loaded, so it isn't shown (it comes with that page).
            if (list.isNotEmpty() && c.seq < list.first().seq) continue
            if (list.isEmpty() || c.seq >= list.last().seq) { list.add(c); at[k] = list.size - 1 }
            else {
                var lo = 0; var hi = list.size
                while (lo < hi) { val mid = (lo + hi) / 2; if (list[mid].seq <= c.seq) lo = mid + 1 else hi = mid }
                list.add(lo, c)
                at.clear(); list.forEachIndexed { j, it -> it.key?.let { kk -> at[kk] = j } }
            }
            any = true
        }
        return any
    }

    /** An older page (or the stretch down to a search hit) above [list]; items already there are not added twice. */
    fun withEarlierItems(list: List<HistoryItem>, page: List<HistoryItem>): List<HistoryItem> {
        val have = list.mapNotNullTo(HashSet()) { it.key }
        return (page.filter { it.key !in have } + list).sortedBy { it.seq }
    }

    /** The latest page, read again: older items he loaded stay above it. */
    fun withLatestItems(held: List<HistoryItem>, latest: List<HistoryItem>): List<HistoryItem> {
        val first = latest.firstOrNull()?.seq ?: return held.ifEmpty { latest }
        val have = latest.mapNotNullTo(HashSet()) { it.key }
        return held.filter { it.seq < first && it.key !in have } + latest
    }

    /**
     * Where "read up to here" goes: the index of the first item after [readUpTo] that isn't his own, or -1 (nothing
     * new, or nothing read yet: a first look has no line).
     */
    fun firstUnread(items: List<HistoryItem>, readUpTo: Long): Int =
        if (readUpTo <= 0) -1 else items.indexOfFirst { it.seq > readUpTo && it.role != "you" }

    /** A folded tool line's title: "Ran 6 commands, edited 2 files". */
    fun toolTitle(item: HistoryItem): String =
        item.text.ifBlank { if (item.tools.size == 1) "Used 1 tool" else "Used ${item.tools.size} tools" }.replaceFirstChar { it.uppercase() }

    /**
     * A key per item for the list, from its ids when it has them; a repeat gets a number, so keys never clash (a clash
     * crashes the LazyColumn). The numbered key is checked too: "a" twice makes "a#2", which an item keyed "a#2" also is.
     */
    fun keys(items: List<HistoryItem>): List<String> {
        val used = HashSet<String>(items.size * 2)
        return items.map { item ->
            val base = "${item.role}:" + (item.key ?: item.id ?: item.ids.firstOrNull() ?: "${item.ts}:${item.text.hashCode()}")
            var k = base; var n = 1
            while (!used.add(k)) k = "$base#${++n}"
            k
        }
    }

    /**
     * What the chat's list draws, worked out once from one copy of the items (2026-12-11, after the 0.22.3 crash): its
     * count, keys and "read up to here" index always agree, because the lazy list asks for keys outside composition.
     */
    class Rows(items: List<HistoryItem>, readUpTo: Long) {
        /** Its own copy: given the live list itself, it still never changes under the lazy list. */
        val items: List<HistoryItem> = items.toList()
        val keys: List<String> = keys(items)
        val unreadAt: Int = firstUnread(items, readUpTo)
        val size: Int get() = items.size
    }

    /** The index of the list's last row ([working]: the "Working…" row below the items); never below 0. */
    fun bottomIndex(size: Int, working: Boolean): Int = (size - 1 + if (working) 1 else 0).coerceAtLeast(0)

    private fun instant(ts: String): Instant? = runCatching { Instant.parse(ts) }.getOrNull()
    private fun day(ts: String, zone: ZoneId): LocalDate? = instant(ts)?.atZone(zone)?.toLocalDate()

    /** "Today", "Yesterday", "Tue, Dec 8", or with the year when it isn't this one; null for no time. */
    fun dayLabel(ts: String, now: Instant, zone: ZoneId, locale: Locale = Locale.getDefault()): String? {
        val d = day(ts, zone) ?: return null
        val today = now.atZone(zone).toLocalDate()
        return when {
            d == today -> "Today"
            d == today.minusDays(1) -> "Yesterday"
            d.year == today.year -> d.format(DateTimeFormatter.ofPattern("EEE, MMM d", locale))
            else -> d.format(DateTimeFormatter.ofPattern("EEE, MMM d, yyyy", locale))
        }
    }

    /** Item [i] is the first of its day (gets a divider above it). Items without a time never start one. */
    fun startsDay(items: List<HistoryItem>, i: Int, zone: ZoneId): Boolean {
        val d = day(items[i].ts, zone) ?: return false
        val before = (i - 1 downTo 0).firstNotNullOfOrNull { day(items[it].ts, zone) }
        return before != d
    }

    /** The time an item was said, small: "9:05 AM" (or "09:05" on a 24-hour phone); "" for no time. */
    fun timeLabel(ts: String, zone: ZoneId, locale: Locale = Locale.getDefault(), h24: Boolean = false): String =
        instant(ts)?.atZone(zone)?.format(DateTimeFormatter.ofPattern(if (h24) "HH:mm" else "h:mm a", locale)) ?: ""
}
