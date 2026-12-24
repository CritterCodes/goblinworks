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
import dev.crittercodes.goblinworks.voice.core.Briefs
import dev.crittercodes.goblinworks.voice.core.ChiefDay
import dev.crittercodes.goblinworks.voice.core.ChiefFeeds
import dev.crittercodes.goblinworks.voice.core.HeldReplies
import dev.crittercodes.goblinworks.voice.core.NotifyThreads
import dev.crittercodes.goblinworks.voice.core.Overview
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
 *
 * In a call (2026-12-11): a soft tick the moment the hub has his words, each block spoken as Claude writes it (the hub
 * follows the transcript), and, over the held call link, talking over Claude stops it (Settings → Interrupt by talking).
 */
class VoiceService : Service() {
    companion object {
        const val ACTION_STOP = "stop"
        const val ACTION_TAP = "tap"
        /** The mic button on the screen: in a call it cancels only this turn (round 3). */
        const val ACTION_MIC = "mic"
        const val ACTION_END_CALL = "endCall"
        /** Quiet mode on/off (the notification's Quiet button). */
        const val ACTION_QUIET = "quiet"
        /** Link lost / back tones only for a state that lasts this long (a blip makes no sound). */
        private const val LINK_TONE_AFTER_MS = 3_000L
        /** A call idle this long (nothing awaited) ends: the held call link must not stay open for nothing. */
        private const val CALL_IDLE_MS = 2 * 60_000L
        /** Idle while an answer is awaited: a session may never answer. */
        private const val CALL_IDLE_AWAITING_MS = 10 * 60_000L
        /** Play one answer (from its notification): extra EXTRA_SEQ. */
        const val ACTION_PLAY = "play"
        const val EXTRA_SEQ = "seq"
        /** A prompt's button on its notification (DECISIONS 56): extras EXTRA_SESSION, EXTRA_PROMPT, EXTRA_CHOICE. */
        const val ACTION_ANSWER = "answer"
        const val EXTRA_PROMPT = "prompt"
        const val EXTRA_CHOICE = "choice"
        /** On ACTION_MIC: where the words go (Bolin's tab names him, DECISIONS 66); none: the active session. */
        const val EXTRA_TO = "to"
        /** In a call, while the session works: a soft tick this often. */
        private const val TICK_MS = 8_000L
        /** Answers missed while away are spoken only if this recent; older ones wait as notifications. */
        private const val SPEAK_MISSED_WITHIN_MS = 10 * 60_000L
        /** A one-off event stays over the status line this long. */
        private const val FLASH_MS = 6_000L

        var instance: VoiceService? = null
            private set

        fun start(context: Context) = context.startForegroundService(Intent(context, VoiceService::class.java))
        fun tap(context: Context) = context.startService(Intent(context, VoiceService::class.java).setAction(ACTION_TAP))
        /** The screen's mic; [to]: the session its words go to (Bolin, from his tab), else the active one. */
        fun mic(context: Context, to: String? = null) = context.startService(Intent(context, VoiceService::class.java).setAction(ACTION_MIC)
            .apply { if (to != null) putExtra(EXTRA_TO, to) })
    }

    private val main = Handler(Looper.getMainLooper())
    private lateinit var settings: Settings
    private lateinit var machine: TurnMachine
    private lateinit var connection: Connection
    private lateinit var buttons: ButtonClaim
    private lateinit var mic: Mic
    private lateinit var speaker: Speaker
    private val tones = Tones()
    private lateinit var callLink: CallLink
    /** Bumped whenever the voice is stopped: a speech that was waiting for the mic link to settle is dropped. */
    private var speakToken = 0
    private var shownView: Notifications.ServiceView? = null
    private var statusText = "Connecting…"
    /** The held call link was deaf: the phone's mic for the rest of this call. */
    private var phoneMicThisCall = false
    /** True from (re)connecting until the hub's "ready": messages then are ones missed while away. */
    private var catchingUp = true
    /** His words said in a call while the hub was away: sent when it is back (core/Liveness.kt, Redial). */
    private val heldWords = dev.crittercodes.goblinworks.voice.core.Redial.Held()
    /** Each answer spoken once, by its transcript id (the hub marks repeats too; this is the phone's own check). */
    private val saidOnce = dev.crittercodes.goblinworks.voice.core.SaidOnce()
    /** What was spoken just before the current line: its echo is Claude's too (core/EchoGuard.kt). */
    private var spokeBefore: String? = null
    /** Which prompts have had their notification (core/Prompts.kt). */
    private val promptsNotified = dev.crittercodes.goblinworks.voice.core.Prompts.Notified()
    /** Which of Bolin's proposals have had their notification (core/Prompts.kt Proposals, DECISIONS 66). */
    private val proposalsNotified = dev.crittercodes.goblinworks.voice.core.Proposals.Notified()
    /** Where the next spoken words go: Bolin, for one utterance from his tab's mic; else the active session. */
    private val micTarget = dev.crittercodes.goblinworks.voice.core.MicTarget()

    val isConnected: Boolean get() = ::connection.isInitialized && connection.isUp

