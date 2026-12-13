package dev.crittercodes.goblinworks.voice.core

import dev.crittercodes.goblinworks.voice.core.Home.Sheet
import dev.crittercodes.goblinworks.voice.core.Protocol.Session
import dev.crittercodes.goblinworks.voice.core.Workshop.State
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The world is home (DECISIONS 78, app 0.28.0): rooms and goblins from the live sessions and projects; the three sheets
 * (Chat, Bolin, Desk) opening, closing, and what back does; the Desk's first section.
 */
class WorldTest {
    private val prompt = Protocol.Prompt("a-1", "approval", "Bash", "ls", null, emptyList())
    private fun s(name: String, dir: String, working: Boolean = false, connected: Boolean = true, prompt: Protocol.Prompt? = null) =
        Session(name, dir, working, connected, null, null, prompt)

    // ---------------------------------------------------------------- a goblin's state

    @Test fun `a goblin works lime, waits on you amber (a prompt, a proposal, an unheard answer), else idles grey`() {
        assertEquals(State.WORKING, Workshop.state(s("a", "/w/x", working = true), unheard = false, proposal = false))
        assertEquals(State.WAITING, Workshop.state(s("a", "/w/x", working = true, prompt = prompt), unheard = false, proposal = false))
        assertEquals(State.WAITING, Workshop.state(s("a", "/w/x"), unheard = false, proposal = true))
        assertEquals(State.WAITING, Workshop.state(s("a", "/w/x"), unheard = true, proposal = false))
        assertEquals(State.WORKING, Workshop.state(s("a", "/w/x", working = true), unheard = true, proposal = false))
        assertEquals(State.IDLE, Workshop.state(s("a", "/w/x"), unheard = false, proposal = false))
        assertEquals(State.IDLE, Workshop.state(s("a", "/w/x", working = true, connected = false), unheard = false, proposal = false))
    }

    @Test fun `Bolin works while thinking and connected, waits while he said something unseen, else idles`() {
        assertEquals(State.WORKING, Workshop.chiefState(Protocol.Chief("bolin", true, null, state = "thinking"), unread = false))
        assertEquals(State.WAITING, Workshop.chiefState(Protocol.Chief("bolin", true, null, state = "idle"), unread = true))
        assertEquals(State.IDLE, Workshop.chiefState(Protocol.Chief("bolin", true, null, state = "idle"), unread = false))
        assertEquals(State.IDLE, Workshop.chiefState(Protocol.Chief("bolin", false, null, state = "thinking"), unread = false))
    }

    // ---------------------------------------------------------------- rooms from the live data

    private val sessions = listOf(s("one", "/w/alpha", working = true), s("two", "/w/beta", prompt = prompt), s("three", "/w/alpha"), s("bolin", "/w/chief"))
    private val projects = ProjectHome.projects(sessions, "bolin", listOf(Board.Project("gamma", false)), emptyList())

    @Test fun `Bolin's room comes first, then a room per project in order, each with its sessions as goblins`() {
        val rooms = Workshop.rooms(Workshop.Sources(sessions, Protocol.Chief("bolin", true, null), false, projects, active = "three",
            current = "alpha", unheard = setOf("three")))
        assertEquals(listOf("bolin", "alpha", "beta", "gamma"), rooms.map { it.key })
        assertTrue(rooms[0].chief)
        assertEquals(listOf("bolin"), rooms[0].goblins.map { it.name })
        assertTrue(rooms[0].goblins.single().chief)
        assertEquals(listOf("one", "three"), rooms[1].goblins.map { it.name })
        assertEquals(listOf(State.WORKING, State.WAITING), rooms[1].goblins.map { it.state })
        assertEquals(listOf(false, true), rooms[1].goblins.map { it.selected })
        assertTrue(rooms[1].current)
        assertFalse(rooms[2].current)
        assertEquals(State.WAITING, rooms[2].goblins.single().state)
        assertTrue(rooms[3].goblins.isEmpty())   // a hub project no session works in: an empty room
    }

    @Test fun `with no Bolin there is no room for him`() {
        val rooms = Workshop.rooms(Workshop.Sources(sessions.filter { it.name != "bolin" }, null, false, projects))
        assertEquals(listOf("alpha", "beta", "gamma"), rooms.map { it.key })
    }

    @Test fun `the chief's session is never a goblin in a project's room, nor a room of its own`() {
        val rooms = Workshop.rooms(Workshop.Sources(sessions, Protocol.Chief("bolin", true, null), false, projects))
        assertEquals(listOf("bolin", "alpha", "beta", "gamma"), rooms.map { it.key })
        assertTrue(rooms.filter { !it.chief }.none { r -> r.goblins.any { it.name == "bolin" } })
    }

    @Test fun `a session whose project is not known yet still gets a room`() {
        val rooms = Workshop.rooms(Workshop.Sources(listOf(s("solo", "/w/delta")), null, false, emptyList()))
        assertEquals(listOf("delta"), rooms.map { it.key })
        assertEquals("delta", rooms.single().name)
        assertEquals(listOf("solo"), rooms.single().goblins.map { it.name })
    }

    @Test fun `a proposal for a session makes its goblin wait on you`() {
        val rooms = Workshop.rooms(Workshop.Sources(sessions, null, false, projects,
            proposals = listOf(Protocol.Proposal("p1", "bolin", "three", "do it", null))))
        assertEquals(State.WAITING, rooms.first { it.key == "alpha" }.goblins.first { it.name == "three" }.state)
    }

    @Test fun `with nothing known there are no rooms`() {
        assertTrue(Workshop.rooms(Workshop.Sources()).isEmpty())
    }

    // ---------------------------------------------------------------- picking in the world

