package dev.crittercodes.goblinworks.voice.core

/**
 * The connection's state, each problem said plainly on its own (IDEAS 10, 2026-12-11; the pattern from VisionClaw, no
 * code taken): no network on the phone, the hub unreachable, the hub refusing this phone's key (no more retries: only
 * pairing again fixes it), and, beside a working hub, whether the glasses are connected.
 */
object LinkState {
    enum class Link { NOT_SET_UP, OFFLINE, UNREACHABLE, REFUSED, UP }

    /** The hub answered the WebSocket upgrade with this HTTP status: 401 / 403 mean the key is not accepted. */
    fun refused(code: Int?) = code == 401 || code == 403

    fun of(setUp: Boolean, network: Boolean, refused: Boolean, up: Boolean): Link = when {
        !setUp -> Link.NOT_SET_UP
        up -> Link.UP
        refused -> Link.REFUSED
        !network -> Link.OFFLINE
        else -> Link.UNREACHABLE
    }

    fun text(link: Link, glasses: Boolean, retryS: Long? = null): String = when (link) {
        Link.NOT_SET_UP -> "Not set up: pair with the server"
        Link.REFUSED -> "The hub refused this phone's key; pair again"
        Link.OFFLINE -> "Offline: no network · trying again when it's back"
        Link.UNREACHABLE -> if (retryS != null) "Hub unreachable · retry in $retryS s" else "Hub unreachable · retrying"
        Link.UP -> if (glasses) "Connected · tap your glasses to talk" else "Connected · glasses not connected"
    }

    /**
     * The persistent status line (the service's notification, Settings), worked out from the state every time (critic,
     * 2026-12-11: it said "Connected" after the hub dropped, and one-off events stuck in it): the connection's problem
     * first, then the call, then quiet (with answers waiting), then connected with or without the glasses. One-off events
     * are shown for a moment on top of it, never stored in it. `link` null: not known yet.
     */
    fun statusLine(link: Link?, glasses: Boolean, retryS: Long? = null, inCall: Boolean, quiet: Boolean, held: Int): String = when {
        link == null -> "Connecting…"
        link != Link.UP -> text(link, glasses, retryS)
        inCall -> "Conversation on · say \"goodbye\" to end it"
        quiet && held > 0 -> "Quiet · $held waiting"
        quiet -> "Quiet · answers wait without a sound"
        else -> text(Link.UP, glasses)
    }

    /** The chat with no session: offline, the hub is the problem, not a missing session. */
    fun noSessionsTitle(connected: Boolean) = if (connected) "No voice session yet" else "Can't reach the hub"

    /** Settings: the hub's line (the glasses have their own). */
    fun hubLine(link: Link, retryS: Long? = null) = if (link == Link.UP) "Hub connected" else text(link, glasses = true, retryS = retryS)

    fun glassesLine(glasses: Boolean) = if (glasses) "Glasses connected" else "Glasses not connected"

    /** The line above the chat box while not connected: the problem, and what a tap on it does. Null: the service's off. */
    fun chatLine(link: Link?): String = when (link) {
        Link.REFUSED -> "The hub refused this phone's key · tap to pair again"
        Link.OFFLINE -> "Offline: no network"
        Link.UNREACHABLE -> "Hub unreachable · reconnecting… (tap to retry)"
        Link.NOT_SET_UP -> "Not set up · tap to pair"
        Link.UP, null -> "Offline · reconnecting… (tap to retry)"
    }
}
