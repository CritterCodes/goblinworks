package dev.crittercodes.goblinworks.voice.core

/**
 * The tell for the swipe up on the bar (the owner, 2026-12-13, app 0.29.0: *"there is still no tell for swiping up to
 * session switcher"*): a grab handle on the bar's top edge each side of Bolin's notch (always), and, the first [LAUNCHES]
 * times the app starts, a pill above the bar, "Swipe up for sessions", gone after [SHOW_MS] or at the first swipe.
 */
object SwipeHint {
    const val LAUNCHES = 3
    const val SHOW_MS = 5_000L
    const val TEXT = "Swipe up for sessions"

    /** Whether this start shows the pill, given how many starts showed it before ([shown]); a swipe done ([swiped]) ends it for good. */
    fun show(shown: Int, swiped: Boolean): Boolean = !swiped && shown < LAUNCHES
}
