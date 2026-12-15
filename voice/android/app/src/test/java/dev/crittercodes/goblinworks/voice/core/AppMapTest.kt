package dev.crittercodes.goblinworks.voice.core

import dev.crittercodes.goblinworks.voice.core.Protocol.Session
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

/**
 * The app's map (DECISIONS 77, app 0.27.0): the Inbox (everything that needs the owner, across projects, newest first),
 * the switcher's order (projects and their sessions, most recent first), the current project, and the hub's requests.
 */
class AppMapTest {
    private fun s(name: String, dir: String = "/w/alpha", prompt: Protocol.Prompt? = null) = Session(name, dir, false, true, null, null, prompt)
    private fun ms(iso: String) = Instant.parse(iso).toEpochMilli()
    private val now = ms("2026-12-13T12:00:00Z")

    private fun q(id: String, state: String = "open", answers: List<Board.Answer> = emptyList()) =
        Board.Question(id, state, "decision", "Title of $id", "The **body** of $id", "", "docs/OPEN-QUESTIONS.md", answers)
    private fun mine(question: String) = Board.Answer("a-$question", question, "answer", "yes", "Owner", "phone", "2026-12-13T09:00:00Z", recorded = false, yours = true)
    private fun req(n: Int, state: String, stopFor: String? = null, at: String = "2026-12-13T10:00:00Z") =
        Requests.Request("r$n", n, "Build thing $n", state, stopFor, "Owner", at)

    // ---------------------------------------------------------------- the project key

    @Test fun `a session's folder and a hub project's name are the same project when the folder's last part is its name`() {
        assertEquals("goblinworks", ProjectKey.of("/home/x/Goblinworks/"))
        assertEquals("goblinworks", ProjectKey.of("goblinworks"))
        assertEquals("Goblinworks", ProjectKey.name("/home/x/Goblinworks/"))
    }

    // ---------------------------------------------------------------- the inbox

    private val prompt = Protocol.Prompt("a-1", "approval", "Bash", "rm -rf build", null, emptyList())
    private fun sources() = Inbox.Sources(
        sessions = listOf(s("one", "/w/alpha", prompt), s("two", "/w/beta"), s("bolin", "/w/chief")),
        chief = "bolin",
        unheard = listOf(Inbox.Unheard("two", "Tests pass.", "2026-12-13T11:00:00Z"), Inbox.Unheard("bolin", "Morning.", "2026-12-13T11:30:00Z")),
        proposals = listOf(Protocol.Proposal("p-1", "bolin", "two", "Run the tests again", "They flaked")),
        boards = mapOf("alpha" to Board.View(listOf(q("Q1"), q("Q2", answers = listOf(mine("Q2"))), q("Q3", state = "parked")), 0, emptyList(), emptyList(), "alpha", "http://hub")),
        requests = mapOf("beta" to listOf(req(1, "ready", at = "2026-12-13T08:00:00Z"), req(2, "blocked", "owner", "2026-12-13T09:30:00Z"),
            req(3, "blocked", "runner"), req(4, "working"), req(5, "shipped"))),
        briefs = listOf(Protocol.Brief("b1", "2026-12-13T07:00:00Z", "morning", "All quiet.", null, opened = false),
            Protocol.Brief("b0", "2026-12-12T19:00:00Z", "evening", "Done.", null, opened = true)),
    )

    @Test fun `everything that needs him, once each, from every source, never what does not`() {
        val items = Inbox.items(sources(), seen = emptyMap(), nowMs = now)
        val keys = items.map { it.key }.toSet()
        assertEquals(setOf("prompt:one:a-1", "proposal:p-1", "answer:two", "question:alpha:Q1", "request:beta:1", "request:beta:2", "brief:b1"), keys)
        // Q2 has his answer, Q3 is parked; request 3 waits on the runner, 4 is being built, 5 shipped; brief b0 opened;
        // Bolin's own unheard answer is his tab's dot, not an inbox item
        assertEquals(keys.size, items.size)
    }

