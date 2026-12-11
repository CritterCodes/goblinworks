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

    @Test fun `second tap while listening cancels and closes the mic`() {
        val m = online()
        m.on(Input.Tap)
        assertEquals(listOf(Action.StopListening), m.on(Input.Tap))
        assertEquals(State.IDLE, m.state)
        assertEquals(emptyList<Action>(), m.on(Input.Heard("late result")))
    }

    @Test fun `tap while speaking stops Claude and listens, dropping what was waiting`() {
        val m = online()
        m.on(Input.Incoming("one"))
        m.on(Input.Incoming("two"))
        assertEquals(1, m.waitingToSpeak)
        assertEquals(listOf(Action.StopSpeaking, Action.StartListening), m.on(Input.Tap))
        assertEquals(0, m.waitingToSpeak)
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

    @Test fun `losing the connection forgets what was awaited`() {
        val m = online()
        m.on(Input.Tap); m.on(Input.Heard("x"))
        m.on(Input.Connection(false))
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
}
