package dev.crittercodes.goblinworks.voice.core

import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.TimeUnit

/**
 * The questions board over HTTP (S1d): the hub's /projects and /projects/<p>/questions|answers routes, with the
 * paired key as the owner's Bearer token. Blocking: call it off the main thread. Every failure comes back as a
 * [Problem] said plainly for the owner — the hub down, its store not serving (503), the key refused (401) — never thrown.
 */
class BoardClient(private val server: ServerSettings, private val http: OkHttpClient = DEFAULT) {
    sealed interface Reply<out T> {
        data class Ok<T>(val value: T) : Reply<T>
        data class Failed(val problem: Problem) : Reply<Nothing>
    }

    /** MAYBE_SAVED: a save was sent but its reply was lost — it may be on the hub; look before sending it again. */
    enum class Kind { UNREACHABLE, KEY_REFUSED, NOT_SERVING, NO_BOARD, REFUSED, HUB_FAILED, MAYBE_SAVED,
        /** The project keeps no questions register on main (a 404 on its board): a calm "no board here", never an error. */
        NO_REGISTER,
        /** The hub keeps no event history yet (a 404 on /events, DECISIONS 82): the world goes on with snapshots alone. */
        NO_EVENTS }
    data class Problem(val kind: Kind, val message: String)

    fun projects(): Reply<List<Board.Project>> = call(url("projects"), null, projectsList = true) { Board.parseProjects(it) }
    fun board(project: String): Reply<Board.View> = call(url("projects", project, "questions"), null, boardRead = true) { Board.parseView(it)?.copy(project = project, hub = server.httpBase) }
    /** The runner's requests in [project] (DECISIONS 77: the Inbox and Project › Requests). */
    fun requests(project: String): Reply<List<Requests.Request>> = call(url("projects", project, "requests"), null) { Requests.parse(it) }
    /** Ship (DECISIONS 80): the project's open pull requests with their verdicts. */
    fun ship(project: String): Reply<List<Ship.Pull>> = call(url("projects", project, "ship"), null) { Ship.parse(it) }
    /** Merge (the phone's own key): refused by the hub when not safe, unless [anyway]. */
    fun merge(project: String, number: Int, anyway: Boolean): Reply<Boolean> =
        call(url("projects", project, "ship", number.toString(), "merge"), Ship.mergeBody(anyway), save = true) { JSONObject(it).optBoolean("merged").takeIf { m -> m } }
    fun close(project: String, number: Int, reason: String): Reply<Boolean> =
        call(url("projects", project, "ship", number.toString(), "close"), Ship.closeBody(reason), save = true) { JSONObject(it).optBoolean("closed").takeIf { c -> c } }
    fun question(project: String, id: String): Reply<Board.Question> = call(url("projects", project, "questions", id), null) { Board.parseOneQuestion(it) }
    fun answer(project: String, id: String, stance: String, words: String): Reply<Board.Answer> =
        call(url("projects", project, "questions", id, "answers"), Board.answerBody(stance, words), save = true) { Board.parseOneAnswer(it) }
    fun takeBack(project: String, answerId: String): Reply<Board.Answer> =
        call(url("projects", project, "answers", answerId, "take-back"), "{}") { Board.parseOneAnswer(it) }

    /** The hub's event history after [since] (an id, or an ISO time with its zone), oldest first (DECISIONS 82). */
    /** GET /events: after [since] (an id); with no since, the latest [limit] (limit 1: the hub's newest id, to start from). */
    fun events(since: String?, limit: Int = 100): Reply<Village.EventPage> =
        call(url("events")?.newBuilder()?.apply { if (since != null) addQueryParameter("since", since) }?.addQueryParameter("limit", limit.toString())?.build(), null,
            eventsRead = true) { Village.parseEvents(it) }

    private fun url(vararg parts: String): HttpUrl? {
        val base = server.httpBase.toHttpUrlOrNull() ?: return null
        return base.newBuilder().apply { for (p in parts) addPathSegment(p) }.build()
    }

