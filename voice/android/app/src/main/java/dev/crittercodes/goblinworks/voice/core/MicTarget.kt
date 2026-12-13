package dev.crittercodes.goblinworks.voice.core

/**
 * Where the next spoken words go (DECISIONS 66, "voice to Bolin"): the mic on Bolin's tab aims it at him, for that one
 * utterance; any other mic start (the Chat tab's mic, a glasses tap) or listening cancelled clears it, so his words never
 * go to Bolin by a stale aim. null: the active session, as always. Main thread only.
 */
class MicTarget {
    private var to: String? = null

    /** A mic start: [session] is where its words go (Bolin's name, from his tab), null for the active session. */
    fun aim(session: String?) { to = session }

    /** The words are in: where they go, once. */
    fun take(): String? = to.also { to = null }

    fun clear() { to = null }
}
