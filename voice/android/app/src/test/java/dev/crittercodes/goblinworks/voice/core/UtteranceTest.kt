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
        assertEquals(Next.NotHeard("no match"), u.failed("no match"))
        assertEquals(Next.NotHeard("Didn't catch that"), u.graceOver())
        assertEquals(Next.TimedOut, u.timeLimit())
    }

    @Test fun `the time limit sends what was heard`() {
        val u = Utterance(1500)
        u.heard("a long thought")
        assertEquals(Next.Send("a long thought"), u.timeLimit())
    }
}
