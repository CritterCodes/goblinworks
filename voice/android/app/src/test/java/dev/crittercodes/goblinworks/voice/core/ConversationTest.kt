package dev.crittercodes.goblinworks.voice.core

import dev.crittercodes.goblinworks.voice.core.TurnMachine.Action
import dev.crittercodes.goblinworks.voice.core.TurnMachine.Cue
import dev.crittercodes.goblinworks.voice.core.TurnMachine.Input
import dev.crittercodes.goblinworks.voice.core.TurnMachine.State
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ConversationTest {
    private fun online() = TurnMachine().also { it.on(Input.Connection(true)) }

    @Test fun `turning it on starts listening at once`() {
        val m = online()
        assertEquals(listOf(Action.ConversationChanged(true), Action.StartListening), m.on(Input.Conversation(true)))
        assertTrue(m.conversation)
    }

    @Test fun `after Claude's answer the mic opens again by itself`() {
        val m = online()
        m.on(Input.Conversation(true)); m.on(Input.Heard("status?"))
        assertEquals(listOf(Action.Speak("All green.", Cue.ANSWER)), m.on(Input.Incoming("All green.")))
        assertEquals(listOf(Action.StartListening), m.on(Input.SpeechDone))
        assertEquals(State.LISTENING, m.state)
    }

    @Test fun `without the mode, an answer ends the turn as before`() {
        val m = online()
        m.on(Input.Incoming("All green."))
        assertEquals(emptyList<Action>(), m.on(Input.SpeechDone))
    }

    @Test fun `another session's news or the hub's words don't reopen the mic`() {
        val m = online()
        m.on(Input.Conversation(true)); m.on(Input.Heard("x"))
        m.on(Input.Incoming("demo has an answer.", Cue.OTHER_SESSION))
        assertEquals(emptyList<Action>(), m.on(Input.SpeechDone))
    }

    @Test fun `one silence listens again, two in a row end the conversation`() {
        val m = online()
        m.on(Input.Conversation(true))
        assertEquals(listOf(Action.StopListening, Action.StartListening), m.on(Input.NotHeard("Didn't catch that")))
        assertEquals(listOf(Action.StopListening, Action.ConversationChanged(false), Action.Speak("Conversation ended.", Cue.HUB)), m.on(Input.MicTimeout))
        assertFalse(m.conversation)
    }

    @Test fun `being heard resets the silence count`() {
        val m = online()
        m.on(Input.Conversation(true))
        m.on(Input.NotHeard("x"))
        m.on(Input.Heard("yes"))
        m.on(Input.Incoming("ok")); m.on(Input.SpeechDone)
        assertEquals(listOf(Action.StopListening, Action.StartListening), m.on(Input.NotHeard("x")))
    }

    @Test fun `a tap while it listens ends the conversation`() {
        val m = online()
        m.on(Input.Conversation(true))
        assertEquals(listOf(Action.CancelListening, Action.ConversationChanged(false), Action.Speak("Conversation ended.", Cue.HUB)), m.on(Input.Tap))
    }

    @Test fun `turned on while something is being said, it listens once that is done`() {
        val m = online()
        m.on(Input.Incoming("Conversation on. Go ahead.", Cue.HUB))
        assertEquals(listOf(Action.ConversationChanged(true)), m.on(Input.Conversation(true)))
        assertEquals(listOf(Action.StartListening), m.on(Input.SpeechDone))
    }

    @Test fun `turning it off closes an open mic`() {
        val m = online()
        m.on(Input.Conversation(true))
        assertEquals(listOf(Action.StopListening, Action.ConversationChanged(false)), m.on(Input.Conversation(false)))
        assertEquals(State.IDLE, m.state)
    }
}
