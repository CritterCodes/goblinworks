package dev.crittercodes.goblinworks.voice

import android.speech.tts.TextToSpeech
import android.speech.tts.Voice
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Slider
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import dev.crittercodes.goblinworks.voice.core.TtsVoices
import java.util.Locale

/**
 * Settings → Voice (2026-12-11): the voice that reads Claude's answers (the phone's installed text-to-speech voices
 * for its language, best first) and its speed, with a sample. Its own card and file, apart from the rest of Settings.
 * `Speaker.kt` reads the choice at each answer.
 */
@Composable
fun VoiceSettings(settings: Settings) {
    val p = LocalPalette.current
    val context = LocalContext.current
    var choices by remember { mutableStateOf<List<TtsVoices.Choice>>(emptyList()) }
    var voice by remember { mutableStateOf(settings.ttsVoice) }
    var rate by remember { mutableStateOf(settings.speechRate) }
    var picking by remember { mutableStateOf(false) }
    val tts = remember { mutableStateOf<TextToSpeech?>(null) }
    DisposableEffect(Unit) {
        var engine: TextToSpeech? = null
        engine = TextToSpeech(context) { status ->
            if (status != TextToSpeech.SUCCESS) return@TextToSpeech
            val lang = Locale.getDefault().language
            val all = runCatching { engine?.voices.orEmpty() }.getOrDefault(emptySet<Voice>()).map {
                TtsVoices.Info(it.name, it.locale.language, it.locale.displayCountry, it.quality, it.isNetworkConnectionRequired,
                    !it.features.orEmpty().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED))
            }
            choices = TtsVoices.choices(all, lang)
            tts.value = engine
        }
        onDispose { engine?.stop(); engine?.shutdown(); tts.value = null }
    }
    val sample = {
        tts.value?.let { e ->
            val v = runCatching { e.voices?.firstOrNull { it.name == voice } }.getOrNull()   // some engines throw here
            if (v == null || e.setVoice(v) != TextToSpeech.SUCCESS) e.language = Locale.getDefault()
            e.setSpeechRate(rate)
            e.speak("Fixed. The tests pass, and the new app is on your phone.", TextToSpeech.QUEUE_FLUSH, null, "sample")
        }
        Unit
    }
    val current = choices.firstOrNull { it.name == voice }?.label ?: "The phone's default"
    Column(Modifier.padding(horizontal = 6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(Modifier.fillMaxWidth().clickable { picking = true }.padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text("Voice", style = MaterialTheme.typography.bodyLarge, color = p.foreground)
                Text(current, style = MaterialTheme.typography.bodySmall, color = p.mutedForeground)
            }
            TextButton(onClick = { picking = true }) { Text("Change") }
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("Speed", style = MaterialTheme.typography.bodyLarge, color = p.foreground, modifier = Modifier.weight(1f))
            Text(TtsVoices.rateLabel(rate), style = MaterialTheme.typography.bodyMedium, color = p.mutedForeground)
        }
        Slider(value = rate, onValueChange = { rate = TtsVoices.clampRate(Math.round(it * 20) / 20f) },
            onValueChangeFinished = { settings.speechRate = rate },
            valueRange = TtsVoices.RATE_MIN..TtsVoices.RATE_MAX)
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("Voices marked \"needs internet\" sound best on a connection.", style = MaterialTheme.typography.bodySmall,
                color = p.mutedForeground, modifier = Modifier.weight(1f))
            TextButton(onClick = sample, enabled = tts.value != null) { Text("Try it") }
        }
    }
    if (picking) AlertDialog(
        onDismissRequest = { picking = false },
        title = { Text("Voice") },
        text = {
            LazyColumn(Modifier.heightIn(max = 420.dp)) {
                items(listOf(TtsVoices.Choice("", "The phone's default")) + choices, key = { it.name }) { c ->
                    Row(Modifier.fillMaxWidth().clickable { voice = c.name; settings.ttsVoice = c.name; sample() }.padding(vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically) {
                        RadioButton(selected = voice == c.name, onClick = { voice = c.name; settings.ttsVoice = c.name; sample() })
                        Text(c.label, style = MaterialTheme.typography.bodyMedium)
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = { picking = false }) { Text("Done") } },
    )
}
