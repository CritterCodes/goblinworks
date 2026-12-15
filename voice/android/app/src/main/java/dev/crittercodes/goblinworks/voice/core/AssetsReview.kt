package dev.crittercodes.goblinworks.voice.core

import org.json.JSONArray
import org.json.JSONObject

/**
 * Assets review (request 36; the owner via Bolin, 2026-12-14: "Build a Goblin Goods tab in the owner's app … Start
 * small: gallery plus approve queue first"). The chief sends a set of assets to the hub (pictures, a status each, a
 * critic's notes); the hub tells the phones which sets there are ({type:"assetSets"}); the app reads a set's manifest and
 * pictures over HTTP (GET /chief/assets/<set>, …/files/<path>) and gives verdicts (POST …/verdicts). The Ops sheet has
 * a chip per set, named by its title ("Goblin Goods" comes from the data). On its page: **Needs your eye** (the
 * critic-passed assets, Approve / Request changes) on top, then the gallery (every asset, a status chip each).
 * Read leniently; kept out of the screen code to be tested.
 */
object AssetsReview {
    const val DRAFT = "draft"
    const val CRITIC_PASSED = "critic_passed"
    const val OWNER_APPROVED = "owner_approved"
    const val CHANGES_REQUESTED = "changes_requested"
    const val NOTE_MAX = 2000
    /** The Desk's chip id of a set: kept apart from the project sections' ids. */
    const val CHIP_PREFIX = "assets:"

    /** `revision`: the set's, new with every upload (Codex on #44): its pictures are read and kept by it. */
    data class SetInfo(val set: String, val title: String, val waiting: Int, val receivedAt: Long?, val revision: String?)
    /** `rev`: the asset's revision (its pictures' bytes, words and `updated`); a verdict names the one looked at. */
    data class Asset(val id: String, val name: String, val status: String, val images: List<String>, val critic: String?, val updated: String?, val rev: String? = null)
    data class Manifest(val set: String, val title: String, val generated: String?, val assets: List<Asset>, val revision: String? = null)

    /** The sets as the hub lists them ({set, title, receivedAt, counts}); one without a usable name is left out. */
    fun parseSets(a: JSONArray?): List<SetInfo> {
        if (a == null) return emptyList()
        return (0 until a.length()).mapNotNull { i ->
            val j = a.optJSONObject(i) ?: return@mapNotNull null
            val set = j.optString("set").takeIf { ID.matches(it) } ?: return@mapNotNull null
            SetInfo(set, j.optString("title").trim().ifEmpty { titleOf(set) },
                j.optJSONObject("counts")?.optInt(CRITIC_PASSED, 0)?.coerceAtLeast(0) ?: 0,
                if (j.has("receivedAt") && !j.isNull("receivedAt")) j.optLong("receivedAt") else null,
                j.optString("revision").ifEmpty { null }.takeIf { !j.isNull("revision") })
        }
    }

    /** A manifest as GET /chief/assets/<set> answers it ({set, manifest}); null when it is not one. */
    fun parseManifest(set: String, j: JSONObject?): Manifest? {
        val m = j?.optJSONObject("manifest") ?: return null
        val list = m.optJSONArray("assets") ?: return null
        val assets = (0 until list.length()).mapNotNull { i ->
            val a = list.optJSONObject(i) ?: return@mapNotNull null
            val id = a.optString("id").takeIf { ID.matches(it) } ?: return@mapNotNull null
            val imgs = a.optJSONArray("images")
            Asset(id, a.optString("name").trim().ifEmpty { id }, a.optString("status").ifEmpty { DRAFT },
                if (imgs == null) emptyList() else (0 until imgs.length()).mapNotNull { k -> imgs.optString(k).takeIf { PATH.matches(it) } },
                a.optString("critic").trim().ifEmpty { null }.takeIf { !a.isNull("critic") },
                a.optString("updated").ifEmpty { null }.takeIf { !a.isNull("updated") },
                a.optString("rev").ifEmpty { null }.takeIf { !a.isNull("rev") })
        }
        return Manifest(set, m.optString("title").trim().ifEmpty { titleOf(set) }, m.optString("generated").ifEmpty { null }.takeIf { !m.isNull("generated") }, assets,
            m.optString("revision").ifEmpty { null }.takeIf { !m.isNull("revision") })
    }

    /** Needs your eye: the critic-passed ones, in the manifest's order. */
    fun queue(m: Manifest): List<Asset> = m.assets.filter { it.status == CRITIC_PASSED }

    /** The gallery: every asset, in the manifest's order. */
    fun gallery(m: Manifest): List<Asset> = m.assets

