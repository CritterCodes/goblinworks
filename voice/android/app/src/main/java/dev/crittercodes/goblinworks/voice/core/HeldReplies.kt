package dev.crittercodes.goblinworks.voice.core

import org.json.JSONArray
import org.json.JSONObject

/**
 * Replies from a notification not sent yet (review 1, 2026-12-11): the hub away, or the voice service off (a Reply
 * never starts the service: he may have pressed Exit, and from a car or a watch Android would refuse it the mic). Kept
 * in the app's preferences, so they last until the service is on and the hub takes them; ten minutes at most, after
 * which they would surprise him.
 */
object HeldReplies {
    const val KEPT_MS = 10 * 60_000L

    data class Held(val id: String, val session: String, val text: String, val at: Long) {
        /** The say frame, under its own id: the hub runs an id once, so a second try is harmless. */
        fun frame() = Protocol.say(id, text, typed = true, session = session)
    }

    fun encode(list: List<Held>): String = JSONArray().apply {
        for (h in list) put(JSONObject().put("id", h.id).put("session", h.session).put("text", h.text).put("at", h.at))
    }.toString()

    fun decode(raw: String?): List<Held> = try {
        val a = JSONArray(raw ?: return emptyList())
        (0 until a.length()).mapNotNull { i ->
            val o = a.optJSONObject(i) ?: return@mapNotNull null
            val id = o.optString("id"); val session = o.optString("session")
            if (id.isEmpty() || session.isEmpty()) null else Held(id, session, o.optString("text"), o.optLong("at"))
        }
    } catch (_: Exception) { emptyList() }

    /** (due: send now, old: tell him they were not sent). */
    fun split(list: List<Held>, now: Long): Pair<List<Held>, List<Held>> = list.partition { now - it.at <= KEPT_MS }

    /**
     * Replies sent to the hub, the newest `max` (round 4, 2026-12-11): one it refuses for good (the session was removed:
     * {type:"error", id, final:true}) is found by its id, so its line can say "not sent". Main thread only.
     */
    class Sent(private val max: Int = 20) {
        private val byId = LinkedHashMap<String, Held>()
        fun add(h: Held) { byId[h.id] = h; while (byId.size > max) byId.remove(byId.keys.first()) }
        /** The reply under `id`, once (null: not one of these). */
        fun refused(id: String): Held? = byId.remove(id)
    }
}
