package dev.crittercodes.goblinworks.voice.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * S1d reviews 2 and 3: his answer is never sent twice without him seeing that the first may have landed — not when the
 * activity is made again mid-save (the save and its judging outlive it, the outcome kept in AppState), and not when the
 * process died mid-save (the "sent" marker survives in saved state, and the board is read and looked at first).
 */
class SaveGuardTest {
    private val answer = Board.Answer("ans_aaaaaaaaaaaa", "Q1", "answer", "MIT", "o", "phone", "", false, true)
    private val ok = BoardClient.Reply.Ok(answer)
    private val lost = BoardClient.Reply.Failed(BoardClient.Problem(BoardClient.Kind.MAYBE_SAVED, "may have been saved"))
    private val notSent = BoardClient.Reply.Failed(BoardClient.Problem(BoardClient.Kind.UNREACHABLE, "Can't reach the hub"))
    private fun board(vararg answers: Board.Answer) = boardOf("demo", *answers)
    /** A board of [project] on [hub]: Q1 with [answers], Q2 with none. */
    private fun boardOf(project: String, vararg answers: Board.Answer, hub: String = "http://h") =
        BoardClient.Reply.Ok(Board.View(listOf(
            Board.Question("Q1", "open", "owner", "t", "", "", "", answers.toList()),
            Board.Question("Q2", "open", "owner", "t", "", "", "", emptyList()),
        ), 0, emptyList(), emptyList(), project, hub))
    private val noBoard: () -> BoardClient.Reply<Board.View> = { throw AssertionError("the board is read only when the reply was lost") }

    @Test fun `nothing sent - nothing to do`() {
        assertEquals(SaveGuard.Next.Idle, SaveGuard.next(null))
    }

    @Test fun `a save still on its way or being judged - wait, the page locked`() {
        assertEquals(SaveGuard.Next.Waiting, SaveGuard.next(SaveGuard.Pending("answer", "MIT", emptySet(), null)))
    }

    @Test fun `an outcome that came while the page was away or being made again - applied, never sent again`() {
        val o = SaveGuard.Outcome.Saved("Saved.")
        assertEquals(SaveGuard.Next.Apply(o), SaveGuard.next(SaveGuard.Pending("answer", "MIT", emptySet(), o)))
    }

    @Test fun `the process died mid-save - an orphaned save is looked up on the board before anything else`() {
        val s = SaveGuard.Sent("talk", "Later", setOf("ans_bbbbbbbbbbbb"))
        assertEquals(SaveGuard.Next.Check(s), SaveGuard.next(SaveGuard.Pending("talk", "Later", s.before, null, orphan = true)))
    }

    // ---- review 5 (2026-12-10) ----
    @Test fun `review 5 - a new pairing drops the saves kept for another hub`() {
        val saves = mapOf(
            SaveGuard.key("http://hub-a:8790", "demo", "Q1") to 1,
            SaveGuard.key("http://hub-b:8790", "demo", "Q1") to 2,
            SaveGuard.key("http://hub-a:8790", "other", "Q2") to 3,
        )
        assertEquals(setOf(1, 3), SaveGuard.forHub(saves, "http://hub-a:8790").values.toSet())
        assertEquals(emptyMap<String, Int>(), SaveGuard.forHub(saves, "http://hub-a"))   // another port is another hub
    }

    // ---- final check of review 5 (2026-12-10) ----
    @Test fun `final check - disconnecting drops no save, so re-pairing the same hub mid-save never unlocks a second send`() {
        val saves = mapOf(
            SaveGuard.key("http://hub-a:8790", "demo", "Q1") to SaveGuard.Pending("answer", "MIT", emptySet(), null),
            SaveGuard.key("http://hub-a:8790", "demo", "Q2") to SaveGuard.Pending("talk", "Later", emptySet(), null, orphan = true),
            SaveGuard.key("http://hub-a:8790", "demo", "Q3") to SaveGuard.Pending("note", "x", emptySet(), SaveGuard.Outcome.Saved(SaveGuard.SAVED)),
        )
        assertEquals(saves, SaveGuard.afterPairing(saves, null))
        // and re-paired with the same hub: still there, so the page stays locked until the outcome comes
        assertEquals(saves, SaveGuard.afterPairing(SaveGuard.afterPairing(saves, null), "http://hub-a:8790"))
        assertEquals(SaveGuard.Next.Waiting, SaveGuard.next(SaveGuard.afterPairing(saves, null)[SaveGuard.key("http://hub-a:8790", "demo", "Q1")]))
    }