    private fun <T> call(url: HttpUrl?, post: String?, projectsList: Boolean = false, save: Boolean = false, boardRead: Boolean = false,
                         eventsRead: Boolean = false, parse: (String) -> T?): Reply<T> {
        url ?: return Reply.Failed(Problem(Kind.UNREACHABLE, "The hub's address is not a valid one: pair again (Settings, Server)."))
        val req = Request.Builder().url(url).header("Authorization", server.authHeader)
            .apply { server.phoneKeyHeader?.let { (k, v) -> header(k, v) } }
            .apply { if (post != null) post(post.toRequestBody(JSON)) }.build()
        return try {
            http.newCall(req).execute().use { res ->
                val text = res.body?.string().orEmpty()
                if (res.isSuccessful) parse(text)?.let { Reply.Ok(it) }
                    // a save the hub took (2xx) whose answer can't be read: it is very likely on the hub — never "not saved"
                    ?: Reply.Failed(if (save) Problem(Kind.MAYBE_SAVED, "It may have been saved: the hub took it, but its answer could not be read. Check the list before sending again.")
                                    else Problem(Kind.HUB_FAILED, "The hub's answer could not be read. Is the hub up to date?"))
                // a 5xx on a save: the hub, or a proxy before it, may have kept it before failing
                else if (save && res.code >= 500) Reply.Failed(Problem(Kind.MAYBE_SAVED, "It may have been saved: the hub answered with a failure (${problem(res.code, text).message}). Check the list before sending again."))
                else Reply.Failed(problem(res.code, text, projectsList, boardRead, eventsRead))
            }
        } catch (e: IOException) {
            // a save that never connected was not sent; one that connected and lost its reply may be on the hub
            if (save && !notSent(e)) Reply.Failed(Problem(Kind.MAYBE_SAVED, "It may have been saved: the hub's reply was lost (${e.message ?: "no reply"}). Check the list before sending again."))
            else Reply.Failed(Problem(Kind.UNREACHABLE, "Can't reach the hub (${e.message ?: "no connection"}). Check the phone is online and on the hub's network, then try again."))
        } catch (e: Exception) {
            if (save) Reply.Failed(Problem(Kind.MAYBE_SAVED, "It may have been saved: something failed after sending (${e.message ?: e.javaClass.simpleName}). Check the list before sending again."))
            else Reply.Failed(Problem(Kind.HUB_FAILED, "Reading the board failed (${e.message ?: e.javaClass.simpleName}). Try again."))
        }
    }

    companion object {
        /** Failures before anything reached the hub. */
        private fun notSent(e: IOException): Boolean =
            e is java.net.ConnectException || e is java.net.UnknownHostException || e is java.net.NoRouteToHostException ||
                e is javax.net.ssl.SSLHandshakeException

        private val JSON = "application/json".toMediaType()
        private val DEFAULT = OkHttpClient.Builder().connectTimeout(10, TimeUnit.SECONDS).callTimeout(30, TimeUnit.SECONDS).build()

        /** A refusal from the hub, said plainly. `projectsList`: a 404 there means the hub has no board at all. */
        fun problem(code: Int, body: String, projectsList: Boolean = false, boardRead: Boolean = false, eventsRead: Boolean = false): Problem {
            val said = try { JSONObject(body).optString("error").trim().ifEmpty { null } } catch (_: Exception) { null }
            return when {
                code == 401 -> Problem(Kind.KEY_REFUSED, "The hub refused this phone's key. Pair again (Settings, Server) with the hub's current key.")
                code == 503 -> Problem(Kind.NOT_SERVING, "The hub can't serve the board right now" + (said?.let { ": $it" } ?: ".") + " Try again in a minute.")
                code == 404 && boardRead -> Problem(Kind.NO_REGISTER, said ?: "This project keeps no questions board.")
                code == 404 && eventsRead -> Problem(Kind.NO_EVENTS, "This hub keeps no event history yet.")
                code == 404 && projectsList -> Problem(Kind.NO_BOARD, "This hub has no questions board: the dev team piece is not installed there, or the hub has not been restarted since it was updated.")
                code >= 500 -> Problem(Kind.HUB_FAILED, said ?: "The hub failed (HTTP $code).")
                else -> Problem(Kind.REFUSED, said ?: "The hub said no (HTTP $code).")
            }
        }
    }
}
