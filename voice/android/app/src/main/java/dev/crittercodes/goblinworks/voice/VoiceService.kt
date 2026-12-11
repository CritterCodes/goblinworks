package dev.crittercodes.goblinworks.voice

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.net.ConnectivityManager
import android.net.Network
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import dev.crittercodes.goblinworks.voice.core.Protocol
import dev.crittercodes.goblinworks.voice.core.TurnMachine
import dev.crittercodes.goblinworks.voice.core.TurnMachine.Action
import dev.crittercodes.goblinworks.voice.core.TurnMachine.Cue
import dev.crittercodes.goblinworks.voice.core.TurnMachine.Input
import java.time.Instant
import java.util.UUID

/**
 * Runs with the screen off and the phone in a pocket: owns the glasses' taps, the mic, the voice, and the light
 * connection to the hub. Everything happens on the main thread; the turn logic is TurnMachine.
 *
 * Taps: one = talk (or stop Claude talking), two = jump to the session that just answered and hear it,
 * three = back to the session before.
 */
class VoiceService : Service() {
    companion object {
        const val ACTION_STOP = "stop"
        const val ACTION_TAP = "tap"
        /** Answers missed while away are spoken only if this recent; older ones wait as notifications. */
        private const val SPEAK_MISSED_WITHIN_MS = 10 * 60_000L

        var instance: VoiceService? = null
            private set

        fun start(context: Context) = context.startForegroundService(Intent(context, VoiceService::class.java))
        fun tap(context: Context) = context.startService(Intent(context, VoiceService::class.java).setAction(ACTION_TAP))
    }

    private val main = Handler(Looper.getMainLooper())
    private lateinit var settings: Settings
    private lateinit var machine: TurnMachine
    private lateinit var connection: Connection
    private lateinit var buttons: ButtonClaim
    private lateinit var mic: Mic
    private lateinit var speaker: Speaker
    /** Which message each queued speech belongs to (0 = not a message), to mark it heard. */
    private val speakingSeqs = ArrayDeque<Long>()
    /** True from (re)connecting until the hub's "ready": messages then are ones missed while away. */
    private var catchingUp = true

    val isConnected: Boolean get() = ::connection.isInitialized && connection.isUp

