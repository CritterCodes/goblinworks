package dev.crittercodes.goblinworks.voice.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ChatTextTest {
    @Test fun `the working line says what Claude is doing`() {
        assertEquals("Running tests", ChatText.doing("testing"))
        assertEquals("Editing code", ChatText.doing("coding"))
        assertEquals("Running a command", ChatText.doing("terminal"))
        assertEquals("Waiting for your OK", ChatText.doing("needs_approval"))
    }

    @Test fun `nothing specific - no words, so the fun ones show`() {
        assertNull(ChatText.doing(null))
        assertNull(ChatText.doing("working"))
        assertNull(ChatText.doing("something-new"))
    }

    @Test fun `fenced code is its own block, indentation and blank lines kept`() {
        val text = "Run this:\n\n```kotlin\nfun main() {\n    println(1)\n\n    println(2)\n}\n```\nThen it works."
        assertEquals(listOf(
            ChatText.Block.Prose("Run this:"),
            ChatText.Block.Code("fun main() {\n    println(1)\n\n    println(2)\n}", "kotlin"),
            ChatText.Block.Prose("Then it works."),
        ), ChatText.blocks(text))
    }

    @Test fun `no fences - one prose block, and an unclosed fence runs to the end`() {
        assertEquals(listOf(ChatText.Block.Prose("Just **words**.")), ChatText.blocks("Just **words**."))
        assertEquals(listOf(ChatText.Block.Prose("Look:"), ChatText.Block.Code("  a\nb", null)), ChatText.blocks("Look:\n```\n  a\nb"))
    }

    @Test fun `an indented fence (inside a list) still counts`() {
        assertEquals(listOf(ChatText.Block.Prose("- step"), ChatText.Block.Code("npm test", "sh")), ChatText.blocks("- step\n  ```sh\n  npm test\n  ```"))
    }
}
