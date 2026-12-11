package dev.crittercodes.goblinworks.voice.core

import dev.crittercodes.goblinworks.voice.core.Utterance.Next
import org.junit.Assert.assertEquals
import org.junit.Test

class UtteranceTest {
    @Test fun `with a grace period a pause keeps listening, and the pieces join`() {
        val u = Utterance(1500)
        assertEquals(Next.ListenMore(1500), u.heard("run the tests"))
        assertEquals(Next.ListenMore(1500), u.heard(" and then deploy "))
        assertEquals(Next.Send("run the tests and then deploy"), u.graceOver())
    }

    @Test fun `without a grace period the first pause sends`() {
        assertEquals(Next.Send("hello"), Utterance(0).heard("hello"))
    }

    @Test fun `a recognizer error after something was heard still sends it`() {
        val u = Utterance(1500)
        u.heard("check the build")
        assertEquals(Next.Send("check the build"), u.failed("Didn't catch that"))
    }

    @Test fun `nothing heard is reported, never sent`() {
        val u = Utterance(1500)
        assertEquals(Next.NotHeard("Didn't catch that"), u.heard("  "))
        assertEquals(Next.NotHeard("no match"), u.failed("no match", silence = true))
        assertEquals(Next.NotHeard("Didn't catch that"), u.graceOver())
        assertEquals(Next.TimedOut, u.timeLimit())
    }

    @Test fun `the time limit sends what was heard`() {
        val u = Utterance(1500)
        u.heard("a long thought")
        assertEquals(Next.Send("a long thought"), u.timeLimit())
    }

    @Test fun `partial words restart the silence timer, and its end sends what was said so far`() {
        val u = Utterance(1500)
        assertEquals(Next.Wait(1500), u.partial("run the"))
        assertEquals(Next.Wait(1500), u.partial("run the tests"))
        assertEquals(Next.Finalize(800), u.graceOver())
        assertEquals(Next.Send("run the tests"), u.graceOver())
    }

    @Test fun `a final result replaces its partial words, never doubles them`() {
        val u = Utterance(1500)
        u.partial("check the bill")
        assertEquals(Next.ListenMore(1500), u.heard("check the build"))
        u.partial("and")
        assertEquals(Next.Send("check the build and"), u.timeLimit())
    }

    @Test fun `with no grace period partial words change nothing`() {
        val u = Utterance(0)
        assertEquals(Next.Nothing, u.partial("hello"))
        assertEquals(Next.Send("hello"), u.heard("hello"))
    }

    @Test fun `in a call silence keeps listening until the window ends`() {
        val u = Utterance(1500, patient = true)
        assertEquals(Next.ListenMore(0), u.failed("Didn't catch that", silence = true))
        assertEquals(Next.Retry(300), u.failed("Speech recognition needs the network"))
        assertEquals(Next.NotHeard("Speech recognition needs the network"), u.failed("Speech recognition needs the network"))
        assertEquals(Next.TimedOut, u.timeLimit())
        assertEquals(Next.NotHeard("Didn't catch that"), Utterance(1500).failed("Didn't catch that", silence = true))
    }
}
