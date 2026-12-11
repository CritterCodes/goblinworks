package dev.crittercodes.goblinworks.voice.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ReleaseTest {
    private val sha = "a".repeat(64)

    @Test fun `a newer version is offered`() {
        assertEquals(Release(42, "0.3.0", sha, 100), Release.newerThan(41, """{"versionCode":42,"versionName":"0.3.0","sha256":"$sha","size":100}"""))
    }

    @Test fun `the same or an older version is not`() {
        assertNull(Release.newerThan(42, """{"versionCode":42,"versionName":"0.3.0","sha256":"$sha","size":100}"""))
        assertNull(Release.newerThan(50, """{"versionCode":42,"versionName":"0.3.0","sha256":"$sha","size":100}"""))
    }

    @Test fun `anything malformed is ignored`() {
        for (bad in listOf("", "nope", """{"versionCode":99}""", """{"versionCode":99,"sha256":"xyz","size":1}""", """{"versionCode":99,"sha256":"$sha","size":0}""")) {
            assertNull(bad, Release.newerThan(1, bad))
        }
    }

    @Test fun `the download must match the sha256 exactly`() {
        val r = Release(2, "x", Release.sha256Hex("abc".toByteArray()), 3)
        assertTrue(r.matches(Release.sha256Hex("abc".toByteArray())))
        assertFalse(r.matches(Release.sha256Hex("abd".toByteArray())))
        assertEquals("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", Release.sha256Hex("abc".toByteArray()))
    }
}
