package dev.crittercodes.goblinworks.voice.core

import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** S1d: the board over HTTP — the paths, the owner's key, and the hub down / 503 / 401 said plainly. */
class BoardClientTest {
    private lateinit var hub: MockWebServer
    private val key = "k".repeat(40)

    @Before fun up() { hub = MockWebServer(); hub.start() }
    @After fun down() { runCatching { hub.shutdown() } }

    private fun client() = BoardClient(ServerSettings("ws://127.0.0.1:${hub.port}/ws", key))
    private fun <T> ok(r: BoardClient.Reply<T>): T { assertTrue("$r", r is BoardClient.Reply.Ok); return (r as BoardClient.Reply.Ok).value }
    private fun failed(r: BoardClient.Reply<*>): BoardClient.Problem { assertTrue("$r", r is BoardClient.Reply.Failed); return (r as BoardClient.Reply.Failed).problem }

    @Test fun `the project list and a board, with the key as a Bearer token`() {
        hub.enqueue(MockResponse().setBody("""{"projects":[{"name":"demo","board":true}]}"""))
        hub.enqueue(MockResponse().setBody("""{"questions":[{"id":"Q1","state":"open","title":"Which licence?","answers":[]}],"closed":0}"""))
        assertEquals(listOf(Board.Project("demo", true)), ok(client().projects()))
        val view = ok(client().board("demo"))
        assertEquals("Q1", view.open.single().id)
        assertEquals("demo", view.project)   // the board knows whose it is (final check of review 5)
        assertEquals(ServerSettings("ws://127.0.0.1:${hub.port}/ws", key).httpBase, view.hub)   // and which hub it came from
        val a = hub.takeRequest(); val b = hub.takeRequest()
        assertEquals("/projects", a.path); assertEquals("Bearer $key", a.getHeader("Authorization")); assertEquals("GET", a.method)
        assertEquals("/projects/demo/questions", b.path)
    }

    @Test fun `answering posts the stance and words - taking back posts to the answer`() {
        hub.enqueue(MockResponse().setResponseCode(201).setBody("""{"answer":{"id":"ans_aaaaaaaaaaaa","question":"Q1","stance":"note","words":"Later","recorded":false,"yours":true}}"""))
        hub.enqueue(MockResponse().setBody("""{"answer":{"id":"ans_aaaaaaaaaaaa","question":"Q1","stance":"note","words":"Later","recorded":false,"yours":true}}"""))
        assertEquals("Later", ok(client().answer("demo", "Q1", "note", " Later ")).words)
        ok(client().takeBack("demo", "ans_aaaaaaaaaaaa"))
        val a = hub.takeRequest()
        assertEquals("POST", a.method); assertEquals("/projects/demo/questions/Q1/answers", a.path)
        val body = JSONObject(a.body.readUtf8())
        assertEquals("note", body.getString("stance")); assertEquals("Later", body.getString("words")); assertEquals("phone", body.getString("via"))
        val b = hub.takeRequest()
        assertEquals("POST", b.method); assertEquals("/projects/demo/answers/ans_aaaaaaaaaaaa/take-back", b.path)
    }

    @Test fun `401 - the key refused, said plainly`() {
        hub.enqueue(MockResponse().setResponseCode(401).setBody("""{"error":"A token: Authorization: Bearer <token>."}"""))
        val p = failed(client().board("demo"))
        assertEquals(BoardClient.Kind.KEY_REFUSED, p.kind); assertTrue(p.message, p.message.contains("Pair again"))
    }

    @Test fun `503 - the hub cannot serve, with its reason`() {
        hub.enqueue(MockResponse().setResponseCode(503).setBody("""{"error":"no database"}"""))
        val p = failed(client().board("demo"))
        assertEquals(BoardClient.Kind.NOT_SERVING, p.kind); assertTrue(p.message, p.message.contains("no database"))
    }

    @Test fun `404 on the project list - no board on this hub - elsewhere the hub's own words`() {
        hub.enqueue(MockResponse().setResponseCode(404).setBody("""{"error":"not found"}"""))
        assertEquals(BoardClient.Kind.NO_BOARD, failed(client().projects()).kind)
        hub.enqueue(MockResponse().setResponseCode(409).setBody("""{"error":"It is already written into the docs; a change of mind is a new answer."}"""))
        val p = failed(client().takeBack("demo", "ans_aaaaaaaaaaaa"))
        assertEquals(BoardClient.Kind.REFUSED, p.kind); assertTrue(p.message.startsWith("It is already written"))
    }

