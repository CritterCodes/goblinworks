package dev.crittercodes.goblinworks.voice.core

import org.json.JSONArray
import org.json.JSONObject

/** The hub's wire protocol (see voice/server/src/protocol.mjs). */
object Protocol {
    data class Message(
        val seq: Long,
        val from: String,
        val text: String,
        val speak: String,
        val replyTo: String?,
        val unprompted: Boolean,
        val ts: String,
        /** Which voice session it came from (null: a script's notice). */
        val session: String? = null,
        /** Pictures sent with it, as addresses on the hub (/upload/<session>/<file>). */
        val images: List<String> = emptyList(),
        /** The owner's message id (what he said), as the transcript also records it. */
        val id: String? = null,
        /** Where Claude's answer is in the transcript (a row uuid or the reply's tool-use id), to match the history. */
        val src: String? = null,
        /** In a call: a block spoken as Claude wrote it, mid-turn (more may follow; the turn's end opens the mic). */
        val live: Boolean = false,
        /** Its words were already heard as Claude wrote them: shown, not spoken again. */
        val said: Boolean = false,
    ) {
        val fromClaude: Boolean get() = from == "claude" || from == "notice"
    }

    data class Session(val name: String, val dir: String, val working: Boolean, val connected: Boolean, val rcUrl: String?,
                       /** What it's doing, from its hooks (coding, testing, needs_approval …), for Bolin. */
                       val activity: String? = null,
                       /** A permission prompt or one of Claude's questions waiting for his buttons (DECISIONS 56). */
                       val prompt: Prompt? = null)
    /**
     * A permission prompt (kind "approval": the tool and what it will do) or a question of Claude's (kind "question",
     * with its options when one can be picked from here). Answered with [answer], never by voice.
     */
    data class Prompt(val id: String, val kind: String, val tool: String?, val detail: String?, val question: String?, val options: List<String>)
    /**
     * Bolin's proposal (DECISIONS 66): a message for [session] that waits for the owner's OK. Shown with the prompts and
     * answered with the same [answer] frame (Approve / Deny); only on Approve does the session get it, as his word.
     */
    data class Proposal(val id: String, val from: String, val session: String, val text: String, val why: String?)
    data class Project(val dir: String, val conversations: Int, val lastActive: String)
    /** One item of a session's real conversation: role "you", "claude" or "note". */
    data class HistoryItem(
        val role: String, val text: String, val ts: String, val viaVoice: Boolean,
        /** Pictures sent through Goblinworks (hub addresses), and how many were pasted elsewhere (not shown). */
        val images: List<String> = emptyList(), val pasted: Int = 0,
        /** What he said: its message id. Claude's words: the transcript rows and reply calls they came from. */
        val id: String? = null, val ids: List<String> = emptyList(),
        /** From the hub's chat list (2026-12-11): its stable id, its place in the list, and a folded tool line's tools. */
        val key: String? = null, val seq: Long = 0, val tools: List<Tool> = emptyList(),
        /** His words that reached the session through Bolin's proposal, on his Approve (DECISIONS 66): "via Bolin". */
        val viaBolin: Boolean = false,
    )
    /** One tool call in a turn's folded line: its name and a few words of what it did. */
    data class Tool(val name: String, val detail: String?)
    /** A search result: an item of a session's list. */
    data class SearchHit(val session: String, val item: HistoryItem)
    data class Conversation(val id: String, val title: String, val lastPrompt: String, val lastActive: String, val sizeKb: Int)

