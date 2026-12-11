package dev.crittercodes.goblinworks.voice

import android.content.Context
import android.content.Intent
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import dev.crittercodes.goblinworks.voice.core.Chime
import dev.crittercodes.goblinworks.voice.core.Utterance

/**
 * One spoken message: open the glasses' call-style mic link (Bluetooth SCO), chime (two notes rising) when the
 * recognizer is really listening (not at the tap: the link takes up to a second to open, and words said before the
 * chime are lost), hear it, chime again (falling) when recording stops, close the link. With a grace period the mic stays open a moment after
 * a pause, and more speech joins the same message (core/Utterance.kt); the recognizer's partial words restart that
 * wait, so the message goes when he has been quiet that long. In a call (`patient`) silence before any word keeps
 * listening, one long window up to the time limit. A timer always closes the link.
 * While the link is open a tap may not reach the app (the glasses switch to call controls).
 */
class Mic(
    private val context: Context,
    private val graceMs: () -> Long,
    private val onHeard: (String) -> Unit,
    private val onNotHeard: (String) -> Unit,
    private val onTimeout: () -> Unit,
    private val onOpenMs: (Long) -> Unit,
    /** Recording stopped and the stop chime plays; the result follows. */
    private val onStopping: () -> Unit = {},
) {
    companion object {
        const val MAX_OPEN_MS = 30_000L
        private const val LINK_WAIT_MS = 1_200L
        /** Time for the stop chime to play before the link closes. */
        private const val STOP_BEEP_MS = 2L * Chime.NOTE_MS + 80L
        private const val CHIME_RATE = 16_000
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
    private val limit = Runnable { if (isOpen) decide(utterance.timeLimit()) }
    private val grace = Runnable { if (isOpen) decide(utterance.graceOver()) }

    val isOpen: Boolean get() = openedAt != 0L

    fun open(patient: Boolean = false) {
        close()
        val t = ++turn
        if (!SpeechRecognizer.isRecognitionAvailable(context)) { onNotHeard("Speech recognition is not available on this phone"); return }
        utterance = Utterance(graceMs(), patient)
        startBeeped = false
        openedAt = SystemClock.elapsedRealtime()
        main.postDelayed(limit, MAX_OPEN_MS)
        routeToGlasses { routed -> if (t == turn) { onGlasses = routed; startRecognizer(t) } }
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
                    // The first time only: "talk now". A grace-period restart stays quiet.
                    if (t == turn && !startBeeped) { startBeeped = true; chime(startChime) }
                }
                override fun onBeginningOfSpeech() {
                    if (t == turn) main.removeCallbacks(grace) // still talking: no send yet
                }
                override fun onResults(results: Bundle) {
                    if (t != turn) return
                    decide(utterance.heard(results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()))
                }
                override fun onError(error: Int) {
                    if (t != turn) return
                    val silence = error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT
                    decide(utterance.failed(describe(error), silence))
                }
                override fun onRmsChanged(rmsdB: Float) {}
                override fun onBufferReceived(buffer: ByteArray?) {}
                override fun onEndOfSpeech() {}
                override fun onPartialResults(partialResults: Bundle?) {
                    if (t != turn) return
                    val words = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull() ?: return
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
            is Utterance.Next.Send -> finish { onHeard(next.text) }
            is Utterance.Next.NotHeard -> finish { onNotHeard(next.reason) }
            Utterance.Next.TimedOut -> finish { onTimeout() }
        }
    }

    /** "Recording stopped": the stop beep over the link, then report (the caller closes the link). */
    private fun finish(report: () -> Unit) {
        val t = ++turn
        main.removeCallbacks(grace)
        main.removeCallbacks(limit)
        recognizer?.let { it.cancel(); it.destroy() }
        recognizer = null
        chime(endChime)
        onStopping()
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
        main.removeCallbacks(limit)
        main.removeCallbacks(grace)
        recognizer?.let { it.cancel(); it.destroy() }
        recognizer = null
        if (audio.communicationDevice?.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO) audio.clearCommunicationDevice()
        if (openedAt != 0L) { onOpenMs(SystemClock.elapsedRealtime() - openedAt); openedAt = 0L }
    }

    fun release() { close() }

    private fun describe(error: Int) = when (error) {
        SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "Didn't catch that"
        SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> "Speech recognition needs the network"
        SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "Microphone permission is off"
        SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> "The speech recognizer is busy"
        else -> "Speech error $error"
    }
}
