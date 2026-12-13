package dev.crittercodes.goblinworks.voice.core

import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * Bolin's day on his tab (DECISIONS 74, 2026-12-13): what passed through the hub for him and what he noted himself
 * (note_day), today's, newest first, one line each, tapped to read the rest. Kept out of the screen code to be tested.
 */
object ChiefDay {
    /** [have] and [more] by id ([more] wins), newest first. */
    fun merge(have: List<Protocol.DayEntry>, more: List<Protocol.DayEntry>): List<Protocol.DayEntry> =
        (have.associateBy { it.id } + more.associateBy { it.id }).values.sortedByDescending { instant(it) }

    /** This phone's midnight today, in ms: where "Today" starts. */
    fun midnight(now: Instant, zone: ZoneId = ZoneId.systemDefault()): Long =
        now.atZone(zone).toLocalDate().atStartOfDay(zone).toInstant().toEpochMilli()

    /** Today's entries, newest first. */
    fun today(list: List<Protocol.DayEntry>, now: Instant, zone: ZoneId = ZoneId.systemDefault()): List<Protocol.DayEntry> {
        val from = midnight(now, zone)
        return list.filter { instant(it).toEpochMilli() >= from }.sortedByDescending { instant(it) }
    }

    /** What the row shows: the first line, after the session's name for what came from or went to one. */
    fun firstLine(e: Protocol.DayEntry): String {
        val line = e.text.lineSequence().map { it.trim() }.firstOrNull { it.isNotEmpty() } ?: ""
        return if (e.session != null && e.kind in setOf("tell", "alert", "ask", "nudge", "proposal")) "${e.session}: $line" else line
    }

    /** A first line longer than this is likely cut off on the row (the row also opens when it is seen cut off). */
    const val LONG_LINE = 80

    /** More than the row shows: a second line, or a long first one. The row can be tapped open. */
    fun hasMore(e: Protocol.DayEntry): Boolean = e.text.trim().contains('\n') || firstLine(e).length > LONG_LINE

    /** "6:05 PM", in [zone]. */
    fun time(e: Protocol.DayEntry, zone: ZoneId = ZoneId.systemDefault()): String =
        DateTimeFormatter.ofPattern("h:mm a", Locale.US).format(instant(e).atZone(zone))

    /** A few words for the kind, beside its icon (and for TalkBack). */
    fun label(kind: String): String = when (kind) {
        "alert" -> "Alert"
        "tell" -> "A session told him"
        "ask" -> "Asked a session"
        "nudge" -> "Asked a small request"
        "proposal" -> "Proposed to you"
        "outcome" -> "Your answer"
        "reply" -> "Told you"
        "brief" -> "Brief"
        "looked" -> "Looked into"
        "quiet" -> "Stayed quiet"
        "built" -> "Built"
        else -> "Note"
    }

    private fun instant(e: Protocol.DayEntry): Instant = runCatching { Instant.parse(e.at) }.getOrDefault(Instant.EPOCH)
}
