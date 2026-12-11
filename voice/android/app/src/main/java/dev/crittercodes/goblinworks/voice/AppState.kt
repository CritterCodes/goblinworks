package dev.crittercodes.goblinworks.voice

import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import dev.crittercodes.goblinworks.voice.core.Protocol

/** Claude's last answer in a session, for its card and its notification. */
data class Answer(val seq: Long, val speak: String, val text: String, val ts: String, val heard: Boolean)

/**
 * What the screen shows. The conversations themselves live in the Claude app (Remote Control); this app manages the
 * sessions and the voice. Written by VoiceService on the main thread, read by Compose.
 */
object AppState {
    val sessions = mutableStateListOf<Protocol.Session>()
    val active = mutableStateOf<String?>(null)
    /** The project (folder) the drawer shows; null = the active session's. */
    val selectedProject = mutableStateOf<String?>(null)
    val lastAnswered = mutableStateOf<String?>(null)
    val answers = mutableStateMapOf<String, Answer>()
    val projects = mutableStateListOf<Protocol.Project>()
    /** A new project or import on its way (the hub answers projectReady or an error). */
    val projectBusy = mutableStateOf(false)
    /** The dashboard's project facts, by folder. */
    val projectInfo = mutableStateMapOf<String, Protocol.Frame.ProjectInfo>()
    val projectReady = mutableStateOf<Protocol.Frame.ProjectReady?>(null)
    /** The active session's real conversation (from Claude's transcript) and whose it is. */
    val history = mutableStateListOf<Protocol.HistoryItem>()
    val historyOf = mutableStateOf<String?>(null)
    val historyLoading = mutableStateOf(false)
    /** Pictures picked for the next message, not sent yet. */
    val picked = mutableStateListOf<android.net.Uri>()
    val conversations = mutableStateListOf<Protocol.Conversation>()

    /** The questions board (S1d): the hub's projects, the one shown, its board, and why it can't be shown. */
    val boardProjects = mutableStateListOf<dev.crittercodes.goblinworks.voice.core.Board.Project>()
    val boardProject = mutableStateOf<String?>(null)
    val boardView = mutableStateOf<dev.crittercodes.goblinworks.voice.core.Board.View?>(null)
    val boardProblem = mutableStateOf<dev.crittercodes.goblinworks.voice.core.BoardClient.Problem?>(null)
    val boardLoading = mutableStateOf(false)
    /** The question page on screen ("hub|project/Q<n>"): a save's outcome that comes while he is elsewhere is said aloud in the message line. */
    val questionOnScreen = mutableStateOf<String?>(null)
    /** Saves on their way or judged, by "hub|project/Q<n>": they outlive the activity being made again (S1d reviews 2–3). */
    val saves = mutableStateMapOf<String, dev.crittercodes.goblinworks.voice.core.SaveGuard.Pending>()
    /**
     * Questions ("hub|project/Q<n>") whose last save may have landed and was not found, with what was sent: the next
     * read-back says so, until his answer shows in the list.
     */
    val unsure = mutableStateMapOf<String, dev.crittercodes.goblinworks.voice.core.SaveGuard.Sent>()
    /** For work that must outlive the activity (a save): the process's own main-thread scope. */
    val scope = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.SupervisorJob() + kotlinx.coroutines.Dispatchers.Main)

    /** "system", "light" or "dark": read by the theme, changed from the sidebar's footer. */
    val themeMode = mutableStateOf("system")

    val status = mutableStateOf("Not started")
    val connected = mutableStateOf(false)
    val listening = mutableStateOf(false)
    /** What is (or was last) read aloud, where it is, and "speaking" / "paused" / "done". */
    val playing = mutableStateOf<dev.crittercodes.goblinworks.voice.core.Playback?>(null)
    val playingAt = androidx.compose.runtime.mutableIntStateOf(0)
    val playState = mutableStateOf("done")
    /** Conversation mode (like a phone call) is on. */
    val conversation = mutableStateOf(false)
    val speaking = mutableStateOf(false)
    val running = mutableStateOf(false)
    val update = mutableStateOf("")
    /** Android's "update this app?" screen, waiting: the app opens it as soon as it is on screen. */
    val pendingInstall = mutableStateOf<android.content.Intent?>(null)
    val error = mutableStateOf<String?>(null)

    /** Every message seen, by number, so an answer can be replayed after "go there". */
    val bySeq = HashMap<Long, Protocol.Message>()
    /** Bumped on every message, so the chat redraws (bySeq itself is not observable). */
    val tick = androidx.compose.runtime.mutableIntStateOf(0)

    fun markHeard(seq: Long) {
        val e = answers.entries.firstOrNull { it.value.seq == seq } ?: return
        answers[e.key] = e.value.copy(heard = true)
    }
}
