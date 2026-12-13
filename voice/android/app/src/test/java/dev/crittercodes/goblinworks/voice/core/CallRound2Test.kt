package dev.crittercodes.goblinworks.voice.core

import dev.crittercodes.goblinworks.voice.core.TurnMachine.Action
import dev.crittercodes.goblinworks.voice.core.TurnMachine.Cue
import dev.crittercodes.goblinworks.voice.core.TurnMachine.Input
import dev.crittercodes.goblinworks.voice.core.TurnMachine.State
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Call mode, round 2 (a critic's list, 2026-12-11): what still made the call feel unlike a conversation. Each test
 * here failed before its fix.
 */
class CallRound2Test {
    private fun working(): TurnMachine = TurnMachine().also {
        it.on(Input.Connection(true))
        it.on(Input.Conversation(true))
        it.on(Input.Heard("check the build"))
    }

    // ---- 2. old blocks after a barge ----

    @Test fun `a barge tells the hub at once, and blocks of the barged turn that come before his words are dropped`() {
        val m = working()
        m.on(Input.Incoming("Here is the plan.", more = true))
        assertEquals(listOf(Action.StopSpeaking, Action.Barge(true), Action.TakeOverListening), m.on(Input.BargeIn))
        assertEquals(emptyList<Action>(), m.on(Input.Incoming("Step two of the old plan.", more = true)))
        assertEquals(emptyList<Action>(), m.on(Input.Incoming("All done with the old plan.")))
        assertEquals(listOf(Action.StopListening, Action.Send("use the other branch")), m.on(Input.Heard("use the other branch")))
        // after his words, Claude's blocks are his answer: spoken
        assertEquals(listOf(Action.Speak("Switching.", more = true)), m.on(Input.Incoming("Switching.", more = true)))
    }

    @Test fun `a barge that heard nothing lifts the mute and listens again`() {
        val m = working()
        m.on(Input.Incoming("Talking.", more = true))
        m.on(Input.BargeIn)
        assertEquals(listOf(Action.Barge(false), Action.StopListening, Action.StartListening), m.on(Input.NotHeard("Didn't catch that")))
        // not dropped: it waits for the mic, as any block does
        m.on(Input.Incoming("More.", more = true))
        assertEquals(listOf(Action.StopListening, Action.Send("and this"), Action.Speak("More.", more = true)), m.on(Input.Heard("and this")))
    }

    // ---- 3. stop phrases ----

    @Test fun `a stop phrase alone after a barge stops Claude and is not sent`() {
        val m = working()
        m.on(Input.Incoming("Here is a long answer.", more = true))
        m.on(Input.BargeIn)
        val out = m.on(Input.Heard("stop"))
        assertEquals(listOf(Action.StopListening), out)
        assertEquals(State.IDLE, m.state)
        assertTrue(m.conversation)
        // the rest of that turn stays unspoken; its end gives him the mic
        assertEquals(emptyList<Action>(), m.on(Input.Incoming("And another thing.", more = true)))
        assertEquals(listOf(Action.StartListening), m.on(Input.TurnOver))
    }

    @Test fun `stop outside a barge is a message like any other`() {
        val m = TurnMachine().also { it.on(Input.Connection(true)) }
        m.on(Input.Tap)
        assertEquals(listOf(Action.StopListening, Action.Send("stop")), m.on(Input.Heard("stop")))
    }

    @Test fun `stop phrases interrupt on their own, unless they are Claude's own words heard back`() {
        val speaking = listOf("The build passed and all forty tests are green. Want me to deploy it?")
        for (p in listOf("stop", "wait", "hold on", "hang on", "shut up", "enough", "okay stop", "stop stop"))
            assertTrue(p, EchoGuard.isBargeIn(p, speaking))
        assertFalse(EchoGuard.isBargeIn("wait", listOf("Wait for the build to finish.")))
        assertFalse(EchoGuard.isBargeIn("mm", speaking))
        assertTrue(StopWords.only("Stop."))
        assertTrue(StopWords.only("okay, wait"))
        assertFalse(StopWords.only("stop the server"))
        assertFalse(StopWords.only("wait use the other branch"))
    }

    // ---- 4. a blip keeps the turn ----

    @Test fun `a short blip keeps what is awaited and the live turn, its end after the reconnect opens the mic`() {
        val m = working()
        m.on(Input.Incoming("Looking.", more = true)); m.on(Input.SpeechDone)
        m.on(Input.Connection(false))
        m.on(Input.Connection(true))
        assertEquals(1, m.awaiting)
        // "ready" says the session is idle: the turn ended while the link was down
        assertEquals(listOf(Action.StartListening), m.on(Input.Ready(thinking = false)))
        assertEquals(0, m.awaiting)
    }

    @Test fun `the hub gone for good clears what was awaited`() {
        val m = working()
        m.on(Input.Connection(false))
        m.on(Input.HubGone)
        assertEquals(0, m.awaiting)
    }

    // ---- 7. talking between blocks ----

    @Test fun `in a call the mic listens over the whole live turn, not only while Claude talks`() {
        val m = working()
        assertTrue(m.listensOver(working = true, prompt = false))           // Claude works silently
        assertFalse(m.listensOver(working = false, prompt = false))
        m.on(Input.Incoming("Looking.", more = true))
        assertTrue(m.listensOver(working = false, prompt = false))          // speaking
        m.on(Input.SpeechDone)
        assertTrue(m.listensOver(working = false, prompt = false))          // between blocks of a live turn
        val outside = TurnMachine().also { it.on(Input.Connection(true)); it.on(Input.Incoming("Hi.")) }
        assertFalse(outside.listensOver(working = true, prompt = false))   // only in a call (the battery)
    }

    @Test fun `words between blocks interrupt like a barge, and are his next message`() {
        val m = working()
        m.on(Input.Incoming("Looking.", more = true)); m.on(Input.SpeechDone)
        assertEquals(listOf(Action.Barge(true), Action.TakeOverListening), m.on(Input.BargeIn))
        assertEquals(State.LISTENING, m.state)
        assertEquals(0, m.awaiting)
        assertEquals(listOf(Action.StopListening, Action.Send("also check the logs")), m.on(Input.Heard("also check the logs")))
        assertEquals(1, m.awaiting)
    }

    @Test fun `a voice nearby while Claude works, with no words, goes back to waiting for Claude`() {
        val m = working()
        m.on(Input.Incoming("Looking.", more = true)); m.on(Input.SpeechDone)
        m.on(Input.BargeIn)
        assertEquals(listOf(Action.Barge(false), Action.StopListening), m.on(Input.NotHeard("Didn't catch that")))
        assertEquals(State.IDLE, m.state)
        assertEquals(1, m.awaiting)
        assertEquals(listOf(Action.StartListening), m.on(Input.TurnOver))   // the live turn is still his answer
    }

    // Review of round 2: the turn ending around a barge must still give him the mic.
    @Test fun `a lone stop on the last block, after the turn already ended, opens the mic`() {
        val m = working()
        m.on(Input.Incoming("All done.", more = true))
        m.on(Input.TurnOver)                       // ended while the block is still spoken
        m.on(Input.BargeIn)
        assertEquals(listOf(Action.StopListening, Action.StartListening), m.on(Input.Heard("stop")))
        m.on(Input.Incoming("Next answer."))       // no longer dropped: it waits behind the open mic
        assertEquals(listOf(Action.StopListening, Action.Send("ok"), Action.Speak("Next answer.")), m.on(Input.Heard("ok")))
    }

    @Test fun `the turn ending while he answers a barge, then a stop, opens the mic`() {
        val m = working()
        m.on(Input.Incoming("Working.", more = true))
        m.on(Input.BargeIn)
        m.on(Input.TurnOver)
        assertEquals(listOf(Action.StopListening, Action.StartListening), m.on(Input.Heard("wait")))
    }

    @Test fun `a noise between blocks while the turn ends does not bring the ended turn back`() {
        val m = working()
        m.on(Input.Incoming("Looking.", more = true)); m.on(Input.SpeechDone)
        m.on(Input.BargeIn)
        m.on(Input.TurnOver)
        assertEquals(listOf(Action.Barge(false), Action.StopListening, Action.StartListening), m.on(Input.NotHeard("Didn't catch that")))
        assertEquals(0, m.awaiting)
        assertFalse(m.listensOver(working = false, prompt = false))
    }

    @Test fun `empty words after a barge between blocks put the turn back too`() {
        val m = working()
        m.on(Input.Incoming("Looking.", more = true)); m.on(Input.SpeechDone)
        m.on(Input.BargeIn)
        m.on(Input.Heard("  "))
        assertEquals(1, m.awaiting)
        assertEquals(listOf(Action.StartListening), m.on(Input.TurnOver))
    }

    @Test fun `behind a VPN the default network stays, but its transport changing means a new socket`() {
        val n = DefaultNetwork()
        assertFalse(n.transports(7, setOf(1)))         // VPN over Wi-Fi
        assertFalse(n.transports(7, setOf(1)))
        assertTrue(n.transports(7, setOf(0)))          // now over mobile data
        assertFalse(n.transports(7, emptySet()))       // unknown: no change
        assertFalse(n.transports(8, setOf(1)))         // another network: available() decides
    }

    // ---- 5. a dead socket ----

    @Test fun `a say with no ack in time is overdue, an error naming it is an answer, and the words are kept`() {
        val u = Unechoed()
        u.sent("""{"type":"say","id":"p-1","text":"run the tests"}""", now = 0)
        assertFalse(u.overdue(now = 4_000, ms = 5_000))
        assertTrue(u.overdue(now = 5_000, ms = 5_000))
        u.received("""{"type":"error","id":"p-1","error":"Not taken: disk full"}""")
        assertFalse(u.overdue(now = 9_000, ms = 5_000))
        assertEquals(listOf("p-1"), u.toResend(now = 9_000).map { JSONObject(it).getString("id") })
        // sent again: its clock starts again
        assertFalse(u.overdue(now = 10_000, ms = 5_000))
        assertTrue(u.overdue(now = 14_000, ms = 5_000))
    }

    @Test fun `a new default network means a new socket, the same one back does not`() {
        val n = DefaultNetwork()
        assertFalse(n.available(1))   // the first
        assertFalse(n.available(1))
        assertTrue(n.available(2))    // Wi-Fi → mobile data
        assertFalse(n.available(2))
        assertTrue(n.available(3))
        val b = JSONObject(Protocol.barge("demo", false))
        assertEquals("barge", b.getString("type")); assertEquals("demo", b.getString("session")); assertFalse(b.getBoolean("on"))
    }

    // ---- 6. no chime between blocks ----

    @Test fun `the chime and its wait are for a turn's first words only, and never over the held link`() {
        val c = ChimeRule()
        assertFalse(c.plain(Cue.ANSWER, more = true, overCall = false))   // the first block: chime
        assertTrue(c.plain(Cue.ANSWER, more = true, overCall = false))    // continuation
        assertFalse(c.plain(Cue.OTHER_SESSION, more = false, overCall = false))
        assertTrue(c.plain(Cue.ANSWER, more = false, overCall = false))   // the last of the same turn
        assertFalse(c.plain(Cue.ANSWER, more = false, overCall = false))  // a new answer
        c.turnEnded()
        assertFalse(c.plain(Cue.ANSWER, more = true, overCall = false))
        assertTrue(c.plain(Cue.HUB, more = false, overCall = true))       // the held link: never
    }

    // ---- 8. the held link lost ----

    @Test fun `a lost held link is tried once more, then the call goes on with the per-turn link`() {
        val k = LinkKeeper()
        assertEquals(LinkKeeper.Step.RETRY, k.lost())
        assertEquals(LinkKeeper.Step.FALL_BACK, k.lost())
        assertTrue(k.perTurn)
        k.newCall()
        assertFalse(k.perTurn)
        assertEquals(LinkKeeper.Step.RETRY, k.lost())
    }

    // ---- 10. a deaf glasses mic, early ----

    @Test fun `three seconds of a flat floor with nothing heard at a turn's start is a deaf link`() {
        val h = MicHealth()
        h.startTurn(0)
        for (t in 0..3_000 step 100) h.level(-2.12f, t.toLong())
        assertFalse(h.deafEarly(2_900))
        assertTrue(h.deafEarly(3_000))
    }

    @Test fun `a turn that heard something, rose at all, or a link that worked earlier in the call is not deaf early`() {
        val heard = MicHealth().apply { startTurn(0); for (t in 0..3_000 step 100) level(-2.12f, t.toLong()); heard() }
        assertFalse(heard.deafEarly(3_000))
        val rose = MicHealth().apply { startTurn(0); for (t in 0..3_000 step 100) level(if (t == 1_500) -1.0f else -2.12f, t.toLong()) }
        assertFalse(rose.deafEarly(3_000))
        val worked = MicHealth().apply { startTurn(0); level(5f, 0); endTurn(); startTurn(10_000); for (t in 10_000..13_000 step 100) level(-2.12f, t.toLong()) }
        assertFalse(worked.deafEarly(13_000))
        val zero = MicHealth().apply { startTurn(0); for (t in 0..3_000 step 100) level(0f, t.toLong()) }
        assertTrue(zero.deafEarly(3_000))
        val quietRoom = MicHealth().apply { startTurn(0); for (t in 0..3_000 step 100) level(if (t % 200 == 0) 1.1f else 1.0f, t.toLong()) }
        assertFalse(quietRoom.deafEarly(3_000))
    }
}
