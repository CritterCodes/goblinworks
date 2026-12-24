package dev.crittercodes.goblinworks.voice.core

import org.junit.Assert.assertEquals
import org.junit.Test

class KeepTest {
    @Test fun `a file's type comes from its extension, any case, and an unknown one is octet-stream`() {
        assertEquals("image/jpeg", Keep.mimeOf("clip.JPG"))
        assertEquals("image/png", Keep.mimeOf("a.png"))
        assertEquals("video/mp4", Keep.mimeOf("ride.mp4"))
        assertEquals("video/quicktime", Keep.mimeOf("ride.mov"))
        assertEquals("audio/mpeg", Keep.mimeOf("song.mp3"))
        assertEquals("application/pdf", Keep.mimeOf("plan.pdf"))
        assertEquals("text/markdown", Keep.mimeOf("NOTES.md"))
        assertEquals("application/octet-stream", Keep.mimeOf("thing.xyz"))
        assertEquals("application/octet-stream", Keep.mimeOf("README"))
    }

    @Test fun `pictures go to Pictures, videos to Movies, everything else to Downloads`() {
        assertEquals(Keep.Place.Pictures, Keep.placeFor("image/gif"))
        assertEquals(Keep.Place.Movies, Keep.placeFor("video/webm"))
        assertEquals(Keep.Place.Downloads, Keep.placeFor("audio/mpeg"))
        assertEquals(Keep.Place.Downloads, Keep.placeFor("application/pdf"))
        assertEquals(Keep.Place.Downloads, Keep.placeFor("application/octet-stream"))
    }

    @Test fun `the words he sees name the folder`() {
        assertEquals("Saved to Pictures", Keep.savedWords(Keep.Place.Pictures))
        assertEquals("Saved to Movies", Keep.savedWords(Keep.Place.Movies))
        assertEquals("Saved to Downloads", Keep.savedWords(Keep.Place.Downloads))
    }

    @Test fun `a saved name is a plain file name - no folders, no control characters, never empty`() {
        assertEquals("photo.jpg", Keep.safeName("photo.jpg"))
        assertEquals("a_b.txt", Keep.safeName("a/b.txt"))
        assertEquals("evil.sh", Keep.safeName("../evil.sh".substringAfterLast('/')))
        assertEquals("x_y.md", Keep.safeName("x\u0000y.md"))
        assertEquals("file", Keep.safeName(""))
        assertEquals("file", Keep.safeName(" . "))
        assertEquals("file", Keep.safeName(".."))
        assertEquals(120, Keep.safeName("a".repeat(300) + ".png").length)
        assertEquals(true, Keep.safeName("a".repeat(300) + ".png").endsWith(".png"))
    }
}