    /** A new default network (Wi-Fi to mobile data) leaves the socket dead though it looks open: a new one (round 2). */
    private val defaultNetwork = dev.crittercodes.goblinworks.voice.core.DefaultNetwork()
    private val network = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(n: Network) {
            main.post { if (defaultNetwork.available(n.networkHandle)) connection.reconnect("the network changed") else connection.kick() }
        }
        // No network: the status line says so (the connection's state, LinkState).
        override fun onLost(n: Network) { main.post { if (!connection.isUp) refreshStatus() } }
        // Behind a VPN (Tailscale) the default network stays; Wi-Fi giving way to mobile data shows in its transports.
        override fun onCapabilitiesChanged(n: Network, caps: android.net.NetworkCapabilities) {
            val now = listOf(android.net.NetworkCapabilities.TRANSPORT_WIFI, android.net.NetworkCapabilities.TRANSPORT_CELLULAR,
                android.net.NetworkCapabilities.TRANSPORT_ETHERNET).filter { caps.hasTransport(it) }.toSet()
            main.post { if (defaultNetwork.transports(n.networkHandle, now)) connection.reconnect("the network changed") }
        }
    }
    /** The glasses came or went: Settings' line, and the status line when it shows the connection's state. */
    private fun glassesChanged() {
        if (!::connection.isInitialized) return
        refreshStatus()
    }

    /** The chime and its wait: a turn's first words only, never over the held link (core/Liveness.kt). */
    private val chimeRule = dev.crittercodes.goblinworks.voice.core.ChimeRule()
    /** The held call link lost: opened again once, then the per-turn link for that call (core/Liveness.kt). */
    private val linkKeeper = dev.crittercodes.goblinworks.voice.core.LinkKeeper()
    private val holdAgain = Runnable { if (machine.conversation && !callLink.held && !linkKeeper.perTurn && glassesConnected()) holdLink() }
    /** What Claude is saying now (and spokeBefore, just before): its echo is not him. */
    private var spokeNow: String? = null

    // The glasses going away mid-answer must not move Claude's voice to the phone's speaker.
    private val noisy = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            // While the mic has the glasses' call link, or the call holds it, a route change is not the glasses leaving
            // (a device really removed is caught by `devices`).
            if (i.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY && !callLink.held && !(mic.isOpen && bluetoothAudio())) feed(Input.GlassesGone)
        }
    }
    private val devices = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(added: Array<out AudioDeviceInfo>) = glassesChanged()
        override fun onAudioDevicesRemoved(removed: Array<out AudioDeviceInfo>) {
            glassesChanged()
            // A2DP and the call link (SCO) go away separately: either one, with no Bluetooth audio left, is the glasses gone.
            if (removed.any { it.isSink && (it.type in GLASSES_TYPES || it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO) } && !bluetoothAudio())
                feed(Input.GlassesGone)
        }
    }

    /**
     * In a call, while his message is with a busy session: a soft tick, so the air isn't dead. It keeps checking until
     * the answer comes or the call ends, so a hub line in between only skips a tick.
     */
    private val tick = object : Runnable {
        override fun run() {
            if (!machine.conversation || machine.awaiting == 0) return
            if (machine.shouldTick(activeWorking(), activePrompt()) && canHear()) tones.tick(callLink.held)
            main.postDelayed(this, TICK_MS)
        }
    }

    private val lostTone = Runnable { if (canHear() && !machine.quiet) tones.linkLost() }
    private val backTone = Runnable { if (canHear() && !machine.quiet) tones.linkBack() }

    /**
     * Quiet by itself during a phone or video call that isn't ours (DECISIONS 56); core/PhoneCall.kt says which
     * modes count (communication mode while our own link is open does not: some phones set it for our link).
     */
    private val modes = AudioManager.OnModeChangedListener { mode -> main.post { onMode(mode) } }

    /** When our own mic or call link last closed: the phone may sit in communication mode a moment after (round 3). */
    private var linkClosedAt = 0L
    private val modeAgain = Runnable { onMode(getSystemService(AudioManager::class.java).mode) }

    /** Our link closed: communication mode is ours for a few seconds more; look again after that. */
    private fun ourLinkClosed() {
        if (instance !== this) return   // shutting down: nothing to look at again
        linkClosedAt = android.os.SystemClock.elapsedRealtime()
        main.removeCallbacks(modeAgain); main.postDelayed(modeAgain, dev.crittercodes.goblinworks.voice.core.PhoneCall.SETTLE_MS + 100)
    }

    private fun onMode(mode: Int) {
        val since = if (linkClosedAt == 0L) Long.MAX_VALUE else android.os.SystemClock.elapsedRealtime() - linkClosedAt
        when (dev.crittercodes.goblinworks.voice.core.PhoneCall.quiet(mode, ourLink = mic.isOpen || callLink.held, msSinceOurLink = since)) {
            true -> feed(Input.Quiet(true, auto = true))
            false -> feed(Input.Quiet(false, auto = true))
            null -> {}
        }
    }

    /** The hub still down this long after it dropped ends a call (a blip doesn't; in a call, a hub restart doesn't). */
    private val hubGone = Runnable { hubGoneArmed = false; heldWords.clear(); feed(Input.HubGone) }
    /** Armed once when the hub drops, not again on each retry (a retry every 0.5 s must not put the end off for ever). */
    private var hubGoneArmed = false

    /** The call sat idle for its limit: end it. */
    private val callIdle = Runnable { feed(Input.CallIdle) }

    override fun onBind(intent: Intent?): IBinder? = null

    /** Android let it run in the foreground (false: refused from the background; it stops at once). */
    private var foreground = true

    override fun onCreate() {
        super.onCreate()
        instance = this
        settings = Settings(this)
        // a report written while connected (the village's check) goes now, not at the next connect
        CrashCapture.noted = { android.os.Handler(android.os.Looper.getMainLooper()).post { runCatching { sendCrashes() } } }
        AppState.hubLine.value = "Connecting…"
        machine = TurnMachine()
        Notifications.channels(this)
        // Android 14+ refuses a microphone service started from the background (a sticky restart after a crash, a
        // notification button with the app gone) with an exception: that turned one crash into a crash loop
        // (2026-12-11). Refused: media only; refused again: the service stops quietly.
        val shown = Notifications.service(this, Notifications.ServiceView("Connecting…"))
        foreground = runCatching {
            startForeground(Notifications.SERVICE_ID, shown, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE or ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
        }.recoverCatching { startForeground(Notifications.SERVICE_ID, shown, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK) }.isSuccess
        // Both refused: a short service only, so a start by startForegroundService still calls startForeground before it
        // stops (Android kills an app whose service stops without it).
        if (!foreground && android.os.Build.VERSION.SDK_INT >= 34)
            runCatching { startForeground(Notifications.SERVICE_ID, shown, ServiceInfo.FOREGROUND_SERVICE_TYPE_SHORT_SERVICE) }
        callLink = CallLink(this, onLost = { if (machine.conversation) linkTrouble("lost") })
        mic = Mic(this,
            graceMs = { settings.graceMs },
            onHeard = { feed(Input.Heard(it)) },
            onNotHeard = { feed(Input.NotHeard(it)) },
            onTimeout = { feed(Input.MicTimeout) },
            onOpenMs = { settings.micOpenMs += it },
            onStopping = { feed(Input.MicStopping(it)) },
            linkHeld = { callLink.held },
            onDeaf = { callLink.release(); phoneMicThisCall = true; feed(Input.LinkDeaf) },
            onBargeIn = { feed(Input.BargeIn) },
            onLinkClosed = ::ourLinkClosed,
        )
        speaker = Speaker(this, onDone = {
            if (AppState.playState.value == "speaking") AppState.playState.value = "done"
            feed(Input.SpeechDone)
        }, onSpokeMs = { settings.speakingMs += it },
            overCall = { callLink.held },
            // Another app took the audio for good: stop the voice the way a tap does (the place and the queue are kept).
            onFocusLost = { if (machine.state == TurnMachine.State.SPEAKING) feed(Input.Tap) },
            // The phone's speech engine hung and a fresh bind didn't help (core/SpeechStart.kt): say so on screen.
            onEngineStuck = { flash("The phone's speech engine isn't answering: Settings → Text-to-speech, or force stop it") },
        )
        buttons = ButtonClaim(this,
            onTap = { micTarget.clear(); feed(Input.Tap) },
            onDoubleTap = { jump() },
            onTripleTap = { back() },
            onClaimed = { settings.claims += 1 },
            canClaim = { !mic.isOpen && !speaker.isSpeaking },
        )
        buttons.claim()
        connection = Connection(
            settings = { settings.server },
            // After an app restart the sessions' last answers are empty: fetch the last messages again (not spoken).
            since = { if (AppState.answers.isEmpty()) maxOf(0, settings.lastSeq - 50) else settings.lastSeq },
            log = { settings.logId },
            onFrame = ::onFrame,
            onUp = {
                main.removeCallbacks(hubGone); hubGoneArmed = false
                feed(Input.Connection(true))
                // Back in a call after a blip: the hub must know, to tell the session and follow it.
                if (machine.conversation) connection.send(Protocol.call(true))
                // What he said in a call while the hub was away goes now, in order (round 3).
                for (w in heldWords.take()) connection.send(w)
                hubRefused = false; retryS = null; linkKnown = true
                refreshStatus()
            },
            onDown = { reason, refused, retryMs ->
                catchingUp = true
                // Whatever was on its way is not coming: let the buttons work again.
                AppState.projectBusy.value = false; AppState.starting.value = null; AppState.historyEarlierLoading.value = false
                feed(Input.Connection(false))
                if (!hubGoneArmed) { hubGoneArmed = true; main.postDelayed(hubGone, dev.crittercodes.goblinworks.voice.core.Redial.goneAfterMs(machine.conversation)) }
                hubRefused = refused; retryS = retryMs?.let { it / 1000 }
                if (refused) flushReplies(refused = true)
                AppState.linkDetail.value = reason; linkKnown = true
                AppState.keyState.value = null
                refreshStatus()
            },
            inCall = { machine.conversation },
        )
        getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(network)
        val noisyFilter = IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY)
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(noisy, noisyFilter, RECEIVER_NOT_EXPORTED) else registerReceiver(noisy, noisyFilter)
        getSystemService(AudioManager::class.java).registerAudioDeviceCallback(devices, main)
        getSystemService(AudioManager::class.java).addOnModeChangedListener(mainExecutor, modes)
        onMode(getSystemService(AudioManager::class.java).mode)
        connection.start()
        AppState.running.value = true
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (!foreground) { stopSelf(); return START_NOT_STICKY }
        when (intent?.action) {
            ACTION_STOP -> { stopSelf(); return START_NOT_STICKY }
            ACTION_TAP -> { micTarget.clear(); feed(Input.Tap) }
            ACTION_MIC -> { micTarget.aim(intent.getStringExtra(EXTRA_TO)); feed(Input.MicButton) }
            ACTION_END_CALL -> if (machine.conversation) setConversation(false)
            ACTION_QUIET -> setQuiet(!machine.quiet)
            ACTION_PLAY -> playSeq(intent.getLongExtra(EXTRA_SEQ, 0))
            ACTION_ANSWER -> {
                val s = intent.getStringExtra(Notifications.EXTRA_SESSION); val id = intent.getStringExtra(EXTRA_PROMPT)
                val c = intent.getStringExtra(EXTRA_CHOICE)
                val P = dev.crittercodes.goblinworks.voice.core.Proposals
                if (s != null && id != null && c != null) {
                    // A proposal's button: only for the proposal its data names, and only while that one still waits for
                    // that session (review, 2026-12-12); otherwise the stale notification just goes.
                    if (P.isProposal(id) && (intent.dataString != P.answerUri(s, id, c) || !P.stillWaiting(AppState.proposals.toList(), id, s)))
                        Notifications.cancelProposal(this, id)
                    // without this phone's own key the hub would refuse it (DECISIONS 80, the security review): nothing
                    // is sent, the notification stays, and one more says how to get the key
                    else if (!dev.crittercodes.goblinworks.voice.core.PhoneKey.mayAct(AppState.keyState.value)) Notifications.keyNeeded(this)
                    else answerPrompt(s, id, c)
                }
            }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        instance = null
        runCatching { getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(network) }
        runCatching { unregisterReceiver(noisy) }
        runCatching { getSystemService(AudioManager::class.java).unregisterAudioDeviceCallback(devices) }
        runCatching { getSystemService(AudioManager::class.java).removeOnModeChangedListener(modes) }
        main.removeCallbacks(tick); main.removeCallbacks(lostTone); main.removeCallbacks(backTone); main.removeCallbacks(callIdle); main.removeCallbacks(hubGone); main.removeCallbacks(unflash)
        main.removeCallbacks(modeAgain)
        callLink.release()
        AppState.quiet.value = false
        AppState.held.intValue = 0
        AppState.conversation.value = false
        connection.stop()
        mic.release()
        speaker.shutdown()
        buttons.release()
        AppState.running.value = false
        AppState.connected.value = false
        AppState.listening.value = false
        AppState.speaking.value = false
        AppState.status.value = "Stopped"; AppState.link.value = null; AppState.hubLine.value = "Stopped"
        super.onDestroy()
    }

    // ---- what the screen can ask for ----

    /**
     * Typed in the app's composer: goes to the active session (or [session]: Bolin, from his tab) as written (marked typed, so "back" or "goodbye" is never
     * taken for a voice command). False when it could not be sent: the composer keeps the words.
     */
    fun sendText(text: String, session: String? = null): Boolean {
        val t = text.trim()
        val id = dev.crittercodes.goblinworks.voice.core.Protocol.sayId()
        val sent = t.isNotEmpty() && send(Protocol.say(id, t, typed = true, session = session))
        if (sent) AppState.lastSendMs.longValue = System.currentTimeMillis()
        // Words to Bolin: his reply to them is the answer he waits for (onMessage).
        if (sent && session != null && session == chiefName()) askedChief(id)
        return sent
    }

    /** Words to Bolin sent another way (with pictures, Pictures.send): his reply to them is awaited the same. */
    fun askedChief(id: String) { chiefAsked.add(id); while (chiefAsked.size > 20) chiefAsked.remove(chiefAsked.first()) }

    /** The ids of his words to Bolin not answered yet (oldest first). */
    private val chiefAsked = LinkedHashSet<String>()

    /**
     * Reply on an answer's notification (IDEAS 8, from NotificationReceiver): his words to that session, typed (never a
     * voice command), by the same path as the composer. The hub away: held (core/HeldReplies.kt) and sent when it is
     * back; the key refused: not sent. His words show in the conversation, saying which.
     */
    fun reply(session: String, words: String) {
        val t = words.trim()
        val id = dev.crittercodes.goblinworks.voice.core.Protocol.sayId()
        val r = when {
            t.isEmpty() -> NotifyThreads.Reply.SENT                    // nothing to send: ends the spinner only
            connection.refused -> NotifyThreads.Reply.REFUSED
            connection.send(Protocol.say(id, t, typed = true, session = session)) -> {
                sentReplies.add(HeldReplies.Held(id, session, t, System.currentTimeMillis()))
                AppState.lastSendMs.longValue = System.currentTimeMillis(); NotifyThreads.Reply.SENT
            }
            else -> {
                settings.heldReplies = settings.heldReplies + HeldReplies.Held(id, session, t, System.currentTimeMillis())
                connection.kick(); NotifyThreads.Reply.HELD
            }
        }
        Notifications.replied(this, session, id, t, r)
    }

    /**
     * The hub is up (its "ready", after the connection re-sent what it never acked): held replies go now, under their
     * own ids; ones held too long are not sent, and their lines say so. The key refused: none will go.
     */
    private fun flushReplies(refused: Boolean = false) {
        val held = settings.heldReplies
        if (held.isEmpty()) return
        val (due, old) = if (refused) emptyList<HeldReplies.Held>() to held else HeldReplies.split(held, System.currentTimeMillis())
        val gone = if (refused) NotifyThreads.Reply.REFUSED else NotifyThreads.Reply.DROPPED
        for (h in old) Notifications.replyNow(this, h.session, h.id, h.text, gone)
        val left = due.filterNot { h -> connection.send(h.frame()).also { if (it) { sentReplies.add(h); Notifications.replyNow(this, h.session, h.id, h.text, NotifyThreads.Reply.SENT) } } }
        settings.heldReplies = left
    }

    /** Notification replies sent, until the hub refuses one for good (round 4: its session was removed). */
    private val sentReplies = HeldReplies.Sent()

    /** Crashes written since the last connect (CrashCapture.kt) go to the hub; each is deleted when it says crashSaved. */
    private fun sendCrashes() {
        for (r in CrashCapture.pending(this)) {
            val f = r.frame() ?: run { CrashCapture.taken(this, r.id); null } ?: continue
            if (!connection.send(f)) break
        }
    }

    /** The hub will never take a reply (no session by that name now): its line says "not sent", not "sent". */
    private fun replyRefused(id: String) {
        val h = sentReplies.refused(id) ?: return
        Notifications.replyNow(this, h.session, h.id, h.text, NotifyThreads.Reply.NO_SESSION)
    }

    /**
     * A prompt's button (chat banner, Waiting screen, notification): the hub answers it in the session's pane if it still
     * shows it. Buttons only: his voice never answers a prompt (DECISIONS 56).
     */
    fun answerPrompt(session: String, id: String, choice: String) {
        // Its notification stays until the hub takes the answer (the security review, 2026-12-13): it goes when the
        // hub's list no longer has the prompt or proposal (the Sessions / Proposals frames), never on sending.
        send(Protocol.answer(session, id, choice))
    }

    /** The one-tap upgrade (DECISIONS 80): the hub gives this phone a key of its own while it holds none. */
    fun upgradeKey() = send(Protocol.phoneKeyAsk("${Build.MANUFACTURER} ${Build.MODEL}".trim()))
    /** Unpairing: the hub removes this phone's key (sent before the app forgets the server). */
    fun unpair() = connection.send(Protocol.unpair())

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
        say(rest, Cue.ANSWER, replay = true)
    }

    fun repeatPlayback() {
        val pb = AppState.playing.value ?: run { say("There's nothing to repeat.", Cue.HUB); return }
        pb.at = 0
        resuming = pb to 0
        say(pb.text, Cue.ANSWER, replay = true)
    }

    /** Hear one answer from Chat again (the whole of it, made speakable). */
    fun playText(markdown: String) {
        val pb = dev.crittercodes.goblinworks.voice.core.Playback(dev.crittercodes.goblinworks.voice.core.Spoken.forSpeech(markdown))
        feed(Input.StopSpeech)
        resuming = pb to 0
        say(pb.text, Cue.ANSWER, replay = true)
    }

    /** "Play" on an answer's notification: that answer, from the start. */
    private fun playSeq(seq: Long) {
        val m = AppState.bySeq[seq] ?: return
        feed(Input.StopSpeech)
        say(spoken(m), Cue.ANSWER, m.seq, replay = true)
    }

    /** A session asked for from a notification before the hub was up (a cold start): open it now. */
    fun openPendingSession() {
        val s = AppState.pendingSession.value ?: return
        if (!isConnected) return
        AppState.pendingSession.value = null
        // Bolin's answer: he is never the active session (his tab opens instead, MainActivity.handleLink).
        if (s != AppState.active.value && s != chiefName()) switchTo(s)
    }

    /** Quiet mode from the app's button or the notification. */
    fun setQuiet(on: Boolean) = feed(Input.Quiet(on))

    /** The session he talks to; reading another's chat (a search result) ends with it. */
    fun switchTo(session: String): Boolean { AppState.viewing.value = null; return send(Protocol.switchTo(session)) }
    // Through the machine, not speaker.stop(): the speaker never reports a stop as done, so the turn would stay "speaking".
    fun jump() { feed(Input.StopSpeech); send(Protocol.jump()) }
    fun back() { feed(Input.StopSpeech); send(Protocol.back()) }
    fun create(name: String, dir: String, from: String?) {
        if (send(Protocol.create(name, dir, from))) { AppState.starting.value = name; AppState.startedAt[name] = System.currentTimeMillis() }
    }
    fun remove(session: String) = send(Protocol.remove(session))
    fun loadProjects() = send(Protocol.projects())
    fun loadProject(dir: String) = send(Protocol.project(dir))
    fun loadUsage() = send(Protocol.usage(java.time.ZoneId.systemDefault().id))
    fun newProject(name: String, github: Boolean) { AppState.projectBusy.value = true; send(Protocol.newProject(name, github)) }
    fun importRepo(url: String) { AppState.projectBusy.value = true; send(Protocol.importRepo(url)) }
    fun loadConversations(dir: String) { AppState.conversations.clear(); send(Protocol.conversations(dir)) }
    /** The app came into view: try now if down (a refused key waits for Pair or Reconnect). */
    fun kickNow() = connection.kick()

    /** His own Reconnect: tries even a key the hub refused (it may have been put back). */
    fun reconnectNow() = connection.kick(force = true)

    /** Bolin's day since this phone's midnight (his tab's "Today"); new entries come by themselves. */
    fun loadChiefDay() { send(Protocol.chiefDay(ChiefDay.midnight(java.time.Instant.now()))) }

    /** Bolin's briefs (DECISIONS 76): all the hub keeps; new ones come by themselves. */
    fun loadBriefs() { send(Protocol.briefs()) }

    /**
     * He opened brief [id]: its text asked for if not here yet (the list carries none), and opened here at once and on
     * his other phones through the hub (once).
     */
    fun openBrief(id: String) {
        val b = AppState.briefs.firstOrNull { it.id == id }
        if (b?.text == null) send(Protocol.brief(id))
        if (b?.opened == true) return
        val next = Briefs.markOpened(AppState.briefs.toList(), id)
        if (next != AppState.briefs.toList()) { AppState.briefs.clear(); AppState.briefs.addAll(next) }
        send(Protocol.briefOpened(id))
    }

    /** Ask for a session's chat list (the latest page); its changes come by themselves (`chat` frames). */
    fun loadHistory(session: String) {
        if (AppState.historyOf.value != session) {
            AppState.history.clear(); AppState.historyOf.value = session; AppState.historyLoading.value = true
            AppState.historyMore.value = false; AppState.historyEarlierLoading.value = false
        }
        send(Protocol.history(session))
    }
    /** Scrolled to the top of the chat: the page before the oldest item shown (by item number, never lost at an edge). */
    fun loadEarlier(session: String) {
        if (AppState.historyEarlierLoading.value || !AppState.historyMore.value || AppState.historyOf.value != session) return
        val frame = Protocol.history(session, limit = 60, beforeSeq = AppState.history.firstOrNull()?.seq?.takeIf { it > 0 } ?: return)
        if (send(frame)) AppState.historyEarlierLoading.value = true
    }

    /** The chat's search: every session's list (the hub answers with a `search` frame; only the latest query's counts). */
    fun search(q: String) {
        AppState.searchQuery.value = q.trim()
        if (q.isBlank()) { AppState.searchResults.clear(); AppState.searching.value = false; return }
        if (send(Protocol.search(q.trim()))) AppState.searching.value = true
    }

    /**
     * A search result tapped: its session's chat opens for reading (round 3: the voice stays with the active session;
     * "Viewing X · Switch" moves it), loaded down to the item, then scrolled to it.
     */
    fun jumpTo(hit: Protocol.SearchHit) {
        AppState.jumpTo.value = hit
        // Bolin's chat: his tab opens (MainActivity), never "viewing" him as a session (he is not in the sessions list).
        val chief = Overview.searchOpens(hit.session, AppState.active.value, AppState.chief.value?.name) == Overview.Opens.CHIEF
        if (chief) AppState.chiefShown.value = true
        AppState.viewing.value = hit.session.takeIf { it != AppState.active.value && !chief }
        if (AppState.historyOf.value != hit.session) loadHistory(hit.session) else loadDownTo()
    }

    /** The search result's item isn't in the loaded window: ask for everything from it to the oldest shown. */
    private fun loadDownTo() {
        val hit = AppState.jumpTo.value ?: return
        if (hit.session != AppState.historyOf.value || AppState.historyLoading.value) return
        if (AppState.history.any { it.key == hit.item.key } || AppState.historyEarlierLoading.value) return
        val oldest = AppState.history.firstOrNull()?.seq?.takeIf { it > 0 }
        if (oldest != null && hit.item.seq >= oldest) { AppState.jumpTo.value = null; return }   // gone from the list
        if (send(Protocol.history(hit.session, beforeSeq = oldest, fromSeq = hit.item.seq))) AppState.historyEarlierLoading.value = true
    }

    /** "Read up to here", on this phone: the chat calls this while its bottom is on screen. */
    fun readUpTo(session: String): Long = settings.readUpTo(session)
    fun markRead(session: String, seq: Long, reset: Boolean = false) = settings.setReadUpTo(session, seq, reset)

    private fun send(frame: String): Boolean {
        val sent = connection.send(frame)
        if (!sent) AppState.error.value = "Not connected to the server"
        return sent
    }

    // ---- the turn ----

    private fun feed(input: Input) = perform(machine.on(input))

    private fun perform(actions: List<Action>) {
        for (a in actions) when (a) {
            Action.StartListening -> { speaker.stop(); mic.open(patient = machine.patientListening, phoneMic = phoneMicThisCall && machine.conversation) }
            // He talked over Claude: the mic that heard him goes on as this turn's (his first words kept).
            Action.TakeOverListening -> mic.takeOver(patient = machine.patientListening)
            Action.StopListening -> mic.close()
            // He started talking over Claude: the hub stops speaking the old turn at once (or, off, it was nothing).
            is Action.Barge -> connection.send(Protocol.barge(AppState.active.value, a.on))
            Action.CancelListening -> { micTarget.clear(); mic.cancel() }
            is Action.Send -> {
                // "continue" / "repeat that": the phone answers these itself.
                val c = dev.crittercodes.goblinworks.voice.core.Playback.command(a.text)
                if (c != null) {
                    if (c == dev.crittercodes.goblinworks.voice.core.Playback.Command.RESUME) resumePlayback() else repeatPlayback()
                    continue
                }
                chimeRule.turnEnded()
                // From Bolin's tab's mic: to him (DECISIONS 66), and outside a call his answer is the one awaited.
                val to = micTarget.take()
                val sayId = dev.crittercodes.goblinworks.voice.core.Protocol.sayId()
                val frame = Protocol.say(sayId, a.text, session = to)
                if (to != null && to == chiefName() && !machine.conversation) { chiefAsked.add(sayId); while (chiefAsked.size > 20) chiefAsked.remove(chiefAsked.first()) }
                // In a call, words said while the hub is away (a restart) wait and go when it is back (round 3).
                if (!connection.send(frame)) {
                    if (machine.conversation) { heldWords.hold(frame); flash("Offline · sending that when the hub is back") }
                    else perform(listOf(Action.Problem("Not sent: offline")))
                }
            }
            is Action.Speak -> {
                // A block said mid-turn: Claude is still working, the ticks go on after it.
                if (a.cue == Cue.ANSWER && !a.more) main.removeCallbacks(tick)
                if (a.seq > 0) {
                    AppState.markHeard(a.seq)
                    // Heard: that session's answers' notification goes (IDEAS 8).
                    AppState.bySeq[a.seq]?.session?.let { Notifications.seen(this, it) }
                }
                // The machine's own lines ("Call ended.", hub lines) are never said out of the phone's speaker.
                if (a.cue == Cue.HUB && !canHear()) { val t = speakToken; main.post { if (t == speakToken) feed(Input.SpeechDone) }; continue }
                buttons.speaking(true)
                // Right after the per-turn mic link closes the glasses are still switching back: wait, or the start is clipped.
                val settle = maxOf(mic.msUntilSettled(), callLink.msUntilSettled())
                if (settle > 0) { val t = speakToken; main.postDelayed({ if (t == speakToken) speak(a) }, settle); continue }
                speak(a)
            }
            Action.StopSpeaking -> {
                speakToken++
                speaker.stop(); buttons.speaking(false)
                if (AppState.playState.value == "speaking") AppState.playState.value = "paused"
            }
            Action.SayOffline -> {
                speaker.speak("Not connected to the server yet. I'm trying again now.", Cue.HUB)
                connection.kick()
            }
            is Action.Problem -> { speaker.problemTone(); flash(a.reason) }
            is Action.ConversationChanged -> {
                AppState.conversation.value = a.on
                connection.send(Protocol.call(a.on))
                phoneMicThisCall = false
                linkKeeper.newCall(); main.removeCallbacks(holdAgain)
                // Interrupt by talking holds the call link for the whole call (round 3: one switch, DECISIONS 56).
                if (a.on) { mic.newCall(); if (settings.bargeIn && glassesConnected()) holdLink() }
                else {
                    main.removeCallbacks(tick)
                    heldWords.clear()   // the call ended: words held for it are not sent later
                    if (callLink.held) ourLinkClosed()
                    callLink.release()
                    // A video call that started during ours was not quiet's to see while the link was ours: look again.
                    onMode(getSystemService(AudioManager::class.java).mode)
                }
            }
            Action.LinkLost -> { main.removeCallbacks(backTone); main.postDelayed(lostTone, LINK_TONE_AFTER_MS) }
            Action.LinkBack -> {
                // Back within the debounce: no tone either way.
                if (main.hasCallbacks(lostTone)) main.removeCallbacks(lostTone) else main.postDelayed(backTone, LINK_TONE_AFTER_MS)
            }
            is Action.QuietChanged -> {
                AppState.quiet.value = a.on
            }
            Action.HeldTick -> if (settings.heldTicks && canHear()) tones.tick(callLink.held)
        }
        rewatch()
        if (machine.state != TurnMachine.State.SPEAKING && !speaker.isSpeaking) buttons.speaking(false)
        AppState.held.intValue = machine.heldCount
        AppState.listening.value = machine.state == TurnMachine.State.LISTENING
        AppState.speaking.value = machine.state == TurnMachine.State.SPEAKING
        AppState.connected.value = machine.connected
        armCallIdle()
        refreshStatus()
    }

    /** The idle clock of a call: runs while the call neither listens nor speaks; reset by anything happening. */
    private fun armCallIdle() {
        main.removeCallbacks(callIdle)
        if (machine.idleInCall) main.postDelayed(callIdle, if (machine.awaiting > 0) CALL_IDLE_AWAITING_MS else CALL_IDLE_MS)
    }

    /**
     * In a call over the held link, listen for him over Claude (Settings → Interrupt by talking): while it talks and,
     * round 2, while its turn goes on between blocks (core/TurnMachine.kt listensOver). Between blocks only with the
     * recognizer: the level detector can't tell his words from a noise or the working ticks. Otherwise the mic rests.
     */
    private fun rewatch() {
        val between = machine.state != TurnMachine.State.SPEAKING
        if (callLink.held && settings.bargeIn && machine.listensOver(activeWorking(), activePrompt()) && !mic.isOpen && !(between && mic.levelOnly))
            mic.watch(listOfNotNull(spokeBefore, spokeNow))
        else mic.stopWatch()
    }

    /** Open the held call link for the call; if it won't open, or is lost later: once more, then the per-turn link. */
    private fun holdLink() { if (!callLink.hold()) linkTrouble("would not open") }

    private fun linkTrouble(what: String) {
        when (linkKeeper.lost()) {
            dev.crittercodes.goblinworks.voice.core.LinkKeeper.Step.RETRY -> { main.removeCallbacks(holdAgain); main.postDelayed(holdAgain, 1_000) }
            dev.crittercodes.goblinworks.voice.core.LinkKeeper.Step.FALL_BACK -> flash("The glasses' call link $what · opening it each turn for this call")
        }
        rewatch()
    }

    private fun speak(a: Action.Speak) {
        spokeBefore = spokeNow; spokeNow = a.text
        rewatch()
        val plain = chimeRule.plain(a.cue, a.more, callLink.held)
        if (a.cue == Cue.ANSWER) {
            // An answer is tracked sentence by sentence (pause keeps the place); a resume continues the same one.
            val (pb, offset) = resuming?.takeIf { it.first.remaining() == a.text || it.first.text == a.text } ?: (dev.crittercodes.goblinworks.voice.core.Playback(a.text) to 0)
            resuming = null
            AppState.playing.value = pb; AppState.playState.value = "speaking"; AppState.playingAt.intValue = offset
            speaker.speak(a.text, a.cue, sentence = { i -> pb.at = offset + i; AppState.playingAt.intValue = pb.at }, plain = plain)
        } else speaker.speak(a.text, a.cue, plain = plain)
    }

    private fun say(text: String, cue: Cue, seq: Long = 0, replay: Boolean = false, more: Boolean = false) = feed(Input.Incoming(text, cue, seq, replay, more))

    // ---- from the hub ----

    private fun onFrame(f: Protocol.Frame) {
        when (f) {
            is Protocol.Frame.Msg -> onMessage(f.message)
            // The active session's turn ended: in a call, if all of it was heard as Claude wrote it, the mic opens.
            is Protocol.Frame.Status -> if (!f.thinking) { chimeRule.turnEnded(); feed(Input.TurnOver) }
            is Protocol.Frame.Log -> {
                chiefNamed = false   // the first frame after hello: whether the hub has a chief is said again before "ready"
                // A new log: its numbers start again, so forget the old ones (they'd hide every new answer).
                val before = settings.marks
                settings.marks = dev.crittercodes.goblinworks.voice.core.Seen.onLog(before, f.id)
                if (before.log != null && before.log != f.id) { AppState.bySeq.clear(); AppState.answers.clear(); AppState.tick.intValue++ }
            }
            // Round 2: a blip kept the turn; "ready" says whether it ended meanwhile (idle: in a call, the mic opens).
            // No chief frame since this connection's hello: the hub has none now (removed, or an older hub).
            is Protocol.Frame.Ready -> { if (!chiefNamed) { AppState.chief.value = null; settings.chiefName = null; AppState.chiefUnseen.value = false
                    AppState.briefs.clear(); AppState.briefOpen.value = null; AppState.chiefFeeds.clear(); AppState.assetSets.clear() }
                catchingUp = false; sendCrashes(); flushReplies(); if (chiefNamed) { loadBriefs(); if (AppState.chiefView.value == "today") loadChiefDay() }; if (!f.thinking) chimeRule.turnEnded(); feed(Input.Ready(f.thinking)); openPendingSession(); Updater.checkSoon(this); shown()?.let { loadHistory(it) } }
            // A hub not yet restarted for crash reports (2026-12-11) doesn't know the frame: no banner for that; sent again later.
            is Protocol.Frame.Error -> if (!f.error.startsWith("unknown type \"crash\"")) {
                if (f.final && f.id != null) replyRefused(f.id)
                if (f.needsPhoneKey) Notifications.keyNeeded(this)
                AppState.error.value = f.error; AppState.projectBusy.value = false
                AppState.starting.value = null; AppState.historyEarlierLoading.value = false
            }
            // the phone's own key (DECISIONS 80): its state on this connection; the upgrade's key, kept beside the token
            is Protocol.Frame.KeyState -> AppState.keyState.value = f
            is Protocol.Frame.PhoneKey -> f.key?.let { k -> settings.server?.let { s -> settings.server = s.copy(phoneKey = k) } }
            is Protocol.Frame.Unpaired -> settings.server?.let { s -> settings.server = s.copy(phoneKey = null) }
            is Protocol.Frame.ProjectInfo -> AppState.projectInfo[f.dir] = f
            is Protocol.Frame.Usage -> AppState.usage.value = f
            is Protocol.Frame.CrashSaved -> CrashCapture.taken(this, f.id)
            is Protocol.Frame.ProjectReady -> {
                AppState.projectBusy.value = false; AppState.projectReady.value = f
                f.session?.let { AppState.startedAt[it] = System.currentTimeMillis() }
            }
            // Bolin (DECISIONS 64): his own tab, never in the sessions list; his chat loads if his tab is open.
            is Protocol.Frame.Chief -> {
                val was = AppState.chief.value?.name
                chiefNamed = true
                AppState.chief.value = f.chief
                settings.chiefName = f.chief?.name
                if (f.chief == null) AppState.chiefUnseen.value = false
                // His notification was tapped before the hub named him (a cold start): his tab, not a session switch.
                if (f.chief != null && AppState.pendingSession.value == f.chief.name) { AppState.pendingSession.value = null; AppState.openChief.value = true }
                f.chief?.let { c -> if (AppState.sessions.any { it.name == c.name }) AppState.sessions.replaceWith(Overview.withoutChief(AppState.sessions, c.name)) }
                if (AppState.chiefShown.value && f.chief != null && f.chief.name != was) loadHistory(f.chief.name)
            }
            // Bolin's day (DECISIONS 74): an answer replaces the list; an entry written since is added to it.
            is Protocol.Frame.ChiefDay -> {
                val next = if (f.added) ChiefDay.merge(AppState.chiefDay.toList(), f.entries) else ChiefDay.merge(emptyList(), f.entries)
                AppState.chiefDay.clear(); AppState.chiefDay.addAll(next)
            }
            // Bolin's Mind (DECISIONS 95): the latest status replaces the one before; null: none, or no chief.
            is Protocol.Frame.ChiefMind -> AppState.chiefMind.value = f.mind
            // Bolin's briefs (DECISIONS 76): an answer replaces the list (the hub keeps which are opened); a new one is added.
            is Protocol.Frame.Briefs -> {
                val next = if (f.added) Briefs.merge(AppState.briefs.toList(), f.list) else Briefs.merge(emptyList(), f.list)
                AppState.briefs.clear(); AppState.briefs.addAll(next)
            }
            is Protocol.Frame.BriefFull -> f.brief?.let { b ->
                val next = Briefs.merge(AppState.briefs.toList(), listOf(b))
                AppState.briefs.clear(); AppState.briefs.addAll(next)
            }
            is Protocol.Frame.BriefOpened -> {
                val next = Briefs.markOpened(AppState.briefs.toList(), f.id)
                if (next != AppState.briefs.toList()) { AppState.briefs.clear(); AppState.briefs.addAll(next) }
            }
            // His project feeds (DECISIONS 87): the whole list after hello replaces ours; then each change, or one deleted.
            // Assets review (request 36): the whole list, after hello and on every change (a set's page reads it again)
            is Protocol.Frame.AssetSets -> { AppState.assetSets.clear(); AppState.assetSets.addAll(f.sets) }
            is Protocol.Frame.ChiefFeeds -> { AppState.chiefFeeds.clear(); AppState.chiefFeeds.addAll(f.feeds) }
            is Protocol.Frame.ChiefFeed -> {
                val have = AppState.chiefFeeds.toList()
                val next = f.feed?.let { ChiefFeeds.merge(have, it) } ?: f.removed?.let { ChiefFeeds.remove(have, it) } ?: have
                AppState.chiefFeeds.clear(); AppState.chiefFeeds.addAll(next)
            }
            is Protocol.Frame.Sessions -> {
                AppState.sessions.replaceWith(Overview.withoutChief(f.list, AppState.chief.value?.name))
                // Reading another session's chat (a search result): it stays until he switches there, or it goes.
                AppState.viewing.value?.let { v -> if (v == f.active || f.list.none { it.name == v }) AppState.viewing.value = null }
                if (f.active != AppState.active.value && AppState.viewing.value == null && !AppState.chiefShown.value) f.active?.let { loadHistory(it) }
                // Going to a session counts as seeing its answer: no badge for it when he leaves again.
                if (f.active != AppState.active.value) AppState.markSessionHeard(f.active)
                if (f.active != null && f.active == AppState.starting.value) AppState.starting.value = null
                AppState.active.value = f.active
                AppState.lastAnswered.value = f.lastAnswered
                // Prompts waiting (DECISIONS 56): a notification with its buttons for each new one, gone with it.
                val (fresh, gone) = promptsNotified.update(f.list.mapNotNull { s -> s.prompt?.let { s.name to it } }.toMap())
                for ((s, p) in fresh) Notifications.prompt(this, s, p, quiet = machine.quiet)
                for (s in gone) Notifications.cancelPrompt(this, s)
                rewatch()   // the session started or stopped working: listen over it, or rest
            }
            is Protocol.Frame.Announce -> {
                // A prompt opened: said once ("demo needs your OK."); in quiet mode a tick only. Answered by buttons only.
                // Bolin asking the owner's OK on a proposal is said the same way (DECISIONS 66).
                if (f.prompt != null || f.proposal) {
                    if (canHear()) { if (machine.quiet) tones.tick(callLink.held) else say(f.said, Cue.HUB) }
                    flash(f.said)
                    return
                }
                // "Let's talk" / "goodbye" by voice: the call starts or ends here, said as from the button.
                f.conversation?.let { setConversation(it); return }
                if (canHear()) say(f.said, Cue.HUB)
                // "demo isn't running; it gets this when it's back", "Queued for demo.", "demo is compacting.": shown too.
                if (f.switchedTo == null) flash(f.said)
                // "Go there": after "Switched to demo.", the answer that was waiting there.
                f.replaySeq?.let { AppState.bySeq[it] }?.let { m -> if (canHear()) say(spoken(m), Cue.ANSWER, m.seq, replay = true) }
            }
            // Bolin's proposals waiting for the owner's OK (DECISIONS 66): listed, and a notification for each new one.
            is Protocol.Frame.Proposals -> {
                AppState.proposals.replaceWith(f.list)
                val (fresh, gone) = proposalsNotified.update(f.list)
                for (p in fresh) Notifications.proposal(this, p, quiet = machine.quiet)
                for (id in gone) Notifications.cancelProposal(this, id)
            }
            // Bolin sent a session a small request: a quiet notification, never spoken.
            is Protocol.Frame.Nudge -> Notifications.nudge(this, f)
            is Protocol.Frame.Projects -> { AppState.projects.replaceWith(f.list); AppState.projectsLoaded.value = true }
            is Protocol.Frame.Conversations -> { AppState.conversations.replaceWith(f.list) }
            // Changed items are set in place (round 3: the whole list was cleared and filled again each time).
            is Protocol.Frame.ChatItems -> if (f.session == AppState.historyOf.value && !AppState.historyLoading.value)
                androidx.compose.runtime.snapshots.Snapshot.withMutableSnapshot { dev.crittercodes.goblinworks.voice.core.Chat.upsertInto(AppState.history, f.items) }
            // Only the latest query's results: an older one answered late is dropped (round 3).
            is Protocol.Frame.Search -> if (f.q == AppState.searchQuery.value) {
                AppState.searchResults.replaceWith(f.results); AppState.searching.value = false
            }
            is Protocol.Frame.History -> if (f.session == shown()) {
                val held = if (AppState.historyOf.value == f.session) AppState.history.toList() else emptyList()
                if (f.beforeSeq != null || f.fromSeq != null) {
                    AppState.historyEarlierLoading.value = false
                    AppState.history.replaceWith(dev.crittercodes.goblinworks.voice.core.Chat.withEarlierItems(held, f.items))
                    AppState.historyMore.value = f.more   // older items remain above (a search hit's stretch too)
                } else {
                    val next = dev.crittercodes.goblinworks.voice.core.Chat.withLatestItems(held, f.items)
                    if (next.size == f.items.size) AppState.historyMore.value = f.more
                    AppState.history.replaceWith(next)
                }
                AppState.historyOf.value = f.session; AppState.historyLoading.value = false
                loadDownTo()
            }
        }
    }

    /** A `chief` frame came on this connection (before its "ready"). */
    private var chiefNamed = false

    /** Bolin's name: as the hub named him, or as it last did (a cold start, before its frames). */
    private fun chiefName(): String? = AppState.chief.value?.name ?: settings.chiefName

    /** The session whose chat is on screen: Bolin's on his tab, the one he reads (a search result), else the active one. */
    private fun shown(): String? = AppState.chief.value?.name?.takeIf { AppState.chiefShown.value } ?: AppState.viewing.value ?: AppState.active.value

    private fun onMessage(m: Protocol.Message) {
        AppState.bySeq[m.seq] = m
        AppState.tick.intValue++
        if (m.seq <= settings.lastSeq) {
            // History, already handled before: show it, never speak or notify it again.
            if (m.fromClaude && m.session != null) AppState.answers[m.session] = Answer(m.seq, m.speak, m.text, m.ts, heard = true)
            return
        }
        settings.lastSeq = m.seq
        if (!m.fromClaude) { if (m.from == "you") hubTook(); return }

        val session = m.session
        if (session != null) AppState.answers[session] = Answer(m.seq, m.speak, m.text, m.ts, heard = false)
        // Bolin's: the goblin's dot until his tab is seen, even once it has been said aloud.
        if (session != null && session == chiefName()) AppState.chiefUnseen.value = true
        // The backup check may have notified this one already, while the service was away. A block said mid-turn (a call)
        // gets none: he is listening, and the turn's answer would be a dozen notifications.
        if (!m.live && dev.crittercodes.goblinworks.voice.core.Seen.shouldNotify(m.seq, settings.notifiedSeq)) {
            val rcUrl = AppState.sessions.firstOrNull { it.name == session }?.rcUrl
            Notifications.answer(this, session, m.speak, m.text, rcUrl, m.seq, quiet = machine.quiet)
            settings.notifiedSeq = m.seq
        }

        val recent = !catchingUp || age(m) < SPEAK_MISSED_WITHIN_MS
        if (!recent || !canHear()) return  // off the face, in the case, or long ago: it waits as a notification
        // Heard already as Claude wrote it (the hub's mark, or the same transcript id): shown, never said twice.
        if (m.said || !saidOnce.first(m.src)) return
        // Bolin's answers are said in full whatever tab is open; as the answer only when it replies to his words to him
        // outside a call, else as another session's line, which never touches the turn (core/Overview.voiceFor).
        val repliesToHim = m.replyTo != null && m.replyTo in chiefAsked
        if (repliesToHim && !m.live) chiefAsked.remove(m.replyTo)
        when (Overview.voiceFor(session, AppState.active.value, chiefName(), repliesToHim, machine.conversation)) {
            Overview.Voice.CUE -> if (!m.live) say("$session has an answer.", Cue.OTHER_SESSION)  // double tap to hear it
            Overview.Voice.ASIDE -> say(spoken(m), Cue.OTHER_SESSION, m.seq)
            Overview.Voice.ANSWER -> say(spoken(m), Cue.ANSWER, m.seq, more = m.live)
        }
    }

    /** What is read aloud for an answer: its summary, or the whole answer made speakable (Settings → Read aloud). */
    private fun spoken(m: Protocol.Message): String =
        if (settings.readWhole && m.text.isNotBlank()) dev.crittercodes.goblinworks.voice.core.Spoken.forSpeech(m.text).ifBlank { m.speak } else m.speak

    /** His message reached the hub: in a call, a soft tick at once (the same as the working ticks), then one every few seconds. */
    private fun hubTook() {
        if (!machine.conversation || machine.awaiting == 0 || !canHear()) return
        main.removeCallbacks(tick)
        tones.tick(callLink.held)
        main.postDelayed(tick, TICK_MS)
    }

    private fun activeWorking() = AppState.sessions.firstOrNull { it.name == AppState.active.value }?.working == true
    /** The active session waits on a prompt: his voice must not be taken for its answer (DECISIONS 56; round 3). */
    private fun activePrompt() = AppState.sessions.firstOrNull { it.name == AppState.active.value }?.prompt != null

    /** The call, from the app's button or by voice: said, then on (the mic opens) or off. Starting one leaves quiet. */
    fun setConversation(on: Boolean) {
        if (on == machine.conversation) return
        if (on && machine.quiet) feed(Input.Quiet(false, silent = true))
        say(if (on) "Call started." else "Call ended.", Cue.HUB)
        feed(Input.Conversation(on))
    }

    private fun canHear() = bluetoothAudio() || callLink.held || settings.speakWithoutGlasses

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

    /** The hub refused this phone's key; the next try's wait (s). From the connection's last down. */
    private var hubRefused = false
    private var retryS: Long? = null

    private fun networkUp(): Boolean = getSystemService(ConnectivityManager::class.java).activeNetwork != null

    /** Set by the connection's first up or down: before that the status line says "Connecting…". */
    private var linkKnown = false

    /**
     * The status line (the service's notification, Settings, the app), worked out from the state every time (IDEAS 10;
     * critic, 2026-12-11: it said "Connected" after the hub dropped mid-call): the connection (no network, hub
     * unreachable, key refused), the call, quiet and the answers it holds, the glasses (core/LinkState.statusLine). A
     * one-off event (a prompt, "Queued for demo.", a problem) shows on top of it for a few seconds only (`flash`).
     */
    private fun refreshStatus() {
        if (!::connection.isInitialized) return
        val glasses = glassesConnected()
        val up = connection.isUp
        val link = if (linkKnown || up) dev.crittercodes.goblinworks.voice.core.LinkState.of(settings.server != null, networkUp(), hubRefused && !up, up) else null
        AppState.link.value = link
        AppState.glasses.value = glasses
        AppState.hubLine.value = link?.let { dev.crittercodes.goblinworks.voice.core.LinkState.hubLine(it, retryS) } ?: "Connecting…"
        val line = dev.crittercodes.goblinworks.voice.core.LinkState.statusLine(link, glasses, retryS,
            inCall = machine.conversation, quiet = machine.quiet, held = machine.heldCount)
        val text = flashText ?: line
        AppState.status.value = text
        statusText = text
        refreshNotification()
    }

    /** A one-off event, shown over the status line for FLASH_MS and then gone (never left standing in it). */
    private var flashText: String? = null
    private val unflash = Runnable { flashText = null; refreshStatus() }

    private fun flash(text: String) {
        flashText = text
        main.removeCallbacks(unflash); main.postDelayed(unflash, FLASH_MS)
        refreshStatus()
    }

    /** The service's notification, redrawn only when what it shows changes. */
    private fun refreshNotification() {
        val v = Notifications.ServiceView(statusText, inCall = machine.conversation, quiet = machine.quiet,
            speaking = machine.state == TurnMachine.State.SPEAKING,
            refused = AppState.link.value == dev.crittercodes.goblinworks.voice.core.LinkState.Link.REFUSED)
        if (v == shownView) return
        shownView = v
        Notifications.updateService(this, v)
    }
}
