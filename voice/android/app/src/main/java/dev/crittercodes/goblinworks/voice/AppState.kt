package dev.crittercodes.goblinworks.voice

import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.runtime.snapshots.SnapshotStateList
import dev.crittercodes.goblinworks.voice.core.Protocol

/** Claude's last answer in a session, for its card and its notification. */
data class Answer(val seq: Long, val speak: String, val text: String, val ts: String, val heard: Boolean)

/**
 * What the screen shows. The conversations themselves live in the Claude app (Remote Control); this app manages the
 * sessions and the voice. Written by VoiceService on the main thread, read by Compose.
 */
object AppState {
    val sessions = mutableStateListOf<Protocol.Session>()
    /** Bolin's proposals waiting for the owner's OK (DECISIONS 66), from the hub's proposals frame. */
    val proposals = mutableStateListOf<Protocol.Proposal>()
    val active = mutableStateOf<String?>(null)
    /** The project he picked in the switcher (DECISIONS 77); null = the active session's (ProjectHome.current). */
    val pickedProject = mutableStateOf<dev.crittercodes.goblinworks.voice.core.ProjectHome.Picked?>(null)
    /** The Desk's section shown (DECISIONS 78): "needs" (Desk.NEEDS, first), or a project section ("dashboard", "questions", …: MainActivity.projectSections). */
    val projectSection = mutableStateOf(dev.crittercodes.goblinworks.voice.core.Desk.FIRST)
    /**
     * What he typed and didn't send, by session (Bolin's under his name) and by question (core/Drafts.kt): the boxes read
     * and write it directly; saved on the phone (Settings.drafts) so it outlives the app.
     */
    val drafts = mutableStateMapOf<String, String>()
    /** The chat's search, open with its words, by session: kept while the sheet is closed. */
    val chatSearch = mutableStateMapOf<String, String>()
    /** The Inbox (DECISIONS 77): each hub project's board and requests, read for it; the project chip picked (null: all). */
    val inboxBoards = mutableStateMapOf<String, dev.crittercodes.goblinworks.voice.core.Board.View>()
    val requests = mutableStateMapOf<String, List<dev.crittercodes.goblinworks.voice.core.Requests.Request>>()
    /** Why a project's requests couldn't be read, by hub project name. */
    val requestsProblem = mutableStateMapOf<String, String>()
    val inboxFilter = mutableStateOf<String?>(null)
    /** The hub's side of the Inbox: a read under way, and why the last one failed (shown with Try again), or null. */
    val inboxLoading = mutableStateOf(false)
    val inboxProblem = mutableStateOf<String?>(null)
    /** When this phone first saw each inbox item (ms by key): the order of items with no time of their own. Not observed. */
    var inboxSeen: Map<String, Long> = emptyMap()
    val lastAnswered = mutableStateOf<String?>(null)
    val answers = mutableStateMapOf<String, Answer>()
    val projects = mutableStateListOf<Protocol.Project>()
    /** A new project or import on its way (the hub answers projectReady or an error). */
    val projectBusy = mutableStateOf(false)
    /** The dashboard's project facts, by folder. */
    val projectInfo = mutableStateMapOf<String, Protocol.Frame.ProjectInfo>()
    val projectReady = mutableStateOf<Protocol.Frame.ProjectReady?>(null)
    /** The village as the world (DECISIONS 83): wanted (Settings › World), and whether it failed to start on this phone. */
    val villageOn = mutableStateOf(true)
    val villageFailed = mutableStateOf(false)
    /** Claude usage per account, from the hub (2026-12-11); null or not available: the dashboard's card is hidden. */
    val usage = mutableStateOf<Protocol.Frame.Usage?>(null)
    /** The chat on screen (the hub's list: the active session's, or the one he reads) and whose it is. */
    val history = mutableStateListOf<Protocol.HistoryItem>()
    val historyOf = mutableStateOf<String?>(null)
    val historyLoading = mutableStateOf(false)
    /** Older items remain on the hub ("load earlier"); one such page is on its way. */
    val historyMore = mutableStateOf(false)
    val historyEarlierLoading = mutableStateOf(false)
    /** What the chat's search found, for which query, and whether an answer is on its way. */
    val searchResults = mutableStateListOf<Protocol.SearchHit>()
    val searchQuery = mutableStateOf("")
    /** Another session's chat opened from a search result, for reading only: the voice stays with the active one. */
    val viewing = mutableStateOf<String?>(null)
    val searching = mutableStateOf(false)
    /** A search result to show: the chat scrolls to it once its item is loaded. */
    val jumpTo = mutableStateOf<Protocol.SearchHit?>(null)
    /** A session asked for and not in the list yet: the chat says "Starting <name>…" instead of the old one. */
    val starting = mutableStateOf<String?>(null)
    /** When words or pictures were last sent from the screen (ms): the Stop button ignores a tap just after. */
    val lastSendMs = androidx.compose.runtime.mutableLongStateOf(0L)
    /** When he started each session from this phone (ms): "Starting session…" for a while, then "not running". */
    val startedAt = mutableStateMapOf<String, Long>()
    /** The microphone permission was refused: the chat offers to ask again. */
    val micDenied = mutableStateOf(false)
    /** The hub has answered "projects" at least once (so an empty list means none, not "still loading"). */
    val projectsLoaded = mutableStateOf(false)
    /** Pictures picked for the next message, not sent yet. */
    val picked = mutableStateListOf<android.net.Uri>()
    /** Pictures picked on Bolin's tab for him, not sent yet (kept apart from Chat's). */
    val pickedChief = mutableStateListOf<android.net.Uri>()
    val conversations = mutableStateListOf<Protocol.Conversation>()
    /** Bolin, the Chief of Staff (DECISIONS 64), from the hub's `chief` frame: null until it names one. */
    val chief = mutableStateOf<Protocol.Chief?>(null)
    /** Bolin's day (DECISIONS 74), today's and newer, newest first: asked for when his "Today" opens, grown as entries come. */
    val chiefDay = mutableStateListOf<Protocol.DayEntry>()
    /** His status for the Mind view (DECISIONS 95), from the hub's `chiefMind` frame: null until one came. */
    val chiefMind = mutableStateOf<Protocol.Mind?>(null)
    /** What his tab shows: "chat", "today" (his day), "briefs" (DECISIONS 76) or "projects" (his feeds, DECISIONS 87). */
    val chiefView = mutableStateOf("chat")
    /** Bolin's briefs (DECISIONS 76), newest first: asked for at each connect, grown as he sends them. */
    val briefs = mutableStateListOf<Protocol.Brief>()
    /** His project feeds (DECISIONS 87), by title: the whole list after each connect, then each change. */
    val chiefFeeds = mutableStateListOf<dev.crittercodes.goblinworks.voice.core.ChiefFeeds.Feed>()
    /** Assets review (request 36): the sets the hub keeps (the Desk's chips, by their titles), from its `assetSets` frame. */
    val assetSets = mutableStateListOf<dev.crittercodes.goblinworks.voice.core.AssetsReview.SetInfo>()
    /** A feed to scroll to when his Projects view opens (tapped in the switcher), or null. */
    val feedShown = mutableStateOf<String?>(null)
    /** The brief open in full on his tab, by id, or null. */
    val briefOpen = mutableStateOf<String?>(null)
    /** Where the open brief was opened from ("today": its card; back returns there), or null (the list). */
    val briefFrom = mutableStateOf<String?>(null)
    /** His tab is on screen: the chat list loaded is his, and words typed there go to him. */
    val chiefShown = mutableStateOf(false)
    /** He said something since his tab was last seen (spoken or not): the dot on the goblin. */
    val chiefUnseen = mutableStateOf(false)
    /** His tab should open (a notification of his tapped before the hub named him): MainActivity goes there. */
    val openChief = mutableStateOf(false)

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

