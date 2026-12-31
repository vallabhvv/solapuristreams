package solapuri.streams.core.data

import android.content.Context
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.collectLatest
import okhttp3.OkHttpClient
import solapuri.streams.core.database.StreamsDatabase
import solapuri.streams.core.database.create
import solapuri.streams.source.xtream.XtreamClient
import java.util.concurrent.TimeUnit

/**
 * Manual dependency graph (one instance per process, owned by the Application).
 * Kept deliberately simple; can be replaced by Hilt later without changing the classes it wires.
 */
class AppGraph(context: Context, private val device: String, private val appName: String, private val updateConfig: solapuri.streams.core.data.update.UpdateConfig) : StreamsGraph {
    val appContext: Context = context.applicationContext

    override val appScope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    override val database: StreamsDatabase by lazy { StreamsDatabase.create(appContext) }

    /** Shared HTTP client (catalogue, images, playback). Sends the app's own User-Agent ([UserAgents]). */
    val httpClient: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(60, TimeUnit.SECONDS)
            .followRedirects(true)
            .followSslRedirects(true)
            // A network interceptor, so each redirect is looked at by itself: another server does not get the playlist's name.
            .addNetworkInterceptor { chain ->
                val request = chain.request()
                if (request.header("User-Agent")?.startsWith("okhttp/") != true) return@addNetworkInterceptor chain.proceed(request) // the caller's own
                val playlist = UserAgents.playlistFor(request.url, allPlaylists, activePlaylistId)
                // Settings › General / Playlists › User-Agent; blank = the app's own.
                val agent = options.options.value.let { o -> (playlist?.id ?: activePlaylistId)?.let(o::userAgentFor) ?: o.string(Opt.USER_AGENT) }
                    .ifBlank { UserAgents.of(device, appName, playlist) }
                chain.proceed(request.newBuilder().header("User-Agent", agent).build())
            }
            .build()
    }

    private val sourceHttp by lazy { solapuri.streams.source.xtream.OkHttpSourceHttp(httpClient) }
    private val xtream: XtreamClient by lazy { XtreamClient(sourceHttp) }
    private val vault: CredentialVault by lazy { KeystoreCredentialVault() }

    override val settings: SettingsRepository by lazy { SettingsRepository(appContext) }

    /** The user's settings (Settings screens); [OptionsRepository.options] is always current. */
    override val options: OptionsRepository by lazy { OptionsRepository(appContext, appScope) }
    /** Stalker / Ministra portals (portal address + MAC). */
    override val stalker: solapuri.streams.core.data.stalker.StalkerClient by lazy {
        solapuri.streams.core.data.stalker.StalkerClient(httpClient).also {
            if (appContext.applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE != 0) it.debugLog = { text -> android.util.Log.i("StreamsStalker", text) }
        }
    }
    private val stalkerVod by lazy { solapuri.streams.core.data.stalker.StalkerVod(database, playlists, stalker, appScope) }
    override val playlists: PlaylistRepository by lazy { PlaylistRepository(AndroidPlaylistFiles(appContext), database, xtream, vault, settings, stalker, options) }
    override val epg: EpgRepository by lazy { EpgRepository(database, playlists, vault, sourceHttp, appScope, options, stalker, xtream) }
    override val sync: SyncManager by lazy { SyncManager(database, playlists, xtream, sourceHttp, appScope, epg, options, stalker, stalkerVod) }
    override val catalog: CatalogRepository by lazy { CatalogRepository(database, playlists, xtream, options, stalkerVod) }
    override val playback: PlaybackRepository by lazy { PlaybackRepository(database, playlists, options, stalker, sourceHttp) }
    override val streamHistory: StreamHistory by lazy { StreamHistory(textStore("stream_history"), vault, options, appScope) }
    override fun textStore(name: String): TextStore = PrefsTextStore(appContext, name)
    override val parental: ParentalRepository by lazy { ParentalRepository(database, settings) }
    override val backup: BackupRepository by lazy { BackupRepository(database, playlists, settings, options) }
    override val catchUp: CatchUpRepository by lazy { CatchUpRepository(catalog, playlists, epg, xtream, parental, stalker) }
    val updater: solapuri.streams.core.data.update.AppUpdater by lazy {
        solapuri.streams.core.data.update.AppUpdater(appContext, httpClient, appScope, updateConfig)
    }

    /** Programme reminders set in the TV guide. */
    override val reminders: ReminderRepository by lazy { ReminderRepository(appContext, database) }

    /** True while one of the app's screens is on screen (reminder pop-ups instead of notifications). */
    val appVisible = kotlinx.coroutines.flow.MutableStateFlow(false)

    /** Downloads (movies, episodes, catch-up) and live recordings, saved to Download/Solapuri. */
    override val media: solapuri.streams.core.data.media.MediaJobs by lazy {
        solapuri.streams.core.data.media.MediaJobs(appContext, database, playback, httpClient, appScope)
    }

    /** The playlist in use (for its own User-Agent); kept current from [onAppStart]. */
    @Volatile
    override var activePlaylistId: Long? = null
        private set

    /** Every playlist (whose server a request goes to); kept current from [onAppStart]. */
    @Volatile
    private var allPlaylists: List<solapuri.streams.core.model.Playlist> = emptyList()

    private var wasVisible = false

    /** Call once from Application.onCreate. */
    fun onAppStart() {
        offline = appContext::isOffline
        appScope.launch { playlists.activePlaylist.collect { activePlaylistId = it?.id } }
        appScope.launch { playlists.playlists.collect { allPlaylists = it } }
        AutoStart.register(appContext, this)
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
        media.onAppStart()
        GuideRefreshWorker.schedule(appContext)
        // Installed for the first time: compiled once the user leaves the app (updates: UpdatedReceiver).
        appScope.launch {
            appVisible.collectLatest { visible ->
                if (visible) wasVisible = true
                if (!visible && wasVisible) {
                    kotlinx.coroutines.delay(3_000)
                    SelfCompile.runIfDue(appContext)
                }
            }
        }
        updater.checkIfDue() // direct builds: look for a new version (at most every 6 hours)
        (appContext as? android.app.Application)?.registerActivityLifecycleCallbacks(AppVisibilityTracker(parental, appVisible))
    }
}

/** Implemented by the Application so activities and library code can reach the graph. */
interface AppGraphOwner {
    val graph: AppGraph
}

val Context.appGraph: AppGraph
    get() = (applicationContext as AppGraphOwner).graph
