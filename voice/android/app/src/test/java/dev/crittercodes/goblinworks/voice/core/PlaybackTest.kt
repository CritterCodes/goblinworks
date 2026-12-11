package dev.crittercodes.goblinworks.voice.core

import dev.crittercodes.goblinworks.voice.core.TurnMachine.Action
import dev.crittercodes.goblinworks.voice.core.TurnMachine.Input
import dev.crittercodes.goblinworks.voice.core.TurnMachine.State
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PlaybackTest {
    @Test fun `continue and repeat, as speech-to-text writes them`() {
        for (t in listOf("continue", "Keep going.", "go on", "resume", "carry on")) assertEquals(t, Playback.Command.RESUME, Playback.command(t))
        for (t in listOf("repeat that", "Say that again", "repeat", "read it again", "start over")) assertEquals(t, Playback.Command.REPEAT, Playback.command(t))
        assertNull(Playback.command("continue with the signup form"))
        assertNull(Playback.command("repeat the last deploy"))
    }

    @Test fun `sentences, and what is left from one of them`() {
        val p = Playback("The build passed. 214 tests ran! Now the deploy? It is live.")
        assertEquals(listOf("The build passed.", "214 tests ran!", "Now the deploy?", "It is live."), p.sentences)
        p.at = 2
        assertEquals("Now the deploy? It is live.", p.remaining())
        p.at = 9
        assertEquals("", p.remaining())
    }

    @Test fun `numbers, versions and abbreviations are not cut into sentences`() {
        assertEquals(listOf("It took 1.5 s.", "Then 0.19.2 shipped!", "Did it? yes, e.g. this one."),
            Playback.split("It took 1.5 s. Then 0.19.2 shipped! Did it? yes, e.g. this one."))
        assertEquals(listOf("Version 0.21.1 is out."), Playback.split("Version 0.21.1 is out."))
        assertEquals(listOf("\"Done.\"", "Next."), Playback.split("\"Done.\" Next."))
        assertEquals(listOf("no stop at the end"), Playback.split("  no stop at the end "))
        assertEquals(listOf(""), Playback.split(""))
    }

    @Test fun `stopping the voice without listening`() {
        val m = TurnMachine().also { it.on(Input.Connection(true)) }
        m.on(Input.Incoming("one")); m.on(Input.Incoming("two"))
        assertEquals(listOf(Action.StopSpeaking), m.on(Input.StopSpeech))
        assertEquals(State.IDLE, m.state)
        assertEquals(emptyList<Action>(), m.on(Input.StopSpeech))
        // nothing was left waiting: his next message is followed by nothing
        m.on(Input.Tap)
        assertEquals(listOf(Action.StopListening, Action.Send("hi")), m.on(Input.Heard("hi")))
    }
}
