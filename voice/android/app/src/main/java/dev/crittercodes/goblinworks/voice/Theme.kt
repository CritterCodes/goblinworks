package dev.crittercodes.goblinworks.voice

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

/**
 * The BARF look (barf-app, from Vercel's chat template: shadcn's neutral theme): near-black and white greys,
 * thin borders, rounded cards, Geist. The greys are BARF's OKLCH values converted to sRGB. Status colours follow
 * its status badges (amber = working, blue = news). The lime accent is the owner's own (DECISIONS 26): the goblin's
 * green, on call, send, the selected tab, the answer avatar and the caret.
 */
@Immutable
data class Palette(
    val background: Color, val card: Color, val foreground: Color, val secondary: Color,
    val muted: Color, val mutedForeground: Color, val border: Color,
    val amber: Color, val amberBg: Color, val blue: Color, val blueBg: Color,
    val green: Color, val red: Color,
    /** The lime: [accent] fills (send), [onAccent] on it, [accentInk] for lime icons and text on the page. */
    val accent: Color, val onAccent: Color, val accentInk: Color,
    /** BARF's sidebar: a shade darker (lighter) than the page, items highlighted with a faint wash. */
    val sidebar: Color, val sidebarAccent: Color, val sidebarForeground: Color,
)

val DarkPalette = Palette(
    background = Color(0xFF151515), card = Color(0xFF1C1C1C), foreground = Color(0xFFEBEBEB), secondary = Color(0xFF242424),
    muted = Color(0xFF0E0E0E), mutedForeground = Color(0xFF9A9A9A), border = Color(0xFF2E2E2E),
    amber = Color(0xFFFBBF24), amberBg = Color(0x26F59E0B), blue = Color(0xFF60A5FA), blueBg = Color(0x263B82F6),
    green = Color(0xFF4ADE80), red = Color(0xFFF87171),
    accent = Color(0xFFC4F030), onAccent = Color(0xFF0E1400), accentInk = Color(0xFFC4F030),
    sidebar = Color(0xFF101010), sidebarAccent = Color(0x0FEFEFEF), sidebarForeground = Color(0xFFB7B7B7),
)

val LightPalette = Palette(
    background = Color(0xFFFAFAFA), card = Color(0xFFFFFFFF), foreground = Color(0xFF060606), secondary = Color(0xFFF3F3F3),
    muted = Color(0xFFEBEBEB), mutedForeground = Color(0xFF6B6B6B), border = Color(0xFFDEDEDE),
    amber = Color(0xFFB45309), amberBg = Color(0x26F59E0B), blue = Color(0xFF1D4ED8), blueBg = Color(0x1F3B82F6),
    green = Color(0xFF15803D), red = Color(0xFFB91C1C),
    accent = Color(0xFFA3E635), onAccent = Color(0xFF0E1400), accentInk = Color(0xFF4D7C0F),
    sidebar = Color(0xFFF5F5F5), sidebarAccent = Color(0x0F060606), sidebarForeground = Color(0xFF424242),
)

val LocalPalette = staticCompositionLocalOf { DarkPalette }

@OptIn(ExperimentalTextApi::class)
private fun geist(weight: Int) = Font(R.font.geist, FontWeight(weight), variationSettings = FontVariation.Settings(FontVariation.weight(weight)))

@OptIn(ExperimentalTextApi::class)
val Geist = FontFamily(geist(400), geist(500), geist(600), geist(700))

// BARF's sizes (Tailwind text-sm = 14, text-xs = 12, chat 13 at 1.65; a touch larger on a phone held at arm's length).
private val type = Typography(
    headlineSmall = TextStyle(fontFamily = Geist, fontWeight = FontWeight(700), fontSize = 24.sp, lineHeight = 30.sp),
    titleLarge = TextStyle(fontFamily = Geist, fontWeight = FontWeight(600), fontSize = 20.sp, lineHeight = 26.sp),
    titleMedium = TextStyle(fontFamily = Geist, fontWeight = FontWeight(500), fontSize = 15.sp, lineHeight = 20.sp),
    bodyLarge = TextStyle(fontFamily = Geist, fontWeight = FontWeight(400), fontSize = 15.sp, lineHeight = 24.sp),
    bodyMedium = TextStyle(fontFamily = Geist, fontWeight = FontWeight(400), fontSize = 14.sp, lineHeight = 20.sp),
    bodySmall = TextStyle(fontFamily = Geist, fontWeight = FontWeight(400), fontSize = 12.sp, lineHeight = 16.sp),
    labelLarge = TextStyle(fontFamily = Geist, fontWeight = FontWeight(500), fontSize = 14.sp, lineHeight = 20.sp),
    labelMedium = TextStyle(fontFamily = Geist, fontWeight = FontWeight(500), fontSize = 12.sp, lineHeight = 16.sp),
    labelSmall = TextStyle(fontFamily = Geist, fontWeight = FontWeight(500), fontSize = 10.sp, lineHeight = 12.sp),
)

@Composable
fun GoblinTheme(mode: String = "system", content: @Composable () -> Unit) {
    val dark = when (mode) { "light" -> false; "dark" -> true; else -> isSystemInDarkTheme() }
    val p = if (dark) DarkPalette else LightPalette
    val scheme = (if (dark) darkColorScheme() else lightColorScheme()).copy(
        primary = p.foreground, onPrimary = p.background,
        background = p.background, onBackground = p.foreground,
        surface = p.card, onSurface = p.foreground,
        surfaceVariant = p.secondary, onSurfaceVariant = p.mutedForeground,
        outline = p.border, outlineVariant = p.border,
        secondaryContainer = p.secondary, onSecondaryContainer = p.foreground,
        error = p.red,
    )
    androidx.compose.runtime.CompositionLocalProvider(LocalPalette provides p) {
        MaterialTheme(colorScheme = scheme, typography = type, content = content)
    }
}
