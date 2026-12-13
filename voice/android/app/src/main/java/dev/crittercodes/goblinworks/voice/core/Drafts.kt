package dev.crittercodes.goblinworks.voice.core

import org.json.JSONObject
import kotlin.properties.ReadWriteProperty
import kotlin.reflect.KProperty

/**
 * What he typed and didn't send (the owner, 2026-12-13: "if I go to a chat, type, then switch to another chat, type and
 * send, then go back to the other chat my message should still be there"): one map, by key — a session's name (Bolin's
 * under his), or a question's answer ([questionWords], [questionStance]). The screen reads and writes the map itself
 * (no copy kept beside it), so whatever is shown, switched to or closed, each box is its own. Kept across app restarts
 * ([encode], [decode]: small, a sent one gone).
 */
object Drafts {
    const val MAX_KEPT = 40
    const val MAX_CHARS = 8000

    fun of(drafts: Map<String, String>, key: String): String = drafts[key].orEmpty()
    /** His words in [key]'s box; empty: nothing kept. */
    fun put(drafts: MutableMap<String, String>, key: String, text: String) { if (text.isEmpty()) drafts.remove(key) else drafts[key] = text }
    /** Sent from [key]: its box is empty, the others untouched. */
    fun sent(drafts: MutableMap<String, String>, key: String) { drafts.remove(key) }
    fun keep(drafts: Map<String, String>, key: String, text: String): Map<String, String> =
        if (text.isEmpty()) drafts - key else drafts + (key to text)

    /** A question's answer and its stance: keys no session name can be (those are lowercase letters, digits, dashes). */
    fun questionWords(project: String, id: String) = "q:$project/$id"
    fun questionStance(project: String, id: String) = "q-stance:$project/$id"

    /** One box as a property (`var words by Drafts.Field(map, key)`): [default] reads when nothing is kept, and is never kept. */
    class Field(private val drafts: MutableMap<String, String>, private val key: String, private val default: String = "") : ReadWriteProperty<Any?, String> {
        override fun getValue(thisRef: Any?, property: KProperty<*>): String = drafts[key] ?: default
        override fun setValue(thisRef: Any?, property: KProperty<*>, value: String) { if (value == default) drafts.remove(key) else drafts[key] = value }
    }

    /** For the phone's own storage: at most [MAX_KEPT] boxes, each cut to [MAX_CHARS]; blank ones never. */
    fun encode(drafts: Map<String, String>): String {
        val o = JSONObject()
        for ((k, v) in drafts.entries.filter { it.value.isNotBlank() }.take(MAX_KEPT)) o.put(k, v.take(MAX_CHARS))
        return o.toString()
    }

    fun decode(raw: String?): Map<String, String> = try {
        val o = JSONObject(raw ?: return emptyMap())
        o.keys().asSequence().take(MAX_KEPT).mapNotNull { k -> o.optString(k).takeIf { it.isNotBlank() }?.let { k to it.take(MAX_CHARS) } }.toMap()
    } catch (_: Exception) { emptyMap() }
}
