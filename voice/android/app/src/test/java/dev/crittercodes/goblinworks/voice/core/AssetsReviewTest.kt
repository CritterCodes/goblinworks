package dev.crittercodes.goblinworks.voice.core

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Assets review (request 36; the owner via Bolin, 2026-12-14: a gallery and a "Needs your eye" queue): the sets frame,
 * a manifest read leniently, the queue and the gallery, the verdict's body. Tests first.
 */
class AssetsReviewTest {
    private val manifest = """{"set":"goblin-goods","manifest":{"title":"Goblin Goods","generated":"2026-12-14T22:00:00Z","assets":[
        {"id":"slime-idle","name":"Slime idle","status":"critic_passed","images":["anim/slime-idle.gif","sheets/slime.png","../bad.png"],"critic":"**Good.**","updated":"2026-12-14T21:00:00Z"},
        {"id":"bat_fly","name":"Bat fly","status":"draft","images":["anim/bat.webp"]},
        {"id":"Bad Id","name":"x","status":"draft","images":[]},
        {"id":"chest","name":"","status":"owner_approved","images":["chest.jpg"]}]}}"""

    @Test fun `the sets frame - title from the data, the queue's count, a bad name left out`() {
        val f = Protocol.parse("""{"type":"assetSets","sets":[{"set":"goblin-goods","title":"Goblin Goods","receivedAt":5,"counts":{"critic_passed":2}},
            {"set":"no-title","counts":{}},{"set":"Bad Name"}]}""") as Protocol.Frame.AssetSets
        assertEquals(listOf("goblin-goods", "no-title"), f.sets.map { it.set })
        assertEquals("Goblin Goods", f.sets[0].title)
        assertEquals(2, f.sets[0].waiting)
        assertEquals("No Title", f.sets[1].title)
        assertEquals(0, f.sets[1].waiting)
        assertEquals(emptyList<AssetsReview.SetInfo>(), (Protocol.parse("""{"type":"assetSets","sets":[]}""") as Protocol.Frame.AssetSets).sets)
    }

    @Test fun `a manifest - assets with bad ids or paths left out, a missing name is the id`() {
        val m = AssetsReview.parseManifest("goblin-goods", JSONObject(manifest))!!
        assertEquals("Goblin Goods", m.title)
        assertEquals(listOf("slime-idle", "bat_fly", "chest"), m.assets.map { it.id })
        assertEquals(listOf("anim/slime-idle.gif", "sheets/slime.png"), m.assets[0].images)
        assertEquals("chest", m.assets[2].name)
        assertEquals("**Good.**", m.assets[0].critic)
        assertNull(m.assets[1].critic)
        assertNull(AssetsReview.parseManifest("x", JSONObject("{}")))
    }

    @Test fun `needs your eye is the critic-passed ones, the gallery is every one, a verdict marks it`() {
        val m = AssetsReview.parseManifest("goblin-goods", JSONObject(manifest))!!
        assertEquals(listOf("slime-idle"), AssetsReview.queue(m).map { it.id })
        assertEquals(3, AssetsReview.gallery(m).size)
        val after = AssetsReview.marked(m, "slime-idle", approved = true)
        assertEquals(emptyList<AssetsReview.Asset>(), AssetsReview.queue(after))
        assertEquals(AssetsReview.OWNER_APPROVED, after.assets[0].status)
        assertEquals(AssetsReview.CHANGES_REQUESTED, AssetsReview.marked(m, "slime-idle", approved = false).assets[0].status)
    }

    @Test fun `status chips`() {
        assertEquals("draft", AssetsReview.chip("draft"))
        assertEquals("critic-passed", AssetsReview.chip("critic_passed"))
        assertEquals("owner-approved", AssetsReview.chip("owner_approved"))
        assertEquals("changes requested", AssetsReview.chip("changes_requested"))
    }

    @Test fun `the verdict's body - a blank note left out, a long one cut`() {
        val a = AssetsReview.verdictBody("goblin-goods", "chest", true, "  ")
        assertEquals("approved", a.getString("verdict"))
        assertEquals("goblin-goods", a.getString("set"))
        assertFalse(a.has("note"))
        val c = AssetsReview.verdictBody("goblin-goods", "chest", false, " Wings too fast. ")
        assertEquals("changes", c.getString("verdict"))
        assertEquals("Wings too fast.", c.getString("note"))
        assertEquals(AssetsReview.NOTE_MAX, AssetsReview.verdictBody("s", "a", false, "x".repeat(3000)).getString("note").length)
    }

    @Test fun `chips and addresses`() {
        val sets = listOf(AssetsReview.SetInfo("goblin-goods", "Goblin Goods", 1, null))
        assertEquals(listOf("assets:goblin-goods"), AssetsReview.chips(sets))
        assertEquals("goblin-goods", AssetsReview.setOfChip("assets:goblin-goods"))
        assertNull(AssetsReview.setOfChip("dashboard"))
        assertNull(AssetsReview.setOfChip("assets:../x"))
        assertEquals("/chief/assets/goblin-goods/files/anim/slime%20idle.gif", AssetsReview.fileUrl("goblin-goods", "anim/slime idle.gif"))
        assertTrue(AssetsReview.isGif("a/b.GIF"))
        assertFalse(AssetsReview.isGif("a/b.png"))
    }
}