    /** The Chief of Staff's session (GOAL-CHIEF-OF-STAFF.md): talked to with say frames addressed to [name]. */
    /**
     * His live line (DECISIONS 74), from his hooks on his machine: [state] "thinking" | "idle" (null: not reported since
     * the hub started, or an older hub), [activity] his current step (a session's words: "testing" …), [activityAt] when
     * either last changed (ISO).
     */
    data class Chief(val name: String, val connected: Boolean, val lastActivity: String?,
                     val state: String? = null, val activity: String? = null, val activityAt: String? = null)
    /**
     * His status for the Mind view (DECISIONS 95), from the hub's `chiefMind` frame: [state] working | codex | idle |
     * out of usage | codex-chat; times in ms ([since], a job's [CodexJob.started]: null when unknown; [receivedAt]: when
     * the hub got it, for staleness); [recent] the steps of the last 15 minutes, newest first.
     */
    data class Mind(val state: String, val since: Long?, val step: String, val codexJobs: List<CodexJob>, val idleMinutes: Int?,
                    val inProgress: Int?, val at: Long, val receivedAt: Long, val recent: List<MindStep>)
    data class CodexJob(val started: Long?, val what: String)
    data class MindStep(val at: Long, val step: String)
    /** One entry of Bolin's day (DECISIONS 74): [at] ISO; [kind] alert, tell, ask, nudge, proposal, outcome, reply, looked, quiet, built, other. */
    data class DayEntry(val id: String, val at: String, val kind: String, val text: String, val session: String?)
    /**
     * One of Bolin's briefs (DECISIONS 76), kept by the hub 30 days: [at] ISO; [kind] morning, evening or other; [spoken]
     * what the glasses said; [text] the whole brief, markdown (null in a list: fetched when opened); [opened] on any of
     * his phones.
     */
    data class Brief(val id: String, val at: String, val kind: String, val spoken: String, val text: String?, val opened: Boolean)

    data class Commit(val sha: String, val subject: String, val ts: String)

    /** A usage window (5-hour, weekly, or a model's own weekly limit), with the weekly pace when the hub has it. */
    data class UsageWindow(val pct: Double?, val resetsAt: String?, val name: String? = null,
                           val expectedPct: Double? = null, val aheadOfPace: Boolean? = null,
                           val projectedExhaustionAt: String? = null, val willLastToReset: Boolean? = null)
    data class UsageDay(val day: String, val pct: Double)
    /** One Claude account's usage (voice/server/src/usage.mjs): `today` is derived, the rise in its weekly pct. */
    data class UsageAccount(val number: Int?, val label: String, val plan: String?, val active: Boolean, val status: String?,
                            val stale: Boolean, val fiveHour: UsageWindow?, val sevenDay: UsageWindow?, val scoped: List<UsageWindow>,
                            val today: Double, val week: List<UsageDay>, val fetchedAt: String?, val ageSeconds: Long?,
                            /** When its login runs out (Claude Swap); held out of auto-switch; its own switch-away point. */
                            val loginExpiresAt: String? = null, val disabled: Boolean = false, val threshold: Double? = null)
    /** Claude Swap's auto-switch point: the 5-hour (and, unless [weeklyThreshold] is set, every) window's. */
    data class AutoSwitch(val threshold: Double, val weeklyThreshold: Double?)

