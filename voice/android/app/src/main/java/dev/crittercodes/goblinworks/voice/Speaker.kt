package dev.crittercodes.goblinworks.voice

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.ToneGenerator
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import dev.crittercodes.goblinworks.voice.core.SpeechStart
import dev.crittercodes.goblinworks.voice.core.TurnMachine.Cue
import java.util.Locale

/**
 * Claude's voice: a short chime (the glasses' speakers take a moment to wake, and would clip the first word),
 * then Android's text-to-speech as media audio. Other audio ducks while it speaks. Nothing stays open after.
 * In a call with the call link held (`overCall`), the chime and the words go over that link as call audio instead.
 */
class Speaker(
    private val context: Context,
    private val onDone: () -> Unit,
    private val onSpokeMs: (Long) -> Unit,
    /** The call link is held: speak over it (call audio), not as media. */
    private val overCall: () -> Boolean = { false },
    /** Another app took the audio for good (a call, a video): stop the voice. */
    private val onFocusLost: () -> Unit = {},
    /** The phone's speech engine hung and binding it again didn't help (core/SpeechStart.kt). */
    private val onEngineStuck: () -> Unit = {},
) {
    companion object {
        /** Paused by a short focus loss this long: treated as lost for good. */
        private const val PAUSE_MAX_MS = 30_000L
    }

    private val main = Handler(Looper.getMainLooper())
    private val audio = context.getSystemService(AudioManager::class.java)
    private val chime = ToneGenerator(AudioManager.STREAM_MUSIC, 60)
    private val callChime = ToneGenerator(AudioManager.STREAM_VOICE_CALL, 60)
    private val mediaAttrs = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
    private val callAttrs = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
    // A lasting loss stops the voice (as a tap does). A short one (a navigation prompt, a notification sound that
    // doesn't duck) pauses it at its sentence, and it goes on from there when the focus comes back (round 2,
    // 2026-12-11); a pause that lasts PAUSE_MAX_MS is treated as lasting.
    private val focusListener = AudioManager.OnAudioFocusChangeListener { change ->
        when (change) {
            AudioManager.AUDIOFOCUS_LOSS -> if (current != null) main.post { pausedAt = -1; main.removeCallbacks(pauseTooLong); onFocusLost() }
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT -> main.post { pause() }
            AudioManager.AUDIOFOCUS_GAIN -> main.post { resume() }
        }
    }
    /** Paused by a short focus loss: the sentence to go on from (-1: not paused). */
    private var pausedAt = -1
    /** The sentences of what is being read, and the one being read now. */
    private var parts: List<String> = emptyList()
    private var partNow = 0
    private val pauseTooLong = Runnable { if (pausedAt >= 0 && current != null) { pausedAt = -1; onFocusLost() } }

    private fun pause() {
        if (current == null || pausedAt >= 0 || parts.isEmpty()) return
        pausedAt = partNow
        main.removeCallbacks(startWatch)
        tts.stop()                       // `current` stays: the machine is still "speaking"; done() ignores the stop
        main.postDelayed(pauseTooLong, PAUSE_MAX_MS)
    }

    private fun resume() {
        if (current == null) { pausedAt = -1; return }
        if (pausedAt < 0) return
        val from = pausedAt
        pausedAt = -1
        main.removeCallbacks(pauseTooLong)
        // A new id for the rest: a late callback from the stopped run can't end it.
        val id = "u${++n}"
        current = id
        queueFrom(id, from)
    }

    /** Queue the sentences from `from` on, and watch that the first of them starts (core/SpeechStart.kt). */
    private fun queueFrom(id: String, from: Int) {
        partNow = from
        var refused = false
        for (i in from..parts.lastIndex) {
            val r = tts.speak(parts[i], if (i == from) TextToSpeech.QUEUE_FLUSH else TextToSpeech.QUEUE_ADD, null, "$id-$i")
            if (i == from && r != TextToSpeech.SUCCESS) refused = true   // a later one refused: the watch after its turn catches it
        }
        main.removeCallbacks(startWatch)
        if (refused) main.post(startWatch) else main.postDelayed(startWatch, SpeechStart.WAIT_MS)
    }

    /** Rebinds of the engine for the words being read now. */
    private var rebinds = 0
    /** Run once the engine bound again is ready. */
    private var afterBind: Runnable? = null
    private val startWatch = Runnable { stuck() }

    /** The engine took the words and started nothing in time (or refused them): bind it again once, then give up. */
    private fun stuck() {
        val id = current ?: return
        if (pausedAt >= 0 || parts.isEmpty()) return
        when (SpeechStart.onStuck(rebinds)) {
            SpeechStart.Step.REBIND -> {
                rebinds++
                val from = partNow
                runCatching { tts.stop(); tts.shutdown() }
                ready = false; voiceSet = null
                afterBind = Runnable { if (current == id && pausedAt < 0) requeue(id, from) }
                binding = true
                tts = newTts()
                main.postDelayed(startWatch, SpeechStart.WAIT_MS)   // an engine that never binds counts as stuck too
            }
            SpeechStart.Step.GIVE_UP -> { afterBind = null; runCatching { tts.stop() }; problemTone(); onEngineStuck(); finished(id) }
        }
    }

    /** A rebind is waiting for the engine's answer. */
    private var binding = false

    /** After a bind: the call's or the media's audio again (setup() sets media), his voice, then the sentences. */
    private fun requeue(id: String, from: Int) {
        tts.setAudioAttributes(if (focus === callFocus) callAttrs else mediaAttrs)
        applyVoice()
        queueFrom(id, from)
    }
    private fun focusFor(attrs: AudioAttributes) = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
        .setAudioAttributes(attrs).setOnAudioFocusChangeListener(focusListener, main).build()
    private val mediaFocus = focusFor(mediaAttrs)
    private val callFocus = focusFor(callAttrs)
    private var focus = mediaFocus
    private var ready = false
    /** The utterance being read: "u<n>", its sentences queued as "u<n>-<i>". */
    private var current: String? = null
    private var lastPart = 0
    private var onSentence: ((Int) -> Unit)? = null
    private var startedAt = 0L
    private var n = 0

    /** Which binding of the engine is live: a late callback from one shut down is ignored. */
    private var engine = 0
    private fun newTts(): TextToSpeech { val gen = ++engine; return TextToSpeech(context) { status ->
        if (gen != engine) return@TextToSpeech
        binding = false
        ready = status == TextToSpeech.SUCCESS
        if (ready) setup(gen)
        val then = afterBind; afterBind = null
        if (then != null) { if (ready) then.run() else main.post(startWatch) }
    } }
    private var tts = newTts()

    private fun setup(gen: Int) {
        tts.language = Locale.getDefault()
        tts.setAudioAttributes(mediaAttrs)
        tts.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(id: String) = main.post { if (gen == engine) started(id) }.let {}
            override fun onDone(id: String) = main.post { if (gen == engine) done(id, last = false) }.let {}
            @Deprecated("Deprecated in Java")
            override fun onError(id: String) = main.post { if (gen == engine) done(id, last = true) }.let {}
            override fun onError(id: String, errorCode: Int) = main.post { if (gen == engine) done(id, last = true) }.let {}
        })
    }

    /** Settings → Voice (2026-12-11): his chosen voice and speed, read at each answer so a change applies at the next. */
    private val prefs = Settings(context)
    private var voiceSet: String? = null

    private fun applyVoice() {
        tts.setSpeechRate(prefs.speechRate)
        val want = prefs.ttsVoice
        if (want == voiceSet) return
        val v = if (want.isEmpty()) null else runCatching { tts.voices?.firstOrNull { it.name == want } }.getOrNull()
        if (v != null && tts.setVoice(v) == TextToSpeech.SUCCESS) { voiceSet = want; return }
        // the default, or not there now (uninstalled, not listed yet): the phone's own voice; tried again next answer
        tts.language = Locale.getDefault()
        if (want.isEmpty()) voiceSet = want
    }

    /**
     * The chime says whose words follow: the active session (one tone), another session (two short), the hub (a click).
     * `plain` (round 2, core/Liveness.kt ChimeRule): no chime and no wait — a block continuing the same turn, or
     * anything over the held call link, which is awake already.
     */
    fun speak(text: String, cue: Cue = Cue.ANSWER, sentence: ((Int) -> Unit)? = null, plain: Boolean = false) {
        val id = "u${++n}"
        current = id
        pausedAt = -1; main.removeCallbacks(pauseTooLong); main.removeCallbacks(startWatch)
        rebinds = 0; afterBind = null
        parts = emptyList(); partNow = 0   // a focus loss in the chime's wait has nothing to pause yet
        onSentence = sentence
        startedAt = SystemClock.elapsedRealtime()
        val call = overCall()
        focus = if (call) callFocus else mediaFocus
        if (ready) tts.setAudioAttributes(if (call) callAttrs else mediaAttrs)
        audio.requestAudioFocus(focus)
        if (!plain) {
            val tone = if (call) callChime else chime
            when (cue) {
                Cue.ANSWER -> tone.startTone(ToneGenerator.TONE_PROP_ACK, 150)
                Cue.OTHER_SESSION -> tone.startTone(ToneGenerator.TONE_PROP_BEEP2, 200)
                Cue.HUB -> tone.startTone(ToneGenerator.TONE_PROP_PROMPT, 100)
            }
        }
        val go = Runnable {
            if (current != id) return@Runnable
            // Sentence by sentence, so a pause knows where it stopped (core/Playback.kt splits the same way).
            parts = dev.crittercodes.goblinworks.voice.core.Playback.split(text)
            lastPart = parts.lastIndex
            if (!ready && binding) {   // an engine bound again is still starting: read once it is, watched as ever
                afterBind = Runnable { if (current == id && pausedAt < 0) requeue(id, 0) }
                main.postDelayed(startWatch, SpeechStart.WAIT_MS)
                return@Runnable
            }
            if (!ready) { finished(id); return@Runnable }
            applyVoice()
            queueFrom(id, 0)
        }
        if (plain) go.run() else main.postDelayed(go, 350)
    }

    /** A low two-tone "that didn't work", for when he can't see the screen. */
    fun problemTone() { chime.startTone(ToneGenerator.TONE_PROP_NACK, 200) }

    /** Cut Claude off (a tap). No onDone: the caller has already moved on. */
    fun stop() {
        if (current == null) return
        current = null
        pausedAt = -1; main.removeCallbacks(pauseTooLong); main.removeCallbacks(startWatch); afterBind = null
        tts.stop()
        release(true)
    }

    private fun started(part: String) {
        val (id, i) = part.substringBeforeLast('-') to (part.substringAfterLast('-').toIntOrNull() ?: return)
        if (id == current) { main.removeCallbacks(startWatch); partNow = i; onSentence?.invoke(i) }
    }

    private fun done(part: String, last: Boolean) {
        val id = part.substringBeforeLast('-')
        if (pausedAt >= 0 && id == current) return   // the pause's own stop, on an engine that reports it as done
        if (last || part.substringAfterLast('-').toIntOrNull() == lastPart) { finished(id); return }
        // the next sentence is due now: it must start, as the first one had to
        if (id == current) { partNow = (part.substringAfterLast('-').toIntOrNull() ?: partNow) + 1; main.removeCallbacks(startWatch); main.postDelayed(startWatch, SpeechStart.WAIT_MS) }
    }

    private fun finished(id: String) {
        if (current != id) return
        current = null
        main.removeCallbacks(startWatch); afterBind = null
        release(true)
        onDone()
    }

    private fun release(count: Boolean) {
        audio.abandonAudioFocusRequest(focus)
        if (count && startedAt != 0L) { onSpokeMs(SystemClock.elapsedRealtime() - startedAt); startedAt = 0L }
    }

    val isSpeaking: Boolean get() = current != null

    fun shutdown() { stop(); tts.shutdown(); chime.release(); callChime.release() }
}
