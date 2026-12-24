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

    /** Whether a picked file is a picture (sent made small) or another file (sent as it is). */
    fun isPicture(context: Context, uri: Uri): Boolean = context.contentResolver.getType(uri)?.startsWith("image/") == true

    /** A picked file's name, as the phone shows it. */
    fun nameOf(context: Context, uri: Uri): String = runCatching {
        context.contentResolver.query(uri, arrayOf(android.provider.OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
            if (c.moveToFirst()) c.getString(0) else null
        }
    }.getOrNull() ?: uri.lastPathSegment?.substringAfterLast('/') ?: "file"

    /** A saved attachment's path on the hub names a picture (by its extension). */
    fun isPicturePath(path: String) = path.substringAfterLast('.').lowercase() in setOf("jpg", "jpeg", "png", "webp", "gif")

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
        val docs = JSONArray()
        for (u in uris) {
            // a picture is made small as before; any other file (an md, a pdf, 2026-12-14) goes as it is, 10 MB at most
            if (isPicture(context, u)) images.put(JSONObject().put("mime", "image/jpeg").put("data", Base64.encodeToString(shrink(context, u), Base64.NO_WRAP)))
            else {
                val bytes = context.contentResolver.openInputStream(u)?.use { it.readBytes() } ?: error("Could not read ${nameOf(context, u)}")
                if (bytes.size > 10 * 1024 * 1024) error("${nameOf(context, u)} is too big (10 MB at most)")
                docs.put(JSONObject().put("name", nameOf(context, u)).put("data", Base64.encodeToString(bytes, Base64.NO_WRAP)))
            }
        }
        val id = dev.crittercodes.goblinworks.voice.core.Protocol.sayId()
        val body = JSONObject().put("text", text).put("id", id).put("images", images).put("docs", docs).apply { if (session != null) put("session", session) }.toString()
        val req = Request.Builder().url("${server.httpBase}/upload").header("Authorization", server.authHeader)
            .post(body.toRequestBody("application/json".toMediaType())).build()
        http.newCall(req).execute().use { res ->
            if (!res.isSuccessful) error(runCatching { JSONObject(res.body!!.string()).optString("error") }.getOrNull()?.ifBlank { null } ?: "Sending failed (${res.code})")
        }
        return id
    }

    /** A file's name as the owner knows it: the hub's `<stamp>-f<i>-` taken off (a picture keeps its own). */
    fun shownName(path: String): String = path.substringAfterLast('/').replace(Regex("^\\d+-f\\d+-"), "")

    /**
     * A file on the hub (a session's reply, or one he sent, 2026-12-14), fetched with the token into the app's cache
     * (cache/shared, which res/xml/file_paths.xml shares with the app that opens it), under the name he knows. Kept
     * there: a second tap opens it at once. Null if it can't be had. Never on the main thread.
     */
    fun download(context: Context, path: String): java.io.File? {
        val server = Settings(context).server ?: return null
        val seg = path.substringAfterLast('/')
        if (!Regex("^[\\w-][\\w.-]{0,79}$").matches(seg)) return null
        val name = shownName(path)
        // one folder per file on the hub, so two files of one name never take each other's place
        val dir = java.io.File(java.io.File(context.cacheDir, "shared"), seg.removeSuffix(name).trimEnd('-').ifEmpty { "p" }).apply { mkdirs() }
        val file = java.io.File(dir, name)
        if (file.isFile && file.length() > 0) return file
        val req = Request.Builder().url(server.httpBase + path).header("Authorization", server.authHeader).build()
        val part = java.io.File(dir, "$name.part")
        val ok = runCatching {
            http.newCall(req).execute().use { res ->
                val body = res.body
                if (!res.isSuccessful || body == null) false
                else { part.outputStream().use { out -> body.byteStream().copyTo(out) }; part.renameTo(file) }
            }
        }.getOrDefault(false)
        if (!ok) part.delete()
        return if (ok) file else null
    }

    /** A fetched file's type: core/Keep's table, then Android's own for what it doesn't know. */
    fun mimeOf(name: String): String = dev.crittercodes.goblinworks.voice.core.Keep.mimeOf(name).let { m ->
        if (m != "application/octet-stream") m
        else android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substringAfterLast('.', "").lowercase()) ?: m
    }

    /**
     * Keep a fetched file on the phone (request 38, 2026-12-15): pictures in Pictures, videos in Movies, the rest in
     * Downloads, through MediaStore — no storage permission on Android 10 and later (the app's minimum is 12). Written
     * pending, so a half-written file is never seen, and removed if the copy fails. The words for the toast. Never on the
     * main thread; throws when it can't.
     */
    fun save(context: Context, file: java.io.File, name: String): String {
        val keep = dev.crittercodes.goblinworks.voice.core.Keep
        val mime = mimeOf(name)
        val place = keep.placeFor(mime)
        val volume = android.provider.MediaStore.VOLUME_EXTERNAL_PRIMARY
        val collection = when (place) {
            dev.crittercodes.goblinworks.voice.core.Keep.Place.Pictures -> android.provider.MediaStore.Images.Media.getContentUri(volume)
            dev.crittercodes.goblinworks.voice.core.Keep.Place.Movies -> android.provider.MediaStore.Video.Media.getContentUri(volume)
            dev.crittercodes.goblinworks.voice.core.Keep.Place.Downloads -> android.provider.MediaStore.Downloads.getContentUri(volume)
        }
        val values = android.content.ContentValues().apply {
            put(android.provider.MediaStore.MediaColumns.DISPLAY_NAME, keep.safeName(name))
            put(android.provider.MediaStore.MediaColumns.MIME_TYPE, mime)
            put(android.provider.MediaStore.MediaColumns.RELATIVE_PATH, place.folder)
            put(android.provider.MediaStore.MediaColumns.IS_PENDING, 1)
        }
        val resolver = context.contentResolver
        val uri = resolver.insert(collection, values) ?: error("Could not save $name")
        try {
            (resolver.openOutputStream(uri) ?: error("Could not save $name")).use { out -> file.inputStream().use { it.copyTo(out) } }
            resolver.update(uri, android.content.ContentValues().apply { put(android.provider.MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
        } catch (e: Exception) {
            runCatching { resolver.delete(uri, null, null) }
            throw e
        }
        return keep.savedWords(place)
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
