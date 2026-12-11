package dev.crittercodes.goblinworks.voice.core

import org.json.JSONObject

/**
 * The owner's words (and spoken commands) sent to the hub but not yet acked (critic item 11, 2026-12-11): when the
 * phone drops off the network just after sending, they are sent again after the reconnect, naming the session they
 * were spoken to. The hub acks every say by id ({type:"ack", id}), commands included, and never runs, stores or
 * delivers an id twice (review 1: a replayed "go back" switched his session). Main thread only.
 */
class Unechoed {
    companion object {
        /** Words older than this are not sent again: said that long ago, they would surprise him. */
        const val MAX_AGE_MS = 10 * 60_000L
        const val MAX_KEPT = 20

        fun sayId(frame: String): String? = try {
            JSONObject(frame).takeIf { it.optString("type") == "say" }?.optString("id")?.ifEmpty { null }
        } catch (_: Exception) { null }
    }

    private class Sent(val frame: String, val at: Long, val session: String?)
    private val waiting = LinkedHashMap<String, Sent>()   // id → what went out
    /** The hub's active session, from its sessions frames: where words go when they name none. */
    private var active: String? = null

    /** A frame went out: tracked when it is a say. */
    fun sent(frame: String, now: Long = System.currentTimeMillis()) {
        val id = sayId(frame) ?: return
        if (waiting.containsKey(id)) return
        waiting[id] = Sent(frame, now, active)
        while (waiting.size > MAX_KEPT) waiting.remove(waiting.keys.first())
    }

    /** A frame came in: an ack (or his own message echoed) means it arrived. */
    fun received(raw: String) {
        val j = try { JSONObject(raw) } catch (_: Exception) { return }
        when (j.optString("type")) {
            "ack" -> j.optString("id").ifEmpty { null }?.let { waiting.remove(it) }
            "message" -> if (j.optString("from") == "you") j.optString("id").ifEmpty { null }?.let { waiting.remove(it) }
            "sessions" -> active = if (j.isNull("active")) null else j.optString("active").ifEmpty { null }
        }
    }

    /** After a reconnect (and the hub's catch-up): what to send again, oldest first, each naming its session. */
    fun toResend(now: Long = System.currentTimeMillis()): List<String> {
        waiting.entries.removeAll { now - it.value.at > MAX_AGE_MS }
        return waiting.values.map { s ->
            val j = JSONObject(s.frame)
            if (!j.has("session") && s.session != null) j.put("session", s.session)
            j.toString()
        }
    }
}
