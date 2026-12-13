package dev.crittercodes.goblinworks.voice.core

/*
 * The world is home (DECISIONS 78, 2026-12-13, app 0.28.0): the workshop map is the app's background — projects are
 * rooms, sessions are goblins with their state, Bolin has his own room — and three buttons float over it: Chat (the
 * selected session), Bolin (centre) and Desk (what needs you, then the project's sections), each an overlay sheet.
 * The rules behind it are here, out of the screen code, so they are unit-tested (WorldTest).
 */

/** The world's model: what the placeholder draws now, and what Bolin's pixel compound will draw later (the seam). */
object Workshop {
    /** A goblin's state: working (lime), waiting on you (amber), idle (grey). */
    enum class State { WORKING, WAITING, IDLE }

    data class Goblin(val name: String, val state: State, val connected: Boolean, val selected: Boolean, val chief: Boolean = false)

    /** A room: a project (its [key] is ProjectKey.of), or Bolin's ([chief]). [current]: the Desk's project. */
    data class Room(val key: String, val name: String, val goblins: List<Goblin>, val current: Boolean, val chief: Boolean = false)

    /** What a tap in the world picked. */
    sealed interface Pick {
        data class Session(val name: String) : Pick
        data object Chief : Pick
        data class Room(val key: String) : Pick
    }

    data class Sources(
        val sessions: List<Protocol.Session> = emptyList(),
        val chief: Protocol.Chief? = null,
        /** Bolin said something not seen yet. */
        val chiefUnread: Boolean = false,
        val projects: List<ProjectRef> = emptyList(),
        val active: String? = null,
        /** The current project's key. */
        val current: String? = null,
        /** Sessions with an answer he hasn't heard. */
        val unheard: Set<String> = emptySet(),
        val proposals: List<Protocol.Proposal> = emptyList(),
        /** The phone reaches the hub: when not, what the world shows is stale (every goblin dimmed and grey). */
        val hubConnected: Boolean = true,
    )

    /** Only a working goblin moves (its glow breathes), and none while a sheet covers the world. */
    fun animates(g: Goblin, sheetOpen: Boolean): Boolean = g.state == State.WORKING && !sheetOpen

    /** The new user's hint (start a session in a project) shows while there is no project's room, Bolin's or not. */
    fun needsHint(rooms: List<Room>): Boolean = rooms.none { !it.chief }

    /**
     * A session's state: waiting on you while it asks (a prompt) or Bolin's proposal for it waits; working while it works;
     * waiting while its answer is unheard; else idle. A session not connected is idle, whatever it last said.
     */
    fun state(s: Protocol.Session, unheard: Boolean, proposal: Boolean): State = when {
        !s.connected -> State.IDLE
        s.prompt != null || proposal -> State.WAITING
        s.working -> State.WORKING
        unheard -> State.WAITING
        else -> State.IDLE
    }

    /** Bolin's: working while his Claude thinks (connected), waiting while he said something not seen, else idle. */
    fun chiefState(c: Protocol.Chief, unread: Boolean): State = when {
        c.connected && c.state == "thinking" -> State.WORKING
        unread -> State.WAITING
        else -> State.IDLE
    }

    /**
     * The rooms: Bolin's first (when the hub has him), then one per project in [Sources.projects]' order (ProjectHome
     * .projects: the sessions' and the hub's), each holding its sessions in the hub's order; a session whose project is
     * not listed yet gets a room of its own after them. Never the chief as a session.
     */
    fun rooms(src: Sources): List<Room> {
        val chiefName = src.chief?.name
        val asked = src.proposals.map { it.session }.toSet()
        val up = src.hubConnected
        fun goblin(s: Protocol.Session) = Goblin(s.name, if (up) state(s, s.name in src.unheard, s.name in asked) else State.IDLE, up && s.connected, s.name == src.active)
        val mine = src.sessions.filter { it.name != chiefName }
        val out = mutableListOf<Room>()
        src.chief?.let { c ->
            out += Room(ProjectKey.of(c.name), c.name.replaceFirstChar { it.uppercase() },
                listOf(Goblin(c.name, if (up) chiefState(c, src.chiefUnread) else State.IDLE, up && c.connected, false, chief = true)), current = false, chief = true)
        }
        val listed = src.projects.map { it.key }.toSet()
        for (p in src.projects) out += Room(p.key, p.name, mine.filter { ProjectKey.of(it.dir) == p.key }.map(::goblin), p.key == src.current)
        for ((k, list) in mine.filter { ProjectKey.of(it.dir) !in listed }.groupBy { ProjectKey.of(it.dir) })
            out += Room(k, ProjectKey.name(list.first().dir), list.map(::goblin), k == src.current)
        return out
    }

