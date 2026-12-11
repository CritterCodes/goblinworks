package dev.crittercodes.goblinworks.voice.core

import dev.crittercodes.goblinworks.voice.core.TurnMachine.Action
import dev.crittercodes.goblinworks.voice.core.TurnMachine.Cue
import dev.crittercodes.goblinworks.voice.core.TurnMachine.Input
import dev.crittercodes.goblinworks.voice.core.TurnMachine.State
import dev.crittercodes.goblinworks.voice.core.Utterance.Next
import org.junit.Assert.assertEquals
import org.junit.Test

/** What the 2026-12-11 review of the tap fixes found. */
class ReviewFixesTest {
    private fun online() = TurnMachine().also { it.on(Input.Connection(true)) }

    @Test fun `End call while listening says Conversation ended now, not ahead of the next answer`() {
        val m = online()
        m.on(Input.Conversation(true))
        assertEquals(emptyList<Action>(), m.on(Input.Incoming("Conversation ended.", Cue.HUB)))  // queued: the mic is open
        assertEquals(listOf(Action.StopListening, Action.ConversationChanged(false), Action.Speak("Conversation ended.", Cue.HUB)),
            m.on(Input.Conversation(false)))
        assertEquals(State.SPEAKING, m.state)
    }

    @Test fun `a held queue stays held - a new answer joins it with a tick, and all of it plays in order after his message`() {
        val m = online()
        m.on(Input.Incoming("one")); m.on(Input.Incoming("two"))
        m.on(Input.Tap)  // stop the voice
        assertEquals(listOf(Action.HeldTick), m.on(Input.Incoming("three")))
        assertEquals(State.IDLE, m.state)
        assertEquals(listOf(Action.StartListening), m.on(Input.Tap))
        assertEquals(listOf(Action.StopListening, Action.Send("hi"), Action.Speak("two")), m.on(Input.Heard("hi")))
        assertEquals(listOf(Action.Speak("three")), m.on(Input.SpeechDone))
    }

    @Test fun `a hub line while answers are held is still said`() {
        val m = online()
        m.on(Input.Incoming("one")); m.on(Input.Incoming("two")); m.on(Input.Tap)
        assertEquals(listOf(Action.Speak("Switched to demo.", Cue.HUB)), m.on(Input.Incoming("Switched to demo.", Cue.HUB)))
    }

    @Test fun `replays are not answers - they don't end the wait, and they play even with a hold`() {
        val m = online()
        m.on(Input.Tap); m.on(Input.Heard("run it"))
        assertEquals(listOf(Action.Speak("old answer", seq = 3)), m.on(Input.Incoming("old answer", seq = 3, replay = true)))
        assertEquals(1, m.awaiting)
    }

    @Test fun `a tap during the stop chime after nothing was heard talks again`() {
        val m = online()
        m.on(Input.Tap)
        m.on(Input.MicStopping(heard = false))
        assertEquals(listOf(Action.StopListening, Action.StartListening), m.on(Input.Tap))
        assertEquals(State.LISTENING, m.state)
    }

    @Test fun `the pause timer asks the recognizer for its final words before sending`() {
        val u = Utterance(1500)
        u.partial("check the bill")
        assertEquals(Next.Finalize(800), u.graceOver())
        assertEquals(Next.Send("check the build"), u.heard("check the build"))
        val v = Utterance(1500)
        v.partial("check the bill")
        v.graceOver()
        assertEquals(Next.Send("check the bill"), v.graceOver())  // nothing came: the partial words go
    }

    @Test fun `a recognizer error that isn't silence is tried once more`() {
        val u = Utterance(1500, patient = true)
        assertEquals(Next.Retry(300), u.failed("The speech recognizer is busy"))
        assertEquals(Next.NotHeard("The speech recognizer is busy"), u.failed("The speech recognizer is busy"))
    }
}
