package dev.crittercodes.goblinworks.voice.core

import java.time.Duration
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * The Projects tab and Bolin's place (DECISIONS 64, GOAL-CHIEF-OF-STAFF.md): every project with its sessions, and a line
 * for each saying what it is doing now, from what the app already knows (the hub's sessions list and the last answer).
 * Kept out of the screen code so it can be tested.
 */
object Overview {
    /** Sessions by project (folder), in the order the hub lists them, as the sidebar groups them; never the chief. */
    fun groups(sessions: List<Protocol.Session>, chief: String?): List<Pair<String, List<Protocol.Session>>> =
        sessions.filter { it.name != chief }.groupBy { it.dir }.toList()

    /** The sessions list without the chief (an older hub, or one that lists him anyway: he has his own tab). */
    fun withoutChief(sessions: List<Protocol.Session>, chief: String?): List<Protocol.Session> =
        if (chief == null) sessions else sessions.filter { it.name != chief }

    /**
     * What a session is doing now, in a few words: a prompt waiting for him first, then not running, then what its
     * hooks say while it works, then its last answer (and when); else when it was last heard from, or "Idle".
     */
    fun nowLine(s: Protocol.Session, lastAnswer: String?, lastAnswerTs: String?, startedAtMs: Long?, now: Instant): String {
        val pr = s.prompt
        return when {
            pr != null && pr.kind == "approval" -> "Waiting for your OK" + (pr.tool?.let { ": $it" } ?: "")
            pr != null -> "Asking you a question"
            !s.connected -> ChatText.sessionLine(false, startedAtMs, now.toEpochMilli()) ?: "Session not running"
            s.working -> (ChatText.doing(s.activity) ?: if (s.activity == "compacting") "Compacting its memory" else "Working") + "…"
            lastAnswer != null && lastAnswer.isNotBlank() ->
                firstLine(lastAnswer) + (ago(lastAnswerTs, now)?.let { " · $it" } ?: "")
            else -> ago(lastAnswerTs, now)?.let { "Last message $it" } ?: "Idle"
        }
    }

    /** The first line of an answer, without markdown's marks at its start. */
    fun firstLine(text: String): String =
        text.lineSequence().map { it.trim().trimStart('#', '>', '-', '*', ' ') }.firstOrNull { it.isNotEmpty() } ?: ""

    /** "just now", "5 min ago", "3 h ago", "2 days ago"; null for no time or one that can't be read. */
    fun ago(ts: String?, now: Instant): String? {
        val then = ts?.let { runCatching { Instant.parse(it) }.getOrNull() } ?: return null
        val d = Duration.between(then, now)
        return when {
            d.toMinutes() < 1 -> "just now"
            d.toMinutes() < 60 -> "${d.toMinutes()} min ago"
            d.toHours() < 24 -> "${d.toHours()} h ago"
            d.toDays() == 1L -> "1 day ago"
            else -> "${d.toDays()} days ago"
        }
    }

    /**
     * How an answer is said: [ANSWER], in full as the answer he waits for (the turn machine's Cue.ANSWER: it ends his
     * turn, a barge drops it); [ASIDE], in full but as another session's line (Cue.OTHER_SESSION: held over a barge,
     * never touching the turn); [CUE], "<session> has an answer." (double tap to hear it).
     */
    enum class Voice { ANSWER, ASIDE, CUE }

    /**
     * The active session's answers are the answer. Bolin's are said in full whichever tab is open (he speaks only when it
     * is worth the owner's attention, 2026-12-12; no double tap reaches him, he is never active), but as the answer only
     * when he waits on Bolin: it replies to words he typed to him, outside a call (in a call the turn is the active
     * session's, and Bolin's line must not end it). Every other session's: the cue.
     */
    fun voiceFor(session: String?, active: String?, chief: String?, repliesToHim: Boolean = false, inCall: Boolean = false): Voice = when {
        chief != null && session == chief -> if (repliesToHim && !inCall) Voice.ANSWER else Voice.ASIDE
        session == null || session == active -> Voice.ANSWER
        else -> Voice.CUE
    }

    /** Where a search result opens: Bolin's tab, the active session's chat, or another session's chat to read. */
    enum class Opens { CHIEF, ACTIVE, READ }

    fun searchOpens(session: String, active: String?, chief: String?): Opens = when {
        chief != null && session == chief -> Opens.CHIEF
        session == active -> Opens.ACTIVE
        else -> Opens.READ
    }

    /**
     * Bolin's header line. Away: "Offline" (and when he last answered). His hooks reporting (DECISIONS 74): "Thinking…",
     * his step in plain words ("Running tests…"), or "Idle since 6:05 PM". Nothing reported (an older hub, or not since
     * the hub started): connected, and when he last answered.
     */
    fun chiefLine(c: Protocol.Chief, now: Instant, zone: ZoneId = ZoneId.systemDefault()): String = when {
        !c.connected -> "Offline" + (ago(c.lastActivity, now)?.let { " · active $it" } ?: "")
        c.state == "thinking" -> (ChatText.doing(c.activity) ?: when (c.activity) {
            "compacting" -> "Compacting his memory"; "working" -> "Working"; else -> "Thinking" }) + "…"
        c.state == "idle" -> since(c.activityAt, now, zone)?.let { "Idle since $it" } ?: "Idle"
        else -> "Connected" + (ago(c.lastActivity, now)?.let { " · active $it" } ?: "")
    }

    /** "6:05 PM" today, "Dec 11, 6:05 PM" another day (in [zone]); null for no time. */
    fun since(ts: String?, now: Instant, zone: ZoneId): String? {
        val then = ts?.let { runCatching { Instant.parse(it) }.getOrNull() } ?: return null
        val t = then.atZone(zone)
        val clock = DateTimeFormatter.ofPattern("h:mm a", Locale.US).format(t)
        return if (t.toLocalDate() == now.atZone(zone).toLocalDate()) clock else DateTimeFormatter.ofPattern("MMM d", Locale.US).format(t) + ", " + clock
    }
}
