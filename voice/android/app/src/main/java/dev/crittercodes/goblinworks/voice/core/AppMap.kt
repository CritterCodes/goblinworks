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

/**
 * A project, as the app knows it: [key] (ProjectKey.of), [name] to show, [dir] its folder (a voice session's, else a
 * server folder of the same name; null when neither is known), [hub] its name on the hub (its board and requests; null
 * when the hub keeps nothing for it).
 */
data class ProjectRef(val key: String, val name: String, val dir: String?, val hub: String?)

/** The Project tab: the projects, which is current, its name on the tab. */
object ProjectHome {
    /** A project he picked (by key), and the session that was active then. */
    data class Picked(val key: String, val activeWhenPicked: String?)

    /**
     * Every project (review of 0.27.0, 2026-12-13): the voice sessions' (in the hub's session order) and the hub's own
     * (from /projects, in its order), one each, matched by name — the hub sends no folders. A hub project with no session
     * takes the server folder of its name from [folders] when there is one. Never the chief's.
     */
    fun projects(sessions: List<Protocol.Session>, chief: String?, hub: List<Board.Project>, folders: List<String>): List<ProjectRef> {
        val out = LinkedHashMap<String, ProjectRef>()
        for (s in sessions) {
            if (s.name == chief) continue
            val k = ProjectKey.of(s.dir)
            if (k !in out) out[k] = ProjectRef(k, ProjectKey.name(s.dir), s.dir, hub.firstOrNull { ProjectKey.of(it.name) == k }?.name)
        }
        for (h in hub) {
            val k = ProjectKey.of(h.name)
            if (k !in out) out[k] = ProjectRef(k, h.name, folders.firstOrNull { ProjectKey.of(it) == k }, h.name)
        }
        return out.values.toList()
    }

    /** The project [nameOrDir] is (a folder, a hub name), or null. */
    fun find(projects: List<ProjectRef>, nameOrDir: String): ProjectRef? = ProjectKey.of(nameOrDir).let { k -> projects.firstOrNull { it.key == k } }

    /**
     * The current project: the one he picked, while the active session is still the one it was picked under (a session
     * switched since, by voice say, takes the project back); else the active session's; else the picked one or the first.
     */
    fun current(picked: Picked?, active: Protocol.Session?, projects: List<ProjectRef>): ProjectRef? {
        val p = picked?.let { pk -> projects.firstOrNull { it.key == pk.key } }
        val a = active?.let { find(projects, it.dir) }
        return when {
            p != null && picked.activeWhenPicked == active?.name -> p
            a != null -> a
            p != null -> p
            else -> projects.firstOrNull()
        }
    }

    /** The tab's label (the owner, 2026-12-13): the current project's name, its first letter capital; "Project" with none. */
    fun tabLabel(p: ProjectRef?): String {
        val n = p?.name?.trim().orEmpty()
        return if (n.isEmpty()) "Project" else n.replaceFirstChar { it.uppercase() }
    }

}

/** The runner's requests, as the hub's GET /projects/<p>/requests answers them (devteam/src/api.mjs, requests.mjs). */
object Requests {
    data class Request(val id: String, val n: Int, val words: String, val state: String, val stopFor: String?, val byName: String, val updatedAt: String,
                       /** The machine whose runner holds it (its claim), while it is held; the village seats it there. */
                       val machine: String? = null,
                       /** DECISIONS 99: the model its last session ran on, and where that came from (the request, or runner.json for its kind). */
                       val model: String? = null, val modelFrom: String? = null,
                       /** Request 41: the job a stop waiting on another names — a request's number, or a pull request's. */
                       val onRequest: Int? = null, val onPull: Int? = null)

    /** DECISIONS 99: "on <model> · from <where>", the model its last session ran on; null before any session. */
    fun modelLine(r: Request): String? = r.model?.let { m -> "on $m" + (r.modelFrom?.let { " · from $it" } ?: "") }

    /** Each state as said (requests.mjs STATE_WORD). */
    private val WORDS = mapOf("filed" to "waiting to be picked up", "working" to "being built", "blocked" to "stuck — it needs an answer",
        "ready" to "ready to ship", "shipping" to "shipping", "shipped" to "shipped", "withdrawn" to "withdrawn")
    fun stateWord(state: String) = WORDS[state] ?: state

    /**
     * Request 41 (2026-12-15): where it stands, as its row says it — a request stopped waiting on another job says which
     * ("waiting on #40", "waiting on request 20"), so one stuck waiting is seen (requests.mjs stopBadge); else its state.
     */
    fun stateLine(r: Request): String = when {
        r.state != "blocked" || r.stopFor != "waiting" -> stateWord(r.state)
        r.onPull != null -> "waiting on #${r.onPull}"
        r.onRequest != null -> "waiting on request ${r.onRequest}"
        else -> "waiting on another job"
    }

