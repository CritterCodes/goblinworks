package dev.crittercodes.goblinworks.voice.core

import dev.crittercodes.goblinworks.voice.core.TurnMachine.Action
import dev.crittercodes.goblinworks.voice.core.TurnMachine.Input
import dev.crittercodes.goblinworks.voice.core.TurnMachine.State
import org.junit.Assert.assertEquals
import org.junit.Test

class TurnMachineTest {
    private fun online() = TurnMachine().also { it.on(Input.Connection(true)) }

    @Test fun `tap, talk, send, reply is spoken`() {
        val m = online()
        assertEquals(listOf(Action.StartListening), m.on(Input.Tap))
        assertEquals(State.LISTENING, m.state)
        assertEquals(listOf(Action.StopListening, Action.Send("run the tests")), m.on(Input.Heard(" run the tests ")))
        assertEquals(1, m.awaiting)
        assertEquals(listOf(Action.Speak("All green.")), m.on(Input.Incoming("All green.")))
        assertEquals(0, m.awaiting)
        assertEquals(State.SPEAKING, m.state)
        assertEquals(emptyList<Action>(), m.on(Input.SpeechDone))
        assertEquals(State.IDLE, m.state)
    }

    @Test fun `tap while offline says so and does not open the mic`() {
        val m = TurnMachine()
        assertEquals(listOf(Action.SayOffline), m.on(Input.Tap))
        assertEquals(State.IDLE, m.state)
    }

    @Test fun `second tap while listening cancels, with its own tone, and closes the mic`() {
        val m = online()
        m.on(Input.Tap)
        assertEquals(listOf(Action.CancelListening), m.on(Input.Tap))
        assertEquals(State.IDLE, m.state)
        assertEquals(emptyList<Action>(), m.on(Input.Heard("late result")))
    }

    // DECISIONS 55 (2026-12-11): the tap that stopped Claude also opened the mic, and what he said went into the chat.
    @Test fun `tap while speaking only stops the voice, the queue is held and the next tap talks`() {
        val m = online()
        m.on(Input.Incoming("one"))
        m.on(Input.Incoming("two"))
        assertEquals(1, m.waitingToSpeak)
        assertEquals(listOf(Action.StopSpeaking), m.on(Input.Tap))
        assertEquals(State.IDLE, m.state)
        assertEquals(1, m.heldCount)
        assertEquals(listOf(Action.StartListening), m.on(Input.Tap))
        // what was held plays after his message
        assertEquals(listOf(Action.StopListening, Action.Send("hi"), Action.Speak("two")), m.on(Input.Heard("hi")))
    }

    @Test fun `a tap while the stop chime plays lets the message go`() {
        val m = online()
        m.on(Input.Tap)
        m.on(Input.MicStopping(heard = true))
        assertEquals(emptyList<Action>(), m.on(Input.Tap))
        assertEquals(State.LISTENING, m.state)
        assertEquals(listOf(Action.StopListening, Action.Send("deploy it")), m.on(Input.Heard("deploy it")))
        // the next turn starts fresh: a tap while listening cancels again
        m.on(Input.Tap)
        assertEquals(listOf(Action.CancelListening), m.on(Input.Tap))
    }

    @Test fun `an answer keeps its message number, whatever the machine said before it`() {
        val m = online()
        m.on(Input.Conversation(true))
        // a tap while it listens ends the call: the machine's own "Conversation ended." has no message
        assertEquals(Action.Speak("Conversation ended.", TurnMachine.Cue.HUB, seq = 0), m.on(Input.Tap).last())
        m.on(Input.Incoming("second", seq = 5))
        assertEquals(listOf(Action.Speak("second", seq = 5)), m.on(Input.SpeechDone))
    }

    @Test fun `a reply never talks over the open mic, it waits`() {
        val m = online()
        m.on(Input.Tap)
        assertEquals(emptyList<Action>(), m.on(Input.Incoming("The build finished.")))
        assertEquals(listOf(Action.StopListening, Action.Send("hi"), Action.Speak("The build finished.")), m.on(Input.Heard("hi")))
    }

    @Test fun `replies queue and play in order`() {
        val m = online()
        m.on(Input.Incoming("first"))
        m.on(Input.Incoming("second"))
        assertEquals(listOf(Action.Speak("second")), m.on(Input.SpeechDone))
        assertEquals(emptyList<Action>(), m.on(Input.SpeechDone))
        assertEquals(State.IDLE, m.state)
    }

    @Test fun `nothing heard or mic timeout closes the mic and reports`() {
        val m = online()
        m.on(Input.Tap)
        assertEquals(listOf(Action.StopListening, Action.Problem("no match")), m.on(Input.NotHeard("no match")))
        m.on(Input.Tap)
        assertEquals(Action.StopListening, m.on(Input.MicTimeout).first())
        assertEquals(State.IDLE, m.state)
        assertEquals(emptyList<Action>(), m.on(Input.MicTimeout))
    }

    @Test fun `blank speech is a problem, not a message`() {
        val m = online()
        m.on(Input.Tap)
        assertEquals(listOf(Action.StopListening, Action.Problem("Didn't catch that")), m.on(Input.Heard("  ")))
        assertEquals(0, m.awaiting)
    }

    // Call round 2 (2026-12-11): a blip keeps what was awaited; the hub gone for good (HubGone, after 5 s) forgets it.
    @Test fun `losing the connection for good forgets what was awaited`() {
        val m = online()
        m.on(Input.Tap); m.on(Input.Heard("x"))
        m.on(Input.Connection(false))
        assertEquals(1, m.awaiting)
        m.on(Input.HubGone)
        assertEquals(0, m.awaiting)
        assertEquals(listOf(Action.SayOffline), m.on(Input.Tap))
    }

    @Test fun `cues pass through, and only the active session's answers count as replies`() {
        val m = online()
        m.on(Input.Tap); m.on(Input.Heard("q"))
        assertEquals(listOf(Action.Speak("demo has an answer.", TurnMachine.Cue.OTHER_SESSION)), m.on(Input.Incoming("demo has an answer.", TurnMachine.Cue.OTHER_SESSION)))
        assertEquals(1, m.awaiting)
        m.on(Input.Incoming("Switched to demo.", TurnMachine.Cue.HUB))
        assertEquals(listOf(Action.Speak("Switched to demo.", TurnMachine.Cue.HUB)), m.on(Input.SpeechDone))
    }

    @Test fun `a tone when the link drops and when it is back, not at the first connect`() {
        val m = TurnMachine()
        assertEquals(emptyList<Action>(), m.on(Input.Connection(true)))
        assertEquals(listOf(Action.LinkLost), m.on(Input.Connection(false)))
        assertEquals(emptyList<Action>(), m.on(Input.Connection(false)))
        assertEquals(listOf(Action.LinkBack), m.on(Input.Connection(true)))
        assertEquals(emptyList<Action>(), m.on(Input.Connection(true)))
    }
}
