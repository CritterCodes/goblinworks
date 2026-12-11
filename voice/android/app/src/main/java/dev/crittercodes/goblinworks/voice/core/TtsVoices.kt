package dev.crittercodes.goblinworks.voice.core

/**
 * Settings → Voice (2026-12-11): which of the phone's text-to-speech voices read Claude's answers, and how fast.
 * The phone's voices for its own language, best first (quality, then one that works offline before one that needs the
 * internet), each with a plain label. Pure: `VoiceSettings.kt` reads Android's voices into [Info].
 */
object TtsVoices {
    data class Info(
        val name: String,
        /** The voice's language code ("en"). */
        val language: String,
        /** Its place, said ("United States"); empty if none. */
        val country: String,
        /** Android's Voice.QUALITY_* (100 very low … 500 very high). */
        val quality: Int,
        val network: Boolean,
        val installed: Boolean,
    )

    data class Choice(val name: String, val label: String)

    const val RATE_MIN = 0.7f
    const val RATE_MAX = 1.6f
    const val RATE_DEFAULT = 1.0f

    /** The voices to offer for `language`: installed ones only, best first. "" (the phone's default) is not listed here. */
    fun choices(all: List<Info>, language: String): List<Choice> {
        // Names are the picker's list keys: never "" (the phone's default) and never twice (a repeat crashes the list).
        val mine = all.filter { it.installed && it.name.isNotEmpty() && it.language.equals(language, ignoreCase = true) }
            .sortedWith(compareByDescending<Info> { it.quality }.thenBy { it.network }.thenBy { it.country }.thenBy { it.name })
            .distinctBy { it.name }
        return mine.map { Choice(it.name, label(it)) }
    }

    /** "United States · voice IOL · very high quality · needs internet". */
    fun label(v: Info): String {
        val code = Regex("^[a-z]{2,3}-[a-z]{2,4}-x-([a-z0-9]{3,4})-(local|network)$").find(v.name.lowercase())?.groupValues?.get(1)
        val parts = listOfNotNull(
            v.country.ifBlank { null },
            if (code != null) "voice ${code.uppercase()}" else v.name,
            qualityWord(v.quality),
            if (v.network) "needs internet" else null,
        )
        return parts.joinToString(" · ")
    }

    fun qualityWord(q: Int): String = when {
        q >= 500 -> "very high quality"
        q >= 400 -> "high quality"
        q >= 300 -> "normal quality"
        else -> "low quality"
    }

    fun clampRate(r: Float): Float = if (r.isNaN()) RATE_DEFAULT else r.coerceIn(RATE_MIN, RATE_MAX)

    /** The slider's label: "1.0×", "1.25×". */
    fun rateLabel(r: Float): String {
        val cents = Math.round(clampRate(r) * 100)
        val frac = cents % 100
        return "${cents / 100}." + (if (frac % 10 == 0) "${frac / 10}" else frac.toString().padStart(2, '0')) + "×"
    }
}
