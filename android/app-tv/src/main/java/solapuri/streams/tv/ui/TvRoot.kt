package solapuri.streams.tv.ui

import solapuri.streams.core.data.appGraph
import android.net.Uri
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.platform.LocalContext
import solapuri.streams.core.player.Playback
import solapuri.streams.feature.catalog.LocalAppGraph
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import solapuri.streams.core.player.PlayerHooks
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import androidx.tv.material3.Text
import solapuri.streams.core.designsystem.StreamsMotion
import solapuri.streams.core.designsystem.StreamsThemeExtras
import solapuri.streams.feature.catalog.RootState
import solapuri.streams.feature.catalog.RootViewModel
import solapuri.streams.feature.catalog.graphViewModel

private object TvRoutes {
    const val HOME = "browse/{section}"
    fun browse(section: TvSection) = "browse/${section.name}"
    const val ADD = "add"
    const val MOVIE = "movie/{pid}/{id}"
    const val SERIES = "series/{pid}/{id}"
    fun movie(pid: Long, id: String) = "movie/$pid/${Uri.encode(id)}"
    fun series(pid: Long, id: String) = "series/$pid/${Uri.encode(id)}"
}

/** Space kept free at the left and right screen edges on TV (overscan). */
internal val TV_SAFE_INSET = 20.dp

