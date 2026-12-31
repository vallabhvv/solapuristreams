package solapuri.streams.core.data

import solapuri.streams.source.xtream.toHttpUrlOrNull
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.Test
import solapuri.streams.core.model.Playlist
import solapuri.streams.core.model.PlaylistType
import solapuri.streams.core.model.StreamFormat

class UserAgentsTest {
    private fun playlist(id: Long, name: String, server: String?, user: String?) =
        Playlist(id, name, PlaylistType.XTREAM, server, user, StreamFormat.TS, 0, null, null, null, null)

    private val home = playlist(1, "Home", "http://tv.example:8080/", "anna")
    private val work = playlist(2, "Work", "http://tv.example:8080/", "ben")
    private val all = listOf(home, work, playlist(3, "File", null, null))

    @Test
    fun nameGoesToThePlaylistsServerOnly() {
        val match = UserAgents.playlistFor("http://tv.example/logo.png".toHttpUrlOrNull()!!, all, activeId = 2)
        assertEquals("TV | Work | App v1", UserAgents.of("TV", "App v1", match))
        val other = UserAgents.playlistFor("http://logos.example/anna/1.png".toHttpUrlOrNull()!!, all, activeId = 1)
        assertNull(other)
        assertEquals("TV | App v1", UserAgents.of("TV", "App v1", other))
    }

    @Test
    fun accountsOnOneServerAreToldApartByTheUsernameInTheAddress() {
        assertEquals(home, UserAgents.playlistFor("http://tv.example:8080/live/anna/x/1.ts".toHttpUrlOrNull()!!, all, activeId = 2))
        assertEquals(work, UserAgents.playlistFor("http://tv.example:8080/player_api.php?username=ben&password=x".toHttpUrlOrNull()!!, all, activeId = 1))
    }

    @Test
    fun onlyPlainTextGoesIntoTheHeader() {
        assertEquals("Mobile | Cafe | App v1", UserAgents.of("Mobile", "App v1", playlist(4, "Café सोलापूर\r\n", "http://a.example/", "anna")))
    }
}