    @Test fun `final check - a switch to another hub keeps saves in flight or still to be checked, drops settled ones`() {
        val inFlight = SaveGuard.Pending("answer", "MIT", emptySet(), null)
        val orphan = SaveGuard.Pending("talk", "Later", emptySet(), null, orphan = true)
        val settled = SaveGuard.Pending("note", "x", emptySet(), SaveGuard.Outcome.Unsure(SaveGuard.UNSURE))
        val mine = SaveGuard.Pending("answer", "Yes", emptySet(), SaveGuard.Outcome.Saved(SaveGuard.SAVED))
        val saves = mapOf(
            SaveGuard.key("http://hub-a:8790", "demo", "Q1") to inFlight,
            SaveGuard.key("http://hub-a:8790", "demo", "Q2") to orphan,
            SaveGuard.key("http://hub-a:8790", "demo", "Q3") to settled,
            SaveGuard.key("http://hub-b:8790", "demo", "Q1") to mine,
        )
        assertEquals(
            setOf(SaveGuard.key("http://hub-a:8790", "demo", "Q1"), SaveGuard.key("http://hub-a:8790", "demo", "Q2"), SaveGuard.key("http://hub-b:8790", "demo", "Q1")),
            SaveGuard.afterPairing(saves, "http://hub-b:8790").keys)
    }

    @Test fun `review 5 - the unsure warning clears once his answer shows in the list`() {
        val hub = "http://h"
        val unsure = mapOf(
            SaveGuard.key(hub, "demo", "Q1") to SaveGuard.Sent("answer", "MIT", emptySet()),
            SaveGuard.key(hub, "demo", "Q2") to SaveGuard.Sent("answer", "Not there", emptySet()),
            SaveGuard.key(hub, "other", "Q1") to SaveGuard.Sent("answer", "MIT", emptySet()),   // another project's board
            SaveGuard.key("http://elsewhere", "demo", "Q1") to SaveGuard.Sent("answer", "MIT", emptySet()),   // another hub
        )
        val left = SaveGuard.stillUnsure(unsure, (board(answer) as BoardClient.Reply.Ok).value)
        assertEquals(unsure.keys - SaveGuard.key(hub, "demo", "Q1"), left.keys)
        // only an identical answer from before the send: still unsure
        val before = mapOf(SaveGuard.key(hub, "demo", "Q1") to SaveGuard.Sent("answer", "MIT", setOf(answer.id)))
        assertEquals(before, SaveGuard.stillUnsure(before, (board(answer) as BoardClient.Reply.Ok).value))
    }

    @Test fun `final check - a warning never clears against another project's board`() {
        val hub = "http://h"
        val unsure = mapOf(SaveGuard.key(hub, "other", "Q1") to SaveGuard.Sent("answer", "MIT", emptySet()))
        assertEquals(unsure, SaveGuard.stillUnsure(unsure, (boardOf("demo", answer) as BoardClient.Reply.Ok).value))
        assertEquals(emptyMap<String, SaveGuard.Sent>(), SaveGuard.stillUnsure(unsure, (boardOf("other", answer) as BoardClient.Reply.Ok).value))
    }

    // ---- final check of 7eece83 (2026-12-10) ----
    @Test fun `final check 2 - a board is shown only on the hub and project it is of`() {
        val v = (boardOf("demo", hub = "http://hub-a:8790") as BoardClient.Reply.Ok).value
        assertTrue(Board.showable(v, "http://hub-a:8790", "demo"))
        assertFalse(Board.showable(v, "http://hub-b:8790", "demo"))   // a save finishing after a switch: same project name, another hub
        assertFalse(Board.showable(v, "http://hub-a:8790", "other"))
        assertFalse(Board.showable(v, null, "demo"))
        assertFalse(Board.showable(v, "http://hub-a:8790", null))
    }

    @Test fun `final check 2 - a warning clears only against its own hub's board`() {
        val unsure = mapOf(SaveGuard.key("http://hub-a:8790", "demo", "Q1") to SaveGuard.Sent("answer", "MIT", emptySet()))
        assertEquals(unsure, SaveGuard.stillUnsure(unsure, (boardOf("demo", answer, hub = "http://hub-b:8790") as BoardClient.Reply.Ok).value))
        assertEquals(emptyMap<String, SaveGuard.Sent>(), SaveGuard.stillUnsure(unsure, (boardOf("demo", answer, hub = "http://hub-a:8790") as BoardClient.Reply.Ok).value))
    }