    sealed interface Frame {
        data class Msg(val message: Message) : Frame
        data class Status(val thinking: Boolean) : Frame
        data class Ready(val lastSeq: Long, val thinking: Boolean) : Frame
        /** `id`: the say it answers; `final`: the hub will never take those words (no such session), so not sent again. */
        data class Error(val error: String, val id: String? = null, val final: Boolean = false,
                         /** A phone-only action refused: this connection has no phone key of its own (DECISIONS 80). */
                         val needsPhoneKey: Boolean = false) : Frame
        /** Whether this connection carries the phone's own key, sent one, and whether the one-tap upgrade would work (DECISIONS 80). */
        data class KeyState(val own: Boolean, val offered: Boolean, val canUpgrade: Boolean) : Frame
        /** The upgrade's answer: the new key (shown once, kept here), or [already]: this connection has one. */
        data class PhoneKey(val id: String?, val key: String?, val already: Boolean) : Frame
        /** This phone's key was removed on the hub (it unpaired). */
        data object Unpaired : Frame
        /** The hub's message log, named first after hello: a new name means the numbering started again. */
        data class Log(val id: String) : Frame
        data class Sessions(val list: List<Session>, val active: String?, val previous: String?, val lastAnswered: String?) : Frame
        /** The hub's own short spoken answer ("Switched to demo."), maybe with an answer to replay after it. */
        data class Announce(val said: String, val switchedTo: String?, val replaySeq: Long?, val conversation: Boolean? = null,
                            /** A prompt just opened in [promptSession] ("demo needs your OK."): said once, a tick when quiet. */
                            val prompt: Prompt? = null, val promptSession: String? = null,
                            /** Bolin asks the owner's OK ("Bolin asks your OK for demo."): said once, a tick when quiet. */
                            val proposal: Boolean = false) : Frame
        /** Bolin's proposals waiting for the owner's OK (DECISIONS 66), all of them: an empty list when none. */
        data class Proposals(val list: List<Proposal>) : Frame
        /** Bolin sent [session] a small request (nudge_session, DECISIONS 66): a quiet notification, never spoken. */
        data class Nudge(val id: String, val from: String, val session: String, val request: String) : Frame
        data class Projects(val list: List<Project>) : Frame
        data class Conversations(val dir: String, val list: List<Conversation>) : Frame
        /** A page of it: the latest, or (with `before`) the one older than that time; `more`: older items remain. */
        data class History(val session: String, val items: List<HistoryItem>, val before: String? = null, val more: Boolean = false,
                           /** The hub's chat list (2026-12-11): items carry key and seq; pages go by seq. */
                           val store: Boolean = false, val beforeSeq: Long? = null, val fromSeq: Long? = null) : Frame
        /** Items added or changed in a session's chat list, as they happen. */
        data class ChatItems(val session: String, val items: List<HistoryItem>) : Frame
        /** What a search found, newest first. */
        data class Search(val q: String, val results: List<SearchHit>) : Frame
        /** A project's dashboard facts (DECISIONS 27): its git state; more as the dev team is ported. */
        data class ProjectInfo(val dir: String, val git: Boolean, val branch: String?, val changes: Int, val commits: List<Commit>, val github: String?) : Frame
        /** A project made or brought in (DECISIONS 27); its session is started and active. */
        data class ProjectReady(val dir: String, val session: String?, val github: String?) : Frame
        /** Claude usage per account (2026-12-11); available false: the hub has no source, so the card hides. */
        /** `day`: the hub's "today" (cut in `zone`, the one the phone named); `autoSwitch`: Claude Swap's, when read. */
        data class Usage(val available: Boolean, val accounts: List<UsageAccount>, val zone: String? = null, val day: String? = null,
                         val autoSwitch: AutoSwitch? = null) : Frame
        /** The hub kept a crash report this phone sent (2026-12-11): its copy here can go. */
        data class CrashSaved(val id: String) : Frame
        /**
         * Bolin, the Chief of Staff (DECISIONS 64): his session's name, whether his Claude is connected, and when he last
         * did something (ISO time, or null). The hub leaves him out of the sessions list; [chief] null: the hub has none.
         */
        data class Chief(val chief: Protocol.Chief?) : Frame
        /** Bolin's day (DECISIONS 74): the answer to [chiefDay] (newest first), or one entry just written ([added]). */
        data class ChiefDay(val entries: List<DayEntry>, val added: Boolean) : Frame
        /** Bolin's status for the Mind view (DECISIONS 95): after hello and on each change; null: none yet, or no chief. */
        data class ChiefMind(val mind: Protocol.Mind?) : Frame
        /** Bolin's briefs (DECISIONS 76): the answer to [briefs] (newest first), or one just sent ([added]). */
        data class Briefs(val list: List<Brief>, val added: Boolean) : Frame
        /** A brief was opened on one of his phones: opened here too. */
        data class BriefOpened(val id: String) : Frame
        /** One brief in full (the answer to [brief]); null: the hub no longer keeps it. */
        data class BriefFull(val id: String, val brief: Brief?) : Frame
        /** The chief's project feeds (DECISIONS 87), all of them: after hello (empty: none, or no chief). */
        data class ChiefFeeds(val feeds: List<dev.crittercodes.goblinworks.voice.core.ChiefFeeds.Feed>) : Frame
        /** One feed changed ([feed]), or [removed] (its name) by the owner. */
        data class ChiefFeed(val feed: dev.crittercodes.goblinworks.voice.core.ChiefFeeds.Feed?, val removed: String?) : Frame
        /** Assets review (request 36): every set the chief sent, its title and how many wait for the owner's eye. */
        data class AssetSets(val sets: List<AssetsReview.SetInfo>) : Frame
    }

