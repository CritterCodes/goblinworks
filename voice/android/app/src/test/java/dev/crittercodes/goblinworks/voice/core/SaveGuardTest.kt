package dev.crittercodes.goblinworks.voice.core

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * S1d review 2: his answer is never sent twice without him seeing that the first may have landed — not when the
 * activity is made again mid-save (the save outlives it, its result kept in AppState), and not when the process died
 * mid-save (the draft's "sent" marker survives, and the page looks on the board first).
 */
class SaveGuardTest {
    private val ok = BoardClient.Reply.Ok(Board.Answer("ans_aaaaaaaaaaaa", "Q1", "answer", "MIT", "o", "phone", "", false, true))
    private val lost = BoardClient.Reply.Failed(BoardClient.Problem(BoardClient.Kind.MAYBE_SAVED, "may have been saved"))
    private val notSent = BoardClient.Reply.Failed(BoardClient.Problem(BoardClient.Kind.UNREACHABLE, "Can't reach the hub"))

    @Test fun `nothing sent - nothing to do`() {
        assertEquals(SaveGuard.Next.Idle, SaveGuard.next(null, null))
    }

    @Test fun `a save still on its way - wait, the page locked`() {
        assertEquals(SaveGuard.Next.Waiting, SaveGuard.next(SaveGuard.Pending("answer", "MIT", null), "answer" to "MIT"))
        assertEquals(SaveGuard.Next.Waiting, SaveGuard.next(SaveGuard.Pending("answer", "MIT", null), null))
    }

    @Test fun `a save that came back while the page was being made again - its result applied, not sent again`() {
        assertEquals(SaveGuard.Next.Saved("answer", "MIT"), SaveGuard.next(SaveGuard.Pending("answer", "MIT", ok), "answer" to "MIT"))
        assertEquals(SaveGuard.Next.Failed("Can't reach the hub"), SaveGuard.next(SaveGuard.Pending("answer", "MIT", notSent), "answer" to "MIT"))
    }

    @Test fun `a lost reply, or a process that died mid-save - look on the board before anything else`() {
        assertEquals(SaveGuard.Next.Check("answer", "MIT"), SaveGuard.next(SaveGuard.Pending("answer", "MIT", lost), "answer" to "MIT"))
        assertEquals(SaveGuard.Next.Check("talk", "Later"), SaveGuard.next(null, "talk" to "Later"))
    }
}
