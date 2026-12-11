package dev.crittercodes.goblinworks.voice

import android.content.Context
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.SystemClock

/**
 * The glasses' call link (Bluetooth SCO, as the communication device), held for a whole call (DECISIONS 56): opened
 * once when the call starts, Claude's voice plays over it, the mic uses it, closed once when the call ends. Opening it
 * once per turn instead (the old way) stays as the fallback: Settings → "Hold the call link".
 */
class CallLink(context: Context) {
    private val audio = context.getSystemService(AudioManager::class.java)
    var held = false
        private set
    /** When the glasses will have switched back to media audio after the link closed: speech before then is clipped. */
    private var settledAt = 0L

    fun msUntilSettled(): Long = maxOf(0, settledAt - SystemClock.elapsedRealtime())

    /** Open the link for the call. False when there is no call link to open (no glasses). */
    fun hold(): Boolean {
        if (held) return true
        val sco = audio.availableCommunicationDevices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO } ?: return false
        held = audio.setCommunicationDevice(sco)
        return held
    }

    /** Close it (always safe to repeat). */
    fun release() {
        if (!held) return
        held = false
        if (audio.communicationDevice?.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO) {
            audio.clearCommunicationDevice()
            settledAt = SystemClock.elapsedRealtime() + 400
        }
    }
}
