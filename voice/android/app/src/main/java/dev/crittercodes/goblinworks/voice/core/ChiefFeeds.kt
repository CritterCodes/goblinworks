package dev.crittercodes.goblinworks.voice.core

import org.json.JSONArray
import org.json.JSONObject
import java.time.Duration
import java.time.Instant
import java.util.Locale

/**
 * The chief's project feeds (DECISIONS 87, item 4: his own small project as a Goblinworks project; the owner,
 * 2026-12-13: "dashboard needs to be in goblinworks somewhere"). He PUTs a compact JSON feed to the hub; the hub sends
 * it to the phones as plain data ({type:"chiefFeeds"} after hello, {type:"chiefFeed"} on a change); his tab shows a
 * card per feed. The shape may grow: what is read here is read leniently, a section a feed lacks is left out of its card
 * (null or empty here), a value missing inside one is "—", never a crash. Two shapes are read: the first (0.31.0:
 * week{}, products[], bet{}, team{role: state}) and his shop's live one (review of #38: team[] of {role, state, doing};
 * listings, orders, revenueCents, fees, experiment, lastSale), its lines worded as the village's sign (TownAdapters.goodsView,
 * both tested on the village's fixture). A feed with no project section (Quill's) is not a project: not on the Projects
 * view or in the switcher. Nothing in a feed is ever shown as HTML. Kept out of the screen code to be tested.
 */
object ChiefFeeds {
    data class Week(val views: Double?, val downloads: Double?, val purchases: Double?, val earned: Double?, val cost: Double?, val margin: Double?)
    data class Product(val name: String?, val views: Double?, val downloads: Double?, val purchases: Double?, val earned: Double?,
                       val cost: Double?, val margin: Double?, val public: Boolean?, val delta24h: Double?, val delta7d: Double?)
    /** The current bet: what he is trying now, its price, how it stands, and what would count as success. */
    data class Bet(val name: String?, val pieces: String?, val price: String?, val state: String?, val success: String?)
    /** One of his project's roles (scout, critic …), its state ("running", "working", "partial", anything else) and what it is doing. */
    data class Role(val name: String, val state: String, val doing: String? = null)
    /** A sale: when (ms, or null), what, where. */
    data class Sale(val at: Long?, val what: String?, val where: String?)
    /**
     * His shop's numbers (the live goblin-goods shape): listings per marketplace (Etsy, itch, then others by name), orders in the last
     * 30 days and today, the month's revenue and fees spent of the budget (cents), the current experiment, the last sale.
     * Counts below zero read as 0.
     */
    data class Shop(val listings: List<Pair<String, Double?>>, val ordersMonth: Double?, val ordersToday: Double?, val revenueCents: Double?,
                    val feesSpentCents: Double?, val feesBudgetCents: Double?, val experiment: String?, val lastSale: Sale?)
    /**
     * [updatedAt], [receivedAt]: ms (the feed's own time, else when the hub got it; when the hub got it). [data]: the
     * feed's data as the hub sent it (JSON text), for the village's market stall and Scribe's Hall (Village.bundle).
     */
    data class Feed(val name: String, val title: String, val updatedAt: Long?, val receivedAt: Long?, val week: Week?,
                    val products: List<Product>, val bet: Bet?, val team: List<Role>, val data: String? = null, val shop: Shop? = null) {
        /** [data] read once, kept with the feed (the village's bundle is made on every recomposition): never changed. */
        val json: JSONObject by lazy { data?.let { runCatching { JSONObject(it) }.getOrNull() } ?: JSONObject() }
    }

    enum class Dot { RUNNING, PARTIAL, OTHER }

    /** After this long without an update, the card says so plainly. */
    val STALE: Duration = Duration.ofHours(3)
    /** At most this many products on a card (the hub keeps at most 50). */
    const val PRODUCTS_SHOWN = 50
    /** At most this many of a team (as the village). */
    const val TEAM_SHOWN = 12

    const val DASH = "—"

