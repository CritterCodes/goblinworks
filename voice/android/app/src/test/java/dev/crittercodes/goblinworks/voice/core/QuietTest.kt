package dev.crittercodes.goblinworks.voice.core

import dev.crittercodes.goblinworks.voice.core.TurnMachine.Action
import dev.crittercodes.goblinworks.voice.core.TurnMachine.Cue
import dev.crittercodes.goblinworks.voice.core.TurnMachine.Input
import dev.crittercodes.goblinworks.voice.core.TurnMachine.State
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Quiet mode (do-not-disturb), DECISIONS 56 (2026-12-11, Claude's choice under the owner's ruling). */
class QuietTest {
    private fun online() = TurnMachine().also { it.on(Input.Connection(true)) }

    @Test fun `going quiet stops the voice, and answers are held with one tick each, never spoken`() {
        val m = online()
        m.on(Input.Incoming("one", seq = 1)); m.on(Input.Incoming("two", seq = 2))
        assertEquals(listOf(Action.StopSpeaking, Action.QuietChanged(true)), m.on(Input.Quiet(true)))
        assertTrue(m.quiet)
        assertEquals(State.IDLE, m.state)
        assertEquals(listOf(Action.HeldTick), m.on(Input.Incoming("three", seq = 3)))
        assertEquals(listOf(Action.HeldTick), m.on(Input.Incoming("demo has an answer.", Cue.OTHER_SESSION)))
        // the hub's own words are simply not said
        assertEquals(emptyList<Action>(), m.on(Input.Incoming("Switched to demo.", Cue.HUB)))
        assertEquals(3, m.heldCount)  // "two" (was waiting), "three", demo's
        assertEquals(emptyList<Action>(), m.on(Input.SpeechDone))
    }

    @Test fun `leaving quiet says how many wait, and a tap plays them in order, then the next tap talks`() {
        val m = online()
        m.on(Input.Quiet(true))
        m.on(Input.Incoming("first", seq = 5)); m.on(Input.Incoming("demo has an answer.", Cue.OTHER_SESSION))
        assertEquals(listOf(Action.QuietChanged(false), Action.Speak("2 answers waiting.", Cue.HUB)), m.on(Input.Quiet(false)))
        assertEquals(emptyList<Action>(), m.on(Input.SpeechDone))
        assertEquals(listOf(Action.Speak("first", seq = 5)), m.on(Input.Tap))
        assertEquals(listOf(Action.Speak("demo has an answer.", Cue.OTHER_SESSION)), m.on(Input.SpeechDone))
        assertEquals(emptyList<Action>(), m.on(Input.SpeechDone))
        assertEquals(0, m.heldCount)
        assertEquals(listOf(Action.StartListening), m.on(Input.Tap))
    }

    @Test fun `one waiting, or none`() {
        val m = online()
        m.on(Input.Quiet(true)); m.on(Input.Incoming("x"))
        assertEquals(Action.Speak("1 answer waiting.", Cue.HUB), m.on(Input.Quiet(false)).last())
        val n = online()
        n.on(Input.Quiet(true))
        assertEquals(Action.Speak("Quiet is off.", Cue.HUB), n.on(Input.Quiet(false)).last())
    }

    @Test fun `quiet ends a call and the mic never opens by itself`() {
        val m = online()
        m.on(Input.Conversation(true))
        assertEquals(listOf(Action.StopListening, Action.ConversationChanged(false), Action.QuietChanged(true)), m.on(Input.Quiet(true)))
        assertFalse(m.conversation)
        // Round 3 (2026-12-11): a call he starts himself leaves quiet first (it did nothing before)
        assertEquals(listOf(Action.QuietChanged(false), Action.ConversationChanged(true), Action.StartListening), m.on(Input.Conversation(true)))
        assertTrue(m.conversation)
    }

    @Test fun `quiet and I'm back by voice are caught on the phone, never sent`() {
        val m = online()
        m.on(Input.Tap)
        assertEquals(listOf(Action.StopListening, Action.QuietChanged(true)), m.on(Input.Heard("Go quiet.")))
        assertEquals(0, m.awaiting)
        // a tap still talks while quiet; the answer is held
        assertEquals(listOf(Action.StartListening), m.on(Input.Tap))
        assertEquals(listOf(Action.StopListening, Action.QuietChanged(false), Action.Speak("Quiet is off.", Cue.HUB)), m.on(Input.Heard("I'm back")))
        assertFalse(m.quiet)
        assertTrue(QuietWords.on("do not disturb"))
        assertTrue(QuietWords.off("I am back"))
        assertFalse(QuietWords.on("make the header quiet"))
        // a lone "quiet" may answer Claude's question ("loud or quiet?"): it must say what it means
        assertFalse(QuietWords.on("quiet"))
        assertTrue(QuietWords.on("quiet mode"))
    }

    @Test fun `a call on the phone turns quiet on and its end turns it off, but not his own quiet`() {
        val m = online()
        assertEquals(listOf(Action.QuietChanged(true)), m.on(Input.Quiet(true, auto = true)))
        assertEquals(listOf(Action.QuietChanged(false), Action.Speak("Quiet is off.", Cue.HUB)), m.on(Input.Quiet(false, auto = true)))
        m.on(Input.Quiet(true))
        assertEquals(emptyList<Action>(), m.on(Input.Quiet(true, auto = true)))
        assertEquals(emptyList<Action>(), m.on(Input.Quiet(false, auto = true)))
        assertTrue(m.quiet)
    }

    // Review of 5fcf2bc: his explicit request beats quiet.
    @Test fun `a replay he asked for plays even while quiet, without a tick`() {
        val m = online()
        m.on(Input.Quiet(true))
        assertEquals(listOf(Action.Speak("the answer", seq = 7)), m.on(Input.Incoming("the answer", seq = 7, replay = true)))
        assertEquals(0, m.heldCount)
    }
}