    @Test fun `each item is tagged with its project, and goes to the right place`() {
        val by = Inbox.items(sources(), emptyMap(), now).associateBy { it.key }
        assertEquals("alpha", by.getValue("prompt:one:a-1").project)
        assertEquals(Inbox.Target.Chat("one"), by.getValue("prompt:one:a-1").target)
        assertEquals("beta", by.getValue("proposal:p-1").project)   // the project of the session it is for
        assertEquals(Inbox.Target.Proposal("p-1", "two"), by.getValue("proposal:p-1").target)
        assertEquals(Inbox.Target.Chat("two"), by.getValue("answer:two").target)
        assertEquals(Inbox.Target.Question("alpha", "Q1"), by.getValue("question:alpha:Q1").target)
        assertEquals(Inbox.Target.Request("beta", 2), by.getValue("request:beta:2").target)
        assertEquals(Inbox.Target.Brief("b1"), by.getValue("brief:b1").target)
        assertNull(by.getValue("brief:b1").project)   // Bolin's briefs are about everything
        assertEquals(Inbox.Kind.REQUEST, by.getValue("request:beta:1").kind)
    }

    @Test fun `newest first - an item's own time, else when this phone first saw it`() {
        val seen = mapOf("prompt:one:a-1" to ms("2026-12-13T11:45:00Z"), "proposal:p-1" to ms("2026-12-13T06:00:00Z"),
            "question:alpha:Q1" to ms("2026-12-13T09:45:00Z"))
        val order = Inbox.items(sources(), seen, now).map { it.key }
        assertEquals(listOf("prompt:one:a-1", "answer:two", "question:alpha:Q1", "request:beta:2", "request:beta:1", "brief:b1", "proposal:p-1"), order)
        // never seen before: it is new, so it is the newest
        assertEquals("prompt:one:a-1", Inbox.items(sources(), seen - "prompt:one:a-1", now).first().key)
    }

    @Test fun `first seen is kept for items still there and dropped for items gone`() {
        val items = Inbox.items(sources(), emptyMap(), now)
        val seen = Inbox.stamp(items, mapOf("prompt:one:a-1" to 5L, "gone:x" to 6L), now)
        assertEquals(5L, seen["prompt:one:a-1"])
        assertEquals(now, seen["proposal:p-1"])
        assertFalse("gone:x" in seen)
        assertEquals(items.size, seen.size)
    }

    @Test fun `the filter chips - one per project with items, by name, a project's filter keeps only its own`() {
        val items = Inbox.items(sources(), emptyMap(), now)
        assertEquals(listOf("alpha", "beta"), Inbox.projects(items))
        assertEquals(setOf("prompt:one:a-1", "question:alpha:Q1"), Inbox.filter(items, "alpha").map { it.key }.toSet())
        assertEquals(items, Inbox.filter(items, null))
        // a folder spelled differently from the hub's name is the same project
        val mixed = Inbox.items(sources().copy(sessions = listOf(s("one", "/w/Alpha", prompt))), emptyMap(), now)
        assertEquals(listOf("alpha", "beta"), Inbox.projects(mixed).map { ProjectKey.of(it) })
        assertTrue(Inbox.filter(mixed, "alpha").any { it.key == "prompt:one:a-1" })
    }

    @Test fun `one badge count on the tab, the whole inbox`() {
        assertEquals(7, Inbox.count(Inbox.items(sources(), emptyMap(), now)))
        assertEquals(0, Inbox.count(Inbox.items(Inbox.Sources(), emptyMap(), now)))
    }

    // ---------------------------------------------------------------- the switcher

    @Test fun `projects with their sessions, most recent first, never the chief, unknown times after, in the hub's order`() {
        val sessions = listOf(s("a1", "/w/a"), s("b1", "/w/b"), s("a2", "/w/a"), s("bolin", "/w/chief"), s("c1", "/w/c"), s("b2", "/w/b"))
        val last = mapOf("a1" to 100L, "a2" to 300L, "b2" to 500L, "bolin" to 900L)
        val g = Switcher.groups(sessions, chief = "bolin", lastAt = last)
        assertEquals(listOf("/w/b", "/w/a", "/w/c"), g.map { it.dir })
        assertEquals(listOf("b2", "b1"), g[0].sessions.map { it.name })
        assertEquals(listOf("a2", "a1"), g[1].sessions.map { it.name })
        assertEquals(listOf("c1"), g[2].sessions.map { it.name })
    }


    // ---------------------------------------------------------------- the projects (review of 0.27.0, 2026-12-13)

    private val hubList = listOf(Board.Project("alpha", true), Board.Project("gizmo", true), Board.Project("solo", false))

