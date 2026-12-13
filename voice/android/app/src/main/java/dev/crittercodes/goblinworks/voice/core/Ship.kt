package dev.crittercodes.goblinworks.voice.core

import org.json.JSONObject

/**
 * Ship (DECISIONS 80, app 0.29.0): a project's open pull requests, as the hub reads them on GitHub with its own sign-in
 * (GET /projects/<p>/ship, devteam/src/ship.mjs), each with the hub's verdict in one line — "Safe to merge" (green) or
 * "Waiting on …" (amber: checks running, checks red, conflicts, a hold and who put it and why). Merge and Close need the
 * phone's own key ([PhoneKey]); the hub refuses a Merge that isn't safe unless he chose "Merge anyway".
 */
object Ship {
    /** Its section on Ops. */
    const val SECTION = "ship"

    enum class Tone { GREEN, AMBER }

    data class Hold(val by: String, val reason: String?)
    data class Pull(
        val number: Int, val title: String, val url: String?, val author: String?,
        /** The runner's request it was built for (its body's `Request:` line), and that request's number on the hub. */
        val request: String?, val requestN: Int?,
        val branch: String?, val checks: String, val review: String, val mergeable: String, val hold: Hold?,
        val safe: Boolean, val line: String, val updatedAt: String?,
    )

    fun parse(raw: String): List<Pull>? {
        val arr = runCatching { JSONObject(raw).optJSONArray("pulls") }.getOrNull() ?: return null
        return (0 until arr.length()).mapNotNull { i ->
            val o = arr.optJSONObject(i) ?: return@mapNotNull null
            val n = o.optInt("number", 0).takeIf { it > 0 } ?: return@mapNotNull null
            fun s(k: String) = if (o.isNull(k)) null else o.optString(k).ifEmpty { null }
            val hold = o.optJSONObject("hold")?.let { h -> Hold(h.optString("by").ifEmpty { "someone" }, if (h.isNull("reason")) null else h.optString("reason").ifEmpty { null }) }
            Pull(n, o.optString("title"), s("url"), s("author"), s("request"), o.optInt("requestN", 0).takeIf { it > 0 }, s("branch"),
                o.optJSONObject("checks")?.optString("state")?.ifEmpty { null } ?: "none", o.optString("review"), o.optString("mergeable"), hold,
                o.optBoolean("safe", false), o.optString("line").ifEmpty { if (o.optBoolean("safe", false)) "Safe to merge" else "Waiting" }, s("updatedAt"))
        }
    }

    fun tone(p: Pull): Tone = if (p.safe) Tone.GREEN else Tone.AMBER

    /** "#7 · builder-bot · request req_…" (its number on the hub when known: "request #3"). */
    fun byline(p: Pull): String = listOfNotNull("#${p.number}", p.author,
        p.requestN?.let { "request #$it" } ?: p.request?.let { "request $it" }).joinToString(" · ")

    fun mergeBody(anyway: Boolean): String = if (anyway) JSONObject().put("anyway", true).toString() else "{}"
    fun closeBody(reason: String): String = JSONObject().put("reason", reason.trim()).toString()
}
