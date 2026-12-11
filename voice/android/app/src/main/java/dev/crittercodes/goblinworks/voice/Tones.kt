package dev.crittercodes.goblinworks.voice

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.os.Handler
import android.os.Looper
import dev.crittercodes.goblinworks.voice.core.Chime

/**
 * Short signals that are not words: the link to the hub lost / back, and the soft tick while the session works in a
 * call. Played as UI sounds without asking for audio focus, so they mix over Claude's voice and never stop it (and the
 * button watcher, which looks for media, ignores them). Each starts with a little silence: the glasses' speakers take
 * a moment to wake and would clip a tone this short. The "mm-hm" (2026-12-11) is played the moment the hub has his
 * words in a call; over the held call link it goes as call audio, the only kind the glasses hear then.
 */
class Tones {
    companion object {
        private const val RATE = 16_000
        private const val LEAD_MS = 200
    }

    private val main = Handler(Looper.getMainLooper())
    private val lost = Chime.wave(Chime.LINK_LOST, RATE, leadMs = LEAD_MS, loudness = 0.6)
    private val back = Chime.wave(Chime.LINK_BACK, RATE, leadMs = LEAD_MS, loudness = 0.6)
    private val tick = Chime.wave(Chime.TICK, RATE, leadMs = LEAD_MS, notesMs = 40, loudness = 0.3)
    private val mmHms = (0 until 4).map { Chime.mmHm(RATE, it) }
    private var lastMmHm = -1

    fun linkLost() = play(lost)
    fun linkBack() = play(back)
    fun tick(overCall: Boolean = false) = play(tick, overCall)

    /** "Mm-hm": heard you. A different one of four each time, never the same twice in a row. */
    fun mmHm(overCall: Boolean) {
        var v = kotlin.random.Random.nextInt(mmHms.size)
        if (v == lastMmHm) v = (v + 1) % mmHms.size
        lastMmHm = v
        // Over the held link there is no wake-up to wait for: it plays at once, with only a sliver of lead.
        play(if (overCall) mmHms[v] else ShortArray(LEAD_MS * RATE / 1000) + mmHms[v], overCall)
    }

    private fun play(samples: ShortArray, overCall: Boolean = false) {
        try {
            val attrs = AudioAttributes.Builder()
                .setUsage(if (overCall) AudioAttributes.USAGE_VOICE_COMMUNICATION else AudioAttributes.USAGE_ASSISTANCE_SONIFICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
            val format = AudioFormat.Builder().setSampleRate(RATE).setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build()
            val track = AudioTrack(attrs, format, samples.size * 2, AudioTrack.MODE_STATIC, AudioManager.AUDIO_SESSION_ID_GENERATE)
            track.write(samples, 0, samples.size)
            track.play()
            main.postDelayed({ track.release() }, samples.size * 1000L / RATE + 200L)
        } catch (_: Exception) { /* a missed tone is harmless */ }
    }
}