    private fun JSONObject.str(k: String): String? = if (isNull(k)) null else optString(k).ifEmpty { null }
    private fun JSONArray?.strings(): List<String> = if (this == null) emptyList() else (0 until length()).mapNotNull { optString(it).ifEmpty { null } }
    private fun <T> JSONArray?.items(f: (JSONObject) -> T?): List<T> =
        if (this == null) emptyList() else (0 until length()).mapNotNull { optJSONObject(it)?.let(f) }

    fun parse(raw: String): Frame? {
        val j = try { JSONObject(raw) } catch (_: Exception) { return null }
        return when (j.optString("type")) {
            "message" -> parseMessage(j)?.let { Frame.Msg(it) }
            "status" -> Frame.Status(j.optString("state") == "thinking")
            "ready" -> Frame.Ready(j.optLong("lastSeq", 0), j.optString("state") == "thinking")
            "error" -> Frame.Error(j.optString("error", "unknown error"), j.optString("id").ifEmpty { null }, j.optBoolean("final", false), j.optBoolean("needsPhoneKey", false))
            "keyState" -> Frame.KeyState(j.optBoolean("own", false), j.optBoolean("offered", false), j.optBoolean("canUpgrade", false))
            "phoneKey" -> Frame.PhoneKey(j.str("id"), j.str("key")?.takeIf { dev.crittercodes.goblinworks.voice.core.PhoneKey.valid(it) }, j.optBoolean("already", false))
            "unpaired" -> Frame.Unpaired
            "log" -> j.str("id")?.let { Frame.Log(it) }
            "sessions" -> Frame.Sessions(
                j.optJSONArray("list").items { s ->
                    val name = s.optString("name").ifEmpty { return@items null }
                    Session(name, s.optString("dir"), s.optString("state") == "thinking", s.optBoolean("connected"), s.str("rcUrl"), s.str("activity"),
                        parsePrompt(s.optJSONObject("prompt")))
                },
                j.str("active"), j.str("previous"), j.str("lastAnswered"),
            )
            "announce" -> {
                val said = j.optString("said").ifEmpty { return null }
                Frame.Announce(said, if (j.optString("kind") == "switched") j.str("session") else null,
                    if (j.isNull("replaySeq") || !j.has("replaySeq")) null else j.optLong("replaySeq"),
                    if (j.optString("kind") == "conversation") j.optBoolean("on") else null,
                    parsePrompt(j.optJSONObject("prompt")), if (j.has("prompt")) j.str("session") else null,
                    proposal = j.optString("kind") == "proposal")
            }
            "proposals" -> Frame.Proposals(j.optJSONArray("list").items { p ->
                val id = p.str("id") ?: return@items null
                val session = p.str("session") ?: return@items null
                Proposal(id, p.str("from") ?: "bolin", session, p.optString("text"), p.str("why"))
            })
            "nudge" -> {
                val id = j.str("id"); val session = j.str("session"); val request = j.str("request")
                if (id == null || session == null || request == null) null else Frame.Nudge(id, j.str("from") ?: "bolin", session, request)
            }
            "projects" -> Frame.Projects(j.optJSONArray("list").items { p ->
                Project(p.optString("dir").ifEmpty { return@items null }, p.optInt("conversations"), p.optString("lastActive"))
            })
            "conversations" -> Frame.Conversations(j.optString("dir"), j.optJSONArray("list").items { c ->
                Conversation(c.optString("id").ifEmpty { return@items null }, c.optString("title"), c.optString("lastPrompt"), c.optString("lastActive"), c.optInt("sizeKb"))
            })
            "history" -> Frame.History(j.optString("session"), j.optJSONArray("items").items(::historyItem), j.str("before"), j.optBoolean("more", false),
                j.optBoolean("store", false), j.optLong("beforeSeq", 0).takeIf { it > 0 }, j.optLong("fromSeq", 0).takeIf { it > 0 })
            "chat" -> Frame.ChatItems(j.optString("session"), j.optJSONArray("items").items(::historyItem))
            "search" -> Frame.Search(j.optString("q"), j.optJSONArray("results").items { r ->
                val session = r.str("session") ?: return@items null
                historyItem(r)?.let { SearchHit(session, it) }
            })
            "project" -> Frame.ProjectInfo(j.optString("dir"), j.optBoolean("git"), j.str("branch"), j.optInt("changes"),
                j.optJSONArray("commits").items { c -> Commit(c.optString("sha"), c.optString("subject"), c.optString("ts")) }, j.str("github"))
            "projectReady" -> Frame.ProjectReady(j.optString("dir"), j.str("session"), j.str("github"))
            "usage" -> Frame.Usage(j.optBoolean("available", false), j.optJSONArray("accounts").items(::usageAccount), j.str("zone"), j.str("day"),
                j.optJSONObject("autoSwitch")?.let { s -> s.num("threshold")?.let { AutoSwitch(it, s.num("weeklyThreshold")) } })
            "crashSaved" -> j.str("id")?.let { Frame.CrashSaved(it) }
            // No name: the hub has no chief (or he was taken away).
            "chief" -> Frame.Chief(j.str("name")?.let { Chief(it, j.optBoolean("connected", false), time(j, "lastActivity"),
                j.str("state"), j.str("activity"), time(j, "activityAt")) })
            "chiefDay" -> Frame.ChiefDay(j.optJSONArray("entries").items { e ->
                val id = e.str("id") ?: return@items null
                val at = time(e, "at") ?: return@items null
                DayEntry(id, at, e.str("kind") ?: "other", e.optString("text"), e.str("session"))
            }, j.optBoolean("added", false))
            "chiefMind" -> Frame.ChiefMind(j.optJSONObject("mind")?.let(::mind))
            "briefs" -> Frame.Briefs(j.optJSONArray("list").items(::brief), j.optBoolean("added", false))
            "brief" -> j.str("id")?.let { id -> Frame.BriefFull(id, j.optJSONObject("brief")?.let(::brief)) }
            "briefOpened" -> j.str("id")?.let { Frame.BriefOpened(it) }
            "assetSets" -> Frame.AssetSets(AssetsReview.parseSets(j.optJSONArray("sets")))
            "chiefFeeds" -> Frame.ChiefFeeds(ChiefFeeds.parseAll(j.optJSONArray("feeds")))
            "chiefFeed" -> if (j.optBoolean("removed", false)) j.str("name")?.let { Frame.ChiefFeed(null, it) }
                else ChiefFeeds.parse(j.optJSONObject("feed"))?.let { Frame.ChiefFeed(it, null) }
            else -> null
        }
    }

