package dev.crittercodes.goblinworks.voice.core

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ProtocolTest {
    @Test fun `a reply from Claude parses with speak and text`() {
        val f = Protocol.parse("""{"type":"message","seq":7,"from":"claude","text":"Full **answer**","speak":"Done.","replyTo":"p-1","unprompted":false,"ts":"2026-12-09T22:00:00Z"}""")
        val m = (f as Protocol.Frame.Msg).message
        assertEquals(7L, m.seq); assertEquals("Done.", m.speak); assertEquals("Full **answer**", m.text)
        assertEquals("p-1", m.replyTo); assertTrue(m.fromClaude)
    }

    @Test fun `speak-first message has no replyTo, a notice counts as from Claude`() {
        val m = (Protocol.parse("""{"type":"message","seq":3,"from":"notice","speak":"The build finished.","text":"The build finished.","replyTo":null,"unprompted":true}""") as Protocol.Frame.Msg).message
        assertNull(m.replyTo); assertTrue(m.unprompted); assertTrue(m.fromClaude)
    }

    @Test fun `missing speak falls back to text and the reverse`() {
        val a = (Protocol.parse("""{"type":"message","seq":1,"from":"claude","text":"Only text."}""") as Protocol.Frame.Msg).message
        assertEquals("Only text.", a.speak)
        val b = (Protocol.parse("""{"type":"message","seq":2,"from":"claude","speak":"Only speak."}""") as Protocol.Frame.Msg).message
        assertEquals("Only speak.", b.text)
    }

    @Test fun `status, ready and error frames`() {
        assertEquals(Protocol.Frame.Status(true), Protocol.parse("""{"type":"status","state":"thinking"}"""))
        assertEquals(Protocol.Frame.Ready(12, false), Protocol.parse("""{"type":"ready","lastSeq":12,"state":"idle"}"""))
        assertEquals(Protocol.Frame.Error("empty text"), Protocol.parse("""{"type":"error","error":"empty text"}"""))
    }

    @Test fun `garbage and unknown frames are ignored, never thrown`() {
        for (raw in listOf("", "nope", "[]", """{"type":"x"}""", """{"type":"message"}""", """{"type":"message","seq":1}""")) {
            assertNull(raw, Protocol.parse(raw))
        }
    }

    @Test fun `the backup check's message list`() {
        val list = Protocol.parseMessages("""{"lastSeq":5,"messages":[{"seq":4,"from":"you","text":"hi"},{"seq":5,"from":"claude","speak":"Hello."},{"bad":1}]}""")
        assertEquals(listOf(4L, 5L), list.map { it.seq })
        assertEquals(emptyList<Protocol.Message>(), Protocol.parseMessages("not json"))
    }

    @Test fun `hello and say frames`() {
        assertEquals(9L, JSONObject(Protocol.hello(9)).getLong("since"))
        val s = JSONObject(Protocol.say("p-2", "quote \" and newline\n"))
        assertEquals("say", s.getString("type")); assertEquals("quote \" and newline\n", s.getString("text"))
    }

    @Test fun `messages carry their session`() {
        val m = (Protocol.parse("""{"type":"message","seq":5,"from":"claude","speak":"Done.","session":"demo"}""") as Protocol.Frame.Msg).message
        assertEquals("demo", m.session)
        assertNull((Protocol.parse("""{"type":"message","seq":6,"from":"notice","speak":"x","session":null}""") as Protocol.Frame.Msg).message.session)
    }

    @Test fun `the sessions list`() {
        val f = Protocol.parse("""{"type":"sessions","active":"demo","previous":null,"lastAnswered":"goblin","list":[
            {"name":"demo","dir":"/home/me/demo","state":"thinking","connected":true,"rcUrl":"https://claude.ai/code/session_1","activity":"coding"},
            {"name":"goblin","dir":"/home/me/g","state":"idle","connected":false,"rcUrl":null},{"bad":1}]}""") as Protocol.Frame.Sessions
        assertEquals(listOf("demo", "goblin"), f.list.map { it.name })
        assertTrue(f.list[0].working); assertEquals(null, f.list[1].rcUrl)
        assertEquals("coding", f.list[0].activity); assertNull(f.list[1].activity)
        assertEquals("demo", f.active); assertNull(f.previous); assertEquals("goblin", f.lastAnswered)
    }

    @Test fun `announcements, with a switch and an answer to replay`() {
        assertEquals(Protocol.Frame.Announce("Switched to goblin.", "goblin", 45),
            Protocol.parse("""{"type":"announce","said":"Switched to goblin.","kind":"switched","session":"goblin","replaySeq":45}"""))
        assertEquals(Protocol.Frame.Announce("Sessions: a, b.", null, null), Protocol.parse("""{"type":"announce","said":"Sessions: a, b."}"""))
        assertEquals(Protocol.Frame.Announce("Switched to a.", "a", null), Protocol.parse("""{"type":"announce","said":"Switched to a.","kind":"switched","session":"a","replaySeq":null}"""))
    }

    @Test fun `projects and conversations for bringing old ones back`() {
        val p = Protocol.parse("""{"type":"projects","list":[{"dir":"/home/me/demo","conversations":12,"lastActive":"2026-12-09T20:00:00Z"}]}""") as Protocol.Frame.Projects
        assertEquals(12, p.list[0].conversations)
        val c = Protocol.parse("""{"type":"conversations","dir":"/x","list":[{"id":"845da2d1-15b2-4a21-b49e-0418515ebed9","title":"Release notes","lastPrompt":"and the font size","lastActive":"t","sizeKb":300}]}""") as Protocol.Frame.Conversations
        assertEquals("Release notes", c.list[0].title)
        assertEquals("and the font size", c.list[0].lastPrompt)
    }

    @Test fun `session frames out`() {
        assertEquals("switch", JSONObject(Protocol.switchTo("demo")).getString("type"))
        val c = JSONObject(Protocol.create("dev", "/home/me/dev", null))
        assertEquals(false, c.has("from"))
        assertEquals("abc", JSONObject(Protocol.create("dev", "/d", "abc")).getString("from"))
    }

    @Test fun `a session's real conversation`() {
        val f = Protocol.parse("""{"type":"history","session":"demo","items":[{"role":"you","text":"status?","ts":"t","via":"voice"},
            {"role":"claude","text":"All green.","ts":"t"},{"role":"note","text":"Continued","ts":"t"},{"role":"bogus","text":"x"}]}""") as Protocol.Frame.History
        assertEquals("demo", f.session)
        assertEquals(listOf("you", "claude", "note"), f.items.map { it.role })
        assertTrue(f.items[0].viaVoice)
        assertEquals("history", JSONObject(Protocol.history("demo")).getString("type"))
    }

    @Test fun `pictures on messages and in history`() {
        val m = (Protocol.parse("""{"type":"message","seq":9,"from":"you","text":"what is this","session":"demo","images":["/upload/demo/1-0.jpg"]}""") as Protocol.Frame.Msg).message
        assertEquals(listOf("/upload/demo/1-0.jpg"), m.images)
        val h = Protocol.parse("""{"type":"history","session":"demo","items":[{"role":"you","text":"a","ts":"t","images":["/upload/demo/2-0.png"]},{"role":"you","text":"b","ts":"t","pasted":2}]}""") as Protocol.Frame.History
        assertEquals(listOf("/upload/demo/2-0.png"), h.items[0].images)
        assertEquals(2, h.items[1].pasted)
    }

    @Test fun `ids for matching - a message's id and src, a history item's id and ids, the log frame`() {
        val m = (Protocol.parse("""{"type":"message","seq":4,"from":"you","text":"hi","id":"p-1"}""") as Protocol.Frame.Msg).message
        assertEquals("p-1", m.id)
        val c = (Protocol.parse("""{"type":"message","seq":5,"from":"claude","text":"Done.","src":"toolu_1"}""") as Protocol.Frame.Msg).message
        assertEquals("toolu_1", c.src)
        val h = Protocol.parse("""{"type":"history","session":"demo","items":[{"role":"you","text":"a","ts":"t","id":"p-1"},{"role":"claude","text":"b","ts":"t","ids":["u-1","toolu_1"]}]}""") as Protocol.Frame.History
        assertEquals("p-1", h.items[0].id)
        assertEquals(listOf("u-1", "toolu_1"), h.items[1].ids)
        assertEquals(Protocol.Frame.Log("log-1"), Protocol.parse("""{"type":"log","id":"log-1"}"""))
        assertEquals("log-1", JSONObject(Protocol.hello(3, "log-1")).getString("log"))
        assertEquals("log-1", Protocol.parseLog("""{"lastSeq":3,"log":"log-1","messages":[]}"""))
    }

    @Test fun `typed words are marked, so the hub never reads them as a voice command`() {
        assertEquals(true, JSONObject(Protocol.say("p-1", "goodbye", typed = true)).getBoolean("typed"))
        assertEquals(false, JSONObject(Protocol.say("p-1", "goodbye")).has("typed"))
    }

    @Test fun `stop a session's turn`() {
        val f = JSONObject(Protocol.interrupt("demo"))
        assertEquals("interrupt", f.getString("type")); assertEquals("demo", f.getString("session"))
    }

    @Test fun `history pages - asking for older items, and whether there are more`() {
        val ask = JSONObject(Protocol.history("demo", before = "2026-12-11T10:00:00Z", limit = 40))
        assertEquals("2026-12-11T10:00:00Z", ask.getString("before")); assertEquals(40, ask.getInt("limit"))
        assertEquals(false, JSONObject(Protocol.history("demo")).has("before"))
        val page = Protocol.parse("""{"type":"history","session":"demo","before":"t9","more":true,"items":[{"role":"you","text":"old","ts":"t1"}]}""") as Protocol.Frame.History
        assertEquals("t9", page.before); assertTrue(page.more)
        val latest = Protocol.parse("""{"type":"history","session":"demo","items":[]}""") as Protocol.Frame.History
        assertNull(latest.before); assertEquals(false, latest.more)
    }
}