    fun pick(g: Goblin): Pick = if (g.chief) Pick.Chief else Pick.Session(g.name)
}

/** The three overlay sheets over the world, and how they open and close. */
object Home {
    enum class Sheet { CHAT, BOLIN, DESK }

    /** A pill over the world, above the bar: the hub not connected (tap: retry), a call on (tap: Chat; End). */
    enum class Pill { OFFLINE, CALL }

    /** The system bars' icons: light whenever paired (the dark world is always behind the app), else as the theme. */
    fun lightBars(paired: Boolean, themeDark: Boolean): Boolean = paired || themeDark

    /** The pills over the world: not connected first, then a call on. */
    fun pills(connected: Boolean, calling: Boolean): List<Pill> =
        listOfNotNull(Pill.OFFLINE.takeIf { !connected }, Pill.CALL.takeIf { calling })

    /** A tab tapped: its sheet; the open one's tab tapped again closes it to the world (null). */
    fun tap(open: Sheet?, tapped: Sheet): Sheet? = if (open == tapped) null else tapped

    /** Back with a sheet open closes it to the world; with the world showing, back is the phone's ([handlesBack] false). */
    @Suppress("UNUSED_PARAMETER")
    fun back(open: Sheet?): Sheet? = null
    fun handlesBack(open: Sheet?): Boolean = open != null

    /** App start: the world; launched from a session's notification, Chat (Bolin's: his sheet). */
    fun start(notified: String?, chief: String?): Sheet? = when {
        notified == null -> null
        notified == chief -> Sheet.BOLIN
        else -> Sheet.CHAT
    }

    /** Where a tap in the world goes: a session's goblin → Chat (it is selected), Bolin → his sheet, a room → the Desk. */
    fun opens(p: Workshop.Pick): Sheet = when (p) {
        is Workshop.Pick.Session -> Sheet.CHAT
        Workshop.Pick.Chief -> Sheet.BOLIN
        is Workshop.Pick.Room -> Sheet.DESK
    }

    /** A sheet let go after a drag down ([dragged] px, of [height]; [velocity] px/s down): closed past a quarter of its height, or flung. */
    fun dragCloses(dragged: Float, height: Float, velocity: Float): Boolean =
        dragged > 0f && (dragged > height / 4 || velocity > 1200f)

    /** The open sheet, as kept across the activity being made again; anything else is the world. */
    fun restore(saved: String?): Sheet? = Sheet.entries.firstOrNull { it.name == saved }
}

/**
 * The Desk, labelled **Ops** (the owner, 2026-12-13: "let's do ops"): "Needs you" and the current project's sections.
 * Named Desk in code; what he sees is [LABEL]. It opens on the Dashboard (the owner, 2026-12-13: "dashboard should be
 * the default tab"); Needs you is a chip with its count, and the tab's badge counts it.
 */
object Desk {
    /** The tab's and the sheet's label: one constant. */
    const val LABEL = "Ops"
    const val NEEDS = "needs"
    const val DASHBOARD = "dashboard"
    /** The section shown before he picks one. */
    const val FIRST = DASHBOARD
    /** The section it opens on from the bar: the Dashboard, whatever needs him and wherever it was left. */
    fun sectionOnOpen(): String = DASHBOARD
    /** Its chips, in order: Needs you, then the project's sections (no project switcher: that is the switcher's). */
    fun chips(sections: List<String>): List<String> = listOf(NEEDS) + sections
}
