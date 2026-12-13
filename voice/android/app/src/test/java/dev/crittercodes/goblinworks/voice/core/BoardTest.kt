package dev.crittercodes.goblinworks.voice.core

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** S1d: the hub's board read into plain data, and the Questions page's rules (a stance and his words; a read-back). */
class BoardTest {
    // What GET /projects/<p>/questions answers (devteam/src/api.mjs), trimmed.
    private val board = """{"questions":[
        {"id":"Q2","state":"open","kind":"owner","title":"What are the pieces called?","body":"Claude proposed **three** names; see [CLAUDE.md](../CLAUDE.md).","question":"…","status":"not asked yet","definedIn":"[CLAUDE.md](../CLAUDE.md)","line":12,
         "answers":[{"id":"ans_aaaaaaaaaaaa","question":"Q2","stance":"agree","words":"Yes, those","byName":"The owner","via":"phone","at":"2026-12-10T10:00:00.000Z","recorded":false,"yours":true}]},
        {"id":"Q3","state":"open","kind":"owner","title":"Merge by hand?","body":"","status":"not asked yet","definedIn":"","answers":[
         {"id":"ans_bbbbbbbbbbbb","question":"Q3","stance":"answer","words":"Yes","byName":"The owner","via":null,"at":"2026-12-10T09:00:00.000Z","recorded":true,"yours":true}]},
        {"id":"Q4","state":"open","kind":"team","title":"Tokens?","body":"","status":"","definedIn":"","answers":[]},
        {"id":"Q7","state":"parked","kind":"owner","title":"A second app?","body":"","status":"parked","definedIn":"","answers":[]}],
      "closed":3,"commit":"abc","ref":"refs/remotes/origin/main","problems":[{"file":"docs/OPEN-QUESTIONS.md","line":4,"message":"a bad table"}],
      "flagged":[{"id":"ans_cccccccccccc","question":"Q1","stance":"note","words":"Never mind","byName":"The owner","via":"phone","at":"2026-12-09T09:00:00.000Z","recorded":true,"yours":true,"flag":"taken back, but written into the docs: take it out of them"}]}"""

    @Test fun `the board parses - open and parked, answers with where they stand, flagged ones, problems`() {
        val v = Board.parseView(board)!!
        assertEquals(listOf("Q2", "Q3", "Q4"), v.open.map { it.id })
        assertEquals(listOf("Q7"), v.parked.map { it.id })
        assertEquals(3, v.closed)
        val mine = v.questions[0].answers.single()
        assertEquals("agree", mine.stance); assertEquals("Yes, those", mine.words); assertTrue(mine.canTakeBack)
        assertEquals("Waiting to be recorded", Board.standing(mine))
        val recorded = v.questions[1].answers.single()
        assertFalse(recorded.canTakeBack); assertEquals("Recorded in the docs", Board.standing(recorded)); assertNull(recorded.via)
        val flagged = v.flagged.single()
        assertNotNull(flagged.flag); assertFalse(flagged.canTakeBack)
        assertEquals("Taken back, but written into the docs", Board.standing(flagged))
        assertEquals(listOf("docs/OPEN-QUESTIONS.md: a bad table"), v.problems)
        // waiting for him: open questions with no answer of his (Q4 only; Q3's is recorded, Q2's waits to be recorded)
        assertEquals(1, v.waiting)
    }

    @Test fun `someone else's answer is not his to take back - an older hub without yours means the owner's`() {
        val theirs = Board.parseAnswer(JSONObject("""{"id":"ans_dddddddddddd","question":"Q1","stance":"answer","words":"x","recorded":false,"yours":false}"""))!!
        assertFalse(theirs.canTakeBack)
        val old = Board.parseAnswer(JSONObject("""{"id":"ans_dddddddddddd","question":"Q1","stance":"answer","words":"x","recorded":false}"""))!!
        assertTrue(old.canTakeBack)
    }

    @Test fun `what is not a board is null, not an empty board`() {
        assertNull(Board.parseView("<html>not found</html>"))
        assertNull(Board.parseView("""{"error":"nope"}"""))
        assertNull(Board.parseProjects("[]"))
        assertEquals(listOf(Board.Project("demo", true), Board.Project("other", false)),
            Board.parseProjects("""{"projects":[{"name":"demo","board":true},{"name":"other"},{"board":true}]}"""))
    }

    @Test fun `one question and one answer, as the hub sends them back`() {
        assertEquals("Q2", Board.parseOneQuestion("""{"question":{"id":"Q2","title":"T","answers":[]}}""")!!.id)
        assertEquals("ans_aaaaaaaaaaaa", Board.parseOneAnswer("""{"answer":{"id":"ans_aaaaaaaaaaaa","words":"w"}}""")!!.id)
        assertNull(Board.parseOneAnswer("""{"error":"x"}"""))
    }

    @Test fun `an answer is a stance and his words, trimmed, sent as from the phone`() {
        val j = JSONObject(Board.answerBody("talk", "  let's talk about it  "))
        assertEquals("talk", j.getString("stance")); assertEquals("let's talk about it", j.getString("words")); assertEquals("phone", j.getString("via"))
        assertEquals(listOf("answer", "agree", "disagree", "talk", "note"), Board.STANCES.map { it.first })
    }

