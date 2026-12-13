package dev.crittercodes.goblinworks.voice.core

import org.json.JSONObject
import java.time.Instant

/*
 * The app's map (DECISIONS 77, 2026-12-13, app 0.27.0). One rule says where a page goes: it asks the owner something →
 * an Inbox item; it is about one project → a section of Project; it is global and rare → the switcher (swipe up on the
 * bar). The rules behind those screens are here, kept out of the screen code so they are unit-tested (AppMapTest).
 */

/** A project's identity across the app: a session's folder and a hub project's name are one project when the folder's last part is its name. */
object ProjectKey {
    /** "/home/x/Goblinworks/" and "goblinworks" are both "goblinworks" (Board.pick matches the same way). */
    fun of(dirOrName: String): String = name(dirOrName).lowercase()

    /** The folder's last part, as written ("Goblinworks"); a hub project's name as it is. */
    fun name(dirOrName: String): String = dirOrName.trimEnd('/').substringAfterLast('/').ifBlank { dirOrName }
}

/** The Project tab: which project is current, its name on the tab, and its name on the hub. */
object ProjectHome {
    /** A project he picked in the switcher, and the session that was active then. */
    data class Picked(val dir: String, val activeWhenPicked: String?)

    /**
     * The current project: the one he picked, while the active session is still the one it was picked under (a session
     * switched since, by voice say, takes the project back); else the active session's; else the picked one or the first.
     */
    fun current(picked: Picked?, active: Protocol.Session?, dirs: List<String>): String? {
        val p = picked?.takeIf { it.dir in dirs }
        return when {
            p != null && p.activeWhenPicked == active?.name -> p.dir
            active != null -> active.dir
            p != null -> p.dir
            else -> dirs.firstOrNull()
        }
    }

    /** The tab's label (the owner, 2026-12-13): the current project's name, its first letter capital; "Project" with none. */
    fun tabLabel(dir: String?): String {
        val n = dir?.trimEnd('/')?.substringAfterLast('/')?.trim().orEmpty()
        return if (n.isEmpty()) "Project" else n.replaceFirstChar { it.uppercase() }
    }

    /** The hub's name for the project in [dir] (its board, its requests), or null when the hub keeps none for it. */
    fun hubProject(dir: String, projects: List<Board.Project>): String? =
        projects.firstOrNull { ProjectKey.of(it.name) == ProjectKey.of(dir) }?.name
}

/** The runner's requests, as the hub's GET /projects/<p>/requests answers them (devteam/src/api.mjs, requests.mjs). */
object Requests {
    data class Request(val id: String, val n: Int, val words: String, val state: String, val stopFor: String?, val byName: String, val updatedAt: String)

    /** Each state as said (requests.mjs STATE_WORD). */
    private val WORDS = mapOf("filed" to "waiting to be picked up", "working" to "being built", "blocked" to "stuck — it needs an answer",
        "ready" to "ready to ship", "shipping" to "shipping", "shipped" to "shipped", "withdrawn" to "withdrawn")
    fun stateWord(state: String) = WORDS[state] ?: state

    /**
     * It needs the owner: ready to ship (his "ship it"; the closest the hub has to "a pull request to merge"), or stopped
     * with a stop that is his (a question, a decision). Claude's reading of requests.mjs, not the owner's ruling.
     */
    fun needsOwner(r: Request) = r.state == "ready" || (r.state == "blocked" && r.stopFor == "owner")

    fun parse(raw: String): List<Request>? {
        val arr = runCatching { JSONObject(raw).optJSONArray("requests") }.getOrNull() ?: return null
        return (0 until arr.length()).mapNotNull { i ->
            val o = arr.optJSONObject(i) ?: return@mapNotNull null
            val id = o.optString("id").ifEmpty { return@mapNotNull null }
            Request(id, o.optInt("n"), o.optString("words"), o.optString("state"),
                o.optJSONObject("stop")?.optString("for")?.ifEmpty { null }, o.optString("byName"), o.optString("updatedAt"))
        }
    }
}

/**
 * The Inbox (Waiting, grown): one list, newest first, of everything that needs the owner across projects — sessions
 * asking (a permission prompt or a question), Bolin's proposals, sessions with an answer he hasn't heard, questions on
 * the board he hasn't answered, requests ready to ship or stopped for him, and Bolin's briefs not opened yet.
 */
object Inbox {
    /**
     * [PULL]: pull requests to merge — a hook. The hub does not keep pull requests yet (only requests, whose "ready to
     * ship" stands in for them); when it serves them, they are made into items in [items] under this kind.
     */
    enum class Kind { PROMPT, PROPOSAL, ANSWER, QUESTION, REQUEST, PULL, BRIEF }

    /** Where a tap goes. */
    sealed interface Target {
        data class Chat(val session: String) : Target
        /** Answered in place, on the inbox's own card. */
        data class Proposal(val id: String, val session: String) : Target
        data class Question(val project: String, val id: String) : Target
        data class Request(val project: String, val n: Int) : Target
        data class Brief(val id: String) : Target
    }

