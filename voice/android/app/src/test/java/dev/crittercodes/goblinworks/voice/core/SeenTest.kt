package dev.crittercodes.goblinworks.voice.core

import org.junit.Assert.assertEquals
import org.junit.Test

class SeenTest {
    @Test fun `an answer the backup check already notified is not notified again by the service`() {
        // The backup check notified up to 7 while the service was away; the service comes back having shown up to 5.
        val notified = (6L..8L).filter { Seen.shouldNotify(it, notifiedSeq = 7) }
        assertEquals(listOf(8L), notified)
    }

    @Test fun `a new message log resets what was seen and notified`() {
        val m = Seen.Marks(log = "log-a", lastSeq = 412, notifiedSeq = 410)
        assertEquals(Seen.Marks("log-b", 0, 0), Seen.onLog(m, "log-b"))
    }

    @Test fun `the same log, or the first one the app hears of, keeps the counts`() {
        assertEquals(Seen.Marks("log-a", 12, 11), Seen.onLog(Seen.Marks("log-a", 12, 11), "log-a"))
        assertEquals(Seen.Marks("log-a", 12, 11), Seen.onLog(Seen.Marks(null, 12, 11), "log-a"))
    }
}
