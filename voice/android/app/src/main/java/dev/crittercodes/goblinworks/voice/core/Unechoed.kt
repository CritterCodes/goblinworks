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

    /**
     * `lastSent`: when it last went out (a resend starts its clock again). `answered`: the hub said it could not take
     * it ({type:"error", id}): the hub is alive, so it is not overdue, but the words are kept for the next connect.
     */
    private class Sent(val frame: String, val at: Long, val session: String?, var lastSent: Long = at, var answered: Boolean = false)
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

    /**
     * Words sent `ms` ago or more with no answer from the hub (call round 2, 2026-12-11): the socket is likely dead
     * though it looks open (a network change, a sleeping radio). The caller reconnects; they go again after.
     */
    fun overdue(now: Long = System.currentTimeMillis(), ms: Long): Boolean =
        waiting.values.any { !it.answered && now - it.lastSent >= ms }

    /** A frame came in: an ack (or his own message echoed) means it arrived. */
    fun received(raw: String) {
        val j = try { JSONObject(raw) } catch (_: Exception) { return }
        when (j.optString("type")) {
            "ack" -> j.optString("id").ifEmpty { null }?.let { waiting.remove(it) }
            // `final`: the hub will never take them (round 4: the session they name is gone): not sent again
            "error" -> j.optString("id").ifEmpty { null }?.let { if (j.optBoolean("final", false)) waiting.remove(it) else waiting[it]?.answered = true }
            "message" -> if (j.optString("from") == "you") j.optString("id").ifEmpty { null }?.let { waiting.remove(it) }
            "sessions" -> active = if (j.isNull("active")) null else j.optString("active").ifEmpty { null }
        }
    }

    /** After a reconnect (and the hub's catch-up): what to send again, oldest first, each naming its session. */
    fun toResend(now: Long = System.currentTimeMillis()): List<String> {
        waiting.entries.removeAll { now - it.value.at > MAX_AGE_MS }
        return waiting.values.map { s ->
            s.lastSent = now; s.answered = false
            val j = JSONObject(s.frame)
            if (!j.has("session") && s.session != null) j.put("session", s.session)
            j.toString()
        }
    }
}
