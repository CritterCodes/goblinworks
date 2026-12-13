package dev.crittercodes.goblinworks.voice.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** DECISIONS 80, part 1: the phone's own key (app 0.29.0). Tests first (sign-in). */
class PhoneKeyTest {
    private val token = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
    private val key = "gwp_" + "ab".repeat(32)

    @Test fun `a pairing link with the phone key keeps it, apart from the token`() {
        val r = Pairing.parseLink("goblinvoice://pair?server=ws%3A%2F%2F100.101.1.2%3A8790%2Fws&token=$token&key=$key")
        val s = (r as Pairing.Result.Ok).settings
        assertEquals(key, s.phoneKey)
        assertEquals("Bearer $token", s.authHeader)
        assertEquals(PhoneKey.HEADER to key, s.phoneKeyHeader)
    }

    @Test fun `a link without a key still pairs (an older hub), with no phone key`() {
        val s = (Pairing.parseLink("goblinvoice://pair?server=ws%3A%2F%2F100.101.1.2%3A8790%2Fws&token=$token") as Pairing.Result.Ok).settings
        assertNull(s.phoneKey)
        assertNull(s.phoneKeyHeader)
    }

    @Test fun `a bad key in a link is refused, never kept`() {
        for (bad in listOf("gwp_short", "x".repeat(68), "gwp_" + "AB".repeat(32), "gwp_" + "ab".repeat(32) + "0", token)) {
            assertTrue(bad, Pairing.parseLink("goblinvoice://pair?server=ws%3A%2F%2F100.101.1.2%3A8790%2Fws&token=$token&key=$bad") is Pairing.Result.Bad)
        }
        assertTrue(PhoneKey.valid(key))
        assertFalse(PhoneKey.valid(null))
        assertFalse(PhoneKey.valid(""))
    }

    @Test fun `the header is the hub's`() {
        assertEquals("X-Goblin-Phone-Key", PhoneKey.HEADER)
    }

    @Test fun `the hub's key state, the upgrade and the unpair are read`() {
        val k = Protocol.parse("""{"type":"keyState","own":false,"offered":false,"canUpgrade":true}""") as Protocol.Frame.KeyState
        assertEquals(Protocol.Frame.KeyState(own = false, offered = false, canUpgrade = true), k)
        val got = Protocol.parse("""{"type":"phoneKey","id":"pk_0123abcd","key":"$key"}""") as Protocol.Frame.PhoneKey
        assertEquals(key, got.key); assertEquals("pk_0123abcd", got.id); assertFalse(got.already)
        val already = Protocol.parse("""{"type":"phoneKey","already":true}""") as Protocol.Frame.PhoneKey
        assertTrue(already.already); assertNull(already.key)
        assertTrue(Protocol.parse("""{"type":"unpaired"}""") is Protocol.Frame.Unpaired)
        val e = Protocol.parse("""{"type":"error","error":"Only this phone's own key can do that.","needsPhoneKey":true}""") as Protocol.Frame.Error
        assertTrue(e.needsPhoneKey)
        assertFalse((Protocol.parse("""{"type":"error","error":"x"}""") as Protocol.Frame.Error).needsPhoneKey)
    }

    @Test fun `the frames it sends`() {
        val ask = org.json.JSONObject(Protocol.phoneKeyAsk("Galaxy S26"))
        assertEquals("phoneKey?", ask.getString("type")); assertEquals("Galaxy S26", ask.getString("label"))
        assertEquals("unpair", org.json.JSONObject(Protocol.unpair()).getString("type"))
    }

    @Test fun `what Settings says, and when the upgrade button shows`() {
        val own = Protocol.Frame.KeyState(own = true, offered = true, canUpgrade = false)
        val none = Protocol.Frame.KeyState(own = false, offered = false, canUpgrade = true)
        val taken = Protocol.Frame.KeyState(own = false, offered = false, canUpgrade = false)
        val refused = Protocol.Frame.KeyState(own = false, offered = true, canUpgrade = false)
        assertTrue(PhoneKey.line(own).startsWith("This phone has its own key"))
        assertTrue(PhoneKey.line(none).contains("Upgrade"))
        assertTrue(PhoneKey.line(taken).contains("npm run pair"))
        assertTrue(PhoneKey.line(refused).contains("pair again"))
        assertTrue(PhoneKey.line(null).contains("Not connected"))
        assertTrue(PhoneKey.canUpgrade(none))
        assertFalse(PhoneKey.canUpgrade(own)); assertFalse(PhoneKey.canUpgrade(taken)); assertFalse(PhoneKey.canUpgrade(null))
        // phone-only actions are offered only with the key; without it, the card says why instead of a button that fails
        assertTrue(PhoneKey.mayAct(own)); assertFalse(PhoneKey.mayAct(none)); assertFalse(PhoneKey.mayAct(null))
    }
}