    private val network = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(n: Network) { main.post { connection.kick() } }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        instance = this
        settings = Settings(this)
        machine = TurnMachine()
        Notifications.channels(this)
        startForeground(
            Notifications.SERVICE_ID, Notifications.service(this, "Connecting…"),
            ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE or ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK,
        )
        mic = Mic(this,
            graceMs = { settings.graceMs },
            onHeard = { feed(Input.Heard(it)) },
            onNotHeard = { feed(Input.NotHeard(it)) },
            onTimeout = { feed(Input.MicTimeout) },
            onOpenMs = { settings.micOpenMs += it },
        )
        speaker = Speaker(this, onDone = {
            if (AppState.playState.value == "speaking") AppState.playState.value = "done"
            feed(Input.SpeechDone)
        }, onSpokeMs = { settings.speakingMs += it })
        buttons = ButtonClaim(this,
            onTap = { feed(Input.Tap) },
            onDoubleTap = { jump() },
            onTripleTap = { back() },
            onClaimed = { settings.claims += 1 },
            canClaim = { !mic.isOpen && !speaker.isSpeaking },
        )
        buttons.claim()
        connection = Connection(
            settings = { settings.server },
            // After an app restart the cards are empty: fetch the last messages again to fill them (not spoken).
            since = { if (AppState.answers.isEmpty()) maxOf(0, settings.lastSeq - 50) else settings.lastSeq },
            log = { settings.logId },
            onFrame = ::onFrame,
            onUp = {
                feed(Input.Connection(true))
                status("Connected · tap your glasses to talk")
            },
            onDown = { reason ->
                catchingUp = true
                // Whatever was on its way is not coming: let the buttons work again.
                AppState.projectBusy.value = false; AppState.starting.value = null; AppState.historyEarlierLoading.value = false
                feed(Input.Connection(false))
                status("Offline: $reason")
            },
        )
        getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(network)
        connection.start()
        AppState.running.value = true
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> { stopSelf(); return START_NOT_STICKY }
            ACTION_TAP -> feed(Input.Tap)
        }
        return START_STICKY
    }

    override fun onDestroy() {
        instance = null
        runCatching { getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(network) }
        connection.stop()
        mic.release()
        speaker.shutdown()
        buttons.release()
        AppState.running.value = false
        AppState.connected.value = false
        AppState.listening.value = false
        AppState.speaking.value = false
        AppState.status.value = "Stopped"
        super.onDestroy()
    }

    // ---- what the screen can ask for ----

    /**
     * Typed in the app's composer: goes to the active session as written (marked typed, so "back" or "goodbye" is never
     * taken for a voice command). False when it could not be sent: the composer keeps the words.
     */
    fun sendText(text: String): Boolean {
        val t = text.trim()
        val sent = t.isNotEmpty() && send(Protocol.say("p-" + UUID.randomUUID().toString().take(8), t, typed = true))
        if (sent) AppState.lastSendMs.longValue = System.currentTimeMillis()
        return sent
    }

    /** The chat's stop button: the hub stops the session's current turn. */
    fun interrupt(session: String) = send(Protocol.interrupt(session))

    // ---- pause, resume, repeat ----
    /** Set while a resume or repeat is on its way to the speaker: (what, where it starts). */
    private var resuming: Pair<dev.crittercodes.goblinworks.voice.core.Playback, Int>? = null

    fun pausePlayback() = feed(Input.StopSpeech)

    fun resumePlayback() {
        val pb = AppState.playing.value
        val rest = pb?.remaining().orEmpty()
        if (pb == null || rest.isBlank()) { say("There's nothing to continue.", Cue.HUB); return }
        resuming = pb to pb.at
        say(rest, Cue.ANSWER)
    }

    fun repeatPlayback() {
        val pb = AppState.playing.value ?: run { say("There's nothing to repeat.", Cue.HUB); return }
        pb.at = 0
        resuming = pb to 0
        say(pb.text, Cue.ANSWER)
    }

    /** Hear one answer from Chat again (the whole of it, made speakable). */
    fun playText(markdown: String) {
        val pb = dev.crittercodes.goblinworks.voice.core.Playback(dev.crittercodes.goblinworks.voice.core.Spoken.forSpeech(markdown))
        speaker.stop(); feed(Input.StopSpeech)
        resuming = pb to 0
        say(pb.text, Cue.ANSWER)
    }

    fun switchTo(session: String) = send(Protocol.switchTo(session))
    fun jump() { speaker.stop(); send(Protocol.jump()) }
    fun back() { speaker.stop(); send(Protocol.back()) }
    fun create(name: String, dir: String, from: String?) {
        if (send(Protocol.create(name, dir, from))) { AppState.starting.value = name; AppState.startedAt[name] = System.currentTimeMillis() }
    }
    fun remove(session: String) = send(Protocol.remove(session))
    fun loadProjects() = send(Protocol.projects())
    fun loadProject(dir: String) = send(Protocol.project(dir))
    fun newProject(name: String, github: Boolean) { AppState.projectBusy.value = true; send(Protocol.newProject(name, github)) }
    fun importRepo(url: String) { AppState.projectBusy.value = true; send(Protocol.importRepo(url)) }
    fun loadConversations(dir: String) { AppState.conversations.clear(); send(Protocol.conversations(dir)) }
    fun reconnectNow() = connection.kick()

    /** Ask for a session's real conversation; done again (once things settle) whenever it changes. */
    fun loadHistory(session: String) {
        if (AppState.historyOf.value != session) {
            AppState.history.clear(); AppState.historyOf.value = session; AppState.historyLoading.value = true
            AppState.historyMore.value = false; AppState.historyEarlierLoading.value = false
        }
        main.removeCallbacks(historyAgain)
        send(Protocol.history(session))
    }
    /** Scrolled to the top of the chat: the page before the oldest item shown. */
    fun loadEarlier(session: String) {
        if (AppState.historyEarlierLoading.value || !AppState.historyMore.value || AppState.historyOf.value != session) return
        val before = AppState.history.firstOrNull()?.ts?.takeIf { it.isNotEmpty() } ?: return
        if (send(Protocol.history(session, before = before, limit = 60))) AppState.historyEarlierLoading.value = true
    }
    private val historyAgain = Runnable { AppState.active.value?.let { loadHistory(it) } }
    private fun historySoon() { main.removeCallbacks(historyAgain); main.postDelayed(historyAgain, 1500) }

    private fun send(frame: String): Boolean {
        val sent = connection.send(frame)
        if (!sent) AppState.error.value = "Not connected to the server"
        return sent
    }

    // ---- the turn ----

    private fun feed(input: Input) = perform(machine.on(input))

    private fun perform(actions: List<Action>) {
        for (a in actions) when (a) {
            Action.StartListening -> { speaker.stop(); mic.open() }
            Action.StopListening -> mic.close()
            is Action.Send -> {
                // "continue" / "repeat that": the phone answers these itself.
                val c = dev.crittercodes.goblinworks.voice.core.Playback.command(a.text)
                if (c != null) {
                    if (c == dev.crittercodes.goblinworks.voice.core.Playback.Command.RESUME) resumePlayback() else repeatPlayback()
                    continue
                }
                val id = "p-" + UUID.randomUUID().toString().take(8)
                if (!connection.send(Protocol.say(id, a.text))) perform(listOf(Action.Problem("Not sent: offline")))
            }
            is Action.Speak -> {
                speakingSeqs.removeFirstOrNull()?.let { if (it > 0) AppState.markHeard(it) }
                buttons.speaking(true)
                if (a.cue == Cue.ANSWER) {
                    // An answer is tracked sentence by sentence (pause keeps the place); a resume continues the same one.
                    val (pb, offset) = resuming?.takeIf { it.first.remaining() == a.text || it.first.text == a.text } ?: (dev.crittercodes.goblinworks.voice.core.Playback(a.text) to 0)
                    resuming = null
                    AppState.playing.value = pb; AppState.playState.value = "speaking"; AppState.playingAt.intValue = offset
                    speaker.speak(a.text, a.cue) { i -> pb.at = offset + i; AppState.playingAt.intValue = pb.at }
                } else speaker.speak(a.text, a.cue)
            }
            Action.StopSpeaking -> {
                speaker.stop(); buttons.speaking(false); speakingSeqs.clear()
                if (AppState.playState.value == "speaking") AppState.playState.value = "paused"
            }
            Action.SayOffline -> {
                speaker.speak("Not connected to the server yet. I'm trying again now.", Cue.HUB)
                connection.kick()
            }
            is Action.Problem -> { speaker.problemTone(); status(a.reason) }
            is Action.ConversationChanged -> {
                AppState.conversation.value = a.on
                status(if (a.on) "Conversation on · say \"end the conversation\" to stop" else "Connected · tap your glasses to talk")
            }
        }
        if (machine.state != TurnMachine.State.SPEAKING && !speaker.isSpeaking) buttons.speaking(false)
        AppState.listening.value = machine.state == TurnMachine.State.LISTENING
        AppState.speaking.value = machine.state == TurnMachine.State.SPEAKING
        AppState.connected.value = machine.connected
    }

    private fun say(text: String, cue: Cue, seq: Long = 0) {
        speakingSeqs.addLast(seq)
        feed(Input.Incoming(text, cue))
    }

    // ---- from the hub ----

    private fun onFrame(f: Protocol.Frame) {
        when (f) {
            is Protocol.Frame.Msg -> onMessage(f.message)
            is Protocol.Frame.Status -> {}
            is Protocol.Frame.Log -> {
                // A new log: its numbers start again, so forget the old ones (they'd hide every new answer).
                val before = settings.marks
                settings.marks = dev.crittercodes.goblinworks.voice.core.Seen.onLog(before, f.id)
                if (before.log != null && before.log != f.id) { AppState.bySeq.clear(); AppState.answers.clear(); AppState.tick.intValue++ }
            }
            is Protocol.Frame.Ready -> { catchingUp = false; Updater.checkSoon(this); AppState.active.value?.let { loadHistory(it) } }
            is Protocol.Frame.Error -> {
                AppState.error.value = f.error; AppState.projectBusy.value = false
                AppState.starting.value = null; AppState.historyEarlierLoading.value = false
            }
            is Protocol.Frame.ProjectInfo -> AppState.projectInfo[f.dir] = f
            is Protocol.Frame.ProjectReady -> {
                AppState.projectBusy.value = false; AppState.projectReady.value = f
                f.session?.let { AppState.startedAt[it] = System.currentTimeMillis() }
            }
            is Protocol.Frame.Sessions -> {
                AppState.sessions.clear(); AppState.sessions.addAll(f.list)
                if (f.active != AppState.active.value) f.active?.let { loadHistory(it) }
                else if (f.list.firstOrNull { it.name == f.active }?.working == false) historySoon()  // a turn ended
                // Going to a session counts as seeing its answer: no badge for it when he leaves again.
                if (f.active != AppState.active.value) AppState.markSessionHeard(f.active)
                if (f.active != null && f.active == AppState.starting.value) AppState.starting.value = null
                AppState.active.value = f.active
                AppState.lastAnswered.value = f.lastAnswered
            }
            is Protocol.Frame.Announce -> {
                if (canHear()) say(f.said, Cue.HUB)
                // "demo isn't running; it gets this when it's back", "Queued for demo.", "demo is compacting.": shown too.
                if (f.switchedTo == null && f.conversation == null) status(f.said)
                f.conversation?.let { feed(Input.Conversation(it)) }
                // "Go there": after "Switched to demo.", the answer that was waiting there.
                f.replaySeq?.let { AppState.bySeq[it] }?.let { m -> if (canHear()) say(spoken(m), Cue.ANSWER, m.seq) }
            }
            is Protocol.Frame.Projects -> { AppState.projects.clear(); AppState.projects.addAll(f.list); AppState.projectsLoaded.value = true }
            is Protocol.Frame.Conversations -> { AppState.conversations.clear(); AppState.conversations.addAll(f.list) }
            is Protocol.Frame.History -> if (f.session == AppState.active.value) {
                if (f.before != null) earlierPage(f)
                else {
                    // The latest page; older pages he loaded stay above it (core/Chat.kt, matched by ids).
                    val held = if (AppState.historyOf.value == f.session) AppState.history.toList() else emptyList()
                    val next = dev.crittercodes.goblinworks.voice.core.Chat.withLatest(held, f.items)
                    if (next.size == f.items.size) AppState.historyMore.value = f.more
                    AppState.history.clear(); AppState.history.addAll(next)
                }
                AppState.historyOf.value = f.session; AppState.historyLoading.value = false
            }
        }
    }

    /** "Load earlier": a page older than what the chat shows goes above it. */
    private fun earlierPage(f: Protocol.Frame.History) {
        AppState.historyEarlierLoading.value = false
        if (AppState.historyOf.value != f.session) return
        val next = dev.crittercodes.goblinworks.voice.core.Chat.withEarlier(AppState.history.toList(), f.items)
        AppState.history.clear(); AppState.history.addAll(next)
        AppState.historyMore.value = f.more
    }

    private fun onMessage(m: Protocol.Message) {
        AppState.bySeq[m.seq] = m
        AppState.tick.intValue++
        if (m.session != null && m.session == AppState.active.value) historySoon()
        if (m.seq <= settings.lastSeq) {
            // History, already handled before: show it, never speak or notify it again.
            if (m.fromClaude && m.session != null) AppState.answers[m.session] = Answer(m.seq, m.speak, m.text, m.ts, heard = true)
            return
        }
        settings.lastSeq = m.seq
        if (!m.fromClaude) return

        val session = m.session
        if (session != null) AppState.answers[session] = Answer(m.seq, m.speak, m.text, m.ts, heard = false)
        // The backup check may have notified this one already, while the service was away.
        if (dev.crittercodes.goblinworks.voice.core.Seen.shouldNotify(m.seq, settings.notifiedSeq)) {
            val rcUrl = AppState.sessions.firstOrNull { it.name == session }?.rcUrl
            Notifications.answer(this, session, m.speak, m.text, rcUrl)
            settings.notifiedSeq = m.seq
        }

        val recent = !catchingUp || age(m) < SPEAK_MISSED_WITHIN_MS
        if (!recent || !canHear()) return  // off the face, in the case, or long ago: it waits as a notification
        val elsewhere = session != null && session != AppState.active.value
        if (elsewhere) say("$session has an answer.", Cue.OTHER_SESSION)  // double tap to hear it
        else say(spoken(m), Cue.ANSWER, m.seq)
    }

    /** What is read aloud for an answer: its summary, or the whole answer made speakable (Settings → Read aloud). */
    private fun spoken(m: Protocol.Message): String =
        if (settings.readWhole && m.text.isNotBlank()) dev.crittercodes.goblinworks.voice.core.Spoken.forSpeech(m.text).ifBlank { m.speak } else m.speak

    /** Conversation mode from the app's button: said, then on (the mic opens) or off. */
    fun setConversation(on: Boolean) {
        say(if (on) "Conversation on. Go ahead." else "Conversation ended.", Cue.HUB)
        feed(Input.Conversation(on))
    }

    private fun canHear() = glassesConnected() || settings.speakWithoutGlasses

    private fun age(m: Protocol.Message): Long =
        runCatching { System.currentTimeMillis() - Instant.parse(m.ts).toEpochMilli() }.getOrDefault(Long.MAX_VALUE)

    /** Glasses (or any Bluetooth headset) connected for media audio. */
    private fun glassesConnected(): Boolean =
        getSystemService(AudioManager::class.java).getDevices(AudioManager.GET_DEVICES_OUTPUTS).any {
            it.type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP || it.type == AudioDeviceInfo.TYPE_BLE_HEADSET || it.type == AudioDeviceInfo.TYPE_BLE_SPEAKER
        }

    private fun status(text: String) {
        AppState.status.value = text
        Notifications.updateService(this, text)
    }
}
