package dev.crittercodes.goblinworks.voice.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** DECISIONS 80, part 2: Ship in Ops (app 0.29.0). Tests first. */
class ShipTest {
    private val body = """{"pulls":[
        {"number":7,"title":"Add the Ship section","url":"https://github.com/example/demo/pull/7","author":"builder-bot","request":"req_0123456789ab",
         "branch":"work/2026-12-13-request-3","head":"c0ffee01","draft":false,"checks":{"state":"green","failing":[],"running":[],"total":1},
         "review":"","mergeable":"MERGEABLE","hold":null,"safe":true,"line":"Safe to merge","waitingOn":[],"updatedAt":"2026-12-13T02:46:44Z"},
        {"number":8,"title":"Red one","url":"https://github.com/example/demo/pull/8","author":"CritterCodes","request":null,
         "branch":"fix","head":"abc","draft":false,"checks":{"state":"red","failing":["test"],"running":[],"total":1},
         "review":"CHANGES_REQUESTED","mergeable":"MERGEABLE","hold":{"by":"Claude (review)","reason":"a review is pending","token":"bench runner","at":"2026-12-13T03:00:00Z"},
         "safe":false,"line":"Waiting on checks red: test, a hold: Claude (review), a review is pending","waitingOn":[{"kind":"checks-red","words":"checks red: test"}],"updatedAt":"2026-12-13T03:01:00Z"}
    ]}"""

    @Test fun `the hub's list is read`() {
        val list = Ship.parse(body)!!
        assertEquals(2, list.size)
        val a = list[0]
        assertEquals(7, a.number); assertEquals("Add the Ship section", a.title); assertEquals("builder-bot", a.author)
        assertEquals("req_0123456789ab", a.request); assertTrue(a.safe); assertEquals("Safe to merge", a.line)
        assertEquals("green", a.checks); assertNull(a.hold)
        val b = list[1]
        assertFalse(b.safe); assertEquals("red", b.checks); assertEquals("CHANGES_REQUESTED", b.review)
        assertEquals("Claude (review)", b.hold?.by); assertEquals("a review is pending", b.hold?.reason)
        assertNull(Ship.parse("not json")); assertNull(Ship.parse("""{"nope":1}"""))
    }

    @Test fun `one line, green when safe, amber when waiting`() {
        val (a, b) = Ship.parse(body)!!
        assertEquals(Ship.Tone.GREEN, Ship.tone(a))
        assertEquals(Ship.Tone.AMBER, Ship.tone(b))
        assertEquals("Waiting on checks red: test, a hold: Claude (review), a review is pending", b.line)
    }

    @Test fun `who built it, said plainly`() {
        val (a, b) = Ship.parse(body)!!
        assertEquals("#7 · builder-bot · request req_0123456789ab", Ship.byline(a))
        assertEquals("#8 · CritterCodes", Ship.byline(b))
    }

    @Test fun `Needs you shows the pull requests that are safe to merge, each with Merge`() {
        val pulls = mapOf("demo" to Ship.parse(body)!!)
        val items = Inbox.items(Inbox.Sources(pulls = pulls), emptyMap(), 1_000L)
        assertEquals(1, items.size)
        val i = items[0]
        assertEquals(Inbox.Kind.PULL, i.kind); assertEquals("demo", i.project)
        assertEquals("Safe to merge · #7", i.title); assertEquals("Add the Ship section", i.sub)
        assertEquals(Inbox.Target.Pull("demo", 7), i.target)
    }

    @Test fun `merge's body, and anyway only when asked`() {
        assertEquals("{}", Ship.mergeBody(anyway = false))
        assertEquals("""{"anyway":true}""", Ship.mergeBody(anyway = true))
        assertEquals("""{"reason":"built twice"}""", Ship.closeBody("  built twice "))
    }

