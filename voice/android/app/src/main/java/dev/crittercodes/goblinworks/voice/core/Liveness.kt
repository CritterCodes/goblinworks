package dev.crittercodes.goblinworks.voice.core

import dev.crittercodes.goblinworks.voice.core.TurnMachine.Cue

/**
 * The phone's default network (call round 2, 2026-12-11): a socket opened on Wi-Fi is dead once the phone moves to
 * mobile data, though nothing says so for a while. A new default network means a new socket at once; the same one
 * coming back means only "try now" (Connection.kick). Fed Network handles, main thread only.
 */
class DefaultNetwork {
    private var last: Long? = null

    /** A default network is available: true when it replaces another one (reconnect now). */
    fun available(id: Long): Boolean {
        val changed = last != null && last != id
        last = id
        return changed
    }

    private var capsOf: Long? = null
    private var kinds: Set<Int> = emptySet()

    /**
     * The default network's transports (Wi-Fi, mobile data …) as its capabilities say. Behind a VPN (Tailscale) the
     * default network stays the same when Wi-Fi gives way to mobile data; only its transports change: true then.
     * An empty set (not known) changes nothing.
     */
    fun transports(id: Long, now: Set<Int>): Boolean {
        if (capsOf != id) { capsOf = id; kinds = now; return false }
        if (now.isEmpty()) return false
        val changed = kinds.isNotEmpty() && kinds != now
        kinds = now
        return changed
    }
}

/**
 * The chime and its short wait before Claude's words (call round 2, 2026-12-11): they wake the glasses' speakers and
 * say whose words follow, so they are for the first words of an answer only. Not before a block that continues the
 * same turn (a call, Claude heard as it writes), nor anything over the held call link (the link is awake already).
 */
class ChimeRule {
    /** A block of the current turn was spoken, and the turn goes on. */
    private var afterBlock = false

    /** True: speak at once, no chime, no wait. Called once per thing spoken, in order. */
    fun plain(cue: Cue, more: Boolean, overCall: Boolean): Boolean {
        val continues = cue == Cue.ANSWER && afterBlock
        if (cue == Cue.ANSWER) afterBlock = more
        return overCall || continues
    }

    /** His new message, or the turn's end: the next answer starts with its chime. */
    fun turnEnded() { afterBlock = false }
}

/**
 * The held call link lost mid-call (call round 2, 2026-12-11): opened again once; lost again (or it can't be opened),
 * and the call goes on with the per-turn link (opened for each turn, as with Settings → "Hold the call link" off).
 */
class LinkKeeper {
    enum class Step { RETRY, FALL_BACK }

    private var retried = false
    /** This call uses the per-turn link from now on. */
    var perTurn = false
        private set

    fun newCall() { retried = false; perTurn = false }

    /** The link went away, or would not open. */
    fun lost(): Step {
        if (!retried) { retried = true; return Step.RETRY }
        perTurn = true
        return Step.FALL_BACK
    }
}

/**
 * The hub going away mid-call (round 3, 2026-12-11: a hub restart ended the call, as the back-off's 2 s then 4 s ran
 * past the 5 s it was given). In a call it is given 20 s, tried every half second; outside a call, 5 s and the usual
 * back-off. Words he says in the gap are held and sent, in order, when it is back.
 */
object Redial {
    const val CALL_GONE_MS = 20_000L
    const val GONE_MS = 5_000L
    const val CALL_RETRY_MS = 500L

    fun goneAfterMs(inCall: Boolean): Long = if (inCall) CALL_GONE_MS else GONE_MS

    /** The wait before the next try; the back-off is only spent outside a call. */
    fun retryMs(inCall: Boolean, backoff: Backoff): Long = if (inCall) CALL_RETRY_MS else backoff.next()

    /** His words, said while the hub was away: sent when it is back. */
    class Held {
        private val words = ArrayList<String>()
        fun hold(frame: String) { words += frame }
        fun take(): List<String> = words.toList().also { words.clear() }
        fun clear() = words.clear()
        val isEmpty: Boolean get() = words.isEmpty()
    }
}
