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
 * a moment to wake and would clip a tone this short. Over the held call link they go as call audio, the only kind the
 * glasses hear then.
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

    fun linkLost() = play(lost)
    fun linkBack() = play(back)
    fun tick(overCall: Boolean = false) = play(tick, overCall)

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
