package solapuri.streams.core.data

import org.junit.Assert.assertEquals
import org.junit.Test

class PlaylistKeysTest {
    @Test
    fun keysBelongToTheirPlaylist() {
        assertEquals(
            listOf<Long?>(5, 12, 5, 9, null, null, null),
            listOf(
                Opt.P_USER_AGENT + 5, Opt.G_SORT + 12 + "_LIVE", Opt.P_CHANNEL_NAME + 5 + "_123", SyncManager.PORTAL_COUNTS + 9,
                Opt.HISTORY_DAYS, Opt.SHOW_ALL_GROUP, Opt.USER_AGENT,
            ).map(OptionsRepository::playlistOf),
        )
    }

    /** Every option named "per playlist" is recognised (a new one with another kind of name would be left behind). */
    @Test
    fun everyPlaylistOptionIsRecognised() {
        val perPlaylist = Opt::class.java.declaredFields.filter { it.type == String::class.java && (it.name.startsWith("P_") || it.name.startsWith("G_")) }.map { it.get(null) as String }
        assertEquals(perPlaylist.map { 7L }, perPlaylist.map { OptionsRepository.playlistOf(it + 7) })
    }
}