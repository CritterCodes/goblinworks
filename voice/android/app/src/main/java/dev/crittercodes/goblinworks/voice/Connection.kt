package dev.crittercodes.goblinworks.voice

import android.os.Handler
import android.os.Looper
import dev.crittercodes.goblinworks.voice.core.Backoff
import dev.crittercodes.goblinworks.voice.core.Protocol
import dev.crittercodes.goblinworks.voice.core.ServerSettings
import dev.crittercodes.goblinworks.voice.core.Unechoed
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.util.concurrent.TimeUnit

/**
 * The light connection to the server: one WebSocket, a ping a minute, reconnects with back-off.
 * All callbacks arrive on the main thread.
 */
class Connection(
    private val settings: () -> ServerSettings?,
    private val since: () -> Long,
    /** The hub's message log the app last heard of (null: none yet). */
    private val log: () -> String? = { null },
    private val onFrame: (Protocol.Frame) -> Unit,
    private val onUp: () -> Unit,
    private val onDown: (String) -> Unit,
) {
    private val main = Handler(Looper.getMainLooper())
    private val http = OkHttpClient.Builder()
        .pingInterval(60, TimeUnit.SECONDS)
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

    fun start() { stopped = false; open() }

    fun stop() {
        stopped = true
        main.removeCallbacks(retry)
        generation++
        socket?.close(1000, "bye")
        socket = null
        isUp = false
    }

    /** The network came back, or the owner tapped while offline: try now instead of waiting out the back-off. */
    fun kick() {
        if (stopped || isUp) return
        main.removeCallbacks(retry)
        backoff.reset()
        open()
    }

    /** His words and commands not yet acked by the hub: sent again after a reconnect (item 11, review 1). */
    private val unechoed = Unechoed()

    fun send(text: String): Boolean = (isUp && socket?.send(text) == true).also { if (it) unechoed.sent(text) }

    private fun open() {
        if (stopped) return
        main.removeCallbacks(retry)
        val s = settings() ?: run { onDown("Not set up: pair with the server"); return }
        val gen = ++generation
        socket?.cancel()
        val req = Request.Builder().url(s.url).header("Authorization", s.authHeader).build()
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
                        for (w in unechoed.toResend()) socket?.send(w)
                    }
                    onFrame(f)
                }
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                down(gen, if (response?.code == 401) "The server refused the token" else (t.message ?: "connection failed"))
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                down(gen, reason.ifBlank { "closed ($code)" })
            }
        })
    }

    private fun down(gen: Int, reason: String) {
        main.post { downOnMain(gen, reason) }
    }

    private fun downOnMain(gen: Int, reason: String) {
        if (gen != generation) return
        isUp = false
        socket = null
        if (stopped) return
        val delay = backoff.next()
        onDown("$reason · retry in ${delay / 1000} s")
        main.postDelayed(retry, delay)
    }
}