    @Test fun `final check 2 - a warning for a question gone from a fresh board of its project is dropped`() {
        val hub = "http://h"
        val unsure = mapOf(
            SaveGuard.key(hub, "demo", "Q2") to SaveGuard.Sent("answer", "Not there", emptySet()),   // on the board, his answer not: kept
            SaveGuard.key(hub, "demo", "Q7") to SaveGuard.Sent("answer", "MIT", emptySet()),   // closed or gone: dropped
            SaveGuard.key(hub, "other", "Q7") to SaveGuard.Sent("answer", "MIT", emptySet()),   // another project: kept
        )
        assertEquals(setOf(SaveGuard.key(hub, "demo", "Q2"), SaveGuard.key(hub, "other", "Q7")),
            SaveGuard.stillUnsure(unsure, (board() as BoardClient.Reply.Ok).value).keys)
    }

    @Test fun `final check 2 - warnings after the pairing changes - all kept on disconnecting, only the new hub's on a switch`() {
        val unsure = mapOf(
            SaveGuard.key("http://hub-a:8790", "demo", "Q1") to SaveGuard.Sent("answer", "MIT", emptySet()),
            SaveGuard.key("http://hub-b:8790", "demo", "Q1") to SaveGuard.Sent("answer", "Yes", emptySet()),
        )
        assertEquals(unsure, SaveGuard.unsureAfterPairing(unsure, null))
        assertEquals(setOf(SaveGuard.key("http://hub-b:8790", "demo", "Q1")), SaveGuard.unsureAfterPairing(unsure, "http://hub-b:8790").keys)
    }

    @Test fun `final check 2 - a save that finishes after a switch names its hub in the message line`() {
        assertEquals("demo Q1: Saved.", SaveGuard.told("http://hub-a:8790", "http://hub-a:8790", "demo", "Q1", "Saved."))
        assertEquals("demo Q1 (on hub-a): Saved.", SaveGuard.told("http://hub-a:8790", "http://hub-b:8790", "demo", "Q1", "Saved."))
        assertEquals("demo Q1 (on hub-a): Saved.", SaveGuard.told("http://hub-a:8790", null, "demo", "Q1", "Saved."))
    }

    // ---- final check of 85bbb22 (2026-12-10) ----
    @Test fun `final check 3 - the hub is named by its host alone, unless the current hub shares it`() {
        assertEquals("demo Q1 (on http://hub-a:8790): Saved.", SaveGuard.told("http://hub-a:8790", "http://hub-a:8791", "demo", "Q1", "Saved."))
        assertEquals("demo Q1 (on https://hub-a): Saved.", SaveGuard.told("https://hub-a", "http://hub-a", "demo", "Q1", "Saved."))
        assertEquals("demo Q1 (on not a url): Saved.", SaveGuard.told("not a url", null, "demo", "Q1", "Saved."))
    }

    @Test fun `final check 3 - a board with problems drops no warning for a question it lacks`() {
        val hub = "http://h"
        val unsure = mapOf(SaveGuard.key(hub, "demo", "Q7") to SaveGuard.Sent("answer", "MIT", emptySet()))
        val partial = (board() as BoardClient.Reply.Ok).value.copy(problems = listOf("questions/Q7.md: unreadable"))
        assertEquals(unsure, SaveGuard.stillUnsure(unsure, partial))
        // his answer found clears it even so
        val found = mapOf(SaveGuard.key(hub, "demo", "Q1") to SaveGuard.Sent("answer", "MIT", emptySet()))
        assertEquals(emptyMap<String, SaveGuard.Sent>(), SaveGuard.stillUnsure(found, (board(answer) as BoardClient.Reply.Ok).value.copy(problems = listOf("x"))))
    }

    @Test fun `final check 3 - a new pairing never leaves the old hub's board on screen`() {
        val a = (boardOf("demo", hub = "http://hub-a:8790") as BoardClient.Reply.Ok).value
        assertEquals(a, Board.afterPairing(a, "http://hub-a:8790", "http://hub-a:8790"))   // re-paired with the same hub: kept
        assertEquals(null, Board.afterPairing(a, "http://hub-a:8790", "http://hub-b:8790"))   // a switch: gone, read again
        assertEquals(null, Board.afterPairing(a, "http://hub-a:8790", null))   // disconnected
        assertEquals(null, Board.afterPairing(a, "http://hub-b:8790", "http://hub-b:8790"))   // a board of another hub, whatever the pairing
        assertEquals(null, Board.afterPairing(null, "http://hub-a:8790", "http://hub-a:8790"))
        // and the pages show a board only on its own hub and project (Board.showable): A's board is not B's, same project or not
        assertFalse(Board.showable(a, "http://hub-b:8790", "demo"))
    }

