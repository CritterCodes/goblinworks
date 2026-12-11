package dev.crittercodes.goblinworks.voice.core

import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.File
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

/**
 * The app's own network path (OkHttp, the Bearer header, Protocol) against a running voice server and its live
 * Claude Code session. Skipped unless GOBLIN_VOICE_LIVE_ENV names the repo's .env (the token is read from it here,
 * never passed on a command line):
 *   GOBLIN_VOICE_LIVE_ENV=$HOME/goblinworks/.env GOBLIN_VOICE_LIVE_URL=ws://127.0.0.1:8790/ws ./gradlew :app:testDebugUnitTest
 */
class LiveServerTest {
    private fun token(): String? {
        val path = System.getenv("GOBLIN_VOICE_LIVE_ENV") ?: return null
        return File(path).readLines().firstNotNullOfOrNull { Regex("^GOBLIN_VOICE_TOKEN=(.+)$").find(it)?.groupValues?.get(1)?.trim('"') }
    }

    @Test fun `say reaches the live session and the reply comes back`() {
        val token = token()
        assumeTrue("set GOBLIN_VOICE_LIVE_ENV to run", token != null)
        val url = System.getenv("GOBLIN_VOICE_LIVE_URL") ?: "ws://127.0.0.1:8790/ws"
        val settings = (Pairing.check(url, token!!) as Pairing.Result.Ok).settings
        val frames = LinkedBlockingQueue<Protocol.Frame>()
        val ws = OkHttpClient().newWebSocket(
            Request.Builder().url(settings.url).header("Authorization", settings.authHeader).build(),
            object : WebSocketListener() {
                override fun onOpen(webSocket: WebSocket, response: Response) { webSocket.send(Protocol.hello(Long.MAX_VALUE / 2)) }
                override fun onMessage(webSocket: WebSocket, text: String) { Protocol.parse(text)?.let { frames.add(it) } }
            },
        )
        val ready = frames.poll(15, TimeUnit.SECONDS)
        assertTrue("expected ready, got $ready", ready is Protocol.Frame.Ready)
        val id = "android-live-${System.currentTimeMillis()}"
        ws.send(Protocol.say(id, "This is the Android app's network code testing the voice server. Reply with the single word: received."))
        var reply: Protocol.Message? = null
        val deadline = System.currentTimeMillis() + 180_000
        while (reply == null && System.currentTimeMillis() < deadline) {
            val f = frames.poll(5, TimeUnit.SECONDS) ?: continue
            if (f is Protocol.Frame.Msg && f.message.fromClaude && f.message.replyTo == id) reply = f.message
        }
        ws.close(1000, "done")
        assertNotNull("no reply within 3 minutes", reply)
        assertEquals("claude", reply!!.from)
        assertTrue(reply.speak.isNotBlank())
        println("LIVE REPLY speak=${reply.speak} text=${reply.text}")
    }

    @Test fun `a wrong token is refused`() {
        assumeTrue("set GOBLIN_VOICE_LIVE_ENV to run", token() != null)
        val url = System.getenv("GOBLIN_VOICE_LIVE_URL") ?: "ws://127.0.0.1:8790/ws"
        val code = LinkedBlockingQueue<Int>()
        OkHttpClient().newWebSocket(
            Request.Builder().url(url).header("Authorization", "Bearer " + "0".repeat(64)).build(),
            object : WebSocketListener() {
                override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { code.add(response?.code ?: -1) }
                override fun onOpen(webSocket: WebSocket, response: Response) { code.add(response.code) }
            },
        )
        assertEquals(401, code.poll(15, TimeUnit.SECONDS))
    }
}
