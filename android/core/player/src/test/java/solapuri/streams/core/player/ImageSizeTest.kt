package solapuri.streams.core.player

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Posters are downloaded in the size they are shown. */
class ImageSizeTest {
    @Test
    fun largerTmdbPicturesAreAskedForSmaller() {
        assertEquals("https://image.tmdb.org/t/p/w342/a.jpg", StreamsImages.tmdbSized("https://image.tmdb.org/t/p/w600_and_h900_bestv2/a.jpg", 341))
        assertEquals("https://image.tmdb.org/t/p/w185/a.jpg", StreamsImages.tmdbSized("https://image.tmdb.org/t/p/original/a.jpg", 180))
    }

    @Test
    fun othersStayAsTheyAre() {
        assertNull(StreamsImages.tmdbSized("https://image.tmdb.org/t/p/w185/a.jpg", 341)) // already smaller
        assertNull(StreamsImages.tmdbSized("https://image.tmdb.org/t/p/original/a.jpg", 1920)) // full screen
        assertNull(StreamsImages.tmdbSized("http://provider.example/images/a.jpg", 341))
    }
}