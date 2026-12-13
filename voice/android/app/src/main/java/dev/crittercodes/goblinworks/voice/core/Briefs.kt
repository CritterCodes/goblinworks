package dev.crittercodes.goblinworks.voice.core

import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * Bolin's briefs on his tab (DECISIONS 76, 2026-12-13): each kept in full and dated, newest first; the newest unopened
 * pinned at the top of Today until opened; opened on one phone, opened on all. Kept out of the screen code to be tested.
 */
object Briefs {
    /** [have] and [more] by id ([more] wins, but one opened stays opened), newest first. */
    fun merge(have: List<Protocol.Brief>, more: List<Protocol.Brief>): List<Protocol.Brief> {
        val was = have.associateBy { it.id }
        val next = have.associateBy { it.id } + more.associate { b -> b.id to b.copy(opened = b.opened || was[b.id]?.opened == true) }
        return next.values.sortedByDescending { instant(it) }
    }

    /** [list] with brief [id] opened. */
    fun markOpened(list: List<Protocol.Brief>, id: String): List<Protocol.Brief> =
        if (list.none { it.id == id && !it.opened }) list else list.map { if (it.id == id) it.copy(opened = true) else it }

    /** The card at the top of Today: the newest brief not yet opened, or null. */
    fun pinned(list: List<Protocol.Brief>): Protocol.Brief? = list.filter { !it.opened }.maxByOrNull { instant(it) }

    /** "Morning brief", "Evening brief", "Brief". */
    fun name(kind: String): String = when (kind) {
        "morning" -> "Morning brief"
        "evening" -> "Evening brief"
        else -> "Brief"
    }

    /** "Morning brief · Sat Dec 13, 8:00 AM", in [zone]. */
    fun title(b: Protocol.Brief, zone: ZoneId = ZoneId.systemDefault()): String =
        "${name(b.kind)} · ${DateTimeFormatter.ofPattern("EEE MMM d, h:mm a", Locale.US).format(instant(b).atZone(zone))}"

    private fun instant(b: Protocol.Brief): Instant = runCatching { Instant.parse(b.at) }.getOrDefault(Instant.EPOCH)
}