    @Test fun `the hub's refusals said plainly`() {
        val notSafe = BoardClient.problem(409, """{"error":"Not safe to merge: waiting on checks running."}""")
        assertEquals(BoardClient.Kind.REFUSED, notSafe.kind)
        assertEquals("Not safe to merge: waiting on checks running.", notSafe.message)
        val noKey = BoardClient.problem(403, """{"error":"Only the phone's own key can merge or close."}""")
        assertTrue(noKey.message.contains("phone's own key"))
    }

    // ---- app 0.29.1, the owner's screenshot 2026-12-13 ----
    private fun one(fields: String) = Ship.parse("""{"pulls":[{"number":2,"title":"t","checks":{"state":"green"},"mergeable":"UNKNOWN",$fields}]}""")!![0]

    @Test fun `GitHub still working out whether it merges is a grey Checking, not amber`() {
        val p = one(""""safe":false,"checking":true,"line":"Checking…","waitingOn":[{"kind":"mergeable-unknown","words":"GitHub working out whether it merges"}]""")
        assertTrue(p.checking)
        assertEquals(Ship.Tone.GREY, Ship.tone(p))
        assertEquals("Checking…", Ship.shown(p))
        assertNull(Ship.alsoChecking(p))
        // an older hub (0.29.0) says it the old way: shown the same
        val old = one(""""safe":false,"line":"Waiting on GitHub working out whether it merges","waitingOn":[{"kind":"mergeable-unknown","words":"GitHub working out whether it merges"}]""")
        assertEquals(Ship.Tone.GREY, Ship.tone(old)); assertEquals("Checking…", Ship.shown(old))
    }

    @Test fun `checking beside something else, amber for the rest and a grey note for the checking`() {
        val p = one(""""safe":false,"checking":true,"line":"Waiting on checks red: GitGuardian Security Checks","waitingOn":[{"kind":"checks-red","words":"checks red: GitGuardian Security Checks"},{"kind":"mergeable-unknown","words":"GitHub working out whether it merges"}]""")
        assertEquals(Ship.Tone.AMBER, Ship.tone(p))
        assertEquals("Waiting on checks red: GitGuardian Security Checks", Ship.shown(p))
        assertEquals("Checking whether it merges…", Ship.alsoChecking(p))
    }

    @Test fun `the lime Merge only on a safe card, otherwise a quiet Merge anyway`() {
        val (a, b) = Ship.parse(body)!!
        assertEquals(Ship.MergeLook.PRIMARY, Ship.mergeLook(a)); assertEquals("Merge", Ship.mergeLabel(a))
        assertEquals(Ship.MergeLook.QUIET, Ship.mergeLook(b)); assertEquals("Merge anyway…", Ship.mergeLabel(b))
        val checking = one(""""safe":false,"checking":true,"line":"Checking…","waitingOn":[{"kind":"mergeable-unknown","words":"x"}]""")
        assertEquals(Ship.MergeLook.QUIET, Ship.mergeLook(checking))
    }

    @Test fun `the Merge anyway question says why plainly`() {
        val (_, b) = Ship.parse(body)!!
        assertEquals("It is not safe to merge: waiting on checks red: test, a hold: Claude (review), a review is pending. Merge it only if you mean to.", Ship.anywayWhy(b))
        val checking = one(""""safe":false,"checking":true,"line":"Checking…","waitingOn":[{"kind":"mergeable-unknown","words":"x"}]""")
        assertEquals("GitHub is still checking whether it merges. Merge it only if you mean to.", Ship.anywayWhy(checking))
    }

    @Test fun `a card still checking asks for one more read, a settled list none`() {
        val settled = mapOf("demo" to Ship.parse(body)!!)
        assertFalse(Ship.anyChecking(settled))
        val p = one(""""safe":false,"checking":true,"line":"Checking…","waitingOn":[{"kind":"mergeable-unknown","words":"x"}]""")
        assertTrue(Ship.anyChecking(settled + ("other" to listOf(p))))
    }

    @Test fun `the Ship section is one of Ops' sections`() {
        assertTrue(Desk.chips(listOf("dashboard", Ship.SECTION, "questions")).contains(Ship.SECTION))
        assertEquals("ship", Ship.SECTION)
    }
}
