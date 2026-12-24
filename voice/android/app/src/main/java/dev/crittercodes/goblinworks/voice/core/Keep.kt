package dev.crittercodes.goblinworks.voice.core

/**
 * Keeping a chat attachment on the phone (request 38, 2026-12-15, the owner: "no way to download"): the file's type from
 * its name, and where it goes — pictures to Pictures, videos to Movies, everything else to Downloads, through MediaStore
 * (Pictures.save). Plain Kotlin, so it is unit-tested (KeepTest); Android's own MimeTypeMap is not there in a unit test.
 */
object Keep {
    enum class Place(val folder: String) { Pictures("Pictures"), Movies("Movies"), Downloads("Download") }

    private val types = mapOf(
        "jpg" to "image/jpeg", "jpeg" to "image/jpeg", "png" to "image/png", "gif" to "image/gif", "webp" to "image/webp",
        "heic" to "image/heic", "bmp" to "image/bmp", "svg" to "image/svg+xml",
        "mp4" to "video/mp4", "m4v" to "video/mp4", "mov" to "video/quicktime", "webm" to "video/webm", "mkv" to "video/x-matroska",
        "3gp" to "video/3gpp", "avi" to "video/x-msvideo",
        "mp3" to "audio/mpeg", "m4a" to "audio/mp4", "wav" to "audio/wav", "ogg" to "audio/ogg", "opus" to "audio/opus",
        "pdf" to "application/pdf", "zip" to "application/zip", "json" to "application/json",
        "txt" to "text/plain", "md" to "text/markdown", "csv" to "text/csv", "html" to "text/html",
    )

    /** The file's type by its extension (any case); application/octet-stream when unknown. */
    fun mimeOf(name: String): String {
        val ext = name.substringAfterLast('.', "").lowercase()
        return types[ext] ?: "application/octet-stream"
    }

    /** Where a file of this type is kept. */
    fun placeFor(mime: String): Place = when {
        mime.startsWith("image/") -> Place.Pictures
        mime.startsWith("video/") -> Place.Movies
        else -> Place.Downloads
    }

    /** What the toast says when it is kept. */
    fun savedWords(place: Place) = "Saved to ${place.name}"

    /** A plain file name for MediaStore: no folders or control characters, 120 characters at most (its extension kept). */
    fun safeName(name: String): String {
        val clean = name.map { if (it == '/' || it == '\\' || it.code < 0x20 || it.code == 0x7f) '_' else it }.joinToString("").trim()
        if (clean.isEmpty() || clean.all { it == '.' || it == ' ' }) return "file"
        if (clean.length <= 120) return clean
        val ext = clean.substringAfterLast('.', "").take(10)
        return if (ext.isEmpty()) clean.take(120) else clean.take(120 - ext.length - 1) + "." + ext
    }
}
