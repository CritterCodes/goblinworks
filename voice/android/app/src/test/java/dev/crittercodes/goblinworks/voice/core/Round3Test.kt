package dev.crittercodes.goblinworks.voice.core

import dev.crittercodes.goblinworks.voice.core.Protocol.HistoryItem
import dev.crittercodes.goblinworks.voice.core.TurnMachine.Action
import dev.crittercodes.goblinworks.voice.core.TurnMachine.Cue
import dev.crittercodes.goblinworks.voice.core.TurnMachine.Input
import dev.crittercodes.goblinworks.voice.core.TurnMachine.State
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Round 3 (2026-12-11): a critic's list after call mode, quiet, prompts and the chat list were combined. */
class Round3Test {
    private fun online() = TurnMachine().also { it.on(Input.Connection(true)) }

    /** In a call, his message sent, the mic closed: Claude is working. */
    private fun working(): TurnMachine = online().also {
        it.on(Input.Conversation(true))
        it.on(Input.Heard("check the build"))
    }

    // ---- 1. a prompt is never answered by voice (DECISIONS 56) ----

    @Test fun `while the session waits on a prompt, nothing listens over Claude and no ticks play`() {
        val m = working()
        assertTrue(m.shouldTick(working = true, prompt = false))
        assertFalse(m.shouldTick(working = true, prompt = true))
        assertTrue(m.listensOver(working = true, prompt = false))
        assertFalse(m.listensOver(working = true, prompt = true))
        m.on(Input.Incoming("I need your OK to delete the build folder.", more = true))
        assertFalse(m.listensOver(working = true, prompt = true))          // not even while Claude speaks
    }

    // ---- 3./4. quiet and the call ----

    @Test fun `starting a call while quiet leaves quiet, plays what waited, then listens`() {
        val m = online()
        m.on(Input.Quiet(true))
        m.on(Input.Incoming("The build passed.", seq = 4))
        assertEquals(listOf(Action.QuietChanged(false), Action.ConversationChanged(true), Action.Speak("The build passed.", seq = 4)),
            m.on(Input.Conversation(true)))
        assertFalse(m.quiet)
        assertTrue(m.conversation)
        assertEquals(listOf(Action.StartListening), m.on(Input.SpeechDone))
    }

    @Test fun `leaving quiet without a word (a call starting) keeps what waited in line, said nothing`() {
        val m = online()
        m.on(Input.Quiet(true))
        m.on(Input.Incoming("The build passed.", seq = 4))
        assertEquals(listOf(Action.QuietChanged(false)), m.on(Input.Quiet(false, silent = true)))
        // "Call started." goes first, then what waited, then the mic
        assertEquals(listOf(Action.Speak("Call started.", Cue.HUB)), m.on(Input.Incoming("Call started.", Cue.HUB)))
        assertEquals(listOf(Action.ConversationChanged(true)), m.on(Input.Conversation(true)))
        assertEquals(listOf(Action.Speak("The build passed.", seq = 4)), m.on(Input.SpeechDone))
        assertEquals(listOf(Action.StartListening), m.on(Input.SpeechDone))
    }

    @Test fun `the call ends saying Call ended`() {
        val m = online()
        m.on(Input.Conversation(true))
        assertEquals(listOf(Action.CancelListening, Action.ConversationChanged(false), Action.Speak("Call ended.", Cue.HUB)), m.on(Input.Tap))
    }

    // ---- 7. the mic button on screen in a call cancels this turn only ----

    @Test fun `the screen's mic button while a call listens cancels this turn, the call goes on`() {
        val m = online()
        m.on(Input.Conversation(true))
        assertEquals(listOf(Action.CancelListening), m.on(Input.MicButton))
        assertTrue(m.conversation)
        assertEquals(State.IDLE, m.state)
        // the next answer opens the mic again, as in any call
        m.on(Input.Heard("x"))  // ignored: not listening
        assertEquals(listOf(Action.StartListening), m.on(Input.MicButton))
    }

    @Test fun `the mic button over a barge lifts the mute`() {
        val m = working()
        m.on(Input.Incoming("Talking.", more = true))
        m.on(Input.BargeIn)
        assertEquals(listOf(Action.Barge(false), Action.CancelListening), m.on(Input.MicButton))
        assertTrue(m.conversation)
    }

    @Test fun `outside a call the mic button is a tap`() {
        val m = online()
        assertEquals(listOf(Action.StartListening), m.on(Input.MicButton))
        assertEquals(listOf(Action.CancelListening), m.on(Input.MicButton))
        m.on(Input.Incoming("one"))
        assertEquals(listOf(Action.StopSpeaking), m.on(Input.MicButton))
    }

    // ---- 3. our own link closing is not someone else's call ----

    @Test fun `communication mode just after our own link closed is still ours, for 3 s`() {
        assertEquals(null, PhoneCall.quiet(PhoneCall.IN_COMMUNICATION, ourLink = false, msSinceOurLink = 500))
        assertEquals(null, PhoneCall.quiet(PhoneCall.IN_COMMUNICATION, ourLink = false, msSinceOurLink = 2_999))
        assertEquals(true, PhoneCall.quiet(PhoneCall.IN_COMMUNICATION, ourLink = false, msSinceOurLink = 3_000))
        // a real phone call is never ours
        assertEquals(true, PhoneCall.quiet(PhoneCall.IN_CALL, ourLink = false, msSinceOurLink = 10))
    }

    // ---- 2. a hub restart mid-call ----

    @Test fun `in a call the hub is given 20 s and tried every half second, outside a call 5 s and the back-off`() {
        assertEquals(20_000L, Redial.goneAfterMs(inCall = true))
        assertEquals(5_000L, Redial.goneAfterMs(inCall = false))
        val b = Backoff(random = kotlin.random.Random(1))
        assertEquals(500L, Redial.retryMs(inCall = true, backoff = b))
        assertEquals(0, b.attempts)                                       // the back-off isn't spent in a call
        assertTrue(Redial.retryMs(inCall = false, backoff = b) >= 1_000)
    }

    @Test fun `words said in a call while the hub is away are held and sent in order when it is back`() {
        val w = Redial.Held()
        w.hold("a"); w.hold("b")
        assertEquals(listOf("a", "b"), w.take())
        assertEquals(emptyList<String>(), w.take())
    }

    // ---- 8. chat items changed in place ----

    private fun item(seq: Long, key: String, text: String = key) = HistoryItem("claude", text, "", false, key = key, seq = seq)

    @Test fun `changed chat items are put in place, new ones at their place by seq, older than the page left out`() {
        val list = mutableListOf(item(2, "b"), item(4, "d"), item(6, "f"))
        val kept = list[2]
        assertTrue(Chat.upsertInto(list, listOf(item(4, "d", "D!"), item(7, "g"), item(5, "e"), item(1, "a"))))
        assertEquals(listOf("b", "d", "e", "f", "g"), list.map { it.key })
        assertEquals("D!", list[1].text)
        assertTrue(kept === list[3])                                      // untouched items are the same objects
        assertFalse(Chat.upsertInto(list, listOf(item(4, "d", "D!"))))   // the same again: nothing changes
    }
}
