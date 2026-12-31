package solapuri.streams.core.data

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import solapuri.streams.core.database.StreamsDatabase
import solapuri.streams.core.database.createStreamsDatabase
import solapuri.streams.core.data.stalker.StalkerClient
import solapuri.streams.core.data.stalker.StalkerVod
import solapuri.streams.core.model.Playlist
import solapuri.streams.source.xtream.UrlSessionSourceHttp
import solapuri.streams.source.xtream.toHttpUrlOrNull
import solapuri.streams.source.xtream.XtreamClient
import kotlin.concurrent.Volatile

/**
 * The iOS dependency graph: the shared repositories wired as on Android (AppGraph.kt), with the iOS platform
 * pieces (URLSession, Keychain, Application Support files).
 * shortcut: wiring repeated from Android's AppGraph (both implement StreamsGraph); share the wiring if it starts to drift.
 */
class IosAppGraph(private val appName: String) : StreamsGraph {
    override val appScope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    override val database: StreamsDatabase by lazy { createStreamsDatabase() }

    /**
     * What a request to [address] says it comes from: Settings › General / Playlists › User-Agent, or the app's own
     * ([UserAgents]; the playlist's name goes only to its own server).
     */
    fun agentFor(address: String): String {
        val playlist = address.toHttpUrlOrNull()?.let { UserAgents.playlistFor(it, allPlaylists, activePlaylistId) }
        val o = options.options.value
        return ((playlist?.id ?: activePlaylistId)?.let(o::userAgentFor) ?: o.string(Opt.USER_AGENT)).ifBlank { UserAgents.of("Mobile", appName, playlist) }
    }

    private val sourceHttp by lazy { UrlSessionSourceHttp(::agentFor) }
    private val xtream: XtreamClient by lazy { XtreamClient(sourceHttp) }
    private val vault: CredentialVault by lazy { KeychainCredentialVault() }
    private val storeDir by lazy { appSupportDir() + "/datastore" }

    override val settings: SettingsRepository by lazy { SettingsRepository(preferencesStore("$storeDir/settings.preferences_pb")) }
    override val options: OptionsRepository by lazy { OptionsRepository(preferencesStore("$storeDir/options.preferences_pb"), appScope) }
    override val stalker: StalkerClient by lazy { StalkerClient(sourceHttp) }
    private val stalkerVod by lazy { StalkerVod(database, playlists, stalker, appScope) }
    override val playlists: PlaylistRepository by lazy { PlaylistRepository(IosPlaylistFiles(), database, xtream, vault, settings, stalker, options) }
    override val epg: EpgRepository by lazy { EpgRepository(database, playlists, vault, sourceHttp, appScope, options, stalker, xtream) }
    override val sync: SyncManager by lazy { SyncManager(database, playlists, xtream, sourceHttp, appScope, epg, options, stalker, stalkerVod) }
    override val catalog: CatalogRepository by lazy { CatalogRepository(database, playlists, xtream, options, stalkerVod) }
    override val playback: PlaybackRepository by lazy { PlaybackRepository(database, playlists, options, stalker, sourceHttp) }
    override val streamHistory: StreamHistory by lazy { StreamHistory(textStore("stream_history"), vault, options, appScope) }
    override fun textStore(name: String): TextStore = DefaultsTextStore(name)
    override val parental: ParentalRepository by lazy { ParentalRepository(database, settings) }
    override val backup: BackupRepository by lazy { BackupRepository(database, playlists, settings, options) }
    override val catchUp: CatchUpRepository by lazy { CatchUpRepository(catalog, playlists, epg, xtream, parental, stalker) }
    override val reminders: ReminderScheduler by lazy { IosReminders(database) }
    override val media: solapuri.streams.core.data.media.IosMediaDownloads by lazy { solapuri.streams.core.data.media.IosMediaDownloads(database, playback, options, appScope, ::agentFor) }

    /** The playlist in use (for its own User-Agent); kept current from [onAppStart]. */
    @Volatile
    override var activePlaylistId: Long? = null
        private set

    /** Every playlist (whose server a request goes to); kept current from [onAppStart]. */
    @Volatile
    private var allPlaylists: List<Playlist> = emptyList()

    /** Call once when the app starts. */
    fun onAppStart() {
        val online = IosNetwork.online
        offline = { !online.value }
        appScope.launch { playlists.playlists.collect { allPlaylists = it } }
        appScope.launch { playlists.activePlaylist.collect { activePlaylistId = it?.id } }
        media.onAppStart()
        // Parental controls › Don't require PIN after unlocking: lock again after the chosen time.
        appScope.launch {
            parental.unlocked.collectLatest { unlocked ->
                val minutes = options.options.value.pinGrace.minutes
                if (unlocked && minutes != Int.MAX_VALUE) {
                    kotlinx.coroutines.delay(minutes * 60_000L)
                    parental.lock()
                }
            }
        }
    }
}
