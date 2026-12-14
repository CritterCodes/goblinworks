package dev.crittercodes.goblinworks.voice.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

/**
 * The chief's project feeds (DECISIONS 87, item 4; the owner, 2026-12-13: "dashboard needs to be in goblinworks
 * somewhere"): the hub sends his JSON as plain data; his tab shows a card per feed. Missing or odd fields are "—",
 * never a crash. Tests first.
 */
class ChiefFeedsTest {
    private val at = Instant.parse("2026-12-13T19:47:31Z")
    private val sample = """{"name":"goblin-goods","title":"Goblin Goods","updatedAt":${at.toEpochMilli()},"receivedAt":${at.toEpochMilli() + 5000},
        "data":{"updatedAt":"2026-12-13T19:47:31+00:00","week":{"views":1234,"downloads":3,"purchases":1,"earned":9.5,"cost":2.25,"margin":-1.5},
        "products":[{"name":"Starter pack","views":10,"downloads":3,"purchases":1,"earned":9.5,"public":true,"cost":2.25,"margin":7.25,"delta_24h":2,"delta_7d":-3.5},
                    {"views":2,"public":false,"delta_24h":null}],
        "bet":{"name":"A bundle","pieces":"3 pieces","price":"${'$'}12","state":"drafting","success":"5 sales in 7 days"},
        "team":{"scout":"running","critic":"partial","maker":"off","odd":{"state":"running"}}}}"""

    @Test fun `the frames - the whole list after hello, one changed, one removed`() {
        val all = Protocol.parse("""{"type":"chiefFeeds","feeds":[$sample,{"title":"no name"}]}""") as Protocol.Frame.ChiefFeeds
        assertEquals(listOf("goblin-goods"), all.feeds.map { it.name })
        val one = Protocol.parse("""{"type":"chiefFeed","feed":$sample}""") as Protocol.Frame.ChiefFeed
        assertEquals("Goblin Goods", one.feed?.title)
        assertNull(one.removed)
        val gone = Protocol.parse("""{"type":"chiefFeed","name":"goblin-goods","removed":true}""") as Protocol.Frame.ChiefFeed
        assertNull(gone.feed)
        assertEquals("goblin-goods", gone.removed)
    }

    @Test fun `a feed - the week, the bet, the team and the products read`() {
        val f = (Protocol.parse("""{"type":"chiefFeed","feed":$sample}""") as Protocol.Frame.ChiefFeed).feed!!
        assertEquals(at.toEpochMilli(), f.updatedAt)
        assertEquals(1234.0, f.week!!.views!!, 0.0)
        assertEquals(-1.5, f.week!!.margin!!, 0.0)
        assertEquals("A bundle", f.bet?.name)
        assertEquals("5 sales in 7 days", f.bet?.success)
        assertEquals(listOf("critic" to "partial", "maker" to "off", "odd" to "running", "scout" to "running"), f.team.map { it.name to it.state })
        assertEquals(2, f.products.size)
        assertEquals("Starter pack", f.products[0].name)
        assertEquals(true, f.products[0].public)
        assertEquals(-3.5, f.products[0].delta7d!!, 0.0)
        assertNull(f.products[1].name)
        assertNull(f.products[1].delta24h)
        assertNull(f.products[1].earned)
    }

    @Test fun `nothing there, or the wrong kind of thing - never a crash, shown as a dash`() {
        val bare = ChiefFeeds.parse(org.json.JSONObject("""{"name":"x","data":{"week":"nope","products":{"a":1},"bet":[1],"team":5}}"""))!!
        assertEquals("X", bare.title)
        assertNull(bare.week)
        assertTrue(bare.products.isEmpty())
        assertNull(bare.bet)
        assertTrue(bare.team.isEmpty())
        val strings = ChiefFeeds.parse(org.json.JSONObject("""{"name":"y","data":{"week":{"views":"12","earned":"x"},"products":[{"name":"  ","views":true}]}}"""))!!
        assertEquals(12.0, strings.week!!.views!!, 0.0)
        assertNull(strings.week!!.earned)
        assertNull(strings.products[0].name)
        assertNull(strings.products[0].views)
        assertNull(ChiefFeeds.parse(org.json.JSONObject("""{"title":"no name"}""")))
        assertNull(ChiefFeeds.parse(null))
        assertEquals("—", ChiefFeeds.count(null))
        assertEquals("—", ChiefFeeds.money(null))
        assertEquals("—", ChiefFeeds.change(null))
        assertEquals("—", ChiefFeeds.text(null))
        assertEquals("—", ChiefFeeds.text("   "))
    }

