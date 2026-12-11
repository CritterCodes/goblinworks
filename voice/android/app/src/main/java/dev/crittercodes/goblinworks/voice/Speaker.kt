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
import dev.crittercodes.goblinworks.voice.core.TurnMachine.Cue
import java.util.Locale

/**
 * Claude's voice: a short chime (the glasses' speakers take a moment to wake, and would clip the first word),
 * then Android's text-to-speech as media audio. Other audio ducks while it speaks. Nothing stays open after.
 * In a call with the call link held (`overCall`), the chime and the words go over that link as call audio instead.
 */
class Speaker(
    context: Context,
    private val onDone: () -> Unit,
    private val onSpokeMs: (Long) -> Unit,
    /** The call link is held: speak over it (call audio), not as media. */
    private val overCall: () -> Boolean = { false },
    /** Another app took the audio for good (a call, a video): stop the voice. */
    private val onFocusLost: () -> Unit = {},
) {
    private val main = Handler(Looper.getMainLooper())
    private val audio = context.getSystemService(AudioManager::class.java)
    private val chime = ToneGenerator(AudioManager.STREAM_MUSIC, 60)
    private val callChime = ToneGenerator(AudioManager.STREAM_VOICE_CALL, 60)
    private val mediaAttrs = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
    private val callAttrs = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
    private val focusListener = AudioManager.OnAudioFocusChangeListener { change ->
        if (change == AudioManager.AUDIOFOCUS_LOSS && current != null) main.post { onFocusLost() }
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

    private val tts = TextToSpeech(context) { status ->
        ready = status == TextToSpeech.SUCCESS
        if (ready) setup()
    }

    private fun setup() {
        tts.language = Locale.getDefault()
        tts.setAudioAttributes(mediaAttrs)
        tts.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(id: String) = main.post { started(id) }.let {}
            override fun onDone(id: String) = main.post { done(id, last = false) }.let {}
            @Deprecated("Deprecated in Java")
            override fun onError(id: String) = main.post { done(id, last = true) }.let {}
            override fun onError(id: String, errorCode: Int) = main.post { done(id, last = true) }.let {}
        })
    }

    /** The chime says whose words follow: the active session (one tone), another session (two short), the hub (a click). */
    fun speak(text: String, cue: Cue = Cue.ANSWER, sentence: ((Int) -> Unit)? = null) {
        val id = "u${++n}"
        current = id
        onSentence = sentence
        startedAt = SystemClock.elapsedRealtime()
        val call = overCall()
        focus = if (call) callFocus else mediaFocus
        if (ready) tts.setAudioAttributes(if (call) callAttrs else mediaAttrs)
        audio.requestAudioFocus(focus)
        val tone = if (call) callChime else chime
        when (cue) {
            Cue.ANSWER -> tone.startTone(ToneGenerator.TONE_PROP_ACK, 150)
            Cue.OTHER_SESSION -> tone.startTone(ToneGenerator.TONE_PROP_BEEP2, 200)
            Cue.HUB -> tone.startTone(ToneGenerator.TONE_PROP_PROMPT, 100)
        }
        main.postDelayed({
            if (current != id) return@postDelayed
            if (!ready) { finished(id); return@postDelayed }
            // Sentence by sentence, so a pause knows where it stopped (core/Playback.kt splits the same way).
            val parts = dev.crittercodes.goblinworks.voice.core.Playback.split(text)
            lastPart = parts.lastIndex
            parts.forEachIndexed { i, part -> tts.speak(part, if (i == 0) TextToSpeech.QUEUE_FLUSH else TextToSpeech.QUEUE_ADD, null, "$id-$i") }
        }, 350)
    }

    /** A low two-tone "that didn't work", for when he can't see the screen. */
    fun problemTone() { chime.startTone(ToneGenerator.TONE_PROP_NACK, 200) }

    /** Cut Claude off (a tap). No onDone: the caller has already moved on. */
    fun stop() {
        if (current == null) return
        current = null
        tts.stop()
        release(true)
    }

    private fun started(part: String) {
        val (id, i) = part.substringBeforeLast('-') to (part.substringAfterLast('-').toIntOrNull() ?: return)
        if (id == current) onSentence?.invoke(i)
    }

    private fun done(part: String, last: Boolean) {
        val id = part.substringBeforeLast('-')
        if (last || part.substringAfterLast('-').toIntOrNull() == lastPart) finished(id)
    }

    private fun finished(id: String) {
        if (current != id) return
        current = null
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