    @Test fun `the projects are the hub's and the sessions', one each, matched by folder name, never the chief's`() {
        val list = ProjectHome.projects(listOf(s("a1", "/w/Alpha"), s("b1", "/w/beta"), s("bolin", "/w/chief"), s("a2", "/w/Alpha")), "bolin",
            hubList, folders = listOf("/srv/gizmo", "/w/other"))
        assertEquals(listOf("alpha", "beta", "gizmo", "solo"), list.map { it.key })
        val alpha = list[0]
        assertEquals("Alpha", alpha.name); assertEquals("/w/Alpha", alpha.dir); assertEquals("alpha", alpha.hub)
        assertNull(list[1].hub)   // a session's project the hub keeps nothing for
        // a hub project with no voice session: its folder from the server's folders when one matches, else none
        assertEquals("/srv/gizmo", list[2].dir); assertEquals("gizmo", list[2].hub)
        assertNull(list[3].dir); assertEquals("solo", list[3].hub)
        assertEquals("gizmo", ProjectHome.find(list, "Gizmo")?.hub)
        assertEquals("alpha", ProjectHome.find(list, "/x/alpha")?.key)
    }

    @Test fun `the current project is the active session's, until he picks another, a new active session takes it back`() {
        val list = ProjectHome.projects(listOf(s("a1", "/w/a"), s("b1", "/w/b")), null, listOf(Board.Project("solo", true)), emptyList())
        val active = s("a1", "/w/a")
        assertEquals("a", ProjectHome.current(null, active, list)?.key)
        assertEquals("b", ProjectHome.current(ProjectHome.Picked("b", "a1"), active, list)?.key)
        // a hub project with no session can be current
        assertEquals("solo", ProjectHome.current(ProjectHome.Picked("solo", "a1"), active, list)?.key)
        // he switched session since (by voice, say): the project follows the session again
        assertEquals("a", ProjectHome.current(ProjectHome.Picked("b", "zz"), active, list)?.key)
        // a picked project gone: the active one's
        assertEquals("a", ProjectHome.current(ProjectHome.Picked("gone", "a1"), active, list)?.key)
        // no active session: the picked one, else the first
        assertEquals("solo", ProjectHome.current(ProjectHome.Picked("solo", null), null, list)?.key)
        assertEquals("a", ProjectHome.current(null, null, list)?.key)
        assertNull(ProjectHome.current(null, null, emptyList()))
    }

    @Test fun `the Project tab is labelled with the current project's name, else Project`() {
        val list = ProjectHome.projects(listOf(s("g", "/home/x/goblinworks")), null, listOf(Board.Project("gizmo-app", true)), emptyList())
        assertEquals("Goblinworks", ProjectHome.tabLabel(list[0]))
        assertEquals("Gizmo-app", ProjectHome.tabLabel(list[1]))
        assertEquals("Project", ProjectHome.tabLabel(null))
    }

    // ---------------------------------------------------------------- the inbox, after review

    @Test fun `Bolin's own prompt is in the inbox, tagged Bolin, answered on its card`() {
        val ask = Protocol.Prompt("a-9", "question", null, null, "Wake the runner?", listOf("Yes", "No"))
        val items = Inbox.items(Inbox.Sources(sessions = listOf(s("bolin", "/w/chief", ask)), chief = "bolin"), emptyMap(), now)
        val it = items.single()
        assertEquals(Inbox.Kind.PROMPT, it.kind)
        assertNull(it.project)   // shown as Bolin's, never as a project's
        assertEquals(Inbox.Target.Chat("bolin"), it.target)
    }

    @Test fun `only Bolin's newest brief while unopened, older unopened ones stay in his Briefs list`() {
        val briefs = listOf(Protocol.Brief("b2", "2026-12-13T07:00:00Z", "morning", "New.", null, opened = false),
            Protocol.Brief("b1", "2026-12-12T19:00:00Z", "evening", "Old.", null, opened = false))
        assertEquals(listOf("brief:b2"), Inbox.items(Inbox.Sources(briefs = briefs), emptyMap(), now).map { it.key })
        val newestOpened = listOf(briefs[0].copy(opened = true), briefs[1])
        assertEquals(emptyList<String>(), Inbox.items(Inbox.Sources(briefs = newestOpened), emptyMap(), now).map { it.key })
    }

    @Test fun `the filter holds only while its chip is there and there is more than one`() {
        assertEquals("alpha", Inbox.effectiveFilter("alpha", listOf("Alpha", "beta")))
        assertNull(Inbox.effectiveFilter("alpha", listOf("alpha")))   // one chip: nothing to filter, all shown
        assertNull(Inbox.effectiveFilter("gone", listOf("alpha", "beta")))
        assertNull(Inbox.effectiveFilter(null, listOf("alpha", "beta")))
    }

