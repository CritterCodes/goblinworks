package dev.crittercodes.goblinworks.voice

import android.content.Context
import android.graphics.ImageDecoder
import android.graphics.drawable.AnimatedImageDrawable
import android.graphics.drawable.Drawable
import android.util.LruCache
import dev.crittercodes.goblinworks.voice.core.AssetsReview
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.nio.ByteBuffer
import java.util.concurrent.TimeUnit

/**
 * Assets review over HTTP (request 36), with the phone's own sign-in (the token, as Pictures): a set's manifest
 * (GET /chief/assets/<set>), its pictures (…/files/<path>, kept in memory as bytes so a GIF can be decoded again to
 * animate) and a verdict (POST …/verdicts). Never on the main thread.
 */
object Assets {
    private val http = OkHttpClient.Builder().callTimeout(1, TimeUnit.MINUTES).build()
    private val cache = object : LruCache<String, ByteArray>(48 * 1024 * 1024) {
        override fun sizeOf(key: String, value: ByteArray) = value.size
    }

    /** The set's manifest, or an error for the owner. */
    fun manifest(context: Context, set: String): Result<AssetsReview.Manifest> = runCatching {
        val server = Settings(context).server ?: error("Not connected to a server")
        val req = Request.Builder().url("${server.httpBase}/chief/assets/$set").header("Authorization", server.authHeader).build()
        http.newCall(req).execute().use { res ->
            val body = res.body?.string() ?: ""
            if (!res.isSuccessful) error(runCatching { JSONObject(body).optString("error") }.getOrNull()?.ifBlank { null } ?: "Reading failed (${res.code})")
            AssetsReview.parseManifest(set, JSONObject(body)) ?: error("The hub's answer was not a manifest")
        }
    }

    /**
     * A picture of the set's `revision` as a drawable (a GIF or an animated WebP animates: AnimatedImageDrawable), or
     * null. Kept by its address, which names the revision: a picture re-sent under the same path is fetched anew.
     */
    fun drawable(context: Context, set: String, path: String, revision: String?): Drawable? {
        val url = AssetsReview.fileUrl(set, path, revision)
        val bytes = cache.get(url) ?: run {
            val server = Settings(context).server ?: return null
            val req = Request.Builder().url(server.httpBase + url).header("Authorization", server.authHeader).build()
            runCatching { http.newCall(req).execute().use { if (it.isSuccessful) it.body?.bytes() else null } }.getOrNull()?.also { cache.put(url, it) }
        } ?: return null
        // decoded no bigger than about the screen's width (AssetsReview.decodeSize): a GIF still animates at that size
        val maxSide = context.resources.displayMetrics.widthPixels.coerceIn(256, 2048)
        return runCatching {
            ImageDecoder.decodeDrawable(ImageDecoder.createSource(ByteBuffer.wrap(bytes))) { decoder, info, _ ->
                AssetsReview.decodeSize(info.size.width, info.size.height, maxSide)?.let { (w, h) -> decoder.setTargetSize(w, h) }
            }
        }.getOrNull()
            ?.also { (it as? AnimatedImageDrawable)?.apply { repeatCount = AnimatedImageDrawable.REPEAT_INFINITE } }
    }

    /** The owner's verdict on an asset; an error for the owner when it was not taken. */
    fun verdict(context: Context, set: String, id: String, approved: Boolean, note: String?, rev: String?, clientId: String? = null): Result<Unit> = runCatching {
        val server = Settings(context).server ?: error("Not connected to a server")
        val body = AssetsReview.verdictBody(set, id, approved, note, rev, clientId).toString()
        val req = Request.Builder().url("${server.httpBase}/chief/assets/$set/verdicts").header("Authorization", server.authHeader)
            .post(body.toRequestBody("application/json".toMediaType())).build()
        http.newCall(req).execute().use { res ->
            if (!res.isSuccessful) error(runCatching { JSONObject(res.body!!.string()).optString("error") }.getOrNull()?.ifBlank { null } ?: "Sending failed (${res.code})")
        }
    }
}
