package dev.crittercodes.goblinworks.voice

import android.content.Context
import android.content.Intent
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.NoiseSuppressor
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import dev.crittercodes.goblinworks.voice.core.Chime
import dev.crittercodes.goblinworks.voice.core.EchoGuard
import dev.crittercodes.goblinworks.voice.core.LevelGate
import dev.crittercodes.goblinworks.voice.core.MicHealth
import dev.crittercodes.goblinworks.voice.core.Utterance

/**
 * One spoken message: open the glasses' call-style mic link (Bluetooth SCO), chime (two notes rising) when the
 * recognizer is really listening (not at the tap: the link takes up to a second to open, and words said before the
 * chime are lost), hear it, chime again (falling) when recording stops, close the link. With a grace period the mic stays open a moment after
 * a pause, and more speech joins the same message (core/Utterance.kt); the recognizer's partial words restart that
 * wait, so the message goes when he has been quiet that long. In a call (`patient`) silence before any word keeps
 * listening, one long window up to the time limit. A timer always closes the link.
 * While the link is open a tap may not reach the app (the glasses switch to call controls).
 * In a call with "Interrupt by talking" on, the link is opened once for the whole call (CallLink.kt) and left open here.
 *
 * Talking over Claude (2026-12-11, `watch`): in a call over the held link, while Claude speaks, the recognizer listens
 * too, with no chime. A partial result that passes core/EchoGuard.kt (two real words of his own, not Claude's echo)
 * reports `onBargeIn`; `takeOver` then makes that same recognition this turn's listening, so his first words are kept.
 * The glasses' call link carries call audio, so echo cancellation (the glasses', the platform's) takes most of Claude's
 * voice off the mic; the guard takes the rest. If the recognizer can't run while Claude talks on this phone (it fails,
 * or is not ready within 2.5 s, twice in a row), a level detector takes over for the rest of the app's run: AudioRecord with the
 * VOICE_COMMUNICATION source (the platform's echo cancelling), plus AcousticEchoCanceler and NoiseSuppressor when the
 * phone has them, and core/LevelGate.kt; it can't check words, and a new recognition starts when it fires.
 */
