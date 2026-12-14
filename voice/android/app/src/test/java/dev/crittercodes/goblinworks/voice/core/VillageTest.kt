package dev.crittercodes.goblinworks.voice.core

import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The goblin village as the world (DECISIONS 83, app 0.30.0): the bundle the app hands the page (plain, reduced fields
 * only), the event history's cursor and a hub without one, the calls into the page, and where a tap goes.
 */
class VillageTest {
    private fun s(name: String, dir: String) = Protocol.Session(name, dir, false, true, null, null, null)
    private val projects = listOf(ProjectRef("example", "Example", "/w/Example", "example"), ProjectRef("goblinworks", "Goblinworks", null, "Goblinworks"))
    private fun req(n: Int, state: String, machine: String?) = Requests.Request("r$n", n, "secret words $n", state, null, "Owner", "2026-12-13T10:00:00Z", machine)
    private fun pull(n: Int, checks: String, hold: Ship.Hold? = null, safe: Boolean = false) =
        Ship.Pull(n, "title $n", "https://example.invalid/$n", "someone", null, null, "b", checks, "", "MERGEABLE", hold, safe, "", null)

    @Test fun `the bundle holds only plain fields, by the names the app shows`() {
        val usage = Protocol.Frame.Usage(true, listOf(Protocol.UsageAccount(null, "home", null, true, null, false,
            Protocol.UsageWindow(12.0, "2026-12-13T14:00:00Z"), Protocol.UsageWindow(40.0, null), emptyList(), 0.0, emptyList(), null, null)),
            autoSwitch = Protocol.AutoSwitch(90.0, null))
        val raw = Village.bundle("  Ada ", "chief", projects, listOf(s("example-dev", "/w/Example"), s("chief", "/w/chief"), s("loose", "/w/Other")),
            mapOf("example" to listOf(req(7, "working", "laptop"), req(8, "filed", null))),
            mapOf("Goblinworks" to listOf(pull(6, "red"), pull(8, "green", Ship.Hold("Claude", "review")), pull(9, "green", safe = true))), usage)
        val o = JSONObject(raw)
        assertEquals("Ada", o.getJSONObject("founder").getString("name"))
        assertEquals("chief", o.getJSONObject("chief").getString("name"))
        assertEquals(listOf("Example", "Goblinworks"), names(o.getJSONArray("projects")))
        // the chief is never a desk goblin; a session outside the listed projects keeps its folder's name
        val sessions = o.getJSONArray("sessions")
        assertEquals(2, sessions.length())
        assertEquals("Example", sessions.getJSONObject(0).getString("project"))
        assertEquals("Other", sessions.getJSONObject(1).getString("project"))
        // requests by the shown name, with their machine; never their words
        val r = o.getJSONObject("requests").getJSONArray("Example")
        assertEquals(7, r.getJSONObject(0).getInt("n")); assertEquals("laptop", r.getJSONObject(0).getString("machine"))
        assertTrue(r.getJSONObject(1).isNull("machine"))
        assertFalse(raw.contains("secret words"))
        assertFalse(raw.contains("example.invalid"))
        val p = o.getJSONObject("pulls").getJSONArray("Goblinworks")
        assertEquals(listOf(true, false, false), (0 until 3).map { p.getJSONObject(it).getBoolean("red") })
        assertEquals(listOf(false, true, false), (0 until 3).map { p.getJSONObject(it).getBoolean("held") })
        assertTrue(p.getJSONObject(2).getBoolean("safe"))
        val a = o.getJSONObject("usage").getJSONArray("accounts").getJSONObject(0)
        assertEquals(1, a.getInt("number"))
        assertEquals(40.0, a.getJSONObject("sevenDay").getDouble("pct"), 0.0)
        assertEquals(90.0, o.getJSONObject("usage").getJSONObject("autoSwitch").getDouble("threshold"), 0.0)
    }

    @Test fun `the village's two feeds ride in the bundle as the hub sent them, his others stay out`() {
        val feeds = ChiefFeeds.parseAll(org.json.JSONArray("""[
            {"name":"goblin-goods","title":"Goblin Goods","updatedAt":1000,"receivedAt":1000,
             "data":{"asOf":"2026-12-14T04:55:19Z","listings":{"etsy":3},"team":[{"role":"scout","state":"working"}]}},
            {"name":"quill","updatedAt":2000,"receivedAt":2000,"data":{"connected":true,"unreadForQuill":2}},
            {"name":"other","updatedAt":3000,"data":{"week":{"views":1}}}]"""))
        val o = JSONObject(Village.bundle("Ada", "chief", projects, emptyList(), emptyMap(), emptyMap(), null, feeds))
        val f = o.getJSONArray("feeds")
        assertEquals(listOf("goblin-goods", "quill"), (0 until f.length()).map { f.getJSONObject(it).getString("name") }.sorted())
        val goods = (0 until f.length()).map { f.getJSONObject(it) }.first { it.getString("name") == "goblin-goods" }
        assertEquals(1000L, goods.getLong("updatedAt"))
        assertEquals("scout", goods.getJSONObject("data").getJSONArray("team").getJSONObject(0).getString("role"))
        assertEquals(3, goods.getJSONObject("data").getJSONObject("listings").getInt("etsy"))
        // no chief: no feeds
        assertEquals(0, JSONObject(Village.bundle("Ada", null, projects, emptyList(), emptyMap(), emptyMap(), null, feeds)).getJSONArray("feeds").length())
        // before any feed: an empty list
        assertEquals(0, JSONObject(Village.bundle("Ada", "chief", projects, emptyList(), emptyMap(), emptyMap(), null)).getJSONArray("feeds").length())
    }

