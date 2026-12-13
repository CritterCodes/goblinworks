package dev.crittercodes.goblinworks.voice.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The owner on app 0.28 (2026-12-13, by voice): "the switcher doesn't need to be in the desk … dashboard should be the
 * default tab for desk. usage can move into the switcher like settings … if I go to a chat, type, then switch to another
 * chat, type and send, then go back to the other chat my message should still be there". And its new name: "let's do
 * ops". App 0.28.2.
 */
class OpsFeedbackTest {
    // ---------------------------------------------------------------- the Desk is Ops

    @Test fun `the sheet's label is one constant, Ops`() {
        assertEquals("Ops", Desk.LABEL)
    }

    @Test fun `Ops opens on Dashboard, whatever needs him and wherever it was left`() {
        assertEquals("dashboard", Desk.DASHBOARD)
        assertEquals(Desk.DASHBOARD, Desk.FIRST)
        assertEquals(Desk.DASHBOARD, Desk.sectionOnOpen())
    }

    @Test fun `its chips are Needs you and the sections, no project switcher among them`() {
        assertEquals(listOf(Desk.NEEDS, "dashboard", "questions", "requests"), Desk.chips(listOf("dashboard", "questions", "requests")))
    }

    // ---------------------------------------------------------------- the switcher's footer

    @Test fun `usage is in the switcher, right after Settings`() {
        val f = Switcher.FOOTER
        assertEquals(Switcher.Footer.SETTINGS, f.first())
        assertEquals(f.indexOf(Switcher.Footer.SETTINGS) + 1, f.indexOf(Switcher.Footer.USAGE))
        assertEquals(Switcher.Footer.entries.toSet(), f.toSet())
    }

    // ---------------------------------------------------------------- drafts

    @Test fun `the owner's scenario - type in A, switch to B, type and send there, back to A - A's words are there`() {
        val drafts = mutableMapOf<String, String>()
        Drafts.put(drafts, "alpha", "half a thought")          // typed in A
        assertEquals("", Drafts.of(drafts, "beta"))           // switched to B: B's own (empty) box
        Drafts.put(drafts, "beta", "do the thing")             // typed in B
        Drafts.sent(drafts, "beta")                            // sent from B
        assertEquals("", Drafts.of(drafts, "beta"))
        assertEquals("half a thought", Drafts.of(drafts, "alpha"))
        // to Ops and Bolin's chat and back: his words to Bolin are his own, A's still there
        Drafts.put(drafts, "bolin", "check the runner")
        assertEquals("half a thought", Drafts.of(drafts, "alpha"))
        assertEquals("check the runner", Drafts.of(drafts, "bolin"))
    }

    @Test fun `a question's answer has its own draft, never a session's, with its stance`() {
        val drafts = mutableMapOf<String, String>()
        val words = Drafts.questionWords("goblinworks", "Q7")
        val stance = Drafts.questionStance("goblinworks", "Q7")
        assertTrue(words != stance)
        // session names are lowercase letters, digits and dashes: a question's key can never be one
        assertFalse(Regex("[a-z0-9-]+").matches(words))
        var w by Drafts.Field(drafts, words)
        var s by Drafts.Field(drafts, stance, default = "answer")
        assertEquals("", w); assertEquals("answer", s)
        w = "yes, ship it"; s = "agree"
        assertEquals("yes, ship it", drafts[words]); assertEquals("agree", drafts[stance])
        // another question's are its own
        assertEquals("", Drafts.of(drafts, Drafts.questionWords("goblinworks", "Q8")))
        // back to the default: nothing kept
        w = ""; s = "answer"
        assertTrue(drafts.isEmpty())
    }

    @Test fun `drafts outlive the app - written and read back, a sent one gone`() {
        val drafts = mutableMapOf<String, String>()
        Drafts.put(drafts, "alpha", "line one\nline \"two\"")
        Drafts.put(drafts, "beta", "sent soon")
        Drafts.sent(drafts, "beta")
        val back = Drafts.decode(Drafts.encode(drafts))
        assertEquals(mapOf("alpha" to "line one\nline \"two\""), back)
    }

    @Test fun `what is kept is small - few drafts, each cut, blanks never - and a damaged record reads as none`() {
        val many = (1..100).associate { "s$it" to "x".repeat(20_000) }
        val back = Drafts.decode(Drafts.encode(many))
        assertTrue(back.size <= Drafts.MAX_KEPT)
        assertTrue(back.values.all { it.length <= Drafts.MAX_CHARS })
        assertEquals(emptyMap<String, String>(), Drafts.decode(Drafts.encode(mapOf("a" to "   "))))
        assertEquals(emptyMap<String, String>(), Drafts.decode("{not json"))
        assertEquals(emptyMap<String, String>(), Drafts.decode(null))
    }
}