    @Test fun `numbers - counts with commas, dollars with cents, changes signed`() {
        assertEquals("1,234", ChiefFeeds.count(1234.0))
        assertEquals("0", ChiefFeeds.count(0.0))
        assertEquals("2.5", ChiefFeeds.count(2.5))
        assertEquals("$9.50", ChiefFeeds.money(9.5))
        assertEquals("$0.00", ChiefFeeds.money(0.0))
        assertEquals("−$1.50", ChiefFeeds.money(-1.5))
        assertEquals("$1,200.00", ChiefFeeds.money(1200.0))
        assertEquals("+2", ChiefFeeds.change(2.0))
        assertEquals("−3.5", ChiefFeeds.change(-3.5))
        assertEquals("0", ChiefFeeds.change(0.0))
    }

    @Test fun `products - a name or Product N, public or draft`() {
        val f = ChiefFeeds.parse(org.json.JSONObject(sample))!!
        assertEquals("Starter pack", ChiefFeeds.productName(f.products[0], 0))
        assertEquals("Product 2", ChiefFeeds.productName(f.products[1], 1))
        assertEquals("public", ChiefFeeds.visibility(f.products[0]))
        assertEquals("draft", ChiefFeeds.visibility(f.products[1]))
        assertEquals("—", ChiefFeeds.visibility(f.products[1].copy(public = null)))
    }

    @Test fun `the team's dots - running, partial, anything else`() {
        assertEquals(ChiefFeeds.Dot.RUNNING, ChiefFeeds.dot("running"))
        assertEquals(ChiefFeeds.Dot.RUNNING, ChiefFeeds.dot(" Running "))
        assertEquals(ChiefFeeds.Dot.PARTIAL, ChiefFeeds.dot("partial"))
        assertEquals(ChiefFeeds.Dot.OTHER, ChiefFeeds.dot("off"))
        assertEquals(ChiefFeeds.Dot.OTHER, ChiefFeeds.dot(null))
    }

    @Test fun `updated - minutes and hours ago, after 3 hours said plainly`() {
        val f = ChiefFeeds.parse(org.json.JSONObject(sample))!!
        assertEquals("updated just now", ChiefFeeds.updated(f, at.plusSeconds(30)))
        assertEquals("updated 12 min ago", ChiefFeeds.updated(f, at.plusSeconds(12 * 60)))
        assertEquals("updated 2 h ago", ChiefFeeds.updated(f, at.plusSeconds(2 * 3600 + 600)))
        assertFalse(ChiefFeeds.stale(f, at.plusSeconds(3 * 3600)))
        assertTrue(ChiefFeeds.stale(f, at.plusSeconds(3 * 3600 + 60)))
        assertEquals("Not updated for 5 hours", ChiefFeeds.updated(f, at.plusSeconds(5 * 3600 + 60)))
        assertEquals("Not updated for 2 days", ChiefFeeds.updated(f, at.plusSeconds(49 * 3600)))
        // a clock ahead of the phone's: never "in the future"
        assertEquals("updated just now", ChiefFeeds.updated(f, at.minusSeconds(600)))
        assertEquals("updated —", ChiefFeeds.updated(f.copy(updatedAt = null, receivedAt = null), at))
    }

    @Test fun `updated - a time far in the past never overflows into just now (review 1 of #25)`() {
        val f = ChiefFeeds.parse(org.json.JSONObject(sample))!!
        for (t in listOf(Long.MIN_VALUE, Long.MIN_VALUE + 1, -1L)) {
            val g = f.copy(updatedAt = t)
            assertTrue("$t stale", ChiefFeeds.stale(g, at))
            assertTrue("$t: ${ChiefFeeds.updated(g, at)}", ChiefFeeds.updated(g, at).startsWith("Not updated for"))
        }
        // -1e300 as the hub might once have sent it
        val h = ChiefFeeds.parse(org.json.JSONObject(sample.replace("\"updatedAt\":${at.toEpochMilli()}", "\"updatedAt\":-1e300")))!!
        assertTrue(ChiefFeeds.updated(h, at).startsWith("Not updated for"))
        // far ahead: just now, as before
        assertEquals("updated just now", ChiefFeeds.updated(f.copy(updatedAt = Long.MAX_VALUE), at))
    }

    @Test fun `the list - one changed replaces its name's, one removed goes, by title`() {
        val a = ChiefFeeds.parse(org.json.JSONObject(sample))!!
        val b = a.copy(name = "abc", title = "Another")
        val list = ChiefFeeds.merge(ChiefFeeds.merge(emptyList(), a), b)
        assertEquals(listOf("abc", "goblin-goods"), list.map { it.name })
        val changed = ChiefFeeds.merge(list, a.copy(title = "Goods"))
        assertEquals(listOf("Another", "Goods"), changed.map { it.title })
        assertEquals(listOf("goblin-goods"), ChiefFeeds.remove(changed, "abc").map { it.name })
    }