    @Test fun `tapping a session's goblin picks it and opens Chat, Bolin opens his sheet, a room opens the Desk`() {
        assertEquals(Workshop.Pick.Session("one"), Workshop.pick(Workshop.Goblin("one", State.IDLE, true, false)))
        assertEquals(Workshop.Pick.Chief, Workshop.pick(Workshop.Goblin("bolin", State.IDLE, true, false, chief = true)))
        assertEquals(Sheet.CHAT, Home.opens(Workshop.Pick.Session("one")))
        assertEquals(Sheet.BOLIN, Home.opens(Workshop.Pick.Chief))
        assertEquals(Sheet.DESK, Home.opens(Workshop.Pick.Room("alpha")))
    }

    // ---------------------------------------------------------------- the sheets

    @Test fun `a tab opens its sheet, another tab swaps to its own, the open tab tapped again closes to the world`() {
        assertEquals(Sheet.CHAT, Home.tap(null, Sheet.CHAT))
        assertEquals(Sheet.DESK, Home.tap(Sheet.CHAT, Sheet.DESK))
        assertNull(Home.tap(Sheet.DESK, Sheet.DESK))
        assertNull(Home.tap(Sheet.BOLIN, Sheet.BOLIN))
    }

    @Test fun `back closes an open sheet to the world, and with the world showing it is the phone's (the app goes back)`() {
        assertNull(Home.back(Sheet.CHAT))
        assertNull(Home.back(Sheet.DESK))
        assertTrue(Home.handlesBack(Sheet.BOLIN))
        assertFalse(Home.handlesBack(null))
    }

    @Test fun `app start shows the world, or Chat when launched from a session's notification, Bolin's sheet from his`() {
        assertNull(Home.start(null, "bolin"))
        assertEquals(Sheet.CHAT, Home.start("one", "bolin"))
        assertEquals(Sheet.BOLIN, Home.start("bolin", "bolin"))
        assertEquals(Sheet.CHAT, Home.start("one", null))
    }

    @Test fun `a sheet dragged down a quarter of its height, or flung down, closes, a small drag springs back`() {
        assertTrue(Home.dragCloses(260f, 1000f, 0f))
        assertFalse(Home.dragCloses(100f, 1000f, 0f))
        assertTrue(Home.dragCloses(60f, 1000f, 2000f))
        assertFalse(Home.dragCloses(-50f, 1000f, 2000f))   // up, not down
    }

    @Test fun `the open sheet comes back after the activity is made again, and nothing or garbage is the world`() {
        assertEquals(Sheet.DESK, Home.restore("DESK"))
        assertNull(Home.restore(null))
        assertNull(Home.restore("SIDEBAR"))
    }

    // ---------------------------------------------------------------- the Desk

    @Test fun `the Desk opens on Needs you when something needs him, else where he left it`() {
        assertEquals(Desk.NEEDS, Desk.sectionOnOpen("requests", 2))
        assertEquals("requests", Desk.sectionOnOpen("requests", 0))
        assertEquals(Desk.NEEDS, Desk.sectionOnOpen(Desk.NEEDS, 0))
    }

    // ---------------------------------------------------------------- 0.28.1 review fixes

    @Test fun `with the hub not connected every goblin is dimmed and grey, whatever it last said`() {
        val rooms = Workshop.rooms(Workshop.Sources(sessions, Protocol.Chief("bolin", true, null, state = "thinking"), true, projects,
            active = "one", hubConnected = false))
        val all = rooms.flatMap { it.goblins }
        assertTrue(all.isNotEmpty())
        assertTrue(all.all { it.state == State.IDLE && !it.connected })
    }

    @Test fun `only working goblins animate, and none while a sheet is open`() {
        val working = Workshop.Goblin("a", State.WORKING, true, false)
        assertTrue(Workshop.animates(working, sheetOpen = false))
        assertFalse(Workshop.animates(working, sheetOpen = true))
        assertFalse(Workshop.animates(Workshop.Goblin("b", State.WAITING, true, false), sheetOpen = false))
        assertFalse(Workshop.animates(Workshop.Goblin("c", State.IDLE, true, false), sheetOpen = false))
    }

    @Test fun `a new user gets the hint while there is no project's room, even when Bolin has his`() {
        assertTrue(Workshop.needsHint(emptyList()))
        assertTrue(Workshop.needsHint(Workshop.rooms(Workshop.Sources(chief = Protocol.Chief("bolin", true, null)))))
        assertFalse(Workshop.needsHint(Workshop.rooms(Workshop.Sources(sessions, null, false, projects))))
    }

    @Test fun `the system bars' icons are light whenever paired (the world is always behind), else they follow the theme`() {
        assertTrue(Home.lightBars(paired = true, themeDark = false))
        assertTrue(Home.lightBars(paired = false, themeDark = true))
        assertFalse(Home.lightBars(paired = false, themeDark = false))
    }

    @Test fun `over the world a pill says the hub is not connected, and another that a call is on`() {
        assertEquals(emptyList<Home.Pill>(), Home.pills(connected = true, calling = false))
        assertEquals(listOf(Home.Pill.OFFLINE), Home.pills(connected = false, calling = false))
        assertEquals(listOf(Home.Pill.CALL), Home.pills(connected = true, calling = true))
        assertEquals(listOf(Home.Pill.OFFLINE, Home.Pill.CALL), Home.pills(connected = false, calling = true))
    }

    @Test fun `a draft is kept per session across the sheet closing, and an empty one is dropped`() {
        var d = Drafts.keep(emptyMap(), "one", "half a thought")
        d = Drafts.keep(d, "two", "other")
        assertEquals("half a thought", Drafts.of(d, "one"))
        assertEquals("other", Drafts.of(d, "two"))
        assertEquals("", Drafts.of(d, "three"))
        d = Drafts.keep(d, "one", "")
        assertFalse("one" in d)
    }
}
