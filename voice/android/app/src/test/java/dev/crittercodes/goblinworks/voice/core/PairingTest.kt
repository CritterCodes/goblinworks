package dev.crittercodes.goblinworks.voice.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PairingTest {
    private val token = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"

    @Test fun `a pairing link from npm run pair is accepted`() {
        val r = Pairing.parseLink("goblinvoice://pair?server=ws%3A%2F%2F100.101.1.2%3A8790%2Fws&token=$token")
        val s = (r as Pairing.Result.Ok).settings
        assertEquals("ws://100.101.1.2:8790/ws", s.url)
        assertEquals("Bearer $token", s.authHeader)
        assertEquals("http://100.101.1.2:8790", s.httpBase)
    }

    @Test fun `the token is checked`() {
        for (bad in listOf("", "short", "a".repeat(31), "$token with space", "${token}?x=1")) {
            assertTrue(bad, Pairing.check("ws://100.101.1.2:8790/ws", bad) is Pairing.Result.Bad)
        }
    }

    @Test fun `plain ws only to Tailscale or private addresses`() {
        for (ok in listOf("ws://100.64.0.1:8790/ws", "ws://100.127.255.1/ws", "ws://benchgoblin.tail1234.ts.net:8790/ws", "ws://192.168.1.5/ws", "ws://10.0.0.2/ws", "ws://localhost:8790/ws", "wss://example.org/ws")) {
            assertTrue(ok, Pairing.check(ok, token) is Pairing.Result.Ok)
        }
        for (bad in listOf("ws://example.org/ws", "ws://8.8.8.8/ws", "ws://100.128.0.1/ws", "http://100.64.0.1/ws", "ws://user:pw@100.64.0.1/ws", "ws://100.64.0.1/ws?token=x", "nonsense")) {
            assertTrue(bad, Pairing.check(bad, token) is Pairing.Result.Bad)
        }
    }

    @Test fun `other links are refused`() {
        assertTrue(Pairing.parseLink("https://evil.example/pair?server=x&token=$token") is Pairing.Result.Bad)
        assertTrue(Pairing.parseLink("goblinvoice://pair?server=ws%3A%2F%2Fexample.org%2Fws&token=$token") is Pairing.Result.Bad)
        assertTrue(Pairing.parseLink("goblinvoice://pair") is Pairing.Result.Bad)
    }

    @Test fun `private host check`() {
        assertTrue(Pairing.isPrivateHost("100.100.0.1"))
        assertFalse(Pairing.isPrivateHost("100.63.255.255"))
        assertFalse(Pairing.isPrivateHost("172.32.0.1"))
        assertFalse(Pairing.isPrivateHost("ts.net.example.com"))
    }
}