    /** One feed as the hub sends it ({name, title, updatedAt, receivedAt, data}); null without a name. */
    fun parse(j: JSONObject?): Feed? {
        if (j == null) return null
        val name = j.optString("name").trim().ifEmpty { return null }
        val data = j.optJSONObject("data") ?: JSONObject()
        val title = j.optString("title").trim().ifEmpty { name.split('-').filter { it.isNotEmpty() }.joinToString(" ") { it.replaceFirstChar(Char::uppercase) } }
        val week = data.optJSONObject("week")?.let { w -> Week(w.num("views"), w.num("downloads"), w.num("purchases"), w.num("earned"), w.num("cost"), w.num("margin")) }
        val products = (data.opt("products") as? JSONArray).objects().take(PRODUCTS_SHOWN).map { p ->
            Product(p.text("name"), p.num("views"), p.num("downloads"), p.num("purchases"), p.num("earned"), p.num("cost"), p.num("margin"),
                p.opt("public") as? Boolean, p.num("delta_24h"), p.num("delta_7d"))
        }
        val bet = data.optJSONObject("bet")?.let { b -> Bet(b.text("name"), b.text("pieces"), b.text("price"), b.text("state"), b.text("success")) }
        val list = (data.opt("team") as? JSONArray).objects().take(TEAM_SHOWN).mapNotNull { r ->
            val role = r.text("role") ?: return@mapNotNull null
            Role(role, r.text("state") ?: DASH, r.text("doing"))
        }
        val team = if (list.isNotEmpty()) list else data.optJSONObject("team")?.let { t ->
            t.keys().asSequence().mapNotNull { k ->
                val state = when (val v = t.opt(k)) {
                    is String -> v
                    is JSONObject -> v.optString("state")
                    is Boolean -> if (v) "running" else "off"
                    else -> null
                }?.trim()?.ifEmpty { null } ?: return@mapNotNull null
                Role(k, state)
            }.sortedBy { it.name }.toList()
        } ?: emptyList()
        return Feed(name, title, j.ms("updatedAt") ?: j.ms("receivedAt"), j.ms("receivedAt"), week, products, bet, team,
            j.optJSONObject("data")?.toString(), shop(data))
    }

    private val SHOP_KEYS = listOf("listings", "orders", "revenueCents", "fees", "experiment", "lastSale")

    private fun shop(d: JSONObject): Shop? {
        if (SHOP_KEYS.none { d.has(it) }) return null
        val l = d.optJSONObject("listings")
        // Etsy and itch first, as the village's sign; any other marketplace after them by name (org.json keeps no order)
        val keys = l?.keys()?.asSequence()?.toList().orEmpty()
        val listings = (listOf("etsy", "itch").filter { it in keys } + keys.filter { it != "etsy" && it != "itch" }.sorted())
            .take(8).map { it to l.num(it)?.coerceAtLeast(0.0) }
        val o = d.optJSONObject("orders"); val fees = d.optJSONObject("fees")
        val sale = d.optJSONObject("lastSale")?.let { Sale(it.ms("at"), it.text("what"), it.text("where")) }
        return Shop(listings, o.num("month")?.coerceAtLeast(0.0), o.num("today")?.coerceAtLeast(0.0), d.optJSONObject("revenueCents").num("month"),
            fees.num("spentCents"), fees.num("budgetCents"), d.text("experiment"), sale)
    }

    /** A marketplace's name as the village's sign gives it ("etsy" → "Etsy"; itch stays "itch"). */
    private fun market(k: String) = when (k.lowercase(Locale.US)) { "etsy" -> "Etsy"; "itch" -> "itch"; else -> k }

    /**
     * The shop's lines, worded as the village's sign (TownAdapters.goodsView): listings, orders in the last 30 days (and
     * today, when sent), revenue, fees of the budget. A line with nothing in it is left out; a missing part of one is "—".
     */
    fun shopLines(s: Shop): List<String> = buildList {
        if (s.listings.isNotEmpty()) add("Listings: " + s.listings.joinToString(" · ") { (k, v) -> market(k) + " " + count(v) })
        if (s.ordersMonth != null || s.ordersToday != null)
            add("Orders, last 30 days: " + count(s.ordersMonth) + (s.ordersToday?.let { " · today " + count(it) } ?: ""))
        if (s.revenueCents != null) add("Revenue: " + money(s.revenueCents / 100))
        if (s.feesSpentCents != null || s.feesBudgetCents != null)
            add("Fees: " + money(s.feesSpentCents?.div(100)) + " of " + money(s.feesBudgetCents?.div(100)))
    }

    /** "Swamp tiles (itch)", as the village says it; "a sale" with neither. */
    fun sale(s: Sale): String = (s.what ?: "a sale") + (s.where?.let { " ($it)" } ?: "")

    /** A project feed: one with at least one of a project's sections. Quill's feed (connected, letters) is not. */
    fun isProject(f: Feed): Boolean = f.week != null || f.products.isNotEmpty() || f.bet != null || f.team.isNotEmpty() || f.shop != null

