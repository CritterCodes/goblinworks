package dev.crittercodes.goblinworks.voice.core

import org.junit.Assert.assertEquals
import org.junit.Test

/** Bolin shows what Goblinworks is doing, from real events (docs/BOLIN.md, DECISIONS 32). */
class BolinTest {
    private val calm = Bolin.Inputs(hubConnected = true, sessionConnected = true, working = false, activity = null,
        listening = false, speaking = false, calling = false, answerWaiting = false, quietMinutes = 0)

    private fun pose(i: Bolin.Inputs) = Bolin.pose(i)

    @Test fun `nothing happening - idle, blinking`() = assertEquals(Bolin.Pose("idle", "face_blink"), pose(calm))

    @Test fun `working keeps him working however long it takes`() {
        assertEquals("thinking", pose(calm.copy(working = true, quietMinutes = 20)).body)
        assertEquals("thinking", pose(calm.copy(working = true, activity = "coding", quietMinutes = 90)).body)
    }

    @Test fun `while working he looks focused`() = assertEquals("face_focused", pose(calm.copy(working = true)).face)

    @Test fun `he needs you - he waves, even mid-turn`() {
        assertEquals("wave", pose(calm.copy(working = true, activity = "needs_approval")).body)
        assertEquals("wave", pose(calm.copy(activity = "needs_input")).body)
    }

    @Test fun `an answer you haven't heard - he waves`() = assertEquals("wave", pose(calm.copy(answerWaiting = true)).body)

    @Test fun `speaking and listening`() {
        assertEquals("talking", pose(calm.copy(speaking = true)).body)
        assertEquals("listening", pose(calm.copy(listening = true)).body)
    }

    @Test fun `the connection drops - he shows it, whatever else was going on`() {
        assertEquals("disconnected", pose(calm.copy(hubConnected = false, working = true)).body)
        assertEquals("connecting", pose(calm.copy(sessionConnected = false)).body)
    }

    @Test fun `asleep only after a long quiet with nothing running`() {
        assertEquals(Bolin.Pose("asleep", "face_asleep"), pose(calm.copy(quietMinutes = 10)))
        assertEquals("idle", pose(calm.copy(quietMinutes = 9)).body)
        assertEquals("wave", pose(calm.copy(quietMinutes = 30, answerWaiting = true)).body)
    }

    @Test fun `moves the model doesn't have yet fall back to ones it does`() {
        val have = setOf("idle", "thinking", "talking", "happy", "asleep", "wink", "wave")
        assertEquals("idle", Bolin.playable("listening", have))
        assertEquals("wave", Bolin.playable("wave", have))
    }

    @Test fun `offline he dozes, never looks busy`() {
        val have = setOf("idle", "thinking", "talking", "happy", "asleep", "wink", "wave")
        val off = pose(calm.copy(hubConnected = false, working = true))
        assertEquals("face_asleep", off.face)
        assertEquals("asleep", Bolin.playable(off.body, have))
    }
}
