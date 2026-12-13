package dev.crittercodes.goblinworks.voice

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.net.Uri
import android.util.Base64
import android.util.LruCache
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.util.UUID
import java.util.concurrent.TimeUnit

/**
 * Pictures: sending them to the active session or Bolin (shrunk to 1600 px, JPEG, through the hub's POST /upload with the
 * token), and fetching them back for Chat (GET /upload/<session>/<file>, cached in memory). Never on the main thread.
 */
object Pictures {
    private const val MAX_SIDE = 1600
    private val http = OkHttpClient.Builder().callTimeout(2, TimeUnit.MINUTES).build()
    private val cache = object : LruCache<String, Bitmap>(32 * 1024 * 1024) {
        override fun sizeOf(key: String, value: Bitmap) = value.byteCount
    }

    /** A picture from the phone, made small enough to send: the longest side at most 1600 px, JPEG. */
    fun shrink(context: Context, uri: Uri): ByteArray {
        val src = ImageDecoder.createSource(context.contentResolver, uri)
        val bmp = ImageDecoder.decodeBitmap(src) { decoder, info, _ ->
            val w = info.size.width; val h = info.size.height
            val scale = minOf(1f, MAX_SIDE.toFloat() / maxOf(w, h))
            decoder.setTargetSize((w * scale).toInt().coerceAtLeast(1), (h * scale).toInt().coerceAtLeast(1))
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        }
        return ByteArrayOutputStream().use { out -> bmp.compress(Bitmap.CompressFormat.JPEG, 85, out); out.toByteArray() }
    }

    /**
     * Send words and pictures to the active session, or to [session] (Bolin's tab). Throws with a message for the owner
     * when it fails; the words' id when they went.
     */
    fun send(context: Context, text: String, uris: List<Uri>, session: String? = null): String {
        val server = Settings(context).server ?: error("Not connected to a server")
        val images = JSONArray()
        for (u in uris) images.put(JSONObject().put("mime", "image/jpeg").put("data", Base64.encodeToString(shrink(context, u), Base64.NO_WRAP)))
        val id = dev.crittercodes.goblinworks.voice.core.Protocol.sayId()
        val body = JSONObject().put("text", text).put("id", id).put("images", images).apply { if (session != null) put("session", session) }.toString()
        val req = Request.Builder().url("${server.httpBase}/upload").header("Authorization", server.authHeader)
            .post(body.toRequestBody("application/json".toMediaType())).build()
        http.newCall(req).execute().use { res ->
            if (!res.isSuccessful) error(runCatching { JSONObject(res.body!!.string()).optString("error") }.getOrNull()?.ifBlank { null } ?: "Sending failed (${res.code})")
        }
        return id
    }

    /** A picture on the hub, for Chat; null if it can't be had. */
    fun load(context: Context, path: String): Bitmap? {
        cache.get(path)?.let { return it }
        val server = Settings(context).server ?: return null
        val req = Request.Builder().url(server.httpBase + path).header("Authorization", server.authHeader).build()
        val bytes = runCatching { http.newCall(req).execute().use { if (it.isSuccessful) it.body?.bytes() else null } }.getOrNull() ?: return null
        val bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: return null
        cache.put(path, bmp)
        return bmp
    }
}