    /** A status chip's words. */
    fun chip(status: String): String = when (status) {
        DRAFT -> "draft"
        CRITIC_PASSED -> "critic-passed"
        OWNER_APPROVED -> "owner-approved"
        CHANGES_REQUESTED -> "changes requested"
        else -> status.replace('_', ' ')
    }

    /** A verdict given: the asset shown as the hub marked it, before the manifest is read again. */
    fun marked(m: Manifest, id: String, approved: Boolean): Manifest =
        m.copy(assets = m.assets.map { if (it.id == id) it.copy(status = if (approved) OWNER_APPROVED else CHANGES_REQUESTED) else it })

    /**
     * A verdict on `judged` came back taken: applied to the manifest as it is now (`current`, which may have changed
     * since: another verdict, a newer manifest), and only to the same revision of the asset; a newer one is left alone.
     */
    fun afterVerdict(current: Manifest?, judged: Asset, approved: Boolean): Manifest? {
        if (current == null) return null
        val now = current.assets.firstOrNull { it.id == judged.id } ?: return current
        return if (now.rev == judged.rev) marked(current, judged.id, approved) else current
    }

    /**
     * The body of POST /chief/assets/<set>/verdicts: {set, id, verdict, note?, rev?} (a blank note left out, a long one
     * cut; `rev`: the asset's revision looked at, so the hub refuses a verdict on artwork it no longer keeps).
     */
    fun verdictBody(set: String, id: String, approved: Boolean, note: String?, rev: String?, clientId: String? = null): JSONObject = JSONObject().put("set", set).put("id", id)
        .put("verdict", if (approved) "approved" else "changes")
        .apply { noteOf(note)?.let { put("note", it) } }
        .apply { rev?.let { put("rev", it) } }
        .apply { clientId?.let { put("clientId", it) } }

    /** A note as sent: trimmed, cut to NOTE_MAX; blank is none. */
    private fun noteOf(note: String?): String? = note?.trim()?.takeIf { it.isNotEmpty() }?.take(NOTE_MAX)

    /**
     * Each verdict's client id (request 40: two identical POSTs made two entries and two messages to the chief): the same
     * for the same verdict sent again (a retry, a second tap), a new one for another, so the hub takes each verdict once.
     */
    class ClientIds(private val make: () -> String = { "app-" + java.util.UUID.randomUUID().toString().replace("-", "") }) {
        private val ids = HashMap<String, String>()
        @Synchronized fun of(id: String, rev: String?, approved: Boolean, note: String?): String =
            ids.getOrPut(listOf(id, rev ?: "", if (approved) "approved" else "changes", noteOf(note) ?: "").joinToString("\u0000")) { make() }
    }

    private fun enc(s: String) = java.net.URLEncoder.encode(s, "UTF-8").replace("+", "%20")

    /**
     * A picture's address on the hub: each segment of its path encoded, and the set's revision (`?rev=`: the hub serves
     * only that one's). Also the app's cache key for it, so new artwork under the same path is never the old picture.
     */
    fun fileUrl(set: String, path: String, revision: String?): String =
        "/chief/assets/$set/files/" + path.split('/').joinToString("/") { enc(it) } + (revision?.let { "?rev=" + enc(it) } ?: "")

    /**
     * The size to decode a picture of `width` x `height` at, so its longer side is at most `maxSide` (about the screen's
     * width; never under 256), its shape kept and no side 0; null when it fits as it is or its size is unknown. A large
     * contact sheet decoded whole runs the app out of memory when drawn (the second review of #44, 2026-12-14).
     */
    fun decodeSize(width: Int, height: Int, maxSide: Int): Pair<Int, Int>? {
        if (width <= 0 || height <= 0) return null
        val max = maxSide.coerceAtLeast(256)
        val longer = maxOf(width, height)
        if (longer <= max) return null
        val scale = max.toDouble() / longer
        return (Math.round(width * scale).toInt().coerceAtLeast(1)) to (Math.round(height * scale).toInt().coerceAtLeast(1))
    }

    fun isGif(path: String) = path.substringAfterLast('.').lowercase() == "gif"

    /** The Desk's chips for the sets, after the project's sections. */
    fun chips(sets: List<SetInfo>): List<String> = sets.map { CHIP_PREFIX + it.set }
    fun setOfChip(id: String): String? = id.takeIf { it.startsWith(CHIP_PREFIX) }?.removePrefix(CHIP_PREFIX)?.takeIf { ID.matches(it) }

    fun titleOf(set: String) = set.split('-', '_').filter { it.isNotEmpty() }.joinToString(" ") { it.replaceFirstChar(Char::uppercase) }.ifEmpty { set }

    private val ID = Regex("^[a-z0-9_-]{1,64}$")
    private val PATH = Regex("^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,99}(/[A-Za-z0-9_-][A-Za-z0-9_.-]{0,99}){0,7}$")
}