    fun projects(list: List<Feed>): List<Feed> = list.filter(::isProject)

    /** The switcher's figure: the week's earnings, else the shop's revenue this month; null with neither. */
    fun headline(f: Feed): String? = f.week?.earned?.let(::money) ?: f.shop?.revenueCents?.let { money(it / 100) }

    fun parseAll(a: JSONArray?): List<Feed> = a.objects().mapNotNull(::parse).sortedWith(order)

    /** [have] with [feed] in place of the one of its name, by title. */
    fun merge(have: List<Feed>, feed: Feed): List<Feed> = (have.filter { it.name != feed.name } + feed).sortedWith(order)

    fun remove(have: List<Feed>, name: String): List<Feed> = have.filter { it.name != name }

    private val order = compareBy<Feed>({ it.title.lowercase(Locale.US) }, { it.name })

    /** "1,234", "2.5", or "—". */
    fun count(v: Double?): String = when {
        v == null -> DASH
        v == Math.floor(v) && Math.abs(v) < 1e15 -> String.format(Locale.US, "%,d", v.toLong())
        else -> String.format(Locale.US, "%,.1f", v)
    }

    /** "$9.50", "−$1.50", or "—". */
    fun money(v: Double?): String = when {
        v == null -> DASH
        v < 0 -> "−$" + String.format(Locale.US, "%,.2f", -v)
        else -> "$" + String.format(Locale.US, "%,.2f", v)
    }

    /** "+2", "−3.5", "0", or "—". */
    fun change(v: Double?): String = when {
        v == null -> DASH
        v > 0 -> "+" + count(v)
        v < 0 -> "−" + count(-v)
        else -> "0"
    }

    /** A string field, or "—". */
    fun text(v: String?): String = v?.trim()?.ifEmpty { null } ?: DASH

    /** The product's name, or "Product N" ([index] from 0). */
    fun productName(p: Product, index: Int): String = p.name ?: "Product ${index + 1}"

    /** "public", "draft", or "—". */
    fun visibility(p: Product): String = when (p.public) { true -> "public"; false -> "draft"; null -> DASH }

    /** A role's state dot: running, partial, or anything else. */
    fun dot(state: String?): Dot = when (state?.trim()?.lowercase(Locale.US)) {
        "running", "working" -> Dot.RUNNING
        "partial" -> Dot.PARTIAL
        else -> Dot.OTHER
    }

    /** How long ago [f] was updated, in ms: its time clamped to [0, now] first, so a far one never overflows (review 1 of #25). */
    private fun age(f: Feed, now: Instant): Long? {
        val n = now.toEpochMilli().coerceAtLeast(0)
        return f.updatedAt?.let { n - it.coerceIn(0, n) }
    }

    /** Not updated for more than [STALE]. */
    fun stale(f: Feed, now: Instant): Boolean = age(f, now)?.let { it > STALE.toMillis() } ?: false

    /** "updated 12 min ago", "updated 2 h ago"; past [STALE], "Not updated for 5 hours" (or days). */
    fun updated(f: Feed, now: Instant): String {
        val min = (age(f, now) ?: return "updated $DASH") / 60_000
        if (stale(f, now)) {
            val hours = min / 60
            return if (hours >= 48) "Not updated for ${hours / 24} days" else "Not updated for $hours hours"
        }
        return when {
            min < 1 -> "updated just now"
            min < 60 -> "updated $min min ago"
            else -> "updated ${min / 60} h ago"
        }
    }

    // ---- lenient reading ----

    private fun JSONArray?.objects(): List<JSONObject> = if (this == null) emptyList() else (0 until length()).mapNotNull { optJSONObject(it) }

    /** A number, or a string that is one; anything else null. */
    private fun JSONObject?.num(k: String): Double? = when (val v = this?.opt(k)) {
        is Boolean -> null
        is Number -> v.toDouble().takeIf { it.isFinite() }
        is String -> v.trim().toDoubleOrNull()?.takeIf { it.isFinite() }
        else -> null
    }

    private fun JSONObject.text(k: String): String? = when (val v = opt(k)) {
        is String -> v.trim().ifEmpty { null }
        is Number -> v.toString()
        else -> null
    }

    /** A time as the hub sends it: ms, or an ISO string. */
    private fun JSONObject.ms(k: String): Long? = when (val v = opt(k)) {
        is Number -> v.toLong()
        is String -> runCatching { Instant.parse(v).toEpochMilli() }.getOrNull()
        else -> null
    }
}
