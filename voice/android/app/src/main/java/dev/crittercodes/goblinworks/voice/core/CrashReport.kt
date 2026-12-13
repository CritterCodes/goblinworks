package dev.crittercodes.goblinworks.voice.core

import org.json.JSONObject
import java.io.PrintWriter
import java.io.StringWriter
import java.time.Instant

/**
 * A crash, as the app writes it while it dies and sends it to the hub on its next connect (2026-12-11: the app crashed
 * on the owner's phone with no log and no adb). Pure: `CrashCapture.kt` writes and reads the files.
 */
data class CrashReport(val id: String, val version: String, val at: String, val thread: String, val trace: String) {
    companion object {
        /** The hub takes up to 32 000 characters; the websocket a frame of 64 KB, and JSON escaping (tabs, newlines) can double a trace. */
        const val MAX_TRACE = 16_000
        const val MAX_FRAME_BYTES = 60_000

        fun of(e: Throwable, thread: String, version: String, nowMs: Long): CrashReport {
            val sw = StringWriter()
            runCatching { PrintWriter(sw).use { e.printStackTrace(it) } }
            val trace = sw.toString().ifBlank { e.toString() }
            return CrashReport("c-$nowMs-${(e.javaClass.name.hashCode() and 0xffff).toString(16)}", version,
                Instant.ofEpochMilli(nowMs).toString(), thread, trace.take(MAX_TRACE))
        }

        fun decode(raw: String): CrashReport? = try {
            val j = JSONObject(raw)
            val id = j.optString("id"); val trace = j.optString("trace")
            if (id.isEmpty() || trace.isBlank()) null
            else CrashReport(id, j.optString("version"), j.optString("at"), j.optString("thread"), trace)
        } catch (_: Exception) { null }
    }

    fun encode(): String = JSONObject().put("id", id).put("version", version).put("at", at).put("thread", thread).put("trace", trace).toString()

    /**
     * The frame for the hub, under its 64 KB websocket limit in bytes (escaping and non-ASCII text can make a trace
     * several times its length): the trace is cut until it fits. Null: it can't (then the report is dropped, or it
     * would close the link on every connect).
     */
    fun frame(): String? {
        var t = trace
        while (true) {
            val f = JSONObject(copy(trace = t).encode()).put("type", "crash").toString()
            if (f.toByteArray(Charsets.UTF_8).size < MAX_FRAME_BYTES) return f
            if (t.length < 200) return null
            t = t.take(t.length * 2 / 3)
        }
    }
}
