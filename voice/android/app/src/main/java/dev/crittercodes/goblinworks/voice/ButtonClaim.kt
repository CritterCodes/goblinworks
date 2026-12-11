package dev.crittercodes.goblinworks.voice

import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioPlaybackConfiguration
import android.media.AudioTrack
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Handler
import android.os.Looper
import android.view.KeyEvent

/**
 * Owning the glasses' tap. A tap on the touchpad is the Bluetooth play/pause button, and Android sends it to
 * the media session that played most recently.
 *
 * THE BATTERY FIX. v3 looped silent audio forever with its session "playing", so the glasses streamed music
 * all day and never slept. Here the session claims the button with a split second of silence, then sits
 * PAUSED: still the target for taps, with no audio stream open. It plays only while Claude speaks. When
 * another app (music) stops playing, the button is claimed back the same way.
 */
class ButtonClaim(
    context: Context,
    private val onTap: () -> Unit,
    /** The glasses send a double tap as "next track" and a triple tap as "previous track". */
    private val onDoubleTap: () -> Unit = {},
    private val onTripleTap: () -> Unit = {},
    private val onClaimed: () -> Unit = {},
    /** False while the mic is open or Claude is speaking: never claim then. */
    private val canClaim: () -> Boolean = { true },
) {
    companion object {
        /** Only another app's audio that lasted this long (music, a video) is worth taking the button back from. */
        private const val OTHERS_MIN_MS = 2_000L
    }

    private val main = Handler(Looper.getMainLooper())
    private val audio = context.getSystemService(AudioManager::class.java)
    private var selfPlaying = false
    private var othersWerePlaying = false
    private var othersSince = 0L
    private val reclaim = object : Runnable {
        override fun run() { if (canClaim()) claim() else main.postDelayed(this, 5_000) }
    }

    private val session = MediaSession(context, "goblinworks-voice").apply {
        setCallback(object : MediaSession.Callback() {
            override fun onMediaButtonEvent(mediaButtonIntent: Intent): Boolean {
                @Suppress("DEPRECATION")
                val e = mediaButtonIntent.getParcelableExtra<KeyEvent>(Intent.EXTRA_KEY_EVENT)
                    ?: return super.onMediaButtonEvent(mediaButtonIntent)
                when (e.keyCode) {
                    KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, KeyEvent.KEYCODE_MEDIA_PLAY,
                    KeyEvent.KEYCODE_MEDIA_PAUSE, KeyEvent.KEYCODE_HEADSETHOOK -> {
                        if (e.action == KeyEvent.ACTION_DOWN && e.repeatCount == 0) onTap()
                        return true
                    }
                    KeyEvent.KEYCODE_MEDIA_NEXT -> {
                        if (e.action == KeyEvent.ACTION_DOWN && e.repeatCount == 0) onDoubleTap()
                        return true
                    }
                    KeyEvent.KEYCODE_MEDIA_PREVIOUS -> {
                        if (e.action == KeyEvent.ACTION_DOWN && e.repeatCount == 0) onTripleTap()
                        return true
                    }
                }
                return super.onMediaButtonEvent(mediaButtonIntent)
            }

            // Some systems send transport controls instead of key events.
            override fun onPlay() = onTap()
            override fun onPause() = onTap()
            override fun onSkipToNext() = onDoubleTap()
            override fun onSkipToPrevious() = onTripleTap()
        })
        setPlaybackState(state(PlaybackState.STATE_PAUSED))
        isActive = true
    }

    private val watcher = object : AudioManager.AudioPlaybackCallback() {
        override fun onPlaybackConfigChanged(configs: MutableList<AudioPlaybackConfiguration>) {
            if (selfPlaying) return
            val othersPlaying = configs.any { it.audioAttributes.usage == AudioAttributes.USAGE_MEDIA }
            val now = android.os.SystemClock.elapsedRealtime()
            if (othersPlaying && !othersWerePlaying) othersSince = now
            if (othersWerePlaying && !othersPlaying && now - othersSince >= OTHERS_MIN_MS) {
                // Music stopped: quietly take the button back (our own short beeps don't count).
                main.removeCallbacks(reclaim)
                main.postDelayed(reclaim, 3_000)
            }
            if (othersPlaying) main.removeCallbacks(reclaim)
            othersWerePlaying = othersPlaying
        }
    }

    init { audio.registerAudioPlaybackCallback(watcher, main) }

    private fun state(s: Int) = PlaybackState.Builder()
        .setActions(PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or
            PlaybackState.ACTION_SKIP_TO_NEXT or PlaybackState.ACTION_SKIP_TO_PREVIOUS)
        .setState(s, 0, if (s == PlaybackState.STATE_PLAYING) 1f else 0f)
        .build()

    /** Play ~150 ms of silence as media, then go back to paused: the button is ours, nothing keeps streaming. */
    fun claim() {
        selfPlaying = true
        session.setPlaybackState(state(PlaybackState.STATE_PLAYING))
        val rate = 8000
        val samples = ShortArray(rate * 150 / 1000)
        val track = AudioTrack(
            AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build(),
            AudioFormat.Builder().setSampleRate(rate).setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build(),
            samples.size * 2, AudioTrack.MODE_STATIC, AudioManager.AUDIO_SESSION_ID_GENERATE,
        )
        track.write(samples, 0, samples.size)
        track.setVolume(0f)
        track.play()
        main.postDelayed({
            track.stop(); track.release()
            session.setPlaybackState(state(PlaybackState.STATE_PAUSED))
            selfPlaying = false
            onClaimed()
        }, 300)
    }

    /** While Claude speaks the session is "playing", so a tap reaches us to interrupt; paused again after. */
    fun speaking(on: Boolean) {
        selfPlaying = on
        session.setPlaybackState(state(if (on) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED))
    }

    fun release() {
        main.removeCallbacks(reclaim)
        audio.unregisterAudioPlaybackCallback(watcher)
        session.isActive = false
        session.release()
    }
}
