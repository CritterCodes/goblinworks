package dev.crittercodes.goblinworks.voice.core

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Permission prompts and Claude's questions (DECISIONS 56): shown with buttons, answered by them, never by voice. */
class PromptTest {
    @Test fun `a session's waiting permission prompt parses`() {
        val f = Protocol.parse("""{"type":"sessions","active":"demo","list":[{"name":"demo","dir":"/d","state":"thinking","connected":true,
            "activity":"needs_approval","prompt":{"id":"a-1","kind":"approval","tool":"Bash","detail":"npm test"}},{"name":"b","dir":"/b","prompt":null}]}""")
        val s = (f as Protocol.Frame.Sessions).list
        assertEquals(Protocol.Prompt("a-1", "approval", "Bash", "npm test", null, emptyList()), s[0].prompt)
        assertNull(s[1].prompt)
    }

    @Test fun `a question with options, and the announce that says it`() {
        val a = Protocol.parse("""{"type":"announce","said":"demo is asking you something.","kind":"question","session":"demo",
            "prompt":{"id":"a-2","kind":"question","tool":"AskUserQuestion","question":"Which colour?","options":["Red","Green"]}}""") as Protocol.Frame.Announce
        assertEquals("demo", a.promptSession)
        assertEquals(listOf("Red", "Green"), a.prompt!!.options)
        assertEquals("Which colour?", a.prompt!!.question)
        assertNull(a.switchedTo)
        // a prompt without an id or a kind it knows is no prompt
        assertNull((Protocol.parse("""{"type":"announce","said":"x","kind":"approval","session":"d","prompt":{"kind":"approval"}}""") as Protocol.Frame.Announce).prompt)
    }

    @Test fun `the buttons are Approve and Deny, or each option and Cancel`() {
        val approval = Protocol.Prompt("a-1", "approval", "Bash", "ls", null, emptyList())
        assertEquals(listOf("Approve" to "approve", "Deny" to "deny"), Prompts.buttons(approval))
        val q = Protocol.Prompt("a-2", "question", "AskUserQuestion", null, "Which?", listOf("Red", "Green"))
        assertEquals(listOf("Red" to "1", "Green" to "2", "Cancel" to "deny"), Prompts.buttons(q))
        // no options to pick from here: open the chat (and the terminal) instead
        assertEquals(emptyList<Pair<String, String>>(), Prompts.buttons(q.copy(options = emptyList())))
    }

    @Test fun `the answer frame names the prompt, with a number for an option`() {
        val a = JSONObject(Protocol.answer("demo", "a-1", "approve"))
        assertEquals("answer", a.getString("type")); assertEquals("demo", a.getString("session"))
        assertEquals("a-1", a.getString("id")); assertEquals("approve", a.getString("choice"))
        assertEquals(2, JSONObject(Protocol.answer("demo", "a-2", "2")).getInt("choice"))
        assertEquals("deny", JSONObject(Protocol.answer("demo", "a-2", "deny")).getString("choice"))
    }

    @Test fun `what the banner and the notification say`() {
        assertEquals("demo needs your OK", Prompts.title("demo", Protocol.Prompt("a", "approval", "Bash", "ls", null, emptyList())))
        assertEquals("demo is asking you something", Prompts.title("demo", Protocol.Prompt("a", "question", null, null, "Q?", emptyList())))
        assertEquals("Bash: ls -la", Prompts.body(Protocol.Prompt("a", "approval", "Bash", "ls -la", null, emptyList())))
        assertEquals("Bash", Prompts.body(Protocol.Prompt("a", "approval", "Bash", null, null, emptyList())))
        assertEquals("Which?", Prompts.body(Protocol.Prompt("a", "question", null, null, "Which?", listOf("x"))))
        assertTrue(Prompts.body(Protocol.Prompt("a", "approval", "Bash", "x".repeat(1000), null, emptyList())).length <= 400)
    }

    @Test fun `notified once per prompt, and what went is cleared`() {
        val n = Prompts.Notified()
        val p = Protocol.Prompt("a-1", "approval", "Bash", "ls", null, emptyList())
        val (fresh, gone) = n.update(mapOf("demo" to p))
        assertEquals(listOf("demo" to p), fresh); assertEquals(emptyList<String>(), gone)
        assertEquals(emptyList<Pair<String, Protocol.Prompt>>(), n.update(mapOf("demo" to p)).first)
        assertEquals(listOf("demo"), n.update(emptyMap()).second)
        val p2 = p.copy(id = "a-2")
        assertEquals(listOf("demo" to p2), n.update(mapOf("demo" to p2)).first)
    }
}