    private fun mind(m: JSONObject): Mind? {
        val state = m.str("state") ?: return null
        val receivedAt = m.ms("receivedAt") ?: return null
        return Mind(state, m.ms("since"), m.optString("step"),
            m.optJSONArray("codexJobs").items { c -> CodexJob(c.ms("started"), c.optString("what")) },
            m.ms("idleMinutes")?.toInt(), m.ms("inProgress")?.toInt(), m.ms("at") ?: receivedAt, receivedAt,
            m.optJSONArray("recent").items { r -> r.ms("at")?.let { at -> r.str("step")?.let { MindStep(at, it) } } })
    }

    /** A whole number (ms, minutes, a count), or null when absent or not a number. */
    private fun JSONObject.ms(k: String): Long? = if (!has(k) || isNull(k)) null else (opt(k) as? Number)?.toLong()

    private fun brief(b: JSONObject): Brief? {
        val id = b.str("id") ?: return null
        val at = time(b, "at") ?: return null
        return Brief(id, at, b.str("kind") ?: "other", b.optString("spoken"), b.str("text"), b.optBoolean("opened", false))
    }

    /** A time as the hub may send it: an ISO string, or milliseconds since 1970 (made ISO here). */
    private fun time(j: JSONObject, k: String): String? = when (val v = if (j.has(k) && !j.isNull(k)) j.opt(k) else null) {
        is Number -> java.time.Instant.ofEpochMilli(v.toLong()).toString()
        is String -> v.ifEmpty { null }
        else -> null
    }

