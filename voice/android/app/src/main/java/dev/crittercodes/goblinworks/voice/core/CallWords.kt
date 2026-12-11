package dev.crittercodes.goblinworks.voice.core

/**
 * The words that end a call (conversation mode), heard on the phone so the call ends at once and the words never go
 * to the session. The same phrases as the hub's own list (voice/server/src/commands.mjs, the `conversation` off
 * command), normalised the same way: only a short, clear phrase counts.
 */
object CallWords {
    private val END = Regex("^(end (the )?(conversation|call)|stop (the )?conversation|conversation (mode )?off|thats all|hang up|end call|goodbye|bye)$")

    internal fun norm(s: String) = s.lowercase().replace(Regex("['’]"), "").replace(Regex("[^a-z0-9 ]+"), " ")
        .replace(Regex("\\s+"), " ").trim()

    fun endsCall(heard: String): Boolean = END.matches(norm(heard))
}

/**
 * Quiet mode by voice (DECISIONS 56): caught on the phone, never sent to the session. Only a short, clear phrase.
 */
object QuietWords {
    // A lone "quiet" could answer Claude's own question ("loud or quiet?"): it has to say what it means.
    private val ON = Regex("^(quiet mode|quiet mode on|go quiet|do not disturb|dont disturb me)$")
    private val OFF = Regex("^(im back|i am back|quiet off|quiet mode off|end quiet|you can talk|you can talk again)$")

    fun on(heard: String): Boolean = ON.matches(CallWords.norm(heard))
    fun off(heard: String): Boolean = OFF.matches(CallWords.norm(heard))
}
