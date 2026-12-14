package dev.crittercodes.goblinworks.voice.core

import org.json.JSONArray
import org.json.JSONObject

/*
 * The goblin village as the app's world (DECISIONS 83, app 0.30.0): the page in assets/village, shown in a web view
 * behind Chat · Bolin · Ops. The page holds no token and reads nothing off the phone: the app gathers what it already
 * reads from the hub, reduces it to plain fields here (the bundle), and hands it in; it polls the hub's event history
 * (GET /events, DECISIONS 82) and hands new events in; a tap comes back as a small JSON card, read here into where the
 * app goes. The rules are here, out of the screen code, so they are unit-tested (VillageTest).
 */
object Village {
    /** The page, from the app's assets; `#embed`: no demo, no page chrome, taps to the app. */
    const val URL = "file:///android_asset/village/index.html#embed"
    /** The one object the page may call: one method, `tap(json)`. */
    const val BRIDGE = "GoblinBridge"
    /** The name on the founder's hall before he gives one (Settings › Your name in the world). */
    const val FOUNDER = "Founder"

    /** How often the app's view of the hub (requests, pull requests, boards) is read again while the world shows. */
    const val SNAPSHOT_MS = 120_000L
    /** How often the event history is asked for new events while the world shows. */
    const val EVENTS_MS = 5_000L
    /** A hub without an event history yet (404): asked again this much later, quietly. */
    const val NO_EVENTS_MS = 300_000L

    /**
     * The bundle the page turns into a snapshot (TownAdapters.fromHub): the founder's name (the app's setting), the
     * chief's name (the hub's), the projects in the app's order, the voice sessions by project, the requests being built
     * and their machines, the open pull requests (red or held, safe), and the usage reading. Only these plain fields: no
     * request's words, no token, no address. And the chief's two village feeds ([FEEDS]: his shop's market stall and
     * Quill's Scribe's Hall, 2026-12-14) as the hub sent them ({name, updatedAt, receivedAt, data}): the page reads them
     * as untrusted text (TownAdapters.fromFeeds). His other feeds stay out.
     */
    fun bundle(
        founder: String?, chief: String?, projects: List<ProjectRef>, sessions: List<Protocol.Session>,
        requests: Map<String, List<Requests.Request>>, pulls: Map<String, List<Ship.Pull>>, usage: Protocol.Frame.Usage?,
        feeds: List<ChiefFeeds.Feed> = emptyList(),
    ): String {
        // the hub's name for a project → the name the app shows (requests and pulls are kept by the hub's name)
        fun shown(hub: String) = projects.firstOrNull { it.hub == hub }?.name ?: projects.firstOrNull { it.key == ProjectKey.of(hub) }?.name ?: hub
        val o = JSONObject()
        o.put("founder", JSONObject().put("name", founder?.trim()?.ifEmpty { null } ?: FOUNDER))
        o.put("chief", chief?.let { JSONObject().put("name", it) } ?: JSONObject.NULL)
        o.put("projects", JSONArray().apply { for (p in projects) put(JSONObject().put("name", p.name)) })
        o.put("sessions", JSONArray().apply {
            for (s in sessions) if (s.name != chief) {
                val p = projects.firstOrNull { it.key == ProjectKey.of(s.dir) }?.name ?: ProjectKey.name(s.dir)
                put(JSONObject().put("name", s.name).put("project", p))
            }
        })
        o.put("requests", JSONObject().apply {
            for ((hub, list) in requests) put(shown(hub), JSONArray().apply {
                for (r in list) put(JSONObject().put("n", r.n).put("state", r.state).put("machine", r.machine ?: JSONObject.NULL))
            })
        })
        o.put("pulls", JSONObject().apply {
            for ((hub, list) in pulls) put(shown(hub), JSONArray().apply {
                for (p in list) put(JSONObject().put("number", p.number).put("safe", p.safe)
                    .put("red", p.checks == "red").put("held", p.hold != null))
            })
        })
        o.put("usage", usage?.takeIf { it.available }?.let { u ->
            JSONObject().put("accounts", JSONArray().apply {
                for ((i, a) in u.accounts.withIndex()) put(JSONObject().put("number", a.number ?: (i + 1)).put("active", a.active)
                    .put("fiveHour", window(a.fiveHour)).put("sevenDay", window(a.sevenDay)))
            }).put("autoSwitch", u.autoSwitch?.let { JSONObject().put("threshold", it.threshold) } ?: JSONObject.NULL)
        } ?: JSONObject.NULL)
        o.put("feeds", JSONArray().apply {
            if (chief != null) for (f in feeds) if (f.name in FEEDS) {
                val data = f.data?.let { runCatching { JSONObject(it) }.getOrNull() } ?: JSONObject()
                put(JSONObject().put("name", f.name).put("updatedAt", f.updatedAt ?: JSONObject.NULL)
                    .put("receivedAt", f.receivedAt ?: JSONObject.NULL).put("title", f.title).put("data", data))
            }
        })
        return o.toString()
    }