    @Test fun `review 5 - the unsure warnings outlive the process`() {
        val unsure = mapOf("http://h|demo/Q1" to SaveGuard.Sent("answer", "MIT", setOf("ans_aaaaaaaaaaaa")))
        assertEquals(unsure, SaveGuard.decodeSent(SaveGuard.encodeSent(unsure)))
        assertEquals(emptyMap<String, SaveGuard.Sent>(), SaveGuard.decodeSent(null))
    }

    // ---- review 4 (2026-12-10) ----
    @Test fun `review 4 - saves outlive the process - kept and brought back with their words, ids and outcomes`() {
        val saves = mapOf(
            "http://h|demo/Q1" to SaveGuard.Pending("answer", "MIT “quoted”\nline", setOf("ans_aaaaaaaaaaaa", "ans_bbbbbbbbbbbb"), SaveGuard.Outcome.Unsure(SaveGuard.UNSURE), told = true),
            "http://h|demo/Q2" to SaveGuard.Pending("note", "Later", emptySet(), SaveGuard.Outcome.Saved(SaveGuard.SAVED)),
            "http://h|demo/Q3" to SaveGuard.Pending("talk", "x", emptySet(), SaveGuard.Outcome.NotSaved("Can't reach the hub")),
        )
        assertEquals(saves, SaveGuard.decode(SaveGuard.encode(saves)))
        assertEquals(emptyMap<String, SaveGuard.Pending>(), SaveGuard.decode("not json"))
        assertEquals(emptyMap<String, SaveGuard.Pending>(), SaveGuard.decode(null))
    }

    @Test fun `review 4 - after the process died - a save that was on its way is judged on return, never sent again`() {
        val inFlight = mapOf("k" to SaveGuard.Pending("answer", "MIT", setOf("ans_bbbbbbbbbbbb"), null))
        val back = SaveGuard.decode(SaveGuard.encode(inFlight))["k"]!!
        assertTrue(back.orphan)   // nothing is running for it any more
        assertEquals(SaveGuard.Next.Check(SaveGuard.Sent("answer", "MIT", setOf("ans_bbbbbbbbbbbb"))), SaveGuard.next(back))
        // judged as a lost reply: a board read now, looked at against the ids from before — found, or unsure; never resent
        val mine = answer.copy(id = "ans_cccccccccccc")
        assertTrue(SaveGuard.judge(SaveGuard.restoredReply, { board(mine) }, "Q1", "answer", "MIT", back.before) is SaveGuard.Outcome.Saved)
        assertTrue(SaveGuard.judge(SaveGuard.restoredReply, { board(answer.copy(id = "ans_bbbbbbbbbbbb")) }, "Q1", "answer", "MIT", back.before) is SaveGuard.Outcome.Unsure)
    }

    @Test fun `judging - saved, not saved, or a lost reply looked up on a freshly read board`() {
        assertTrue(SaveGuard.judge(ok, noBoard, "Q1", "answer", "MIT", emptySet()) is SaveGuard.Outcome.Saved)
        assertEquals(SaveGuard.Outcome.NotSaved("Can't reach the hub"), SaveGuard.judge(notSent, noBoard, "Q1", "answer", "MIT", emptySet()))
        // the lost reply: found on the board, a new answer of his → saved
        assertTrue(SaveGuard.judge(lost, { board(answer) }, "Q1", "answer", "MIT", emptySet()) is SaveGuard.Outcome.Saved)
        // recorded since: still this send
        assertTrue(SaveGuard.judge(lost, { board(answer.copy(recorded = true)) }, "Q1", "answer", "MIT", emptySet()) is SaveGuard.Outcome.Saved)
        // only an identical one from before the send → unsure
        assertTrue(SaveGuard.judge(lost, { board(answer) }, "Q1", "answer", "MIT", setOf(answer.id)) is SaveGuard.Outcome.Unsure)
        // the board can't be read → unsure, never "not saved"
        assertTrue(SaveGuard.judge(lost, { notSent }, "Q1", "answer", "MIT", emptySet()) is SaveGuard.Outcome.Unsure)
        assertTrue(SaveGuard.judge(lost, { throw IllegalStateException("boom") }, "Q1", "answer", "MIT", emptySet()) is SaveGuard.Outcome.Unsure)
        val unsure = SaveGuard.judge(lost, { board() }, "Q1", "answer", "MIT", emptySet()) as SaveGuard.Outcome.Unsure
        assertEquals("It may have been saved — check the list before sending again.", unsure.message)
    }
}
