package dev.crittercodes.goblinworks.voice.core

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.TextStyle
import java.util.Locale
import kotlin.math.floor
import kotlin.math.roundToLong

/**
 * The words of the dashboard's "Claude usage" card (2026-12-11): percentages, reset countdowns, the pace warning, the
 * data's age, an account's trouble (its login, a failed reading) and Claude Swap's auto-switch point.
 */
object Usage {
    private fun instant(iso: String?): Instant? = try { iso?.let { Instant.parse(it) } } catch (_: Exception) { null }

    /** A reading older than this is shown in amber: Claude Swap reads every few minutes, so something is wrong. */
    const val OLD_SECONDS = 15 * 60L
    /** A login running out within this is said (amber; red inside a day). */
    private const val LOGIN_WARN_MS = 3 * 24 * 3600_000L

    /**
     * "42%". Never "100%" for a window not yet full (99.6 → "99%"), never "0%" for some use ("<1%"); "–" for none.
     * Locale-free digits.
     */
    fun pct(v: Double?): String = when {
        v == null || v.isNaN() -> "–"
        v > 0 && v < 1 -> "<1%"
        v >= 99 && v < 100 -> "${floor(v).toLong()}%"
        else -> "${v.roundToLong()}%"
    }

    /** "2d 23h", "1h 5m", "45m", "<1m"; "now" once it has passed; null when there is no reset time. */
    fun countdown(resetsAt: String?, nowMs: Long): String? {
        val t = instant(resetsAt) ?: return null
        val ms = t.toEpochMilli() - nowMs
        if (ms <= 0) return "now"
        val min = ms / 60_000
        if (min == 0L) return "<1m"
        val d = min / 1440; val h = (min % 1440) / 60; val m = min % 60
        return when { d > 0 -> "${d}d ${h}h"; h > 0 -> "${h}h ${m}m"; else -> "${m}m" }
    }

    /** Whether a window's reset time has passed: its percentage is from before the reset, so no longer true. */
    fun hasReset(w: Protocol.UsageWindow?, nowMs: Long): Boolean = instant(w?.resetsAt)?.let { it.toEpochMilli() <= nowMs } ?: false

    /** The words under a bar: "resets in 40m", or "reset since this reading" once it has. */
    fun resetWords(w: Protocol.UsageWindow, nowMs: Long): String? =
        if (hasReset(w, nowMs)) "reset since this reading" else countdown(w.resetsAt, nowMs)?.let { "resets in $it" }

    /** "At this pace runs out Sun 4pm": shown in amber, in red when it is less than a day away. */
    data class Warning(val text: String, val urgent: Boolean)

    /** Only when the week will not last at this pace (Claude Swap's own projection), and not once it has reset. */
    fun paceWarning(w: Protocol.UsageWindow?, nowMs: Long, zone: ZoneId = ZoneId.systemDefault()): Warning? {
        if (w == null || w.willLastToReset != false || hasReset(w, nowMs)) return null
        val out = instant(w.projectedExhaustionAt) ?: return null
        if (out.toEpochMilli() <= nowMs) return Warning("At this pace runs out any minute", true)
        return Warning("At this pace runs out ${whenAt(out, nowMs, zone)}", out.toEpochMilli() - nowMs < 24 * 3600_000L)
    }

    /** "today 7:30pm", "tomorrow 9am", "Sun 4pm". */
    private fun whenAt(t: Instant, nowMs: Long, zone: ZoneId): String {
        val at = t.atZone(zone)
        val today = Instant.ofEpochMilli(nowMs).atZone(zone).toLocalDate()
        val day = when (at.toLocalDate()) {
            today -> "today"
            today.plusDays(1) -> "tomorrow"
            else -> at.dayOfWeek.getDisplayName(TextStyle.SHORT, Locale.US)
        }
        val h12 = if (at.hour % 12 == 0) 12 else at.hour % 12
        val clock = (if (at.minute == 0) "$h12" else "$h12:${"%02d".format(Locale.US, at.minute)}") + if (at.hour < 12) "am" else "pm"
        return "$day $clock"
    }

    /** How old the reading is, in words. */
    fun age(seconds: Long?): String? = when {
        seconds == null -> null
        seconds < 60 -> "just now"
        seconds < 3600 -> "${seconds / 60} min ago"
        seconds < 48 * 3600 -> "${seconds / 3600} h ago"
        else -> "${seconds / 86400} days ago"
    }

    /** Something about an account to say under its name: [urgent] in red (he must act), else amber. */
    data class Note(val text: String, val urgent: Boolean)

    /**
     * What is wrong with an account, plainly: Claude Swap's reading status (with the last reading kept, or none), then
     * its login running out. Null when all is well.
     */
    fun trouble(a: Protocol.UsageAccount, nowMs: Long, zone: ZoneId = ZoneId.systemDefault()): Note? {
        val kept = if (a.fiveHour != null || a.sevenDay != null) "; showing the last reading" else ""
        val login = "claude-swap login ${a.number ?: ""}".trim()
        when (a.status) {
            null, "ok" -> if (a.stale) return Note("Could not read usage$kept", false)
            "relogin_required" -> return Note("Signed out: run $login$kept", true)
            "token_expired" -> return Note("Login refreshing, retried by itself$kept", false)
            "api_key" -> return Note("API key: no plan limits", false)
            "no_credentials" -> return Note("No login stored: run $login", true)
            "foreign_credential" -> return Note("Signed in as another account; a switch fixes it$kept", false)
            "keychain_unavailable" -> return Note("Login store locked$kept", false)
            else -> return Note("Could not read usage$kept", false)
        }
        val exp = instant(a.loginExpiresAt) ?: return null
        val left = exp.toEpochMilli() - nowMs
        return when {
            left <= 0 -> Note("Login expired: run $login", true)
            left < LOGIN_WARN_MS -> Note("Login expires ${whenAt(exp, nowMs, zone)}: run $login", left < 24 * 3600_000L)
            else -> null
        }
    }

    /** "Auto-switches away at 90%" (with the weekly line when it differs); "Out of auto-switch rotation" when held out. */
    fun switchHint(a: Protocol.UsageAccount, s: Protocol.AutoSwitch?): String? {
        if (a.disabled) return "Out of auto-switch rotation"
        val at = a.threshold ?: s?.threshold ?: return null
        val weekly = s?.weeklyThreshold?.takeIf { it != at }
        return "Auto-switches away at ${pct(at)}" + (weekly?.let { " (weekly ${pct(it)})" } ?: "")
    }

    /** The "today" bar's label: "Today", or the hub's day when it is not this phone's (an older hub cuts at its own). */
    fun todayLabel(hubDay: String?, nowMs: Long, zone: ZoneId = ZoneId.systemDefault()): String {
        val mine = Instant.ofEpochMilli(nowMs).atZone(zone).toLocalDate()
        val theirs = try { hubDay?.let { LocalDate.parse(it) } } catch (_: Exception) { null }
        return if (theirs == null || theirs == mine) "Today" else theirs.dayOfWeek.getDisplayName(TextStyle.SHORT, Locale.US) + " (hub's day)"
    }
}