    /** The chief's feeds the village shows: his shop (the market stall) and Quill (the Scribe's Hall). */
    val FEEDS = setOf("goblin-goods", "quill")

    private fun window(w: Protocol.UsageWindow?): Any = w?.let {
        JSONObject().put("pct", it.pct ?: JSONObject.NULL).put("resetsAt", it.resetsAt ?: JSONObject.NULL)
    } ?: JSONObject.NULL

    /** The page's two calls: the JSON as a quoted string (its line separators escaped) the page parses. */
    // Passed as a quoted string and parsed in the page: an object literal would treat a "__proto__" key specially.
    fun hubCall(bundle: String): String = "window.GoblinTown&&GoblinTown.hub(JSON.parse(${jsString(bundle)}))"
    fun eventsCall(events: String): String = "window.GoblinTown&&GoblinTown.hubEvents(JSON.parse(${jsString(events)}))"
    // Android's own org.json may leave the two line separators as they are (the JVM's escapes them): escaped either way.
    private fun jsString(s: String) = org.json.JSONObject.quote(s).replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")
    fun runningCall(on: Boolean): String = "window.GoblinTown&&GoblinTown.setRunning&&GoblinTown.setRunning($on)"
    /** Asked once the page has loaded: "true" when the village started (else the drawn world is shown instead). */
    /** The page's own account of itself (engine.js api.diag): asked once a run, a few seconds after it loaded. */
    const val DIAG = "window.GoblinTown&&GoblinTown.diag?GoblinTown.diag():'no diag'"
    const val READY_CHECK = "typeof window.GoblinTown==='object'&&typeof GoblinTown.hub==='function'&&typeof GoblinTown.setRunning==='function'"
    // ---- the event history -------------------------------------------------------------------------------------

    /** One answer of GET /events: the events as JSON (passed to the page as they are), the cursor, whether more wait. */
    data class EventPage(val events: String, val count: Int, val last: Long?, val more: Boolean,
                         /** One of them changes the hub's side the bundle shows (a request, a pull request, a build session). */
                         val touchesWork: Boolean = false)

    private val WORK = listOf("request.", "pr.", "session.")

    fun parseEvents(raw: String): EventPage? {
        val o = runCatching { JSONObject(raw) }.getOrNull() ?: return null
        val arr = o.optJSONArray("events") ?: return null
        val last = if (o.isNull("last")) null else o.optLong("last", -1).takeIf { it >= 0 }
        val types = (0 until arr.length()).mapNotNull { arr.optJSONObject(it)?.optString("type") }
        val work = types.any { t -> WORK.any { t.startsWith(it) } }
        return EventPage(arr.toString(), arr.length(), last, o.optBoolean("more", false), work)
    }

    /**
     * Where the next read starts: after the last id seen. Before any, null: the first read asks for the hub's newest
     * event alone (no since, limit 1) and starts after it, so the world shows what happens from when it opened, by the
     * hub's own ids (never the phone's clock, which may be off from the hub's).
     */
    fun since(last: Long?): String? = last?.toString()

    /** The cursor after a read: the page's `last` (the hub gives the since's id back when nothing is new), else as it was. */
    fun next(prev: Long?, page: EventPage): Long? = page.last ?: prev

    // ---- taps ------------------------------------------------------------------------------------------------------

    /** Where a tap in the village takes the app. */
    sealed interface Go {
        data class World(val pick: Workshop.Pick) : Go
        /** The project's section on Ops (by the project's name as the page knows it). */
        data class Project(val name: String, val section: String?) : Go
        /** The current project's Ship (the dock). */
        data object Dock : Go
        data object Usage : Go
    }

    /**
     * A tap's card (the page's hostCard: {type, project?, name?, machine?, parcel?, kind?}) → where to go; null for a
     * card with nothing in the app (a launch's gate) or one that cannot be read.
     */
    fun tap(json: String, projects: List<ProjectRef>): Go? {
        val o = runCatching { JSONObject(json) }.getOrNull() ?: return null
        fun s(k: String) = if (o.isNull(k)) null else o.optString(k).ifEmpty { null }
        fun key(name: String) = projects.firstOrNull { it.name == name }?.key ?: ProjectKey.of(name)
        return when (s("type")) {
            "chief" -> Go.World(Workshop.Pick.Chief)
            "project" -> s("project")?.let { Go.World(Workshop.Pick.Room(key(it))) }
            "builder" -> s("project")?.let { Go.Project(it, "requests") }
            "dock" -> Go.Dock
            "usage" -> Go.Usage
            "trouble" -> when (s("kind")) { "silo" -> Go.Usage; "parcel" -> Go.Dock; else -> null }
            else -> null
        }
    }
}