    private fun JSONObject.num(k: String): Double? = if (!has(k) || isNull(k)) null else optDouble(k).takeIf { !it.isNaN() }
    private fun JSONObject.bool(k: String): Boolean? = if (!has(k) || isNull(k)) null else optBoolean(k)

    private fun usageWindow(w: JSONObject?): UsageWindow? = w?.let {
        UsageWindow(it.num("pct"), it.str("resetsAt"), it.str("name"), it.num("expectedPct"), it.bool("aheadOfPace"),
            it.str("projectedExhaustionAt"), it.bool("willLastToReset"))
    }

    private fun usageAccount(a: JSONObject): UsageAccount? {
        val label = a.str("label") ?: return null
        return UsageAccount(if (a.has("number") && !a.isNull("number")) a.optInt("number") else null, label, a.str("plan"),
            a.optBoolean("active"), a.str("status"), a.optBoolean("stale"), usageWindow(a.optJSONObject("fiveHour")),
            usageWindow(a.optJSONObject("sevenDay")), a.optJSONArray("scoped").items { usageWindow(it) },
            a.num("today") ?: 0.0, a.optJSONArray("week").items { d -> d.str("day")?.let { UsageDay(it, d.num("pct") ?: 0.0) } },
            a.str("fetchedAt"), if (a.has("ageSeconds") && !a.isNull("ageSeconds")) a.optLong("ageSeconds") else null,
            a.str("loginExpiresAt"), a.optBoolean("disabled"), a.num("threshold"))
    }

    private val ROLES = setOf("you", "claude", "note", "tools")

    /** One item of a session's conversation (role "tools": a turn's folded tool line, from the hub's chat list). */
    fun historyItem(h: JSONObject): HistoryItem? {
        val role = h.optString("role").takeIf { it in ROLES } ?: return null
        return HistoryItem(role, h.optString("text"), if (h.isNull("ts")) "" else h.optString("ts"), h.optString("via") == "voice",
            h.optJSONArray("images").strings(), h.optInt("pasted", 0), h.str("id"), h.optJSONArray("ids").strings(),
            h.str("key"), h.optLong("seq", 0), h.optJSONArray("tools").items { t -> t.str("name")?.let { Tool(it, t.str("detail")) } },
            viaBolin = h.optString("via") == "bolin")
    }

    fun parsePrompt(p: JSONObject?): Prompt? {
        if (p == null) return null
        val id = p.str("id") ?: return null
        val kind = p.optString("kind").takeIf { it == "approval" || it == "question" } ?: return null
        return Prompt(id, kind, p.str("tool"), p.str("detail"), p.str("question"), p.optJSONArray("options").strings())
    }

    fun parseMessage(j: JSONObject): Message? {
        val seq = j.optLong("seq", -1)
        val from = j.optString("from")
        if (seq < 0 || from.isEmpty()) return null
        val text = j.optString("text")
        val speak = j.optString("speak").ifEmpty { text }
        return Message(
            seq = seq,
            from = from,
            text = text.ifEmpty { speak },
            speak = speak,
            replyTo = j.str("replyTo"),
            unprompted = j.optBoolean("unprompted", false),
            ts = j.optString("ts"),
            session = j.str("session"),
            images = j.optJSONArray("images").strings(),
            id = j.str("id"),
            src = j.str("src"),
            live = j.optBoolean("live", false),
            said = j.optBoolean("said", false),
        )
    }

    /** The body of GET /messages (the backup check). */
    fun parseMessages(raw: String): List<Message> {
        val arr = try { JSONObject(raw).optJSONArray("messages") } catch (_: Exception) { null } ?: return emptyList()
        return (0 until arr.length()).mapNotNull { arr.optJSONObject(it)?.let(::parseMessage) }
    }