    /**
     * It needs the owner: ready to ship (his "ship it"; the closest the hub has to "a pull request to merge"), or stopped
     * with a stop that is his (a question, a decision). Claude's reading of requests.mjs, not the owner's ruling.
     */
    fun needsOwner(r: Request) = r.state == "ready" || (r.state == "blocked" && r.stopFor == "owner")

    private fun positive(o: JSONObject, k: String): Int? = if (o.isNull(k)) null else o.optInt(k, 0).takeIf { it > 0 }

    private fun lastSession(o: JSONObject): JSONObject? = o.optJSONArray("sessions")?.let { a -> if (a.length() == 0) null else a.optJSONObject(a.length() - 1) }

    fun parse(raw: String): List<Request>? {
        val arr = runCatching { JSONObject(raw).optJSONArray("requests") }.getOrNull() ?: return null
        return (0 until arr.length()).mapNotNull { i ->
            val o = arr.optJSONObject(i) ?: return@mapNotNull null
            val id = o.optString("id").ifEmpty { return@mapNotNull null }
            Request(id, o.optInt("n"), o.optString("words"), o.optString("state"),
                o.optJSONObject("stop")?.optString("for")?.ifEmpty { null }, o.optString("byName"), o.optString("updatedAt"),
                o.optJSONObject("claim")?.optString("machine")?.ifEmpty { null },
                lastSession(o)?.let { s -> s.optString("model").takeIf { !s.isNull("model") && it.isNotEmpty() } },
                lastSession(o)?.let { s -> s.optString("modelFrom").takeIf { !s.isNull("modelFrom") && it.isNotEmpty() } },
                o.optJSONObject("stop")?.let { s -> positive(s, "onRequest") }, o.optJSONObject("stop")?.let { s -> positive(s, "onPull") })
        }
    }
}

/**
 * The Inbox (Waiting, grown): one list, newest first, of everything that needs the owner across projects — sessions
 * asking (a permission prompt or a question), Bolin's proposals, sessions with an answer he hasn't heard, questions on
 * the board he hasn't answered, requests ready to ship or stopped for him, and Bolin's briefs not opened yet.
 */
object Inbox {
    /** [PULL]: a pull request that is safe to merge now (Ship, DECISIONS 80), with Merge on its card. */
    enum class Kind { PROMPT, PROPOSAL, ANSWER, QUESTION, REQUEST, PULL, BRIEF }

    /** Where a tap goes. */
    sealed interface Target {
        data class Chat(val session: String) : Target
        /** Answered in place, on the inbox's own card. */
        data class Proposal(val id: String, val session: String) : Target
        data class Question(val project: String, val id: String) : Target
        data class Request(val project: String, val n: Int) : Target
        data class Brief(val id: String) : Target
        /** Answered in place: its Ship card, with Merge. */
        data class Pull(val project: String, val number: Int) : Target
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
        /** Open pull requests by hub project name (Ship): those safe to merge need him. */
        val pulls: Map<String, List<Ship.Pull>> = emptyMap(),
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
            val pr = s.prompt ?: continue
            out += Item("prompt:${s.name}:${pr.id}", Kind.PROMPT, if (s.name == src.chief) null else ProjectKey.name(s.dir), Prompts.title(s.name, pr), Prompts.body(pr), null, Target.Chat(s.name))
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
        // a pull request safe to merge now needs only his Merge (DECISIONS 80); one still waiting is on Ship, not here
        for ((project, list) in src.pulls) for (p in list) {
            if (!p.safe) continue
            out += Item("pull:$project:${p.number}", Kind.PULL, project, "Safe to merge · #${p.number}", p.title, time(p.updatedAt), Target.Pull(project, p.number))
        }
        // only his newest brief, while it is unopened (as pinned on Today); older unopened ones are in his Briefs list
        Briefs.pinned(src.briefs)?.let { b -> out += Item("brief:${b.id}", Kind.BRIEF, null, Briefs.title(b), b.spoken, time(b.at), Target.Brief(b.id)) }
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

    /** The filter in force: [filter] while its chip is there and there is more than one chip; else none (all shown). */
    fun effectiveFilter(filter: String?, chips: List<String>): String? =
        filter?.takeIf { f -> chips.size > 1 && chips.any { ProjectKey.of(it) == ProjectKey.of(f) } }

    /**
     * Whether read number [read] may replace what is shown: only when it is newer than the last one kept ([applied]) — a
     * newer read that was cancelled (its page left) never makes an older one's result be dropped.
     */
    fun takes(read: Int, applied: Int): Boolean = read > applied
}

/** The switcher (swipe up on the bar): projects and their sessions, most recent first. */
object Switcher {
    /** The rows under the projects, in order: global and rare (DECISIONS 77); Usage beside Settings (the owner, 2026-12-13). */
    enum class Footer { SETTINGS, USAGE, NOTIFICATIONS, THEME, DISCONNECT }
    val FOOTER: List<Footer> = Footer.entries.toList()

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
