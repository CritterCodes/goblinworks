package dev.crittercodes.goblinworks.voice

import android.content.Context
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.SystemClock

/**
 * The glasses' call link (Bluetooth SCO, as the communication device), held for a whole call (DECISIONS 56): opened
 * once when the call starts, Claude's voice plays over it, the mic uses it, closed once when the call ends. Opening it
 * once per turn instead (the old way) stays as the fallback: Settings → "Hold the call link".
 *
 * Watched while held (call round 2, 2026-12-11): the communication device moving off the glasses (the system took the
 * link back, the glasses dropped it) reports `onLost` once, on the main thread; VoiceService opens it again once, then
 * goes on with the per-turn link for that call (core/Liveness.kt, LinkKeeper).
 */
class CallLink(private val context: Context, private val onLost: () -> Unit = {}) {
    private val audio = context.getSystemService(AudioManager::class.java)
    var held = false
        private set
    /** When the glasses will have switched back to media audio after the link closed: speech before then is clipped. */
    private var settledAt = 0L
    private var watching = false
    /** The link was seen on the glasses since it was opened (the change can come a moment after setCommunicationDevice). */
    private var seenUp = false

    private val changes = AudioManager.OnCommunicationDeviceChangedListener { device ->
        if (!held) return@OnCommunicationDeviceChangedListener
        if (device?.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO) { seenUp = true; return@OnCommunicationDeviceChangedListener }
        if (!seenUp) return@OnCommunicationDeviceChangedListener
        // Moved off the glasses while we hold it: the link is lost.
        held = false
        stopWatching()
        settledAt = SystemClock.elapsedRealtime() + 400
        onLost()
    }

    fun msUntilSettled(): Long = maxOf(0, settledAt - SystemClock.elapsedRealtime())

    /** Open the link for the call. False when there is no call link to open (no glasses), or the system refused it. */
    fun hold(): Boolean {
        if (held) return true
        val sco = audio.availableCommunicationDevices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO } ?: return false
        held = audio.setCommunicationDevice(sco)
        if (held) {
            seenUp = audio.communicationDevice?.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO
            if (!watching) { watching = true; audio.addOnCommunicationDeviceChangedListener(context.mainExecutor, changes) }
        }
        return held
    }

    private fun stopWatching() {
        if (!watching) return
        watching = false
        runCatching { audio.removeOnCommunicationDeviceChangedListener(changes) }
    }

    /** Close it (always safe to repeat). */
    fun release() {
        stopWatching()
        if (!held) return
        held = false
        if (audio.communicationDevice?.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO) {
            audio.clearCommunicationDevice()
            settledAt = SystemClock.elapsedRealtime() + 400
        }
    }
}
