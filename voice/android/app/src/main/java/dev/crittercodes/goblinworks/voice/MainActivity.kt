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
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.Logout
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.Code
import androidx.compose.material.icons.outlined.Bolt
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.automirrored.outlined.VolumeUp
import androidx.compose.material.icons.outlined.Replay
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.Pause
import androidx.compose.material.icons.outlined.CallEnd
import androidx.compose.material.icons.outlined.Call
import kotlinx.coroutines.launch
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.draw.clip
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.AddPhotoAlternate
import androidx.compose.material.icons.outlined.ArrowUpward
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.ChatBubbleOutline
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.CreateNewFolder
import androidx.compose.material.icons.outlined.DarkMode
import androidx.compose.material.icons.outlined.DeleteOutline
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
import androidx.compose.material.icons.outlined.UnfoldMore
import androidx.compose.material.icons.outlined.ViewSidebar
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
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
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
import dev.crittercodes.goblinworks.voice.core.Board
import dev.crittercodes.goblinworks.voice.core.BoardClient
import dev.crittercodes.goblinworks.voice.core.Pairing
import dev.crittercodes.goblinworks.voice.core.SaveGuard
import dev.crittercodes.goblinworks.voice.core.Protocol
import dev.crittercodes.goblinworks.voice.core.ServerSettings
import java.time.Duration
import java.time.Instant

/**
 * The app, in BARF's shell (docs/parity/BARF-PARITY.md): a header with the panel icon, the sidebar as a bottom sheet
 * (project switcher, OPERATE, SESSIONS, TOOLS, a footer of toggles), a bottom tab bar, and BARF's pages mapped to voice
 * sessions — Dashboard, Chat (the active session), Sessions, Projects, Waiting for You. Row numbers (S1, C3, K1 …)
 * refer to the checklist.
 */
