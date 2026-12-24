package dev.crittercodes.goblinworks.voice

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.togetherWith
import androidx.compose.animation.core.animateFloat
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.awaitVerticalTouchSlopOrCancellation
import androidx.compose.foundation.gestures.verticalDrag
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.foundation.interaction.collectIsDraggedAsState
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.ui.focus.focusRequester
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.ui.platform.LocalContext
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.Logout
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.Storefront
import androidx.compose.material.icons.outlined.NotificationImportant
import androidx.compose.material.icons.outlined.Forum
import androidx.compose.material.icons.outlined.HelpOutline
import androidx.compose.material.icons.outlined.TaskAlt
import androidx.compose.material.icons.outlined.Gavel
import androidx.compose.material.icons.outlined.RecordVoiceOver
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.VolumeOff
import androidx.compose.material.icons.outlined.Build
import androidx.compose.material.icons.outlined.EditNote
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.Code
import androidx.compose.material.icons.outlined.Bolt
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.automirrored.outlined.VolumeUp
import androidx.compose.material.icons.outlined.Replay
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.Pause
import androidx.compose.material.icons.outlined.CallEnd
import androidx.compose.material.icons.outlined.Call
import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.collectLatest
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.shadow
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material.icons.outlined.AddPhotoAlternate
import androidx.compose.material.icons.outlined.ArrowUpward
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.ChatBubbleOutline
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.CreateNewFolder
import androidx.compose.material.icons.outlined.DarkMode
import androidx.compose.material.icons.outlined.BrightnessAuto
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.DoNotDisturbOn
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.FolderOpen
import androidx.compose.material.icons.outlined.GridView
import androidx.compose.material.icons.outlined.Layers
import androidx.compose.material.icons.outlined.LightMode
import androidx.compose.material.icons.outlined.Mic
import androidx.compose.material.icons.outlined.MoreHoriz
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material.icons.outlined.NotificationsOff
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.Speed
import androidx.compose.material.icons.outlined.UnfoldMore
import androidx.compose.material.icons.outlined.KeyboardArrowUp
import androidx.compose.material.icons.outlined.QuestionAnswer
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.WorkOutline
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.BottomSheetDefaults
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.produceState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.ParagraphStyle
import androidx.compose.ui.text.style.TextIndent
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.text.withLink
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.crittercodes.goblinworks.voice.core.ChatText
import dev.crittercodes.goblinworks.voice.core.Briefs
import dev.crittercodes.goblinworks.voice.core.ChiefDay
import dev.crittercodes.goblinworks.voice.core.ChiefMind
import dev.crittercodes.goblinworks.voice.core.ChiefFeeds
import dev.crittercodes.goblinworks.voice.core.NavLayout
import dev.crittercodes.goblinworks.voice.core.Overview
import dev.crittercodes.goblinworks.voice.core.Inbox
import dev.crittercodes.goblinworks.voice.core.ProjectHome
import dev.crittercodes.goblinworks.voice.core.ProjectKey
import dev.crittercodes.goblinworks.voice.core.ProjectRef
import dev.crittercodes.goblinworks.voice.core.Requests
import dev.crittercodes.goblinworks.voice.core.Switcher
import dev.crittercodes.goblinworks.voice.core.Board
import dev.crittercodes.goblinworks.voice.core.BoardClient
import dev.crittercodes.goblinworks.voice.core.Pairing
import dev.crittercodes.goblinworks.voice.core.PhoneKey
import dev.crittercodes.goblinworks.voice.core.Ship
import dev.crittercodes.goblinworks.voice.core.SwipeHint
import dev.crittercodes.goblinworks.voice.core.SaveGuard
import dev.crittercodes.goblinworks.voice.core.Protocol
import dev.crittercodes.goblinworks.voice.core.ServerSettings
import dev.crittercodes.goblinworks.voice.core.Usage
import dev.crittercodes.goblinworks.voice.core.Desk
import dev.crittercodes.goblinworks.voice.core.AssetsReview
import dev.crittercodes.goblinworks.voice.core.Drafts
import dev.crittercodes.goblinworks.voice.core.Home
import dev.crittercodes.goblinworks.voice.core.Workshop
import dev.crittercodes.goblinworks.voice.core.Village
import androidx.compose.material.icons.outlined.Inbox as InboxTray
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.ui.layout.onSizeChanged
import java.time.Duration
import java.time.Instant

/**
 * The app (DECISIONS 78, the world is home): the workshop map ([World], WorldView.kt) is the background; the bar's
 * Chat · [Bolin] · Desk open overlay sheets over it; a swipe up on the bar opens
 * the switcher. Where a new page goes (77's rule, kept): it asks the owner something → an Inbox item (the Desk's "Needs
 * you"); it is about one project → a Desk section ([projectSections]); global and rare → the switcher. Row numbers
 * (S1, C3, K1 …) refer to BARF's checklist (docs/parity/BARF-PARITY.md).
 */
/** Whether the sheet the page is in is open: off while it slides away, so the backs inside it give way (review of 0.28.0). */
private val LocalSheetLive = androidx.compose.runtime.compositionLocalOf { true }

