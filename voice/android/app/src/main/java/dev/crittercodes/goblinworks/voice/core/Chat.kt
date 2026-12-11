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

    /**
     * [history] (from the transcript) followed by the hub's messages of [session] that it doesn't hold yet. Matched by
     * id: his message by its message id, Claude's answer by its source (a row uuid or a reply's tool-use id); an answer
     * without a known source is left out if its text is part of one of the record's latest Claude items. Hub messages
     * from before the record's first item are left out (the record's window has moved past them).
     */
    fun merge(history: List<HistoryItem>, hub: Collection<Message>, session: String): List<HistoryItem> {
        val youIds = history.mapNotNullTo(HashSet()) { it.id }
        val claudeIds = history.flatMapTo(HashSet()) { it.ids }
        val recent = history.filter { it.role == "claude" }.takeLast(RECENT).map { flat(it.text) }
        val oldest = history.firstOrNull()?.ts?.takeIf { it.isNotEmpty() }
        val live = hub.asSequence()
            .filter { it.session == session && (it.from == "you" || it.fromClaude) }
            .filter { oldest == null || it.ts.isEmpty() || it.ts >= oldest }
            .sortedBy { it.seq }
            .filter { m ->
                if (m.from == "you") m.id == null || m.id !in youIds
                else {
                    val text = flat(m.text.ifBlank { m.speak })
                    (m.src == null || m.src !in claudeIds) && text.isNotEmpty() && recent.none { text in it }
                }
            }
            .map { HistoryItem(if (it.from == "you") "you" else "claude", it.text.ifBlank { it.speak }, it.ts, it.from == "you", it.images, id = it.id) }
            .filter { it.role == "claude" || it.images.isNotEmpty() || it.text.isNotBlank() }
            .toList()
        return history + live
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
