package dev.crittercodes.goblinworks.voice.core

import org.json.JSONObject

/**
 * Ship (DECISIONS 80, app 0.29.0): a project's open pull requests, as the hub reads them on GitHub with its own sign-in
 * (GET /projects/<p>/ship, devteam/src/ship.mjs), each with the hub's verdict in one line — "Safe to merge" (green) or
 * "Waiting on …" (amber: checks running, checks red, conflicts, a hold and who put it and why), or a grey "Checking…" while
 * GitHub still works out whether it merges (app 0.29.1). Merge and Close need the
 * phone's own key ([PhoneKey]); the hub refuses a Merge that isn't safe unless he chose "Merge anyway".
 */
object Ship {
    /** Its section on Ops. */
    const val SECTION = "ship"

    /** GREY: only GitHub still working out whether it merges (UNKNOWN, transient; app 0.29.1). */
    enum class Tone { GREEN, AMBER, GREY }

    /** How Merge looks: the lime primary only on a safe card; otherwise a quiet "Merge anyway…" (app 0.29.1). */
    enum class MergeLook { PRIMARY, QUIET }

    const val UNKNOWN_KIND = "mergeable-unknown"
    const val CHECKING = "Checking…"

    data class Hold(val by: String, val reason: String?)
    data class Pull(
        val number: Int, val title: String, val url: String?, val author: String?,
        /** The runner's request it was built for (its body's `Request:` line), and that request's number on the hub. */
        val request: String?, val requestN: Int?,
        val branch: String?, val checks: String, val review: String, val mergeable: String, val hold: Hold?,
        val safe: Boolean, val line: String, val updatedAt: String?,
        /** What it waits on, by kind (devteam/src/ship.mjs), and whether GitHub is still working out whether it merges. */
        val waiting: List<String> = emptyList(), val checking: Boolean = false,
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
                .let { p ->
                    val w = o.optJSONArray("waitingOn")
                    val kinds = if (w == null) emptyList() else (0 until w.length()).mapNotNull { j -> w.optJSONObject(j)?.optString("kind")?.ifEmpty { null } }
                    // an older hub (0.29.0) sends no `checking`: its waitingOn says it
                    p.copy(waiting = kinds, checking = o.optBoolean("checking", false) || UNKNOWN_KIND in kinds)
                }
        }
    }

    /** Only the checking waits: nothing to do but let GitHub finish. */
    private fun onlyChecking(p: Pull) = !p.safe && p.checking && p.waiting.all { it == UNKNOWN_KIND }

    fun tone(p: Pull): Tone = if (p.safe) Tone.GREEN else if (onlyChecking(p)) Tone.GREY else Tone.AMBER

    /** The verdict's line as shown: "Checking…" when that is all (an older hub says it the long way). */
    fun shown(p: Pull): String = if (onlyChecking(p)) CHECKING else p.line

    /** A grey note under an amber line when GitHub is also still checking; null otherwise. */
    fun alsoChecking(p: Pull): String? = if (p.checking && !p.safe && !onlyChecking(p)) "Checking whether it merges…" else null

    fun mergeLook(p: Pull): MergeLook = if (p.safe) MergeLook.PRIMARY else MergeLook.QUIET
    fun mergeLabel(p: Pull): String = if (p.safe) "Merge" else "Merge anyway…"

    /** The "Merge anyway?" question's words. */
    fun anywayWhy(p: Pull): String =
        if (onlyChecking(p)) "GitHub is still checking whether it merges. Merge it only if you mean to."
        else "It is not safe to merge: ${p.line.removePrefix("Waiting on ").let { "waiting on $it" }}. Merge it only if you mean to."

    /** Any card still checking: the app reads the list once more (~12 s later), so the cards settle. */
    fun anyChecking(pulls: Map<String, List<Pull>>): Boolean = pulls.values.any { l -> l.any { !it.safe && it.checking } }

    /** "#7 · builder-bot · request req_…" (its number on the hub when known: "request #3"). */
    fun byline(p: Pull): String = listOfNotNull("#${p.number}", p.author,
        p.requestN?.let { "request #$it" } ?: p.request?.let { "request $it" }).joinToString(" · ")

    fun mergeBody(anyway: Boolean): String = if (anyway) JSONObject().put("anyway", true).toString() else "{}"
    fun closeBody(reason: String): String = JSONObject().put("reason", reason.trim()).toString()
}
