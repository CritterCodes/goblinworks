package dev.crittercodes.goblinworks.voice.core

import dev.crittercodes.goblinworks.voice.core.Protocol.HistoryItem
import dev.crittercodes.goblinworks.voice.core.Protocol.Message
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/** The chat's thread: Claude's record of the conversation, then what the hub has that the record doesn't show yet. */
object Chat {
    /** How many of the record's latest Claude items an answer without an id is looked for in. */
    private const val RECENT = 10

    private fun flat(s: String) = s.replace(Regex("\\s+"), " ").trim()

    /** His message the record never got, this long before its latest item, is taken as lost and not shown. */
    private const val LOST_AFTER_MS = 10 * 60_000L

    /**
     * [history] (from the transcript) with the hub's messages of [session] that it doesn't hold yet, each slotted in
     * by its time. Matched by id: his message by its message id, Claude's answer by its source (a row uuid or a
     * reply's tool-use id); only an answer without a source is matched by text (part of one of the record's latest
     * Claude items). Hub messages from before the record's first item are left out (its window has moved past them),
     * and so is his message more than 10 minutes older than the record's latest item (it never arrived).
     */
    fun merge(history: List<HistoryItem>, hub: Collection<Message>, session: String): List<HistoryItem> {
        val youIds = history.mapNotNullTo(HashSet()) { it.id }
        val claudeIds = history.flatMapTo(HashSet()) { it.ids }
        val recent = history.filter { it.role == "claude" }.takeLast(RECENT).map { flat(it.text) }
        val oldest = history.firstOrNull()?.ts?.takeIf { it.isNotEmpty() }
        val newest = history.lastOrNull { it.ts.isNotEmpty() }?.ts?.let(::instant)
        val live = hub.asSequence()
            .filter { it.session == session && (it.from == "you" || it.fromClaude) }
            .filter { oldest == null || it.ts.isEmpty() || it.ts >= oldest }
            .sortedBy { it.seq }
            .filter { m ->
                if (m.from == "you") (m.id == null || m.id !in youIds) &&
                    !(newest != null && (instant(m.ts)?.let { newest.toEpochMilli() - it.toEpochMilli() > LOST_AFTER_MS } ?: false))
                else {
                    val text = flat(m.text.ifBlank { m.speak })
                    text.isNotEmpty() && if (m.src != null) m.src !in claudeIds else recent.none { text in it }
                }
            }
            .map { HistoryItem(if (it.from == "you") "you" else "claude", it.text.ifBlank { it.speak }, it.ts, it.from == "you", it.images, id = it.id) }
            .filter { it.role == "claude" || it.images.isNotEmpty() || it.text.isNotBlank() }
            .toList()
        // Slot each in before the first record item that is later than it (no time: at the end).
        val out = ArrayList<HistoryItem>(history.size + live.size)
        var h = 0
        for (item in live) {
            val t = instant(item.ts)
            if (t != null) while (h < history.size && (instant(history[h].ts)?.let { !it.isAfter(t) } ?: true)) out.add(history[h++])
            else while (h < history.size) out.add(history[h++])
            out.add(item)
        }
        while (h < history.size) out.add(history[h++])
        return out
    }

    /** The same item seen twice (two pages that overlap): by his message id, or any of Claude's row/reply ids. */
    private fun sameItem(a: HistoryItem, b: HistoryItem) =
        a.role == b.role && ((a.id != null && a.id == b.id) || a.ids.any { it in b.ids })

    /**
     * "Load earlier": [page] (items before the oldest shown) goes above [history]; an item already there, by its ids, or
     * not older than the oldest shown, is left out.
     */
    fun withEarlier(history: List<HistoryItem>, page: List<HistoryItem>): List<HistoryItem> {
        val oldest = history.firstOrNull()?.ts?.takeIf { it.isNotEmpty() }
        val add = page.filter { p -> (oldest == null || (p.ts.isNotEmpty() && p.ts < oldest)) && history.none { sameItem(it, p) } }
        return add + history
    }

    /**
     * The latest page, read again: it replaces what [history] held of that stretch; older items he loaded ("load
     * earlier") stay above it, less any the new page holds too.
     */
    fun withLatest(history: List<HistoryItem>, latest: List<HistoryItem>): List<HistoryItem> {
        val first = latest.firstOrNull()?.ts?.takeIf { it.isNotEmpty() } ?: return latest
        val older = history.takeWhile { it.ts.isNotEmpty() && it.ts < first }.filter { h -> latest.none { sameItem(it, h) } }
        return older + latest
    }

    /** A key per item for the list, from its ids when it has them; a repeat gets a number, so keys never clash. */
    fun keys(items: List<HistoryItem>): List<String> {
        val seen = HashMap<String, Int>()
        return items.map { item ->
            val base = "${item.role}:" + (item.id ?: item.ids.firstOrNull() ?: "${item.ts}:${item.text.hashCode()}")
            val n = seen.merge(base, 1, Int::plus)!!
            if (n == 1) base else "$base#$n"
        }
    }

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
