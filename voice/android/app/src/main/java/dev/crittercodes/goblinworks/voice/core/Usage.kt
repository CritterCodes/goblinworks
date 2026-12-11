package dev.crittercodes.goblinworks.voice.core

import java.time.Instant
import java.time.ZoneId
import java.time.format.TextStyle
import java.util.Locale

/** The words of the dashboard's "Claude usage" card (2026-12-11): reset countdowns, the pace warning, the data's age. */
object Usage {
    private fun instant(iso: String?): Instant? = try { iso?.let { Instant.parse(it) } } catch (_: Exception) { null }

    /** "2d 23h", "1h 5m", "45m", "now"; null when there is no reset time. */
    fun countdown(resetsAt: String?, nowMs: Long): String? {
        val t = instant(resetsAt) ?: return null
        val min = (t.toEpochMilli() - nowMs) / 60_000
        if (min <= 0) return "now"
        val d = min / 1440; val h = (min % 1440) / 60; val m = min % 60
        return when { d > 0 -> "${d}d ${h}h"; h > 0 -> "${h}h ${m}m"; else -> "${m}m" }
    }

    /** "At this pace runs out Sun 4pm": shown in amber, in red when it is less than a day away. */
    data class Warning(val text: String, val urgent: Boolean)

    /** Only when the week will not last at this pace (Claude Swap's own projection). */
    fun paceWarning(w: Protocol.UsageWindow?, nowMs: Long, zone: ZoneId = ZoneId.systemDefault()): Warning? {
        if (w == null || w.willLastToReset != false) return null
        val out = instant(w.projectedExhaustionAt) ?: return null
        val at = out.atZone(zone)
        val today = Instant.ofEpochMilli(nowMs).atZone(zone).toLocalDate()
        val day = when (at.toLocalDate()) {
            today -> "today"
            today.plusDays(1) -> "tomorrow"
            else -> at.dayOfWeek.getDisplayName(TextStyle.SHORT, Locale.US)
        }
        val h12 = if (at.hour % 12 == 0) 12 else at.hour % 12
        val clock = (if (at.minute == 0) "$h12" else "$h12:${"%02d".format(at.minute)}") + if (at.hour < 12) "am" else "pm"
        return Warning("At this pace runs out $day $clock", out.toEpochMilli() - nowMs < 24 * 3600_000L)
    }

    /** How old the reading is, in words. */
    fun age(seconds: Long?): String? = when {
        seconds == null -> null
        seconds < 60 -> "just now"
        seconds < 3600 -> "${seconds / 60} min ago"
        else -> "${seconds / 3600} h ago"
    }
}
