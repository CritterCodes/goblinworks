package dev.crittercodes.goblinworks.voice.core

import kotlin.random.Random

/**
 * Reconnect delays: 2 s, 4 s, 8 s … up to 5 minutes, each with a little jitter. v3 retried every 5 s forever,
 * which kept the phone's radio busy while the server was down. A success resets it; so does the network
 * coming back (the service reconnects at once then).
 */
class Backoff(
    private val initialMs: Long = 2_000,
    private val maxMs: Long = 300_000,
    private val factor: Double = 2.0,
    private val jitter: Double = 0.2,
    private val random: Random = Random.Default,
) {
    var attempts = 0
        private set

    fun next(): Long {
        val base = (initialMs * Math.pow(factor, attempts.toDouble())).coerceAtMost(maxMs.toDouble())
        attempts++
        val spread = base * jitter
        return (base - spread + random.nextDouble() * 2 * spread).toLong().coerceIn(initialMs / 2, maxMs)
    }

    fun reset() { attempts = 0 }
}
