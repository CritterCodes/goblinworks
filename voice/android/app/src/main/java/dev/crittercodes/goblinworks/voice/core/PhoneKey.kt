package dev.crittercodes.goblinworks.voice.core

/**
 * The phone's own key (DECISIONS 80, app 0.29.0). The shared token (the pairing's "token") opens the hub for this phone
 * and for every session on the hub's machine alike; the phone key is this phone's alone, made at pairing (`npm run pair`,
 * the link's `key`) or by the one-tap upgrade, kept here beside the token, and sent beside it ([HEADER]). The phone-only
 * actions — Approve / Deny, a prompt's answer, Merge, Close — take it.
 */
object PhoneKey {
    const val HEADER = "X-Goblin-Phone-Key"
    private val KEY = Regex("^gwp_[0-9a-f]{64}$")

    fun valid(key: String?): Boolean = key != null && KEY.matches(key)

    /** The upgrade button shows only when the hub would give one (it holds no phone key yet) and this connection has none. */
    fun canUpgrade(state: Protocol.Frame.KeyState?): Boolean = state != null && !state.own && state.canUpgrade

    /** Phone-only actions work: this connection carries a key the hub holds. */
    fun mayAct(state: Protocol.Frame.KeyState?): Boolean = state?.own == true

    /** Settings › Server's line about it. */
    fun line(state: Protocol.Frame.KeyState?): String = when {
        state == null -> "Not connected: whether this phone has its own key shows once it is."
        state.own -> "This phone has its own key: Approve, Deny and Merge work from here."
        state.offered -> "The hub no longer holds this phone's key (it was removed): pair again (npm run pair on the hub) to Approve or Merge."
        state.canUpgrade -> "This phone has only the shared key, which sessions on the hub hold too. Upgrade it to Approve, Deny and Merge."
        else -> "This phone has only the shared key, and the hub has given its phone key already: to give this phone one, run npm run pair on the hub and scan it."
    }
}
