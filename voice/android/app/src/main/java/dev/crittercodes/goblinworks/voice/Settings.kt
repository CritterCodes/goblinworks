package dev.crittercodes.goblinworks.voice

import android.content.Context
import dev.crittercodes.goblinworks.voice.core.Pairing
import dev.crittercodes.goblinworks.voice.core.ServerSettings

/** What the app remembers, in app-private storage. */
class Settings(context: Context) {
    private val p = context.getSharedPreferences("goblinworks-voice", Context.MODE_PRIVATE)

    var server: ServerSettings?
        get() {
            val url = p.getString("url", "") ?: ""
            val token = p.getString("token", "") ?: ""
            // this phone's own key (DECISIONS 80), kept beside the token, the same way
            return (Pairing.check(url, token, p.getString("phoneKey", null)) as? Pairing.Result.Ok)?.settings
        }
        set(v) { p.edit().putString("url", v?.url ?: "").putString("token", v?.token ?: "").putString("phoneKey", v?.phoneKey).apply() }

    /** Replies from notifications not sent yet (core/HeldReplies.kt). */
    var heldReplies: List<dev.crittercodes.goblinworks.voice.core.HeldReplies.Held>
        get() = dev.crittercodes.goblinworks.voice.core.HeldReplies.decode(p.getString("heldReplies", null))
        set(v) { p.edit().putString("heldReplies", dev.crittercodes.goblinworks.voice.core.HeldReplies.encode(v)).apply() }

    /** His unsent words, by session and question (core/Drafts.kt): small, kept across app restarts (2026-12-13). */
    var drafts: Map<String, String>
        get() = dev.crittercodes.goblinworks.voice.core.Drafts.decode(p.getString("drafts", null))
        set(v) { p.edit().putString("drafts", dev.crittercodes.goblinworks.voice.core.Drafts.encode(v)).apply() }

    /**
     * Bolin's session name, as the hub last named him (null: none): known on a cold start before the hub's frames, so
     * his answers caught up are said like his, and a notification of his opens his tab.
     */
    var chiefName: String?
        get() = p.getString("chiefName", null)
        set(v) = p.edit().putString("chiefName", v).apply()

    /** His name on the founder's hall in the village (DECISIONS 83); empty: "Founder". Never sent anywhere but the page. */
    var founderName: String
        get() = p.getString("founderName", "") ?: ""
        set(v) = p.edit().putString("founderName", v.trim().take(40)).apply()
    /** The village as the world (DECISIONS 83); off: the drawn world (WorldView.kt). */
    var village: Boolean
        get() = p.getBoolean("village", true)
        set(v) = p.edit().putBoolean("village", v).apply()

    /** The swipe-up tell (core/SwipeHint.kt): how many starts showed its pill, and whether he has swiped up yet. */
    var swipeHintsShown: Int
        get() = p.getInt("swipeHintsShown", 0)
        set(v) = p.edit().putInt("swipeHintsShown", v).apply()
    var swipedUp: Boolean
        get() = p.getBoolean("swipedUp", false)
        set(v) = p.edit().putBoolean("swipedUp", v).apply()

    /** The last message number the app has shown; the server sends what came after. */
    var lastSeq: Long
        get() = p.getLong("lastSeq", 0)
        set(v) = p.edit().putLong("lastSeq", v).apply()

    /** The hub's message log those numbers belong to (core/Seen.kt): a new one starts the counts again. */
    var logId: String?
        get() = p.getString("logId", null)
        set(v) = p.edit().putString("logId", v).apply()

    /** The marks as one value, read and written together. */
    var marks: dev.crittercodes.goblinworks.voice.core.Seen.Marks
        get() = dev.crittercodes.goblinworks.voice.core.Seen.Marks(logId, lastSeq, notifiedSeq)
        set(v) { p.edit().putString("logId", v.log).putLong("lastSeq", v.lastSeq).putLong("notifiedSeq", v.notifiedSeq).apply() }

