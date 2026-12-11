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

    // DECISIONS 55: "The natural phone call thing is super whack" — two short silences ended it. DECISIONS 56: each
    // turn waits one long window; two empty turns in a row end the call.
    @Test fun `each turn waits one long window, and two empty turns end the call`() {
        val m = online()
        m.on(Input.Conversation(true))
        assertTrue(m.patientListening)
        assertEquals(listOf(Action.StopListening, Action.StartListening), m.on(Input.MicTimeout))
        assertEquals(listOf(Action.StopListening, Action.ConversationChanged(false), Action.Speak("Conversation ended.", Cue.HUB)), m.on(Input.NotHeard("Didn't catch that")))
        assertFalse(m.conversation)
        assertFalse(m.patientListening)
    }

    @Test fun `being heard starts the count of empty turns again`() {
        val m = online()
        m.on(Input.Conversation(true))
        m.on(Input.MicTimeout)
        m.on(Input.Heard("yes"))
        m.on(Input.Incoming("ok")); m.on(Input.SpeechDone)
        assertEquals(listOf(Action.StopListening, Action.StartListening), m.on(Input.MicTimeout))
    }

    @Test fun `a deaf call link is said once, then the next turn listens (on the phone's mic), not counted as empty`() {
        val m = online()
        m.on(Input.Conversation(true))
        m.on(Input.MicTimeout)
        assertEquals(listOf(Action.StopListening, Action.Speak(TurnMachine.DEAF_LINK, Cue.HUB)), m.on(Input.LinkDeaf))
        assertEquals(listOf(Action.StartListening), m.on(Input.SpeechDone))
        assertEquals(listOf(Action.StopListening, Action.StartListening), m.on(Input.MicTimeout))
        assertEquals(emptyList<Action>(), m.on(Input.LinkDeaf))
    }

    @Test fun `end phrases end the call on the phone, without sending them`() {
        for (said in listOf("End the conversation.", "hang up", "That's all", "goodbye", "end call", "stop conversation", "conversation off", "Bye!")) {
            val m = online()
            m.on(Input.Conversation(true))
            assertEquals(said, listOf(Action.StopListening, Action.ConversationChanged(false), Action.Speak("Conversation ended.", Cue.HUB)), m.on(Input.Heard(said)))
            assertEquals(0, m.awaiting)
        }
    }

    @Test fun `outside a call those words go to the hub as before`() {
        val m = online()
        m.on(Input.Tap)
        assertEquals(listOf(Action.StopListening, Action.Send("goodbye")), m.on(Input.Heard("goodbye")))
    }

    @Test fun `only a short clear phrase ends it`() {
        assertTrue(CallWords.endsCall("Goodbye!"))
        assertFalse(CallWords.endsCall("say goodbye to the old login page"))
        assertFalse(CallWords.endsCall("hang up the banner on the site"))
    }

    @Test fun `a soft tick while the session works, only in a call and while waiting`() {
        val m = online()
        m.on(Input.Conversation(true)); m.on(Input.Heard("run the tests"))
        assertTrue(m.shouldTick(working = true))
        assertFalse(m.shouldTick(working = false))
        m.on(Input.Incoming("All green."))
        assertFalse(m.shouldTick(working = true))
        val n = online()
        n.on(Input.Tap); n.on(Input.Heard("x"))
        assertFalse(n.shouldTick(working = true))
    }

    @Test fun `the glasses going away stops the voice, keeps the queue, and ends the call quietly`() {
        val m = online()
        m.on(Input.Conversation(true)); m.on(Input.Heard("x"))
        m.on(Input.Incoming("one")); m.on(Input.Incoming("two"))
        assertEquals(listOf(Action.StopSpeaking, Action.ConversationChanged(false)), m.on(Input.GlassesGone))
        assertEquals(State.IDLE, m.state)
        assertEquals(1, m.heldCount)
        assertFalse(m.conversation)
        assertEquals(emptyList<Action>(), m.on(Input.GlassesGone))
    }

    @Test fun `the glasses going away while it listens closes the mic`() {
        val m = online()
        m.on(Input.Conversation(true))
        assertEquals(listOf(Action.StopListening, Action.ConversationChanged(false)), m.on(Input.GlassesGone))
        assertEquals(State.IDLE, m.state)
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
