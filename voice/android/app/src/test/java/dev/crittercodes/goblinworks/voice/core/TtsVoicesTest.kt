package dev.crittercodes.goblinworks.voice.core

import org.junit.Assert.assertEquals
import org.junit.Test

class TtsVoicesTest {
    private fun v(name: String, lang: String = "en", country: String = "United States", q: Int = 400, net: Boolean = false, inst: Boolean = true) =
        TtsVoices.Info(name, lang, country, q, net, inst)

    @Test fun `the phone's language only, installed, best first, offline before online`() {
        val all = listOf(
            v("en-us-x-iob-network", q = 500, net = true),
            v("en-us-x-iol-local", q = 500),
            v("en-us-x-sfg-local", q = 300),
            v("en-gb-x-gba-local", country = "United Kingdom", q = 400),
            v("de-de-x-deb-local", lang = "de", country = "Germany", q = 500),
            v("en-us-x-tpd-local", q = 500, inst = false),
        )
        assertEquals(listOf("en-us-x-iol-local", "en-us-x-iob-network", "en-gb-x-gba-local", "en-us-x-sfg-local"),
            TtsVoices.choices(all, "en").map { it.name })
    }

    @Test fun `plain labels`() {
        assertEquals("United States · voice IOL · very high quality", TtsVoices.label(v("en-us-x-iol-local", q = 500)))
        assertEquals("United States · voice IOB · very high quality · needs internet", TtsVoices.label(v("en-us-x-iob-network", q = 500, net = true)))
        assertEquals("Samantha · high quality", TtsVoices.label(v("Samantha", country = "")))
    }

    @Test fun `speed is kept in range and labelled`() {
        assertEquals(TtsVoices.RATE_MAX, TtsVoices.clampRate(3f))
        assertEquals(TtsVoices.RATE_MIN, TtsVoices.clampRate(0.1f))
        assertEquals(TtsVoices.RATE_DEFAULT, TtsVoices.clampRate(Float.NaN))
        assertEquals("1.0×", TtsVoices.rateLabel(1f))
        assertEquals("1.25×", TtsVoices.rateLabel(1.25f))
        assertEquals("1.3×", TtsVoices.rateLabel(1.3f))
    }
}
