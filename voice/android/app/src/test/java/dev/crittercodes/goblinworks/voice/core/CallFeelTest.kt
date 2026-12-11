package dev.crittercodes.goblinworks.voice.core

import dev.crittercodes.goblinworks.voice.core.TurnMachine.Action
import dev.crittercodes.goblinworks.voice.core.TurnMachine.Cue
import dev.crittercodes.goblinworks.voice.core.TurnMachine.Input
import dev.crittercodes.goblinworks.voice.core.TurnMachine.State
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The call feeling like a conversation (owner 2026-12-11: *"it takes you a long time to say something back and then
 * the interrupting … it doesn't let me interrupt you right now"*): blocks spoken as Claude writes them, and talking over
 * Claude to interrupt.
 */
class CallFeelTest {
    /** In a call, his message sent, the mic closed: Claude is working. */
    private fun working(): TurnMachine = TurnMachine().also {
        it.on(Input.Connection(true))
        it.on(Input.Conversation(true))
        it.on(Input.Heard("check the build"))
    }

    // ---- speaking as Claude writes ----

    @Test fun `a block spoken mid-turn does not count as the answer, and the mic waits for the turn to end`() {
        val m = working()
        assertEquals(1, m.awaiting)
        assertEquals(listOf(Action.Speak("Let me check.", more = true)), m.on(Input.Incoming("Let me check.", more = true)))
        assertEquals(1, m.awaiting)
        // spoken: no mic yet, Claude is still working (the soft ticks go on)
        assertEquals(emptyList<Action>(), m.on(Input.SpeechDone))
        assertEquals(State.IDLE, m.state)
        assertTrue(m.shouldTick(working = true))
        // the turn ends with nothing more to say (all of it was heard): now the mic opens
        assertEquals(listOf(Action.StartListening), m.on(Input.TurnOver))
        assertEquals(0, m.awaiting)
    }

    @Test fun `the turn ending while the last block is still spoken opens the mic when it is done`() {
        val m = working()
        m.on(Input.Incoming("Found it, it was a typo.", more = true))
        assertEquals(emptyList<Action>(), m.on(Input.TurnOver))
        assertEquals(listOf(Action.StartListening), m.on(Input.SpeechDone))
    }

    @Test fun `a final answer after live blocks is spoken and reopens the mic as before`() {
        val m = working()
        m.on(Input.Incoming("Let me check.", more = true)); m.on(Input.SpeechDone)
        assertEquals(listOf(Action.Speak("All green.")), m.on(Input.Incoming("All green.")))
        assertEquals(0, m.awaiting)
        assertEquals(listOf(Action.StartListening), m.on(Input.SpeechDone))
        // the turn's end after that changes nothing
        assertEquals(emptyList<Action>(), m.on(Input.TurnOver))
    }

    @Test fun `a turn ending with no live block before it changes nothing`() {
        val m = working()
        assertEquals(emptyList<Action>(), m.on(Input.TurnOver))
        assertEquals(1, m.awaiting)
    }

    @Test fun `blocks that come while one is spoken wait their turn`() {
        val m = working()
        m.on(Input.Incoming("One.", more = true))
        assertEquals(emptyList<Action>(), m.on(Input.Incoming("Two.", more = true)))
        assertEquals(listOf(Action.Speak("Two.", more = true)), m.on(Input.SpeechDone))
    }

    // ---- interrupting by talking ----

    @Test fun `talking over Claude in a call stops it at once and his words are the next turn`() {
        val m = working()
        m.on(Input.Incoming("Here is a long answer.", more = true))
        m.on(Input.Incoming("And more of it.", more = true))
        m.on(Input.Incoming("demo has an answer.", Cue.OTHER_SESSION))
        assertEquals(listOf(Action.StopSpeaking, Action.TakeOverListening), m.on(Input.BargeIn))
        assertEquals(State.LISTENING, m.state)
        // the rest of this answer is dropped (it is in the chat); another session's line is held, not lost
        assertEquals(0, m.waitingToSpeak)
        assertEquals(1, m.heldCount)
        assertEquals(listOf(Action.StopListening, Action.Send("wait, use the other branch"), Action.Speak("demo has an answer.", Cue.OTHER_SESSION)),
            m.on(Input.Heard("wait, use the other branch")))
    }

    @Test fun `talking over Claude does nothing outside a call, or when Claude is not talking`() {
        val m = TurnMachine().also { it.on(Input.Connection(true)) }
        m.on(Input.Incoming("An answer."))
        assertEquals(emptyList<Action>(), m.on(Input.BargeIn))
        assertEquals(State.SPEAKING, m.state)
        val c = working()
        assertEquals(emptyList<Action>(), c.on(Input.BargeIn))
        assertEquals(State.IDLE, c.state)
    }

    @Test fun `after an interruption nothing heard listens again, as any call turn does`() {
        val m = working()
        m.on(Input.Incoming("Talking.", more = true))
        m.on(Input.BargeIn)
        assertEquals(listOf(Action.StopListening, Action.StartListening), m.on(Input.NotHeard("Didn't catch that")))
        assertTrue(m.conversation)
    }

    // Review (2026-12-11): the old turn's end after an interruption opened the mic before his new message was answered.
    @Test fun `after an interruption the old turn's end does not open the mic, the answer to him does`() {
        val m = working()
        m.on(Input.Incoming("Here is the plan.", more = true))
        m.on(Input.BargeIn)
        assertEquals(0, m.awaiting)   // the cut-off answer counts as done
        m.on(Input.Heard("use the other branch"))
        assertEquals(1, m.awaiting)
        assertEquals(emptyList<Action>(), m.on(Input.TurnOver))
        assertEquals(State.IDLE, m.state)
        assertEquals(listOf(Action.Speak("Switching branches.")), m.on(Input.Incoming("Switching branches.")))
        assertEquals(listOf(Action.StartListening), m.on(Input.SpeechDone))
    }

    @Test fun `an answer that came while he said nothing is spoken, not left waiting behind the mic`() {
        val m = working()
        m.on(Input.Incoming("Done.")); m.on(Input.SpeechDone)   // the mic is open again
        assertEquals(State.LISTENING, m.state)
        m.on(Input.Incoming("demo has an answer.", Cue.OTHER_SESSION))
        assertEquals(listOf(Action.StopListening, Action.Speak("demo has an answer.", Cue.OTHER_SESSION)), m.on(Input.NotHeard("Didn't catch that")))
    }

    @Test fun `answers held behind a tap keep the mic closed at the turn's end`() {
        val m = working()
        m.on(Input.Incoming("One.", more = true))
        m.on(Input.Incoming("Two.", more = true))
        m.on(Input.Tap)
        assertEquals(1, m.heldCount)
        assertEquals(emptyList<Action>(), m.on(Input.TurnOver))
        assertEquals(State.IDLE, m.state)
    }

    @Test fun `a tap while Claude talks in a call still only stops the voice`() {
        val m = working()
        m.on(Input.Incoming("Talking.", more = true))
        assertEquals(listOf(Action.StopSpeaking), m.on(Input.Tap))
        assertFalse(m.state == State.LISTENING)
    }
}