    @Test fun `no name, no chief, no usage - the page's defaults`() {
        val o = JSONObject(Village.bundle(" ", null, emptyList(), emptyList(), emptyMap(), emptyMap(), Protocol.Frame.Usage(false, emptyList())))
        assertEquals(Village.FOUNDER, o.getJSONObject("founder").getString("name"))
        assertTrue(o.isNull("chief")); assertTrue(o.isNull("usage"))
        assertEquals(0, o.getJSONArray("projects").length())
    }

    private fun names(a: JSONArray) = (0 until a.length()).map { a.getJSONObject(it).getString("name") }

    @Test fun `calls into the page escape the line separators JSON allows`() {
        val call = Village.hubCall("{\"x\":\"a\u2028b\u2029c\"}")
        assertTrue(call.startsWith("window.GoblinTown&&GoblinTown.hub(JSON.parse(\""))
        // a "__proto__" project stays an ordinary key: the bundle goes in as a string the page parses
        assertTrue(Village.hubCall("{\"__proto__\":1}").contains("JSON.parse(\"{\\\"__proto__\\\":1}\")"))
        assertFalse(call.contains(" ")); assertFalse(call.contains(" "))
        assertTrue(call.contains("\\u2028"))
        assertEquals("window.GoblinTown&&GoblinTown.setRunning&&GoblinTown.setRunning(false)", Village.runningCall(false))
    }

    @Test fun `the event history's cursor - from the hub's newest id, then after the last id`() {
        val page = Village.parseEvents("""{"events":[{"id":5,"at":"2026-12-13T10:00:00Z","type":"pr.merged","data":{"number":2}}],"last":5,"more":true}""")!!
        assertEquals(1, page.count); assertEquals(5L, page.last); assertTrue(page.more); assertTrue(page.touchesWork)
        assertNull(Village.since(null))
        assertEquals("5", Village.since(Village.next(null, page)))
        // nothing new after a time: last is null, the cursor stays
        val empty = Village.parseEvents("""{"events":[],"last":null,"more":false}""")!!
        assertNull(Village.next(null, empty)); assertEquals(9L, Village.next(9L, empty)); assertFalse(empty.touchesWork)
        assertFalse(Village.parseEvents("""{"events":[{"id":6,"type":"runner.up"}],"last":6}""")!!.touchesWork)
        assertNull(Village.parseEvents("not json")); assertNull(Village.parseEvents("""{"no":"events"}"""))
    }

    @Test fun `a hub without the event history (404) is no events yet, quietly`() {
        val hub = MockWebServer(); hub.start()
        try {
            hub.enqueue(MockResponse().setResponseCode(404).setBody("""{"error":"No such address."}"""))
            hub.enqueue(MockResponse().setBody("""{"events":[],"last":12,"more":false}"""))
            val c = BoardClient(ServerSettings("ws://127.0.0.1:${hub.port}/ws", "k".repeat(40)))
            val r = c.events("2026-12-13T10:00:00Z")
            assertTrue(r is BoardClient.Reply.Failed && r.problem.kind == BoardClient.Kind.NO_EVENTS)
            val ok = c.events("12")
            assertTrue(ok is BoardClient.Reply.Ok && ok.value.last == 12L)
            val a = hub.takeRequest(); val b = hub.takeRequest()
            assertEquals("/events?since=2026-12-13T10%3A00%3A00Z&limit=100", a.path)
            assertEquals("Bearer ${"k".repeat(40)}", a.getHeader("Authorization"))
            assertEquals("/events?since=12&limit=100", b.path)
        } finally { runCatching { hub.shutdown() } }
    }

    @Test fun `a tap opens the matching place`() {
        assertEquals(Village.Go.World(Workshop.Pick.Chief), Village.tap("""{"type":"chief"}""", projects))
        assertEquals(Village.Go.World(Workshop.Pick.Room("example")), Village.tap("""{"type":"project","project":"Example"}""", projects))
        assertEquals(Village.Go.World(Workshop.Pick.Room("newone")), Village.tap("""{"type":"project","project":"NewOne"}""", projects))
        assertEquals(Village.Go.Project("Example", "requests"), Village.tap("""{"type":"builder","name":"Request 7","project":"Example","parcel":7}""", projects))
        assertEquals(Village.Go.Dock, Village.tap("""{"type":"dock"}""", projects))
        assertEquals(Village.Go.Usage, Village.tap("""{"type":"usage"}""", projects))
        assertEquals(Village.Go.Usage, Village.tap("""{"type":"trouble","kind":"silo"}""", projects))
        assertNull(Village.tap("""{"type":"gate","project":"Example","gate":"Beta"}""", projects))
        assertNull(Village.tap("""{"type":"builder"}""", projects))
        assertNull(Village.tap("nonsense", projects))
    }
}