    @Test fun `404 on a board - the project keeps no register, a calm state, not a failure`() {
        hub.enqueue(MockResponse().setResponseCode(404).setBody("""{"error":"The project keeps no questions register on main: docs/OPEN-QUESTIONS.md is not there (the docs kit's `docs init` makes one)."}"""))
        val p = failed(client().board("demo"))
        assertEquals(BoardClient.Kind.NO_REGISTER, p.kind); assertTrue(p.message, p.message.contains("docs init"))
    }

    @Test fun `the hub down - unreachable, never thrown`() {
        val port = hub.port; hub.shutdown()
        val p = failed(BoardClient(ServerSettings("ws://127.0.0.1:$port/ws", key)).board("demo"))
        assertEquals(BoardClient.Kind.UNREACHABLE, p.kind); assertTrue(p.message, p.message.startsWith("Can't reach the hub"))
    }

    // ---- review 1 (2026-12-10) ----
    @Test fun `review 1 - a save whose reply never comes may have been saved, never a plain failure`() {
        hub.enqueue(MockResponse().setSocketPolicy(okhttp3.mockwebserver.SocketPolicy.NO_RESPONSE))
        val quick = okhttp3.OkHttpClient.Builder().readTimeout(300, java.util.concurrent.TimeUnit.MILLISECONDS).build()
        val p = failed(BoardClient(ServerSettings("ws://127.0.0.1:${hub.port}/ws", key), quick).answer("demo", "Q1", "answer", "MIT"))
        assertEquals(BoardClient.Kind.MAYBE_SAVED, p.kind); assertTrue(p.message, p.message.contains("may have been saved"))
    }

    @Test fun `review 1 - a save that could not connect was not sent - a read that times out is unreachable`() {
        hub.enqueue(MockResponse().setSocketPolicy(okhttp3.mockwebserver.SocketPolicy.NO_RESPONSE))
        val quick = okhttp3.OkHttpClient.Builder().readTimeout(300, java.util.concurrent.TimeUnit.MILLISECONDS).build()
        assertEquals(BoardClient.Kind.UNREACHABLE, failed(BoardClient(ServerSettings("ws://127.0.0.1:${hub.port}/ws", key), quick).board("demo")).kind)
        val port = hub.port; hub.shutdown()
        assertEquals(BoardClient.Kind.UNREACHABLE, failed(BoardClient(ServerSettings("ws://127.0.0.1:$port/ws", key)).answer("demo", "Q1", "answer", "MIT")).kind)
    }

    @Test fun `review 2 - a 5xx on a save may have saved it, a 5xx on a read is the hub's failure`() {
        for (code in listOf(500, 502, 503, 504)) {
            hub.enqueue(MockResponse().setResponseCode(code).setBody("""{"error":"x"}"""))
            assertEquals("$code", BoardClient.Kind.MAYBE_SAVED, failed(client().answer("demo", "Q1", "answer", "MIT")).kind)
        }
        hub.enqueue(MockResponse().setResponseCode(502))
        assertEquals(BoardClient.Kind.HUB_FAILED, failed(client().board("demo")).kind)
        hub.enqueue(MockResponse().setResponseCode(400).setBody("""{"error":"A stance: answer, agree."}"""))
        assertEquals(BoardClient.Kind.REFUSED, failed(client().answer("demo", "Q1", "answer", "MIT")).kind)   // a refusal saved nothing
    }

    @Test fun `review 1 - any failure inside the call is a problem, never thrown`() {
        val broken = okhttp3.OkHttpClient.Builder().addInterceptor { throw IllegalStateException("boom") }.build()
        val p = failed(BoardClient(ServerSettings("ws://127.0.0.1:${hub.port}/ws", key), broken).board("demo"))
        assertEquals(BoardClient.Kind.HUB_FAILED, p.kind)
    }

    // ---- review 3 (2026-12-10) ----
    @Test fun `review 3 - a save answered 2xx with a body the app cannot read may have been saved`() {
        hub.enqueue(MockResponse().setResponseCode(201).setBody("""{"saved":{"id":"ans_aaaaaaaaaaaa"}}"""))
        assertEquals(BoardClient.Kind.MAYBE_SAVED, failed(client().answer("demo", "Q1", "answer", "MIT")).kind)
        hub.enqueue(MockResponse().setResponseCode(200).setBody("not json"))
        assertEquals(BoardClient.Kind.HUB_FAILED, failed(client().board("demo")).kind)   // a read saved nothing
        assertEquals(2, hub.requestCount)   // and nothing was sent again
    }

    @Test fun `an answer that is not the board's is a problem, not an empty board`() {
        hub.enqueue(MockResponse().setBody("<html>a proxy page</html>"))
        assertEquals(BoardClient.Kind.HUB_FAILED, failed(client().board("demo")).kind)
    }
}
