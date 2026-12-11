package dev.crittercodes.goblinworks.voice

import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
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
 * Taps: one = talk (or, while Claude talks, stop the voice only: the next tap talks), two = jump to the session that just answered and hear it,
 * three = back to the session before.
 */
class VoiceService : Service() {
    companion object {
        const val ACTION_STOP = "stop"
        const val ACTION_TAP = "tap"
        const val ACTION_END_CALL = "endCall"
        /** Play one answer (from its notification): extra EXTRA_SEQ. */
        const val ACTION_PLAY = "play"
        const val EXTRA_SEQ = "seq"
        /** In a call, while the session works: a soft tick this often. */
        private const val TICK_MS = 8_000L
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
    private val tones = Tones()
    /** True from (re)connecting until the hub's "ready": messages then are ones missed while away. */
    private var catchingUp = true

    val isConnected: Boolean get() = ::connection.isInitialized && connection.isUp

    private val network = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(n: Network) { main.post { connection.kick() } }
    }

    // The glasses going away mid-answer must not move Claude's voice to the phone's speaker.
    private val noisy = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            // While the mic has the glasses' call link, a route change is not the glasses leaving.
            if (i.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY && !(mic.isOpen && bluetoothAudio())) feed(Input.GlassesGone)
        }
    }
    private val devices = object : AudioDeviceCallback() {
        override fun onAudioDevicesRemoved(removed: Array<out AudioDeviceInfo>) {
            if (removed.any { it.isSink && it.type in GLASSES_TYPES } && !bluetoothAudio()) feed(Input.GlassesGone)
        }
    }

    /** In a call, while his message is with a busy session: a soft tick, so the air isn't dead. */
    private val tick = object : Runnable {
        override fun run() {
            if (machine.shouldTick(activeWorking()) && canHear()) { tones.tick(); main.postDelayed(this, TICK_MS) }
        }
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
            onStopping = { feed(Input.MicStopping) },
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
            onFrame = ::onFrame,
            onUp = {
                feed(Input.Connection(true))
                status("Connected · tap your glasses to talk")
            },
            onDown = { reason ->
                catchingUp = true
                feed(Input.Connection(false))
                status("Offline: $reason")
            },
        )
        getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(network)
        val noisyFilter = IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY)
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(noisy, noisyFilter, RECEIVER_NOT_EXPORTED) else registerReceiver(noisy, noisyFilter)
        getSystemService(AudioManager::class.java).registerAudioDeviceCallback(devices, main)
        connection.start()
        AppState.running.value = true
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> { stopSelf(); return START_NOT_STICKY }
            ACTION_TAP -> feed(Input.Tap)
            ACTION_END_CALL -> if (machine.conversation) setConversation(false)
            ACTION_PLAY -> playSeq(intent.getLongExtra(EXTRA_SEQ, 0))
        }
        return START_STICKY
    }

    override fun onDestroy() {
        instance = null
        runCatching { getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(network) }
        runCatching { unregisterReceiver(noisy) }
        runCatching { getSystemService(AudioManager::class.java).unregisterAudioDeviceCallback(devices) }
        main.removeCallbacks(tick)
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

    /** Typed in the app's composer: goes to the active session like speech. */
    fun sendText(text: String) {
        val t = text.trim()
        if (t.isNotEmpty()) send(Protocol.say("p-" + UUID.randomUUID().toString().take(8), t))
    }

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
        feed(Input.StopSpeech)
        resuming = pb to 0
        say(pb.text, Cue.ANSWER)
    }

    /** "Play" on an answer's notification: that answer, from the start. */
    private fun playSeq(seq: Long) {
        val m = AppState.bySeq[seq] ?: return
        feed(Input.StopSpeech)
        say(spoken(m), Cue.ANSWER, m.seq)
    }

    fun switchTo(session: String) = send(Protocol.switchTo(session))
    // Through the machine, not speaker.stop(): the speaker never reports a stop as done, so the turn would stay "speaking".
    fun jump() { feed(Input.StopSpeech); send(Protocol.jump()) }
    fun back() { feed(Input.StopSpeech); send(Protocol.back()) }
    fun create(name: String, dir: String, from: String?) = send(Protocol.create(name, dir, from))
    fun remove(session: String) = send(Protocol.remove(session))
    fun loadProjects() = send(Protocol.projects())
    fun loadProject(dir: String) = send(Protocol.project(dir))
    fun newProject(name: String, github: Boolean) { AppState.projectBusy.value = true; send(Protocol.newProject(name, github)) }
    fun importRepo(url: String) { AppState.projectBusy.value = true; send(Protocol.importRepo(url)) }
    fun loadConversations(dir: String) { AppState.conversations.clear(); send(Protocol.conversations(dir)) }
    fun reconnectNow() = connection.kick()

    /** Ask for a session's real conversation; done again (once things settle) whenever it changes. */
    fun loadHistory(session: String) {
        if (AppState.historyOf.value != session) { AppState.history.clear(); AppState.historyOf.value = session; AppState.historyLoading.value = true }
        main.removeCallbacks(historyAgain)
        send(Protocol.history(session))
    }
    private val historyAgain = Runnable { AppState.active.value?.let { loadHistory(it) } }
    private fun historySoon() { main.removeCallbacks(historyAgain); main.postDelayed(historyAgain, 1500) }

    private fun send(frame: String) {
        if (!connection.send(frame)) AppState.error.value = "Not connected to the server"
    }

    // ---- the turn ----

    private fun feed(input: Input) = perform(machine.on(input))

    private fun perform(actions: List<Action>) {
        for (a in actions) when (a) {
            Action.StartListening -> { speaker.stop(); mic.open(patient = machine.patientListening) }
            Action.StopListening -> mic.close()
            Action.CancelListening -> mic.cancel()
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
                if (a.cue == Cue.ANSWER) main.removeCallbacks(tick)
                if (a.seq > 0) AppState.markHeard(a.seq)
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
                speaker.stop(); buttons.speaking(false)
                if (AppState.playState.value == "speaking") AppState.playState.value = "paused"
            }
            Action.SayOffline -> {
                speaker.speak("Not connected to the server yet. I'm trying again now.", Cue.HUB)
                connection.kick()
            }
            is Action.Problem -> { speaker.problemTone(); status(a.reason) }
            is Action.ConversationChanged -> {
                AppState.conversation.value = a.on
                if (!a.on) main.removeCallbacks(tick)
                status(if (a.on) "Conversation on · say \"end the conversation\" to stop" else "Connected · tap your glasses to talk")
            }
            Action.LinkLost -> if (canHear()) tones.linkLost()
            Action.LinkBack -> if (canHear()) tones.linkBack()
        }
        if (machine.state != TurnMachine.State.SPEAKING && !speaker.isSpeaking) buttons.speaking(false)
        AppState.listening.value = machine.state == TurnMachine.State.LISTENING
        AppState.speaking.value = machine.state == TurnMachine.State.SPEAKING
        AppState.connected.value = machine.connected
    }

    private fun say(text: String, cue: Cue, seq: Long = 0) = feed(Input.Incoming(text, cue, seq))

    // ---- from the hub ----

    private fun onFrame(f: Protocol.Frame) {
        when (f) {
            is Protocol.Frame.Msg -> onMessage(f.message)
            is Protocol.Frame.Status -> {}
            is Protocol.Frame.Ready -> { catchingUp = false; Updater.checkSoon(this); AppState.active.value?.let { loadHistory(it) } }
            is Protocol.Frame.Error -> { AppState.error.value = f.error; AppState.projectBusy.value = false }
            is Protocol.Frame.ProjectInfo -> AppState.projectInfo[f.dir] = f
            is Protocol.Frame.ProjectReady -> { AppState.projectBusy.value = false; AppState.projectReady.value = f }
            is Protocol.Frame.Sessions -> {
                AppState.sessions.clear(); AppState.sessions.addAll(f.list)
                if (f.active != AppState.active.value) f.active?.let { loadHistory(it) }
                else if (f.list.firstOrNull { it.name == f.active }?.working == false) historySoon()  // a turn ended
                AppState.active.value = f.active
                AppState.lastAnswered.value = f.lastAnswered
            }
            is Protocol.Frame.Announce -> {
                if (canHear()) say(f.said, Cue.HUB)
                f.conversation?.let { feed(Input.Conversation(it)) }
                // "Go there": after "Switched to demo.", the answer that was waiting there.
                f.replaySeq?.let { AppState.bySeq[it] }?.let { m -> if (canHear()) say(spoken(m), Cue.ANSWER, m.seq) }
            }
            is Protocol.Frame.Projects -> { AppState.projects.clear(); AppState.projects.addAll(f.list) }
            is Protocol.Frame.Conversations -> { AppState.conversations.clear(); AppState.conversations.addAll(f.list) }
            is Protocol.Frame.History -> if (f.session == AppState.active.value) {
                AppState.history.clear(); AppState.history.addAll(f.items); AppState.historyOf.value = f.session; AppState.historyLoading.value = false
            }
        }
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
        if (!m.fromClaude) { if (m.from == "you") hubTook(); return }

        val session = m.session
        if (session != null) AppState.answers[session] = Answer(m.seq, m.speak, m.text, m.ts, heard = false)
        val rcUrl = AppState.sessions.firstOrNull { it.name == session }?.rcUrl
        Notifications.answer(this, session, m.speak, m.text, rcUrl, m.seq)
        settings.notifiedSeq = maxOf(settings.notifiedSeq, m.seq)

        val recent = !catchingUp || age(m) < SPEAK_MISSED_WITHIN_MS
        if (!recent || !canHear()) return  // off the face, in the case, or long ago: it waits as a notification
        val elsewhere = session != null && session != AppState.active.value
        if (elsewhere) say("$session has an answer.", Cue.OTHER_SESSION)  // double tap to hear it
        else say(spoken(m), Cue.ANSWER, m.seq)
    }

    /** What is read aloud for an answer: its summary, or the whole answer made speakable (Settings → Read aloud). */
    private fun spoken(m: Protocol.Message): String =
        if (settings.readWhole && m.text.isNotBlank()) dev.crittercodes.goblinworks.voice.core.Spoken.forSpeech(m.text).ifBlank { m.speak } else m.speak

    /** His message reached the hub: in a call, a soft tick now, then every few seconds while the session works. */
    private fun hubTook() {
        if (!machine.conversation || machine.awaiting == 0 || !canHear()) return
        main.removeCallbacks(tick)
        tones.tick()
        main.postDelayed(tick, TICK_MS)
    }

    private fun activeWorking() = AppState.sessions.firstOrNull { it.name == AppState.active.value }?.working == true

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
        getSystemService(AudioManager::class.java).getDevices(AudioManager.GET_DEVICES_OUTPUTS).any { it.type in GLASSES_TYPES }

    private val GLASSES_TYPES = setOf(AudioDeviceInfo.TYPE_BLUETOOTH_A2DP, AudioDeviceInfo.TYPE_BLE_HEADSET, AudioDeviceInfo.TYPE_BLE_SPEAKER)

    /** Any Bluetooth audio output left, the call link included (some phones drop A2DP while the call link is open). */
    private fun bluetoothAudio(): Boolean =
        getSystemService(AudioManager::class.java).getDevices(AudioManager.GET_DEVICES_OUTPUTS)
            .any { it.type in GLASSES_TYPES || it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO }

    private fun status(text: String) {
        AppState.status.value = text
        Notifications.updateService(this, text, inCall = machine.conversation)
    }
}
