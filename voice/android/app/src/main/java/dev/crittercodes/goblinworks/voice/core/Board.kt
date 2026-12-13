package dev.crittercodes.goblinworks.voice.core

import org.json.JSONArray
import org.json.JSONObject

/**
 * The questions board on the phone (S1d, DECISIONS 46): what the hub's /projects and /projects/<p>/questions answer
 * (devteam/src/api.mjs), read into plain data, and the page's rules — an answer is a stance and the owner's own words,
 * read back before it is saved, never saved without his yes. Pure Kotlin, so it is unit-tested without a phone.
 */
object Board {
    data class Project(val name: String, val board: Boolean)

    data class Answer(
        val id: String, val question: String, val stance: String, val words: String, val byName: String,
        val via: String?, val at: String,
        /** Its marker is in the project's docs on main: it stays, and a change of mind is a new answer. */
        val recorded: Boolean,
        /** The caller gave it, so may take it back while it is not recorded. */
        val yours: Boolean,
        /** Taken back, but a records session wrote it into the docs anyway: someone takes it out of them. */
        val flag: String? = null,
    ) {
        val canTakeBack: Boolean get() = yours && !recorded && flag == null
    }

    data class Question(
        val id: String, val state: String, val kind: String, val title: String, val body: String, val status: String,
        val definedIn: String, val answers: List<Answer>,
    )

    /** One project's board; [project] and [hub] (the hub's address) are set by the client that read it ("" when not known). */
    data class View(val questions: List<Question>, val closed: Int, val flagged: List<Answer>, val problems: List<String>, val project: String = "", val hub: String = "") {
        val open: List<Question> get() = questions.filter { it.state == "open" }
        val parked: List<Question> get() = questions.filter { it.state == "parked" }
        /** Open questions the owner has given no answer to that still stands. */
        val waiting: Int get() = open.count { q -> q.answers.none { it.yours } }
    }

    /** The stances an answer takes (devteam/src/answers.mjs STANCES), as the page names them. */
    val STANCES = listOf(
        "answer" to "Answer", "agree" to "Agree", "disagree" to "Disagree", "talk" to "Let's talk", "note" to "Note",
    )
    fun stanceLabel(stance: String) = STANCES.firstOrNull { it.first == stance }?.second ?: stance
    const val MAX_WORDS = 2_000

    // ---------------------------------------------------------------- reading the hub's answers

    private fun JSONObject.str(k: String): String? = if (!has(k) || isNull(k)) null else optString(k).ifEmpty { null }
    private fun <T> JSONArray?.items(f: (JSONObject) -> T?): List<T> =
        if (this == null) emptyList() else (0 until length()).mapNotNull { optJSONObject(it)?.let(f) }
    private fun obj(raw: String): JSONObject? = try { JSONObject(raw) } catch (_: Exception) { null }

    fun parseProjects(raw: String): List<Project>? = obj(raw)?.optJSONArray("projects")?.items { p ->
        Project(p.str("name") ?: return@items null, p.optBoolean("board", false))
    }

    fun parseAnswer(a: JSONObject): Answer? = a.str("id")?.let { id -> Answer(
        id = id, question = a.optString("question"), stance = a.optString("stance", "answer"),
        words = a.optString("words"), byName = a.optString("byName"), via = a.str("via"), at = a.optString("at"),
        recorded = a.optBoolean("recorded", false),
        // a hub from before `yours` was sent: only the owner could answer there, and this app holds the owner's key
        yours = a.optBoolean("yours", true),
        flag = a.str("flag"),
    ) }

    fun parseQuestion(q: JSONObject): Question? = q.str("id")?.let { id -> Question(
        id = id, state = q.optString("state", "open"), kind = q.optString("kind"),
        title = q.optString("title"), body = q.optString("body"), status = q.optString("status"),
        definedIn = q.optString("definedIn"), answers = q.optJSONArray("answers").items(::parseAnswer),
    ) }

    fun parseView(raw: String): View? {
        val j = obj(raw) ?: return null
        val qs = j.optJSONArray("questions") ?: return null
        return View(
            questions = qs.items(::parseQuestion), closed = j.optInt("closed", 0),
            flagged = j.optJSONArray("flagged").items(::parseAnswer),
            problems = j.optJSONArray("problems").items { p -> listOfNotNull(p.str("file"), p.str("message")).joinToString(": ").ifEmpty { null } },
        )
    }

    fun parseOneQuestion(raw: String): Question? = obj(raw)?.optJSONObject("question")?.let(::parseQuestion)
    fun parseOneAnswer(raw: String): Answer? = obj(raw)?.optJSONObject("answer")?.let(::parseAnswer)

