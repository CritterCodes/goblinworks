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
    private val manifest = """{"set":"goblin-goods","manifest":{"title":"Goblin Goods","generated":"2026-12-14T22:00:00Z","revision":"v-abc-1234","assets":[
        {"id":"slime-idle","name":"Slime idle","status":"critic_passed","images":["anim/slime-idle.gif","sheets/slime.png","../bad.png"],"critic":"**Good.**","updated":"2026-12-14T21:00:00Z","rev":"r1"},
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
        val a = AssetsReview.verdictBody("goblin-goods", "chest", true, "  ", null)
        assertEquals("approved", a.getString("verdict"))
        assertEquals("goblin-goods", a.getString("set"))
        assertFalse(a.has("note"))
        val c = AssetsReview.verdictBody("goblin-goods", "chest", false, " Wings too fast. ", null)
        assertEquals("changes", c.getString("verdict"))
        assertEquals("Wings too fast.", c.getString("note"))
        assertEquals(AssetsReview.NOTE_MAX, AssetsReview.verdictBody("s", "a", false, "x".repeat(3000), null).getString("note").length)
    }

    // Codex on #44 (2026-12-14): pictures re-sent under the same paths must never show as the old ones, and a verdict
    // must land on the state as it is now, not on the manifest it was given from.
    @Test fun `revisions - read from the manifest and the sets frame, and a picture's address and cache key carry the set's`() {
        val m = AssetsReview.parseManifest("goblin-goods", JSONObject(manifest))!!
        assertEquals("v-abc-1234", m.revision)
        assertEquals("r1", m.assets[0].rev)
        assertNull(m.assets[1].rev)
        val f = Protocol.parse("""{"type":"assetSets","sets":[{"set":"goblin-goods","revision":"v-abc-1234","counts":{}},{"set":"old"}]}""") as Protocol.Frame.AssetSets
        assertEquals("v-abc-1234", f.sets[0].revision)
        assertNull(f.sets[1].revision)
        val before = AssetsReview.fileUrl("goblin-goods", "anim/slime-idle.gif", "v-abc-1234")
        val after = AssetsReview.fileUrl("goblin-goods", "anim/slime-idle.gif", "v-def-5678")
        assertEquals("/chief/assets/goblin-goods/files/anim/slime-idle.gif?rev=v-abc-1234", before)
        assertTrue("the same path in a new revision is another picture", before != after)
        assertEquals("/chief/assets/goblin-goods/files/a.gif", AssetsReview.fileUrl("goblin-goods", "a.gif", null))
    }

    @Test fun `verdicts - each lands on the manifest as it is now, a newer revision fetched meanwhile is left as the hub said`() {
        val m = AssetsReview.parseManifest("goblin-goods", JSONObject(manifest))!!
        val slime = m.assets[0]
        val bat = m.assets[1]
        // two quick verdicts, each applied to the state as it is when it comes back: both stay
        var state: AssetsReview.Manifest? = m
        state = AssetsReview.afterVerdict(state, slime, approved = true)
        state = AssetsReview.afterVerdict(state, bat, approved = false)
        assertEquals(AssetsReview.OWNER_APPROVED, state!!.assets[0].status)
        assertEquals(AssetsReview.CHANGES_REQUESTED, state.assets[1].status)
        // a newer manifest came meanwhile with new artwork for it: not marked by a verdict on the old one
        val newer = m.copy(revision = "v-def-5678", assets = m.assets.map { if (it.id == "slime-idle") it.copy(rev = "r2") else it })
        val kept = AssetsReview.afterVerdict(newer, slime, approved = true)!!
        assertEquals(AssetsReview.CRITIC_PASSED, kept.assets[0].status)
        assertEquals("v-def-5678", kept.revision)
        assertNull(AssetsReview.afterVerdict(null, slime, approved = true))
        // the verdict names the revision looked at, so the hub refuses one on artwork it no longer keeps
        assertEquals("r1", AssetsReview.verdictBody("goblin-goods", "slime-idle", true, null, "r1").getString("rev"))
        assertFalse(AssetsReview.verdictBody("goblin-goods", "slime-idle", true, null, null).has("rev"))
    }

    // The second review of #44 (2026-12-14): a 6000 x 6000 contact sheet decoded whole is about 144 MB and crashes the
    // app when drawn; every picture is decoded at most about the screen's width on its longer side.
    @Test fun `pictures are decoded no bigger than the screen, keeping their shape`() {
        assertEquals(1440 to 1440, AssetsReview.decodeSize(6000, 6000, 1440))
        assertEquals(1440 to 360, AssetsReview.decodeSize(4096, 1024, 1440))
        assertEquals(360 to 1440, AssetsReview.decodeSize(1024, 4096, 1440))
        assertNull("one that fits is decoded as it is", AssetsReview.decodeSize(64, 64, 1440))
        assertNull(AssetsReview.decodeSize(1440, 900, 1440))
        assertEquals("never 0 on a side", 1440 to 1, AssetsReview.decodeSize(4000, 1, 1440))
        assertNull("an unknown size is left to the decoder", AssetsReview.decodeSize(0, 0, 1440))
        assertEquals("never under 256 on the longer side, whatever the screen says", 256 to 256, AssetsReview.decodeSize(1000, 1000, 10))
    }

    @Test fun `chips and addresses`() {
        val sets = listOf(AssetsReview.SetInfo("goblin-goods", "Goblin Goods", 1, null, null))
        assertEquals(listOf("assets:goblin-goods"), AssetsReview.chips(sets))
        assertEquals("goblin-goods", AssetsReview.setOfChip("assets:goblin-goods"))
        assertNull(AssetsReview.setOfChip("dashboard"))
        assertNull(AssetsReview.setOfChip("assets:../x"))
        assertEquals("/chief/assets/goblin-goods/files/anim/slime%20idle.gif", AssetsReview.fileUrl("goblin-goods", "anim/slime idle.gif", null))
        assertTrue(AssetsReview.isGif("a/b.GIF"))
        assertFalse(AssetsReview.isGif("a/b.png"))
    }

    // Request 40 (the fresh review of #44, 2026-12-15): two identical POSTs made two entries and two messages to the
    // chief. Each verdict carries a client id, the same when the same verdict is sent again, so the hub takes it once.
    @Test fun `a verdict's client id - the same for the same verdict sent again, new for another, in the body`() {
        var n = 0
        val ids = AssetsReview.ClientIds { "app-id-" + (n++) }
        val a = ids.of("slime-idle", "r1", true, null)
        assertEquals("app-id-0", a)
        assertEquals("sent again (a retry, a second tap)", a, ids.of("slime-idle", "r1", true, null))
        assertEquals("a note the same once trimmed", ids.of("bat_fly", "r2", false, " Slower. "), ids.of("bat_fly", "r2", false, "Slower."))
        assertEquals("a blank note is no note", ids.of("bat_fly", "r2", false, "  "), ids.of("bat_fly", "r2", false, null))
        for (other in listOf(ids.of("slime-idle", "r1", false, null), ids.of("slime-idle", "r9", true, null), ids.of("chest", "r1", true, null),
            ids.of("bat_fly", "r2", false, "Faster."))) assertTrue(other != a)
        val body = AssetsReview.verdictBody("goblin-goods", "slime-idle", true, null, "r1", a)
        assertEquals("app-id-0", body.getString("clientId"))
        assertFalse(AssetsReview.verdictBody("goblin-goods", "slime-idle", true, null, "r1", null).has("clientId"))
        // the default ids fit the hub's rule: 8 to 64 letters, digits, _ and -
        val real = AssetsReview.ClientIds().of("slime-idle", "r1", true, null)
        assertTrue(real, Regex("^[A-Za-z0-9_-]{8,64}$").matches(real))
        assertTrue(real != AssetsReview.ClientIds().of("slime-idle", "r1", true, null))
    }
}
