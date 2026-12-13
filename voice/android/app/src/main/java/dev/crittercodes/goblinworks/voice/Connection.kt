package dev.crittercodes.goblinworks.voice

import android.os.Handler
import android.os.Looper
import dev.crittercodes.goblinworks.voice.core.Backoff
import dev.crittercodes.goblinworks.voice.core.Protocol
import dev.crittercodes.goblinworks.voice.core.Redial
import dev.crittercodes.goblinworks.voice.core.ServerSettings
import dev.crittercodes.goblinworks.voice.core.Unechoed
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.util.concurrent.TimeUnit

/**
 * The light connection to the server: one WebSocket, reconnects with back-off. All callbacks arrive on the main thread.
 * A dead socket is noticed fast (call round 2, 2026-12-11): a ping every 15 s (no pong fails the socket), a new socket
 * when the phone's default network changes (`reconnect`, from VoiceService), and a new socket when words sent get no
 * ack within 5 s.
 */
class Connection(
    private val settings: () -> ServerSettings?,
    private val since: () -> Long,
    /** The hub's message log the app last heard of (null: none yet). */
    private val log: () -> String? = { null },
    private val onFrame: (Protocol.Frame) -> Unit,
    private val onUp: () -> Unit,
    /** Down: why, whether the hub refused this phone's key (no retry then), and when the next try is (ms; null: none). */
    private val onDown: (reason: String, refused: Boolean, retryMs: Long?) -> Unit,
    /** In a call: the hub is tried every half second, not on the back-off (round 3: a hub restart ended the call). */
    private val inCall: () -> Boolean = { false },
) {
    companion object {
        private const val PING_S = 15L
        /** Words sent and not acked in this long: the socket is taken for dead. */
        private const val ACK_MS = 5_000L
    }

    private val main = Handler(Looper.getMainLooper())
    private val http = OkHttpClient.Builder()
        .pingInterval(PING_S, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .connectTimeout(10, TimeUnit.SECONDS)
        .build()
    private val backoff = Backoff()
    private var socket: WebSocket? = null
    private var generation = 0
    private var stopped = true
    private val retry = Runnable { open() }

    var isUp = false
        private set

    /**
     * The hub refused this phone's key (401/403 on the upgrade, IDEAS 10): no more tries, by the clock or the network
     * coming back, until he pairs again (a new service) or asks with Reconnect (`kick(force = true)`).
     */
    var refused = false
        private set

    fun start() { stopped = false; open() }

    fun stop() {
        stopped = true
        main.removeCallbacks(retry); main.removeCallbacks(ackCheck)
        generation++
        socket?.close(1000, "bye")
        socket = null
        isUp = false
    }

    /**
     * The network came back, or the owner tapped while offline: try now instead of waiting out the back-off. `force`:
     * his own Reconnect, which tries even a refused key again.
     */
    fun kick(force: Boolean = false) {
        if (stopped || isUp || (refused && !force)) return
        refused = false
        main.removeCallbacks(retry)
        backoff.reset()
        open()
    }

    /**
     * A new socket now, though this one looks up (the default network changed, or words got no ack): the old one is
     * dropped without waiting for it to fail. Its down and up are reported as any (a blip keeps the turn).
     */
    fun reconnect(reason: String) {
        if (stopped || refused) return
        main.removeCallbacks(retry); main.removeCallbacks(ackCheck)
        generation++                     // the old socket's callbacks are ignored from now
        socket?.cancel()
        socket = null
        if (isUp) { isUp = false; onDown(reason, false, null) }
        backoff.reset()
        open()
    }

    /** His words and commands not yet acked by the hub: sent again after a reconnect (item 11, review 1). */
    private val unechoed = Unechoed()

    /** Words out and no ack in ACK_MS: the socket is dead though it looks open. */
    private val ackCheck = Runnable { if (isUp && unechoed.overdue(ms = ACK_MS)) reconnect("no answer from the hub") }

    fun send(text: String): Boolean = (isUp && socket?.send(text) == true).also {
        if (it && Unechoed.sayId(text) != null) { unechoed.sent(text); armAckCheck() }
    }

    private fun armAckCheck() { main.removeCallbacks(ackCheck); main.postDelayed(ackCheck, ACK_MS + 100) }

    private fun open() {
        if (stopped) return
        main.removeCallbacks(retry)
        val s = settings() ?: run { onDown("Not set up: pair with the server", false, null); return }
        val gen = ++generation
        socket?.cancel()
        val req = Request.Builder().url(s.url).header("Authorization", s.authHeader)
            .apply { s.phoneKeyHeader?.let { (k, v) -> header(k, v) } }.build()
        socket = http.newWebSocket(req, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                webSocket.send(Protocol.hello(since(), log()))
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                val f = Protocol.parse(text)
                main.post {
                    if (gen != generation) return@post
                    unechoed.received(text)          // before the parse check: "ack" is not a frame the screen uses
                    if (f == null) return@post
                    if (f is Protocol.Frame.Ready && !isUp) {
                        isUp = true; backoff.reset(); onUp()
                        // What the hub never acked goes again, to the session it was spoken to (it runs an id once).
                        val again = unechoed.toResend()
                        for (w in again) socket?.send(w)
                        if (again.isNotEmpty()) armAckCheck()
                    }
                    onFrame(f)
                }
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                val refusedNow = dev.crittercodes.goblinworks.voice.core.LinkState.refused(response?.code)
                down(gen, if (refusedNow) "The hub refused this phone's key (${response?.code})" else (t.message ?: "connection failed"), refusedNow)
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                down(gen, reason.ifBlank { "closed ($code)" })
            }
        })
    }

    private fun down(gen: Int, reason: String, refusedNow: Boolean = false) {
        main.post { downOnMain(gen, reason, refusedNow) }
    }

    private fun downOnMain(gen: Int, reason: String, refusedNow: Boolean) {
        if (gen != generation) return
        isUp = false
        socket = null
        if (stopped) return
        if (refusedNow) { refused = true; main.removeCallbacks(retry); onDown(reason, true, null); return }
        val delay = Redial.retryMs(inCall(), backoff)
        onDown(reason, false, delay)
        main.postDelayed(retry, delay)
    }
}
