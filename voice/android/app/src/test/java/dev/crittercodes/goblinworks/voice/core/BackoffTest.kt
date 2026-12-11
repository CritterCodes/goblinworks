package dev.crittercodes.goblinworks.voice.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.random.Random

class BackoffTest {
    @Test fun `doubles from 2 s up to 5 minutes without jitter`() {
        val b = Backoff(jitter = 0.0)
        val delays = List(12) { b.next() }
        assertEquals(listOf(2_000L, 4_000L, 8_000L, 16_000L, 32_000L, 64_000L, 128_000L, 256_000L, 300_000L, 300_000L, 300_000L, 300_000L), delays)
    }

    @Test fun `reset starts over`() {
        val b = Backoff(jitter = 0.0)
        repeat(5) { b.next() }
        b.reset()
        assertEquals(2_000L, b.next())
    }

    @Test fun `jitter stays within 20 percent and inside the limits`() {
        val b = Backoff(random = Random(42))
        repeat(50) {
            val n = b.attempts
            val base = minOf(2_000.0 * Math.pow(2.0, n.toDouble()), 300_000.0)
            val d = b.next()
            assertTrue("attempt $n: $d", d >= (base * 0.8).toLong() - 1 && d <= minOf((base * 1.2).toLong() + 1, 300_000L))
        }
    }

    @Test fun `never retries faster than v3's every 5 seconds after the first few`() {
        val b = Backoff()
        repeat(3) { b.next() }
        repeat(20) { assertTrue(b.next() > 5_000) }
    }
}