    @Test fun `nothing is saved without words and a stance, nor past the hub's limit`() {
        assertEquals("Say or type your answer first.", Board.check("answer", "   "))
        assertEquals("Pick a stance.", Board.check("perhaps", "yes"))
        assertNotNull(Board.check("answer", "x".repeat(Board.MAX_WORDS + 1)))
        assertNull(Board.check("answer", "  " + "x".repeat(Board.MAX_WORDS) + "  "))
    }

    @Test fun `the read-back says the question, the stance and his words exactly`() {
        val q = Board.parseView(board)!!.questions[0]
        val said = Board.readBack(q, "disagree", "  No, call them something else  ")
        assertEquals("Q2: What are the pieces called?\n\nDisagree, in your words:\n“No, call them something else”", said)
    }

    @Test fun `briefly - markdown made plain, cut at a word`() {
        assertEquals("Claude proposed three names; see CLAUDE.md.", Board.plain("Claude proposed **three** names; see [CLAUDE.md](../CLAUDE.md)."))
        val b = Board.brief("word ".repeat(60), 40)
        assertTrue(b.endsWith("…")); assertTrue(b.length <= 41); assertFalse(b.contains("  "))
        assertEquals("short", Board.brief("short"))
    }

    // ---- review 1 (2026-12-10) ----
    @Test fun `review 1 - a save whose reply was lost is found in the list as his own unrecorded answer, or not`() {
        val v = Board.parseView(board)!!
        assertTrue(Board.savedAlready(v, "Q2", "agree", "  Yes, those ", before = emptySet()))
        assertFalse(Board.savedAlready(v, "Q2", "disagree", "Yes, those", before = emptySet()))   // another stance
        assertFalse(Board.savedAlready(v, "Q4", "answer", "Yes, those", before = emptySet()))
        assertFalse(Board.savedAlready(null, "Q2", "agree", "Yes, those", before = emptySet()))
    }

    // ---- review 3 (2026-12-10) ----
    @Test fun `review 3 - an answer recorded since the send counts as this send landing`() {
        val v = Board.parseView(board)!!
        assertTrue(Board.savedAlready(v, "Q3", "answer", "Yes", before = emptySet()))
    }

    @Test fun `review 3 - an identical answer of his that was there before the send is not this send`() {
        val v = Board.parseView(board)!!
        assertFalse(Board.savedAlready(v, "Q2", "agree", "Yes, those", before = setOf("ans_aaaaaaaaaaaa")))
        assertFalse(Board.savedAlready(v, "Q3", "answer", "Yes", before = setOf("ans_bbbbbbbbbbbb")))
        assertEquals(setOf("ans_aaaaaaaaaaaa"), Board.answerIds(v, "Q2"))
        assertEquals(emptySet<String>(), Board.answerIds(null, "Q2"))
    }

    @Test fun `review 1 - after a save only the words that were sent are cleared`() {
        assertEquals("", Board.afterSave("Yes, MIT", "Yes, MIT"))
        assertEquals("and one more thing", Board.afterSave("Yes, MIT and one more thing", "Yes, MIT"))
        assertEquals("Something else", Board.afterSave("Something else", "Yes, MIT"))
    }

    @Test fun `review 1 - the Questions tab shows only while the hub keeps a board`() {
        assertTrue(Board.offered(listOf(Board.Project("a", false), Board.Project("b", true))))
        assertFalse(Board.offered(listOf(Board.Project("a", false))))
        assertFalse(Board.offered(emptyList()))
    }

    // ---- review 4 (2026-12-10) ----
    @Test fun `review 4 - words trimmed as the hub trims them (JS trim, the byte-order mark too), on the read-back and the send`() {
        val said = "﻿  Yes, MIT  ﻿"
        assertEquals("Yes, MIT", Board.hubTrim(said))
        assertEquals("Yes, MIT", JSONObject(Board.answerBody("answer", said)).getString("words"))
        assertTrue(Board.readBack(Board.parseView(board)!!.questions[0], "answer", said).endsWith("“Yes, MIT”"))
        assertEquals("Say or type your answer first.", Board.check("answer", "﻿ ﻿"))
    }

    @Test fun `review 5 - a trailing U+001F is trimmed - Kotlin's trim is wider than JS's, the app trims first, so both agree`() {
        assertEquals("Yes", Board.hubTrim("Yes\u001F"))
        assertEquals("Yes", JSONObject(Board.answerBody("answer", "\u001FYes\u001F")).getString("words"))
    }

    @Test fun `the project shown first - the one picked, else the session's folder, else the first with a board`() {
        val ps = listOf(Board.Project("alpha", false), Board.Project("beta", true), Board.Project("goblinworks", true))
        assertEquals("goblinworks", Board.pick(ps, null, "/home/me/goblinworks"))
        assertEquals("beta", Board.pick(ps, "beta", "/home/me/goblinworks"))
        assertEquals("beta", Board.pick(ps, "alpha", null))   // no board there
        assertEquals("beta", Board.pick(ps, "gone", "/somewhere/else"))
        assertNull(Board.pick(listOf(Board.Project("alpha", false)), null, null))
    }
}