    // ---- the live goblin-goods shape (review of #38): read from the village's own fixture, the same lines as its sign ----

    /** The village's fixture (assets/village/data/fixtures/chief-feeds.json): one file both readers are tested on. */
    private val fixture: List<ChiefFeeds.Feed> by lazy {
        val f = listOf("src/main/assets/village/data/fixtures/chief-feeds.json", "app/src/main/assets/village/data/fixtures/chief-feeds.json")
            .map { java.io.File(it) }.first { it.exists() }
        ChiefFeeds.parseAll(org.json.JSONObject(f.readText()).getJSONArray("feeds"))
    }
    private fun named(n: String) = fixture.first { it.name == n }

    @Test fun `the live shop feed - team as a list, the shop's numbers, the same lines as the village's sign`() {
        val g = named("goblin-goods")
        assertEquals(listOf("chief" to "working", "maker" to "idle", "scout" to "idle", "critic" to "idle", "publisher" to "working",
            "bookkeeper" to "idle", "marketer" to "idle"), g.team.map { it.name to it.state })
        assertEquals("running the shop", g.team[0].doing)
        assertNull(g.team[3].doing)
        assertEquals(ChiefFeeds.Dot.RUNNING, ChiefFeeds.dot("working"))
        val shop = g.shop!!
        // the same words as TownAdapters.goodsView on the same fixture (village-test/adapters.test.js)
        assertEquals(listOf("Listings: Etsy 21 · itch 5", "Orders, last 30 days: 3", "Revenue: $1,234.56", "Fees: $6.80 of $15.00"),
            ChiefFeeds.shopLines(shop))
        assertEquals("A free sampler beside each pack", shop.experiment)
        assertEquals("Swamp tiles (itch)", ChiefFeeds.sale(shop.lastSale!!))
        assertEquals(Instant.parse("2026-12-14T04:10:00Z").toEpochMilli(), shop.lastSale!!.at)
        // the switcher's figure: the month's revenue when there is no week
        assertEquals("$1,234.56", ChiefFeeds.headline(g))
        // what it lacks is left out, not dashed
        assertNull(g.week); assertNull(g.bet); assertTrue(g.products.isEmpty())
    }

    @Test fun `the shop - missing parts left out, counts below zero are 0, today when sent`() {
        fun shop(data: String) = ChiefFeeds.parse(org.json.JSONObject("""{"name":"s","data":$data}"""))!!.shop
        assertNull(shop("{}"))
        assertNull(shop("""{"week":{"views":1}}"""))
        assertEquals(listOf("Orders, last 30 days: 0 · today 0"), ChiefFeeds.shopLines(shop("""{"orders":{"month":-3,"today":-1}}""")!!))
        assertEquals(listOf("Listings: Etsy 0", "Fees: $1.00 of —"),
            ChiefFeeds.shopLines(shop("""{"listings":{"etsy":-2},"fees":{"spentCents":100}}""")!!))
        assertEquals(listOf("Revenue: $0.00"), ChiefFeeds.shopLines(shop("""{"revenueCents":{"month":0}}""")!!))
        val e = shop("""{"experiment":"  try a bundle ","lastSale":{"what":"Tiles"}}""")!!
        assertTrue(ChiefFeeds.shopLines(e).isEmpty())
        assertEquals("try a bundle", e.experiment)
        assertEquals("Tiles", ChiefFeeds.sale(e.lastSale!!))
        assertNull(e.lastSale!!.at)
    }

    @Test fun `projects - a feed with no project section, such as quill, is not one`() {
        assertEquals(listOf("goblin-goods", "other-project"), ChiefFeeds.projects(fixture).map { it.name })
        assertFalse(ChiefFeeds.isProject(named("quill")))
        assertTrue(ChiefFeeds.isProject(named("other-project")))
        assertFalse(ChiefFeeds.isProject(ChiefFeeds.parse(org.json.JSONObject("""{"name":"empty","data":{}}"""))!!))
        // the older shape: its week alone is a project, its own sections only
        val old = ChiefFeeds.parse(org.json.JSONObject(sample))!!
        assertTrue(ChiefFeeds.isProject(old))
        assertNull(old.shop)
        assertEquals("$9.50", ChiefFeeds.headline(old))
        assertNull(ChiefFeeds.headline(named("other-project")))
    }

    @Test fun `the feed's data is read once, kept with the feed`() {
        val g = named("goblin-goods")
        assertTrue(g.json === g.json)
        assertEquals(21, g.json.getJSONObject("listings").getInt("etsy"))
        assertEquals(0, ChiefFeeds.parse(org.json.JSONObject("""{"name":"x"}"""))!!.json.length())
    }
}