    /** "Read up to here", per session, on this phone: the last chat item number (the hub's list) seen at the bottom. */
    fun readUpTo(session: String): Long = p.getLong("read:$session", 0)
    /** `reset`: the list is a new one (a session of that name made again): its numbers start again. */
    fun setReadUpTo(session: String, seq: Long, reset: Boolean = false) {
        if (reset || seq > readUpTo(session)) p.edit().putLong("read:$session", seq).apply()
    }

    /** The last message number a notification was posted for (by the service or the backup check). */
    var notifiedSeq: Long
        get() = p.getLong("notifiedSeq", 0)
        set(v) = p.edit().putLong("notifiedSeq", v).apply()

    /** Off: with no glasses (or headphones) connected, a message waits on the phone silently. */
    var speakWithoutGlasses: Boolean
        get() = p.getBoolean("speakWithoutGlasses", false)
        set(v) = p.edit().putBoolean("speakWithoutGlasses", v).apply()

    /** How long the mic stays open after a pause for more of the same message (0 = send at the first pause). */
    var graceMs: Long
        get() = p.getLong("graceMs", 1_500)
        set(v) = p.edit().putLong("graceMs", v).apply()

    /**
     * In a call, talking over Claude stops it and his words are the next turn (2026-12-11). On, the glasses' call link is
     * held for the whole call (DECISIONS 56); off, it is opened each turn (round 3: "Hold the call link" merged in here).
     */
    var bargeIn: Boolean
        get() = p.getBoolean("bargeIn", true)
        set(v) = p.edit().putBoolean("bargeIn", v).apply()

    /** While quiet (or with answers held behind a tap), one soft tick for each answer that comes in. */
    var heldTicks: Boolean
        get() = p.getBoolean("heldTicks", true)
        set(v) = p.edit().putBoolean("heldTicks", v).apply()

    /** "system", "light" or "dark" (BARF's Light mode toggle). */
    var themeMode: String
        get() = p.getString("themeMode", "system") ?: "system"
        set(v) = p.edit().putString("themeMode", v).apply()

    /** Read aloud: false = the short summary (default), true = the whole answer made speakable (core/Spoken.kt). */
    var readWhole: Boolean
        get() = p.getBoolean("readWhole", false)
        set(v) = p.edit().putBoolean("readWhole", v).apply()

    /** A notification for each answer (BARF's Notifications toggle). */
    var notifyAnswers: Boolean
        get() = p.getBoolean("notifyAnswers", true)
        set(v) = p.edit().putBoolean("notifyAnswers", v).apply()

    /** Settings → Voice (2026-12-11): the text-to-speech voice's name ("" = the phone's default), and its speed. */
    var ttsVoice: String
        get() = p.getString("ttsVoice", "") ?: ""
        set(v) = p.edit().putString("ttsVoice", v).apply()
    var speechRate: Float
        get() = dev.crittercodes.goblinworks.voice.core.TtsVoices.clampRate(p.getFloat("speechRate", dev.crittercodes.goblinworks.voice.core.TtsVoices.RATE_DEFAULT))
        set(v) = p.edit().putFloat("speechRate", dev.crittercodes.goblinworks.voice.core.TtsVoices.clampRate(v)).apply()

    var lastUpdateCheck: Long
        get() = p.getLong("lastUpdateCheck", 0)
        set(v) = p.edit().putLong("lastUpdateCheck", v).apply()

    // ---- the battery test: how long this app kept the glasses' links busy ----
    var micOpenMs: Long
        get() = p.getLong("micOpenMs", 0)
        set(v) = p.edit().putLong("micOpenMs", v).apply()
    var speakingMs: Long
        get() = p.getLong("speakingMs", 0)
        set(v) = p.edit().putLong("speakingMs", v).apply()
    var claims: Long
        get() = p.getLong("claims", 0)
        set(v) = p.edit().putLong("claims", v).apply()
    var countersSince: Long
        get() = p.getLong("countersSince", 0).let { if (it == 0L) System.currentTimeMillis().also { now -> countersSince = now } else it }
        set(v) = p.edit().putLong("countersSince", v).apply()

    fun resetCounters() {
        p.edit().putLong("micOpenMs", 0).putLong("speakingMs", 0).putLong("claims", 0)
            .putLong("countersSince", System.currentTimeMillis()).apply()
    }
}