@OptIn(ExperimentalMaterial3Api::class, androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
class MainActivity : ComponentActivity() {
    /** The bottom bar: the conversation and the overviews; the dev team's pages join here (DECISIONS 17): Questions (S1d). */
    private enum class Tab(val label: String, val icon: ImageVector) {
        CHAT("Chat", Icons.Outlined.ChatBubbleOutline),
        DASHBOARD("Dashboard", Icons.Outlined.GridView),
        QUESTIONS("Questions", Icons.Outlined.QuestionAnswer),
        WAITING("Waiting", Icons.Outlined.Info),
    }

    private sealed interface Page {
        data class Main(val tab: Tab) : Page
        data class NewSession(val dir: String) : Page
        data object NewProject : Page
        data object Settings : Page
        /** One question on the board: its detail, its answers, and answering it. */
        data class Question(val project: String, val id: String) : Page
    }

    private lateinit var settings: Settings
    private val page = mutableStateOf<Page>(Page.Main(Tab.CHAT))
    private val sidebarOpen = mutableStateOf(false)
    private val pendingPair = mutableStateOf<ServerSettings?>(null)
    private val pairError = mutableStateOf<String?>(null)

    private val permissions = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { startIfReady() }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        settings = Settings(this)
        AppState.themeMode.value = settings.themeMode
        // a question being answered comes back with its draft when Android makes the activity again
        val qp = savedInstanceState?.getString("questionProject"); val qi = savedInstanceState?.getString("questionId")
        if (qp != null && qi != null) page.value = Page.Question(qp, qi)
        // saves not yet applied outlive the process too: his words, the ids before, the outcome (one under way comes
        // back to be judged, never resent); only when this process has none of its own (it is a new one)
        if (AppState.saves.isEmpty()) AppState.saves.putAll(SaveGuard.decode(savedInstanceState?.getString("saves")))
        if (AppState.unsure.isEmpty()) AppState.unsure.putAll(SaveGuard.decodeSent(savedInstanceState?.getString("unsure")))
        handleLink(intent)
        CatchUpWorker.schedule(this)
        // the board read again only while the app is in front: on each return to it, then every 15 minutes
        lifecycleScope.launch {
            repeatOnLifecycle(androidx.lifecycle.Lifecycle.State.STARTED) {
                while (true) { if (settings.server != null && !AppState.boardLoading.value) refreshBoard(); kotlinx.coroutines.delay(15 * 60_000L) }
            }
        }
        setContent {
            val mode = AppState.themeMode.value
            val dark = when (mode) { "light" -> false; "dark" -> true; else -> androidx.compose.foundation.isSystemInDarkTheme() }
            // The status bar's icons follow the app's light/dark choice, not just the phone's.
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
        if (AppState.saves.isNotEmpty()) outState.putString("saves", SaveGuard.encode(AppState.saves.toMap()))
        if (AppState.unsure.isNotEmpty()) outState.putString("unsure", SaveGuard.encodeSent(AppState.unsure.toMap()))
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleLink(intent)
    }

    private fun handleLink(intent: Intent?) {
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

    private fun startIfReady() {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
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
    private fun go(p: Page) { page.value = p; sidebarOpen.value = false }
    private fun goTab(t: Tab) = go(Page.Main(t))

    private fun activeSession() = AppState.sessions.firstOrNull { it.name == AppState.active.value }
    private fun currentProject(): String? {
        val dirs = AppState.sessions.map { it.dir }.distinct()
        return AppState.selectedProject.value?.takeIf { it in dirs } ?: activeSession()?.dir ?: dirs.firstOrNull()
    }
    private fun hasNews(name: String) = name != AppState.active.value && AppState.answers[name]?.heard == false

    // ================================================================ shell

    @Composable
    private fun App() {
        val p = LocalPalette.current
        AppState.pendingInstall.value?.let { confirm ->
            LaunchedEffect(confirm) { AppState.pendingInstall.value = null; runCatching { startActivity(confirm) } }
        }
        Surface(Modifier.fillMaxSize(), color = p.background) {
            Column(Modifier.safeDrawingPadding()) {
                if (settings.server == null && pendingPair.value == null && page.value !is Page.Settings) {
                    Header("Goblinworks", onPanel = null)
                    PairScreen()
                    return@Column
                }
                Box(Modifier.weight(1f)) {
                    Column {
                        when (val pg = page.value) {
                            is Page.Main -> when (pg.tab) {
                                Tab.DASHBOARD -> DashboardPage()
                                Tab.CHAT -> ChatPage()
                                Tab.QUESTIONS -> QuestionsPage()
                                Tab.WAITING -> WaitingPage()
                            }
                            is Page.Question -> QuestionPage(pg.project, pg.id)
                            is Page.NewSession -> NewSessionPage(pg.dir)
                            Page.NewProject -> ProjectsPage()
                            Page.Settings -> SettingsPage()
                        }
                    }
                    Toast()
                }
                if (!WindowInsets.isImeVisible) TabBar()
            }
        }
        if (sidebarOpen.value) Sidebar()
        Dialogs()
        // Whether there is a board (the Questions tab) and its dot: read when the hub is reached, on each visit to the
        // page, and while the app is in front (onCreate: on each return, then every 15 minutes), so the tab appears once
        // a board does.
        // on connect, always a fresh read (an older one still loading is dropped by boardReads when it lands)
        LaunchedEffect(AppState.connected.value) { if (AppState.connected.value) refreshBoard() }
        // a board read: an "it may have been saved" warning clears once his answer shows in the list
        LaunchedEffect(AppState.boardView.value) {
            val v = AppState.boardView.value ?: return@LaunchedEffect
            // the board says whose it is (hub and project): a warning is never cleared against another's board, and one
            // for a question no longer on its own project's board goes
            val left = SaveGuard.stillUnsure(AppState.unsure.toMap(), v).keys
            AppState.unsure.keys.filter { it !in left }.forEach { AppState.unsure.remove(it) }
        }
    }

    /** S1: 56 dp, the panel icon, the title (14 sp medium, 80 %) and a muted subtitle; nothing else. */
    @Composable
    private fun Header(title: String, subtitle: String? = null, onPanel: (() -> Unit)? = { sidebarOpen.value = true },
                       onBack: (() -> Unit)? = null, companion: (@Composable () -> Unit)? = null, actions: @Composable RowScope.() -> Unit = {}) {
        val p = LocalPalette.current
        // Every page's top matches the chat's (DECISIONS 27, 29): round buttons, a clear title.
        Row(Modifier.fillMaxWidth().heightIn(min = 68.dp).padding(horizontal = 12.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            when {
                onBack != null -> RoundAction(Icons.AutoMirrored.Outlined.ArrowBack, "Back", p.foreground, onClick = onBack)
                onPanel != null -> RoundAction(Icons.Outlined.ViewSidebar, "Open the sidebar", p.foreground, flip = true, onClick = onPanel)
            }
            Column(Modifier.weight(1f).padding(start = 12.dp)) {
                Text(title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, color = p.foreground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (subtitle != null) Text(subtitle, style = MaterialTheme.typography.bodySmall, color = p.mutedForeground, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            // The goblin's home (DECISIONS 28): his head peeks over the header's bottom line.
            if (companion != null) Box(Modifier.align(Alignment.Bottom)) { companion() }
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) { actions() }
        }
    }

    /**
     * The chat's top, made for the goblin (DECISIONS 29, after Dot and Muse): a round menu button on the left, his head
     * in the middle with the session's name in a pill under it (tap: the sidebar), call and ⋯ in one pill on the right
     * (Open in Claude and Remove session are in ⋯). It floats over the conversation, which fades out beneath it.
     */
    @Composable
    private fun BoxScope.ChatTop(s: Protocol.Session, onMenu: () -> Unit, menu: Boolean, onMenuClose: () -> Unit, onRemove: () -> Unit) {
        val p = LocalPalette.current
        Box(Modifier.align(Alignment.TopCenter).fillMaxWidth().height(CHAT_TOP.dp)
            .background(Brush.verticalGradient(0f to p.background, 0.86f to p.background, 1f to p.background.copy(alpha = 0f))))
        Box(Modifier.align(Alignment.TopStart).padding(start = 12.dp, top = 10.dp).size(48.dp).clip(CircleShape).background(p.card)
            .border(1.dp, p.border, CircleShape).clickable { sidebarOpen.value = true }, contentAlignment = Alignment.Center) {
            Icon(Icons.Outlined.ViewSidebar, "Open the sidebar", Modifier.size(20.dp).graphicsLayer(scaleX = -1f), tint = p.foreground)
        }
        Column(Modifier.align(Alignment.TopCenter).padding(top = 4.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            HeaderGoblin(s)
            // His name tag, a little below him (DECISIONS 31), and the session under it.
            Text("Bolin", style = MaterialTheme.typography.labelLarge, color = p.foreground, maxLines = 1,
                modifier = Modifier.padding(top = 6.dp).clip(CircleShape).background(p.card).border(1.dp, p.border, CircleShape)
                    .padding(horizontal = 14.dp, vertical = 5.dp))
            Text(s.name, style = MaterialTheme.typography.labelSmall, color = p.mutedForeground, maxLines = 1, overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(top = 3.dp).widthIn(max = 180.dp).clip(CircleShape).clickable { sidebarOpen.value = true }
                    .padding(horizontal = 8.dp, vertical = 2.dp))
        }
        Row(Modifier.align(Alignment.TopEnd).padding(end = 12.dp, top = 10.dp).height(48.dp).clip(CircleShape).background(p.card)
            .border(1.dp, p.border, CircleShape), verticalAlignment = Alignment.CenterVertically) {
            val calling = AppState.conversation.value
            Box(Modifier.size(48.dp).clip(CircleShape).background(if (calling) p.accent else Color.Transparent)
                .clickable { service?.setConversation(!calling) ?: startIfReady() }, contentAlignment = Alignment.Center) {
                Icon(if (calling) Icons.Outlined.CallEnd else Icons.Outlined.Call, if (calling) "End the conversation" else "Talk like a phone call",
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

    /** S11: the tabs, 20 dp icon + 10 sp label, the active one in the foreground colour, a top border. */
    @Composable
    private fun TabBar() {
        val p = LocalPalette.current
        val current = (page.value as? Page.Main)?.tab
        HorizontalDivider(color = p.border)
        Row(Modifier.fillMaxWidth().background(p.background.copy(alpha = 0.95f))) {
            // Questions only while the hub keeps a board: Claude's reading of DECISIONS 0 (the owner, 2026-12-09: "all of
            // it optional").
            val offered = Board.offered(AppState.boardProjects)
            for (t in Tab.entries.filter { it != Tab.QUESTIONS || offered || it == current }) {
                val on = t == current
                val badge = (t == Tab.WAITING && AppState.sessions.any { hasNews(it.name) }) ||
                    (t == Tab.QUESTIONS && (shownBoard(AppState.boardProject.value)?.waiting ?: 0) > 0)
                Column(Modifier.weight(1f).clickable { goTab(t) }.padding(vertical = 8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Box {
                        Icon(t.icon, null, Modifier.size(22.dp), tint = if (on) p.accentInk else p.mutedForeground)
                        if (badge) Box(Modifier.size(7.dp).background(p.accent, CircleShape).align(Alignment.TopEnd))
                    }
                    Spacer(Modifier.height(2.dp))
                    Text(t.label, style = MaterialTheme.typography.labelSmall, color = if (on) p.accentInk else p.mutedForeground)
                }
            }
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

    // ================================================================ sidebar: projects own sessions (DECISIONS 17)

    @Composable
    private fun Sidebar() {
        val p = LocalPalette.current
        val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
        ModalBottomSheet(
            onDismissRequest = { sidebarOpen.value = false }, sheetState = sheet, containerColor = p.sidebar,
            shape = RoundedCornerShape(topStart = 14.dp, topEnd = 14.dp),
            dragHandle = { BottomSheetDefaults.DragHandle(color = p.mutedForeground.copy(alpha = 0.5f)) },
        ) {
            val projects = AppState.sessions.map { it.dir }.distinct()
            Column(Modifier.verticalScroll(rememberScrollState()).padding(bottom = 16.dp)) {
                Row(Modifier.padding(horizontal = 16.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    androidx.compose.foundation.Image(androidx.compose.ui.res.painterResource(R.drawable.goblin_head), "Goblinworks", Modifier.size(30.dp))
                    Spacer(Modifier.width(10.dp))
                    Text("Goblinworks", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold, color = p.foreground, modifier = Modifier.weight(1f))
                    Dot(if (AppState.connected.value) p.green else p.red)
                    IconButton(onClick = { sidebarOpen.value = false }) { Icon(Icons.Outlined.ViewSidebar, "Close the sidebar", Modifier.size(18.dp).graphicsLayer(scaleX = -1f), tint = p.mutedForeground) }
                }
                HorizontalDivider(color = p.border)

                // PROJECTS, with "+" for a new project.
                Row(Modifier.padding(start = 20.dp, end = 8.dp, top = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("PROJECTS", style = MaterialTheme.typography.labelMedium.copy(letterSpacing = 1.4.sp, fontSize = 11.sp), color = p.mutedForeground, modifier = Modifier.weight(1f))
                    IconButton(onClick = { service?.loadProjects(); go(Page.NewProject) }) { Icon(Icons.Outlined.CreateNewFolder, "New project", Modifier.size(18.dp), tint = p.mutedForeground) }
                }
                if (projects.isEmpty()) Text("No projects yet.", style = MaterialTheme.typography.bodyMedium, color = p.mutedForeground, modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp))
                for (dir in projects) ProjectGroup(dir)
                SidebarItem(Icons.Outlined.Add, "New project", muted = true) { service?.loadProjects(); go(Page.NewProject) }

                // The footer: settings and the toggles.
                HorizontalDivider(color = p.border, modifier = Modifier.padding(top = 10.dp, bottom = 6.dp))
                SidebarItem(Icons.Outlined.Settings, "Settings", selected = page.value == Page.Settings) { go(Page.Settings) }
                var notify by remember { mutableStateOf(settings.notifyAnswers) }
                SidebarItem(if (notify) Icons.Outlined.Notifications else Icons.Outlined.NotificationsOff, if (notify) "Notifications on" else "Notifications off") {
                    notify = !notify; settings.notifyAnswers = notify
                }
                val dark = when (AppState.themeMode.value) { "light" -> false; "dark" -> true; else -> androidx.compose.foundation.isSystemInDarkTheme() }
                SidebarItem(if (dark) Icons.Outlined.LightMode else Icons.Outlined.DarkMode, if (dark) "Light mode" else "Dark mode") {
                    val mode = if (dark) "light" else "dark"
                    settings.themeMode = mode; AppState.themeMode.value = mode
                }
                var confirm by remember { mutableStateOf(false) }
                SidebarItem(Icons.AutoMirrored.Outlined.Logout, "Disconnect") { confirm = true }
                if (confirm) AlertDialog(
                    onDismissRequest = { confirm = false },
                    title = { Text("Disconnect from the server?") },
                    text = { Text("This phone forgets the server's address and key. Pair again to come back.") },
                    confirmButton = { TextButton(onClick = { confirm = false; pairWith(null); stopService(Intent(this@MainActivity, VoiceService::class.java)); sidebarOpen.value = false }) { Text("Disconnect") } },
                    dismissButton = { TextButton(onClick = { confirm = false }) { Text("Cancel") } },
                )
            }
        }
    }

    /** A project: its row (open/closed, "+" for a new session), then its sessions. */
    @Composable
    private fun ProjectGroup(dir: String) {
        val p = LocalPalette.current
        val sessions = AppState.sessions.filter { it.dir == dir }
        val hasActive = sessions.any { it.name == AppState.active.value }
        var open by remember(dir) { mutableStateOf(true) }
        Row(
            Modifier.padding(horizontal = 8.dp).fillMaxWidth().height(44.dp).clickable { open = !open }.padding(start = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(if (open) Icons.Outlined.FolderOpen else Icons.Outlined.Folder, null, Modifier.size(18.dp), tint = p.foreground.copy(alpha = 0.85f))
            Spacer(Modifier.width(14.dp))
            Text(projectName(dir), style = MaterialTheme.typography.labelLarge, color = p.foreground, fontWeight = if (hasActive) FontWeight.SemiBold else FontWeight.Medium,
                modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (!open && sessions.any { hasNews(it.name) }) Dot(p.accent)
            IconButton(onClick = { service?.loadConversations(dir); go(Page.NewSession(dir)) }) {
                Icon(Icons.Outlined.Add, "New session in ${projectName(dir)}", Modifier.size(18.dp), tint = p.mutedForeground)
            }
        }
        if (open) for (s in sessions) Row(Modifier.padding(start = 22.dp)) {
            SidebarItem(Icons.Outlined.ChatBubbleOutline, s.name, selected = s.name == AppState.active.value, trailing = { StatusDot(s) }) {
                service?.switchTo(s.name); goTab(Tab.CHAT)
            }
        }
    }

    /** S5: small, spaced capitals. */
    @Composable
    private fun GroupLabel(text: String) = Text(
        text.uppercase(), style = MaterialTheme.typography.labelMedium.copy(letterSpacing = 1.4.sp, fontSize = 11.sp),
        color = LocalPalette.current.mutedForeground, modifier = Modifier.padding(start = 20.dp, top = 16.dp, bottom = 6.dp),
    )

    /** S6: icon + label, no fill unless current. */
    @Composable
    private fun SidebarItem(icon: ImageVector, label: String, selected: Boolean = false, muted: Boolean = false,
                            trailing: @Composable () -> Unit = {}, onClick: () -> Unit) {
        val p = LocalPalette.current
        Row(
            Modifier.padding(horizontal = 8.dp).fillMaxWidth().height(44.dp)
                .then(if (selected) Modifier.background(p.accent.copy(alpha = 0.14f), RoundedCornerShape(22.dp)) else Modifier)
                .clickable(onClick = onClick).padding(horizontal = 12.dp),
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
        val s = activeSession()
        var menu by remember { mutableStateOf(false) }
        var confirm by remember { mutableStateOf(false) }
        if (s == null) Header("Goblinworks")
        if (s == null) { EmptyPage("No voice session yet", "Open the sidebar and start one in a project.") { service?.loadProjects(); go(Page.NewProject) }; return }
        if (confirm) AlertDialog(
            onDismissRequest = { confirm = false },
            title = { Text("Remove ${s.name}?") },
            text = { Text("The voice session stops. Its conversation stays on the server and can be brought back later.") },
            confirmButton = { TextButton(onClick = { confirm = false; service?.remove(s.name) }) { Text("Remove") } },
            dismissButton = { TextButton(onClick = { confirm = false }) { Text("Cancel") } },
        )
        LaunchedEffect(s.name) { if (AppState.historyOf.value != s.name) service?.loadHistory(s.name) }
        // The real conversation (Claude's record of it), then anything said through Goblinworks since it was read.
        val tick = AppState.tick.intValue
        val history = AppState.history.toList()
        val since = history.lastOrNull()?.ts ?: ""
        val live = remember(tick, s.name, since, history.size) {
            // Only what the history doesn't hold yet: an answer the Stop hook relayed is also in the transcript, by text.
            val known = history.map { it.text.trim() }.toSet()
            AppState.bySeq.values.filter { it.session == s.name && (it.from == "you" || it.fromClaude) && it.ts > since && since.isNotEmpty() }
                .sortedBy { it.seq }
                .map { Protocol.HistoryItem(if (it.from == "you") "you" else "claude", it.text.ifBlank { it.speak }, it.ts, it.from == "you", it.images) }
                .filter { it.text.trim() !in known && (it.role == "claude" || it.images.isNotEmpty() || it.text.isNotBlank()) }
                .distinctBy { it.role + it.text.trim() }
        }
        val thread = if (AppState.historyOf.value == s.name) history + live else emptyList()
        val list = rememberLazyListState()
        LaunchedEffect(thread.size, s.working) { if (thread.isNotEmpty()) list.scrollToItem(thread.size - 1 + if (s.working) 1 else 0) }
        Box(Modifier.weight(1f).fillMaxWidth()) {
            when {
                AppState.historyLoading.value && thread.isEmpty() -> Text("Loading the conversation…", style = MaterialTheme.typography.bodyMedium,
                    color = p.mutedForeground, modifier = Modifier.align(Alignment.Center))
                thread.isEmpty() -> Greeting(s.name)
                else -> LazyColumn(Modifier.fillMaxSize(), state = list, contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = CHAT_TOP.dp, bottom = 16.dp),
                    verticalArrangement = Arrangement.spacedBy(24.dp)) {
                    items(thread.size) { i ->
                        val it = thread[i]
                        when (it.role) {
                            "you" -> OwnerBubble(it)
                            "claude" -> ClaudeMessage(it)
                            else -> Note(it.text)
                        }
                    }
                    if (s.working) item { Working() }
                }
            }
            ChatTop(s, onMenu = { menu = true }, menu = menu, onMenuClose = { menu = false }, onRemove = { confirm = true })
        }
        PlayerBar()
        Composer()
    }

    /** What the pet is doing; each is a loop rendered in Blender from the owner's goblin (art/rig/animate.py). */
    /** The height of the chat's floating top (the goblin, his name, the buttons). */
    private val CHAT_TOP = 246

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
    private fun OwnerBubble(m: Protocol.HistoryItem) {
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
            if (m.text.isNotBlank()) Text(m.text, style = MaterialTheme.typography.bodyLarge, color = p.foreground,
                modifier = Modifier.widthIn(max = 300.dp)
                    .background(Brush.linearGradient(listOf(p.secondary, p.muted)), RoundedCornerShape(16.dp, 16.dp, 8.dp, 16.dp))
                    .border(1.dp, p.border.copy(alpha = 0.5f), RoundedCornerShape(16.dp, 16.dp, 8.dp, 16.dp))
                    .padding(horizontal = 14.dp, vertical = 8.dp))
            if (m.viaVoice) Row(Modifier.padding(top = 4.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Outlined.Mic, null, Modifier.size(12.dp), tint = p.mutedForeground)
                Spacer(Modifier.width(3.dp))
                Text("via Goblinworks", style = MaterialTheme.typography.bodySmall, color = p.mutedForeground)
            }
        }
    }

    /** A picture on the hub, loaded in the background (with the token), rounded like the bubbles. */
    @Composable
    private fun RemotePicture(path: String, size: Int) {
        val p = LocalPalette.current
        var bmp by remember(path) { mutableStateOf<android.graphics.Bitmap?>(null) }
        LaunchedEffect(path) { bmp = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { Pictures.load(this@MainActivity, path) } }
        Box(Modifier.size(size.dp).background(p.muted, RoundedCornerShape(12.dp)).border(1.dp, p.border.copy(alpha = 0.5f), RoundedCornerShape(12.dp)),
            contentAlignment = Alignment.Center) {
            val b = bmp
            if (b != null) androidx.compose.foundation.Image(b.asImageBitmap(), null, Modifier.size(size.dp).clip(RoundedCornerShape(12.dp)),
                contentScale = androidx.compose.ui.layout.ContentScale.Crop)
            else Icon(Icons.Outlined.Image, null, Modifier.size(20.dp), tint = p.mutedForeground)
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
    @Composable
    private fun ClaudeMessage(m: Protocol.HistoryItem) {
        val p = LocalPalette.current
        Row(Modifier.fillMaxWidth().animateContentSize()) {
            Avatar()
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(markdownLite(m.text, p), style = MaterialTheme.typography.bodyLarge, color = p.foreground)
                Row(Modifier.padding(top = 2.dp)) {
                    Icon(Icons.AutoMirrored.Outlined.VolumeUp, "Read this aloud", Modifier.size(32.dp).clip(CircleShape).clickable { service?.playText(m.text) }.padding(7.dp),
                        tint = p.mutedForeground)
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
    private fun Working() {
        val p = LocalPalette.current
        // A new word every couple of seconds and a light sweeping across it: it's alive, not hung.
        var i by remember { mutableStateOf((THINKING.indices).random()) }
        LaunchedEffect(Unit) { while (true) { kotlinx.coroutines.delay(2200); i = (i + 1 + (0 until THINKING.size - 1).random()) % THINKING.size } }
        val sweep = androidx.compose.animation.core.rememberInfiniteTransition(label = "shimmer")
        val x by sweep.animateFloat(-200f, 700f, androidx.compose.animation.core.infiniteRepeatable(
            androidx.compose.animation.core.tween(1600, easing = androidx.compose.animation.core.LinearEasing)), label = "x")
        val shine = Brush.linearGradient(listOf(p.mutedForeground, p.foreground, p.mutedForeground),
            start = androidx.compose.ui.geometry.Offset(x, 0f), end = androidx.compose.ui.geometry.Offset(x + 200f, 0f))
        Row(verticalAlignment = Alignment.CenterVertically) {
            GoblinPet(30, Mood.THINKING, head = true); Spacer(Modifier.width(8.dp))
            androidx.compose.animation.AnimatedContent(THINKING[i], label = "word",
                transitionSpec = { (androidx.compose.animation.fadeIn() togetherWith androidx.compose.animation.fadeOut()) }) { word ->
                Text("$word…", style = MaterialTheme.typography.bodyLarge.copy(brush = shine))
            }
        }
    }

    /**
     * The owner's mockup (DECISIONS 26): a round + (pictures) on the left, a one-line pill with the mic inside, a round
     * lime send on the right. What is happening (listening, sending, in a call, speaking) shows in a line above it.
     */
    @Composable
    private fun Composer() {
        val p = LocalPalette.current
        var text by remember { mutableStateOf("") }
        val picked = AppState.picked
        var sending by remember { mutableStateOf(false) }
        val pick = androidx.activity.compose.rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(6)) { uris ->
            picked.addAll(uris.filter { it !in picked }.take(6 - picked.size))
        }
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
                    }
                    Box(Modifier.align(Alignment.TopEnd).padding(3.dp).size(20.dp).background(p.background.copy(alpha = 0.8f), CircleShape)
                        .clickable { picked.remove(u) }, contentAlignment = Alignment.Center) {
                        Icon(Icons.Outlined.Close, "Remove", Modifier.size(12.dp), tint = p.foreground)
                    }
                }
            }
            val status = when {
                sending -> "Sending…" to p.mutedForeground
                listening -> "Listening" to p.amber
                AppState.speaking.value -> "Speaking · tap the mic to stop" to p.mutedForeground
                calling -> "In conversation" to p.accentInk
                else -> null
            }
            if (status != null) Text(status.first, style = MaterialTheme.typography.labelMedium, color = status.second,
                modifier = Modifier.padding(start = 64.dp, bottom = 6.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(48.dp).clip(CircleShape).border(1.dp, p.border, CircleShape)
                    .clickable(enabled = picked.size < 6 && !sending) { pick.launch(androidx.activity.result.PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
                    contentAlignment = Alignment.Center) { Icon(Icons.Outlined.Add, "Add pictures", Modifier.size(22.dp), tint = p.foreground) }
                Spacer(Modifier.width(8.dp))
                Row(Modifier.weight(1f).heightIn(min = 52.dp).background(p.card, RoundedCornerShape(26.dp)).border(1.dp, p.border, RoundedCornerShape(26.dp))
                    .padding(start = 18.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.weight(1f).padding(vertical = 12.dp)) {
                        if (text.isEmpty()) Text(if (listening) "Listening…" else "Ask GoblinWorks anything…", style = MaterialTheme.typography.bodyLarge,
                            color = p.mutedForeground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        BasicTextField(text, { text = it }, Modifier.fillMaxWidth(), textStyle = MaterialTheme.typography.bodyLarge.copy(color = p.foreground),
                            cursorBrush = SolidColor(p.accentInk), maxLines = 6)
                    }
                    IconButton(onClick = { if (service != null) VoiceService.tap(this@MainActivity) else startIfReady() }) {
                        Icon(Icons.Outlined.Mic, if (listening) "Stop listening" else "Talk", Modifier.size(22.dp), tint = if (listening) p.amber else p.foreground)
                    }
                }
                Spacer(Modifier.width(8.dp))
                val can = (text.isNotBlank() || picked.isNotEmpty()) && !sending
                Box(Modifier.size(52.dp).clip(CircleShape).background(p.accent)
                    .clickable(enabled = can) {
                        if (picked.isEmpty()) { service?.sendText(text); text = "" }
                        else {
                            val words = text; val uris = picked.toList()
                            sending = true
                            scope.launch {
                                val r = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { runCatching { Pictures.send(this@MainActivity, words, uris) } }
                                sending = false
                                r.onSuccess { text = ""; picked.clear() }.onFailure { AppState.error.value = it.message ?: "Sending failed" }
                            }
                        }
                    }, contentAlignment = Alignment.Center) {
                    Icon(Icons.AutoMirrored.Outlined.Send, "Send", Modifier.size(22.dp), tint = p.onAccent.copy(alpha = if (can) 1f else 0.45f))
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
    private fun ColumnScope.PageBody(content: androidx.compose.foundation.lazy.LazyListScope.() -> Unit) =
        LazyColumn(Modifier.weight(1f).fillMaxWidth(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp), content = content)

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

    @Composable
    private fun ColumnScope.DashboardPage() {
        // Per project (DECISIONS 27): the project of the session you're in. Fills out as the dev team is ported.
        val p = LocalPalette.current
        val dir = activeSession()?.dir
        if (dir == null) { Header("Dashboard"); EmptyPage("No project yet", "Start a voice session in a project and its dashboard shows here.") { service?.loadProjects(); go(Page.NewProject) }; return }
        val sessions = AppState.sessions.filter { it.dir == dir }
        val names = sessions.map { it.name }.toSet()
        val info = AppState.projectInfo[dir]
        LaunchedEffect(dir, AppState.tick.intValue / 20) { service?.loadProject(dir) }
        Header(projectName(dir), shortDir(dir))
        val tick = AppState.tick.intValue
        val recent = remember(tick, dir) { AppState.bySeq.values.filter { it.fromClaude && it.session in names }.sortedByDescending { it.seq }.take(6) }
        PageBody {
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
                        onClick = { m.session?.let { service?.switchTo(it) }; goTab(Tab.CHAT) })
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
            onClick = { service?.switchTo(s.name); goTab(Tab.CHAT) }, trailing = {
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
        BackHandler { goTab(Tab.CHAT) }
        Header("New project", "Start one, bring one in from GitHub, or pick a folder", onPanel = null, onBack = { goTab(Tab.CHAT) })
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
                    if (AppState.projects.isEmpty()) CardEmpty("Loading…")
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

    @Composable
    private fun ColumnScope.WaitingPage() {
        val waiting = AppState.sessions.filter { hasNews(it.name) }
        Header("Waiting for You", if (waiting.isEmpty()) "Nothing waiting" else "${waiting.size} with an answer you haven't heard")
        if (waiting.isEmpty()) { EmptyPage("Nothing needs your attention.", ""); return }
        PageBody {
            item {
                KCard("Answers waiting", waiting.size) {
                    for (s in waiting) {
                        val a = AppState.answers[s.name]!!
                        KRow(s.name, a.speak + " · " + ago(a.ts), trailing = { StatusDot(s) }, onClick = { service?.switchTo(s.name); goTab(Tab.CHAT) })
                    }
                }
            }
        }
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
     * The Questions tab: per project, the open questions on its board (number, title, the question briefly) and
     * whether the owner's answer to each waits to be recorded or is recorded; parked ones under them; answers taken back
     * but written into the docs anyway, flagged at the top. A tap opens the question.
     */
    @Composable
    private fun ColumnScope.QuestionsPage() {
        val p = LocalPalette.current
        LaunchedEffect(Unit) { loadBoard() }
        val project = AppState.boardProject.value
        val view = shownBoard(project)
        val problem = AppState.boardProblem.value
        val loading = AppState.boardLoading.value
        val boards = AppState.boardProjects.filter { it.board }
        Header("Questions",
            when {
                project == null -> if (loading) "Loading…" else "No board yet"
                view == null -> project
                else -> "$project · ${view.open.size} open" + if (view.waiting > 0) " · ${view.waiting} waiting for you" else ""
            },
            actions = { RoundAction(Icons.Outlined.Refresh, "Read the board again", if (loading) p.mutedForeground else p.foreground) { if (!loading) loadBoard() } })
        if (boards.size > 1) Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            for (b in boards) {
                val on = b.name == project
                Text(b.name, style = MaterialTheme.typography.labelLarge, color = if (on) p.onAccent else p.foreground,
                    modifier = Modifier.clip(CircleShape).background(if (on) p.accent else p.card).border(1.dp, if (on) p.accent else p.border, CircleShape)
                        .clickable { if (!on) { AppState.boardProject.value = b.name; AppState.boardView.value = null; AppState.boardProblem.value = null; loadBoard(only = b.name) } }
                        .padding(horizontal = 14.dp, vertical = 7.dp))
            }
        }
        if (problem != null && view == null) { BoardProblem(problem); return }
        if (view == null && loading) { Text("Reading the board…", style = MaterialTheme.typography.bodyMedium, color = p.mutedForeground, modifier = Modifier.padding(20.dp)); return }
        if (project == null || view == null) {
            EmptyPage("No questions board yet", "A project keeps one once the hub knows its folder: on the hub, devteam/bin/hub.mjs project add <name> <folder>.")
            return
        }
        PageBody {
            if (problem != null) item { BoardProblem(problem, inline = true) }
            if (view.flagged.isNotEmpty()) item {
                KCard("Taken back, but in the docs", view.flagged.size) {
                    Text("These were taken back after a records session had already written them in. Take them out of the docs.",
                        style = MaterialTheme.typography.bodySmall, color = p.amber, modifier = Modifier.padding(horizontal = 4.dp))
                    for (a in view.flagged) KRow("${a.question} · ${Board.stanceLabel(a.stance)}", "“${Board.brief(a.words, 120)}” · ${ago(a.at)}",
                        onClick = if (view.questions.any { it.id == a.question }) ({ go(Page.Question(project, a.question)) }) else null)   // a closed one: all there is, is here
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
            onClick = { go(Page.Question(project, q.id)) })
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
                else -> "The board couldn't be read"
            }) {
                Text(problem.message, style = MaterialTheme.typography.bodyMedium, color = p.foreground, modifier = Modifier.padding(horizontal = 6.dp))
                if (inline) Text("Showing the board as it was last read.", style = MaterialTheme.typography.bodySmall, color = p.mutedForeground, modifier = Modifier.padding(horizontal = 6.dp))
                if (problem.kind == BoardClient.Kind.KEY_REFUSED) LimeButton("Open Settings") { go(Page.Settings) }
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
        val back = { goTab(Tab.QUESTIONS) }
        BackHandler { back() }
        val view = shownBoard(project).takeIf { AppState.boardProject.value == project }
        val q = view?.questions?.firstOrNull { it.id == id }
        val flagged = view?.flagged?.filter { it.question == id }.orEmpty()
        Header(id, project, onPanel = null, onBack = back, actions = {
            RoundAction(Icons.Outlined.Refresh, "Read the board again", if (AppState.boardLoading.value) p.mutedForeground else p.foreground) {
                if (!AppState.boardLoading.value) loadBoard(only = project)
            }
        })
        // the draft outlives the activity being made again (rememberSaveable, with the page kept in onSaveInstanceState)
        var stance by androidx.compose.runtime.saveable.rememberSaveable(project, id) { mutableStateOf("answer") }
        var words by androidx.compose.runtime.saveable.rememberSaveable(project, id) { mutableStateOf("") }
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
        val back = { if (from != null || fresh) { from = null; fresh = false } else goTab(Tab.CHAT) }
        BackHandler { back() }
        Header("New session", projectName(dir), onPanel = null, onBack = back)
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
                        service?.create(name, dir, from?.id); AppState.selectedProject.value = dir; goTab(Tab.CHAT)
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
        Header("Settings", "Updates, listening & server")
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            KCard("Updates") {
                SettingRow("Version ${packageManager.getPackageInfo(packageName, 0).versionName}", AppState.update.value.ifBlank { null }) {}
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
            KCard("Conversation") {
                Text("Tap the phone icon in the chat box, or say \"let's talk\": after each answer the mic opens again by itself, " +
                    "like a phone call. Say \"end the conversation\", tap, or stay quiet twice to stop. It keeps the glasses' call link " +
                    "busier, so it uses more of their battery.", style = MaterialTheme.typography.bodyMedium, color = p.mutedForeground,
                    modifier = Modifier.padding(horizontal = 6.dp))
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
                Row(Modifier.padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Dot(if (AppState.connected.value) p.green else p.red); Spacer(Modifier.width(8.dp))
                    Text(AppState.status.value, style = MaterialTheme.typography.bodyMedium, color = p.mutedForeground)
                }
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
                    when (val r = Pairing.check(url, token.ifBlank { settings.server?.token ?: "" })) {
                        is Pairing.Result.Ok -> { pairWith(r.settings); error = null; restartService() }
                        is Pairing.Result.Bad -> error = r.reason
                    }
                }
                OutlinedButton(onClick = { service?.reconnectNow() ?: startIfReady() }, Modifier.fillMaxWidth().height(44.dp), shape = RoundedCornerShape(10.dp),
                    border = BorderStroke(1.dp, p.border)) { Text("Reconnect") }
            }
            KCard("Battery test") {
                var counters by remember { mutableStateOf(countersText()) }
                Text(counters, style = MaterialTheme.typography.bodyMedium, color = p.foreground, modifier = Modifier.padding(horizontal = 6.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = { settings.resetCounters(); counters = countersText() }, shape = RoundedCornerShape(10.dp), border = BorderStroke(1.dp, p.border)) { Text("Reset") }
                    OutlinedButton(onClick = { counters = countersText() }, shape = RoundedCornerShape(10.dp), border = BorderStroke(1.dp, p.border)) { Text("Refresh") }
                }
            }
            OutlinedButton(onClick = { stopService(Intent(this@MainActivity, VoiceService::class.java)) }, Modifier.fillMaxWidth().height(44.dp),
                shape = RoundedCornerShape(10.dp), border = BorderStroke(1.dp, p.border)) { Text("Stop listening for taps") }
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
