package dev.crittercodes.goblinworks.voice.core

import kotlin.math.sqrt

/**
 * The bottom bar's geometry (DECISIONS 64, after the owner's picture, 2026-12-12), in dp: a bar split in two around
 * Bolin's circle by a round notch that keeps [GAP] clear all round it. Kept out of the screen code so it can be tested.
 */
object NavLayout {
    /** The bar's height and its gap from the screen's bottom. */
    const val BAR = 62f
    const val BOTTOM = 10f
    /** Bolin's circle: its diameter, and how far its top rises above the bar's top. */
    const val GOBLIN = 72f
    const val RISE = 10f
    /** The clear space between the bar and the circle. */
    const val GAP = 8f

    /** The circle's centre, measured down from the bar's top (it sits between the bar's middle and its top). */
    val centreY: Float get() = GOBLIN / 2 - RISE
    /** The notch cut out of the bar: the circle's radius and the gap. */
    val notchRadius: Float get() = GOBLIN / 2 + GAP
    /** The whole bar's height, the circle's rise included. */
    val total: Float get() = BAR + RISE

    /** How far the notch reaches either side of the centre at [y] down the bar (0 where it doesn't reach). */
    fun notchHalfWidth(y: Float): Float {
        val dy = y - centreY
        val r = notchRadius
        return if (dy * dy >= r * r) 0f else sqrt(r * r - dy * dy)
    }

    /** The notch runs through the bar's whole height: the bar is two pieces, not one with a dent. */
    val splits: Boolean get() = notchHalfWidth(0f) > 0f && notchHalfWidth(BAR) > 0f

    /**
     * Whether ([x], [y]), in dp from the bar's top-left (the bar [width] wide, [BAR] high), is on the bar's visible shape:
     * inside the pill (its round ends included) and outside Bolin's notch. A swipe up counts only from there.
     */
    fun onBar(x: Float, y: Float, width: Float): Boolean {
        if (x < 0f || x > width || y < 0f || y > BAR) return false
        val r = BAR / 2
        val cx = x.coerceIn(r, width - r)   // nearest point on the pill's middle line
        val dx = x - cx; val dy = y - r
        if (dx * dx + dy * dy > r * r) return false
        val nx = x - width / 2; val ny = y - centreY
        return nx * nx + ny * ny >= notchRadius * notchRadius
    }

    /** The widest the notch gets inside the bar: room the tabs leave in the middle. */
    val middle: Float get() = 2 * (if (centreY in 0f..BAR) notchRadius else maxOf(notchHalfWidth(0f), notchHalfWidth(BAR)))
}
