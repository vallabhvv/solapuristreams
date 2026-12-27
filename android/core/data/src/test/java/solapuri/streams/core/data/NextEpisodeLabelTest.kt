package solapuri.streams.core.data

import org.junit.Assert.assertEquals
import org.junit.Test
import solapuri.streams.core.model.ContentKind
import solapuri.streams.core.model.PlaybackRequest

class NextEpisodeLabelTest {
    @Test
    fun formatsSameSeasonAndCrossSeasonLabels() {
        val req = PlaybackRequest(1L, ContentKind.EPISODE, "ep3", "show1")
        assertEquals(
            "Next episode - 3",
            PlaybackRepository.NextEpisode(req, season = 1, number = 3, crossSeason = false).label,
        )
        assertEquals(
            "Next S2: ep1",
            PlaybackRepository.NextEpisode(req, season = 2, number = 1, crossSeason = true).label,
        )
    }
}