    /** The body of POST /questions/<Q>/answers: how it came is "phone". */
    fun answerBody(stance: String, words: String): String =
        JSONObject().put("stance", stance).put("words", hubTrim(words)).put("via", "phone").toString()

    // ---------------------------------------------------------------- the page's rules

    /**
     * Trimmed for the hub. Kotlin's white space is a superset of JavaScript's trim (which the hub uses), and the byte-order
     * mark is added (JS trims it, Kotlin does not), so this strips all JS would and more (U+001F, say). The app trims first,
     * so the hub's trim finds nothing left: both sides keep the same words.
     */
    fun hubTrim(s: String): String = s.trim { it.isWhitespace() || it == '﻿' }

    /** Why these words cannot be saved yet, or null when they can. */
    fun check(stance: String, words: String): String? = when {
        STANCES.none { it.first == stance } -> "Pick a stance."
        hubTrim(words).isEmpty() -> "Say or type your answer first."
        hubTrim(words).length > MAX_WORDS -> "At most $MAX_WORDS characters: say the rest in a second answer."
        else -> null
    }

    /** The read-back before saving: the question, the stance and his words exactly as they will be kept. */
    fun readBack(q: Question, stance: String, words: String): String =
        "${q.id}: ${plain(q.title)}\n\n${stanceLabel(stance)}, in your words:\n“${hubTrim(words)}”"

    /** Where an answer stands, in a few words. */
    fun standing(a: Answer): String = when {
        a.flag != null -> "Taken back, but written into the docs"
        a.recorded -> "Recorded in the docs"
        else -> "Waiting to be recorded"
    }

    /** Markdown made plain for a short line: **bold**, `code` and [links](…) keep only their words. */
    fun plain(s: String): String = s
        .replace(Regex("\\[([^\\]]*)]\\([^)]*\\)"), "$1")
        .replace(Regex("\\*\\*(.+?)\\*\\*"), "$1")
        .replace(Regex("`([^`]*)`"), "$1")
        .replace(Regex("\\s+"), " ").trim()

    /** The question briefly: plain, cut at a word near [max] characters. */
    fun brief(s: String, max: Int = 140): String {
        val t = plain(s)
        if (t.length <= max) return t
        val cut = t.lastIndexOf(' ', max).takeIf { it > max / 2 } ?: max
        return t.substring(0, cut).trimEnd(',', ';', ':', ' ') + "…"
    }

    /**
     * A save whose reply was lost: is it on the board now — his own answer to [question] with this stance and these words,
     * recorded since or not — and not one of the answers that were there before the send ([before], their ids)?
     */
    fun savedAlready(view: View?, question: String, stance: String, words: String, before: Set<String>): Boolean =
        view?.questions?.firstOrNull { it.id == question }?.answers?.any { it.yours && it.id !in before && it.stance == stance && it.words == hubTrim(words) } == true

    /** Whether [view] may be shown now: only on the hub ([hub]) and project ([project]) it was read from. */
    fun showable(view: View, hub: String?, project: String?): Boolean =
        hub != null && project != null && view.hub == hub && view.project == project

    /** The board kept on screen when the pairing changes from [oldHub] to [newHub]: only if the hub is the same and it is that hub's. */
    fun afterPairing(view: View?, oldHub: String?, newHub: String?): View? =
        view?.takeIf { newHub != null && oldHub == newHub && it.hub == newHub }

    /** The ids of the answers to [question] on the board: taken just before a send, so a lost reply is judged against them. */
    fun answerIds(view: View?, question: String): Set<String> =
        view?.questions?.firstOrNull { it.id == question }?.answers?.map { it.id }?.toSet() ?: emptySet()

    /** The draft after a save: only the words that were sent are cleared; anything added after them stays. */
    fun afterSave(current: String, sent: String): String =
        hubTrim(current).let { c -> if (c.startsWith(hubTrim(sent))) hubTrim(c.removePrefix(hubTrim(sent))) else current }

    /** The Questions tab is offered only while the hub keeps a board for some project (the dev team piece is optional). */
    fun offered(projects: List<Project>): Boolean = projects.any { it.board }

    /**
     * Which project to show first: the one already picked if it is still there, else the one named like the folder of
     * the session being talked to, else the first that keeps a board.
     */
    fun pick(projects: List<Project>, picked: String?, sessionFolder: String?): String? {
        val boards = projects.filter { it.board }
        if (picked != null && boards.any { it.name == picked }) return picked
        val folder = sessionFolder?.trimEnd('/')?.substringAfterLast('/')?.lowercase()
        return boards.firstOrNull { it.name == folder }?.name ?: boards.firstOrNull()?.name
    }
}
