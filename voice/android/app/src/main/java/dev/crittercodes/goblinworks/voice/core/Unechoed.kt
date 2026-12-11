package dev.crittercodes.goblinworks.voice.core

import org.json.JSONObject

/**
 * The owner's words sent to the hub but not yet echoed back as his message (critic item 11, 2026-12-11): when the
 * phone drops off the network just after sending, they are sent again after the reconnect. The hub keeps a message
 * id once, so a second copy of words it did get is not stored or delivered twice. Main thread only.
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

    private val waiting = LinkedHashMap<String, Pair<String, Long>>()   // id → (frame, when sent)

    /** A frame went out: tracked when it is his words. */
    fun sent(frame: String, now: Long = System.currentTimeMillis()) {
        val id = sayId(frame) ?: return
        waiting[id] = frame to now
        while (waiting.size > MAX_KEPT) waiting.remove(waiting.keys.first())
    }

    /** A frame came in: his own message echoed back means it arrived. */
    fun received(raw: String) {
        val j = try { JSONObject(raw) } catch (_: Exception) { return }
        if (j.optString("type") == "message" && j.optString("from") == "you") j.optString("id").ifEmpty { null }?.let { waiting.remove(it) }
    }

    /** After a reconnect (and the hub's catch-up): what to send again, oldest first. Old ones are dropped. */
    fun toResend(now: Long = System.currentTimeMillis()): List<String> {
        waiting.entries.removeAll { now - it.value.second > MAX_AGE_MS }
        return waiting.values.map { it.first }
    }
}