@OptIn(ExperimentalMaterial3Api::class, androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
class MainActivity : ComponentActivity() {
    /**
     * The bottom bar (DECISIONS 78, replacing 77's): Chat · [Bolin] · Desk, each opening its sheet over the world. Bolin,
     * the Chief of Staff, is the raised goblin in the middle (drawn by [NavBar], not as a tab). Keep it to these: new
     * pages go into the Desk ("Needs you" or a section) or the switcher.
     */
    private enum class Tab(val label: String, val icon: ImageVector, val sheet: Home.Sheet) {
        CHAT("Chat", Icons.Outlined.ChatBubbleOutline, Home.Sheet.CHAT),
        BOLIN("Bolin", Icons.Outlined.AutoAwesome, Home.Sheet.BOLIN),
        DESK(Desk.LABEL, Icons.Outlined.InboxTray, Home.Sheet.DESK);
        companion object { fun of(s: Home.Sheet) = entries.first { it.sheet == s } }
    }

    /**
     * A section of the Desk (DECISIONS 77, 78): its chip's label and its page, given the project (ProjectRef: its folder when known, its hub name when the hub keeps it). **A new
     * per-project page is one entry in [projectSections]** — nothing else to change; the chip row shows them in order.
     */
    private class Section(val id: String, val label: String, val content: @Composable ColumnScope.(project: ProjectRef) -> Unit)

    private val projectSections: List<Section> = listOf(
        Section(Desk.DASHBOARD, "Dashboard") { ProjectDashboard(it) },
        // DECISIONS 80: the project's open pull requests, each safe to merge or what it waits on
        Section(Ship.SECTION, "Ship") { ProjectShip(it) },
        Section("questions", "Questions") { ProjectQuestions(it) },
        Section("requests", "Requests") { ProjectRequests(it) },
        Section("sessions", "Sessions") { ProjectSessions(it) },
        Section("decisions", "Decisions") { ProjectDecisions(it) },
    )

    /** What shows: the world alone, or a sheet over it — one of the three ([Main]) or a page opened from one. */
    private sealed interface Page {
        data object World : Page
        data class Main(val tab: Tab) : Page
        data class NewSession(val dir: String) : Page
        data object NewProject : Page
        data object Settings : Page
        /** Claude usage (moved from the Dashboard into the switcher, beside Settings; the owner, 2026-12-13). */
        data object Usage : Page
        /** One question on the board: its detail, its answers, and answering it. */
        data class Question(val project: String, val id: String) : Page
    }

    private lateinit var settings: Settings
    /** App start: the world (DECISIONS 78); a notification's session opens its sheet (handleLink). */
    private val page = mutableStateOf<Page>(Page.World)
    /** The switcher (DECISIONS 77): projects and sessions, new ones, Settings and the toggles. */
    private val switcherOpen = mutableStateOf(false)
    /** The swipe-up tell's pill, this start (core/SwipeHint.kt). */
    private val swipeHint = mutableStateOf(false)
    /** The switcher opened from the bar (swipe or handle): the pill goes, and never shows again. */
    private fun openSwitcherFromBar() {
        switcherOpen.value = true
        swipeHint.value = false
        if (!settings.swipedUp) settings.swipedUp = true
    }
    /** Where back goes from a question: the Desk's Needs you, or its Questions section. */
    private var questionBack = Desk.NEEDS
    /** Where back goes from Settings, a new project or a new session: the sheet (or the world) they were opened over. */
    private var backTo: Page = Page.World
    private val pendingPair = mutableStateOf<ServerSettings?>(null)
    private val pairError = mutableStateOf<String?>(null)

    private val permissions = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { startIfReady() }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        settings = Settings(this)
        AppState.themeMode.value = settings.themeMode
        AppState.villageOn.value = settings.village
        founderName.value = settings.founderName
        // his unsent words come back after the app was closed (a new process: none in memory yet)
        if (AppState.drafts.isEmpty()) AppState.drafts.putAll(settings.drafts)
        // the swipe-up tell's pill, the first few starts (not on a re-creation: a rotation is not a start)
        if (savedInstanceState == null && SwipeHint.show(settings.swipeHintsShown, settings.swipedUp)) {
            settings.swipeHintsShown = settings.swipeHintsShown + 1
            swipeHint.value = true
        }
        // and are written as he types (half a second after he stops), so a closed or killed app keeps them
        lifecycleScope.launch {
            androidx.compose.runtime.snapshotFlow { AppState.drafts.toMap() }.collectLatest { d ->
                kotlinx.coroutines.delay(500); settings.drafts = d
            }
        }
        // a question being answered comes back with its draft when Android makes the activity again
        val qp = savedInstanceState?.getString("questionProject"); val qi = savedInstanceState?.getString("questionId")
        if (qp != null && qi != null) page.value = Page.Question(qp, qi)
        // the sheet that was open comes back when Android makes the activity again (rotation, theme)
        else Home.restore(savedInstanceState?.getString("sheet"))?.let { page.value = Page.Main(Tab.of(it)) }
        // saves not yet applied outlive the process too: his words, the ids before, the outcome (one under way comes
        // back to be judged, never resent); only when this process has none of its own (it is a new one)
        if (AppState.saves.isEmpty()) AppState.saves.putAll(SaveGuard.decode(savedInstanceState?.getString("saves")))
        if (AppState.unsure.isEmpty()) AppState.unsure.putAll(SaveGuard.decodeSent(savedInstanceState?.getString("unsure")))
        // Only a fresh start reads the intent: a rebuild (rotation, theme) has the same, already handled one.
        if (savedInstanceState == null) handleLink(intent)
        CatchUpWorker.schedule(this)
        // the board read again only while the app is in front: on each return to it, then every 15 minutes
        lifecycleScope.launch {
            repeatOnLifecycle(androidx.lifecycle.Lifecycle.State.STARTED) {
                while (true) {
                    if (settings.server != null && !AppState.boardLoading.value) refreshBoard()
                    if (settings.server != null) refreshInbox()
                    kotlinx.coroutines.delay(15 * 60_000L)
                }
            }
        }
        setContent {
            val mode = AppState.themeMode.value
            val themeDark = when (mode) { "light" -> false; "dark" -> true; else -> androidx.compose.foundation.isSystemInDarkTheme() }
            // The system bars' icons follow the app's light/dark choice, not just the phone's; once paired they are light
            // (the always-dark world is behind every sheet, DECISIONS 78; review of 0.28.0).
            val dark = Home.lightBars(paired = settings.server != null || pendingPair.value != null, themeDark = themeDark)
            LaunchedEffect(dark) {
                val t = android.graphics.Color.TRANSPARENT
                enableEdgeToEdge(
                    statusBarStyle = if (dark) androidx.activity.SystemBarStyle.dark(t) else androidx.activity.SystemBarStyle.light(t, t),
                    navigationBarStyle = if (dark) androidx.activity.SystemBarStyle.dark(t) else androidx.activity.SystemBarStyle.light(t, t),
                )
            }
            GoblinTheme(mode) { App() }
        }
        askPermissions()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        (page.value as? Page.Question)?.let { outState.putString("questionProject", it.project); outState.putString("questionId", it.id) }
        (page.value as? Page.Main)?.let { outState.putString("sheet", it.tab.sheet.name) }
        if (AppState.saves.isNotEmpty()) outState.putString("saves", SaveGuard.encode(AppState.saves.toMap()))
        if (AppState.unsure.isNotEmpty()) outState.putString("unsure", SaveGuard.encodeSent(AppState.unsure.toMap()))
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleLink(intent)
    }

    private fun handleLink(intent: Intent?) {
        // An answer's notification: open Goblinworks on that session (DECISIONS 56). Once only: never again from
        // recents (the old intent comes back), and on a cold start once the service and hub are up.
        val fromHistory = intent != null && intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0
        intent?.getStringExtra(Notifications.EXTRA_SESSION)?.let { s ->
            intent.removeExtra(Notifications.EXTRA_SESSION)
            if (!fromHistory) {
                // Bolin's answer: his tab (he is never the active session). Before the hub has named him (a cold start), the
                // name it last gave; failing that, kept as pending: his chief frame opens his tab (VoiceService).
                val sheet = Home.start(s, AppState.chief.value?.name ?: settings.chiefName)
                if (sheet != Home.Sheet.BOLIN) {
                    AppState.pendingSession.value = s
                    VoiceService.instance?.openPendingSession()
                }
                sheet?.let { goTab(Tab.of(it)) }
            }
        }
        // Pair (the hub refused this phone's key): Settings, where a new QR code or key goes in.
        if (intent?.getStringExtra(Notifications.EXTRA_OPEN) == "settings") {
            intent.removeExtra(Notifications.EXTRA_OPEN)
            if (!fromHistory) go(Page.Settings)
        }
        // Bolin's proposal (DECISIONS 66): the Desk's Needs you (the Inbox of 77, DECISIONS 78), with its Approve / Deny.
        if (intent?.getStringExtra(Notifications.EXTRA_OPEN) == "waiting") {
            intent.removeExtra(Notifications.EXTRA_OPEN)
            if (!fromHistory) { AppState.projectSection.value = Desk.NEEDS; goTab(Tab.DESK) }
        }
        val data = intent?.data?.toString() ?: return
        when (val r = Pairing.parseLink(data)) {
            is Pairing.Result.Ok -> pendingPair.value = r.settings
            is Pairing.Result.Bad -> pairError.value = r.reason
        }
    }

    private fun askPermissions() {
        val want = listOf(Manifest.permission.RECORD_AUDIO, Manifest.permission.POST_NOTIFICATIONS, Manifest.permission.BLUETOOTH_CONNECT)
            .filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
        if (want.isEmpty()) startIfReady() else permissions.launch(want.toTypedArray())
    }

    /** On screen (between onResume and onPause): an answer in the open chat counts as seen. */
    private val resumed = mutableStateOf(false)

    override fun onResume() {
        super.onResume()
        resumed.value = true
        // Into view: try the hub at once instead of waiting out the back-off (not a key it refused).
        service?.kickNow()
        // Back from the app's settings page with the microphone allowed: start.
        if (AppState.micDenied.value && checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) startIfReady()
    }

    override fun onPause() { resumed.value = false; settings.drafts = AppState.drafts.toMap(); super.onPause() }

    /** The microphone was refused: ask again, or (Android won't ask twice) open this app's settings page. */
    private fun askMicAgain() {
        if (shouldShowRequestPermissionRationale(Manifest.permission.RECORD_AUDIO)) permissions.launch(arrayOf(Manifest.permission.RECORD_AUDIO))
        else runCatching { startActivity(Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null))) }
    }

    private fun startIfReady() {
        val micOk = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        AppState.micDenied.value = !micOk
        if (!micOk) {
            AppState.status.value = "The microphone permission is needed"
            return
        }
        if (settings.server == null) { AppState.status.value = "Not connected to a server yet"; return }
        if (VoiceService.instance == null) VoiceService.start(this)
    }

    private fun restartService() {
        stopService(Intent(this, VoiceService::class.java))
        window.decorView.postDelayed({ startIfReady() }, 500)
    }

    private fun openInClaude(url: String) = runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
    private fun openLink(url: String) = runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }

    private val service get() = VoiceService.instance
    private fun go(p: Page) {
        val cur = page.value
        // Settings, a new project or session: back returns to the sheet (or the world, or the question) they were opened over
        if ((p is Page.Settings || p is Page.Usage || p is Page.NewProject || p is Page.NewSession) && (cur is Page.Main || cur is Page.World || cur is Page.Question)) backTo = cur
        page.value = p; switcherOpen.value = false
    }
    private fun goTab(t: Tab) = go(Page.Main(t))
    /** Back to the world: every sheet closed (DECISIONS 78). */
    private fun closeSheet() = go(Page.World)

    /** The sheet a page belongs to, for the bar's lit tab: a question is the Desk's; Settings and the new pages none. */
    private fun openTab(p: Page): Tab? = when (p) {
        is Page.Main -> p.tab
        is Page.Question -> Tab.DESK
        else -> null
    }

    /** A tab (or Bolin) tapped on the bar: its sheet; the open one's again: the world (Home.tap). Ops (the Desk) opens on its Dashboard. */
    private fun toggle(t: Tab) {
        val next = Home.tap(openTab(page.value)?.sheet, t.sheet) ?: return closeSheet()
        if (next == Home.Sheet.DESK) AppState.projectSection.value = Desk.sectionOnOpen()
        goTab(Tab.of(next))
    }

    /** A tap in the world (World's onPick): a session is selected and Chat opens, Bolin his sheet, a room its project's Desk. */
    private fun pick(p: Workshop.Pick) {
        when (p) {
            is Workshop.Pick.Session -> openSession(p.name)
            Workshop.Pick.Chief -> goTab(Tab.of(Home.opens(p)))
            is Workshop.Pick.Room -> openProject(p.key)
        }
    }

    /** The world's rooms and goblins, from the live sessions and projects (Workshop.rooms). */
    private fun worldRooms(): List<Workshop.Room> {
        val all = allProjects()
        return Workshop.rooms(Workshop.Sources(AppState.sessions.toList(), AppState.chief.value, AppState.chiefUnread(), all,
            AppState.active.value, ProjectHome.current(AppState.pickedProject.value, activeSession(), all)?.key,
            AppState.sessions.filter { hasNews(it.name) }.map { it.name }.toSet(), AppState.proposals.toList(), hubConnected = AppState.connected.value))
    }

    private fun activeSession() = AppState.sessions.firstOrNull { it.name == AppState.active.value }
    /** The Project tab's project (DECISIONS 77): the active session's, or the one picked in the switcher (ProjectHome.current). */
    private fun currentProject(): ProjectRef? = ProjectHome.current(AppState.pickedProject.value, activeSession(), allProjects())
    /** Every project: the voice sessions' and the hub's (ProjectHome.projects), folders from the server's list. */
    private fun allProjects(): List<ProjectRef> = ProjectHome.projects(AppState.sessions.toList(), AppState.chief.value?.name,
        AppState.boardProjects.toList(), AppState.projects.map { it.dir })
    /** Project [nameOrDir] on the Desk, at [section] (else the project section it was last on). */
    private fun openProject(nameOrDir: String, section: String? = null) {
        AppState.pickedProject.value = ProjectHome.Picked(ProjectKey.of(nameOrDir), AppState.active.value)
        AppState.projectSection.value = section ?: AppState.projectSection.value.takeIf { it != Desk.NEEDS } ?: projectSections.first().id
        goTab(Tab.DESK)
    }
    /** A session switched to from the screen: the chat, and the project follows it. */
    private fun openSession(name: String) {
        // Bolin is never the active session: his own prompt's "open the chat" goes to his tab
        if (name == AppState.chief.value?.name) { goTab(Tab.BOLIN); return }
        service?.switchTo(name); AppState.pickedProject.value = null; goTab(Tab.CHAT)
    }
    private fun hasNews(name: String) = name != AppState.active.value && AppState.answers[name]?.heard == false

    // ================================================================ shell

    @Composable
    private fun App() {
        val p = LocalPalette.current
        AppState.pendingInstall.value?.let { confirm ->
            LaunchedEffect(confirm) { AppState.pendingInstall.value = null; runCatching { startActivity(confirm) } }
        }
        val unpaired = settings.server == null && pendingPair.value == null && page.value !is Page.Settings
        Surface(Modifier.fillMaxSize(), color = if (unpaired) p.background else WorldLook.ground) {
            if (unpaired) {
                Column(Modifier.safeDrawingPadding()) { Header("Goblinworks"); PairScreen() }
                return@Surface
            }
            // DECISIONS 78: the world behind everything, edge to edge; the sheets over it (their dim layer to the screen's
            // edges); the bar floating over both (hidden while the keyboard is up). The keyboard is read only in the
            // layers that move with it (the sheet, the bar), never the world's.
            Box(Modifier.fillMaxSize()) {
                WorldLayer()
                SheetScrim()
                Box(Modifier.fillMaxSize().safeDrawingPadding()) {
                    SheetHost()
                    Toast()
                    BarLayer()
                }
            }
        }
        if (switcherOpen.value) SwitcherSheet()
        Dialogs()
        // His notification tapped before the hub named him: his tab, once his chief frame came.
        if (AppState.openChief.value) LaunchedEffect(Unit) { AppState.openChief.value = false; goTab(Tab.BOLIN) }
        // Whether there is a board (the Questions tab) and its dot: read when the hub is reached, on each visit to the
        // page, and while the app is in front (onCreate: on each return, then every 15 minutes), so the tab appears once
        // a board does.
        // on connect, always a fresh read (an older one still loading is dropped by boardReads when it lands)
        LaunchedEffect(AppState.connected.value) { if (AppState.connected.value) { service?.loadProjects(); refreshBoard(); loadInbox() } }
        // a board read: an "it may have been saved" warning clears once his answer shows in the list
        LaunchedEffect(AppState.boardView.value) {
            val v = AppState.boardView.value ?: return@LaunchedEffect
            // the Inbox counts from the newest read of each board (a question just answered leaves it)
            if (Board.showable(v, settings.server?.httpBase, v.project)) AppState.inboxBoards[v.project] = v
            // the board says whose it is (hub and project): a warning is never cleared against another's board, and one
            // for a question no longer on its own project's board goes
            val left = SaveGuard.stillUnsure(AppState.unsure.toMap(), v).keys
            AppState.unsure.keys.filter { it !in left }.forEach { AppState.unsure.remove(it) }
        }
    }

    /** Room the world keeps clear below for the bar (a constant: the keyboard is never read for the world). */
    private val barRoom = (NavLayout.BOTTOM + NavLayout.total + 6).dp

    /**
     * The world: the goblin village (DECISIONS 83, VillageView.kt) while it is wanted and could start on this phone,
     * else the drawn world (WorldView.kt) from the live data; still while a sheet covers it, the app is away or the
     * screen is off. In its own scope, so nothing else recomposes it.
     */
    @Composable
    private fun WorldLayer() {
        val still = page.value !is Page.World
        if (AppState.villageOn.value && !AppState.villageFailed.value) {
            VillageWorld(village, onTap = ::villageTap, onFailed = { AppState.villageFailed.value = true }, modifier = Modifier.fillMaxSize())
            VillageFeed(running = !still && resumed.value)
        } else World(worldRooms(), onPick = ::pick, modifier = Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = barRoom),
            empty = "No projects yet.\nSwipe up on the bar to start a session in a project.", still = still)
    }

    /** The village's page and what it was handed (VillageView.kt). */
    private val village = VillageHost()
    /** His name on the founder's hall (Settings › World), as state so the village follows an edit. */
    private val founderName = mutableStateOf("")
    /** The last time a hub event asked for a fresh read of the hub's side (requests, pull requests): at most every 15 s. */
    private var villageReadAt = 0L

    /**
     * What feeds the village: the bundle from what the app already reads (its own scope: a change of sessions, requests,
     * pull requests or usage hands a new one in); while [running], the hub's side read again every few minutes and its
     * event history polled every few seconds from the moment the world showed (a hub without one, 404: quietly, now and
     * then). Nothing is read while the world is still.
     */
    @Composable
    private fun VillageFeed(running: Boolean) {
        val bundle = Village.bundle(founderName.value, AppState.chief.value?.name, allProjects(), AppState.sessions.toList(),
            AppState.requests.toMap(), AppState.pulls.toMap(), AppState.usage.value, AppState.chiefFeeds.toList())
        LaunchedEffect(bundle) { village.bundle(bundle) }
        LaunchedEffect(running) {
            village.running(running)
            if (!running) return@LaunchedEffect
            launch { while (true) { kotlinx.coroutines.delay(Village.SNAPSHOT_MS); if (AppState.connected.value) refreshInbox() } }
            val io = kotlinx.coroutines.Dispatchers.IO
            // From the hub's newest event: what happened while the world was still is in the bundle, not replayed.
            var last: Long? = null
            var started = false
            var hubOf: String? = null
            while (true) {
                val c = boardClient()
                // disconnected, or another hub: start again from that hub's newest id (its ids may not be these)
                if (c == null || !AppState.connected.value) { started = false; last = null; kotlinx.coroutines.delay(Village.EVENTS_MS); continue }
                if (c.server.httpBase != hubOf) { started = false; last = null; hubOf = c.server.httpBase }
                if (!started) {
                    when (val h = kotlinx.coroutines.withContext(io) { c.events(null, 1) }) {
                        is BoardClient.Reply.Ok -> { last = h.value.last ?: 0L; started = true }
                        is BoardClient.Reply.Failed -> {
                            kotlinx.coroutines.delay(if (h.problem.kind == BoardClient.Kind.NO_EVENTS) Village.NO_EVENTS_MS else 30_000L); continue
                        }
                    }
                }
                val r = kotlinx.coroutines.withContext(io) { c.events(Village.since(last)) }
                val wait = when (r) {
                    is BoardClient.Reply.Ok -> {
                        val before = last
                        last = Village.next(last, r.value)
                        if (r.value.count > 0) village.events(r.value.events)
                        if (r.value.touchesWork && System.currentTimeMillis() - villageReadAt > 15_000L) {
                            villageReadAt = System.currentTimeMillis(); launch { refreshInbox() }
                        }
                        // straight on only while the cursor moves: a "more" that doesn't move it would spin
                        if (r.value.more && last != before) 0L else Village.EVENTS_MS
                    }
                    // no event history on this hub yet (its piece not merged or not installed): snapshots alone
                    is BoardClient.Reply.Failed -> if (r.problem.kind == BoardClient.Kind.NO_EVENTS) Village.NO_EVENTS_MS else 30_000L
                }
                kotlinx.coroutines.delay(wait)
            }
        }
    }

    /** A tap in the village (Village.tap): a project's hall, the chief's tower, the dock, the granary, a builder. */
    private fun villageTap(json: String) {
        when (val g = Village.tap(json, allProjects())) {
            is Village.Go.World -> pick(g.pick)
            is Village.Go.Project -> openProject(g.name, g.section)
            Village.Go.Dock -> currentProject()?.let { openProject(it.name, Ship.SECTION) } ?: goTab(Tab.DESK)
            Village.Go.Usage -> { service?.loadUsage(); go(Page.Usage) }
            null -> {}
        }
    }

    /** The dim layer under an open sheet, to the screen's edges; a tap on it (the world outside the sheet) closes the sheet. */
    @Composable
    private fun SheetScrim() {
        androidx.compose.animation.AnimatedVisibility(page.value !is Page.World, enter = androidx.compose.animation.fadeIn(),
            exit = androidx.compose.animation.fadeOut()) {
            Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.45f)).pointerInput(Unit) { detectTapGestures { closeSheet() } })
        }
    }

    /** The bar (hidden while the keyboard is up), and over the world the pills above it: not connected, a call on. */
    @Composable
    private fun BoxScope.BarLayer() {
        if (WindowInsets.isImeVisible) return
        if (page.value is Page.World) WorldPills()
        SwipeHintPill()
        NavBar()
    }

    /** "Swipe up for sessions", above the bar, the first few starts: gone after a few seconds or at the first swipe. */
    @Composable
    private fun BoxScope.SwipeHintPill() {
        val p = LocalPalette.current
        LaunchedEffect(swipeHint.value) { if (swipeHint.value) { kotlinx.coroutines.delay(SwipeHint.SHOW_MS); swipeHint.value = false } }
        androidx.compose.animation.AnimatedVisibility(swipeHint.value && !switcherOpen.value, Modifier.align(Alignment.BottomCenter).padding(bottom = barRoom + 4.dp),
            enter = androidx.compose.animation.fadeIn(), exit = androidx.compose.animation.fadeOut()) {
            Row(Modifier.clip(CircleShape).background(p.card).border(1.dp, p.border, CircleShape).padding(horizontal = 14.dp, vertical = 7.dp),
                verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Outlined.KeyboardArrowUp, null, Modifier.size(16.dp), tint = p.accentInk)
                Spacer(Modifier.width(6.dp))
                Text(SwipeHint.TEXT, style = MaterialTheme.typography.labelLarge, color = p.foreground)
            }
        }
    }

    /**
     * Pills over the world, above the bar (review of 0.28.0; Home.pills): the hub not connected ("Not connected · Tap to
     * retry"), and a call on (tap: Chat; End ends it).
     */
    @Composable
    private fun BoxScope.WorldPills() {
        val p = LocalPalette.current
        val pills = Home.pills(AppState.connected.value, AppState.conversation.value)
        if (pills.isEmpty()) return
        Column(Modifier.align(Alignment.BottomCenter).padding(bottom = barRoom + 4.dp), horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(8.dp)) {
            for (pill in pills) when (pill) {
                Home.Pill.OFFLINE -> Row(Modifier.clip(CircleShape).background(p.card).border(1.dp, p.amber, CircleShape)
                    .clickable { service?.reconnectNow() ?: startIfReady() }.padding(horizontal = 16.dp, vertical = 9.dp),
                    verticalAlignment = Alignment.CenterVertically) {
                    Dot(p.amber)
                    Spacer(Modifier.width(8.dp))
                    Text("Not connected · Tap to retry", style = MaterialTheme.typography.labelLarge, color = p.foreground)
                }
                Home.Pill.CALL -> Row(Modifier.clip(CircleShape).background(p.card).border(1.dp, p.accent, CircleShape)
                    .padding(start = 4.dp, end = 4.dp, top = 4.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    Row(Modifier.clip(CircleShape).clickable { goTab(Tab.CHAT) }.padding(start = 12.dp, end = 10.dp, top = 5.dp, bottom = 5.dp),
                        verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Outlined.Call, null, Modifier.size(16.dp), tint = p.accentInk)
                        Spacer(Modifier.width(8.dp))
                        Text("On a call" + (AppState.active.value?.let { " · $it" } ?: ""), style = MaterialTheme.typography.labelLarge,
                            color = p.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 180.dp))
                    }
                    Box(Modifier.height(32.dp).clip(CircleShape).background(p.red).clickable { service?.setConversation(false) }
                        .padding(horizontal = 14.dp), contentAlignment = Alignment.Center) {
                        Text("End", style = MaterialTheme.typography.labelLarge, color = Color.White)
                    }
                }
            }
        }
    }

    /** The page the sheet shows while it slides away to the world (the last one that was not the world). */
    private var sheetShown: Page = Page.Main(Tab.CHAT)

    /**
     * The overlay sheet (DECISIONS 78): Chat, Bolin, the Desk, or a page opened from one, over the world — rounded, ending
     * above the bar, a strip of the world left above it. It closes to the world by a tap on the world outside it, a drag
     * down on its handle (Home.dragCloses), back (Home.back; a page inside with its own back, a brief or a question, goes
     * first), or its tab tapped again (toggle).
     */
    @Composable
    private fun BoxScope.SheetHost() {
        val p = LocalPalette.current
        val pg = page.value
        val open = pg !is Page.World
        if (open) sheetShown = pg
        // back on one of the three: to the world. Composed before the sheet's content, so a back of its own wins.
        val sheet = (pg as? Page.Main)?.tab?.sheet
        BackHandler(enabled = Home.handlesBack(sheet)) { Home.back(sheet)?.let { goTab(Tab.of(it)) } ?: closeSheet() }
        var drag by remember { androidx.compose.runtime.mutableFloatStateOf(0f) }
        var height by remember { androidx.compose.runtime.mutableFloatStateOf(1f) }
        // the drag offset goes back to nothing once the sheet has slid away (and on opening), never mid-slide
        LaunchedEffect(open) { if (!open) kotlinx.coroutines.delay(400); drag = 0f }
        val shape = RoundedCornerShape(28.dp)
        androidx.compose.animation.AnimatedVisibility(open, modifier = Modifier.fillMaxSize(),
            enter = androidx.compose.animation.slideInVertically { it / 3 } + androidx.compose.animation.fadeIn(),
            exit = androidx.compose.animation.slideOutVertically { it / 3 } + androidx.compose.animation.fadeOut()) {
            // read from the state here, so a sheet swapped for another (Chat → Desk) recomposes; the world: the last one, sliding away
            val shown = page.value.takeIf { it !is Page.World } ?: sheetShown
            Column(Modifier.fillMaxSize().padding(top = 36.dp, start = 6.dp, end = 6.dp, bottom = navPad())
                .onSizeChanged { height = it.height.toFloat().coerceAtLeast(1f) }
                .graphicsLayer { translationY = drag }
                .shadow(18.dp, shape).clip(shape).background(p.background).border(1.dp, p.border, shape)
                // the sheet itself takes taps, so a tap on it never reaches the dim layer beneath (no semantics: TalkBack
                // never announces it as a button)
                .pointerInput(Unit) { detectTapGestures { } }) {
                // the handle: drag it down to close
                Box(Modifier.fillMaxWidth().height(18.dp).draggable(
                    androidx.compose.foundation.gestures.rememberDraggableState { d -> drag = (drag + d).coerceAtLeast(0f) },
                    androidx.compose.foundation.gestures.Orientation.Vertical,
                    onDragStopped = { v ->
                        if (Home.dragCloses(drag, height, v)) closeSheet()
                        else androidx.compose.animation.core.animate(drag, 0f) { x, _ -> drag = x }
                    }), contentAlignment = Alignment.Center) {
                    Box(Modifier.size(36.dp, 4.dp).background(p.mutedForeground.copy(alpha = 0.5f), CircleShape))
                }
                // while it slides away, the backs of the pages inside are off (back is the world's again at once)
                Column(Modifier.weight(1f).fillMaxWidth()) {
                    androidx.compose.runtime.CompositionLocalProvider(LocalSheetLive provides (page.value !is Page.World)) {
                    when (shown) {
                        is Page.Main -> when (shown.tab) {
                            Tab.CHAT -> ChatPage()
                            Tab.BOLIN -> BolinPage()
                            Tab.DESK -> DeskPage()
                        }
                        is Page.Question -> QuestionPage(shown.project, shown.id)
                        is Page.NewSession -> NewSessionPage(shown.dir)
                        Page.NewProject -> ProjectsPage()
                        Page.Settings -> SettingsPage()
                        Page.Usage -> UsagePage()
                        Page.World -> {}
                    }
                    }
                }
            }
        }
    }

    /**
     * A page's top: a back button when there is somewhere to go back to (the sidebar's button is gone, DECISIONS 77), the
     * title and a muted subtitle; [onTitle]: the title is tappable (Project's opens the switcher).
     */
    @Composable
    private fun Header(title: String, subtitle: String? = null, onBack: (() -> Unit)? = null, onTitle: (() -> Unit)? = null,
                       companion: (@Composable () -> Unit)? = null, actions: @Composable RowScope.() -> Unit = {}) {
        val p = LocalPalette.current
        // Every page's top matches the chat's (DECISIONS 27, 29): round buttons, a clear title.
        Row(Modifier.fillMaxWidth().heightIn(min = 68.dp).padding(horizontal = 12.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            if (onBack != null) RoundAction(Icons.AutoMirrored.Outlined.ArrowBack, "Back", p.foreground, onClick = onBack)
            Column(Modifier.weight(1f).padding(start = if (onBack != null) 12.dp else 4.dp)
                .then(if (onTitle != null) Modifier.clip(RoundedCornerShape(12.dp)).clickable(onClick = onTitle) else Modifier)) {
                Text(title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, color = p.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (subtitle != null) Text(subtitle, style = MaterialTheme.typography.bodySmall, color = p.mutedForeground, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            // The goblin's home (DECISIONS 28): his head peeks over the header's bottom line.
            if (companion != null) Box(Modifier.align(Alignment.Bottom)) { companion() }
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) { actions() }
        }
    }

    /**
     * The chat's top (DECISIONS 29, after Dot and Muse; Bolin hidden by DECISIONS 60; the sidebar's button gone by 77):
     * search, quiet, call and ⋯ in one pill on the right (no session-name pill since 0.29.0; Open in
     * Claude and Remove session are in ⋯). It floats over the conversation, which fades out beneath it.
     */
    @Composable
    private fun BoxScope.ChatTop(s: Protocol.Session, onMenu: () -> Unit, menu: Boolean, onMenuClose: () -> Unit, onRemove: () -> Unit,
                                 onSearch: (() -> Unit)? = null) {
        val p = LocalPalette.current
        Box(Modifier.align(Alignment.TopCenter).fillMaxWidth().height(CHAT_TOP.dp)
            .background(Brush.verticalGradient(0f to p.background, 0.86f to p.background, 1f to p.background.copy(alpha = 0f))))
        // No session-name pill under the buttons (the owner, 2026-12-13, app 0.29.0: "remove this"): sessions are switched
        // by the swipe up on the bar; the selected one is the goblin with the white ring in the world.
        Row(Modifier.align(Alignment.TopEnd).padding(end = 12.dp, top = 10.dp).height(48.dp).clip(CircleShape).background(p.card)
            .border(1.dp, p.border, CircleShape), verticalAlignment = Alignment.CenterVertically) {
            // Search every session's chat (the hub's list; an older hub has none).
            if (onSearch != null) Box(Modifier.size(48.dp).clip(CircleShape).clickable(onClick = onSearch), contentAlignment = Alignment.Center) {
                Icon(Icons.Outlined.Search, "Search the chat", Modifier.size(20.dp), tint = p.foreground)
            }
            val quiet = AppState.quiet.value
            Box(Modifier.size(48.dp).clip(CircleShape).background(if (quiet) p.amber else Color.Transparent)
                .clickable { service?.setQuiet(!quiet) }, contentAlignment = Alignment.Center) {
                Icon(Icons.Outlined.DoNotDisturbOn, if (quiet) "Quiet is on: tap to hear answers again" else "Quiet: hold answers without a sound",
                    Modifier.size(20.dp), tint = if (quiet) p.onAccent else p.foreground)
            }
            val calling = AppState.conversation.value
            Box(Modifier.size(48.dp).clip(CircleShape).background(if (calling) p.accent else Color.Transparent)
                .clickable { service?.setConversation(!calling) ?: startIfReady() }, contentAlignment = Alignment.Center) {
                Icon(if (calling) Icons.Outlined.CallEnd else Icons.Outlined.Call, if (calling) "End the call" else "Start a call",
                    Modifier.size(20.dp), tint = if (calling) p.onAccent else p.accentInk)
            }
            Box {
                Box(Modifier.size(48.dp).clip(CircleShape).clickable(onClick = onMenu), contentAlignment = Alignment.Center) {
                    Icon(Icons.Outlined.MoreHoriz, "More", Modifier.size(20.dp), tint = p.foreground)
                }
                DropdownMenu(expanded = menu, onDismissRequest = onMenuClose) {
                    if (s.rcUrl != null) DropdownMenuItem(text = { Text("Open in Claude") }, leadingIcon = { Icon(Icons.AutoMirrored.Outlined.OpenInNew, null) },
                        onClick = { onMenuClose(); openInClaude(s.rcUrl) })
                    DropdownMenuItem(text = { Text("Remove session") }, leadingIcon = { Icon(Icons.Outlined.DeleteOutline, null) }, onClick = { onMenuClose(); onRemove() })
                }
            }
        }
    }

    /**
     * Not shown for now (DECISIONS 60); kept for when his animations are redone.
     * The header companion (concept A, his home): thinking while the session works, talking while Claude speaks, a
     * happy hop when an answer lands, asleep after three quiet minutes, otherwise idle. Tap him and he hops.
     */
    @Composable
    private fun HeaderGoblin(s: Protocol.Session?) {
        // Bolin, live (DECISIONS 32): what he does comes from real events only (core/Bolin.kt). A hop when a turn ends.
        val working = s?.working == true
        val speaking = AppState.playState.value == "speaking" || AppState.speaking.value
        val listening = AppState.listening.value
        val tick = AppState.tick.intValue
        var lastEvent by remember { mutableStateOf(System.currentTimeMillis()) }
        var now by remember { mutableStateOf(System.currentTimeMillis()) }
        LaunchedEffect(working, speaking, listening, tick, s?.activity) { lastEvent = System.currentTimeMillis(); now = lastEvent }
        LaunchedEffect(Unit) { while (true) { kotlinx.coroutines.delay(30_000); now = System.currentTimeMillis() } }
        var hops by remember { androidx.compose.runtime.mutableIntStateOf(0) }
        var wasWorking by remember { mutableStateOf(working) }
        LaunchedEffect(working) { if (wasWorking && !working) hops++; wasWorking = working }
        val pose = dev.crittercodes.goblinworks.voice.core.Bolin.pose(dev.crittercodes.goblinworks.voice.core.Bolin.Inputs(
            hubConnected = AppState.connected.value, sessionConnected = s?.connected != false, working = working,
            activity = s?.activity, listening = listening, speaking = speaking, calling = AppState.conversation.value,
            answerWaiting = AppState.sessions.any { hasNews(it.name) }, quietMinutes = ((now - lastEvent) / 60_000).toInt()))
        BolinView(pose, Modifier.size(width = 208.dp, height = 156.dp), hops = hops) { lastEvent = System.currentTimeMillis(); now = lastEvent }
    }

    /** The theme's main button: a lime pill. */
    @Composable
    private fun LimeButton(label: String, enabled: Boolean = true, onClick: () -> Unit) {
        val p = LocalPalette.current
        Box(Modifier.fillMaxWidth().height(44.dp).clip(RoundedCornerShape(22.dp)).background(if (enabled) p.accent else p.accent.copy(alpha = 0.3f))
            .clickable(enabled = enabled, onClick = onClick), contentAlignment = Alignment.Center) {
            Text(label, style = MaterialTheme.typography.labelLarge, color = p.onAccent)
        }
    }

    /** The owner's mockup (DECISIONS 26): header actions are round, outlined buttons. */
    @Composable
    private fun RoundAction(icon: ImageVector, description: String, tint: Color, fill: Color = Color.Transparent, flip: Boolean = false, onClick: () -> Unit) {
        val p = LocalPalette.current
        Box(Modifier.size(44.dp).clip(CircleShape).background(fill).border(1.dp, p.border, CircleShape).clickable(onClick = onClick),
            contentAlignment = Alignment.Center) { Icon(icon, description, Modifier.size(20.dp).graphicsLayer(scaleX = if (flip) -1f else 1f), tint = tint) }
    }

    /** Room the tabs' pages leave at their bottom for the floating bar (none while the keyboard hides it). */
    @Composable
    private fun navPad() = if (WindowInsets.isImeVisible) 0.dp else (NavLayout.BOTTOM + NavLayout.total + 6).dp

    /** The bar's outline: a pill with Bolin's round notch cut out of its middle (core/NavLayout), so it is two pieces. */
    private fun navPath(size: androidx.compose.ui.geometry.Size, density: androidx.compose.ui.unit.Density): androidx.compose.ui.graphics.Path = with(density) {
        val h = size.height
        val bar = androidx.compose.ui.graphics.Path().apply {
            addRoundRect(androidx.compose.ui.geometry.RoundRect(0f, 0f, size.width, h, androidx.compose.ui.geometry.CornerRadius(h / 2, h / 2)))
        }
        val notch = androidx.compose.ui.graphics.Path().apply {
            addOval(androidx.compose.ui.geometry.Rect(androidx.compose.ui.geometry.Offset(size.width / 2, NavLayout.centreY.dp.toPx()), NavLayout.notchRadius.dp.toPx()))
        }
        androidx.compose.ui.graphics.Path.combine(androidx.compose.ui.graphics.PathOperation.Difference, bar, notch)
    }

    private val navShape = object : androidx.compose.ui.graphics.Shape {
        override fun createOutline(size: androidx.compose.ui.geometry.Size, layoutDirection: androidx.compose.ui.unit.LayoutDirection,
                                   density: androidx.compose.ui.unit.Density) = androidx.compose.ui.graphics.Outline.Generic(navPath(size, density))
    }

    /**
     * The bar's lime edge: the outline stroked in the accent, brightest by Bolin and fading toward the bar's ends, and
     * from its top edge down (the top and the notch carry it; the bottom barely). [width] in px.
     */
    private fun androidx.compose.ui.draw.CacheDrawScope.navEdge(accent: Color, width: Float, strength: Float) = run {
        val path = navPath(size, this)
        val along = Brush.horizontalGradient(0f to accent.copy(alpha = 0.22f * strength), 0.5f to accent.copy(alpha = strength),
            1f to accent.copy(alpha = 0.22f * strength))
        val down = Brush.verticalGradient(0f to Color.Black, 0.5f to Color.Black.copy(alpha = 0.55f), 1f to Color.Black.copy(alpha = 0.1f))
        onDrawBehind {
            drawPath(path, along, style = androidx.compose.ui.graphics.drawscope.Stroke(width))
            drawRect(down, blendMode = androidx.compose.ui.graphics.BlendMode.DstIn)
        }
    }

    /**
     * The bottom bar (DECISIONS 64, after the owner's picture; restyled 2026-12-12 when he compared it on his phone): a
     * floating bar in two pieces, split by a round notch that keeps 8 dp clear all round Bolin's circle; near-black (the
     * card colour in the light theme), its edge a thin lime line with a soft lime glow, brightest by Bolin. 12 dp in from
     * the sides and 10 dp above the bottom (the system bar's inset is kept by the shell). DECISIONS 78 (the owner,
     * 2026-12-13: the bar looks as it did, only its tabs change): Chat left of Bolin, Desk right, balanced round him,
     * icon + small label, the open sheet's lime with a glowing underline; the Desk's badge counts what needs him. A tab
     * opens its sheet over the world; tapped again, it closes it. A swipe up anywhere on the bar opens the switcher.
     */
    @Composable
    private fun BoxScope.NavBar() {
        val p = LocalPalette.current
        val current = openTab(page.value)
        val fill = if (p == DarkPalette) Color(0xFF080908) else p.card
        val inbox = Inbox.count(inboxItems())
        val density = androidx.compose.ui.platform.LocalDensity.current
        Box(Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(start = 12.dp, end = 12.dp, bottom = NavLayout.BOTTOM.dp)
            .height(NavLayout.total.dp)) {
            Box(Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(NavLayout.BAR.dp)
                // swipe up on the bar: the switcher. Only a drag that starts on the bar's visible shape (NavLayout.onBar:
                // not the notch, not the clear strip above it) and passes the touch slop; taps still reach the tabs.
                .pointerInput(Unit) {
                    awaitEachGesture {
                        val down = awaitFirstDown(requireUnconsumed = false)
                        val (x, y) = with(density) { down.position.x.toDp().value to down.position.y.toDp().value }
                        if (!NavLayout.onBar(x, y, with(density) { size.width.toDp().value })) return@awaitEachGesture
                        val start = awaitVerticalTouchSlopOrCancellation(down.id) { c, _ -> c.consume() }
                            ?: return@awaitEachGesture
                        var dy = start.position.y - down.position.y
                        verticalDrag(start.id) { c -> dy += c.position.y - c.previousPosition.y; c.consume() }
                        if (dy < with(density) { -24.dp.toPx() }) openSwitcherFromBar()
                    }
                }) {
                // The glow: the edge drawn thick and blurred, under the bar.
                Spacer(Modifier.matchParentSize().blur(7.dp, androidx.compose.ui.draw.BlurredEdgeTreatment.Unbounded)
                    .graphicsLayer(compositingStrategy = androidx.compose.ui.graphics.CompositingStrategy.Offscreen)
                    .drawWithCache { navEdge(p.accent, 4.dp.toPx(), 0.9f) })
                Row(Modifier.matchParentSize().clip(navShape).background(fill).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    // each side its own half, so the notch stays in the middle: Chat left, Desk right (DECISIONS 78)
                    Row(Modifier.weight(1f).fillMaxHeight(), verticalAlignment = Alignment.CenterVertically) {
                        NavTab(Tab.CHAT, current)
                    }
                    Spacer(Modifier.width(NavLayout.middle.dp))
                    Row(Modifier.weight(1f).fillMaxHeight(), verticalAlignment = Alignment.CenterVertically) {
                        NavTab(Tab.DESK, current, count = inbox)
                    }
                }
                // The swipe-up tell (the owner, 2026-12-13): a short muted grab handle on the top edge of each half, like a
                // sheet's handle; a tap on one opens the switcher too.
                Row(Modifier.matchParentSize().padding(horizontal = 4.dp)) {
                    for (i in 0..1) {
                        if (i == 1) Spacer(Modifier.width(NavLayout.middle.dp))
                        Box(Modifier.weight(1f), contentAlignment = Alignment.TopCenter) {
                            Box(Modifier.size(44.dp, 12.dp).clip(RoundedCornerShape(6.dp)).clickable(onClickLabel = "Sessions") { openSwitcherFromBar() },
                                contentAlignment = Alignment.Center) {
                                Box(Modifier.size(22.dp, 3.dp).background(p.mutedForeground.copy(alpha = 0.55f), RoundedCornerShape(1.5.dp)))
                            }
                        }
                    }
                }
                // The edge itself, thin and sharp, over the bar.
                Spacer(Modifier.matchParentSize().graphicsLayer(compositingStrategy = androidx.compose.ui.graphics.CompositingStrategy.Offscreen)
                    .drawWithCache { navEdge(p.accent, 1.5.dp.toPx(), 1f) })
            }
            NavGoblin(current == Tab.BOLIN, Modifier.align(Alignment.TopCenter))
        }
    }

    /**
     * One tab: a 22 dp icon over an 11 sp label (cut with an ellipsis when long: Project's is the project's name), grey;
     * the page shown lime, with a short glowing lime bar under it. [count]: a number badge (the Inbox's).
     */
    @Composable
    private fun RowScope.NavTab(t: Tab, current: Tab?, count: Int = 0, label: String = t.label) {
        val p = LocalPalette.current
        val on = t == current
        val tint = if (on) p.accentInk else p.mutedForeground
        Box(Modifier.weight(1f).fillMaxHeight().clip(RoundedCornerShape(22.dp)).clickable { toggle(t) }) {
            Column(Modifier.align(Alignment.Center).padding(horizontal = 6.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Box {
                    Icon(t.icon, if (count > 0) "$label, $count" else label, Modifier.size(22.dp), tint = tint)
                    if (count > 0) Text(if (count > 99) "99+" else "$count", style = MaterialTheme.typography.labelSmall.copy(fontSize = 9.sp, lineHeight = 10.sp),
                        color = p.onAccent, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center,
                        modifier = Modifier.align(Alignment.TopEnd).offset(x = 9.dp, y = (-5).dp).defaultMinSize(minWidth = 15.dp)
                            .background(p.accent, CircleShape).padding(horizontal = 3.dp, vertical = 1.dp))
                }
                Spacer(Modifier.height(3.dp))
                Text(label, style = MaterialTheme.typography.labelSmall.copy(fontSize = 11.sp), color = tint, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    fontWeight = if (on) FontWeight.SemiBold else FontWeight.Medium)
            }
            if (on) Box(Modifier.align(Alignment.BottomCenter).padding(bottom = 3.dp), contentAlignment = Alignment.Center) {
                Box(Modifier.size(34.dp, 9.dp).blur(5.dp, androidx.compose.ui.draw.BlurredEdgeTreatment.Unbounded)
                    .background(p.accent.copy(alpha = 0.75f), RoundedCornerShape(4.dp)))
                Box(Modifier.size(24.dp, 3.dp).background(p.accent, RoundedCornerShape(1.5.dp)))
            }
        }
    }

    /**
     * Bolin in the bar's notch: a 72 dp circle rising 10 dp above the bar, the goblin's head (the still art; his
     * animation stays parked, DECISIONS 60) scaled up so his face fills it, on a dark green tint, inside a 3 dp lime
     * ring with a strong lime glow (stronger while his page is open). A dot when he has said something not seen yet.
     */
    @Composable
    private fun NavGoblin(on: Boolean, modifier: Modifier) {
        val p = LocalPalette.current
        val size = NavLayout.GOBLIN.dp
        val base = if (p == DarkPalette) Color(0xFF080908) else p.card
        Box(modifier.size(size).clickable(interactionSource = null, indication = null) { toggle(Tab.BOLIN) }, contentAlignment = Alignment.Center) {
            // The glow: a wide soft halo, and the ring itself blurred.
            Box(Modifier.requiredSize(size + 60.dp).background(Brush.radialGradient(
                0.45f to p.accent.copy(alpha = if (on) 0.6f else 0.42f), 0.62f to p.accent.copy(alpha = if (on) 0.26f else 0.16f),
                1f to Color.Transparent), CircleShape))
            Box(Modifier.requiredSize(size).blur(9.dp, androidx.compose.ui.draw.BlurredEdgeTreatment.Unbounded)
                .border(6.dp, p.accent.copy(alpha = if (on) 1f else 0.85f), CircleShape))
            Box(Modifier.size(size).clip(CircleShape).background(p.accent.copy(alpha = if (on) 0.3f else 0.2f).compositeOver(base)),
                contentAlignment = Alignment.Center) {
                // goblin_head is 256 px with the ears at its edges: at 108 dp his face fills ~85 % of the circle, the ears cropped.
                androidx.compose.foundation.Image(androidx.compose.ui.res.painterResource(R.drawable.goblin_head), "Bolin, Chief of Staff",
                    Modifier.requiredSize(108.dp))
            }
            Box(Modifier.size(size).border(3.dp, p.accent, CircleShape))
            if (AppState.chiefUnread()) Box(Modifier.align(Alignment.Center).offset(x = 26.dp, y = (-26).dp).size(15.dp)
                .background(p.background, CircleShape).padding(2.5.dp).background(p.accent, CircleShape))
        }
    }

    /** S12: errors as a card-coloured toast at the top, not a dialog. */
    @Composable
    private fun Toast() {
        val p = LocalPalette.current
        val msg = AppState.error.value ?: return
        LaunchedEffect(msg) { kotlinx.coroutines.delay(4000); if (AppState.error.value == msg) AppState.error.value = null }
        Box(Modifier.fillMaxWidth().padding(12.dp), contentAlignment = Alignment.TopCenter) {
            Text(msg, style = MaterialTheme.typography.bodyMedium, color = p.foreground,
                modifier = Modifier.background(p.card, RoundedCornerShape(12.dp)).border(1.dp, p.border, RoundedCornerShape(12.dp))
                    .clickable { AppState.error.value = null }.padding(horizontal = 16.dp, vertical = 12.dp))
        }
    }

    // ================================================================ the switcher (DECISIONS 77; the sidebar it replaces: 17)

    /** When each session was last heard from (ms): working now, else its last answer, else when it was started here. */
    private fun lastAt(now: Long): Map<String, Long> = AppState.sessions.mapNotNull { s ->
        val answer = AppState.answers[s.name]?.ts?.let { runCatching { Instant.parse(it).toEpochMilli() }.getOrNull() }
        val t = if (s.working) now else listOfNotNull(answer, AppState.startedAt[s.name]).maxOrNull()
        t?.let { s.name to it }
    }.toMap()

    /**
     * The switcher (swipe up on the bar): projects with their sessions, most recent first,
     * each with its status dot (Switcher.groups); tap a project for its home (Project), a session to talk to it; "+" a new
     * session in that project; a new project; then Settings, notifications, theme and disconnect (the sidebar's footer).
     */
    @Composable
    private fun SwitcherSheet() {
        val p = LocalPalette.current
        val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
        ModalBottomSheet(
            onDismissRequest = { switcherOpen.value = false }, sheetState = sheet, containerColor = p.sidebar,
            shape = RoundedCornerShape(topStart = 14.dp, topEnd = 14.dp),
            dragHandle = { BottomSheetDefaults.DragHandle(color = p.mutedForeground.copy(alpha = 0.5f)) },
        ) {
            val now = remember { System.currentTimeMillis() }
            val groups = Switcher.groups(AppState.sessions.toList(), AppState.chief.value?.name, lastAt(now))
            val current = currentProject()
            Column(Modifier.verticalScroll(rememberScrollState()).padding(bottom = 16.dp)) {
                Row(Modifier.padding(horizontal = 16.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    androidx.compose.foundation.Image(androidx.compose.ui.res.painterResource(R.drawable.goblin_head), "Goblinworks", Modifier.size(30.dp))
                    Spacer(Modifier.width(10.dp))
                    Text("Projects and sessions", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold, color = p.foreground, modifier = Modifier.weight(1f))
                    Dot(if (AppState.connected.value) p.green else p.red)
                    IconButton(onClick = { service?.loadProjects(); go(Page.NewProject) }) { Icon(Icons.Outlined.CreateNewFolder, "New project", Modifier.size(18.dp), tint = p.mutedForeground) }
                }
                HorizontalDivider(color = p.border)
                if (groups.isEmpty() && AppState.boardProjects.isEmpty()) Text("No projects yet.", style = MaterialTheme.typography.bodyMedium, color = p.mutedForeground, modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp))
                // the sessions' projects, most recent first; then the hub's projects with no voice session (review of 0.27.0)
                val all = allProjects()
                for (g in groups) SwitcherProject(ProjectHome.find(all, g.dir) ?: ProjectRef(ProjectKey.of(g.dir), projectName(g.dir), g.dir, null), g.sessions, ProjectKey.of(g.dir) == current?.key)
                for (r in all.filter { r -> groups.none { ProjectKey.of(it.dir) == r.key } }) SwitcherProject(r, emptyList(), r.key == current?.key)
                SheetItem(Icons.Outlined.Add, "New project", muted = true) { service?.loadProjects(); go(Page.NewProject) }
                // Bolin's projects (DECISIONS 87): one row per project feed of his (not Quill's); a tap opens his tab on that card
                val projectFeeds = ChiefFeeds.projects(AppState.chiefFeeds.toList())
                if (AppState.chief.value != null && projectFeeds.isNotEmpty()) {
                    Text("Bolin's projects", style = MaterialTheme.typography.labelMedium, color = p.mutedForeground,
                        modifier = Modifier.padding(start = 20.dp, end = 20.dp, top = 10.dp, bottom = 2.dp))
                    val feedNow = Instant.ofEpochMilli(now)
                    for (f in projectFeeds) {
                        val stale = ChiefFeeds.stale(f, feedNow)
                        SheetItem(Icons.Outlined.Storefront, f.title, trailing = {
                            Text(if (stale) "stale" else ChiefFeeds.headline(f) ?: "", style = MaterialTheme.typography.bodySmall,
                                color = if (stale) p.amber else p.mutedForeground, modifier = Modifier.padding(end = 4.dp))
                        }) { openFeed(f.name) }
                    }
                }

                // The footer: settings and the toggles.
                HorizontalDivider(color = p.border, modifier = Modifier.padding(top = 10.dp, bottom = 6.dp))
                var notify by remember { mutableStateOf(settings.notifyAnswers) }
                var confirm by remember { mutableStateOf(false) }
                // the order is Switcher.FOOTER's (core/AppMap.kt): Usage beside Settings (the owner, 2026-12-13)
                for (f in Switcher.FOOTER) when (f) {
                    Switcher.Footer.SETTINGS -> SheetItem(Icons.Outlined.Settings, "Settings", selected = page.value == Page.Settings) { go(Page.Settings) }
                    Switcher.Footer.USAGE -> SheetItem(Icons.Outlined.Speed, "Claude usage", selected = page.value == Page.Usage) { service?.loadUsage(); go(Page.Usage) }
                    Switcher.Footer.NOTIFICATIONS -> SheetItem(if (notify) Icons.Outlined.Notifications else Icons.Outlined.NotificationsOff, if (notify) "Notifications on" else "Notifications off") {
                        notify = !notify; settings.notifyAnswers = notify
                    }
                    // Three ways round: follow the phone → light → dark → follow the phone.
                    Switcher.Footer.THEME -> {
                        val theme = AppState.themeMode.value
                        SheetItem(when (theme) { "light" -> Icons.Outlined.LightMode; "dark" -> Icons.Outlined.DarkMode; else -> Icons.Outlined.BrightnessAuto },
                            when (theme) { "light" -> "Theme: light"; "dark" -> "Theme: dark"; else -> "Theme: follows the phone" }) {
                            val mode = when (theme) { "light" -> "dark"; "dark" -> "system"; else -> "light" }
                            settings.themeMode = mode; AppState.themeMode.value = mode
                        }
                    }
                    Switcher.Footer.DISCONNECT -> SheetItem(Icons.AutoMirrored.Outlined.Logout, "Disconnect") { confirm = true }
                }
                if (confirm) AlertDialog(
                    onDismissRequest = { confirm = false },
                    title = { Text("Disconnect from the server?") },
                    text = { Text("This phone forgets the server's address and key, and the hub removes this phone's own key. Pair again to come back.") },
                    confirmButton = { TextButton(onClick = { confirm = false; service?.unpair(); pairWith(null); stopService(Intent(this@MainActivity, VoiceService::class.java)); switcherOpen.value = false }) { Text("Disconnect") } },
                    dismissButton = { TextButton(onClick = { confirm = false }) { Text("Cancel") } },
                )
            }
        }
    }

    /**
     * A project in the switcher: its row (tap: its home, Project; "+": a new session in it, when its folder is known),
     * then its sessions (none for a hub project no voice session works in).
     */
    @Composable
    private fun SwitcherProject(r: ProjectRef, sessions: List<Protocol.Session>, isCurrent: Boolean) {
        val p = LocalPalette.current
        Row(
            Modifier.padding(horizontal = 8.dp).fillMaxWidth().height(44.dp)
                .then(if (isCurrent) Modifier.background(p.accent.copy(alpha = 0.08f), RoundedCornerShape(22.dp)) else Modifier)
                .clip(RoundedCornerShape(22.dp))
                .clickable { openProject(r.key) }.padding(start = 12.dp, end = if (r.dir == null) 12.dp else 0.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(if (isCurrent) Icons.Outlined.FolderOpen else Icons.Outlined.Folder, null, Modifier.size(18.dp), tint = p.foreground.copy(alpha = 0.85f))
            Spacer(Modifier.width(14.dp))
            Text(r.name, style = MaterialTheme.typography.labelLarge, color = p.foreground, fontWeight = if (isCurrent) FontWeight.SemiBold else FontWeight.Medium,
                modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (sessions.isEmpty()) Text("no session", style = MaterialTheme.typography.bodySmall, color = p.mutedForeground, modifier = Modifier.padding(end = 4.dp))
            val dir = sessions.firstOrNull()?.dir ?: r.dir
            if (dir != null) IconButton(onClick = { service?.loadConversations(dir); go(Page.NewSession(dir)) }) {
                Icon(Icons.Outlined.Add, "New session in ${r.name}", Modifier.size(18.dp), tint = p.mutedForeground)
            }
        }
        for (s in sessions) Row(Modifier.padding(start = 22.dp)) {
            SheetItem(Icons.Outlined.ChatBubbleOutline, s.name, selected = s.name == AppState.active.value, trailing = { StatusDot(s) }) { openSession(s.name) }
        }
    }

    /** S6: icon + label, no fill unless current. */
    @Composable
    private fun SheetItem(icon: ImageVector, label: String, selected: Boolean = false, muted: Boolean = false,
                          trailing: @Composable () -> Unit = {}, onClick: () -> Unit) {
        val p = LocalPalette.current
        Row(
            Modifier.padding(horizontal = 8.dp).fillMaxWidth().height(44.dp)
                .then(if (selected) Modifier.background(p.accent.copy(alpha = 0.14f), RoundedCornerShape(22.dp)) else Modifier)
                .clip(RoundedCornerShape(22.dp)).clickable(onClick = onClick).padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(icon, null, Modifier.size(18.dp), tint = if (muted) p.mutedForeground else p.foreground.copy(alpha = if (selected) 1f else 0.85f))
            Spacer(Modifier.width(14.dp))
            Text(label, style = MaterialTheme.typography.labelLarge, color = if (muted) p.mutedForeground else p.foreground.copy(alpha = if (selected) 1f else 0.85f),
                fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
            trailing()
        }
    }

    @Composable
    private fun Dot(color: Color, size: Int = 8) = Box(Modifier.size(size.dp).background(color, CircleShape))

    @Composable
    private fun StatusDot(s: Protocol.Session) {
        val p = LocalPalette.current
        when {
            !s.connected -> Dot(p.mutedForeground)
            s.working -> Dot(p.amber)
            hasNews(s.name) -> Dot(p.accent)
        }
    }

    // ================================================================ chat (C1–C7)

    @Composable
    private fun ColumnScope.ChatPage() {
        val p = LocalPalette.current
        // The chat shows the active session, or (round 3) another one opened from a search for reading.
        val viewing = AppState.viewing.value
        val s = AppState.sessions.firstOrNull { it.name == (viewing ?: AppState.active.value) }
        var menu by remember { mutableStateOf(false) }
        var confirm by remember { mutableStateOf(false) }
        // the search stays open, with its words, across the sheet closing (per session: AppState.chatSearch)
        val searching = s?.name?.let { it in AppState.chatSearch } == true
        // A session just asked for: say so until the hub makes it active, instead of showing the one before.
        AppState.starting.value?.takeIf { it != s?.name }?.let { name ->
            Header(name, onBack = null)
            Column(Modifier.weight(1f).fillMaxWidth().padding(24.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                Text("Starting $name…", style = MaterialTheme.typography.headlineSmall, color = p.foreground, textAlign = TextAlign.Center)
                Spacer(Modifier.height(8.dp))
                Text("Claude Code is starting in its own window. This takes a few seconds.", style = MaterialTheme.typography.bodyLarge,
                    color = p.mutedForeground, textAlign = TextAlign.Center)
            }
            return
        }
        if (s == null) Header("Goblinworks")
        if (s == null) {
            // Offline with no sessions shown: the hub is the problem, not a missing session (critic, 2026-12-11).
            val up = AppState.connected.value
            val refused = AppState.link.value == dev.crittercodes.goblinworks.voice.core.LinkState.Link.REFUSED
            EmptyPage(dev.crittercodes.goblinworks.voice.core.LinkState.noSessionsTitle(up), when {
                up -> "Swipe up on the bar to start one in a project."
                refused -> "The hub refused this phone's key · tap to pair again"
                AppState.link.value == dev.crittercodes.goblinworks.voice.core.LinkState.Link.OFFLINE -> "This phone has no network · tap to retry"
                else -> "Tap to retry"
            }) {
                when {
                    up -> { service?.loadProjects(); go(Page.NewProject) }
                    refused -> go(Page.Settings)
                    else -> service?.reconnectNow() ?: startIfReady()
                }
            }
            return
        }
        if (confirm) AlertDialog(
            onDismissRequest = { confirm = false },
            title = { Text("Remove ${s.name}?") },
            text = { Text("The voice session stops. Its conversation stays on the server and can be brought back later.") },
            confirmButton = { TextButton(onClick = { confirm = false; service?.remove(s.name) }) { Text("Remove") } },
            dismissButton = { TextButton(onClick = { confirm = false }) { Text("Cancel") } },
        )
        ChatThread(s.name, s.working, s.activity, Tab.CHAT, CHAT_TOP, empty = { Greeting(s.name) }) {
            ChatTop(s, onMenu = { menu = true }, menu = menu, onMenuClose = { menu = false }, onRemove = { confirm = true },
                onSearch = { AppState.chatSearch[s.name] = "" })
            if (searching) ChatSearch(s.name, onClose = { AppState.chatSearch.remove(s.name) })
        }
        s.prompt?.let { PromptCard(s, it) }
        PlayerBar()
        if (viewing != null) ViewingBar(viewing) else Composer()
    }

    /**
     * A session's conversation (the hub's chat list): the Chat tab's, and Bolin's on his (DECISIONS 64). [top]: room left
     * at the top for what floats there; [overlay]: drawn over the list (the chat's top, its search).
     */
    @Composable
    private fun ColumnScope.ChatThread(name: String, working: Boolean, activity: String?, tab: Tab, top: Int,
                                       empty: @Composable () -> Unit, overlay: @Composable BoxScope.() -> Unit) {
        val p = LocalPalette.current
        LaunchedEffect(name) { if (AppState.historyOf.value != name) service?.loadHistory(name) }
        // The hub's chat list (2026-12-11), shown as it is. Worked out again only when the list changes (round 3: every
        // message the hub sent redrew it).
        val thread by remember(name) { androidx.compose.runtime.derivedStateOf {
            if (AppState.historyOf.value != name) emptyList() else AppState.history.toList()
        } }
        val list = rememberLazyListState()
        // Follow new messages only while he is at the bottom; scrolled up to read, a button offers them instead.
        var follow by remember(name) { mutableStateOf(true) }
        var unseen by remember(name) { mutableStateOf(false) }
        // Only his own scrolling changes that: after a drag (and its fling) settles, is the list at the bottom?
        val dragged by list.interactionSource.collectIsDraggedAsState()
        LaunchedEffect(list) {
            var touched = false
            androidx.compose.runtime.snapshotFlow { list.isScrollInProgress to dragged }.collect { (moving, drag) ->
                if (drag) touched = true
                else if (!moving && touched) { touched = false; follow = !list.canScrollForward; if (follow) unseen = false }
            }
        }
        // Keyed on the newest item, not the count: older items loaded above ("load earlier") are not new messages.
        // The bottom is worked out when it runs, from the list then (never -1: scrollToItem throws on it).
        LaunchedEffect(thread.lastOrNull(), working) {
            val current = thread
            if (current.isEmpty()) return@LaunchedEffect
            if (follow) list.scrollToItem(dev.crittercodes.goblinworks.voice.core.Chat.bottomIndex(current.size, working)) else unseen = true
        }
        val scope = androidx.compose.runtime.rememberCoroutineScope()
        val zone = remember { java.time.ZoneId.systemDefault() }
        val h24 = remember { android.text.format.DateFormat.is24HourFormat(this@MainActivity) }
        // "Today" / "Yesterday" move on at midnight: the date is checked every minute.
        var today by remember { mutableStateOf(java.time.LocalDate.now(zone)) }
        LaunchedEffect(Unit) { while (true) { kotlinx.coroutines.delay(60_000); today = java.time.LocalDate.now(zone) } }
        val now = remember(today, thread.size) { java.time.Instant.now() }
        // The answer in the open chat counts as seen, so its badge doesn't come back when he leaves.
        val onScreen = resumed.value && page.value == Page.Main(tab)
        LaunchedEffect(name, AppState.answers[name]?.seq, onScreen) {
            // Seen here: its answers' notification goes too (IDEAS 8).
            if (onScreen) { AppState.markSessionHeard(name); Notifications.seen(this@MainActivity, name) }
        }
        // "Read up to here", on this phone (the hub's list only): where he had read to when the chat opened stays marked
        // while he reads; what he has seen at the bottom moves it on for next time.
        val listReady = AppState.historyOf.value == name && thread.isNotEmpty()
        var readMark by remember(name) { mutableStateOf<Long?>(null) }
        LaunchedEffect(name, listReady) {
            if (!listReady || readMark != null) return@LaunchedEffect
            val saved = service?.readUpTo(name) ?: return@LaunchedEffect
            // the list may have changed since this was launched (another session's page came in): never last() of nothing
            val newest = thread.lastOrNull()?.seq ?: return@LaunchedEffect
            // A list newer than the mark (the session was made again, the hub's list started anew): its numbers restart.
            readMark = if (saved > newest) { service?.markRead(name, newest, reset = true); newest } else saved
        }
        // One copy of the list for this composition: the rows' count, keys and unread line come from it together (the
        // 0.22.3 crash: the live list was read for the count and a remembered copy for the keys).
        val rows = remember(thread, readMark) { dev.crittercodes.goblinworks.voice.core.Chat.Rows(thread, readMark ?: 0) }
        LaunchedEffect(thread.lastOrNull()?.seq, follow, onScreen) {
            if (follow && onScreen && readMark != null) thread.lastOrNull()?.seq?.takeIf { it > 0 }?.let { service?.markRead(name, it) }
        }
        // A search result: scroll to its item once it is loaded (VoiceService loads down to it), and light it briefly.
        var lit by remember(name) { mutableStateOf<String?>(null) }
        val jump = AppState.jumpTo.value
        LaunchedEffect(thread, jump) {
            if (jump == null || jump.session != name) return@LaunchedEffect
            val i = thread.indexOfFirst { it.key == jump.item.key }
            if (i < 0) return@LaunchedEffect
            AppState.jumpTo.value = null
            follow = false
            list.scrollToItem(i)
            lit = jump.item.key
        }
        LaunchedEffect(lit) { if (lit != null) { kotlinx.coroutines.delay(2500); lit = null } }
        // Load earlier: scrolled up to the top, the page before. The items' stable keys keep his place as it goes above.
        val atTop by remember { androidx.compose.runtime.derivedStateOf { list.firstVisibleItemIndex == 0 && list.lastScrolledBackward } }
        LaunchedEffect(atTop, AppState.historyMore.value) { if (atTop && AppState.historyMore.value) service?.loadEarlier(name) }
        Box(Modifier.weight(1f).fillMaxWidth()) {
            when {
                AppState.historyLoading.value && rows.size == 0 -> Text("Loading the conversation…", style = MaterialTheme.typography.bodyMedium,
                    color = p.mutedForeground, modifier = Modifier.align(Alignment.Center))
                rows.size == 0 -> empty()
                else -> LazyColumn(Modifier.fillMaxSize(), state = list, contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = top.dp, bottom = 16.dp),
                    verticalArrangement = Arrangement.spacedBy(24.dp)) {
                    // `rows` is a plain value captured here, never the live list: the lazy list asks for keys outside
                    // composition, and the live list can grow in between (the 0.22.3 crash: key 60 of a 60-item copy).
                    val shown = rows.items
                    val rowKeys = rows.keys
                    val unreadAt = rows.unreadAt
                    items(shown.size, key = { rowKeys[it] }) { i ->
                        val it = shown[i]
                        Column(if (it.key != null && it.key == lit) Modifier.background(p.accent.copy(alpha = 0.14f), RoundedCornerShape(12.dp)) else Modifier) {
                            if (i == unreadAt) { UnreadLine(); Spacer(Modifier.height(16.dp)) }
                            if (dev.crittercodes.goblinworks.voice.core.Chat.startsDay(shown, i, zone))
                                dev.crittercodes.goblinworks.voice.core.Chat.dayLabel(it.ts, now, zone)?.let { d -> Note(d); Spacer(Modifier.height(16.dp)) }
                            val time = dev.crittercodes.goblinworks.voice.core.Chat.timeLabel(it.ts, zone, h24 = h24)
                            when (it.role) {
                                "you" -> OwnerBubble(it, time)
                                "claude" -> ClaudeMessage(it, time)
                                "tools" -> ToolLine(it, time)
                                else -> Note(it.text)
                            }
                        }
                    }
                    if (working) item { Working(activity) }
                }
            }
            if (unseen && !follow) Row(
                Modifier.align(Alignment.BottomCenter).padding(bottom = 12.dp).clip(CircleShape).background(p.card)
                    .border(1.dp, p.border, CircleShape)
                    .clickable { follow = true; unseen = false
                        scope.launch { list.animateScrollToItem(dev.crittercodes.goblinworks.voice.core.Chat.bottomIndex(thread.size, working)) } }
                    .padding(horizontal = 14.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("New messages \u2193", style = MaterialTheme.typography.labelLarge, color = p.foreground)
            }
            if (AppState.historyEarlierLoading.value) Text("Loading earlier…", style = MaterialTheme.typography.labelMedium, color = p.mutedForeground,
                modifier = Modifier.align(Alignment.TopCenter).padding(top = (top - 8).dp)
                    .background(p.card, CircleShape).border(1.dp, p.border, CircleShape).padding(horizontal = 12.dp, vertical = 4.dp))
            overlay()
        }
    }

    /**
     * Reading another session's chat (a search result, round 3): the voice stays with the active session. Switch moves
     * it here; Back returns to the active session's chat.
     */
    @Composable
    private fun ViewingBar(name: String) {
        val p = LocalPalette.current
        Row(Modifier.padding(horizontal = 12.dp, vertical = 8.dp).fillMaxWidth().clip(RoundedCornerShape(26.dp)).background(p.card)
            .border(1.dp, p.border, RoundedCornerShape(26.dp)).padding(start = 18.dp, end = 6.dp, top = 6.dp, bottom = 6.dp),
            verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text("Viewing $name", style = MaterialTheme.typography.labelLarge, color = p.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                AppState.active.value?.let { Text("Your voice stays with $it", style = MaterialTheme.typography.labelSmall, color = p.mutedForeground, maxLines = 1) }
            }
            TextButton(onClick = { AppState.viewing.value = null }) { Text("Back") }
            Box(Modifier.height(40.dp).clip(CircleShape).background(p.accent).clickable { service?.switchTo(name) }
                .padding(horizontal = 18.dp), contentAlignment = Alignment.Center) {
                Text("Switch", style = MaterialTheme.typography.labelLarge, color = p.onAccent)
            }
        }
    }

    /** What the pet is doing; each is a loop rendered in Blender from the owner's goblin (art/rig/animate.py). */
    /** The height of the chat's floating top (the goblin, his name, the buttons). */
    private val CHAT_TOP = 104

    enum class Mood(val clip: Int, val head: Int) {
        IDLE(R.raw.pet_idle, R.raw.pet_head_idle), THINKING(R.raw.pet_thinking, R.raw.pet_head_thinking),
        TALKING(R.raw.pet_talking, R.raw.pet_head_talking), HAPPY(R.raw.pet_happy, R.raw.pet_head_happy),
        ASLEEP(R.raw.pet_asleep, R.raw.pet_head_asleep), WINK(R.raw.pet_happy, R.raw.pet_head_wink),
    }

    /**
     * The goblin pet: plays the mood's loop (animated WebP, decoded by Android itself). HAPPY plays twice, then he
     * settles back to IDLE. Tap him and he hops ([onTap] hears it too, e.g. to wake him).
     */
    @Composable
    private fun GoblinPet(size: Int, mood: Mood = Mood.IDLE, head: Boolean = false, onTap: () -> Unit = {}) {
        var shown by remember { mutableStateOf(mood) }
        var pokes by remember { androidx.compose.runtime.mutableIntStateOf(0) }
        LaunchedEffect(mood) { shown = mood }
        androidx.compose.ui.viewinterop.AndroidView(
            factory = { ctx -> android.widget.ImageView(ctx).apply { contentDescription = "Goblin" } },
            update = { view ->
                if (view.tag != shown to pokes) {
                    view.tag = shown to pokes
                    val d = android.graphics.ImageDecoder.decodeDrawable(
                        android.graphics.ImageDecoder.createSource(view.resources, if (head) shown.head else shown.clip))
                    if (d is android.graphics.drawable.AnimatedImageDrawable) {
                        if (shown == Mood.HAPPY || shown == Mood.WINK) {   // a gesture: once (a hop twice), then back to idle
                            d.repeatCount = if (shown == Mood.HAPPY) 1 else 0
                            d.registerAnimationCallback(object : android.graphics.drawable.Animatable2.AnimationCallback() {
                                override fun onAnimationEnd(drawable: android.graphics.drawable.Drawable?) { shown = Mood.IDLE }
                            })
                        }
                        d.start()
                    }
                    view.setImageDrawable(d)
                }
            },
            modifier = (if (head) Modifier.size(width = (size * 2).dp, height = size.dp) else Modifier.size(size.dp)).clickable(interactionSource = null, indication = null) { shown = if (head && pokes % 2 == 1) Mood.WINK else Mood.HAPPY; pokes++; onTap() },
        )
    }

    /**
     * The chat's search (DECISIONS 56): a field over the chat's top, every session's list searched as he types (all his
     * words, any order), newest first. A result opens its session and scrolls to the item.
     */
    @Composable
    private fun BoxScope.ChatSearch(session: String, onClose: () -> Unit) {
        val p = LocalPalette.current
        val q = AppState.chatSearch[session].orEmpty()
        val focus = remember { androidx.compose.ui.focus.FocusRequester() }
        LaunchedEffect(Unit) { AppState.searchResults.clear(); focus.requestFocus() }
        LaunchedEffect(q) { kotlinx.coroutines.delay(350); service?.search(q) }
        val zone = remember { java.time.ZoneId.systemDefault() }
        val now = remember { java.time.Instant.now() }
        Column(Modifier.align(Alignment.TopCenter).fillMaxWidth().background(p.background).padding(horizontal = 12.dp, vertical = 10.dp)) {
            Row(Modifier.fillMaxWidth().height(48.dp).clip(CircleShape).background(p.card).border(1.dp, p.border, CircleShape)
                .padding(start = 16.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Outlined.Search, null, Modifier.size(18.dp), tint = p.mutedForeground)
                Spacer(Modifier.width(10.dp))
                Box(Modifier.weight(1f)) {
                    if (q.isEmpty()) Text("Search the chat", style = MaterialTheme.typography.bodyLarge, color = p.mutedForeground)
                    BasicTextField(q, { AppState.chatSearch[session] = it }, Modifier.fillMaxWidth().focusRequester(focus), singleLine = true,
                        textStyle = MaterialTheme.typography.bodyLarge.copy(color = p.foreground), cursorBrush = SolidColor(p.accentInk))
                }
                IconButton(onClick = { AppState.searchResults.clear(); onClose() }) { Icon(Icons.Outlined.Close, "Close the search", Modifier.size(20.dp), tint = p.foreground) }
            }
            val results = AppState.searchResults.toList()
            if (q.isNotBlank()) Column(Modifier.padding(top = 8.dp).fillMaxWidth().heightIn(max = 420.dp).clip(RoundedCornerShape(14.dp)).background(p.card)
                .border(1.dp, p.border, RoundedCornerShape(14.dp))) {
                when {
                    results.isEmpty() && AppState.searching.value -> Text("Searching…", style = MaterialTheme.typography.bodyMedium, color = p.mutedForeground, modifier = Modifier.padding(16.dp))
                    results.isEmpty() -> Text("Nothing found", style = MaterialTheme.typography.bodyMedium, color = p.mutedForeground, modifier = Modifier.padding(16.dp))
                    else -> LazyColumn {
                        items(results) { hit ->
                            Column(Modifier.fillMaxWidth().clickable {
                                onClose()
                                service?.jumpTo(hit)
                                // Bolin's chat is on his tab (he is not a session the chat can show).
                                if (Overview.searchOpens(hit.session, AppState.active.value, AppState.chief.value?.name) == Overview.Opens.CHIEF) goTab(Tab.BOLIN)
                            }.padding(horizontal = 16.dp, vertical = 10.dp)) {
                                val who = when (hit.item.role) { "you" -> "You"; "tools" -> "Tools"; "note" -> "Note"; else -> "Claude" }
                                val day = dev.crittercodes.goblinworks.voice.core.Chat.dayLabel(hit.item.ts, now, zone)
                                Text(listOfNotNull(hit.session, who, day).joinToString(" · "), style = MaterialTheme.typography.labelSmall, color = p.mutedForeground)
                                Text(if (hit.item.role == "tools") dev.crittercodes.goblinworks.voice.core.Chat.toolTitle(hit.item) else hit.item.text,
                                    style = MaterialTheme.typography.bodyMedium, color = p.foreground, maxLines = 2, overflow = TextOverflow.Ellipsis)
                            }
                        }
                    }
                }
            }
        }
    }

    /** "Read up to here": a thin line with a word, above the first item he hasn't seen on this phone. */
    @Composable
    private fun UnreadLine() {
        val p = LocalPalette.current
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f).height(1.dp).background(p.amber.copy(alpha = 0.6f)))
            Text("New", style = MaterialTheme.typography.labelSmall, color = p.amber, modifier = Modifier.padding(horizontal = 8.dp))
            Box(Modifier.weight(1f).height(1.dp).background(p.amber.copy(alpha = 0.6f)))
        }
    }

    /** A turn's tool activity, folded to one line ("Ran 6 commands, edited 2 files"); a tap shows each tool. */
    @Composable
    private fun ToolLine(m: Protocol.HistoryItem, time: String = "") {
        val p = LocalPalette.current
        var open by remember(m.key) { mutableStateOf(false) }
        Column(Modifier.fillMaxWidth().padding(start = 48.dp).animateContentSize()) {
            Row(Modifier.clip(RoundedCornerShape(10.dp)).clickable { open = !open }.padding(vertical = 4.dp, horizontal = 6.dp),
                verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Outlined.Code, null, Modifier.size(14.dp), tint = p.mutedForeground)
                Spacer(Modifier.width(6.dp))
                Text(dev.crittercodes.goblinworks.voice.core.Chat.toolTitle(m), style = MaterialTheme.typography.bodySmall, color = p.mutedForeground)
                Text(if (open) "  ▴" else "  ▾", style = MaterialTheme.typography.bodySmall, color = p.mutedForeground)
                if (time.isNotEmpty()) Text("  · $time", style = MaterialTheme.typography.labelSmall, color = p.mutedForeground)
            }
            if (open) Column(Modifier.padding(start = 26.dp, top = 2.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                for (t in m.tools) Text(if (t.detail != null) "${t.name}  ${t.detail}" else t.name, style = MaterialTheme.typography.bodySmall.copy(fontFamily = FontFamily.Monospace),
                    color = p.mutedForeground, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }

    /** "Continued from an earlier conversation": a quiet centred pill. */
    @Composable
    private fun Note(text: String) {
        val p = LocalPalette.current
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
            Text(text, style = MaterialTheme.typography.bodySmall, color = p.mutedForeground,
                modifier = Modifier.background(p.muted.copy(alpha = 0.5f), CircleShape).padding(horizontal = 12.dp, vertical = 4.dp))
        }
    }

    /** C1 */
    @Composable
    private fun Greeting(session: String) {
        val p = LocalPalette.current
        Column(Modifier.fillMaxSize().padding(24.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
            Spacer(Modifier.height(CHAT_TOP.dp / 2))
            Text("Ready when you are!", style = MaterialTheme.typography.headlineSmall, color = p.foreground, textAlign = TextAlign.Center)
            Spacer(Modifier.height(8.dp))
            Text("Ask GoblinWorks anything, or pick a task. Tap your glasses to talk to $session.", style = MaterialTheme.typography.bodyLarge,
                color = p.mutedForeground, textAlign = TextAlign.Center)
            Spacer(Modifier.height(20.dp))
            Suggestions()
        }
    }

    /** Concept C: the starting tasks under the greeting, icon + words in an outlined pill. */
    @OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
    @Composable
    private fun Suggestions() {
        val p = LocalPalette.current
        androidx.compose.foundation.layout.FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
            verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
            for ((icon, label, ask) in listOf(
                Triple(Icons.Outlined.Settings, "Run a health check", "Run a health check."),
                Triple(Icons.Outlined.Code, "Review a PR", "Which pull requests are open, and is any of them ready for me to review?"),
                Triple(Icons.Outlined.Bolt, "Start a task", "I want to start a new task. Ask me what it is."),
            )) Row(Modifier.clip(RoundedCornerShape(14.dp)).background(p.card).border(1.dp, p.border, RoundedCornerShape(14.dp))
                .clickable { service?.sendText(ask) }.padding(horizontal = 14.dp, vertical = 11.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(icon, null, Modifier.size(18.dp), tint = p.accentInk)
                Spacer(Modifier.width(8.dp))
                Text(label, style = MaterialTheme.typography.labelLarge, color = p.foreground)
            }
        }
    }

    /** C3: right, up to 80 %, rounded 16 (bottom-right 8), thin border, gradient secondary → muted. */
    @Composable
    private fun OwnerBubble(m: Protocol.HistoryItem, time: String = "") {
        val p = LocalPalette.current
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.End) {
            if (m.images.isNotEmpty()) Row(Modifier.padding(bottom = 6.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                for (path in m.images.take(3)) RemotePicture(path, 110)
                if (m.images.size > 3) Text("+${m.images.size - 3}", style = MaterialTheme.typography.labelLarge, color = p.mutedForeground, modifier = Modifier.align(Alignment.CenterVertically))
            }
            if (m.pasted > 0) Row(Modifier.padding(bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Outlined.Image, null, Modifier.size(14.dp), tint = p.mutedForeground)
                Spacer(Modifier.width(4.dp))
                Text(if (m.pasted == 1) "1 picture" else "${m.pasted} pictures", style = MaterialTheme.typography.bodySmall, color = p.mutedForeground)
            }
            // Long-press selects the words (and offers Copy).
            if (m.text.isNotBlank()) androidx.compose.foundation.text.selection.SelectionContainer {
                Text(m.text, style = MaterialTheme.typography.bodyLarge, color = p.foreground,
                    modifier = Modifier.widthIn(max = 300.dp)
                        .background(Brush.linearGradient(listOf(p.secondary, p.muted)), RoundedCornerShape(16.dp, 16.dp, 8.dp, 16.dp))
                        .border(1.dp, p.border.copy(alpha = 0.5f), RoundedCornerShape(16.dp, 16.dp, 8.dp, 16.dp))
                        .padding(horizontal = 14.dp, vertical = 8.dp))
            }
            if (time.isNotEmpty() && !m.viaVoice && !m.viaBolin) Text(time, style = MaterialTheme.typography.labelSmall, color = p.mutedForeground,
                modifier = Modifier.padding(top = 4.dp, end = 4.dp))
            // His Approve on Bolin's proposal (DECISIONS 66): his word, that came through Bolin.
            if (m.viaBolin) Row(Modifier.padding(top = 4.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                androidx.compose.foundation.Image(androidx.compose.ui.res.painterResource(R.drawable.goblin_head), null, Modifier.size(12.dp))
                Spacer(Modifier.width(3.dp))
                Text(if (time.isNotEmpty()) "you approved, via Bolin · $time" else "you approved, via Bolin", style = MaterialTheme.typography.bodySmall, color = p.mutedForeground)
            }
            if (m.viaVoice) Row(Modifier.padding(top = 4.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Outlined.Mic, null, Modifier.size(12.dp), tint = p.mutedForeground)
                Spacer(Modifier.width(3.dp))
                Text(if (time.isNotEmpty()) "via Goblinworks \u00b7 $time" else "via Goblinworks", style = MaterialTheme.typography.bodySmall, color = p.mutedForeground)
            }
        }
    }

    /**
     * A picture or file on the hub, loaded in the background (with the token), rounded like the bubbles. A tap opens it;
     * a long-press, or the small button in its corner, offers Open, Save and Share (request 38, 2026-12-15).
     */
    @OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
    @Composable
    private fun RemotePicture(path: String, size: Int) {
        val p = LocalPalette.current
        var menu by remember(path) { mutableStateOf(false) }
        val shape = RoundedCornerShape(12.dp)
        val tile = Modifier.size(size.dp).clip(shape)
            .combinedClickable(onClick = { remoteFile(path, RemoteAction.Open) }, onLongClick = { menu = true }, onLongClickLabel = "Save or share")
            .background(p.muted, shape).border(1.dp, p.border.copy(alpha = 0.5f), shape)
        Box {
            if (!Pictures.isPicturePath(path)) {   // a file (2026-12-14): its name, not a picture
                Box(tile.padding(8.dp), contentAlignment = Alignment.Center) {
                    Text(Pictures.shownName(path), style = MaterialTheme.typography.labelMedium, color = p.foreground, maxLines = 4, overflow = TextOverflow.Ellipsis)
                }
            } else {
                var bmp by remember(path) { mutableStateOf<android.graphics.Bitmap?>(null) }
                LaunchedEffect(path) { bmp = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { Pictures.load(this@MainActivity, path) } }
                Box(tile, contentAlignment = Alignment.Center) {
                    val b = bmp
                    if (b != null) androidx.compose.foundation.Image(b.asImageBitmap(), null, Modifier.size(size.dp).clip(shape),
                        contentScale = androidx.compose.ui.layout.ContentScale.Crop)
                    else Icon(Icons.Outlined.Image, null, Modifier.size(20.dp), tint = p.mutedForeground)
                }
            }
            // the small button: the same menu, for whoever doesn't know the long-press
            Icon(Icons.Outlined.Download, "Save or share ${Pictures.shownName(path)}",
                Modifier.align(Alignment.TopEnd).padding(4.dp).size(24.dp).clip(CircleShape).background(p.card.copy(alpha = 0.85f))
                    .clickable { menu = true }.padding(4.dp), tint = p.foreground)
            androidx.compose.material3.DropdownMenu(menu, { menu = false }) {
                androidx.compose.material3.DropdownMenuItem({ Text("Open") }, { menu = false; remoteFile(path, RemoteAction.Open) },
                    leadingIcon = { Icon(Icons.AutoMirrored.Outlined.OpenInNew, null) })
                androidx.compose.material3.DropdownMenuItem({ Text("Save") }, { menu = false; remoteFile(path, RemoteAction.Save) },
                    leadingIcon = { Icon(Icons.Outlined.Download, null) })
                androidx.compose.material3.DropdownMenuItem({ Text("Share") }, { menu = false; remoteFile(path, RemoteAction.Share) },
                    leadingIcon = { Icon(Icons.Outlined.Share, null) })
            }
        }
    }

    private enum class RemoteAction { Open, Save, Share }

    /**
     * A file or picture on the hub, fetched with the token into the cache (2026-12-14), then: opened in another app, or
     * shared through the system's share sheet — both through the FileProvider, read only — or kept on the phone
     * (Pictures.save: Pictures, Movies or Downloads; request 38). Its type from its name. What went wrong, or "Saved to
     * …", in the toast.
     */
    private fun remoteFile(path: String, action: RemoteAction) {
        val name = Pictures.shownName(path)
        lifecycleScope.launch {
            val file = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { Pictures.download(this@MainActivity, path) }
            if (file == null) { AppState.error.value = "Could not fetch $name"; return@launch }
            if (action == RemoteAction.Save) {
                val r = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { runCatching { Pictures.save(this@MainActivity, file, name) } }
                AppState.error.value = r.getOrElse { "Could not save $name" + (it.message?.let { m -> ": $m" } ?: "") }
                return@launch
            }
            val uri = androidx.core.content.FileProvider.getUriForFile(this@MainActivity, "$packageName.files", file)
            val type = Pictures.mimeOf(name).let { if (it == "application/octet-stream" && action == RemoteAction.Open) "*/*" else it }
            val intent = if (action == RemoteAction.Open) Intent(Intent.ACTION_VIEW).setDataAndType(uri, type)
                else Intent(Intent.ACTION_SEND).setType(type).putExtra(Intent.EXTRA_STREAM, uri)
                    .apply { clipData = android.content.ClipData.newRawUri(name, uri) }
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            val nothing = if (action == RemoteAction.Open) "Nothing on this phone opens $name" else "Nothing on this phone can share $name"
            // Only for Open: the manifest makes viewers visible, not share targets, so a Share check would see none (review of #45)
            if (action == RemoteAction.Open && packageManager.queryIntentActivities(intent, 0).isEmpty()) { AppState.error.value = nothing; return@launch }
            try { startActivity(Intent.createChooser(intent, name)) }
            catch (e: android.content.ActivityNotFoundException) { AppState.error.value = nothing }
        }
    }

    /** The answer's avatar: the goblin's head in a lime-edged tile (concept D). */
    @Composable
    private fun Avatar() {
        val p = LocalPalette.current
        Box(Modifier.size(36.dp).clip(RoundedCornerShape(10.dp)).background(p.muted).border(1.5.dp, p.accent.copy(alpha = 0.8f), RoundedCornerShape(10.dp)),
            contentAlignment = Alignment.Center) {
            androidx.compose.foundation.Image(androidx.compose.ui.res.painterResource(R.drawable.goblin_head), null, Modifier.size(32.dp))
        }
    }

    /** C4: the avatar, then the answer full width, markdown rendered. */
    @OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
    @Composable
    private fun ClaudeMessage(m: Protocol.HistoryItem, time: String = "") {
        val p = LocalPalette.current
        Row(Modifier.fillMaxWidth().animateContentSize()) {
            Avatar()
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                // Long-press selects the words, code blocks included (and offers Copy).
                androidx.compose.foundation.text.selection.SelectionContainer { MessageBody(m.text) }
                // files the session sent with it (2026-12-14): pictures as pictures, others by name; a tap opens one
                if (m.images.isNotEmpty()) androidx.compose.foundation.layout.FlowRow(Modifier.padding(top = 8.dp),
                    horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    for (path in m.images) RemotePicture(path, 96)
                }
                Row(Modifier.padding(top = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.AutoMirrored.Outlined.VolumeUp, "Read this aloud", Modifier.size(32.dp).clip(CircleShape).clickable { service?.playText(m.text) }.padding(7.dp),
                        tint = p.mutedForeground)
                    if (time.isNotEmpty()) Text(time, style = MaterialTheme.typography.labelSmall, color = p.mutedForeground)
                }
            }
        }
    }

    /**
     * An answer: its prose as markdown, its ``` code blocks as monospace boxes that scroll sideways, lines and
     * indentation exactly as written.
     */
    @Composable
    private fun MessageBody(text: String) {
        val p = LocalPalette.current
        val blocks = remember(text) { dev.crittercodes.goblinworks.voice.core.ChatText.blocks(text) }
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            for (b in blocks) when (b) {
                is dev.crittercodes.goblinworks.voice.core.ChatText.Block.Prose ->
                    Text(markdown(b.text, p), style = MaterialTheme.typography.bodyLarge, color = p.foreground)
                is dev.crittercodes.goblinworks.voice.core.ChatText.Block.Code -> {
                    // A copy button on every code block (the owner, 2026-12-13: "code blocks need a copy button").
                    val ctx = LocalContext.current
                    var copied by remember(b.code) { mutableStateOf(false) }
                    LaunchedEffect(copied) { if (copied) { kotlinx.coroutines.delay(1500); copied = false } }
                    Box(Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(p.secondary)
                        .border(1.dp, p.border.copy(alpha = 0.6f), RoundedCornerShape(10.dp))) {
                        Box(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState())
                            .padding(start = 12.dp, end = 44.dp, top = 10.dp, bottom = 10.dp)) {
                            Text(b.code, style = MaterialTheme.typography.bodySmall.copy(fontFamily = FontFamily.Monospace, lineHeight = 18.sp),
                                color = p.foreground, softWrap = false)
                        }
                        IconButton(onClick = {
                            val cm = ctx.getSystemService(android.content.ClipboardManager::class.java)
                            cm?.setPrimaryClip(android.content.ClipData.newPlainText("code", b.code)); copied = true
                        }, modifier = Modifier.align(Alignment.TopEnd).padding(4.dp).size(32.dp).background(p.secondary, CircleShape)) {
                            Icon(if (copied) Icons.Outlined.Check else Icons.Outlined.ContentCopy,
                                if (copied) "Copied" else "Copy code", Modifier.size(16.dp),
                                tint = if (copied) p.accentInk else p.mutedForeground)
                        }
                    }
                }
            }
        }
    }

    /** While an answer is read aloud, or paused: where it is, pause or continue, repeat, close. */
    @Composable
    private fun PlayerBar() {
        val p = LocalPalette.current
        val pb = AppState.playing.value ?: return
        val state = AppState.playState.value
        if (state == "done") return
        val at = AppState.playingAt.intValue.coerceIn(0, (pb.sentences.size - 1).coerceAtLeast(0))
        Row(Modifier.padding(horizontal = 16.dp).fillMaxWidth().background(p.card, RoundedCornerShape(12.dp))
            .border(1.dp, p.border.copy(alpha = 0.6f), RoundedCornerShape(12.dp)).padding(start = 12.dp, end = 4.dp, top = 4.dp, bottom = 4.dp),
            verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(if (state == "paused") "Paused · ${at + 1} of ${pb.sentences.size}" else "Reading · ${at + 1} of ${pb.sentences.size}",
                    style = MaterialTheme.typography.labelMedium, color = if (state == "paused") p.amber else p.mutedForeground)
                Text(pb.sentences.getOrElse(at) { "" }, style = MaterialTheme.typography.bodySmall, color = p.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            if (state == "speaking") IconButton(onClick = { service?.pausePlayback() }) { Icon(Icons.Outlined.Pause, "Pause", Modifier.size(20.dp), tint = p.foreground) }
            else IconButton(onClick = { service?.resumePlayback() }) { Icon(Icons.Outlined.PlayArrow, "Continue", Modifier.size(22.dp), tint = p.foreground) }
            IconButton(onClick = { service?.repeatPlayback() }) { Icon(Icons.Outlined.Replay, "Repeat", Modifier.size(20.dp), tint = p.foreground) }
            IconButton(onClick = { service?.pausePlayback(); AppState.playState.value = "done" }) { Icon(Icons.Outlined.Close, "Close", Modifier.size(18.dp), tint = p.mutedForeground) }
        }
    }

    /** C5 */
    @Composable
    private fun Working(activity: String?) {
        val p = LocalPalette.current
        // What Claude is doing when the session's hooks say ("Running tests…"); else a new fun word every couple of
        // seconds. A light sweeps across it either way: it's alive, not hung.
        val doing = dev.crittercodes.goblinworks.voice.core.ChatText.doing(activity)
        var i by remember { mutableStateOf((THINKING.indices).random()) }
        LaunchedEffect(Unit) { while (true) { kotlinx.coroutines.delay(2200); i = (i + 1 + (0 until THINKING.size - 1).random()) % THINKING.size } }
        val sweep = androidx.compose.animation.core.rememberInfiniteTransition(label = "shimmer")
        val x by sweep.animateFloat(-200f, 700f, androidx.compose.animation.core.infiniteRepeatable(
            androidx.compose.animation.core.tween(1600, easing = androidx.compose.animation.core.LinearEasing)), label = "x")
        val shine = Brush.linearGradient(listOf(p.mutedForeground, p.foreground, p.mutedForeground),
            start = androidx.compose.ui.geometry.Offset(x, 0f), end = androidx.compose.ui.geometry.Offset(x + 200f, 0f))
        Row(verticalAlignment = Alignment.CenterVertically) {
            GoblinPet(30, Mood.THINKING, head = true); Spacer(Modifier.width(8.dp))
            androidx.compose.animation.AnimatedContent(doing ?: THINKING[i], label = "word",
                transitionSpec = { (androidx.compose.animation.fadeIn() togetherWith androidx.compose.animation.fadeOut()) }) { word ->
                Text("$word…", style = MaterialTheme.typography.bodyLarge.copy(brush = shine))
            }
        }
    }

    /**
     * The owner's mockup (DECISIONS 26): a round + (pictures) on the left, a one-line pill with the mic inside, a round
     * lime send on the right. What is happening (listening, sending, in a call, speaking) shows in a line above it.
     * [to]: Bolin's tab (DECISIONS 64): words, the mic and pictures go to him (pictures: the owner, 2026-12-13), his own
     * picked list so Chat's and his never mix.
     */
    @Composable
    private fun Composer(to: String? = null) {
        val p = LocalPalette.current
        // his words live in AppState.drafts itself, by session (and Bolin), never a copy: switching, closing, another
        // page, all keep each box its own; kept across restarts (Drafts; the owner, 2026-12-13)
        val draftKey = to ?: AppState.active.value.orEmpty()
        var text by Drafts.Field(AppState.drafts, draftKey)
        val picked = if (to != null) AppState.pickedChief else AppState.picked
        var sending by remember { mutableStateOf(false) }
        val pick = androidx.activity.compose.rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(6)) { uris ->
            picked.addAll(uris.filter { it !in picked }.take(6 - picked.size))
        }
        // any file (2026-12-14, the owner: "no files, like an md"): the system's file picker; kept readable for sending
        val pickFiles = androidx.activity.compose.rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
            picked.addAll(uris.filter { it !in picked }.take(6 - picked.size))
        }
        var addMenu by remember { mutableStateOf(false) }
        val scope = androidx.compose.runtime.rememberCoroutineScope()
        val listening = AppState.listening.value
        val calling = AppState.conversation.value
        Column(Modifier.padding(horizontal = 12.dp, vertical = 8.dp).fillMaxWidth()) {
            if (picked.isNotEmpty()) Row(Modifier.horizontalScroll(rememberScrollState()).padding(start = 4.dp, bottom = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for (u in picked.toList()) Box {
                    var thumb by remember(u) { mutableStateOf<android.graphics.Bitmap?>(null) }
                    LaunchedEffect(u) { thumb = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
                        runCatching { contentResolver.loadThumbnail(u, android.util.Size(240, 240), null) }.getOrNull() } }
                    Box(Modifier.size(64.dp).background(p.muted, RoundedCornerShape(10.dp)).clip(RoundedCornerShape(10.dp))) {
                        thumb?.let { androidx.compose.foundation.Image(it.asImageBitmap(), null, Modifier.size(64.dp), contentScale = androidx.compose.ui.layout.ContentScale.Crop) }
                            ?: Text(remember(u) { Pictures.nameOf(this@MainActivity, u) }, style = MaterialTheme.typography.labelSmall, color = p.foreground,
                                maxLines = 3, overflow = TextOverflow.Ellipsis, modifier = Modifier.align(Alignment.Center).padding(4.dp))
                    }
                    Box(Modifier.align(Alignment.TopEnd).padding(3.dp).size(20.dp).background(p.background.copy(alpha = 0.8f), CircleShape)
                        .clickable { picked.remove(u) }, contentAlignment = Alignment.Center) {
                        Icon(Icons.Outlined.Close, "Remove", Modifier.size(12.dp), tint = p.foreground)
                    }
                }
            }
            val session = if (to == null) activeSession() else null
            // A session whose Claude isn't up: "Starting session…" just after he started it, else "Session not running".
            var now by remember { androidx.compose.runtime.mutableLongStateOf(System.currentTimeMillis()) }
            LaunchedEffect(session?.name, session?.connected) {
                while (session?.connected == false) { now = System.currentTimeMillis(); kotlinx.coroutines.delay(5_000) }
            }
            val sessionLine = session?.let { ChatText.sessionLine(it.connected, AppState.startedAt[it.name], now) }
            val status = when {
                sending -> "Sending…" to p.mutedForeground
                AppState.micDenied.value -> "The microphone isn't allowed · tap to allow it" to p.amber
                !AppState.connected.value -> dev.crittercodes.goblinworks.voice.core.LinkState.chatLine(AppState.link.value) to p.amber
                to != null && AppState.chief.value?.connected == false -> "Bolin is offline" to p.amber
                to != null && listening -> "Listening · to Bolin" to p.amber
                to != null -> null
                sessionLine != null -> sessionLine to (if (sessionLine.startsWith("Starting")) p.mutedForeground else p.amber)
                listening -> "Listening" to p.amber
                AppState.speaking.value -> "Speaking · tap the mic to stop" to p.mutedForeground
                calling -> "In a call" to p.accentInk
                else -> null
            }
            if (status != null) Text(status.first, style = MaterialTheme.typography.labelMedium, color = status.second,
                modifier = Modifier.padding(start = 64.dp, bottom = 6.dp).clickable(enabled = !sending) {
                    when {
                        AppState.micDenied.value -> askMicAgain()
                        AppState.link.value == dev.crittercodes.goblinworks.voice.core.LinkState.Link.REFUSED ||
                            AppState.link.value == dev.crittercodes.goblinworks.voice.core.LinkState.Link.NOT_SET_UP -> go(Page.Settings)
                        !AppState.connected.value -> service?.reconnectNow() ?: startIfReady()
                    }
                })
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(48.dp).clip(CircleShape).border(1.dp, p.border, CircleShape)
                    .clickable(enabled = picked.size < 6 && !sending) { addMenu = true },
                    contentAlignment = Alignment.Center) {
                    Icon(Icons.Outlined.Add, "Add pictures or files", Modifier.size(22.dp), tint = p.foreground)
                    androidx.compose.material3.DropdownMenu(addMenu, { addMenu = false }) {
                        androidx.compose.material3.DropdownMenuItem({ Text("Pictures") }, {
                            addMenu = false; pick.launch(androidx.activity.result.PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) })
                        androidx.compose.material3.DropdownMenuItem({ Text("Files") }, { addMenu = false; pickFiles.launch(arrayOf("*/*")) })
                    }
                }
                Spacer(Modifier.width(8.dp))
                Row(Modifier.weight(1f).heightIn(min = 52.dp).background(p.card, RoundedCornerShape(26.dp)).border(1.dp, p.border, RoundedCornerShape(26.dp))
                    .padding(start = 18.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.weight(1f).padding(vertical = 12.dp)) {
                        if (text.isEmpty()) Text(if (to != null) "Message Bolin…" else if (listening) "Listening…" else "Ask GoblinWorks anything…", style = MaterialTheme.typography.bodyLarge,
                            color = p.mutedForeground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        BasicTextField(text, { text = it }, Modifier.fillMaxWidth(), textStyle = MaterialTheme.typography.bodyLarge.copy(color = p.foreground),
                            cursorBrush = SolidColor(p.accentInk), maxLines = 6)
                    }
                    // Round 3: in a call this cancels only the turn it listens for; the call button ends the call.
                    // On Bolin's tab the mic sends to him (DECISIONS 66): the same path, his name on the words.
                    IconButton(onClick = { if (service != null) VoiceService.mic(this@MainActivity, to) else startIfReady() }) {
                        Icon(Icons.Outlined.Mic, if (listening) "Stop listening" else "Talk", Modifier.size(22.dp), tint = if (listening) p.amber else p.foreground)
                    }
                }
                Spacer(Modifier.width(8.dp))
                // While Claude works and nothing is typed, the send button stops the turn (■).
                val stop = session?.working == true && text.isBlank() && picked.isEmpty() && !sending
                val can = stop || (text.isNotBlank() || picked.isNotEmpty()) && !sending
                Box(Modifier.size(52.dp).clip(CircleShape).background(p.accent)
                    .clickable(enabled = can) {
                        // A quick second tap after Send was meant for Send: it never stops the turn just started.
                        if (stop) { if (ChatText.canStop(System.currentTimeMillis(), AppState.lastSendMs.longValue)) session?.let { service?.interrupt(it.name) } }
                        // The words stay in the box unless they went (offline: the toast says so).
                        else if (picked.isEmpty()) { if (service?.sendText(text, to) == true) text = "" else if (service == null) AppState.error.value = "Not connected to the server" }
                        else {
                            val words = text; val uris = picked.toList()
                            sending = true
                            scope.launch {
                                val r = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { runCatching { Pictures.send(this@MainActivity, words, uris, to) } }
                                sending = false
                                r.onSuccess { id -> if (to != null) service?.askedChief(id); Drafts.sent(AppState.drafts, draftKey); picked.clear(); AppState.lastSendMs.longValue = System.currentTimeMillis() }.onFailure { AppState.error.value = it.message ?: "Sending failed" }
                            }
                        }
                    }, contentAlignment = Alignment.Center) {
                    if (stop) Icon(Icons.Filled.Stop, "Stop Claude", Modifier.size(24.dp), tint = p.onAccent)
                    else Icon(Icons.AutoMirrored.Outlined.Send, "Send", Modifier.size(22.dp), tint = p.onAccent.copy(alpha = if (can) 1f else 0.45f))
                }
            }
        }
    }

    // ================================================================ cards (K1–K6)

    /** K1: rounded 12, border, card fill, a header strip with a count, a divider. */
    @Composable
    private fun KCard(title: String? = null, count: Int? = null, action: (@Composable () -> Unit)? = null, content: @Composable ColumnScope.() -> Unit) {
        val p = LocalPalette.current
        Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(20.dp)).background(p.card).border(1.dp, p.border.copy(alpha = 0.6f), RoundedCornerShape(20.dp))) {
            if (title != null) {
                Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(title, style = MaterialTheme.typography.labelLarge, color = p.foreground)
                    if (count != null) {
                        Spacer(Modifier.width(8.dp))
                        Text("$count", style = MaterialTheme.typography.labelMedium.copy(fontSize = 11.sp), color = p.mutedForeground,
                            modifier = Modifier.background(p.muted, CircleShape).padding(horizontal = 7.dp, vertical = 1.dp))
                    }
                    Spacer(Modifier.weight(1f))
                    action?.invoke()
                }
                HorizontalDivider(color = p.border.copy(alpha = 0.5f))
            }
            Column(Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp), content = content)
        }
    }

    /** K2 */
    @Composable
    private fun CardEmpty(text: String) = Text(text, style = MaterialTheme.typography.bodyMedium, color = LocalPalette.current.mutedForeground,
        textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(vertical = 22.dp))

    /** K4: rounded 12, border, title and a muted second line. */
    @Composable
    // `trailing` comes before `onClick`, so a trailing lambda is always the tap action: one that draws must be named, and a
    // tap action can never be taken for drawing code (which would run it on every redraw).
    private fun KRow(title: String, sub: String, trailing: @Composable () -> Unit = {}, onClick: (() -> Unit)? = null) {
        val p = LocalPalette.current
        Row(Modifier.fillMaxWidth().background(p.card, RoundedCornerShape(12.dp)).border(1.dp, p.border.copy(alpha = 0.6f), RoundedCornerShape(12.dp))
            .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier).padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(title, style = MaterialTheme.typography.labelLarge, color = p.foreground, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Text(sub, style = MaterialTheme.typography.bodySmall, color = p.mutedForeground, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 2.dp))
            }
            trailing()
        }
    }

    @Composable
    private fun ColumnScope.PageBody(barPad: Boolean = true, content: androidx.compose.foundation.lazy.LazyListScope.() -> Unit) =
        LazyColumn(Modifier.weight(1f).fillMaxWidth(), contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 16.dp,
            bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(14.dp), content = content)

    @Composable
    private fun ColumnScope.EmptyPage(title: String, sub: String, onClick: (() -> Unit)? = null) {
        val p = LocalPalette.current
        Column(Modifier.weight(1f).fillMaxWidth().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Spacer(Modifier.height(32.dp))
            GoblinPet(64, Mood.IDLE, head = true)
            Spacer(Modifier.height(12.dp))
            Text(title, style = MaterialTheme.typography.bodyLarge, color = p.foreground, textAlign = TextAlign.Center)
            Text(sub, style = MaterialTheme.typography.bodyMedium, color = p.mutedForeground.copy(alpha = 0.8f), textAlign = TextAlign.Center)
            if (onClick != null) { Spacer(Modifier.height(16.dp)); Box(Modifier.widthIn(max = 220.dp)) { LimeButton("New project", onClick = onClick) } }
        }
    }

    /** K3: a big number and a muted label. */
    @Composable
    private fun RowScope.Tile(n: Int, label: String, color: Color) {
        val p = LocalPalette.current
        Column(Modifier.weight(1f).background(p.card, RoundedCornerShape(12.dp)).border(1.dp, p.border.copy(alpha = 0.6f), RoundedCornerShape(12.dp)).padding(16.dp)) {
            Text("$n", style = MaterialTheme.typography.headlineSmall, color = color)
            Text(label, style = MaterialTheme.typography.bodyMedium, color = p.mutedForeground)
        }
    }

    // ================================================================ pages

    // ================================================================ the Desk (DECISIONS 78: 77's Inbox and Project home together)

    /**
     * The Desk: **Needs you** first (everything 77's Inbox held, answered in place), then the current project's sections
     * ([projectSections]: Dashboard, Questions, Requests, Sessions, Decisions). Its chips are a row at the bottom, in
     * thumb reach, scrolling sideways: Needs you (with its count), the current project's name (tap: the switcher, to
     * change project), then the sections. No project yet: its sections say so, with Claude usage and a way to start one.
     */
    @Composable
    private fun ColumnScope.DeskPage() {
        val p = LocalPalette.current
        val pr = currentProject()
        val all = inboxItems()
        val needs = AppState.projectSection.value == Desk.NEEDS
        // assets review (request 36): a set's chip, after the project's sections; its page is the hub's, not a project's
        val assetSet = AssetsReview.setOfChip(AppState.projectSection.value)?.let { id -> AppState.assetSets.firstOrNull { it.set == id } }
        if (assetSet != null) {
            Header(assetSet.title, if (assetSet.waiting > 0) "${assetSet.waiting} need${if (assetSet.waiting == 1) "s" else ""} your eye" else "Nothing needs your eye")
            Column(Modifier.weight(1f).fillMaxWidth()) { AssetsPage(assetSet) }
            DeskChips(AppState.projectSection.value, all.size, pr)
            return
        }
        val section = projectSections.firstOrNull { it.id == AppState.projectSection.value } ?: projectSections.first()
        Header(Desk.LABEL, if (needs) (if (all.isEmpty()) "Nothing needs you" else "${all.size} need${if (all.size == 1) "s" else ""} you")
            else listOfNotNull(pr?.name ?: "No project yet", section.label, pr?.let { it.dir?.let { d -> shortDir(d) } ?: "on the hub" }).joinToString(" · "),
            onTitle = if (needs) null else ({ switcherOpen.value = true })) {
            if (needs) RoundAction(Icons.Outlined.Refresh, "Read the hub again", if (AppState.inboxLoading.value) p.mutedForeground else p.foreground) { loadInbox() }
            else RoundAction(Icons.Outlined.UnfoldMore, "Switch project", p.foreground) { switcherOpen.value = true }
        }
        Column(Modifier.weight(1f).fillMaxWidth()) {
            when {
                needs -> NeedsYou(all)
                pr == null -> NoProject()
                else -> section.content(this, pr)
            }
        }
        DeskChips(if (needs) Desk.NEEDS else section.id, all.size, pr)
    }

    /** No project yet: a way to start one (Claude usage is in the switcher, beside Settings). */
    @Composable
    private fun ColumnScope.NoProject() =
        EmptyPage("No project yet", "Start a voice session in a project and its sections show here.") { service?.loadProjects(); go(Page.NewProject) }

    /** The Desk's (Ops') chips, one row, scrolling sideways; the one shown lime: Needs you, then its sections. */
    @Composable
    private fun DeskChips(on: String, count: Int, pr: ProjectRef?) {
        val p = LocalPalette.current
        @Composable fun chip(label: String, sel: Boolean, onClick: () -> Unit) =
            Text(label, style = MaterialTheme.typography.labelLarge, color = if (sel) p.onAccent else p.foreground, maxLines = 1,
                modifier = Modifier.clip(CircleShape).background(if (sel) p.accent else p.card).border(1.dp, if (sel) p.accent else p.border, CircleShape)
                    .clickable(onClick = onClick).padding(horizontal = 14.dp, vertical = 8.dp))
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            // Needs you, then the sections (Desk.chips): project switching is the switcher's (the owner, 2026-12-13)
            for (id in Desk.chips(projectSections.map { it.id })) {
                if (id == Desk.NEEDS) {
                    chip(if (count > 0) "Needs you · $count" else "Needs you", on == Desk.NEEDS) { AppState.projectSection.value = Desk.NEEDS }
                    Box(Modifier.size(1.dp, 22.dp).background(p.border))
                } else projectSections.firstOrNull { it.id == id }?.let { sec -> chip(sec.label, sec.id == on) { AppState.projectSection.value = sec.id } }
            }
            // assets review (request 36): a chip per set the hub keeps, named by its title (from the data), with its queue
            val sets = AppState.assetSets.toList()
            if (sets.isNotEmpty()) Box(Modifier.size(1.dp, 22.dp).background(p.border))
            for (s in sets) {
                val id = AssetsReview.CHIP_PREFIX + s.set
                chip(if (s.waiting > 0) "${s.title} · ${s.waiting}" else s.title, on == id) { AppState.projectSection.value = id }
            }
        }
    }

    // ================================================================ assets review (request 36)

    /**
     * A set of assets the chief sent (request 36; the owner via Bolin, 2026-12-14: "Assets gallery: cards showing the
     * animation GIFs and contact sheets inline … A 'Needs your eye' queue on top"). **Needs your eye** first: each
     * critic-passed asset with its pictures, the critic's notes (tap to open), Approve, and Request changes with an
     * optional note. Then the gallery: every asset as a card, its pictures inline (GIFs animate), a status chip. Read
     * from the hub when it opens and whenever the hub says the set changed.
     */
    @Composable
    private fun ColumnScope.AssetsPage(info: AssetsReview.SetInfo) {
        val p = LocalPalette.current
        var manifest by remember(info.set) { mutableStateOf<AssetsReview.Manifest?>(null) }
        var problem by remember(info.set) { mutableStateOf<String?>(null) }
        val scope = androidx.compose.runtime.rememberCoroutineScope()
        LaunchedEffect(info.set, info.revision, info.receivedAt, info.waiting) {
            val r = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { Assets.manifest(this@MainActivity.applicationContext, info.set) }
            r.onSuccess { manifest = it; problem = null }.onFailure { problem = it.message ?: "Could not read the set" }
        }
        val m = manifest
        if (m == null) { NotYet(if (problem != null) "Couldn't read ${info.title}" else "Reading ${info.title}…", problem ?: "From the hub."); return }
        // each verdict, when taken, lands on the manifest as it is then (not on the one it was given from: Codex on #44)
        fun give(a: AssetsReview.Asset, approved: Boolean, note: String?, done: (String?) -> Unit) {
            scope.launch {
                val r = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { Assets.verdict(this@MainActivity.applicationContext, info.set, a.id, approved, note, a.rev) }
                r.onSuccess { manifest = AssetsReview.afterVerdict(manifest, a, approved); done(null) }.onFailure { done(it.message ?: "Sending failed") }
            }
        }
        val queue = AssetsReview.queue(m)
        PageBody(barPad = false) {
            item { SectionLabel("Needs your eye") }
            if (queue.isEmpty()) item { KCard { CardEmpty("Nothing waits for your eye") } }
            items(queue, key = { "q-" + it.id }) { a -> AssetReviewCard(info.set, m.revision, a, ::give) }
            item { SectionLabel("Gallery") }
            if (m.assets.isEmpty()) item { KCard { CardEmpty("No assets yet") } }
            items(AssetsReview.gallery(m), key = { "g-" + it.id }) { a ->
                KCard(a.name, action = { StatusChip(a.status) }) { AssetPictures(info.set, m.revision, a) }
            }
        }
    }

    /** One asset in Needs your eye: its pictures, the critic's notes (collapsed), Approve and Request changes. */
    @Composable
    private fun AssetReviewCard(set: String, revision: String?, a: AssetsReview.Asset, give: (AssetsReview.Asset, Boolean, String?, (String?) -> Unit) -> Unit) {
        val p = LocalPalette.current
        var notesOpen by remember(a.id) { mutableStateOf(false) }
        var asking by remember(a.id) { mutableStateOf(false) }
        var note by remember(a.id) { mutableStateOf("") }
        var sending by remember(a.id, a.rev) { mutableStateOf(false) }
        var problem by remember(a.id, a.rev) { mutableStateOf<String?>(null) }
        val send = { approved: Boolean -> sending = true; problem = null; give(a, approved, if (approved) null else note) { e -> sending = false; problem = e } }
        KCard(a.name, action = { StatusChip(a.status) }) {
            AssetPictures(set, revision, a)
            a.critic?.let { critic ->
                Text(if (notesOpen) "Critic's notes ▴" else "Critic's notes ▾", style = MaterialTheme.typography.labelMedium, color = p.accentInk,
                    modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable { notesOpen = !notesOpen }.padding(vertical = 4.dp, horizontal = 2.dp))
                if (notesOpen) Text(critic, style = MaterialTheme.typography.bodyMedium, color = p.foreground)
            }
            if (asking) {
                GwField(note, { note = it.take(AssetsReview.NOTE_MAX) }, Modifier.fillMaxWidth(), singleLine = false,
                    placeholder = { Text("What should change? (optional)") })
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Box(Modifier.weight(1f)) { LimeButton(if (sending) "Sending…" else "Send request", enabled = !sending) { send(false) } }
                    Box(Modifier.weight(1f).height(44.dp).clip(RoundedCornerShape(22.dp)).border(1.dp, p.border, RoundedCornerShape(22.dp))
                        .clickable(enabled = !sending) { asking = false }, contentAlignment = Alignment.Center) {
                        Text("Cancel", style = MaterialTheme.typography.labelLarge, color = p.foreground)
                    }
                }
            } else Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Box(Modifier.weight(1f)) { LimeButton(if (sending) "Sending…" else "Approve", enabled = !sending) { send(true) } }
                Box(Modifier.weight(1f).height(44.dp).clip(RoundedCornerShape(22.dp)).border(1.dp, p.amber, RoundedCornerShape(22.dp))
                    .clickable(enabled = !sending) { asking = true }, contentAlignment = Alignment.Center) {
                    Text("Request changes", style = MaterialTheme.typography.labelLarge, color = p.amber)
                }
            }
            problem?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = p.red) }
        }
    }

    /** An asset's status, as a small chip: approved lime, changes amber, the rest muted. */
    @Composable
    private fun StatusChip(status: String) {
        val p = LocalPalette.current
        val color = when (status) { AssetsReview.OWNER_APPROVED -> p.accentInk; AssetsReview.CHANGES_REQUESTED -> p.amber; else -> p.mutedForeground }
        Text(AssetsReview.chip(status), style = MaterialTheme.typography.labelMedium.copy(fontSize = 11.sp), color = color, maxLines = 1,
            modifier = Modifier.border(1.dp, color.copy(alpha = 0.6f), CircleShape).padding(horizontal = 8.dp, vertical = 2.dp))
    }

    /** An asset's pictures inline, each its full width: a GIF (or an animated WebP) plays, a contact sheet shows whole. */
    @Composable
    private fun AssetPictures(set: String, revision: String?, a: AssetsReview.Asset) {
        val p = LocalPalette.current
        if (a.images.isEmpty()) { Text("No pictures", style = MaterialTheme.typography.bodySmall, color = p.mutedForeground); return }
        for (path in a.images) {
            // keyed by the set's revision too (Codex on #44): new artwork under the same path is read anew, never the old
            var drawable by remember(set, revision, path) { mutableStateOf<android.graphics.drawable.Drawable?>(null) }
            var tried by remember(set, revision, path) { mutableStateOf(false) }
            LaunchedEffect(set, revision, path) {
                drawable = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { Assets.drawable(this@MainActivity.applicationContext, set, path, revision) }
                tried = true
            }
            val d = drawable
            if (d == null) Box(Modifier.fillMaxWidth().height(120.dp).clip(RoundedCornerShape(12.dp)).background(p.muted), contentAlignment = Alignment.Center) {
                Text(if (tried) "Couldn't load ${path.substringAfterLast('/')}" else "Loading…", style = MaterialTheme.typography.bodySmall, color = p.mutedForeground)
            } else {
                val ratio = if (d.intrinsicWidth > 0 && d.intrinsicHeight > 0) d.intrinsicWidth.toFloat() / d.intrinsicHeight else 1f
                androidx.compose.ui.viewinterop.AndroidView(
                    factory = { ctx -> android.widget.ImageView(ctx).apply { scaleType = android.widget.ImageView.ScaleType.FIT_CENTER } },
                    update = { v -> if (v.drawable !== d) { v.setImageDrawable(d); (d as? android.graphics.drawable.AnimatedImageDrawable)?.start() } },
                    modifier = Modifier.fillMaxWidth().aspectRatio(ratio.coerceIn(0.25f, 4f)).clip(RoundedCornerShape(12.dp)).background(p.muted))
            }
            Text(path.substringAfterLast('/'), style = MaterialTheme.typography.bodySmall, color = p.mutedForeground, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }

    /** A note for a section the hub doesn't serve yet: what will be here, and why it isn't. */
    @Composable
    private fun ColumnScope.NotYet(title: String, sub: String) {
        val p = LocalPalette.current
        Column(Modifier.weight(1f).fillMaxWidth().padding(32.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
            Text(title, style = MaterialTheme.typography.titleMedium, color = p.foreground, textAlign = TextAlign.Center)
            Spacer(Modifier.height(6.dp))
            Text(sub, style = MaterialTheme.typography.bodyMedium, color = p.mutedForeground, textAlign = TextAlign.Center)
        }
    }

    /** Project › Decisions: a hook. The hub does not serve a project's decisions yet; when it does, they are read here. */
    @Composable
    private fun ColumnScope.ProjectDecisions(pr: ProjectRef) =
        NotYet("Decisions aren't here yet", "${pr.name}'s decisions show here once the hub serves them. For now they are in its docs/DECISIONS.md.")

    /** Project › Dashboard: the old Dashboard tab's content (DECISIONS 27, 59), for this project; its folder is needed. */
    @Composable
    private fun ColumnScope.ProjectDashboard(pr: ProjectRef) {
        val p = LocalPalette.current
        val dir = pr.dir ?: run {
            NotYet("No folder for ${pr.name} here", "The hub keeps ${pr.name}, but this phone's server has no folder of that name. Its Questions and Requests are here.")
            return
        }
        val sessions = AppState.sessions.filter { it.dir == dir }
        val names = sessions.map { it.name }.toSet()
        val info = AppState.projectInfo[dir]
        LaunchedEffect(dir, AppState.tick.intValue / 20) { service?.loadProject(dir) }
        val tick = AppState.tick.intValue
        val recent = remember(tick, dir) { AppState.bySeq.values.filter { it.fromClaude && it.session in names }.sortedByDescending { it.seq }.take(6) }
        PageBody(barPad = false) {
            item {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Tile(sessions.size, "Sessions", p.foreground)
                        Tile(sessions.count { it.working }, "Working", if (sessions.any { it.working }) p.amber else p.foreground)
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Tile(sessions.count { hasNews(it.name) }, "New answers", if (sessions.any { hasNews(it.name) }) p.accentInk else p.foreground)
                        Tile(info?.changes ?: 0, "Uncommitted", if ((info?.changes ?: 0) > 0) p.amber else p.foreground)
                    }
                }
            }
            item {
                KCard("Code", action = {
                    if (info?.github != null) Text("GitHub", style = MaterialTheme.typography.labelMedium, color = p.accentInk,
                        modifier = Modifier.clip(CircleShape).clickable { openLink(info.github) }.padding(horizontal = 8.dp, vertical = 4.dp))
                }) {
                    when {
                        info == null -> CardEmpty("Loading…")
                        !info.git -> CardEmpty("Not a git repository")
                        else -> {
                            KRow("On ${info.branch ?: "a detached head"}", if (info.changes == 0) "Everything committed" else "${info.changes} uncommitted change${if (info.changes == 1) "" else "s"}")
                            for (c in info.commits) KRow(c.subject, "${c.sha} · ${ago(c.ts)}")
                        }
                    }
                }
            }
            item {
                KCard("Sessions", sessions.size) {
                    for (s in sessions) SessionRow(s)
                    KRow("New session here", "Start another voice session in this project", trailing = {
                        Icon(Icons.Outlined.Add, null, Modifier.size(18.dp), tint = p.accentInk) },
                        onClick = { service?.loadConversations(dir); go(Page.NewSession(dir)) })
                }
            }
            item {
                KCard("Recent answers", recent.size) {
                    if (recent.isEmpty()) CardEmpty("Nothing yet")
                    for (m in recent) KRow(m.speak, listOfNotNull(m.session, ago(m.ts)).joinToString(" · "),
                        onClick = { m.session?.let { openSession(it) } ?: goTab(Tab.CHAT) })
                }
            }
        }
    }

    // ================================================================ Claude usage (2026-12-11)

    /**
     * Claude usage, its own page from the switcher beside Settings (the owner, 2026-12-13: "usage can move into the
     * switcher like settings"); was the Dashboard's first card. Asked afresh when it opens (the hub: once a minute).
     */
    @Composable
    private fun ColumnScope.UsagePage() {
        BackHandler(enabled = LocalSheetLive.current) { go(backTo) }
        Header("Claude usage", "Your accounts, through the hub", onBack = { go(backTo) })
        LaunchedEffect(Unit) { service?.loadUsage() }
        val u = AppState.usage.value
        when {
            u == null -> EmptyPage("No reading yet", if (AppState.connected.value) "Asking the hub…" else "Not connected to the hub · tap to retry") {
                service?.reconnectNow() ?: startIfReady(); service?.loadUsage()
            }
            !u.available -> EmptyPage("No usage here", "The hub has no usage source: it reads Claude Swap on its machine (or GOBLIN_USAGE_CMD).") { service?.loadUsage() }
            else -> PageBody { item { UsageCard(u) } }
        }
    }

    /** The owner's Claude accounts (from Claude Swap, through the hub): 5-hour, weekly and today, with resets and pace. */
    @Composable
    private fun UsageCard(u: Protocol.Frame.Usage) {
        val p = LocalPalette.current
        val now by produceState(System.currentTimeMillis()) { while (true) { kotlinx.coroutines.delay(30_000); value = System.currentTimeMillis() } }
        KCard("Claude usage", action = {
            Icon(Icons.Outlined.Refresh, "Refresh usage", Modifier.clip(CircleShape).clickable { service?.loadUsage() }.padding(4.dp).size(18.dp), tint = p.mutedForeground)
        }) {
            if (u.accounts.isEmpty()) CardEmpty("No reading yet")
            // the one in use first (2026-12-11: the sort and the "today" label kept across the 30 s clock ticks)
            val accounts = remember(u) { u.accounts.sortedByDescending { it.active } }
            val today = remember(u.day, now / 60_000) { Usage.todayLabel(u.day, now) }
            for (a in accounts) UsageAccountRow(a, now, today, u.autoSwitch)
        }
    }

    /**
     * One account (review 2026-12-11, as the owner glances to pick an account): the one in use outlined and badged; its
     * trouble said plainly (signed out, login running out, no fresh reading); an old reading dimmed with its age in amber;
     * a window past its reset says so instead of a stale number; the auto-switch point under the one in use.
     */
    @Composable
    private fun UsageAccountRow(a: Protocol.UsageAccount, now: Long, todayLabel: String, auto: Protocol.AutoSwitch?) {
        val p = LocalPalette.current
        val age = a.fetchedAt?.let { runCatching { (now - java.time.Instant.parse(it).toEpochMilli()) / 1000 }.getOrNull() }?.coerceAtLeast(0) ?: a.ageSeconds
        val old = a.stale || (age ?: 0) > Usage.OLD_SECONDS
        val outline = if (a.active) Modifier.border(1.5.dp, p.accent, RoundedCornerShape(12.dp)) else Modifier.border(1.dp, p.border.copy(alpha = 0.6f), RoundedCornerShape(12.dp))
        Column(Modifier.fillMaxWidth().background(p.card, RoundedCornerShape(12.dp)).then(outline)
            .padding(horizontal = 12.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(a.label, style = MaterialTheme.typography.labelLarge, color = p.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                if (a.plan != null) Text("  ${a.plan}", style = MaterialTheme.typography.bodySmall, color = p.mutedForeground, maxLines = 1)
                if (a.active) {
                    Spacer(Modifier.width(8.dp))
                    Text("in use", style = MaterialTheme.typography.labelMedium.copy(fontSize = 11.sp), color = p.onAccent, maxLines = 1,
                        modifier = Modifier.background(p.accent, CircleShape).padding(horizontal = 7.dp, vertical = 1.dp))
                }
                Spacer(Modifier.weight(1f))
                Usage.age(age)?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = if (old) p.amber else p.mutedForeground, maxLines = 1) }
            }
            Usage.trouble(a, now)?.let { n -> Text(n.text, style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.Medium, color = if (n.urgent) p.red else p.amber) }
            if (a.fiveHour == null && a.sevenDay == null) { Text("No reading yet", style = MaterialTheme.typography.bodySmall, color = p.mutedForeground); return@Column }
            Column(Modifier.alpha(if (old) 0.6f else 1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                a.fiveHour?.let { UsageBar("5-hour", it, now) }
                a.sevenDay?.let { UsageBar("Weekly", it, now, pace = true) }
                UsageBar(todayLabel, Protocol.UsageWindow(a.today, null), now, sub = "of the week, since midnight")
                for (s in a.scoped) UsageBar("${s.name ?: "Model"} weekly", s, now, pace = true)
            }
            Usage.paceWarning(a.sevenDay, now)?.let { w -> Text(w.text, style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.Medium, color = if (w.urgent) p.red else p.amber) }
            (if (a.active || a.disabled) Usage.switchHint(a, auto) else null)?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = p.mutedForeground) }
            if (a.week.isNotEmpty()) UsageWeek(a.week)
        }
    }

    /**
     * A label, a thin bar (lime, amber from 70 %, red from 90 %) with a tick where the week's pace would be ([pace]), and
     * its words: when it resets, or that it has since this reading (then the bar is empty: the number is from before).
     */
    @Composable
    private fun UsageBar(label: String, w: Protocol.UsageWindow, now: Long, pace: Boolean = false, sub: String? = Usage.resetWords(w, now)) {
        val p = LocalPalette.current
        val reset = Usage.hasReset(w, now)
        val pct = if (reset) null else w.pct
        val expected = if (pace && !reset) w.expectedPct else null
        val v = (pct ?: 0.0).coerceIn(0.0, 100.0)
        val color = when { v >= 90 -> p.red; v >= 70 -> p.amber; else -> p.accent }
        Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(label, style = MaterialTheme.typography.bodySmall, color = p.foreground, modifier = Modifier.weight(1f), maxLines = 1)
                if (sub != null) Text(sub, style = MaterialTheme.typography.bodySmall, color = p.mutedForeground, maxLines = 1)
                Text("  " + Usage.pct(pct), style = MaterialTheme.typography.labelMedium, color = p.foreground)
            }
            Box(Modifier.fillMaxWidth().height(6.dp).clip(CircleShape).background(p.muted)) {
                if (v > 0) Box(Modifier.fillMaxWidth((v / 100).toFloat()).height(6.dp).clip(CircleShape).background(color))
                if (expected != null && expected in 0.0..100.0) Box(Modifier.fillMaxWidth((expected / 100).toFloat()).height(6.dp)) {
                    Box(Modifier.align(Alignment.CenterEnd).width(2.dp).height(6.dp).background(p.foreground.copy(alpha = 0.6f)))
                }
            }
        }
    }

    /** The last seven days' use (the rise in the weekly pct each day), today last. */
    @Composable
    private fun UsageWeek(week: List<Protocol.UsageDay>) {
        val p = LocalPalette.current
        val top = week.maxOf { it.pct }.coerceAtLeast(1.0)
        Row(Modifier.fillMaxWidth().padding(top = 2.dp), horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.Bottom) {
            for ((i, d) in week.withIndex()) {
                Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                    Box(Modifier.fillMaxWidth().height(22.dp), contentAlignment = Alignment.BottomCenter) {
                        Box(Modifier.fillMaxWidth().height((22 * (d.pct / top)).coerceAtLeast(2.0).dp).clip(RoundedCornerShape(3.dp))
                            .background(if (i == week.lastIndex) p.accent else p.mutedForeground.copy(alpha = if (d.pct > 0) 0.5f else 0.15f)))
                    }
                    val day = runCatching { java.time.LocalDate.parse(d.day).dayOfWeek.getDisplayName(java.time.format.TextStyle.NARROW, java.util.Locale.US) }.getOrDefault("")
                    Text(day, style = MaterialTheme.typography.labelSmall.copy(fontSize = 9.sp), color = p.mutedForeground)
                }
            }
        }
    }

    @Composable
    private fun SessionRow(s: Protocol.Session) {
        val p = LocalPalette.current
        val state = when { !s.connected -> "starting"; s.working -> "working"; hasNews(s.name) -> "new answer"; else -> "idle" }
        var menu by remember { mutableStateOf(false) }
        var confirm by remember { mutableStateOf(false) }
        KRow(s.name + if (s.name == AppState.active.value) "  ·  talking" else "", "${projectName(s.dir)} · $state",
            onClick = { openSession(s.name) }, trailing = {
            StatusDot(s)
            Box {
                IconButton(onClick = { menu = true }) { Icon(Icons.Outlined.MoreHoriz, "More", Modifier.size(18.dp), tint = p.mutedForeground) }
                DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                    if (s.rcUrl != null) DropdownMenuItem(text = { Text("Open in Claude") }, leadingIcon = { Icon(Icons.AutoMirrored.Outlined.OpenInNew, null) },
                        onClick = { menu = false; openInClaude(s.rcUrl) })
                    DropdownMenuItem(text = { Text("Remove session") }, leadingIcon = { Icon(Icons.Outlined.DeleteOutline, null) }, onClick = { menu = false; confirm = true })
                }
            }
        })
        if (confirm) AlertDialog(
            onDismissRequest = { confirm = false },
            title = { Text("Remove ${s.name}?") },
            text = { Text("The voice session stops. Its conversation stays on the server and can be brought back later.") },
            confirmButton = { TextButton(onClick = { confirm = false; service?.remove(s.name) }) { Text("Remove") } },
            dismissButton = { TextButton(onClick = { confirm = false }) { Text("Cancel") } },
        )
    }

    @Composable
    private fun ColumnScope.ProjectsPage() {
        val p = LocalPalette.current
        var query by remember { mutableStateOf("") }
        LaunchedEffect(Unit) { service?.loadProjects() }
        BackHandler(enabled = LocalSheetLive.current) { go(backTo) }
        Header("New project", "Start one, bring one in from GitHub, or pick a folder", onBack = { go(backTo) })
        // A project made or imported: its session is active; go and talk to it.
        val ready = AppState.projectReady.value
        LaunchedEffect(ready) { if (ready != null) { AppState.projectReady.value = null; goTab(Tab.CHAT) } }
        val busy = AppState.projectBusy.value
        var name by remember { mutableStateOf("") }
        var github by remember { mutableStateOf(true) }
        var repo by remember { mutableStateOf("") }
        Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            KCard("Start a new project") {
                GwField(name, { name = it }, Modifier.fillMaxWidth(), placeholder = { Text("Project name, e.g. gizmo") }, singleLine = true,
                    shape = RoundedCornerShape(10.dp), textStyle = MaterialTheme.typography.bodyMedium)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text("Also make a private GitHub repo", style = MaterialTheme.typography.bodyMedium, color = p.foreground)
                        Text("A folder with git and a first commit either way", style = MaterialTheme.typography.bodySmall, color = p.mutedForeground)
                    }
                    Switch(github, { github = it }, colors = SwitchDefaults.colors(checkedTrackColor = p.accent, checkedThumbColor = p.onAccent))
                }
                LimeButton(if (busy) "Working…" else "Start project", enabled = name.isNotBlank() && !busy) { service?.newProject(name.trim(), github) }
            }
            KCard("Import from GitHub") {
                GwField(repo, { repo = it }, Modifier.fillMaxWidth(), placeholder = { Text("owner/repo or its GitHub address") }, singleLine = true,
                    shape = RoundedCornerShape(10.dp), textStyle = MaterialTheme.typography.bodyMedium)
                LimeButton(if (busy) "Working…" else "Import", enabled = repo.isNotBlank() && !busy) { service?.importRepo(repo.trim()) }
            }
        }
        GwField(query, { query = it }, Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp), placeholder = { Text("Search folders") },
            leadingIcon = { Icon(Icons.Outlined.Search, null, Modifier.size(18.dp)) }, singleLine = true, shape = RoundedCornerShape(10.dp),
            textStyle = MaterialTheme.typography.bodyMedium)
        val list = AppState.projects.filter { query.isBlank() || it.dir.contains(query, ignoreCase = true) }
        PageBody {
            item {
                KCard("Or pick a folder on the server", list.size) {
                    if (AppState.projects.isEmpty()) CardEmpty(when {
                        !AppState.connected.value -> "Offline: the folders show once the hub is back"
                        AppState.projectsLoaded.value -> "No folders"
                        else -> "Loading…"
                    })
                    else if (list.isEmpty()) CardEmpty("No folder matches \"$query\"")
                    for (pr in list) {
                        val voice = AppState.sessions.count { it.dir == pr.dir }
                        KRow(projectName(pr.dir), "${shortDir(pr.dir)} · ${pr.conversations} conversations · ${ago(pr.lastActive)}" + if (voice > 0) " · $voice voice" else "",
                            trailing = { Icon(Icons.Outlined.Folder, null, Modifier.size(18.dp), tint = p.mutedForeground) },
                            onClick = { service?.loadConversations(pr.dir); go(Page.NewSession(pr.dir)) })
                    }
                }
            }
        }
    }

    /**
     * A permission prompt or one of Claude's questions (DECISIONS 56): what it is about, and its buttons. Only these
     * buttons answer it, never his voice; the hub sends the keys only while the session still shows it.
     */
    @Composable
    private fun PromptCard(s: Protocol.Session, pr: Protocol.Prompt, inList: Boolean = false) {
        val p = LocalPalette.current
        val buttons = dev.crittercodes.goblinworks.voice.core.Prompts.buttons(pr)
        Column(
            Modifier.fillMaxWidth().padding(horizontal = if (inList) 0.dp else 12.dp, vertical = 6.dp)
                .clip(RoundedCornerShape(14.dp)).background(p.card).border(1.dp, p.amber, RoundedCornerShape(14.dp))
                .padding(12.dp),
        ) {
            Text(dev.crittercodes.goblinworks.voice.core.Prompts.title(s.name, pr), style = MaterialTheme.typography.titleSmall, color = p.foreground)
            val body = dev.crittercodes.goblinworks.voice.core.Prompts.body(pr)
            if (body.isNotBlank()) {
                Spacer(Modifier.height(6.dp))
                Text(body, style = MaterialTheme.typography.bodySmall.copy(fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace),
                    color = p.mutedForeground, maxLines = 6, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
            }
            Spacer(Modifier.height(8.dp))
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for ((label, choice) in buttons) {
                    if (choice == "deny") OutlinedButton(onClick = { service?.answerPrompt(s.name, pr.id, choice) }) { Text(label) }
                    else Button(onClick = { service?.answerPrompt(s.name, pr.id, choice) }) { Text(label) }
                }
                // Nothing to pick from here (several questions, or several answers): the chat, or Claude itself.
                if (buttons.isEmpty()) {
                    if (inList) Button(onClick = { openSession(s.name) }) { Text("Open the chat") }
                    s.rcUrl?.let { url -> OutlinedButton(onClick = { openInClaude(url) }) { Text("Open in Claude") } }
                }
            }
        }
    }

    /**
     * Bolin's proposal (DECISIONS 66): his head, "Bolin asks your OK", the session, the message it would get and why,
     * and Approve / Deny (the prompts' own answer frame). Only Approve sends it to the session, as the owner's word.
     */
    @Composable
    private fun ProposalCard(pr: Protocol.Proposal) {
        val p = LocalPalette.current
        val P = dev.crittercodes.goblinworks.voice.core.Proposals
        Column(
            Modifier.fillMaxWidth().padding(vertical = 6.dp)
                .clip(RoundedCornerShape(14.dp)).background(p.card).border(1.dp, p.accent, RoundedCornerShape(14.dp))
                .padding(12.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(32.dp).clip(CircleShape).background(p.secondary).border(1.5.dp, p.accent, CircleShape), contentAlignment = Alignment.Center) {
                    androidx.compose.foundation.Image(androidx.compose.ui.res.painterResource(R.drawable.goblin_head), "Bolin", Modifier.size(24.dp))
                }
                Spacer(Modifier.width(10.dp))
                Column(Modifier.weight(1f)) {
                    Text(P.title(pr), style = MaterialTheme.typography.titleSmall, color = p.foreground)
                    Text("for ${pr.session}", style = MaterialTheme.typography.bodySmall, color = p.mutedForeground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
            Spacer(Modifier.height(8.dp))
            Text(pr.text, style = MaterialTheme.typography.bodyMedium, color = p.foreground)   // all of it: he approves only what he read (review, 2026-12-12)
            P.why(pr)?.let {
                Spacer(Modifier.height(4.dp))
                Text(it, style = MaterialTheme.typography.bodySmall, color = p.mutedForeground)
            }
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for ((label, choice) in P.buttons) {
                    if (choice == "deny") OutlinedButton(onClick = { service?.answerPrompt(pr.session, pr.id, choice) }) { Text(label) }
                    else Button(onClick = { service?.answerPrompt(pr.session, pr.id, choice) }) { Text(label) }
                }
            }
        }
    }

    // ================================================================ Bolin, the Chief of Staff (DECISIONS 64)

    /**
     * Bolin's tab: his header (name, role, connected or offline, when he was last active) and his conversation with the
     * owner, the same chat list and composer as a session's, addressed to his session. No chief from the hub: a short
     * note that he isn't set up yet.
     */
    @Composable
    private fun ColumnScope.BolinPage() {
        val p = LocalPalette.current
        val c = AppState.chief.value
        // While this is on screen the chat list loaded is his (VoiceService.shown); the Chat tab loads its own again.
        DisposableEffect(Unit) { AppState.chiefShown.value = true; onDispose { AppState.chiefShown.value = false } }
        // Seen here: the goblin's dot goes (and comes back with his next answer while the app is away).
        LaunchedEffect(AppState.chiefUnseen.value, resumed.value) { if (resumed.value) AppState.chiefUnseen.value = false }
        val now by produceState(Instant.now()) { while (true) { kotlinx.coroutines.delay(30_000); value = Instant.now() } }
        BolinHeader(c, now)
        if (c == null) {
            Column(Modifier.weight(1f).fillMaxWidth().padding(horizontal = 32.dp), verticalArrangement = Arrangement.Center,
                horizontalAlignment = Alignment.CenterHorizontally) {
                Text(if (AppState.connected.value) "Bolin isn't set up yet" else "Not connected to the hub", style = MaterialTheme.typography.titleMedium,
                    color = p.foreground, textAlign = TextAlign.Center)
                Spacer(Modifier.height(6.dp))
                Text(if (AppState.connected.value) "Once the hub has a Chief of Staff, you talk to him here."
                    else "Bolin shows here once the hub is back.", style = MaterialTheme.typography.bodyMedium, color = p.mutedForeground, textAlign = TextAlign.Center)
            }
            return
        }
        BolinViews()
        val view = AppState.chiefView.value
        if (view == "today") BolinDay(now) else if (view == "briefs") BolinBriefs() else if (view == "projects") BolinProjects(now) else ChatThread(c.name, working = false, activity = null, tab = Tab.BOLIN, top = 8, empty = {
            Column(Modifier.fillMaxSize().padding(32.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                Text("Your Chief of Staff", style = MaterialTheme.typography.headlineSmall, color = p.foreground, textAlign = TextAlign.Center)
                Spacer(Modifier.height(8.dp))
                Text("Ask Bolin how things are going, or tell him what to keep an eye on.", style = MaterialTheme.typography.bodyLarge,
                    color = p.mutedForeground, textAlign = TextAlign.Center)
            }
        }) {}
        PlayerBar()
        Composer(to = c.name)
    }

    /**
     * Chat | Today | Briefs on his tab (DECISIONS 74, 76): his conversation, his day, or his briefs. Today and Briefs ask
     * the hub for theirs each time they open; Briefs opens on its list.
     */
    @Composable
    private fun BolinViews() {
        val p = LocalPalette.current
        val view = AppState.chiefView.value
        LaunchedEffect(view) {
            if (view == "today") service?.loadChiefDay()
            if (view == "briefs") service?.loadBriefs()
        }
        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            // Projects (DECISIONS 87): his project feeds, once he has one
            val views = listOf("Chat" to "chat", "Today" to "today", "Briefs" to "briefs") +
                (if (ChiefFeeds.projects(AppState.chiefFeeds.toList()).isNotEmpty() || view == "projects") listOf("Projects" to "projects") else emptyList())
            for ((label, key) in views) {
                val on = view == key
                Box(Modifier.clip(RoundedCornerShape(50)).background(if (on) p.accent else p.card).border(1.dp, if (on) p.accent else p.border, RoundedCornerShape(50))
                    .clickable { AppState.chiefView.value = key; AppState.briefOpen.value = null; AppState.briefFrom.value = null }.padding(horizontal = 14.dp, vertical = 6.dp)) {
                    Text(label, style = MaterialTheme.typography.labelLarge, color = if (on) p.onAccent else p.foreground)
                }
            }
        }
    }

    /**
     * Now (DECISIONS 95): a coloured dot and what he is doing in words ("Working: listing Winter on Etsy", "2 Codex jobs:
     * …", "Idle 18 min"), the steps of the last 15 minutes (his own and his Today entries), and a warning once nothing
     * has come for 10 minutes (ChiefMind).
     */
    @Composable
    private fun BolinNow(now: Instant) {
        val p = LocalPalette.current
        val nowMs = now.toEpochMilli()
        val m = AppState.chiefMind.value
        val shape = RoundedCornerShape(14.dp)
        Column(Modifier.padding(horizontal = 16.dp, vertical = 6.dp).fillMaxWidth().clip(shape).background(p.card)
            .border(1.dp, p.border, shape).padding(horizontal = 14.dp, vertical = 10.dp)) {
            if (m == null) {
                Text("Now: no status from his machine yet", style = MaterialTheme.typography.bodyMedium, color = p.mutedForeground)
                return@Column
            }
            val dot = ChiefMind.dot(m, nowMs)
            val colour = when (dot) {
                ChiefMind.Dot.WORKING -> p.green
                ChiefMind.Dot.CODEX -> p.blue
                ChiefMind.Dot.OUT -> p.red
                ChiefMind.Dot.IDLE, ChiefMind.Dot.STALE -> p.mutedForeground
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                val ring = Modifier.size(10.dp).clip(CircleShape)
                Box(if (dot == ChiefMind.Dot.STALE) ring.border(1.5.dp, colour, CircleShape) else ring.background(colour))
                Spacer(Modifier.width(10.dp))
                Text(ChiefMind.headline(m, nowMs), style = MaterialTheme.typography.titleSmall, color = p.foreground,
                    fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                m.inProgress?.takeIf { it > 0 }?.let {
                    Text("$it in progress", style = MaterialTheme.typography.labelMedium, color = p.mutedForeground, modifier = Modifier.padding(start = 8.dp))
                }
            }
            ChiefMind.staleLine(m, nowMs)?.let {
                Text(it, style = MaterialTheme.typography.labelMedium, color = p.amber, modifier = Modifier.padding(top = 4.dp))
            }
            val clock = java.time.format.DateTimeFormatter.ofPattern("h:mm a", java.util.Locale.US).withZone(java.time.ZoneId.systemDefault())
            for (st in ChiefMind.steps(m, AppState.chiefDay.toList(), nowMs)) {
                Row(Modifier.padding(top = 4.dp)) {
                    Text(clock.format(Instant.ofEpochMilli(st.at)), style = MaterialTheme.typography.bodySmall, color = p.mutedForeground,
                        modifier = Modifier.width(64.dp))
                    Text(st.text, style = MaterialTheme.typography.bodySmall, color = p.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
        }
    }

    /** His tab, on his Projects view, scrolled to feed [name] (the switcher's "Bolin's projects"). */
    private fun openFeed(name: String) {
        AppState.chiefView.value = "projects"; AppState.feedShown.value = name
        AppState.briefOpen.value = null; AppState.briefFrom.value = null
        goTab(Tab.BOLIN)
    }

    /**
     * His project feeds (DECISIONS 87; the owner, 2026-12-13: "dashboard needs to be in goblinworks somewhere"): a card
     * each, by title. Opened from the switcher, scrolled to the one tapped.
     */
    @Composable
    private fun ColumnScope.BolinProjects(now: Instant) {
        val p = LocalPalette.current
        val list = ChiefFeeds.projects(AppState.chiefFeeds.toList())
        if (list.isEmpty()) {
            Column(Modifier.weight(1f).fillMaxWidth().padding(32.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                Text("No projects yet", style = MaterialTheme.typography.titleMedium, color = p.foreground, textAlign = TextAlign.Center)
                Spacer(Modifier.height(6.dp))
                Text("When Bolin sends a feed for a project of his, its numbers show here.",
                    style = MaterialTheme.typography.bodyMedium, color = p.mutedForeground, textAlign = TextAlign.Center)
            }
            return
        }
        val state = rememberLazyListState()
        val target = AppState.feedShown.value
        LaunchedEffect(target, list.size) {
            val i = list.indexOfFirst { it.name == target }
            if (target != null && i >= 0) { state.scrollToItem(i); AppState.feedShown.value = null }
        }
        LazyColumn(Modifier.weight(1f).fillMaxWidth(), state = state, contentPadding = PaddingValues(horizontal = 16.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)) {
            items(list, key = { it.name }) { f -> FeedCard(f, now) }
        }
    }

    /**
     * One feed: how fresh it is, then the sections it has (the week, the shop, the bet, the team, the products); a
     * section the feed lacks is left out, a value missing inside one is "—".
     */
    @Composable
    private fun FeedCard(f: ChiefFeeds.Feed, now: Instant) {
        val p = LocalPalette.current
        val stale = ChiefFeeds.stale(f, now)
        KCard(f.title, action = {
            Text(ChiefFeeds.updated(f, now), style = MaterialTheme.typography.bodySmall, color = if (stale) p.amber else p.mutedForeground,
                fontWeight = if (stale) FontWeight.SemiBold else FontWeight.Normal)
        }) {
            var sections = 0
            f.week?.let { w ->
                if (sections++ > 0) HorizontalDivider(color = p.border.copy(alpha = 0.5f)); FeedLabel("This week")
                Row(Modifier.fillMaxWidth()) {
                    FeedStat("Views", ChiefFeeds.count(w.views)); FeedStat("Downloads", ChiefFeeds.count(w.downloads))
                    FeedStat("Purchases", ChiefFeeds.count(w.purchases))
                }
                Row(Modifier.fillMaxWidth()) {
                    FeedStat("Earned", ChiefFeeds.money(w.earned)); FeedStat("Cost", ChiefFeeds.money(w.cost))
                    FeedStat("Margin", ChiefFeeds.money(w.margin), if ((w.margin ?: 0.0) < 0) p.red else p.foreground)
                }
            }
            f.shop?.let { shop ->
                if (sections++ > 0) HorizontalDivider(color = p.border.copy(alpha = 0.5f)); FeedLabel("Shop")
                for (line in ChiefFeeds.shopLines(shop)) Text(line, style = MaterialTheme.typography.bodyMedium, color = p.foreground,
                    modifier = Modifier.padding(horizontal = 6.dp), maxLines = 2, overflow = TextOverflow.Ellipsis)
                shop.lastSale?.let { sale ->
                    val ago = sale.at?.let { " · " + java.time.Duration.ofMillis((now.toEpochMilli() - it).coerceAtLeast(0)).toMinutes().let { m ->
                        if (m < 60) "$m min ago" else if (m < 2880) "${m / 60} h ago" else "${m / 1440} days ago" } } ?: ""
                    FeedLine("Last sale", ChiefFeeds.sale(sale) + ago)
                }
                shop.experiment?.let { FeedLine("Trying", it) }
            }
            f.bet?.let { b ->
                if (sections++ > 0) HorizontalDivider(color = p.border.copy(alpha = 0.5f)); FeedLabel("Current bet")
                Text(ChiefFeeds.text(b.name), style = MaterialTheme.typography.bodyMedium, color = p.foreground, fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.padding(horizontal = 6.dp))
                FeedLine("Price", ChiefFeeds.text(b.price)); FeedLine("State", ChiefFeeds.text(b.state)); FeedLine("Success", ChiefFeeds.text(b.success))
                if (b.pieces != null) FeedLine("Pieces", ChiefFeeds.text(b.pieces))
            }
            if (f.team.isNotEmpty()) {
                if (sections++ > 0) HorizontalDivider(color = p.border.copy(alpha = 0.5f)); FeedLabel("Team")
                for (r in f.team) Row(Modifier.fillMaxWidth().padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Dot(when (ChiefFeeds.dot(r.state)) { ChiefFeeds.Dot.RUNNING -> p.green; ChiefFeeds.Dot.PARTIAL -> p.amber; ChiefFeeds.Dot.OTHER -> p.mutedForeground }, 7)
                    Spacer(Modifier.width(8.dp))
                    Text(r.name, style = MaterialTheme.typography.bodyMedium, color = p.foreground, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(r.doing ?: r.state, style = MaterialTheme.typography.bodySmall, color = p.mutedForeground, maxLines = 1, overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1.4f, fill = false))
                }
            }
            if (f.products.isNotEmpty()) {
                if (sections++ > 0) HorizontalDivider(color = p.border.copy(alpha = 0.5f)); FeedLabel("Products")
                f.products.forEachIndexed { i, pr ->
                    Column(Modifier.fillMaxWidth().padding(horizontal = 6.dp, vertical = 2.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(ChiefFeeds.productName(pr, i), style = MaterialTheme.typography.bodyMedium, color = p.foreground, fontWeight = FontWeight.Medium,
                                modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(ChiefFeeds.visibility(pr), style = MaterialTheme.typography.labelSmall, color = if (pr.public == true) p.accentInk else p.mutedForeground,
                                modifier = Modifier.background(p.muted, RoundedCornerShape(50)).padding(horizontal = 8.dp, vertical = 1.dp))
                        }
                        Text("${ChiefFeeds.count(pr.views)} views · ${ChiefFeeds.count(pr.downloads)} downloads · ${ChiefFeeds.count(pr.purchases)} purchases",
                            style = MaterialTheme.typography.bodySmall, color = p.mutedForeground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text("${ChiefFeeds.money(pr.earned)} earned · ${ChiefFeeds.money(pr.cost)} cost · ${ChiefFeeds.money(pr.margin)} margin",
                            style = MaterialTheme.typography.bodySmall, color = p.mutedForeground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text("24 h ${ChiefFeeds.change(pr.delta24h)} · 7 d ${ChiefFeeds.change(pr.delta7d)}",
                            style = MaterialTheme.typography.bodySmall, color = p.mutedForeground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
        }
    }

    @Composable
    private fun FeedLabel(text: String) = Text(text, style = MaterialTheme.typography.labelMedium, color = LocalPalette.current.mutedForeground,
        modifier = Modifier.padding(horizontal = 6.dp))

    @Composable
    private fun RowScope.FeedStat(label: String, value: String, color: Color = LocalPalette.current.foreground) {
        Column(Modifier.weight(1f).padding(horizontal = 6.dp, vertical = 2.dp)) {
            Text(value, style = MaterialTheme.typography.titleMedium, color = color, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(label, style = MaterialTheme.typography.bodySmall, color = LocalPalette.current.mutedForeground, maxLines = 1)
        }
    }

    @Composable
    private fun FeedLine(label: String, value: String) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 6.dp)) {
            Text(label, style = MaterialTheme.typography.bodySmall, color = LocalPalette.current.mutedForeground, modifier = Modifier.width(72.dp))
            Text(value, style = MaterialTheme.typography.bodySmall, color = LocalPalette.current.foreground, modifier = Modifier.weight(1f))
        }
    }

    /** His day, today's, newest first: time, an icon for its kind, one line; tapped open for the rest (ChiefDay). */
    @Composable
    private fun ColumnScope.BolinDay(now: Instant) {
        val p = LocalPalette.current
        val list = ChiefDay.today(AppState.chiefDay.toList(), now)
        // what he is doing this minute (DECISIONS 95), above his day
        BolinNow(now)
        // his newest brief not yet opened, pinned at the top until opened (DECISIONS 76)
        Briefs.pinned(AppState.briefs.toList())?.let { b ->
            Row(Modifier.padding(horizontal = 16.dp, vertical = 6.dp).fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(p.card)
                .border(1.dp, p.accent, RoundedCornerShape(14.dp))
                .clickable { AppState.chiefView.value = "briefs"; AppState.briefOpen.value = b.id; AppState.briefFrom.value = "today"; service?.openBrief(b.id) }
                .padding(horizontal = 14.dp, vertical = 12.dp), verticalAlignment = Alignment.Top) {
                Icon(Icons.Outlined.Description, null, tint = p.accentInk, modifier = Modifier.size(20.dp))
                Spacer(Modifier.width(10.dp))
                Column(Modifier.weight(1f)) {
                    Text(Briefs.title(b), style = MaterialTheme.typography.labelLarge, color = p.foreground, fontWeight = FontWeight.SemiBold)
                    Text(b.spoken, style = MaterialTheme.typography.bodyMedium, color = p.mutedForeground, maxLines = 3, overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.padding(top = 2.dp))
                    Text("Tap to read", style = MaterialTheme.typography.labelMedium, color = p.accentInk, modifier = Modifier.padding(top = 4.dp))
                }
            }
        }
        if (list.isEmpty()) {
            Column(Modifier.weight(1f).fillMaxWidth().padding(32.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                Text("Nothing yet today", style = MaterialTheme.typography.titleMedium, color = p.foreground, textAlign = TextAlign.Center)
                Spacer(Modifier.height(6.dp))
                Text("What Bolin looks into, the alerts he handles and what he asks sessions shows here.",
                    style = MaterialTheme.typography.bodyMedium, color = p.mutedForeground, textAlign = TextAlign.Center)
            }
            return
        }
        val open = remember { mutableStateMapOf<String, Boolean>() }
        LazyColumn(Modifier.weight(1f).fillMaxWidth(), contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp)) {
            items(list, key = { it.id }) { e ->
                val expanded = open[e.id] == true
                // opens when there is more than its line, or the line is cut off on this screen (review, 2026-12-13)
                var cut by remember(e.id) { mutableStateOf(false) }
                val more = ChiefDay.hasMore(e) || cut
                Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).clickable(enabled = more) { open[e.id] = !expanded }
                    .animateContentSize().padding(vertical = 8.dp, horizontal = 4.dp), verticalAlignment = Alignment.Top) {
                    Text(ChiefDay.time(e), style = MaterialTheme.typography.bodySmall, color = p.mutedForeground, modifier = Modifier.width(64.dp).padding(top = 2.dp))
                    Icon(dayIcon(e.kind), ChiefDay.label(e.kind), tint = if (e.kind == "alert") p.amber else p.accentInk, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(10.dp))
                    Column(Modifier.weight(1f)) {
                        Text(ChiefDay.firstLine(e), style = MaterialTheme.typography.bodyMedium, color = p.foreground,
                            maxLines = if (expanded) Int.MAX_VALUE else 1, overflow = TextOverflow.Ellipsis,
                            onTextLayout = { if (!expanded && it.hasVisualOverflow) cut = true })
                        if (expanded) {
                            val rest = e.text.trim().substringAfter('\n', "").trim()
                            if (rest.isNotEmpty()) Text(rest, style = MaterialTheme.typography.bodySmall, color = p.mutedForeground, modifier = Modifier.padding(top = 4.dp))
                        }
                    }
                }
            }
        }
    }

    /**
     * His briefs (DECISIONS 76): newest first, dated ("Morning brief · Sat Dec 13, 8:00 AM"), unopened ones marked; a tap
     * opens the whole brief (markdown) and marks it opened on every phone.
     */
    @Composable
    private fun ColumnScope.BolinBriefs() {
        val p = LocalPalette.current
        val list = AppState.briefs.toList()
        val shown = AppState.briefOpen.value?.let { id -> list.firstOrNull { it.id == id } }
        if (shown != null) {
            // back: to Today when opened from its card there, else to the list
            val back = { AppState.chiefView.value = Briefs.backTo(AppState.briefFrom.value); AppState.briefOpen.value = null; AppState.briefFrom.value = null }
            BackHandler(enabled = LocalSheetLive.current) { back() }
            Column(Modifier.weight(1f).fillMaxWidth()) {
                Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = { back() }) {
                        Icon(Icons.AutoMirrored.Outlined.ArrowBack, "Back", tint = p.foreground, modifier = Modifier.size(20.dp))
                    }
                    Text(Briefs.title(shown), style = MaterialTheme.typography.titleSmall, color = p.foreground, fontWeight = FontWeight.SemiBold,
                        maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp, vertical = 8.dp)) {
                    val text = shown.text
                    if (text != null) MessageBody(text)
                    else Text(shown.spoken, style = MaterialTheme.typography.bodyLarge, color = p.mutedForeground)   // the rest is on its way
                }
            }
            return
        }
        if (list.isEmpty()) {
            Column(Modifier.weight(1f).fillMaxWidth().padding(32.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                Text("No briefs yet", style = MaterialTheme.typography.titleMedium, color = p.foreground, textAlign = TextAlign.Center)
                Spacer(Modifier.height(6.dp))
                Text("Bolin's morning and evening briefs are kept here for 30 days.",
                    style = MaterialTheme.typography.bodyMedium, color = p.mutedForeground, textAlign = TextAlign.Center)
            }
            return
        }
        LazyColumn(Modifier.weight(1f).fillMaxWidth(), contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp)) {
            items(list, key = { it.id }) { b ->
                Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp))
                    .clickable { AppState.briefOpen.value = b.id; AppState.briefFrom.value = null; service?.openBrief(b.id) }
                    .padding(vertical = 10.dp, horizontal = 4.dp), verticalAlignment = Alignment.Top) {
                    Icon(Icons.Outlined.Description, null, tint = if (b.opened) p.mutedForeground else p.accentInk, modifier = Modifier.size(18.dp).padding(top = 2.dp))
                    Spacer(Modifier.width(10.dp))
                    Column(Modifier.weight(1f)) {
                        Text(Briefs.title(b), style = MaterialTheme.typography.bodyMedium, color = p.foreground,
                            fontWeight = if (b.opened) FontWeight.Normal else FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(b.spoken, style = MaterialTheme.typography.bodySmall, color = p.mutedForeground, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    }
                    if (!b.opened) Box(Modifier.padding(start = 8.dp, top = 6.dp).size(8.dp).clip(CircleShape).background(p.accent))
                }
            }
        }
    }

    private fun dayIcon(kind: String) = when (kind) {
        "alert" -> Icons.Outlined.NotificationImportant
        "tell" -> Icons.Outlined.Forum
        "ask" -> Icons.Outlined.HelpOutline
        "nudge" -> Icons.Outlined.TaskAlt
        "proposal", "outcome" -> Icons.Outlined.Gavel
        "reply" -> Icons.Outlined.RecordVoiceOver
        "brief" -> Icons.Outlined.Description
        "looked" -> Icons.Outlined.Visibility
        "quiet" -> Icons.Outlined.VolumeOff
        "built" -> Icons.Outlined.Build
        else -> Icons.Outlined.EditNote
    }

    /** "Bolin · Chief of Staff", his head in a lime ring, and a dot: green when his Claude is connected, grey when not. */
    @Composable
    private fun BolinHeader(c: Protocol.Chief?, now: Instant) {
        val p = LocalPalette.current
        Row(Modifier.fillMaxWidth().heightIn(min = 68.dp).padding(horizontal = 12.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            Spacer(Modifier.width(4.dp))
            Box(Modifier.size(40.dp).clip(CircleShape).background(p.card).border(2.dp, p.accent, CircleShape), contentAlignment = Alignment.Center) {
                androidx.compose.foundation.Image(androidx.compose.ui.res.painterResource(R.drawable.goblin_head), null, Modifier.size(30.dp))
            }
            Column(Modifier.weight(1f).padding(start = 12.dp)) {
                Text("Bolin · Chief of Staff", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, color = p.foreground,
                    maxLines = 1, overflow = TextOverflow.Ellipsis)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Dot(if (c?.connected == true && AppState.connected.value) p.green else p.mutedForeground, 7)
                    Spacer(Modifier.width(6.dp))
                    Text(if (c == null) "Not set up" else if (!AppState.connected.value) "Hub offline" else Overview.chiefLine(c, now),
                        style = MaterialTheme.typography.bodySmall, color = p.mutedForeground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
        }
    }

    /**
     * Project › Sessions: the project's voice sessions, the most recent first, each with its status dot and what it is
     * doing now (Overview.nowLine). Tap one: it becomes the active session and Chat opens. "New session here" at the end.
     */
    @Composable
    private fun ColumnScope.ProjectSessions(pr: ProjectRef) {
        val p = LocalPalette.current
        val now by produceState(Instant.now()) { while (true) { kotlinx.coroutines.delay(30_000); value = Instant.now() } }
        val sessions = Switcher.groups(AppState.sessions.toList(), AppState.chief.value?.name, lastAt(now.toEpochMilli()))
            .filter { ProjectKey.of(it.dir) == pr.key }.flatMap { it.sessions }
        val dir = sessions.firstOrNull()?.dir ?: pr.dir
        PageBody(barPad = false) {
            item {
                KCard("Sessions", sessions.size) {
                    if (sessions.isEmpty()) CardEmpty(if (dir == null) "No voice sessions, and no folder of this name on the server" else "No voice sessions here")
                    for (s in sessions) ProjectSessionRow(s, now)
                    if (dir != null) KRow("New session here", "Start another voice session in this project", trailing = {
                        Icon(Icons.Outlined.Add, null, Modifier.size(18.dp), tint = p.accentInk) },
                        onClick = { service?.loadConversations(dir); go(Page.NewSession(dir)) })
                }
            }
        }
    }

    /**
     * Project › Requests: the runner's requests for this project (the hub's GET /projects/<p>/requests), those that need
     * him first, then the rest by when they last moved. Not on the hub: said plainly. A read that failed: said, with
     * Try again — never left on "Reading…".
     */
    @Composable
    private fun ColumnScope.ProjectRequests(pr: ProjectRef) {
        val p = LocalPalette.current
        val hub = pr.hub
        LaunchedEffect(hub) { loadInbox() }
        if (hub == null) {
            NotYet("No requests here", "The hub keeps requests for ${pr.name} once it knows its folder: on the hub, devteam/bin/hub.mjs project add <name> <folder>.")
            return
        }
        val list = AppState.requests[hub]
        val problem = AppState.requestsProblem[hub] ?: AppState.inboxProblem.value
        if (list == null) {
            if (AppState.inboxLoading.value) { NotYet("Reading the requests…", ""); return }
            Column(Modifier.weight(1f).fillMaxWidth().padding(16.dp)) {
                KCard("The requests couldn't be read") {
                    Text(problem ?: "Not read yet.", style = MaterialTheme.typography.bodyMedium, color = p.foreground, modifier = Modifier.padding(horizontal = 6.dp))
                    LimeButton("Try again") { loadInbox() }
                }
            }
            return
        }
        val sorted = list.filter { it.state != "shipped" && it.state != "withdrawn" }
            .sortedWith(compareByDescending<Requests.Request> { Requests.needsOwner(it) }.thenByDescending { it.updatedAt })
        PageBody(barPad = false) {
            if (problem != null) item { Text(problem, style = MaterialTheme.typography.bodySmall, color = p.amber, modifier = Modifier.padding(horizontal = 6.dp)) }
            item {
                KCard("Open requests", sorted.size, action = {
                    Icon(Icons.Outlined.Refresh, "Read the requests again", Modifier.clip(CircleShape).clickable { loadInbox() }.padding(4.dp).size(18.dp), tint = p.mutedForeground)
                }) {
                    if (sorted.isEmpty()) CardEmpty("Nothing filed or being built")
                    for (r in sorted) KRow("#${r.n} · ${Requests.stateWord(r.state)}", listOf(Board.brief(r.words, 160), "${r.byName} · ${ago(r.updatedAt)}", Requests.modelLine(r) ?: "")
                        .filter { it.isNotBlank() }.joinToString("\n"),
                        trailing = { if (Requests.needsOwner(r)) Dot(p.accent) else if (r.state == "working") Dot(p.amber) })
                }
            }
            item {
                val done = list.count { it.state == "shipped" }
                Text("$done shipped · pull requests: on Ship", style = MaterialTheme.typography.bodySmall, color = p.mutedForeground,
                    modifier = Modifier.padding(horizontal = 6.dp))
            }
        }
    }

    /**
     * Ops › Ship (DECISIONS 80): the project's open pull requests, read by the hub on GitHub, each with its verdict in one
     * line — green "Safe to merge" or amber "Waiting on …" — and Merge / Close (the phone's own key). Read with the rest
     * of the hub's side (loadInbox): on connect, when Ops opens, on Refresh.
     */
    @Composable
    private fun ColumnScope.ProjectShip(pr: ProjectRef) {
        val p = LocalPalette.current
        val hub = pr.hub
        LaunchedEffect(hub) { loadInbox() }
        if (hub == null) {
            NotYet("No pull requests here", "The hub reads ${pr.name}'s pull requests once it knows its folder: on the hub, devteam/bin/hub.mjs project add <name> <folder>.")
            return
        }
        val list = AppState.pulls[hub]
        val problem = AppState.pullsProblem[hub] ?: AppState.inboxProblem.value
        if (list == null) {
            if (AppState.inboxLoading.value) { NotYet("Reading the pull requests…", ""); return }
            Column(Modifier.weight(1f).fillMaxWidth().padding(16.dp)) {
                KCard("The pull requests couldn't be read") {
                    Text(problem ?: "Not read yet (a hub not updated for Ship has none).", style = MaterialTheme.typography.bodyMedium, color = p.foreground, modifier = Modifier.padding(horizontal = 6.dp))
                    LimeButton("Try again") { loadInbox() }
                }
            }
            return
        }
        PageBody(barPad = false) {
            item { KeyBanner() }
            if (problem != null) item { Text(problem, style = MaterialTheme.typography.bodySmall, color = p.amber, modifier = Modifier.padding(horizontal = 6.dp)) }
            item {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("${list.size} open · ${list.count { it.safe }} safe to merge", style = MaterialTheme.typography.labelLarge, color = p.foreground,
                        modifier = Modifier.weight(1f).padding(horizontal = 6.dp))
                    Icon(Icons.Outlined.Refresh, "Read the pull requests again", Modifier.clip(CircleShape).clickable { loadInbox() }.padding(4.dp).size(18.dp), tint = p.mutedForeground)
                }
            }
            if (list.isEmpty()) item { CardEmpty("No open pull requests") }
            items(list.sortedWith(compareByDescending<Ship.Pull> { it.safe }.thenByDescending { it.updatedAt }), key = { "pull:${it.number}" }) { ShipCard(hub, it) }
        }
    }

    /** One pull request: title, who built it, the verdict's one line (green or amber), and Merge / Close / GitHub. */
    @Composable
    private fun ShipCard(project: String, pull: Ship.Pull) {
        val p = LocalPalette.current
        val tone = when (Ship.tone(pull)) { Ship.Tone.GREEN -> p.green; Ship.Tone.AMBER -> p.amber; Ship.Tone.GREY -> p.mutedForeground }
        val busy = "$project#${pull.number}" in AppState.shipBusy
        var confirm by remember { mutableStateOf(false) }
        var closing by remember { mutableStateOf(false) }
        var reason by remember { mutableStateOf("") }
        KCard {
            Text(pull.title, style = MaterialTheme.typography.labelLarge, color = p.foreground, maxLines = 3, overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(horizontal = 6.dp))
            Text(Ship.byline(pull), style = MaterialTheme.typography.bodySmall, color = p.mutedForeground, modifier = Modifier.padding(horizontal = 6.dp))
            Row(Modifier.padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                Dot(tone, 9); Spacer(Modifier.width(8.dp))
                Text(Ship.shown(pull), style = MaterialTheme.typography.bodyMedium, color = tone)
            }
            Ship.alsoChecking(pull)?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = p.mutedForeground, modifier = Modifier.padding(horizontal = 6.dp)) }
            if (!PhoneKey.mayAct(AppState.keyState.value)) Text("Merge and Close need this phone's own key (Settings › Server).",
                style = MaterialTheme.typography.bodySmall, color = p.mutedForeground, modifier = Modifier.padding(horizontal = 6.dp))
            else Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                val label = if (busy) "Working…" else Ship.mergeLabel(pull)
                val onMerge = { if (pull.safe) shipAct(project, pull.number) { it.merge(project, pull.number, anyway = false) } else confirm = true }
                // the lime primary only on a safe card; not safe: a quiet outlined "Merge anyway…" (app 0.29.1)
                Box(Modifier.weight(1f)) {
                    if (Ship.mergeLook(pull) == Ship.MergeLook.PRIMARY) LimeButton(label, enabled = !busy, onClick = onMerge)
                    else OutlinedButton(onClick = onMerge, enabled = !busy, modifier = Modifier.fillMaxWidth().height(44.dp), shape = RoundedCornerShape(22.dp),
                        border = BorderStroke(1.dp, p.border)) { Text(label, color = p.mutedForeground) }
                }
                OutlinedButton(onClick = { closing = true }, enabled = !busy, modifier = Modifier.height(44.dp), shape = RoundedCornerShape(22.dp),
                    border = BorderStroke(1.dp, p.border)) { Text("Close…") }
            }
            pull.url?.let { u -> TextButton(onClick = { openLink(u) }) { Text("Open on GitHub") } }
        }
        if (confirm) AlertDialog(
            onDismissRequest = { confirm = false },
            title = { Text("Merge #${pull.number} anyway?") },
            text = { Text(Ship.anywayWhy(pull)) },
            confirmButton = { TextButton(onClick = { confirm = false; shipAct(project, pull.number) { it.merge(project, pull.number, anyway = true) } }) { Text("Merge anyway") } },
            dismissButton = { TextButton(onClick = { confirm = false }) { Text("Not yet") } },
        )
        if (closing) AlertDialog(
            onDismissRequest = { closing = false },
            title = { Text("Close #${pull.number}?") },
            text = { Column { Text("Why? It is written on the pull request."); Spacer(Modifier.height(8.dp))
                GwField(reason, { reason = it }, Modifier.fillMaxWidth(), singleLine = true, shape = RoundedCornerShape(10.dp), textStyle = MaterialTheme.typography.bodyMedium) } },
            confirmButton = { TextButton(enabled = reason.isNotBlank(), onClick = { closing = false; val r = reason; reason = ""
                shipAct(project, pull.number) { it.close(project, pull.number, r) } }) { Text("Close it") } },
            dismissButton = { TextButton(onClick = { closing = false }) { Text("Cancel") } },
        )
    }

    /** A Merge or Close: sent off the main thread; then the list is read again, and a refusal is said as the hub said it. */
    private fun shipAct(project: String, number: Int, act: (BoardClient) -> BoardClient.Reply<Boolean>) {
        val c = boardClient() ?: return
        val key = "$project#$number"
        if (key in AppState.shipBusy) return
        AppState.shipBusy.add(key)
        lifecycleScope.launch {
            try {
                when (val r = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { act(c) }) {
                    is BoardClient.Reply.Ok -> AppState.pulls[project]?.let { l -> AppState.pulls[project] = l.filter { it.number != number } }
                    is BoardClient.Reply.Failed -> AppState.error.value = r.problem.message
                }
            } finally {
                AppState.shipBusy.remove(key)
                refreshInbox()
            }
        }
    }

    /** A session in Project › Sessions: a status dot, its name, and one line of what it is doing now. */
    @Composable
    private fun ProjectSessionRow(s: Protocol.Session, now: Instant) {
        val p = LocalPalette.current
        val a = AppState.answers[s.name]
        val line = Overview.nowLine(s, a?.speak, a?.ts, AppState.startedAt[s.name], now)
        val color = when {
            !s.connected -> p.mutedForeground
            s.prompt != null || s.working -> p.amber
            hasNews(s.name) -> p.accent
            else -> p.green
        }
        Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp))
            .background(if (s.name == AppState.active.value) p.accent.copy(alpha = 0.10f) else p.secondary.copy(alpha = 0.5f))
            .clickable { openSession(s.name) }.padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically) {
            Dot(color, 9)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(s.name + if (s.name == AppState.active.value) "  ·  talking" else "", style = MaterialTheme.typography.labelLarge,
                    color = p.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(line, style = MaterialTheme.typography.bodySmall, color = if (s.prompt != null) p.amber else p.mutedForeground,
                    maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 2.dp))
            }
        }
    }

    // ================================================================ the Inbox (DECISIONS 77; Waiting, grown)

    /** Everything that needs him now (Inbox.items), from what the app holds; each item's first-seen time kept for the order. */
    private fun inboxItems(): List<Inbox.Item> {
        val now = System.currentTimeMillis()
        val unheard = AppState.sessions.filter { hasNews(it.name) }.mapNotNull { s -> AppState.answers[s.name]?.let { Inbox.Unheard(s.name, it.speak, it.ts) } }
        val items = Inbox.items(Inbox.Sources(AppState.sessions.toList(), AppState.chief.value?.name, unheard, AppState.proposals.toList(),
            AppState.inboxBoards.toMap(), AppState.requests.toMap(), AppState.briefs.toList(), pulls = AppState.pulls.toMap()), AppState.inboxSeen, now)
        AppState.inboxSeen = Inbox.stamp(items, AppState.inboxSeen, now)
        return items
    }

    /** Inbox reads, numbered: the last started, and the newest whose result was kept (Inbox.takes). */
    private var inboxReads = 0
    private var inboxApplied = 0

    /** A read of the hub's side of the Inbox, in the activity's scope: leaving the page that asked never cancels it. */
    private fun loadInbox() { lifecycleScope.launch { refreshInbox() } }

    /**
     * The hub's side of the Inbox: every project this phone may act on, its requests, and (where it keeps one) its
     * questions board. Read on connect, when the Inbox or Project › Requests opens, and every 15 minutes while in front.
     * A result is kept when it is newer than the last one kept (an older read is never dropped because a newer one was
     * cancelled); a failure is said (AppState.inboxProblem) and never leaves "Reading…" on screen.
     */
    private var shipRecheckPending = false

    private suspend fun refreshInbox(shipRecheck: Boolean = false) {
        val c = boardClient() ?: return
        val hub = settings.server?.httpBase
        val n = ++inboxReads
        val io = kotlinx.coroutines.Dispatchers.IO
        AppState.inboxLoading.value = true
        fun fresh() = Inbox.takes(n, inboxApplied) && settings.server?.httpBase == hub
        try {
            val projects = when (val r = kotlinx.coroutines.withContext(io) { c.projects() }) {
                is BoardClient.Reply.Ok -> r.value
                is BoardClient.Reply.Failed -> {
                    if (!fresh()) return
                    inboxApplied = n
                    // no dev team on this hub: nothing of it in the Inbox (it is optional), and no problem to say
                    if (r.problem.kind == BoardClient.Kind.NO_BOARD) {
                        AppState.inboxBoards.clear(); AppState.requests.clear(); AppState.requestsProblem.clear(); AppState.inboxProblem.value = null
                    } else AppState.inboxProblem.value = r.problem.message
                    return
                }
            }
            val boards = HashMap<String, Board.View>(); val reqs = HashMap<String, List<Requests.Request>>(); val problems = HashMap<String, String>()
            val pulls = HashMap<String, List<Ship.Pull>>(); val pullProblems = HashMap<String, String>()
            for (pr in projects) {
                when (val r = kotlinx.coroutines.withContext(io) { c.requests(pr.name) }) {
                    is BoardClient.Reply.Ok -> reqs[pr.name] = r.value
                    is BoardClient.Reply.Failed -> problems[pr.name] = r.problem.message
                }
                if (pr.board) (kotlinx.coroutines.withContext(io) { c.board(pr.name) } as? BoardClient.Reply.Ok)?.value?.let { boards[pr.name] = it }
                // Ship (DECISIONS 80): only a project the hub has a folder for (pr.board); an older hub without Ship: nothing
                if (pr.board) when (val r = kotlinx.coroutines.withContext(io) { c.ship(pr.name) }) {
                    is BoardClient.Reply.Ok -> pulls[pr.name] = r.value
                    is BoardClient.Reply.Failed -> if (r.problem.kind != BoardClient.Kind.REFUSED) pullProblems[pr.name] = r.problem.message
                }
            }
            if (!fresh()) return
            inboxApplied = n
            androidx.compose.runtime.snapshots.Snapshot.withMutableSnapshot {
                AppState.boardProjects.clear(); AppState.boardProjects.addAll(projects)
                AppState.inboxBoards.clear(); AppState.inboxBoards.putAll(boards)
                AppState.requests.clear(); AppState.requests.putAll(reqs)
                AppState.requestsProblem.clear(); AppState.requestsProblem.putAll(problems)
                AppState.pulls.clear(); AppState.pulls.putAll(pulls)
                AppState.pullsProblem.clear(); AppState.pullsProblem.putAll(pullProblems)
                AppState.inboxProblem.value = null
            }
            // a Ship card still "Checking…" (GitHub's UNKNOWN): one more read ~12 s later, after the hub's own re-read
            // (devteam/src/ship.mjs, 10 s), so the card settles. Once per read, never from that read itself: not a loop.
            if (!shipRecheck && !shipRecheckPending && Ship.anyChecking(pulls)) {
                shipRecheckPending = true
                lifecycleScope.launch { try { kotlinx.coroutines.delay(12_000L) } finally { shipRecheckPending = false }; refreshInbox(shipRecheck = true) }
            }
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            if (fresh()) AppState.inboxProblem.value = "Reading the hub failed (${e.message ?: e.javaClass.simpleName})."
        } finally {
            // the last read started has ended (or an older one did and none is left): nothing is reading now
            if (n == inboxReads) AppState.inboxLoading.value = false
        }
    }

    /** Where an inbox item's tap goes: the session's chat (Bolin's: his tab), the question, the project's requests, the brief. */
    private fun open(t: Inbox.Target) {
        when (t) {
            is Inbox.Target.Chat -> openSession(t.session)
            is Inbox.Target.Proposal -> {}   // answered on its own card
            is Inbox.Target.Question -> {
                AppState.boardProject.value = t.project
                AppState.inboxBoards[t.project]?.takeIf { Board.showable(it, settings.server?.httpBase, t.project) }?.let { AppState.boardView.value = it }
                questionBack = Desk.NEEDS
                go(Page.Question(t.project, t.id))
                loadBoard(only = t.project)
            }
            // a hub project with no voice session has its home too (review of 0.27.0)
            is Inbox.Target.Request -> openProject(t.project, "requests")
            is Inbox.Target.Pull -> openProject(t.project, Ship.SECTION)
            is Inbox.Target.Brief -> {
                AppState.chiefView.value = "briefs"; AppState.briefOpen.value = t.id; AppState.briefFrom.value = null
                service?.openBrief(t.id)
                goTab(Tab.BOLIN)
            }
        }
    }

    /**
     * The Desk's Needs you (77's Inbox): one list, newest first, of everything that needs him across projects
     * (Inbox.items: [all]), each tagged with its project; a chip row filters by project. Sessions asking and Bolin's
     * proposals are answered on their cards here; anything else opens where it lives. Pull requests: not served by the
     * hub yet (Inbox.Kind.PULL is the hook).
     */
    @Composable
    private fun ColumnScope.NeedsYou(all: List<Inbox.Item>) {
        val p = LocalPalette.current
        LaunchedEffect(Unit) { loadInbox() }
        val chips = Inbox.projects(all)
        // one chip or none left: the filter goes (review of 0.27.0), so nothing is hidden behind a row that isn't shown
        val filter = Inbox.effectiveFilter(AppState.inboxFilter.value, chips)
        LaunchedEffect(filter) { if (filter == null) AppState.inboxFilter.value = null }
        val items = Inbox.filter(all, filter)
        KeyBanner()
        AppState.inboxProblem.value?.let { msg ->
            Column(Modifier.padding(horizontal = 16.dp, vertical = 4.dp)) {
                KCard("The hub's questions and requests couldn't be read") {
                    Text(msg, style = MaterialTheme.typography.bodySmall, color = p.foreground, modifier = Modifier.padding(horizontal = 6.dp))
                    LimeButton(if (AppState.inboxLoading.value) "Trying…" else "Try again", enabled = !AppState.inboxLoading.value) { loadInbox() }
                }
            }
        }
        if (chips.size > 1) Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            for (c in listOf<String?>(null) + chips) {
                val on = c == filter
                Text(c ?: "All", style = MaterialTheme.typography.labelLarge, color = if (on) p.onAccent else p.foreground,
                    modifier = Modifier.clip(CircleShape).background(if (on) p.accent else p.card).border(1.dp, if (on) p.accent else p.border, CircleShape)
                        .clickable { AppState.inboxFilter.value = c }.padding(horizontal = 14.dp, vertical = 7.dp))
            }
        }
        if (all.isEmpty()) { EmptyPage("Nothing needs your attention.", ""); return }
        PageBody {
            items(items, key = { it.key }) { item ->
                Column {
                    Text(listOfNotNull(item.project ?: "Bolin", Overview.ago(item.at?.toString(), Instant.now())).joinToString(" · "),
                        style = MaterialTheme.typography.labelMedium, color = p.mutedForeground, modifier = Modifier.padding(start = 6.dp, bottom = 4.dp))
                    when (val t = item.target) {
                        is Inbox.Target.Proposal -> AppState.proposals.firstOrNull { it.id == t.id }?.let { ProposalCard(it) }
                        // safe to merge: its Ship card, Merge right there (DECISIONS 80)
                        is Inbox.Target.Pull -> AppState.pulls[t.project]?.firstOrNull { it.number == t.number }?.let { ShipCard(t.project, it) }
                        else -> {
                            val s = (t as? Inbox.Target.Chat)?.let { c -> AppState.sessions.firstOrNull { it.name == c.session } }
                            val pr = s?.prompt
                            if (item.kind == Inbox.Kind.PROMPT && s != null && pr != null) PromptCard(s, pr, inList = true)
                            else KRow(item.title, item.sub, trailing = {
                                Icon(inboxIcon(item.kind), null, Modifier.padding(start = 8.dp).size(18.dp), tint = p.accentInk) }, onClick = { open(t) })
                        }
                    }
                }
            }
        }
    }

    /**
     * The phone's own key (DECISIONS 80): connected without it, Approve, Deny, a prompt's answer and Merge are refused by
     * the hub; this says so above Needs you, with the one-tap upgrade when the hub would give one.
     */
    @Composable
    private fun KeyBanner() {
        val p = LocalPalette.current
        val state = AppState.keyState.value ?: return
        if (PhoneKey.mayAct(state)) return
        Column(Modifier.padding(horizontal = 16.dp, vertical = 4.dp)) {
            KCard("This phone can't approve or merge yet") {
                Text(PhoneKey.line(state), style = MaterialTheme.typography.bodySmall, color = p.foreground, modifier = Modifier.padding(horizontal = 6.dp))
                if (PhoneKey.canUpgrade(state)) LimeButton("Upgrade this phone's key") { service?.upgradeKey() }
            }
        }
    }

    private fun inboxIcon(k: Inbox.Kind) = when (k) {
        Inbox.Kind.ANSWER -> Icons.Outlined.ChatBubbleOutline
        Inbox.Kind.QUESTION -> Icons.Outlined.QuestionAnswer
        Inbox.Kind.REQUEST, Inbox.Kind.PULL -> Icons.Outlined.Build
        Inbox.Kind.BRIEF -> Icons.Outlined.Description
        Inbox.Kind.PROMPT, Inbox.Kind.PROPOSAL -> Icons.Outlined.Gavel
    }

    // ================================================================ the questions board (S1d, DECISIONS 46)

    private fun boardClient() = settings.server?.let { BoardClient(it) }

    /** Each board read is numbered: a late result (success or failure) that is not the newest is dropped. */
    private var boardReads = 0

    /** Reads the hub's projects, picks one, then its board; [only]: just this project's board (the project list kept). */
    private fun loadBoard(only: String? = null) { lifecycleScope.launch { refreshBoard(only) } }

    private suspend fun refreshBoard(only: String? = null) {
        val c = boardClient() ?: run { AppState.boardProblem.value = BoardClient.Problem(BoardClient.Kind.KEY_REFUSED, "Not paired with a hub yet: pair in Settings."); return }
        val n = ++boardReads
        val newest = { n == boardReads }
        AppState.boardLoading.value = true
        try {
            val io = kotlinx.coroutines.Dispatchers.IO
            val name = only ?: when (val r = kotlinx.coroutines.withContext(io) { c.projects() }) {
                is BoardClient.Reply.Failed -> {
                    if (!newest()) return
                    // no dev team on this hub: the Questions tab goes away (it is optional), and comes back with a board
                    if (r.problem.kind == BoardClient.Kind.NO_BOARD) { AppState.boardProjects.clear(); AppState.boardView.value = null }
                    AppState.boardProblem.value = r.problem; return
                }
                is BoardClient.Reply.Ok -> {
                    if (!newest()) return
                    AppState.boardProjects.clear(); AppState.boardProjects.addAll(r.value)
                    Board.pick(r.value, AppState.boardProject.value, activeSession()?.dir)
                }
            }
            AppState.boardProject.value = name
            if (name == null) { AppState.boardView.value = null; AppState.boardProblem.value = null; return }
            val b = kotlinx.coroutines.withContext(io) { c.board(name) }
            if (!newest() || AppState.boardProject.value != name) return
            when (b) {
                is BoardClient.Reply.Failed -> AppState.boardProblem.value = b.problem
                // shown only if the pairing did not change meanwhile (the board's hub and project are the current ones)
                is BoardClient.Reply.Ok -> if (Board.showable(b.value, settings.server?.httpBase, AppState.boardProject.value)) {
                    AppState.boardView.value = b.value; AppState.boardProblem.value = null
                }
            }
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            if (newest()) AppState.boardProblem.value = BoardClient.Problem(BoardClient.Kind.HUB_FAILED, "Reading the board failed (${e.message ?: e.javaClass.simpleName}). Try again.")
        } finally {
            if (newest()) AppState.boardLoading.value = false
        }
    }

    /**
     * Project › Questions (the Questions tab before DECISIONS 77): this project's board — the open questions (number,
     * title, the question briefly) and whether his answer to each waits to be recorded or is recorded; parked ones under
     * them; answers taken back but written into the docs anyway, flagged at the top. A tap opens the question.
     */
    @Composable
    private fun ColumnScope.ProjectQuestions(pr: ProjectRef) {
        val p = LocalPalette.current
        val boards = AppState.boardProjects.filter { it.board }
        val project = pr.hub?.takeIf { h -> boards.any { it.name == h } }
        LaunchedEffect(project, AppState.boardProjects.isEmpty()) {
            when {
                AppState.boardProjects.isEmpty() -> loadBoard()   // the hub's projects not read yet
                project == null -> {}
                AppState.boardProject.value != project -> {
                    AppState.boardProject.value = project; AppState.boardView.value = null; AppState.boardProblem.value = null; loadBoard(only = project)
                }
                else -> loadBoard(only = project)
            }
        }
        val view = shownBoard(project).takeIf { project != null && AppState.boardProject.value == project }
        val problem = AppState.boardProblem.value
        val loading = AppState.boardLoading.value
        if (project == null) {
            if (problem != null && AppState.boardProjects.isEmpty()) { BoardProblem(problem); return }
            NotYet("No questions board here", "${pr.name} keeps one once the hub knows its folder: on the hub, devteam/bin/hub.mjs project add <name> <folder>.")
            return
        }
        // no register on main (a 404 on its board): calm, how to add one, no error and no Try again (the owner's screenshot, 2026-12-13)
        if (problem?.kind == BoardClient.Kind.NO_REGISTER && view == null) {
            NotYet("No questions board for this project", "Add one with the docs kit: run docs init in ${pr.name}'s folder and commit it to main.")
            return
        }
        if (problem != null && view == null) { BoardProblem(problem); return }
        if (view == null) { Text(if (loading) "Reading the board…" else "No board read yet", style = MaterialTheme.typography.bodyMedium, color = p.mutedForeground, modifier = Modifier.padding(20.dp)); return }
        PageBody(barPad = false) {
            item {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("${view.open.size} open" + if (view.waiting > 0) " · ${view.waiting} waiting for you" else "", style = MaterialTheme.typography.bodyMedium,
                        color = p.mutedForeground, modifier = Modifier.weight(1f).padding(horizontal = 6.dp))
                    Icon(Icons.Outlined.Refresh, "Read the board again", Modifier.clip(CircleShape).clickable { if (!loading) loadBoard(only = project) }.padding(4.dp).size(18.dp),
                        tint = if (loading) p.mutedForeground else p.foreground)
                }
            }
            if (problem != null) item { BoardProblem(problem, inline = true) }
            if (view.flagged.isNotEmpty()) item {
                KCard("Taken back, but in the docs", view.flagged.size) {
                    Text("These were taken back after a records session had already written them in. Take them out of the docs.",
                        style = MaterialTheme.typography.bodySmall, color = p.amber, modifier = Modifier.padding(horizontal = 4.dp))
                    for (a in view.flagged) KRow("${a.question} · ${Board.stanceLabel(a.stance)}", "“${Board.brief(a.words, 120)}” · ${ago(a.at)}",
                        onClick = if (view.questions.any { it.id == a.question }) ({ questionBack = "questions"; go(Page.Question(project, a.question)) }) else null)   // a closed one: all there is, is here
                }
            }
            item {
                KCard("Open", view.open.size) {
                    if (view.open.isEmpty()) CardEmpty("No open questions")
                    for (q in view.open) QuestionRow(project, q)
                }
            }
            if (view.parked.isNotEmpty()) item {
                KCard("Parked", view.parked.size) { for (q in view.parked) QuestionRow(project, q) }
            }
            item {
                Text(listOfNotNull(
                    "${view.closed} closed",
                    view.problems.takeIf { it.isNotEmpty() }?.let { "the register has ${it.size} problem${if (it.size == 1) "" else "s"}: ${it.first()}" },
                ).joinToString(" · "), style = MaterialTheme.typography.bodySmall, color = p.mutedForeground, modifier = Modifier.padding(horizontal = 6.dp))
            }
        }
    }

    @Composable
    private fun QuestionRow(project: String, q: Board.Question) {
        val p = LocalPalette.current
        val mine = q.answers.filter { it.yours }
        val where = when {
            mine.any { !it.recorded } -> "Your answer waits to be recorded"
            mine.isNotEmpty() -> "Answered · recorded"
            else -> listOf(q.kind, q.status).filter { it.isNotBlank() }.joinToString(" · ")
        }
        KRow("${q.id} · ${Board.plain(q.title)}", listOf(Board.brief(q.body, 120), where).filter { it.isNotBlank() }.joinToString("\n"),
            trailing = { if (mine.isEmpty() && q.state == "open") Dot(p.accent) else if (mine.any { !it.recorded }) Dot(p.amber) },
            onClick = { questionBack = "questions"; go(Page.Question(project, q.id)) })
    }

    /** Why the board can't be shown, plainly, with what to do. */
    @Composable
    private fun BoardProblem(problem: BoardClient.Problem, inline: Boolean = false) {
        val p = LocalPalette.current
        Column(Modifier.padding(horizontal = if (inline) 0.dp else 16.dp, vertical = 8.dp)) {
            KCard(when (problem.kind) {
                BoardClient.Kind.UNREACHABLE -> "The hub is out of reach"
                BoardClient.Kind.KEY_REFUSED -> "The hub refused this phone"
                BoardClient.Kind.NOT_SERVING -> "The board isn't available"
                BoardClient.Kind.NO_BOARD -> "No questions board on this hub"
                BoardClient.Kind.NO_REGISTER -> "No questions board for this project"
                else -> "The board couldn't be read"
            }) {
                Text(problem.message, style = MaterialTheme.typography.bodyMedium, color = p.foreground, modifier = Modifier.padding(horizontal = 6.dp))
                if (inline) Text("Showing the board as it was last read.", style = MaterialTheme.typography.bodySmall, color = p.mutedForeground, modifier = Modifier.padding(horizontal = 6.dp))
                if (problem.kind == BoardClient.Kind.NO_REGISTER) {}   // calm: nothing to retry
                else if (problem.kind == BoardClient.Kind.KEY_REFUSED) LimeButton("Open Settings") { go(Page.Settings) }
                else LimeButton(if (AppState.boardLoading.value) "Trying…" else "Try again", enabled = !AppState.boardLoading.value) { loadBoard() }
            }
        }
    }

    /**
     * One question: all of it, the answers given (the owner's own, while not recorded, with "Take back"; recorded ones
     * marked; flagged ones said), and his answer — a stance and his own words, typed or said with the phone's voice
     * input, read back ("Save this answer?") and saved only on his yes.
     */
    @Composable
    private fun ColumnScope.QuestionPage(project: String, id: String) {
        val p = LocalPalette.current
        // back to where it was opened: the Inbox, or the question's own project's Questions (review of 0.27.0)
        val back = { if (questionBack == Desk.NEEDS) { AppState.projectSection.value = Desk.NEEDS; goTab(Tab.DESK) } else openProject(project, questionBack) }
        BackHandler(enabled = LocalSheetLive.current) { back() }
        val view = shownBoard(project).takeIf { AppState.boardProject.value == project }
        val q = view?.questions?.firstOrNull { it.id == id }
        val flagged = view?.flagged?.filter { it.question == id }.orEmpty()
        Header(id, project, onBack = back, actions = {
            RoundAction(Icons.Outlined.Refresh, "Read the board again", if (AppState.boardLoading.value) p.mutedForeground else p.foreground) {
                if (!AppState.boardLoading.value) loadBoard(only = project)
            }
        })
        // his answer lives in AppState.drafts (by question): kept while he is elsewhere, and across restarts (the owner, 2026-12-13)
        var stance by Drafts.Field(AppState.drafts, Drafts.questionStance(project, id), default = "answer")
        var words by Drafts.Field(AppState.drafts, Drafts.questionWords(project, id))
        var problem by remember(project, id) { mutableStateOf<String?>(null) }
        var confirm by remember(project, id) { mutableStateOf(false) }
        var takeBack by remember(project, id) { mutableStateOf<Board.Answer?>(null) }
        val scope = androidx.compose.runtime.rememberCoroutineScope()
        val key = saveKey(project, id)
        // AppState.saves is the one record of a save (kept in saved state too, so it outlives the process)
        val pending = AppState.saves[key]
        val saving = pending != null
        // this question is on screen: an outcome that comes while he is elsewhere is said in the message line instead
        androidx.compose.runtime.DisposableEffect(key) {
            AppState.questionOnScreen.value = key
            onDispose { if (AppState.questionOnScreen.value == key) AppState.questionOnScreen.value = null }
        }
        // The guard (core/SaveGuard.kt): a save's outcome is applied here, once — whether it came while this page was on
        // screen, while the activity was being made again or he was elsewhere, or never (the process died: judged now).
        LaunchedEffect(key, pending?.outcome, pending?.orphan) {
            when (val n = SaveGuard.next(pending)) {
                SaveGuard.Next.Idle, SaveGuard.Next.Waiting -> return@LaunchedEffect
                is SaveGuard.Next.Check -> {
                    // the app was gone mid-save: judge it as a lost reply (the board read now, looked at) — never resent
                    if (!startSave(key, project, id, n.sent, send = false)) {
                        problem = SaveGuard.UNSURE; AppState.saves.remove(key); AppState.unsure[key] = n.sent
                        if (words.isBlank()) { words = n.sent.words; stance = n.sent.stance }
                    }
                    return@LaunchedEffect
                }
                is SaveGuard.Next.Apply -> {
                    val sentAs = pending!!
                    val o = n.outcome
                    when (o) {
                        is SaveGuard.Outcome.Saved -> {
                            words = Board.afterSave(words, sentAs.words); problem = null
                            if (!sentAs.told) AppState.error.value = o.message
                        }
                        // not saved, or unsure: said, and his words come back if the draft was lost meanwhile
                        else -> { problem = o.message; if (words.isBlank()) { words = sentAs.words; stance = sentAs.stance } }
                    }
                    // the next read-back says when the last one may have landed (until his answer shows in the list)
                    if (o is SaveGuard.Outcome.Unsure) AppState.unsure[key] = SaveGuard.Sent(sentAs.stance, sentAs.words, sentAs.before)
                    else AppState.unsure.remove(key)
                    // whatever the outcome, the board as it is now
                    loadBoard(only = project)
                }
            }
            AppState.saves.remove(key)
        }
        // come back to after the app was made again: the board read for this project first
        // run again when a read elsewhere switches the shown project, so this page never stays on "Reading the board…"
        LaunchedEffect(project, AppState.boardProject.value) {
            // another project shown: this one again (the effect runs again on that change, and reads it once)
            if (AppState.boardProject.value != project) { AppState.boardProject.value = project; return@LaunchedEffect }
            if (view == null) loadBoard(only = project)
        }
        if (view == null) {
            Text(if (AppState.boardLoading.value) "Reading the board…" else AppState.boardProblem.value?.message ?: "Reading the board…",
                style = MaterialTheme.typography.bodyMedium, color = p.mutedForeground, modifier = Modifier.padding(20.dp))
            return
        }
        // the question gone from the board: no dialog left open for it
        LaunchedEffect(q == null) { if (q == null) { confirm = false; takeBack = null } }
        if (q == null) {
            EmptyPage("$id is not on the board now", "It may have been closed: its answer is in the project's docs.")
            // the board changed under a draft: his words are kept, here to copy
            if (words.isNotBlank() || saving || problem != null) Column(Modifier.padding(horizontal = 16.dp)) {
                KCard(if (saving) "Your answer is being saved" else "Your unsent draft") {
                    if (words.isNotBlank()) androidx.compose.foundation.text.selection.SelectionContainer {
                        Text("${Board.stanceLabel(stance)}: “${Board.hubTrim(words)}”", style = MaterialTheme.typography.bodyMedium, color = p.foreground, modifier = Modifier.padding(horizontal = 6.dp))
                    }
                    if (saving) Text("Saving… its outcome shows here and in the message line.", style = MaterialTheme.typography.bodySmall, color = p.mutedForeground, modifier = Modifier.padding(horizontal = 6.dp))
                    problem?.let { Text(it, color = p.red, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(horizontal = 6.dp)) }
                    Text("This question is no longer on the board, so it can't be answered here.", style = MaterialTheme.typography.bodySmall, color = p.mutedForeground, modifier = Modifier.padding(horizontal = 6.dp))
                }
            }
            return
        }
        val speech = androidx.activity.compose.rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
            val said = r.data?.getStringArrayListExtra(android.speech.RecognizerIntent.EXTRA_RESULTS)?.firstOrNull()
            if (r.resultCode == RESULT_OK && !said.isNullOrBlank() && !saving) { words = (words.trimEnd() + " " + said.trim()).trim(); problem = null }
        }
        PageBody {
            item {
                KCard {
                    Text(Board.plain(q.title), style = MaterialTheme.typography.titleMedium, color = p.foreground, modifier = Modifier.padding(horizontal = 6.dp))
                    if (q.body.isNotBlank()) Text(markdownLite(q.body, p), style = MaterialTheme.typography.bodyMedium, color = p.foreground, modifier = Modifier.padding(horizontal = 6.dp))
                    Text(listOfNotNull(
                        if (q.state == "parked") "Parked" else null,
                        q.kind.takeIf { it.isNotBlank() }?.let { "for: $it" },
                        q.status.takeIf { it.isNotBlank() },
                        Board.plain(q.definedIn).takeIf { it.isNotBlank() }?.let { "in $it" },
                    ).joinToString(" · "), style = MaterialTheme.typography.bodySmall, color = p.mutedForeground, modifier = Modifier.padding(horizontal = 6.dp))
                }
            }
            if (q.answers.isNotEmpty() || flagged.isNotEmpty()) item {
                KCard("Answers", q.answers.size + flagged.size) {
                    for (a in q.answers + flagged) AnswerRow(a) { takeBack = a }
                }
            }
            item {
                KCard("Your answer") {
                    androidx.compose.foundation.layout.FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp),
                        modifier = Modifier.padding(horizontal = 4.dp)) {
                        for ((key, label) in Board.STANCES) {
                            val on = key == stance
                            Text(label, style = MaterialTheme.typography.labelLarge, color = if (on) p.onAccent else p.foreground,
                                modifier = Modifier.clip(CircleShape).background(if (on) p.accent else p.card).border(1.dp, if (on) p.accent else p.border, CircleShape)
                                    .clickable(enabled = !saving) { stance = key; problem = null }.padding(horizontal = 14.dp, vertical = 7.dp))
                        }
                    }
                    GwField(words, { words = it; problem = null }, Modifier.fillMaxWidth().heightIn(min = 110.dp), singleLine = false, enabled = !saving,
                        placeholder = { Text("In your own words") }, shape = RoundedCornerShape(10.dp), textStyle = MaterialTheme.typography.bodyMedium,
                        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences))
                    OutlinedButton(onClick = {
                        val ask = Intent(android.speech.RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                            .putExtra(android.speech.RecognizerIntent.EXTRA_LANGUAGE_MODEL, android.speech.RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                            .putExtra(android.speech.RecognizerIntent.EXTRA_PROMPT, "Your answer to ${q.id}")
                        runCatching { speech.launch(ask) }.onFailure { problem = "This phone has no voice input to open; type it, or use the keyboard's mic." }
                    }, Modifier.fillMaxWidth().height(44.dp), enabled = !saving, shape = RoundedCornerShape(10.dp), border = BorderStroke(1.dp, p.border)) {
                        Icon(Icons.Outlined.Mic, null, Modifier.size(18.dp), tint = p.foreground); Spacer(Modifier.width(8.dp)); Text("Say it", color = p.foreground)
                    }
                    problem?.let { Text(it, color = p.red, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(horizontal = 6.dp)) }
                    LimeButton(if (saving) "Saving…" else "Read it back", enabled = !saving && words.isNotBlank()) {
                        problem = Board.check(stance, words); if (problem == null) confirm = true
                    }
                    Text("Nothing is saved until you say yes. A saved answer waits on the hub until a records session writes it into the docs; until then you can take it back.",
                        style = MaterialTheme.typography.bodySmall, color = p.mutedForeground, modifier = Modifier.padding(horizontal = 6.dp))
                }
            }
        }
        if (confirm) AlertDialog(
            onDismissRequest = { confirm = false },
            title = { Text("Save this answer?") },
            // all of his words, however long: the read-back scrolls
            text = { Column(Modifier.verticalScroll(rememberScrollState())) {
                if (key in AppState.unsure) Text("Your last answer may have been saved \u2014 check the list above.", color = p.amber,
                    style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(bottom = 10.dp))
                Text(Board.readBack(q, stance, words))
            } },
            confirmButton = { TextButton(onClick = save@{
                if (saving || AppState.saves[key] != null) return@save
                confirm = false
                // only against this hub's board of this project: never a question read from another hub
                if (shownBoard(project) == null) { problem = "The board is being read again — try once it shows."; return@save }
                // recorded in AppState.saves (with the answers there before it) before it goes; the save and its judging
                // outlive this activity (AppState.scope)
                val sent = SaveGuard.Sent(stance, Board.hubTrim(words), Board.answerIds(view, id))
                if (!startSave(key, project, id, sent, send = true)) problem = "Not paired with a hub."
            }) { Text("Save") } },
            dismissButton = { TextButton(onClick = { confirm = false }) { Text("Change it") } },
        )
        takeBack?.let { a ->
            AlertDialog(
                onDismissRequest = { takeBack = null },
                title = { Text("Take back this answer?") },
                text = { Column(Modifier.verticalScroll(rememberScrollState())) { Text("${Board.stanceLabel(a.stance)}: “${a.words}”\n\nIt is removed before it is written into the docs. You can answer again.") } },
                confirmButton = { TextButton(onClick = {
                    takeBack = null
                    val c = boardClient()
                    scope.launch {
                        val r = c?.let { kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { it.takeBack(project, a.id) } }
                        when (r) {
                            null -> problem = "Not paired with a hub."
                            is BoardClient.Reply.Failed -> AppState.error.value = r.problem.message
                            is BoardClient.Reply.Ok -> { AppState.error.value = "Taken back."; loadBoard(only = project) }
                        }
                    }
                }) { Text("Take back") } },
                dismissButton = { TextButton(onClick = { takeBack = null }) { Text("Keep it") } },
            )
        }
    }

    /** The board to show for [project]: only one read from the current hub, of that project (Board.showable). */
    private fun shownBoard(project: String?): Board.View? =
        AppState.boardView.value?.takeIf { Board.showable(it, settings.server?.httpBase, project) }

    /** A save's key: the hub, the project and the question (a save on one hub is never judged on another). */
    private fun saveKey(project: String, id: String) = SaveGuard.key(settings.server?.httpBase ?: "", project, id)

    /**
     * A new pairing (or none). Disconnecting drops nothing; a switch to another hub drops that hub's settled saves and
     * warnings, never a save still in flight or still to be checked (SaveGuard.afterPairing).
     */
    private fun pairWith(server: ServerSettings?) {
        val old = settings.server?.httpBase
        settings.server = server
        // the board on screen is the old hub's: gone, and read again from the new one (Board.afterPairing)
        if (Board.afterPairing(AppState.boardView.value, old, server?.httpBase) == null) {
            AppState.boardView.value = null; AppState.boardProblem.value = null
            // the old hub's project list goes too, and a read still under way from it is dropped when it lands (it no
            // longer the newest); the read on connect then starts afresh
            AppState.boardProjects.clear()
            boardReads++
            // the Inbox's reads of the old hub go too (DECISIONS 77)
            inboxReads++; AppState.inboxBoards.clear(); AppState.requests.clear(); AppState.requestsProblem.clear(); AppState.inboxProblem.value = null
            AppState.pulls.clear(); AppState.pullsProblem.clear()
            AppState.boardLoading.value = false
        }
        val keep = SaveGuard.afterPairing(AppState.saves.toMap(), server?.httpBase).keys
        AppState.saves.keys.filter { it !in keep }.forEach { AppState.saves.remove(it) }
        val keepUnsure = SaveGuard.unsureAfterPairing(AppState.unsure.toMap(), server?.httpBase).keys
        AppState.unsure.keys.filter { it !in keepUnsure }.forEach { AppState.unsure.remove(it) }
    }

    /**
     * Sends a save ([send]) or, for one whose app was gone mid-save, only judges it — in the process's scope, so it
     * outlives the activity — and keeps the outcome in AppState for the page; said in the message line when he is not on
     * that question. False when not paired.
     */
    private fun startSave(key: String, project: String, id: String, sent: SaveGuard.Sent, send: Boolean): Boolean {
        val c = boardClient() ?: return false
        val hub = settings.server?.httpBase ?: return false
        AppState.saves[key] = SaveGuard.Pending(sent.stance, sent.words, sent.before, null)
        AppState.scope.launch {
            var fresh: Board.View? = null
            val o = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
                val r = if (send) c.answer(project, id, sent.stance, sent.words) else SaveGuard.restoredReply
                // a lost reply is judged on the board read now, straight from the hub (never one in memory)
                val judged = SaveGuard.judge(r, { c.board(project).also { b -> if (b is BoardClient.Reply.Ok) fresh = b.value } }, id, sent.stance, sent.words, sent.before)
                // whatever the outcome, the board as it is now, for whichever page is showing it
                if (fresh == null) fresh = (runCatching { c.board(project) }.getOrNull() as? BoardClient.Reply.Ok)?.value
                judged
            }
            // shown only on the hub and project it is of: a save that finishes after a switch to another hub never
            // writes its board onto the new hub's page, even with the same project name
            fresh?.let { if (Board.showable(it, settings.server?.httpBase, AppState.boardProject.value)) AppState.boardView.value = it }
            val elsewhere = AppState.questionOnScreen.value != key
            if (elsewhere) AppState.error.value = SaveGuard.told(hub, settings.server?.httpBase, project, id, o.message)
            AppState.saves[key] = SaveGuard.Pending(sent.stance, sent.words, sent.before, o, told = elsewhere)
        }
        return true
    }

    /** An answer: its stance, the words as said, who and when, where it stands; "Take back" while it is his and not recorded. */
    @Composable
    private fun AnswerRow(a: Board.Answer, onTakeBack: () -> Unit) {
        val p = LocalPalette.current
        Column(Modifier.fillMaxWidth().background(p.card, RoundedCornerShape(12.dp)).border(1.dp, p.border.copy(alpha = 0.6f), RoundedCornerShape(12.dp))
            .padding(horizontal = 12.dp, vertical = 10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(Board.stanceLabel(a.stance), style = MaterialTheme.typography.labelLarge, color = p.foreground)
                Spacer(Modifier.width(8.dp))
                val color = when { a.flag != null -> p.amber; a.recorded -> p.green; else -> p.mutedForeground }
                Dot(color, 7); Spacer(Modifier.width(5.dp))
                Text(Board.standing(a), style = MaterialTheme.typography.labelMedium, color = color, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Text("“${a.words}”", style = MaterialTheme.typography.bodyMedium, color = p.foreground, modifier = Modifier.padding(top = 4.dp))
            Row(Modifier.padding(top = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(listOfNotNull(if (a.yours) "You" else a.byName.ifBlank { null }, ago(a.at).ifBlank { null }, a.via?.let { "by $it" }).joinToString(" · "),
                    style = MaterialTheme.typography.bodySmall, color = p.mutedForeground, modifier = Modifier.weight(1f))
                if (a.canTakeBack) TextButton(onClick = onTakeBack) { Text("Take back", color = p.accentInk) }
            }
            a.flag?.let { Text(it.replaceFirstChar { c -> c.uppercase() } + ".", style = MaterialTheme.typography.bodySmall, color = p.amber) }
        }
    }

    @Composable
    private fun ColumnScope.NewSessionPage(dir: String) {
        val p = LocalPalette.current
        var from by remember { mutableStateOf<Protocol.Conversation?>(null) }
        var fresh by remember { mutableStateOf(false) }
        var name by remember { mutableStateOf(suggestName(dir)) }
        val back = { if (from != null || fresh) { from = null; fresh = false } else go(backTo) }
        BackHandler(enabled = LocalSheetLive.current) { back() }
        Header("New session", projectName(dir), onBack = back)
        if (from == null && !fresh) {
            PageBody {
                item {
                    LimeButton("Start a fresh conversation") { fresh = true }
                }
                item {
                    KCard("Bring one back", AppState.conversations.size) {
                        Text("The session continues a copy with all its history. Stop using the original.", style = MaterialTheme.typography.bodySmall,
                            color = p.mutedForeground, modifier = Modifier.padding(horizontal = 4.dp))
                        if (AppState.conversations.isEmpty()) CardEmpty("No earlier conversations here")
                        for (c in AppState.conversations) KRow(c.title,
                            listOfNotNull(c.lastPrompt.takeIf { it.isNotBlank() && it != c.title }?.let { "Last: $it" }, "${ago(c.lastActive)} · ${sizeText(c.sizeKb)}").joinToString("\n"),
                            onClick = { from = c })
                    }
                }
            }
        } else {
            Column(Modifier.weight(1f).fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                KCard(if (from != null) "Bring back" else "Fresh conversation") {
                    Text(from?.title ?: projectName(dir), style = MaterialTheme.typography.bodyLarge, color = p.foreground, modifier = Modifier.padding(horizontal = 6.dp))
                    if ((from?.sizeKb ?: 0) > 2000) Text("This one is long. Consider /compact in it once it has started.", style = MaterialTheme.typography.bodySmall,
                        color = p.amber, modifier = Modifier.padding(horizontal = 6.dp))
                    SectionLabel("Name")
                    GwField(name, { name = it.lowercase().replace(Regex("[^a-z0-9-]"), "-").take(24) }, Modifier.fillMaxWidth(),
                        supportingText = { Text("What you'll say: \"switch to $name\"") }, singleLine = true, shape = RoundedCornerShape(10.dp),
                        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None))
                    val taken = AppState.sessions.any { it.name == name }
                    if (taken) Text("There is already a session called $name.", color = p.red, style = MaterialTheme.typography.bodySmall)
                    PrimaryButton("Start session", enabled = name.isNotBlank() && !taken) {
                        service?.create(name, dir, from?.id); AppState.pickedProject.value = null; goTab(Tab.CHAT)
                    }
                }
            }
        }
    }

    /** BARF's input: rounded 12, a faint fill, a faint border (no Material outline). */
    @Composable
    private fun GwField(value: String, onValueChange: (String) -> Unit, modifier: Modifier = Modifier, placeholder: (@Composable () -> Unit)? = null,
                        leadingIcon: (@Composable () -> Unit)? = null, supportingText: (@Composable () -> Unit)? = null, singleLine: Boolean = true,
                        shape: androidx.compose.ui.graphics.Shape = RoundedCornerShape(12.dp), textStyle: TextStyle = MaterialTheme.typography.bodyLarge,
                        visualTransformation: androidx.compose.ui.text.input.VisualTransformation = androidx.compose.ui.text.input.VisualTransformation.None,
                        keyboardOptions: KeyboardOptions = KeyboardOptions.Default, enabled: Boolean = true) {
        val p = LocalPalette.current
        androidx.compose.material3.OutlinedTextField(value, onValueChange, modifier, placeholder = placeholder, leadingIcon = leadingIcon,
            supportingText = supportingText, singleLine = singleLine, shape = shape, textStyle = textStyle, visualTransformation = visualTransformation, enabled = enabled,
            keyboardOptions = keyboardOptions,
            colors = androidx.compose.material3.OutlinedTextFieldDefaults.colors(
                focusedContainerColor = p.muted.copy(alpha = 0.3f), unfocusedContainerColor = p.muted.copy(alpha = 0.3f),
                focusedBorderColor = p.mutedForeground.copy(alpha = 0.5f), unfocusedBorderColor = p.border.copy(alpha = 0.6f),
                focusedTextColor = p.foreground, unfocusedTextColor = p.foreground, cursorColor = p.foreground,
                focusedPlaceholderColor = p.mutedForeground.copy(alpha = 0.6f), unfocusedPlaceholderColor = p.mutedForeground.copy(alpha = 0.6f),
            ))
    }

    /** K5: small-capital section labels. */
    @Composable
    private fun SectionLabel(text: String) = Text(text.uppercase(), style = MaterialTheme.typography.labelMedium.copy(letterSpacing = 1.2.sp, fontSize = 11.sp),
        color = LocalPalette.current.mutedForeground, modifier = Modifier.padding(start = 6.dp, top = 8.dp))

    /** K5: a full-width primary button, light on dark. */
    @Composable
    private fun PrimaryButton(label: String, enabled: Boolean = true, onClick: () -> Unit) = LimeButton(label, enabled, onClick)

    @Composable
    private fun SettingRow(label: String, sub: String? = null, control: @Composable () -> Unit) {
        val p = LocalPalette.current
        Row(Modifier.fillMaxWidth().padding(horizontal = 6.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(label, style = MaterialTheme.typography.bodyLarge, color = p.foreground)
                if (sub != null) Text(sub, style = MaterialTheme.typography.bodySmall, color = p.mutedForeground)
            }
            control()
        }
    }

    @Composable
    private fun ColumnScope.SettingsPage() {
        val p = LocalPalette.current
        BackHandler(enabled = LocalSheetLive.current) { go(backTo) }
        Header("Settings", "Updates, listening & server", onBack = { go(backTo) })
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            // The battery test is for testing only: a long press on the version line shows it (round 3).
            var battery by remember { mutableStateOf(false) }
            KCard("Updates") {
                Box(Modifier.pointerInput(Unit) { detectTapGestures(onLongPress = { battery = !battery }) }) {
                    SettingRow("Version ${packageManager.getPackageInfo(packageName, 0).versionName}", AppState.update.value.ifBlank { null }) {}
                }
                PrimaryButton("Check for update") { AppState.update.value = "Checking…"; Updater.checkSoon(this@MainActivity, force = true) }
            }
            KCard("Read aloud") {
                var whole by remember { mutableStateOf(settings.readWhole) }
                Row(Modifier.padding(horizontal = 6.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    for ((label, v) in listOf("Summary" to false, "Whole answer" to true)) {
                        val pick = { whole = v; settings.readWhole = v }
                        if (whole == v) Button(onClick = pick, shape = RoundedCornerShape(10.dp)) { Text(label) }
                        else OutlinedButton(onClick = pick, shape = RoundedCornerShape(10.dp), border = BorderStroke(1.dp, p.border)) { Text(label) }
                    }
                }
                Text(if (whole) "Your glasses read the whole answer; code blocks, links and file paths are left out. A tap stops it."
                     else "Your glasses read the first sentence or two; the whole answer is in Chat.",
                    style = MaterialTheme.typography.bodySmall, color = p.mutedForeground, modifier = Modifier.padding(horizontal = 6.dp))
            }
            KCard("World") {
                // DECISIONS 83: the goblin village behind Chat · Bolin · Ops; off, or when it can't load: the drawn world
                var on by remember { mutableStateOf(settings.village) }
                SettingRow("Goblin village", if (AppState.villageFailed.value) "It could not start on this phone: the drawn world shows instead"
                    else "The world as a pixel village, fed by the hub; off: the simple drawn world") {
                    Switch(on, { on = it; settings.village = it; AppState.villageOn.value = it })
                }
                var name by remember { mutableStateOf(settings.founderName) }
                GwField(name, { name = it.take(40); settings.founderName = name; founderName.value = name.trim() }, Modifier.fillMaxWidth().padding(horizontal = 6.dp),
                    placeholder = { Text(dev.crittercodes.goblinworks.voice.core.Village.FOUNDER) },
                    supportingText = { Text("Your name on the founder's hall. Kept on this phone.") })
            }
            KCard("Voice") { VoiceSettings(settings) }   // its own file: VoiceSettings.kt
            KCard("Call") {
                Text("Tap the phone icon at the top right of the chat, or say \"let's talk\": after each answer the mic opens again by itself, " +
                    "like a phone call. To end it: say \"goodbye\" or \"hang up\", tap your glasses while it listens, tap the phone icon or End call " +
                    "on the notification, or say nothing for two turns in a row. It keeps the glasses' call link busier, so it uses more of their battery.",
                    style = MaterialTheme.typography.bodyMedium, color = p.mutedForeground, modifier = Modifier.padding(horizontal = 6.dp))
                var barge by remember { mutableStateOf(settings.bargeIn) }
                SettingRow("Interrupt by talking", "Talk over Claude to stop it and say something new. Holds the glasses' call link for the whole call; " +
                    "off: it is opened each turn, if your glasses misbehave") {
                    Switch(barge, { barge = it; settings.bargeIn = it })
                }
            }
            KCard("Quiet") {
                val quiet = AppState.quiet.value
                SettingRow("Quiet", if (quiet) "On: answers wait without a sound" + (AppState.held.intValue.takeIf { it > 0 }?.let { " · $it waiting" } ?: "")
                    else "Answers wait without a sound; also on by itself during a phone or video call") {
                    Switch(quiet, { service?.setQuiet(it) })
                }
                var ticks by remember { mutableStateOf(settings.heldTicks) }
                SettingRow("Tick for waiting answers", "While quiet, or after a tap stopped Claude: a soft tick for each answer that comes") {
                    Switch(ticks, { ticks = it; settings.heldTicks = it })
                }
            }
            KCard("Listening") {
                SectionLabel("After a pause")
                var grace by remember { mutableStateOf(settings.graceMs) }
                Row(Modifier.padding(horizontal = 6.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    for ((label, ms) in listOf("Send at once" to 0L, "Wait 1.5 s" to 1_500L, "Wait 3 s" to 3_000L)) {
                        val pick = { grace = ms; settings.graceMs = ms }
                        if (grace == ms) Button(onClick = pick, shape = RoundedCornerShape(10.dp), contentPadding = PaddingValues(horizontal = 12.dp)) { Text(label) }
                        else OutlinedButton(onClick = pick, shape = RoundedCornerShape(10.dp), border = BorderStroke(1.dp, p.border), contentPadding = PaddingValues(horizontal = 12.dp)) { Text(label) }
                    }
                }
                SectionLabel("Without glasses")
                var speakAlways by remember { mutableStateOf(settings.speakWithoutGlasses) }
                SettingRow("Speak on the phone", "When no glasses are connected") { Switch(speakAlways, { speakAlways = it; settings.speakWithoutGlasses = it }) }
            }
            KCard("Server") {
                // Each part of the connection on its own line (IDEAS 10): the hub, then the glasses.
                Row(Modifier.padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Dot(if (AppState.connected.value) p.green else p.red); Spacer(Modifier.width(8.dp))
                    Text(if (AppState.running.value) AppState.hubLine.value else AppState.status.value,
                        style = MaterialTheme.typography.bodyMedium, color = p.mutedForeground)
                }
                if (AppState.running.value) Row(Modifier.padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Dot(if (AppState.glasses.value) p.green else p.amber); Spacer(Modifier.width(8.dp))
                    Text(dev.crittercodes.goblinworks.voice.core.LinkState.glassesLine(AppState.glasses.value),
                        style = MaterialTheme.typography.bodyMedium, color = p.mutedForeground)
                }
                if (!AppState.connected.value) AppState.linkDetail.value?.let {
                    Text(it, style = MaterialTheme.typography.bodySmall, color = p.mutedForeground, modifier = Modifier.padding(horizontal = 6.dp))
                }
                if (AppState.link.value == dev.crittercodes.goblinworks.voice.core.LinkState.Link.REFUSED)
                    Text("To pair again: on the server run  npm run pair  and scan its QR code with this phone, or put the new key below and Save.",
                        style = MaterialTheme.typography.bodyMedium, color = p.amber, modifier = Modifier.padding(horizontal = 6.dp))
                // the phone's own key (DECISIONS 80)
                SectionLabel("This phone's key")
                Text(PhoneKey.line(AppState.keyState.value), style = MaterialTheme.typography.bodyMedium,
                    color = if (PhoneKey.mayAct(AppState.keyState.value)) p.mutedForeground else p.amber, modifier = Modifier.padding(horizontal = 6.dp))
                if (PhoneKey.canUpgrade(AppState.keyState.value)) PrimaryButton("Upgrade this phone's key") { service?.upgradeKey() }
                var url by remember { mutableStateOf(settings.server?.url ?: "") }
                var token by remember { mutableStateOf("") }
                var error by remember { mutableStateOf<String?>(null) }
                SectionLabel("Address")
                GwField(url, { url = it }, Modifier.fillMaxWidth(), singleLine = true, shape = RoundedCornerShape(10.dp), textStyle = MaterialTheme.typography.bodyMedium)
                SectionLabel("Key")
                GwField(token, { token = it }, Modifier.fillMaxWidth(), placeholder = { Text(if (settings.server != null) "Leave empty to keep" else "Key") },
                    singleLine = true, visualTransformation = PasswordVisualTransformation(), shape = RoundedCornerShape(10.dp), textStyle = MaterialTheme.typography.bodyMedium)
                error?.let { Text(it, color = p.red, style = MaterialTheme.typography.bodySmall) }
                PrimaryButton("Save") {
                    // the phone's key belongs to this hub: kept while the address stays the same
                    when (val r = Pairing.check(url, token.ifBlank { settings.server?.token ?: "" }, settings.server?.takeIf { it.url == url.trim() }?.phoneKey)) {
                        is Pairing.Result.Ok -> { pairWith(r.settings); error = null; restartService() }
                        is Pairing.Result.Bad -> error = r.reason
                    }
                }
                OutlinedButton(onClick = { service?.reconnectNow() ?: startIfReady() }, Modifier.fillMaxWidth().height(44.dp), shape = RoundedCornerShape(10.dp),
                    border = BorderStroke(1.dp, p.border)) { Text("Reconnect") }
            }
            if (battery) KCard("Battery test") {
                var counters by remember { mutableStateOf(countersText()) }
                Text(counters, style = MaterialTheme.typography.bodyMedium, color = p.foreground, modifier = Modifier.padding(horizontal = 6.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = { settings.resetCounters(); counters = countersText() }, shape = RoundedCornerShape(10.dp), border = BorderStroke(1.dp, p.border)) { Text("Reset") }
                    OutlinedButton(onClick = { counters = countersText() }, shape = RoundedCornerShape(10.dp), border = BorderStroke(1.dp, p.border)) { Text("Refresh") }
                }
            }
            val running = AppState.running.value
            OutlinedButton(onClick = { if (running) stopService(Intent(this@MainActivity, VoiceService::class.java)) else startIfReady() },
                Modifier.fillMaxWidth().height(44.dp), shape = RoundedCornerShape(10.dp), border = BorderStroke(1.dp, p.border)) {
                Text(if (running) "Stop listening for taps" else "Start listening for taps")
            }
        }
    }

    // ================================================================ first run, dialogs

    @Composable
    private fun PairScreen() {
        val p = LocalPalette.current
        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("Connect to your server", style = MaterialTheme.typography.headlineSmall, color = p.foreground)
            Text("On the server, run:", style = MaterialTheme.typography.bodyLarge, color = p.foreground)
            Text("cd goblinworks/voice/server && npm run pair", style = MaterialTheme.typography.bodyMedium.copy(fontFamily = FontFamily.Monospace),
                color = p.foreground, modifier = Modifier.fillMaxWidth().background(p.secondary, RoundedCornerShape(10.dp)).padding(12.dp))
            Text("Then scan the QR code with this phone's camera and tap Connect.", style = MaterialTheme.typography.bodyLarge, color = p.foreground)
            TextButton(onClick = { go(Page.Settings) }) { Text("Or enter the address and key by hand") }
            Text(AppState.status.value, style = MaterialTheme.typography.bodySmall, color = p.mutedForeground)
        }
    }

    @Composable
    private fun Dialogs() {
        pendingPair.value?.let { s ->
            AlertDialog(
                onDismissRequest = { pendingPair.value = null },
                title = { Text("Connect to this server?") },
                text = { Text("${s.url}\n\nThis saves the server's address and its key on this phone.") },
                confirmButton = { TextButton(onClick = { pairWith(s); pendingPair.value = null; goTab(Tab.CHAT); restartService() }) { Text("Connect") } },
                dismissButton = { TextButton(onClick = { pendingPair.value = null }) { Text("Cancel") } },
            )
        }
        pairError.value?.let { e ->
            AlertDialog(onDismissRequest = { pairError.value = null }, title = { Text("Can't use that link") }, text = { Text(e) },
                confirmButton = { TextButton(onClick = { pairError.value = null }) { Text("OK") } })
        }
    }

    // ================================================================ helpers

    /** Words that all mean "thinking", for the working line (Claude Code's spinner has the same spirit). */
    private val THINKING = listOf("Thinking", "Pondering", "Mulling", "Noodling", "Cogitating", "Ruminating", "Brewing", "Percolating",
        "Musing", "Scheming", "Tinkering", "Puzzling", "Conjuring", "Deliberating", "Simmering", "Contemplating", "Hatching", "Whirring",
        "Untangling", "Chewing on it", "Crunching", "Spelunking", "Forging", "Polishing", "Wrangling", "Doodling", "Marinating")

    /**
     * Enough markdown for Claude's answers, laid out like BARF's (streamdown): paragraphs apart, bullets indented with a
     * hanging indent, **bold**, `code`; headings as plain bold lines.
     */
    /** Parsed markdown, kept per text (round 3: parsed again on every redraw and every scroll back). */
    private val markdownCache = android.util.LruCache<Pair<Palette, String>, AnnotatedString>(400)
    private fun markdown(text: String, p: Palette): AnnotatedString =
        markdownCache.get(p to text) ?: markdownLite(text, p).also { markdownCache.put(p to text, it) }

    private fun markdownLite(text: String, p: Palette): AnnotatedString = buildAnnotatedString {
        val token = Regex("\\*\\*(.+?)\\*\\*|`([^`]+)`|\\[([^\\]]+)]\\((https?://[^)\\s]+)\\)|(https?://[^\\s)\\]>]+[^\\s)\\]>.,;:!?])")
        val linkStyle = androidx.compose.ui.text.TextLinkStyles(SpanStyle(color = p.blue, textDecoration = androidx.compose.ui.text.style.TextDecoration.Underline))
        fun link(label: String, url: String) = withLink(androidx.compose.ui.text.LinkAnnotation.Url(url, linkStyle)) { append(label) }
        fun inline(line: String) {
            var at = 0
            for (m in token.findAll(line)) {
                append(line.substring(at, m.range.first))
                val g = m.groups
                when {
                    g[1] != null -> withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append(g[1]!!.value) }
                    g[2] != null -> withStyle(SpanStyle(fontFamily = FontFamily.Monospace, background = p.secondary)) { append(g[2]!!.value) }
                    g[3] != null -> link(g[3]!!.value, g[4]!!.value)
                    else -> link(g[5]!!.value, g[5]!!.value)
                }
                at = m.range.last + 1
            }
            append(line.substring(at))
        }
        val blocks = text.trim().split(Regex("\\n\\s*\\n"))
        blocks.forEachIndexed { bi, block ->
            val lines = block.lines().filter { it.isNotBlank() }
            lines.forEachIndexed { li, raw ->
                val bullet = Regex("^\\s*(?:[-*]|\\d+\\.)\\s+").find(raw)
                val heading = raw.trimStart().startsWith("#")
                // Compose trims a paragraph's line height at its edges by default, which would undo the spacing: keep it.
                val keep = LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.None)
                val style = if (bullet != null) ParagraphStyle(textIndent = TextIndent(firstLine = 12.sp, restLine = 30.sp), lineHeight = 24.sp, lineHeightStyle = keep)
                            else ParagraphStyle(lineHeight = 24.sp, lineHeightStyle = keep)
                withStyle(style) {
                    when {
                        bullet != null -> { append("•\u2002\u2002"); inline(raw.substring(bullet.range.last + 1)) }
                        heading -> withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { inline(raw.trimStart().trimStart('#').trim()) }
                        else -> inline(raw)
                    }
                }
                // Space between bullets (BARF's list items), and between paragraphs; none inside a wrapped line.
                // (A spacer line keeps its font's height, so it gets a tiny font of its own.)
                if (bullet != null && li < lines.lastIndex) withStyle(ParagraphStyle(lineHeight = 6.sp, lineHeightStyle = keep)) { withStyle(SpanStyle(fontSize = 4.sp)) { append(" ") } }
                if (li == lines.lastIndex && bi < blocks.lastIndex) withStyle(ParagraphStyle(lineHeight = 12.sp, lineHeightStyle = keep)) { withStyle(SpanStyle(fontSize = 8.sp)) { append(" ") } }
            }
        }
    }

    private fun shortDir(dir: String) = dir.replace(Regex("^/home/[^/]+"), "~")
    private fun projectName(dir: String) = dir.trimEnd('/').substringAfterLast('/').ifBlank { dir }

    private fun suggestName(dir: String): String {
        val base = projectName(dir).lowercase().replace(Regex("[^a-z0-9-]"), "-").take(20).ifBlank { "session" }
        if (AppState.sessions.none { it.name == base }) return base
        return (2..99).map { "$base-$it" }.first { n -> AppState.sessions.none { it.name == n } }
    }

    private fun sizeText(kb: Int) = if (kb >= 1024) "%.1f MB".format(kb / 1024.0) else "$kb KB"

    private fun ago(ts: String): String {
        val then = runCatching { Instant.parse(ts) }.getOrNull() ?: return ""
        val d = Duration.between(then, Instant.now())
        return when {
            d.toMinutes() < 1 -> "just now"
            d.toMinutes() < 60 -> "${d.toMinutes()} min ago"
            d.toHours() < 24 -> "${d.toHours()} h ago"
            else -> "${d.toDays()} days ago"
        }
    }

    private fun countersText(): String {
        val hours = (System.currentTimeMillis() - settings.countersSince) / 3_600_000.0
        return "Over %.1f h: mic link open %d s · speaking %d s · button claims %d".format(
            hours, settings.micOpenMs / 1000, settings.speakingMs / 1000, settings.claims,
        )
    }
}
