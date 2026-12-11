package dev.crittercodes.goblinworks.voice.core

import org.junit.Assert.assertEquals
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
    private fun board(vararg answers: Board.Answer) =
        BoardClient.Reply.Ok(Board.View(listOf(Board.Question("Q1", "open", "owner", "t", "", "", "", answers.toList())), 0, emptyList(), emptyList()))
    private val noBoard: () -> BoardClient.Reply<Board.View> = { throw AssertionError("the board is read only when the reply was lost") }

    @Test fun `nothing sent - nothing to do`() {
        assertEquals(SaveGuard.Next.Idle, SaveGuard.next(null, null))
    }

    @Test fun `a save still on its way or being judged - wait, the page locked`() {
        assertEquals(SaveGuard.Next.Waiting, SaveGuard.next(SaveGuard.Pending("answer", "MIT", emptySet(), null), SaveGuard.Sent("answer", "MIT", emptySet())))
        assertEquals(SaveGuard.Next.Waiting, SaveGuard.next(SaveGuard.Pending("answer", "MIT", emptySet(), null), null))
    }

    @Test fun `an outcome that came while the page was away or being made again - applied, never sent again`() {
        val o = SaveGuard.Outcome.Saved("Saved.")
        assertEquals(SaveGuard.Next.Apply(o), SaveGuard.next(SaveGuard.Pending("answer", "MIT", emptySet(), o), SaveGuard.Sent("answer", "MIT", emptySet())))
        assertEquals(SaveGuard.Next.Apply(o), SaveGuard.next(SaveGuard.Pending("answer", "MIT", emptySet(), o), null))
    }

    @Test fun `the process died mid-save - look on the board before anything else`() {
        val s = SaveGuard.Sent("talk", "Later", setOf("ans_bbbbbbbbbbbb"))
        assertEquals(SaveGuard.Next.Check(s), SaveGuard.next(null, s))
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