    /** "system", "light" or "dark": read by the theme, changed from the switcher's footer. */
    val themeMode = mutableStateOf("system")

    val status = mutableStateOf("Not started")
    /** The connection's own state (IDEAS 10): null until the service has one. Its last reason, for Settings. */
    val link = mutableStateOf<dev.crittercodes.goblinworks.voice.core.LinkState.Link?>(null)
    val linkDetail = mutableStateOf<String?>(null)
    /** Settings' line for the hub ("Hub connected", "Hub unreachable · retry in 8 s", …). */
    val hubLine = mutableStateOf("Not started")
    /** Glasses (or a Bluetooth headset) connected for audio. */
    val glasses = mutableStateOf(false)
    val connected = mutableStateOf(false)
    val listening = mutableStateOf(false)
    /** What is (or was last) read aloud, where it is, and "speaking" / "paused" / "done". */
    val playing = mutableStateOf<dev.crittercodes.goblinworks.voice.core.Playback?>(null)
    val playingAt = androidx.compose.runtime.mutableIntStateOf(0)
    val playState = mutableStateOf("done")
    /** Conversation mode (like a phone call) is on. */
    val conversation = mutableStateOf(false)
    /** Quiet mode (do-not-disturb, DECISIONS 56) is on, and how many answers wait to be heard. */
    val quiet = mutableStateOf(false)
    val held = androidx.compose.runtime.mutableIntStateOf(0)
    /** A session to open, from an answer's notification, waiting for the service and the hub (a cold start). */
    val pendingSession = mutableStateOf<String?>(null)
    val speaking = mutableStateOf(false)
    val running = mutableStateOf(false)
    val update = mutableStateOf("")
    /** Android's "update this app?" screen, waiting: the app opens it as soon as it is on screen. */
    val pendingInstall = mutableStateOf<android.content.Intent?>(null)
    val error = mutableStateOf<String?>(null)
    /** Ship (DECISIONS 80): open pull requests by hub project, and why one project's couldn't be read. */
    val pulls = androidx.compose.runtime.mutableStateMapOf<String, List<dev.crittercodes.goblinworks.voice.core.Ship.Pull>>()
    val pullsProblem = androidx.compose.runtime.mutableStateMapOf<String, String>()
    /** Pull requests with a Merge or Close on its way ("project#n"). */
    val shipBusy = androidx.compose.runtime.mutableStateListOf<String>()
    /** Whether this connection carries the phone's own key (DECISIONS 80); null while not connected. */
    val keyState = mutableStateOf<dev.crittercodes.goblinworks.voice.core.Protocol.Frame.KeyState?>(null)

    /** Every message seen, by number, so an answer can be replayed after "go there". */
    val bySeq = HashMap<Long, Protocol.Message>()
    /** Bumped on every message, so the chat redraws (bySeq itself is not observable). */
    val tick = androidx.compose.runtime.mutableIntStateOf(0)

    fun markHeard(seq: Long) {
        val e = answers.entries.firstOrNull { it.value.seq == seq } ?: return
        answers[e.key] = e.value.copy(heard = true)
    }

    /** Bolin has said something not seen yet: the dot on the goblin in the bottom bar. */
    fun chiefUnread(): Boolean = chief.value != null && chiefUnseen.value

    /** He went to the session, or its chat is on screen: its last answer counts as seen (no badge when he leaves). */
    fun markSessionHeard(session: String?) {
        val a = answers[session ?: return] ?: return
        if (!a.heard) answers[session] = a.copy(heard = true)
    }
}

/**
 * A screen list's contents replaced in one step (2026-12-11): never seen empty or half-filled in between. Main thread only
 * (the hub's frames are posted there, `Connection.kt`).
 */
fun <T> SnapshotStateList<T>.replaceWith(items: List<T>) = Snapshot.withMutableSnapshot { clear(); addAll(items) }