    /** [project]: the project's name (a folder's last part or the hub's name); null for what is about every project. [at]: its own time, if it has one. */
    data class Item(val key: String, val kind: Kind, val project: String?, val title: String, val sub: String, val at: Instant?, val target: Target)

    /** An answer he hasn't heard, in a session that isn't the one he talks to. */
    data class Unheard(val session: String, val speak: String, val ts: String?)

    data class Sources(
        val sessions: List<Protocol.Session> = emptyList(),
        val chief: String? = null,
        val unheard: List<Unheard> = emptyList(),
        val proposals: List<Protocol.Proposal> = emptyList(),
        /** Boards by hub project name. */
        val boards: Map<String, Board.View> = emptyMap(),
        /** Requests by hub project name. */
        val requests: Map<String, List<Requests.Request>> = emptyMap(),
        val briefs: List<Protocol.Brief> = emptyList(),
    )

    private fun time(ts: String?) = ts?.let { runCatching { Instant.parse(it) }.getOrNull() }

    /**
     * Every item, newest first: by its own time, else by when this phone first saw it ([seen], ms by key; one never seen
     * is new: [nowMs]). Ties: by kind, then key, so the order holds still.
     */
    fun items(src: Sources, seen: Map<String, Long>, nowMs: Long): List<Item> {
        val dirOf = src.sessions.associate { it.name to it.dir }
        val out = mutableListOf<Item>()
        for (s in src.sessions) {
            if (s.name == src.chief) continue
            val pr = s.prompt ?: continue
            out += Item("prompt:${s.name}:${pr.id}", Kind.PROMPT, ProjectKey.name(s.dir), Prompts.title(s.name, pr), Prompts.body(pr), null, Target.Chat(s.name))
        }
        for (p in src.proposals) out += Item("proposal:${p.id}", Kind.PROPOSAL, dirOf[p.session]?.let(ProjectKey::name),
            Proposals.title(p), Proposals.body(p), null, Target.Proposal(p.id, p.session))
        for (u in src.unheard) {
            if (u.session == src.chief) continue   // his own dot, on the bar's goblin
            out += Item("answer:${u.session}", Kind.ANSWER, dirOf[u.session]?.let(ProjectKey::name), u.session, u.speak, time(u.ts), Target.Chat(u.session))
        }
        for ((project, view) in src.boards) for (q in view.open) {
            if (q.answers.any { it.yours }) continue
            out += Item("question:$project:${q.id}", Kind.QUESTION, project, "${q.id} · ${Board.plain(q.title)}", Board.brief(q.body, 120), null, Target.Question(project, q.id))
        }
        for ((project, list) in src.requests) for (r in list) {
            if (!Requests.needsOwner(r)) continue
            val what = if (r.state == "ready") "ready to ship" else "needs your answer"
            out += Item("request:$project:${r.n}", Kind.REQUEST, project, "Request #${r.n} · $what", Board.brief(r.words, 120), time(r.updatedAt), Target.Request(project, r.n))
        }
        for (b in src.briefs) if (!b.opened) out += Item("brief:${b.id}", Kind.BRIEF, null, Briefs.title(b), b.spoken, time(b.at), Target.Brief(b.id))
        return out.sortedWith(compareByDescending<Item> { it.at?.toEpochMilli() ?: seen[it.key] ?: nowMs }.thenBy { it.kind.ordinal }.thenBy { it.key })
    }

    /** When each item was first seen: kept for those still there, [nowMs] for new ones; those gone are dropped. */
    fun stamp(items: List<Item>, seen: Map<String, Long>, nowMs: Long): Map<String, Long> =
        items.associate { it.key to (seen[it.key] ?: nowMs) }

    /** The filter chips: one per project that has items (by name; one chip for a project however its name is spelled). */
    fun projects(items: List<Item>): List<String> =
        items.mapNotNull { it.project }.distinctBy { ProjectKey.of(it) }.sortedBy { ProjectKey.of(it) }

    /** Only [project]'s items; null: all of them. */
    fun filter(items: List<Item>, project: String?): List<Item> =
        if (project == null) items else items.filter { it.project != null && ProjectKey.of(it.project) == ProjectKey.of(project) }

    /** The tab's badge. */
    fun count(items: List<Item>) = items.size
}

/** The switcher (swipe up on the bar): projects and their sessions, most recent first. */
object Switcher {
    data class Group(val dir: String, val sessions: List<Protocol.Session>)

    /**
     * Sessions by project, never the chief (he has his own place). Within a project, the most recent first ([lastAt]:
     * ms by session name); projects by their most recent session. What has no time keeps the hub's order, after the rest.
     */
    fun groups(sessions: List<Protocol.Session>, chief: String?, lastAt: Map<String, Long>): List<Group> {
        val mine = sessions.filter { it.name != chief }
        val recent = compareByDescending<Protocol.Session> { lastAt[it.name] ?: Long.MIN_VALUE }
        return mine.groupBy { it.dir }.map { (dir, list) -> Group(dir, list.sortedWith(recent)) }
            .sortedByDescending { g -> g.sessions.maxOf { lastAt[it.name] ?: Long.MIN_VALUE } }
    }
}
