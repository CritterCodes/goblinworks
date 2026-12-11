package dev.crittercodes.goblinworks.voice.core

import org.json.JSONObject
import java.security.MessageDigest

/** A newer app the server offers (GET /app/latest), and the check that a download is exactly it. */
data class Release(val versionCode: Int, val versionName: String, val sha256: String, val size: Long) {
    companion object {
        private val HEX64 = Regex("^[0-9a-f]{64}$")

        /** The offer if it is newer than what runs now, else null (also for anything malformed). */
        fun newerThan(current: Int, json: String): Release? {
            val j = try { JSONObject(json) } catch (_: Exception) { return null }
            val code = j.optInt("versionCode", -1)
            val sha = j.optString("sha256")
            val size = j.optLong("size", -1)
            if (code <= current || !HEX64.matches(sha) || size <= 0) return null
            return Release(code, j.optString("versionName"), sha, size)
        }

        fun sha256Hex(bytes: ByteArray): String = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
    }

    fun matches(sha: String): Boolean = sha.equals(sha256, ignoreCase = true)
}