class Mic(
    private val context: Context,
    private val graceMs: () -> Long,
    private val onHeard: (String) -> Unit,
    private val onNotHeard: (String) -> Unit,
    private val onTimeout: () -> Unit,
    private val onOpenMs: (Long) -> Unit,
    /** Recording stopped and the stop chime plays; the result follows (`heard`: words are on their way). */
    private val onStopping: (heard: Boolean) -> Unit = {},
    /** The call link is held for the whole call: never close it here. */
    private val linkHeld: () -> Boolean = { false },
    /** The held call link sent no sound for a whole turn (reported instead of "not heard"). */
    private val onDeaf: () -> Unit = {},
    /** While watching: he is talking over Claude. */
    private val onBargeIn: () -> Unit = {},
    /** The mic was open and has now closed: communication mode may linger a moment (round 3). */
    private val onLinkClosed: () -> Unit = {},
) {
    companion object {
        const val MAX_OPEN_MS = 30_000L
        private const val LINK_WAIT_MS = 1_200L
        /** Time for the stop chime to play before the link closes. */
        private const val STOP_BEEP_MS = 2L * Chime.NOTE_MS + 80L
        private const val CHIME_RATE = 16_000
        /** After the per-turn link closes, the glasses take a moment to switch back to media audio. */
        private const val LINK_SETTLE_MS = 300L
        /** Watching: a recognizer not ready in this long can't run while Claude talks. */
        private const val WATCH_READY_MS = 2_500L
        private const val LEVEL_RATE = 16_000
        private const val LEVEL_FRAME_MS = 20
        private const val EARLY_DEAF_UNTIL_MS = 6_000L
    }

    private val main = Handler(Looper.getMainLooper())
    private val audio = context.getSystemService(AudioManager::class.java)
    private val startChime = Chime.wave(Chime.START, CHIME_RATE)
    private val endChime = Chime.wave(Chime.END, CHIME_RATE)
    private val cancelChime = Chime.wave(Chime.CANCEL, CHIME_RATE)
    private var recognizer: SpeechRecognizer? = null
    private var utterance = Utterance(0)
    private var openedAt = 0L
    private var turn = 0
    private var startBeeped = false
    private var onGlasses = false
    private var health = MicHealth()
    /** When the per-turn link finished closing (or will): speech before then is clipped. */
    private var settledAt = 0L
    private val limit = Runnable { if (isOpen) decide(utterance.timeLimit()) }
    private val grace = Runnable { if (isOpen) decide(utterance.graceOver()) }
    /**
     * Round 2 (2026-12-11): a deaf held link is told in the turn's first seconds (core/MicHealth.kt deafEarly), not
     * after a whole turn: looked at every half second from 3 s to 6 s after the mic opened.
     */
    private val earlyDeaf = object : Runnable {
        override fun run() {
            if (!isOpen || watching || !onGlasses || !linkHeld()) return
            val now = SystemClock.elapsedRealtime()
            if (health.deafEarly(now)) { finish(heard = false) { onDeaf() }; return }
            if (now - openedAt < EARLY_DEAF_UNTIL_MS) main.postDelayed(this, 500)
        }
    }

    val isOpen: Boolean get() = openedAt != 0L

    // ---- talking over Claude ----
    /** The recognizer (or the level detector) is listening while Claude speaks. */
    var watching = false
        private set
    /** What Claude is saying now and said just before: its echo is not him. */
    private var watchTexts: List<String> = emptyList()
    /** The recognizer could not run while Claude talks here: the level detector, for the rest of this run. */
    var levelOnly = false
        private set
    private var watchFails = 0
    private var watchReady = false
    @Volatile private var level: Thread? = null
    /** What he said that set it off (a recognizer's partial or final words; empty from the level detector). */
    private var bargeWords = ""
    private var bargeFinal = false
    private val watchNotReady = Runnable { if (watching && !watchReady) watchFailed() }

    /** `phoneMic`: leave the glasses' link alone and use the phone's own mic (a deaf call link, for the rest of that call). */
    /**
     * Listen while Claude says `speaking` (the held call link, a call): his words report onBargeIn. Already watching:
     * only the text changes. Never while the mic is open for a turn.
     */
    fun watch(speaking: List<String>) {
        watchTexts = speaking
        if (watching || isOpen) return
        if (!levelOnly && !SpeechRecognizer.isRecognitionAvailable(context)) return
        watching = true
        val t = ++turn
        onGlasses = true
        if (levelOnly) startLevel(t) else startWatchRecognizer(t)
    }

    /** Claude stopped talking: stop listening for him (always safe to repeat). */
    fun stopWatch() {
        if (!watching) return
        close()
    }

    /** He talked over Claude: what heard him goes on as this turn's mic, his words kept, no chime. */
    fun takeOver(patient: Boolean) {
        if (!watching) { open(patient); return }
        watching = false
        main.removeCallbacks(watchNotReady)
        utterance = Utterance(graceMs(), patient)
        startBeeped = true
        openedAt = SystemClock.elapsedRealtime()
        health.startTurn(openedAt); health.heard()   // he is talking: never judged deaf early
        main.postDelayed(limit, MAX_OPEN_MS)
        val t = turn
        when {
            level != null || recognizer == null -> { stopLevel(); startRecognizer(t) }   // the level detector: a new recognition
            bargeFinal -> decide(utterance.heard(bargeWords))                            // its final words came: listen for more
            else -> decide(utterance.partial(bargeWords))                                // still hearing him
        }
    }

    private fun startWatchRecognizer(t: Int) {
        watchReady = false
        main.removeCallbacks(watchNotReady); main.postDelayed(watchNotReady, WATCH_READY_MS)
        bargeWords = ""; bargeFinal = false
        startRecognizer(t)
    }

    /** The recognizer failed while watching (not silence, or not ready in time): twice in a row, and the level detector takes over. */
    private fun watchFailed() {
        val t = turn
        main.removeCallbacks(watchNotReady)
        recognizer?.let { it.cancel(); it.destroy() }
        recognizer = null
        if (++watchFails >= 2) { levelOnly = true; startLevel(t); return }
        main.postDelayed({ if (t == turn && watching) startWatchRecognizer(t) }, 300)
    }

    /** Words while watching: him (two real words, not Claude's), or listen on. */
    private fun watchHeard(words: String, final: Boolean, t: Int) {
        if (EchoGuard.isBargeIn(words, watchTexts)) {
            bargeWords = words; bargeFinal = final
            onBargeIn()
            return
        }
        // a final result that was only Claude's echo: listen again
        if (final) main.post { if (t == turn && watching) recognizer?.startListening(listenIntent()) }
    }

    private fun startLevel(t: Int) {
        val th = Thread({ levelLoop(t) }, "barge-in-level")
        level = th
        th.start()
    }

    private fun stopLevel() {
        val th = level ?: return
        level = null
        th.interrupt()
    }

    /** The level detector's loop (its own thread): 20 ms frames until it fires, or it is stopped. */
    private fun levelLoop(t: Int) {
        val frame = LEVEL_RATE * LEVEL_FRAME_MS / 1000
        val rec = try {
            val min = AudioRecord.getMinBufferSize(LEVEL_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
            AudioRecord(MediaRecorder.AudioSource.VOICE_COMMUNICATION, LEVEL_RATE, AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT, maxOf(min, frame * 8))
        } catch (_: Exception) { null }   // no permission, or no mic: no interrupting, the call goes on
        if (rec == null || rec.state != AudioRecord.STATE_INITIALIZED) { rec?.release(); return }
        val aec = if (AcousticEchoCanceler.isAvailable()) runCatching { AcousticEchoCanceler.create(rec.audioSessionId)?.apply { enabled = true } }.getOrNull() else null
        val ns = if (NoiseSuppressor.isAvailable()) runCatching { NoiseSuppressor.create(rec.audioSessionId)?.apply { enabled = true } }.getOrNull() else null
        try {
            rec.startRecording()
            val gate = LevelGate()
            val buf = ShortArray(frame)
            while (level === Thread.currentThread()) {
                val n = rec.read(buf, 0, frame)
                if (n <= 0) break
                var sum = 0.0
                for (i in 0 until n) { val x = buf[i] / 32768.0; sum += x * x }
                val db = 10 * Math.log10(sum / n + 1e-10)
                if (gate.frame(db, LEVEL_FRAME_MS)) {
                    main.post { if (t == turn && watching) { bargeWords = ""; bargeFinal = false; onBargeIn() } }
                    break
                }
            }
        } catch (_: Exception) {
        } finally {
            runCatching { rec.stop() }
            aec?.release(); ns?.release(); rec.release()
        }
    }

    fun open(patient: Boolean = false, phoneMic: Boolean = false) {
        close()
        val t = ++turn
        if (!SpeechRecognizer.isRecognitionAvailable(context)) { onNotHeard("Speech recognition is not available on this phone"); return }
        utterance = Utterance(graceMs(), patient)
        startBeeped = false
        openedAt = SystemClock.elapsedRealtime()
        main.postDelayed(limit, MAX_OPEN_MS)
        health.startTurn(openedAt)
        main.removeCallbacks(earlyDeaf); main.postDelayed(earlyDeaf, MicHealth.EARLY_MS)
        if (phoneMic) { onGlasses = false; startRecognizer(t) }
        else routeToGlasses { routed -> if (t == turn) { onGlasses = routed; startRecognizer(t) } }
    }

    /**
     * Plays a chime: over the call link only voice-communication audio reaches the glasses; on the phone, a
     * notification-style sound. One short track each time, released once it has played.
     */
    private fun chime(samples: ShortArray) {
        try {
            val attrs = AudioAttributes.Builder()
                .setUsage(if (onGlasses) AudioAttributes.USAGE_VOICE_COMMUNICATION else AudioAttributes.USAGE_ASSISTANCE_SONIFICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
            val format = AudioFormat.Builder().setSampleRate(CHIME_RATE).setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build()
            val track = AudioTrack(attrs, format, samples.size * 2, AudioTrack.MODE_STATIC, AudioManager.AUDIO_SESSION_ID_GENERATE)
            track.write(samples, 0, samples.size)
            track.play()
            main.postDelayed({ track.release() }, samples.size * 1000L / CHIME_RATE + 200L)
        } catch (_: Exception) { /* no sound is better than no mic */ }
    }

    private fun routeToGlasses(then: (Boolean) -> Unit) {
        val sco = audio.availableCommunicationDevices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO }
        if (sco == null) { then(false); return }
        if (audio.communicationDevice?.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO) { then(true); return }
        var done = false
        val listener = object : AudioManager.OnCommunicationDeviceChangedListener {
            override fun onCommunicationDeviceChanged(device: AudioDeviceInfo?) {
                if (device?.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO && !done) {
                    done = true; audio.removeOnCommunicationDeviceChangedListener(this); then(true)
                }
            }
        }
        audio.addOnCommunicationDeviceChangedListener(context.mainExecutor, listener)
        audio.setCommunicationDevice(sco)
        main.postDelayed({
            if (!done) {
                done = true
                audio.removeOnCommunicationDeviceChangedListener(listener)
                then(audio.communicationDevice?.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO)
            }
        }, LINK_WAIT_MS)
    }

    private fun listenIntent() = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
        putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        // Partial words drive the end of speech (the grace timer); the silence lengths are hints, honoured by some
        // recognizers only: don't cut him off at the first short breath.
        putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
        putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 2_000L)
        putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 1_500L)
    }

    private fun startRecognizer(t: Int) {
        recognizer = SpeechRecognizer.createSpeechRecognizer(context).apply {
            setRecognitionListener(object : RecognitionListener {
                override fun onReadyForSpeech(params: Bundle?) {
                    if (t == turn && watching) { watchReady = true; watchFails = 0; main.removeCallbacks(watchNotReady); return }
                    // The first time only: "talk now". A grace-period restart stays quiet.
                    if (t == turn && !startBeeped) { startBeeped = true; chime(startChime) }
                }
                override fun onBeginningOfSpeech() {
                    if (t == turn && !watching) { main.removeCallbacks(grace); health.heard() } // still talking: no send yet
                }
                override fun onResults(results: Bundle) {
                    if (t != turn) return
                    val words = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
                    if (watching) { watchHeard(words, final = true, t); return }
                    if (words.isNotBlank()) health.heard()
                    decide(utterance.heard(words))
                }
                override fun onError(error: Int) {
                    if (t != turn) return
                    val silence = error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT
                    if (watching) {
                        // Silence (or only Claude): listen again. Anything else: it may not run while Claude talks here.
                        if (silence) main.postDelayed({ if (t == turn && watching) recognizer?.startListening(listenIntent()) }, 100)
                        else watchFailed()
                        return
                    }
                    decide(utterance.failed(describe(error), silence))
                }
                // Claude's own voice must not count as the link working (MicHealth): only a turn's own level is read.
                override fun onRmsChanged(rmsdB: Float) { if (t == turn && !watching) health.level(rmsdB, SystemClock.elapsedRealtime()) }
                override fun onBufferReceived(buffer: ByteArray?) {}
                override fun onEndOfSpeech() {}
                override fun onPartialResults(partialResults: Bundle?) {
                    if (t != turn) return
                    val words = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull() ?: return
                    if (watching) { watchHeard(words, final = false, t); return }
                    if (words.isNotBlank()) health.heard()
                    decide(utterance.partial(words))
                }
                override fun onEvent(eventType: Int, params: Bundle?) {}
            })
            startListening(listenIntent())
        }
    }

    private fun decide(next: Utterance.Next) {
        when (next) {
            is Utterance.Next.ListenMore -> {
                // Listen again for the grace period (0: until the time limit); speech within it joins the message.
                main.removeCallbacks(grace)
                if (next.ms > 0) main.postDelayed(grace, next.ms)
                main.post { recognizer?.startListening(listenIntent()) }
            }
            is Utterance.Next.Wait -> { main.removeCallbacks(grace); main.postDelayed(grace, next.ms) }
            Utterance.Next.Nothing -> {}
            is Utterance.Next.Finalize -> {
                // Stop recording; the final words come as onResults (or the timer sends the partial ones).
                main.removeCallbacks(grace)
                recognizer?.stopListening()
                main.postDelayed(grace, next.ms)
            }
            is Utterance.Next.Retry -> {
                val t = turn
                recognizer?.let { it.cancel(); it.destroy() }
                recognizer = null
                main.postDelayed({ if (t == turn && isOpen) startRecognizer(t) }, next.ms)
            }
            is Utterance.Next.Send -> finish(heard = true) { onHeard(next.text) }
            is Utterance.Next.NotHeard -> finish(heard = false) { if (deaf()) onDeaf() else onNotHeard(next.reason) }
            Utterance.Next.TimedOut -> finish(heard = false) { if (deaf()) onDeaf() else onTimeout() }
        }
    }

    /** Over the held call link, and not a sound all turn: the link is deaf (DECISIONS 56's known risk). */
    private fun deaf() = onGlasses && linkHeld() && health.deaf()

    /** A call starts: the deaf-link check looks at the whole call, not one turn. */
    fun newCall() { health = MicHealth() }

    private fun finish(heard: Boolean, report: () -> Unit) {
        health.endTurn()
        val t = ++turn
        main.removeCallbacks(grace)
        main.removeCallbacks(limit); main.removeCallbacks(earlyDeaf)
        recognizer?.let { it.cancel(); it.destroy() }
        recognizer = null
        chime(endChime)
        onStopping(heard)
        main.postDelayed({ if (t == turn) { close(); report() } }, STOP_BEEP_MS)
    }

    /** He cancelled: nothing is sent. The "cancelled" tone over the link, then the link closes. */
    fun cancel() {
        if (!isOpen) { close(); return }
        val t = ++turn
        main.removeCallbacks(grace)
        main.removeCallbacks(limit)
        recognizer?.let { it.cancel(); it.destroy() }
        recognizer = null
        chime(cancelChime)
        main.postDelayed({ if (t == turn) close() }, STOP_BEEP_MS)
    }

    /** Stop listening and close the mic link. Safe to call any time, any number of times. */
    fun close() {
        turn++
        watching = false
        main.removeCallbacks(watchNotReady)
        stopLevel()
        main.removeCallbacks(limit)
        main.removeCallbacks(grace)
        main.removeCallbacks(earlyDeaf)
        recognizer?.let { it.cancel(); it.destroy() }
        recognizer = null
        if (!linkHeld() && audio.communicationDevice?.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO) {
            audio.clearCommunicationDevice()
            settledAt = SystemClock.elapsedRealtime() + LINK_SETTLE_MS
        }
        if (openedAt != 0L) { onOpenMs(SystemClock.elapsedRealtime() - openedAt); openedAt = 0L; onLinkClosed() }
    }

    fun release() { close() }

    /** How long until the per-turn link has closed and settled (0 = speak now): speech before then is clipped. */
    fun msUntilSettled(): Long {
        val now = SystemClock.elapsedRealtime()
        if (isOpen) return if (onGlasses && !linkHeld()) STOP_BEEP_MS + LINK_SETTLE_MS else 0
        return maxOf(0, settledAt - now)
    }

    private fun describe(error: Int) = when (error) {
        SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "Didn't catch that"
        SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> "Speech recognition needs the network"
        SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "Microphone permission is off"
        SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> "The speech recognizer is busy"
        else -> "Speech error $error"
    }
}