    /** The message log's name in the body of GET /messages (null from an older hub). */
    fun parseLog(raw: String): String? = try { JSONObject(raw).str("log") } catch (_: Exception) { null }

    private fun frame(type: String, vararg kv: Pair<String, Any?>) =
        JSONObject().put("type", type).apply { for ((k, v) in kv) if (v != null) put(k, v) }.toString()

    fun hello(since: Long, log: String? = null) = frame("hello", "since" to since, "log" to log)
    /** A new id for his words ("s-…"; never "p-", the hub's proposals', review 2026-12-12). */
    fun sayId() = "s-" + java.util.UUID.randomUUID().toString().take(8)
    /** `typed`: written in the app, so the hub never reads it as a voice command ("back" typed is for Claude). */
    /** `session`: the one it is for (a reply from a notification); none: the hub's active session. */
    fun say(id: String, text: String, typed: Boolean = false, session: String? = null) =
        frame("say", "id" to id, "text" to text, "typed" to (if (typed) true else null), "session" to session)
    /** Stop the session's current turn (the hub presses Escape in its pane). */
    fun interrupt(session: String) = frame("interrupt", "session" to session)
    /** A call started / ended here: in a call the hub tells the session, and speaks each block as Claude writes it. */
    fun call(on: Boolean) = frame("call", "on" to on)
    /** In a call he started talking over Claude (`on`), or it was nothing (no words came): the hub mutes the old turn. */
    fun barge(session: String?, on: Boolean) = frame("barge", "session" to session, "on" to on)
    /** A prompt's button: "approve", "deny", or an option's number ("1"…), sent as a number. Never from his voice. */
    fun answer(session: String, id: String, choice: String) =
        frame("answer", "session" to session, "id" to id, "choice" to (choice.toIntOrNull() ?: choice))
    fun switchTo(session: String) = frame("switch", "session" to session)
    /** The one-tap upgrade (DECISIONS 80): a key of this phone's own, given only while the hub holds none. */
    fun phoneKeyAsk(label: String) = frame("phoneKey?", "label" to label)
    /** Unpairing: the hub removes this phone's key. */
    fun unpair() = frame("unpair")
    fun jump() = frame("jump")
    fun back() = frame("back")
    fun create(name: String, dir: String, from: String?) = frame("create", "name" to name, "dir" to dir, "from" to from)
    fun remove(session: String) = frame("remove", "session" to session)
    fun projects() = frame("projects")
    fun project(dir: String) = frame("project", "dir" to dir)
    fun newProject(name: String, github: Boolean) = frame("newProject", "name" to name, "github" to github)
    fun importRepo(url: String) = frame("importRepo", "url" to url)
    fun conversations(dir: String) = frame("conversations", "dir" to dir)
    fun history(session: String, before: String? = null, limit: Int? = null, beforeSeq: Long? = null, fromSeq: Long? = null) =
        frame("history", "session" to session, "before" to before, "limit" to limit, "beforeSeq" to beforeSeq, "fromSeq" to fromSeq)
    /** Items holding all of [q]'s words, in every session (or one). */
    fun search(q: String, session: String? = null) = frame("search", "q" to q, "session" to session)
    /** Claude usage now (the hub reads it afresh at most once a minute); [zone]: this phone's, where "today" starts. */
    fun usage(zone: String? = null) = frame("usage?", "zone" to zone)
    /** Bolin's day from [since] (ms: this phone's midnight, for "Today"). */
    fun chiefDay(since: Long? = null) = frame("chiefDay", "since" to since)
    /** Bolin's briefs, newest first (DECISIONS 76). */
    fun briefs() = frame("briefs")
    /** He opened brief [id] here: opened on every phone. */
    fun briefOpened(id: String) = frame("briefOpened", "id" to id)
    /** Brief [id] in full: the list carries no text. */
    fun brief(id: String) = frame("brief", "id" to id)
}