@Composable
fun TvRoot() {
    val root = graphViewModel { RootViewModel(it) }
    val state by root.state.collectAsStateWithLifecycle()
    // Start animation (each opening of the app): it covers the loading, while the last channel opens in the
    // background; the channel then starts full screen as the animation leaves.
    var intro by rememberSaveable { mutableStateOf(solapuri.streams.feature.catalog.BrandIntro.takePending()) }
    val introScope = androidx.compose.runtime.rememberCoroutineScope()
    val lastChannel = remember { IntroChannel() }
    val introContext = LocalContext.current
    Box(Modifier.fillMaxSize()) {
    // TV safe area: many TVs crop 2.5–5% of each edge (overscan), so every screen keeps its content a little in from
    // the left and right edges (the background still fills the screen).
    Box(Modifier.fillMaxSize().background(StreamsThemeExtras.current.surfaces.background).padding(horizontal = TV_SAFE_INSET)) {
        when (val s = state) {
            RootState.Loading -> Text("Loading…", modifier = Modifier.align(Alignment.Center))
            RootState.NoPlaylists -> {
                // A single stream plays without any playlist.
                var single by rememberSaveable { mutableStateOf(false) }
                androidx.activity.compose.BackHandler(enabled = single) { single = false }
                if (single) Box(Modifier.padding(20.dp)) { TvSingleStreamScreen() } else TvOnboardingScreen(firstRun = true, onDone = {}, onCancel = null, onSingleStream = { single = true })
            }
            is RootState.Ready -> {
                val nav = rememberNavController()
                // A section asked for while the main screen is open (it keeps its own section state).
                var sectionRequest by remember { mutableStateOf<TvSection?>(null) }
                // The player's Settings / Multiview / guide buttons open those sections here.
                LaunchedEffect(nav) {
                    PlayerHooks.requests.collect { destination ->
                        val section = when (destination) {
                            PlayerHooks.Destination.SETTINGS -> TvSection.SETTINGS
                            PlayerHooks.Destination.MULTIVIEW -> TvSection.MULTI
                            PlayerHooks.Destination.DOWNLOADS -> TvSection.DOWNLOADS
                            PlayerHooks.Destination.GUIDE, PlayerHooks.Destination.ADD_PLAYLIST -> TvSection.LIVE
                            PlayerHooks.Destination.SERIES -> null
                            PlayerHooks.Destination.SEARCH -> TvSection.SEARCH
                            PlayerHooks.Destination.MOVIES -> TvSection.MOVIES
                            PlayerHooks.Destination.SHOWS -> TvSection.SERIES
                            PlayerHooks.Destination.MYLIST -> TvSection.MYLIST
                            PlayerHooks.Destination.STREAM -> TvSection.STREAM
                        }
                        if (nav.currentDestination?.route != TvRoutes.HOME) nav.popBackStack(TvRoutes.HOME, inclusive = false)
                        if (section != null) sectionRequest = section
                        if (destination == PlayerHooks.Destination.ADD_PLAYLIST) nav.navigate(TvRoutes.ADD)
                        if (destination == PlayerHooks.Destination.SERIES) PlayerHooks.pendingSeries?.let { (pid, id) -> nav.navigate(TvRoutes.series(pid, id)) }
                        PlayerHooks.consumed()
                    }
                }
                // On launch, play the last watched channel full screen (Back then shows the guide).
                // Settings › General › Turn on last channel on app start.
                val context = LocalContext.current
                val graph = LocalAppGraph.current

                LaunchedEffect(s.playlist.id, s.needsFirstSync) {
                    // Every opening of the app (a new main screen), not only the first since the device started.
                    if (solapuri.streams.core.player.LastChannelStart.done || s.needsFirstSync) return@LaunchedEffect
                    solapuri.streams.core.player.LastChannelStart.done = true
                    if (intro) {
                        // The start animation is on screen: open the channel now, show it when the animation ends.
                        lastChannel.job = introScope.launch {
                            val p = solapuri.streams.core.player.LastChannelStart.prepare(context)
                            if (lastChannel.abandoned) p?.release() else lastChannel.prepared = p
                        }
                    } else if (!TvUpdatePrompt.holdChannel(graph)) {
                        solapuri.streams.core.player.LastChannelStart.start(context)
                    }
                }                // Programme reminders set in the guide.
                solapuri.streams.core.player.ReminderPopupHost(onWatch = { request ->
                    if (request.kind == solapuri.streams.core.model.ContentKind.SERIES) nav.navigate(TvRoutes.series(request.playlistId, request.itemId))
                    else Playback.start(context, request)
                })
                // Building the first screen takes a slow stick a moment: it waits for the logo and texts of the start
                // animation to arrive (or for a key that ends it), instead of freezing them half-way.
                var build by remember { mutableStateOf(!intro) }
                LaunchedEffect(Unit) {
                    val skips = solapuri.streams.feature.catalog.BrandIntro.skipRequests
                    val before = skips.value
                    if (!build) kotlinx.coroutines.withTimeoutOrNull(1_000) { skips.first { it != before } }
                    build = true
                }
                if (build) NavHost(
                    navController = nav,
                    // TV opens straight on the guide.
                    startDestination = TvRoutes.HOME,
                    enterTransition = { fadeIn(tween(140, easing = StreamsMotion.Standard)) },
                    exitTransition = { fadeOut(tween(110)) },
                    popEnterTransition = { fadeIn(tween(140, easing = StreamsMotion.Standard)) },
                    popExitTransition = { fadeOut(tween(110)) },
                ) {
                    composable(
                        TvRoutes.HOME,
                        arguments = listOf(navArgument("section") { type = NavType.StringType; defaultValue = TvSection.LIVE.name }),
                    ) { e ->
                        val section = e.arguments?.getString("section")?.let { runCatching { TvSection.valueOf(it) }.getOrNull() } ?: TvSection.LIVE
                        TvHomeScreen(
                            initialSection = section,
                            requestedSection = sectionRequest,
                            onSectionRequestHandled = { sectionRequest = null },
                            state = s,
                            onRefresh = root::refresh,
                            onOpenMovie = { solapuri.streams.feature.catalog.DetailsSeed.movie = it; nav.navigate(TvRoutes.movie(it.playlistId, it.id)) },
                            onOpenSeries = { solapuri.streams.feature.catalog.DetailsSeed.series = it; nav.navigate(TvRoutes.series(it.playlistId, it.id)) },
                            onAddPlaylist = { nav.navigate(TvRoutes.ADD) },
                        )
                    }
                    composable(TvRoutes.ADD) {
                        TvOnboardingScreen(firstRun = false, onDone = { nav.popBackStack() }, onCancel = { nav.popBackStack() })
                    }
                    composable(
                        TvRoutes.MOVIE,
                        arguments = listOf(navArgument("pid") { type = NavType.LongType }, navArgument("id") { type = NavType.StringType }),
                    ) { e ->
                        TvMovieDetailsScreen(e.arguments!!.getLong("pid"), e.arguments!!.getString("id")!!)
                    }
                    composable(
                        TvRoutes.SERIES,
                        arguments = listOf(navArgument("pid") { type = NavType.LongType }, navArgument("id") { type = NavType.StringType }),
                    ) { e ->
                        TvSeriesDetailsScreen(e.arguments!!.getLong("pid"), e.arguments!!.getString("id")!!)
                    }
                }
            }
        }
    }
    if (intro) {
        // Back ends the animation like any other key: it closed the app.
        androidx.activity.compose.BackHandler { solapuri.streams.feature.catalog.BrandIntro.skip() }
        solapuri.streams.feature.catalog.BrandIntro(
            logoRes = solapuri.streams.brand.Brand.logoRes,
            name = solapuri.streams.brand.Brand.DISPLAY_NAME,
            tagline = solapuri.streams.brand.Brand.TAGLINE,
            tv = true,
            onContentGone = {
                // The animation has left: the last channel starts full screen (its stream is already open), and the
                // background stays until the player covers it.
                lastChannel.abandoned = true
                val prepared = lastChannel.prepared
                lastChannel.prepared = null
                val stillOpening = lastChannel.job?.isActive == true
                val leftForWebsite = solapuri.streams.feature.catalog.BrandIntro.leftForWebsite
                solapuri.streams.feature.catalog.BrandIntro.leftForWebsite = false
                when {
                    // An update is offered first (TvUpdateDialog): the channel starts when it is cancelled.
                    TvUpdatePrompt.holdChannel(introContext.appGraph) -> {
                        prepared?.release()
                        lastChannel.job?.cancel()
                        0L
                    }
                    // OK opened the website: the channel starts when the user comes back (TvMainActivity.onRestart).
                    leftForWebsite -> {
                        prepared?.release()
                        lastChannel.job?.cancel()
                        0L
                    }
                    // Something else is already playing full screen (for example a tapped reminder).
                    solapuri.streams.core.player.PlayerHandoff.fullPlayerOpen.value -> {
                        prepared?.release()
                        lastChannel.job?.cancel()
                        0L
                    }
                    prepared != null -> {
                        solapuri.streams.core.player.LastChannelStart.play(introContext, prepared)
                        900L
                    }
                    stillOpening -> {
                        // A slow provider: start it the usual way (the player shows its own progress).
                        lastChannel.job?.cancel()
                        introScope.launch { solapuri.streams.core.player.LastChannelStart.start(introContext) }
                        900L
                    }
                    else -> 0L
                }
            },
            onFinished = { intro = false },
            website = solapuri.streams.brand.Brand.WEBSITE.ifEmpty { null },
            websiteInvite = solapuri.streams.brand.Brand.WEBSITE_INVITE,
        )
    } else {
        // After the start animation: a newer version is offered before anything else (every opening of the app).
        TvUpdateDialog()
    }
    }
}

/** The last channel being opened during the start animation (see [TvRoot]). Main thread only. */
private class IntroChannel {
    var job: kotlinx.coroutines.Job? = null
    var prepared: solapuri.streams.core.player.LastChannelStart.Prepared? = null
    /** The animation has ended: a channel that finishes opening now is closed again. */
    var abandoned = false
}
