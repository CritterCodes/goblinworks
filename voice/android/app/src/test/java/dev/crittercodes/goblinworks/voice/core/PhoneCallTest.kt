package dev.crittercodes.goblinworks.voice.core

import org.junit.Assert.assertEquals
import org.junit.Test

/** Quiet by itself during someone else's call (DECISIONS 56), never during our own call link. */
class PhoneCallTest {
    @Test fun `a phone call, ringing or screening is always someone else's`() {
        for (mode in listOf(PhoneCall.IN_CALL, PhoneCall.RINGTONE, PhoneCall.CALL_SCREENING))
            assertEquals(true, PhoneCall.quiet(mode, ourLink = true))
    }

    // Second review of d1352fe: on some phones our own call link moves the phone into communication mode.
    @Test fun `communication mode is ours while our mic or call link is open`() {
        assertEquals(null, PhoneCall.quiet(PhoneCall.IN_COMMUNICATION, ourLink = true))
        assertEquals(true, PhoneCall.quiet(PhoneCall.IN_COMMUNICATION, ourLink = false))
    }

    @Test fun `normal mode ends it, anything else changes nothing`() {
        assertEquals(false, PhoneCall.quiet(PhoneCall.NORMAL, ourLink = false))
        assertEquals(null, PhoneCall.quiet(99, ourLink = false))
    }
}
