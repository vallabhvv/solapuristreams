package solapuri.streams.core.player

import org.junit.Assert.assertEquals
import org.junit.Test

class PlayerMenuTest {
    @Test
    fun everyButtonSettingsCanHideIsAButtonOfThePlayer() {
        // The labels the player's buttons have (see phoneLiveActions, optionActions and TvPlayerActionRail).
        val labels = listOf(
            "Guide", "Recent", "Multiview", "Picture-in-picture", "Record", "Download", "Catch-up", "Lock", "Video", "Audio",
            "Audio delay", "Subtitles", "Display mode", "Speed", "Sleep timer", "Favourite", "Channel options",
        )
        assertEquals(PlayerMenuButtons.map { it.first }.toSet(), labels.map(::menuIdOf).toSet())
    }
}