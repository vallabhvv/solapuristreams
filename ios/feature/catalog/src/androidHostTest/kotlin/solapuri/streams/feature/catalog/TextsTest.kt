package solapuri.streams.feature.catalog

import org.junit.Assert.assertEquals
import org.junit.Test
import solapuri.streams.core.model.SyncCounts
import solapuri.streams.core.model.SyncState

class TextsTest {

    @Test
    fun syncDoneUsesSingularAndPlural() {
        assertEquals("Updated: 2 channels, 1 movie, 1 series", Texts.sync(SyncState.Done(SyncCounts(2, 1, 1), 0)).replace(' ', ' '))
        assertEquals("1 channel", Texts.plural(1, "channel"))
        assertEquals("0 movies", Texts.plural(0, "movie"))
    }

    @Test
    fun syncDoneSaysWhenStalkerTitlesStillLoad() {
        val text = Texts.sync(SyncState.Done(SyncCounts(2, 1, 1), 0, loadingMore = true))
        assertEquals(true, text.endsWith("series. Movies and series are still loading. You can watch meanwhile."))
    }

    @Test
    fun downloadProgressShowsPercentSizeAndSpeed() {
        val mb = 1L shl 20
        assertEquals("45% · 450 MB / 1000 MB · 2.5 MB/s", Texts.downloadProgress(450 * mb, 1000 * mb, 5 * mb / 2).replace(',', '.'))
        assertEquals("12 MB", Texts.downloadProgress(12 * mb, null, null))
        assertEquals("0% · 0 KB / 100 MB · 512 KB/s", Texts.downloadProgress(0, 100 * mb, 512 * 1024))
    }

    @Test
    fun durationAndRating() {
        assertEquals("1h 40m", Texts.duration(6000))
        assertEquals("9m", Texts.duration(540))
        assertEquals(null, Texts.duration(0))
        assertEquals("★ 7.5", Texts.rating(7.5))
        assertEquals(null, Texts.rating(0.0))
    }

    @Test
    fun initialsSkipPunctuation() {
        assertEquals("C1", Texts.initials("Class (1983)"))
        assertEquals("M", Texts.initials("#MenToo"))
        assertEquals("BB", Texts.initials("Big Buck Bunny"))
        assertEquals("PB", Texts.initials("PB | BINGE TV"))
        assertEquals("•", Texts.initials("  ()  "))
    }
}
