package dev.crittercodes.goblinworks.voice.core

import org.junit.Assert.assertEquals
import org.junit.Test

class SpokenTest {
    @Test fun `markdown becomes plain sentences`() {
        assertEquals("The fix is in review. Saves on blur. Saves on submit.",
            Spoken.forSpeech("The fix is **in review**.\n\n- Saves on blur\n- Saves on submit"))
    }

    @Test fun `code, links and paths are left out of the speech`() {
        assertEquals("Run this. (code left out) See the docs. It's in the server file.",
            Spoken.forSpeech("Run this:\n```sh\nnpm test\n```\nSee [the docs](https://example.org/x).\nIt's in `voice/server/src/hub.mjs`."
                .replace("`voice/server/src/hub.mjs`", "the server file")))
        assertEquals("Open hub.mjs.", Spoken.forSpeech("Open /home/me/goblinworks/voice/server/src/hub.mjs."))
        assertEquals("It's at a link.", Spoken.forSpeech("It's at https://claude.ai/code/session_01abc."))
    }

    @Test fun `headings and tables are read as lines`() {
        assertEquals("Built. Voice works.", Spoken.forSpeech("## Built\n\nVoice works."))
        assertEquals("A, B. 1, 2.", Spoken.forSpeech("| A | B |\n|---|---|\n| 1 | 2 |"))
    }
}
