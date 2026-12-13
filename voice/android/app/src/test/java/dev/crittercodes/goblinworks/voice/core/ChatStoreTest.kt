package dev.crittercodes.goblinworks.voice.core

import dev.crittercodes.goblinworks.voice.core.Protocol.HistoryItem
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The hub's chat list (2026-12-11, DECISIONS 56): shown as it is, keyed by stable ids, paged by seq. */
class ChatStoreTest {
    private fun item(seq: Long, key: String, role: String = "claude", text: String = key) = HistoryItem(role, text, "", false, key = key, seq = seq)
    private fun keys(items: List<HistoryItem>) = items.map { it.key }

    @Test fun `a chat frame changes an item in place and adds new ones at the end`() {
        val list = listOf(item(1, "p-1", "you"), item(2, "tools-1", "tools", "ran 1 command"))
        val out = Chat.upsert(list, listOf(item(2, "tools-1", "tools", "ran 2 commands"), item(3, "a-3")))
        assertEquals(listOf("p-1", "tools-1", "a-3"), keys(out))
        assertEquals("ran 2 commands", out[1].text)
    }

    @Test fun `an item older than the loaded window waits for its page, one in between goes in its place`() {
        val list = listOf(item(5, "e"), item(7, "g"))
        assertEquals(listOf("e", "f", "g"), keys(Chat.upsert(list, listOf(item(2, "b"), item(6, "f")))))
        assertEquals(listOf("a"), keys(Chat.upsert(emptyList(), listOf(item(1, "a")))))
    }

    @Test fun `earlier pages go above without repeats, and the latest page keeps them`() {
        val shown = listOf(item(5, "e"), item(6, "f"))
        val withOld = Chat.withEarlierItems(shown, listOf(item(3, "c"), item(4, "d"), item(5, "e")))
        assertEquals(listOf("c", "d", "e", "f"), keys(withOld))
        assertEquals(listOf("c", "d", "e", "f", "g"), keys(Chat.withLatestItems(withOld, listOf(item(5, "e"), item(6, "f"), item(7, "g")))))
        assertEquals(listOf("x"), keys(Chat.withLatestItems(emptyList(), listOf(item(1, "x")))))
    }

    @Test fun `read up to here falls before the first new item that isn't his own`() {
        val items = listOf(item(1, "a"), item(2, "p", "you"), item(3, "b"), item(4, "c"))
        assertEquals(2, Chat.firstUnread(items, 1))
        assertEquals(-1, Chat.firstUnread(items, 4))
        assertEquals(-1, Chat.firstUnread(items, 0))
    }

    @Test fun `a folded tool line's title`() {
        assertEquals("Ran 6 commands, edited 2 files", Chat.toolTitle(item(1, "t", "tools", "ran 6 commands, edited 2 files")))
        assertEquals("Used 1 tool", Chat.toolTitle(HistoryItem("tools", "", "", false, key = "t", tools = listOf(Protocol.Tool("X", null)))))
    }

    @Test fun `keys come from the list's own ids`() {
        assertEquals(listOf("tools:tools-1", "claude:a"), Chat.keys(listOf(item(1, "tools-1", "tools"), item(2, "a"))))
    }

    @Test fun `history from the list, chat frames and search results parse`() {
        val h = Protocol.parse("""{"type":"history","session":"demo","store":true,"beforeSeq":9,"more":true,"items":[
            {"key":"tools-1","seq":4,"role":"tools","text":"ran 1 command","ts":null,"ids":["tools-1"],"tools":[{"name":"Bash","detail":"npm test"}]},
            {"key":"p-1","seq":5,"role":"you","text":"hi","ts":"2026-12-11T10:00:00Z","id":"p-1","via":"voice"}]}""") as Protocol.Frame.History
        assertTrue(h.store); assertEquals(9L, h.beforeSeq); assertEquals(null, h.fromSeq)
        assertEquals(listOf("tools", "you"), h.items.map { it.role })
        assertEquals(Protocol.Tool("Bash", "npm test"), h.items[0].tools.single())
        assertEquals("", h.items[0].ts); assertEquals(5L, h.items[1].seq)
        val c = Protocol.parse("""{"type":"chat","session":"demo","items":[{"key":"a","seq":6,"role":"claude","text":"Yes."}]}""") as Protocol.Frame.ChatItems
        assertEquals("a", c.items.single().key)
        val s = Protocol.parse("""{"type":"search","q":"deploy","results":[{"session":"other","key":"b","seq":2,"role":"claude","text":"deployed"}]}""") as Protocol.Frame.Search
        assertEquals("other", s.results.single().session); assertEquals("b", s.results.single().item.key)
        val old = Protocol.parse("""{"type":"history","session":"demo","items":[],"more":false}""") as Protocol.Frame.History
        assertEquals(false, old.store)
        val ask = JSONObject(Protocol.history("demo", limit = 60, beforeSeq = 9))
        assertEquals(listOf("history", "demo", 60, 9L, false, false), listOf(ask.getString("type"), ask.getString("session"), ask.getInt("limit"),
            ask.getLong("beforeSeq"), ask.has("before"), ask.has("fromSeq")))
        assertEquals("deploy", JSONObject(Protocol.search("deploy")).getString("q"))
    }
}
