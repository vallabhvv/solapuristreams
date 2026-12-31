package solapuri.streams.core.data

import solapuri.streams.core.model.Playlist
import solapuri.streams.source.xtream.HttpUrl
import solapuri.streams.source.xtream.toHttpUrlOrNull

/**
 * The User-Agent the app sends: `TV | Playlist name | Solapuristreams v0.2.0`, from the phone app `Mobile | …`. The
 * playlist's name goes only to that playlist's own server; every other site gets `TV | Solapuristreams v0.2.0`.
 */
object UserAgents {
    /**
     * The playlist whose server [url] is on. Of several accounts on one server: the one whose username is in the
     * address, else the one in use ([activeId]).
     */
    fun playlistFor(url: HttpUrl, playlists: List<Playlist>, activeId: Long?): Playlist? {
        val sameServer = playlists.filter { it.serverUrl?.toHttpUrlOrNull()?.host == url.host }
        return sameServer.firstOrNull { p -> p.username != null && (p.username == url.queryParameter("username") || p.username in url.pathSegments) }
            ?: sameServer.firstOrNull { it.id == activeId }
            ?: sameServer.firstOrNull()
    }

    fun of(device: String, app: String, playlist: Playlist?): String =
        listOf(device, playlist?.name, app).mapNotNull { it?.headerText()?.ifEmpty { null } }.joinToString(" | ")

    /** HTTP headers carry plain ASCII only: accents are dropped, other scripts and control characters left out. */
    private fun String.headerText(): String =
        normalizeNfkd(this).filter { it in ' '..'~' }.trim()
}
