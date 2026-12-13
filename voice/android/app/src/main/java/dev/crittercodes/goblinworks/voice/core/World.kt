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
    )

    fun state(s: Protocol.Session, unheard: Boolean, proposal: Boolean): State = TODO()
    fun chiefState(c: Protocol.Chief, unread: Boolean): State = TODO()
    fun rooms(src: Sources): List<Room> = TODO()
    fun pick(g: Goblin): Pick = TODO()
}

/** The three overlay sheets over the world, and how they open and close. */
object Home {
    enum class Sheet { CHAT, BOLIN, DESK }

    fun tap(open: Sheet?, tapped: Sheet): Sheet? = TODO()
    fun back(open: Sheet?): Sheet? = TODO()
    fun handlesBack(open: Sheet?): Boolean = TODO()
    fun start(notified: String?, chief: String?): Sheet? = TODO()
    fun opens(p: Workshop.Pick): Sheet = TODO()
    fun dragCloses(dragged: Float, height: Float, velocity: Float): Boolean = TODO()
    fun restore(saved: String?): Sheet? = TODO()
}

/** The Desk: "Needs you" first, then the current project's sections. */
object Desk {
    const val NEEDS = "needs"
    fun sectionOnOpen(last: String, needs: Int): String = TODO()
}