    @Test fun `a read's result is kept when it is newer than the last one kept, even if a later read never finished`() {
        assertTrue(Inbox.takes(read = 3, applied = 2))
        assertTrue(Inbox.takes(read = 3, applied = 0))   // read 4 was cancelled: read 3 still lands
        assertFalse(Inbox.takes(read = 2, applied = 3))  // an older one after a newer: dropped
        assertFalse(Inbox.takes(read = 3, applied = 3))
    }

    // ---------------------------------------------------------------- the hub's requests

    @Test fun `the hub's requests list is read, and which need him`() {
        val raw = """{"requests":[
            {"id":"r1","n":1,"words":"Add a thing","state":"ready","stop":null,"byName":"Owner","updatedAt":"2026-12-13T10:00:00Z"},
            {"id":"r2","n":2,"words":"Fix it","state":"blocked","stop":{"for":"owner","why":"asked"},"byName":"Bolin","updatedAt":"2026-12-13T11:00:00Z"},
            {"n":3,"state":"filed"}
        ]}"""
        val list = Requests.parse(raw)!!
        assertEquals(listOf(1, 2), list.map { it.n })
        assertEquals("owner", list[1].stopFor)
        assertTrue(Requests.needsOwner(list[0]))
        assertTrue(Requests.needsOwner(list[1]))
        assertFalse(Requests.needsOwner(req(3, "blocked", "runner")))
        assertEquals("ready to ship", Requests.stateWord("ready"))
        assertNull(Requests.parse("not json"))
    }

    @Test fun `DECISIONS 99 - a request shows the model its last session ran on, and where that came from`() {
        val raw = """{"requests":[
            {"id":"r1","n":1,"words":"Fix the typo","state":"working","stop":null,"byName":"Owner","updatedAt":"2026-12-14T10:00:00Z",
             "sessions":[{"key":"0123456789abcdef","model":"opus","modelFrom":"runner.json models.build"},
                         {"key":"fedcba9876543210","model":"claude-fable-5-2","modelFrom":"the request","kind":"text"}]},
            {"id":"r2","n":2,"words":"New","state":"filed","stop":null,"byName":"Owner","updatedAt":"2026-12-14T10:00:00Z"},
            {"id":"r3","n":3,"words":"Odd","state":"working","stop":null,"byName":"Owner","updatedAt":"2026-12-14T10:00:00Z",
             "sessions":[{"key":"0123456789abcdef","model":null}]}
        ]}"""
        val list = Requests.parse(raw)!!
        assertEquals("claude-fable-5-2", list[0].model); assertEquals("the request", list[0].modelFrom)
        assertEquals("on claude-fable-5-2 · from the request", Requests.modelLine(list[0]))
        assertNull(Requests.modelLine(list[1]))
        assertNull(list[2].model); assertNull(Requests.modelLine(list[2]))
    }

    @Test fun `request 41 - a request stopped waiting on another job says which, so a stuck one is seen`() {
        val raw = """{"requests":[
            {"id":"r1","n":32,"words":"Needs #40","state":"blocked","stop":{"for":"waiting","why":"waiting","onRequest":null,"onPull":40},"byName":"Owner","updatedAt":"2026-12-14T10:00:00Z"},
            {"id":"r2","n":33,"words":"Needs 20","state":"blocked","stop":{"for":"waiting","why":"waiting","onRequest":20,"onPull":null},"byName":"Owner","updatedAt":"2026-12-14T10:00:00Z"},
            {"id":"r3","n":34,"words":"Asks","state":"blocked","stop":{"for":"owner","why":"asked","onRequest":null,"onPull":null},"byName":"Owner","updatedAt":"2026-12-14T10:00:00Z"},
            {"id":"r4","n":35,"words":"Was waiting","state":"filed","stop":{"for":"waiting","why":"waiting","onRequest":null,"onPull":40},"byName":"Owner","updatedAt":"2026-12-14T10:00:00Z"},
            {"id":"r5","n":36,"words":"Waits","state":"blocked","stop":{"for":"waiting","why":"waiting"},"byName":"Owner","updatedAt":"2026-12-14T10:00:00Z"}
        ]}"""
        val list = Requests.parse(raw)!!
        assertEquals(40, list[0].onPull); assertNull(list[0].onRequest)
        assertEquals("waiting on #40", Requests.stateLine(list[0]))
        assertEquals("waiting on request 20", Requests.stateLine(list[1]))
        assertEquals("stuck — it needs an answer", Requests.stateLine(list[2]))
        assertEquals("waiting to be picked up", Requests.stateLine(list[3])) // filed again: no longer waiting
        assertEquals("waiting on another job", Requests.stateLine(list[4]))
        assertFalse(Requests.needsOwner(list[0]))
    }
}
