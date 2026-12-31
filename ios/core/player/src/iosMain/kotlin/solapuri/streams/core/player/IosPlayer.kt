package solapuri.streams.core.player

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.UIKitView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import platform.UIKit.UIApplication
import platform.UIKit.UIScreen
import platform.Foundation.dateWithTimeIntervalSince1970
import solapuri.streams.core.data.IosNetwork
import solapuri.streams.core.data.Opt
import solapuri.streams.core.data.PlaybackRepository
import solapuri.streams.core.data.StreamsGraph
import solapuri.streams.core.data.media.MediaKind
import solapuri.streams.core.data.noInternet
import solapuri.streams.core.data.nowMs
import solapuri.streams.core.data.userMessage
import solapuri.streams.core.data.withArchiveSlots
import solapuri.streams.core.model.CategoryIds
import solapuri.streams.core.model.Channel
import solapuri.streams.core.model.ContentKind
import solapuri.streams.core.model.PlayableItem
import solapuri.streams.core.model.PlaybackRequest
import solapuri.streams.core.model.Programme
import solapuri.streams.core.model.StreamAddress
import solapuri.streams.core.model.canCatchUp
import kotlin.math.roundToInt

/** The full-screen iOS player: the engine's picture with the shared overlay on top. */
@Composable
fun IosPlayerScreen(graph: StreamsGraph, request: PlaybackRequest, onClose: () -> Unit) {
    val player = remember { IosPlayer(graph, request, onClose).also { it.start() } }
    DisposableEffect(player) {
        UIApplication.sharedApplication.idleTimerDisabled = true
        onDispose {
            UIApplication.sharedApplication.idleTimerDisabled = false
            player.release()
        }
    }
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { player.leaveScreen() }
    LifecycleEventEffect(Lifecycle.Event.ON_START) { player.returnToScreen() }
    CompositionLocalProvider(LocalPlayerGraph provides graph) {
        Box(Modifier.fillMaxSize().background(Color.Black)) {
            EngineView(player.engine, Modifier.fillMaxSize())
            PlayerOverlay(player.ui, player, castButton = { AirPlayButton() })
        }
    }
}

/** AirPlay: the system route picker (Apple TV, AirPlay speakers), in place of Android's Cast button. */
@OptIn(kotlinx.cinterop.ExperimentalForeignApi::class, androidx.compose.ui.ExperimentalComposeUiApi::class)
@Composable
private fun AirPlayButton() = UIKitView(
    factory = {
        platform.AVKit.AVRoutePickerView().apply {
            tintColor = platform.UIKit.UIColor.whiteColor
            prioritizesVideoDevices = true
        }
    },
    modifier = Modifier.size(40.dp),
    properties = androidx.compose.ui.viewinterop.UIKitInteropProperties(placedAsOverlay = true),
)

/** Display modes, as on Android; VlcEngine.swift draws them. */
internal class AspectMode(val id: String, val label: String, val detail: String)

internal val AspectModes = listOf(
    AspectMode("normal", "Normal", "Whole picture, original shape"),
    AspectMode("full", "Full", "Fills the screen, picture stretched"),
    AspectMode("zoom", "Zoom", "Fills the screen, edges cut off"),
    AspectMode("zoom235", "Zoom - 2.35:1", "Removes the black bars of wide films"),
    AspectMode("reduced", "Reduced", "Slightly smaller, for screens that cut the edges"),
    AspectMode("r43", "4:3", "Picture shown in a 4:3 frame"),
    AspectMode("r169", "16:9", "Picture shown in a 16:9 frame"),
    AspectMode("r235", "2.35:1", "Picture shown in a 2.35:1 frame"),
)

/**
 * The iOS player: fills the shared overlay ([PlayerUiState]) and carries out its [PlayerActions] on [VideoEngine].
 * It follows Android's PlayerActivity (kept separate on purpose, so the Android player stays untouched): spinner only
 * when slow (2.5 s on open, 1 s on a stall), the old picture kept until the new first frame, resume positions saved,
 * a running stream taken over from and given back to the page underneath ([EngineHandoff]).
 * shortcut: no picture-in-picture (MobileVLCKit 3 has none); the overlay hides that button (canPip = false).
 */
class IosPlayer(
    private val graph: StreamsGraph,
    private val first: PlaybackRequest,
    private val onClose: () -> Unit,
) : PlayerActions, VideoEngineListener {
    internal val ui = PlayerUiState().apply {
        isTv = false
        canPip = false
    }
    private val running = EngineHandoff.take(first)
    internal val engine: VideoEngine = running?.engine ?: VideoEngines.create()
    private val scope = MainScope()
    private var request: PlaybackRequest? = null
    private var item: PlayableItem? = null
    private var loading: Job? = null
    private var zap: Job? = null
    private var slow: Job? = null
    private var sleep: Job? = null
    private var guide: Job? = null
    private var favourite: Job? = null
    private var noPicture: Job? = null
    private var retrying: Job? = null
    private var retries = 0
    private var pictureShown = false
    private var released = false
    /** The engine now belongs to another page. */
    private var handedOver = false
    private var lastSaveMs = 0L
    private var lastPosition = 0L
    private var resolutionNumbers = false
    private var aspect = AspectModes.first()

    fun start() {
        engine.setMuted(false)
        engine.setListener(this)
        scope.launch { graph.options.options.collect(::applySettings) }
        if (running != null) adopt(running) else open(first)
        scope.launch {
            graph.media.recordingChannels.collect { ids ->
                recordingIds = ids
                val r = request
                ui.recording = r?.kind == ContentKind.LIVE && r.itemId in ids
            }
        }
        scope.launch {
            // The internet is back: go on by itself.
            IosNetwork.online.drop(1).collect { online -> if (online && !released && !pictureShown && item != null) reopen() }
        }
        scope.launch {
            while (true) {
                tick()
                delay(500)
            }
        }
    }

    /** Settings that change the player's look and behaviour (also while Settings is open beside the picture). */
    private fun applySettings(o: solapuri.streams.core.data.AppOptions) {
        ui.skipMs = o.skipSeconds * 1000L
        ui.panelsTimeoutSec = o.int(Opt.PANELS_TIMEOUT)
        // VLC chooses the quality itself: there is no list to choose from.
        ui.menuHidden = o.menuHidden + "video"
        ui.infoClock = o.bool(Opt.INFO_CLOCK)
        ui.infoMedia = o.bool(Opt.INFO_MEDIA)
        ui.infoNext = o.bool(Opt.INFO_DESCRIPTION)
        ui.cornerClock = o.string(Opt.CLOCK)
        ui.blackOnSwitch = o.bool(Opt.BLACK_ON_SWITCH)
        ui.listPrograms = o.bool(Opt.LIST_PROGRAMS)
        ui.infoGroup = o.bool(Opt.INFO_GROUP)
        ui.infoCard = o.bool(Opt.INFO_CARD)
        ui.listStay = o.bool(Opt.LIST_STAY)
        ui.programText = o.bool(Opt.INFO_PROGRAM_TEXT)
        ui.programTextOnSwitchOnly = o.bool(Opt.INFO_TEXT_ON_SWITCH_ONLY)
        ui.showNextPromptPref = o.bool(Opt.AUTOPLAY_NEXT)
        resolutionNumbers = o.bool(Opt.INFO_RESOLUTION)
        showBadges()
    }

    fun release() {
        if (released) return
        released = true
        saveProgress()
        if (!handedOver) {
            engine.setListener(null)
            engine.stop()
        }
        scope.cancel()
    }

    private var left = false

    /** The app went out of sight: live streams end (iOS stops the app anyway), videos pause. */
    fun leaveScreen() {
        if (released || handedOver) return
        left = true
        saveProgress()
        if (item?.isLive == true) engine.stop() else engine.pause()
    }

    fun returnToScreen() {
        if (!left || released) return
        left = false
        if (item?.isLive == true) reopen() else engine.play()
    }

    // --- Opening -----------------------------------------------------------------------------------

    /** A stream that already plays (preview, Multiview): only the overlay has to be filled. */
    private fun adopt(running: EngineHandoff.Parked) {
        request = running.item.request
        item = running.item
        describe(running.item)
        ui.channel = running.channel
        ui.awaitingPicture = false
        pictureShown = true
        restoreAspect(running.item.request)
        ui.tracks++
        scope.launch { opened(running.item) }
    }

    private fun open(next: PlaybackRequest) {
        // A seek inside the open catch-up keeps its programme; anything else starts afresh.
        val restart = catchupRestart && next.kind == ContentKind.CATCHUP && next.itemId == catchup?.itemId
        catchupRestart = false
        seeking?.cancel()
        pendingSeek = null
        saveProgress()
        listOf(loading, zap, noPicture, retrying).forEach { it?.cancel() }
        request = next
        item = null
        retries = 0
        lastPosition = 0
        pictureShown = false
        chosenAudio = null
        chosenSubtitle = null
        ui.recording = next.kind == ContentKind.LIVE && next.itemId in recordingIds
        ui.ended = false
        ui.awaitingPicture = true
        ui.message = null
        ui.badges = emptyList()
        whenSlow(2_500)
        loading = scope.launch {
            val playable = try {
                graph.playback.resolve(next)
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                fail(e.userMessage())
                return@launch
            }
            when {
                next.kind != ContentKind.CATCHUP -> catchup = null
                restart -> catchupOffset = (next.startMs ?: catchupStart) - catchupStart
                else -> {
                    catchup = next
                    catchupStart = next.startMs ?: 0L
                    catchupEnd = next.endMs ?: 0L
                    catchupOffset = 0L
                }
            }
            item = playable
            describe(playable)
            unplayable(playable)?.let { reason ->
                engine.stop()
                fail(reason)
                return@launch
            }
            restoreAspect(next)
            engine.open(playable, graph.options.options.value, playable.resumePositionMs)
            watchForNoPicture(playable)
            opened(playable, restart)
        }
    }

    /** What the overlay shows and offers for [playable]. */
    private fun describe(playable: PlayableItem) {
        val r = playable.request
        val saveable = StreamAddress.saveable(playable.drm, playable.mimeTypeHint)
        ui.title = playable.title
        ui.subtitle = playable.subtitle
        ui.isLive = playable.isLive
        ui.single = r.kind == ContentKind.STREAM
        ui.canFavourite = r.kind != ContentKind.STREAM && r.kind != ContentKind.LOCAL
        ui.catchup = r.kind == ContentKind.CATCHUP
        ui.downloadable = saveable && (r.kind == ContentKind.MOVIE || r.kind == ContentKind.EPISODE || r.kind == ContentKind.CATCHUP)
        ui.recordable = saveable && r.kind == ContentKind.LIVE
        if (r.kind != ContentKind.LIVE && r.kind != ContentKind.CATCHUP) {
            ui.channel = null
            ui.catchupAvailable = false
        }
        favourite?.cancel()
        if (ui.canFavourite) favourite = scope.launch { graph.catalog.isFavorite(r.playlistId, r.kind, r.itemId).collect { ui.favourite = it } }
    }

    private suspend fun opened(playable: PlayableItem, restart: Boolean = false) {
        val r = playable.request
        ui.hasNext = false
        ui.nextEpisodeLabel = null
        connectionLimit = graph.playlists.get(r.playlistId)?.maxConnections
        when (r.kind) {
            ContentKind.LIVE -> onLive(r, playable)
            ContentKind.CATCHUP -> {
                if (ui.channel?.id != r.itemId) (ui.channels.firstOrNull { it.id == r.itemId } ?: graph.catalog.channel(r.playlistId, r.itemId))?.let {
                    ui.channel = it
                    loadArchive(it)
                }
                if (!restart) ui.pill = "Catch-up · ${r.titleHint ?: playable.title}" + (r.startMs?.let { " · ${dayLabel(it)}, ${clock(it)}" } ?: "")
            }
            ContentKind.EPISODE -> {
                upNext = r.contextId?.let { graph.playback.followingEpisodes(r.playlistId, it, r.itemId) }.orEmpty()
                ui.nextEpisodeLabel = upNext.firstOrNull()?.label
                ui.hasNext = upNext.isNotEmpty()
                resumeText(playable)
            }
            else -> resumeText(playable)
        }
    }

    private var upNext: List<PlaybackRepository.NextEpisode> = emptyList()

    private fun resumeText(playable: PlayableItem) {
        if (playable.resumePositionMs > 0) ui.pill = "Resumed at ${formatPlayTime(playable.resumePositionMs)}"
    }

    private suspend fun onLive(r: PlaybackRequest, playable: PlayableItem) {
        if (ui.channels.none { it.id == r.itemId && it.playlistId == r.playlistId }) {
            val here = graph.catalog.channel(r.playlistId, r.itemId)
            ui.channel = here
            // Opened from Favourites: zapping stays in Favourites; otherwise the channel's own group.
            val group = r.contextId?.takeIf { (it == CategoryIds.FAVORITES || it == here?.categoryId) && ui.channels.isEmpty() } ?: here?.categoryId ?: CategoryIds.ALL
            ui.channels = graph.catalog.guideChannels(r.playlistId, group, graph.parental.includeLocked.first(), limit = 100_000)
            ui.groupId = group
            labelGroup(r.playlistId, group)
            guide?.cancel()
            guide = scope.launch { graph.epg.nowPlaying(r.playlistId).collect { ui.nowPlaying = it } }
        }
        val o = graph.options.options.value
        // "Recently watched" channels and the Recent list, each after its delay (Settings › Appearance › Player › History).
        scope.launch {
            delay(o.int(Opt.HISTORY_DELAY) * 1_000L)
            if (item === playable) runCatching { graph.playback.saveProgress(playable, 0, 0) }
        }
        val channel = ui.channels.firstOrNull { it.id == r.itemId } ?: graph.catalog.channel(r.playlistId, r.itemId) ?: return
        ui.channel = channel
        scope.launch {
            delay(o.int(Opt.RECENT_DELAY) * 1_000L)
            if (item === playable) ui.recent = (listOf(channel) + ui.recent.filter { it.id != channel.id }).take(o.int(Opt.RECENT_COUNT).coerceAtLeast(1))
        }
        loadArchive(channel)
        ui.switchedAt = nowMs()
        if (ui.overlay == Overlay.NONE && o.bool(Opt.INFO_ON_SWITCH)) ui.show(Overlay.INFO)
        val key = channel.epgChannelId ?: return
        // Portals that send the guide per channel: this channel and its neighbours in the strip.
        runCatching { graph.epg.ensureChannels(r.playlistId, listOf(key)) }
        val at = ui.channels.indexOfFirst { it.id == channel.id }
        if (at >= 0) graph.epg.requestChannels(r.playlistId, ui.channels.subList((at - 6).coerceAtLeast(0), (at + 7).coerceAtMost(ui.channels.size)).mapNotNull { it.epgChannelId })
        val now = nowMs()
        val programmes = runCatching { graph.epg.schedule(r.playlistId, key, now - 3 * 3_600_000L, now + 8 * 3_600_000L) }.getOrDefault(emptyList())
        if (item === playable) {
            ui.programmes = programmes
            programmes.firstOrNull { it.isOnAt(now) }?.let { ui.subtitle = it.title }
        }
    }

    /** "Playlist · Group" in the info panel. */
    private suspend fun labelGroup(playlistId: Long, groupId: String) {
        val playlist = runCatching { graph.playlists.get(playlistId)?.name }.getOrNull()
        val group = when (groupId) {
            CategoryIds.ALL -> "All channels"
            CategoryIds.FAVORITES -> "Favourites"
            else -> runCatching { graph.catalog.allCategories(playlistId, ContentKind.LIVE).first().firstOrNull { it.id == groupId }?.name }.getOrNull()
        }
        ui.groupLabel = listOfNotNull(playlist, group).joinToString("  ·  ")
    }

    // --- Progress and messages ---------------------------------------------------------------------

    private fun tick() {
        val length = catchupLength()
        val position = engine.positionMs()
        if (pictureShown && position > 0) lastPosition = position
        if (pendingSeek == null) ui.positionMs = if (length > 0) (catchupOffset + position).coerceAtMost(length) else position
        ui.durationMs = if (length > 0) length else engine.durationMs()
        ui.playing = engine.isPlaying()
        if (nowMs() - lastSaveMs > 10_000) saveProgress()
        if (ui.overlay != Overlay.NONE || ui.badges.isEmpty()) showBadges()
    }

    private fun saveProgress() {
        val playing = item ?: return
        lastSaveMs = nowMs()
        if (playing.isLive || !pictureShown) return
        val position = engine.positionMs().takeIf { it > 0 } ?: lastPosition
        val duration = engine.durationMs()
        if (position <= 0) return
        graph.appScope.launch { runCatching { graph.playback.saveProgress(playing, position, duration) } }
    }

    private fun showBadges() {
        if (!pictureShown) return
        val i = engine.info()
        if (i.height <= 0 && i.audioCodec.isEmpty()) return
        ui.badges = listOfNotNull(
            when {
                i.height <= 0 -> null
                resolutionNumbers -> "${i.width}x${i.height}"
                i.height >= 2160 || i.width >= 3840 -> "4K"
                else -> "${i.height}p"
            },
            i.fps.takeIf { it > 0 }?.let { "${it.roundToInt()} fps" },
            when { i.channels > 6 -> "7.1"; i.channels > 2 -> "5.1"; i.channels == 2 -> "Stereo"; i.channels == 1 -> "Mono"; else -> null },
        )
    }

    /** The spinner only shows when the picture is slow to come. */
    private fun whenSlow(afterMs: Long) {
        slow?.cancel()
        slow = scope.launch {
            delay(afterMs)
            ui.buffering = true
        }
    }

    private fun settled() {
        slow?.cancel()
        ui.buffering = false
    }

    /** A channel that connects but sends nothing: say so after a while, like a set-top box. */
    private fun watchForNoPicture(playable: PlayableItem) {
        noPicture?.cancel()
        noPicture = scope.launch {
            delay(if (playable.isLive) 15_000L else if (playable.fallbackUrl != null) 12_000L else 20_000L)
            if (pictureShown || item !== playable) return@launch
            if (playOtherAddress()) return@launch
            fail(
                noInternet() ?: when {
                    playable.isLive -> "No signal: this channel isn't sending a picture right now. It may be off air at the provider."
                    playable.request.kind == ContentKind.CATCHUP -> "This catch-up recording isn't starting. The provider may not have it, or catch-up may not work for this channel."
                    else -> "This video isn't starting. The provider isn't sending it right now."
                },
            )
        }
    }

    /** Catch-up: the provider may use the other address format; it is tried once. */
    private fun playOtherAddress(): Boolean {
        val current = item ?: return false
        val other = current.copy(url = current.fallbackUrl ?: return false, fallbackUrl = null)
        item = other
        engine.open(other, graph.options.options.value)
        watchForNoPicture(other)
        return true
    }

    private fun fail(text: String) {
        settled()
        noPicture?.cancel()
        ui.awaitingPicture = false
        ui.message = PlayerMessage(text, listOf("Retry" to { ui.message = null; request?.let(::open); Unit }, "Close" to { close() }))
    }

    /** The same stream again: live now, a video from where it was. */
    private fun reopen() {
        val current = item ?: return request?.let(::open) ?: Unit
        ui.message = null
        ui.awaitingPicture = true
        pictureShown = false
        whenSlow(1_000)
        engine.open(current, graph.options.options.value, if (current.isLive) 0L else lastPosition)
        watchForNoPicture(current)
    }

    /** The stream broke: a few tries by itself before it says so. */
    private fun broken() {
        val current = item ?: return
        if (!pictureShown && playOtherAddress()) return
        if (retries >= MAX_RETRIES || (!pictureShown && retries == 0 && !current.isLive)) {
            pictureShown = false
            fail(noInternet() ?: "The stream could not be played. The provider may not be sending it right now.")
            return
        }
        retries++
        settled()
        ui.message = PlayerMessage("Reconnecting… ($retries/$MAX_RETRIES)" + if (noInternet() != null) "\nNo internet at the moment." else "", emptyList())
        retrying?.cancel()
        retrying = scope.launch {
            delay(1_500L * retries)
            reopen()
        }
    }

    // --- VideoEngineListener ---------------------------------------------------------------------

    override fun onOpening() {
        if (!pictureShown) ui.awaitingPicture = true
    }

    override fun onBuffering(buffering: Boolean) {
        if (buffering) {
            if (slow?.isActive != true && !ui.buffering) whenSlow(1_000)
        } else if (pictureShown) {
            settled()
        }
    }

    override fun onPlaying(playing: Boolean) {
        ui.playing = playing
        if (playing && pictureShown) settled()
    }

    override fun onFirstFrame() {
        pictureShown = true
        noPicture?.cancel()
        ui.awaitingPicture = false
        ui.message = null
        settled()
        if (ui.speed != 1f && item?.isLive == false) engine.setRate(ui.speed)
        if (ui.audioDelayMs != 0) engine.setAudioDelayMs(ui.audioDelayMs)
        engine.setAspect(aspect.id)
        onTracks()
        showBadges()
        // Playing for a while: the next break gets all its tries again.
        val shown = item
        scope.launch { delay(20_000); if (item === shown && pictureShown) retries = 0 }
    }

    override fun onTracks() {
        ui.tracks++
        engine.audioTracks().let { names -> ui.audioLabel = names.getOrNull(chosenAudio ?: engine.currentAudio()) ?: "Default" }
        engine.subtitleTracks().let { names -> ui.subtitleLabel = names.getOrNull(chosenSubtitle ?: engine.currentSubtitle()) ?: "Off" }
    }

    override fun onEnded() {
        val length = engine.durationMs()
        // A live stream has no end, and a video that stops well before its end was cut off.
        if (item?.isLive == true || (length > 0 && lastPosition < length - 20_000 && item?.request?.kind != ContentKind.CATCHUP)) return broken()
        ui.playing = false
        ui.ended = true
        saveProgress()
    }

    override fun onError(message: String) = broken()

    // --- PlayerActions ---------------------------------------------------------------------------

    override fun close() {
        if (released) return
        markReturn()
        when (PlayerHooks.caller) {
            // Nobody takes the stream there: it ends with the player.
            PlayerHooks.Caller.SEARCH, PlayerHooks.Caller.GUIDE -> Unit
            PlayerHooks.Caller.MULTIVIEW -> handOver()
            null -> if (item?.isLive == true) handOver()
        }
        PlayerHooks.caller = null
        release()
        onClose()
    }

    /** The running stream for the page that takes it next; null when nothing plays. */
    private fun give(): EngineHandoff.Parked? {
        val playing = item?.takeIf { pictureShown && ui.message == null } ?: return null
        handedOver = true
        engine.setAspect(AspectModes.first().id)
        return EngineHandoff.Parked(engine, playing, ui.channel)
    }

    private fun handOver() {
        give()?.let(EngineHandoff::park)
    }

    /** Back / close on a live channel: Live TV opens its group and highlights it (as Android's player). */
    private fun markReturn() {
        val channel = ui.channel ?: return
        if (item?.isLive != true || PlayerHooks.caller != null) return
        PlayerHooks.returnTo.value = PlayerHooks.ReturnTarget(channel.playlistId, channel.id, ui.groupId ?: channel.categoryId)
    }

    /** To another part of the app: the channel stops here (no "back to this channel"). */
    private fun leaveFor(destination: PlayerHooks.Destination) {
        PlayerHooks.caller = null
        PlayerHooks.request(destination)
        release()
        onClose()
    }

    override fun enterPip() = Unit // no button: canPip is false

    override fun togglePlay() {
        ui.touch++
        if (ui.ended) {
            ui.ended = false
            lastPosition = 0
            return reopen()
        }
        if (engine.isPlaying()) engine.pause() else engine.play()
    }

    override fun seekBy(deltaMs: Long) {
        if (item?.isLive == true) return
        seekTo((pendingSeek ?: ui.positionMs) + deltaMs)
    }

    override fun seekTo(positionMs: Long) {
        ui.ended = false
        if (catchupLength() > 0) return seekCatchup(positionMs)
        val duration = engine.durationMs()
        val target = positionMs.coerceAtLeast(0L).let { if (duration > 0) it.coerceAtMost(duration) else it }
        engine.seekTo(target)
        ui.positionMs = target
    }

    // ---- Catch-up: the seek bar covers the whole programme. A seek the stream cannot do asks the archive again from
    // the new minute; [catchupOffset] is where the stream playing now starts on the programme's timeline.

    private var catchup: PlaybackRequest? = null
    private var catchupStart = 0L
    private var catchupEnd = 0L
    private var catchupOffset = 0L
    private var catchupRestart = false
    private var pendingSeek: Long? = null
    private var seeking: Job? = null

    private fun catchupLength(): Long = if (catchup != null && request?.kind == ContentKind.CATCHUP && catchupEnd > catchupStart) catchupEnd - catchupStart else 0L

    private fun seekCatchup(to: Long) {
        val target = to.coerceIn(0, (catchupLength() - 1_000).coerceAtLeast(0))
        pendingSeek = target
        ui.positionMs = target
        seeking?.cancel()
        seeking = scope.launch {
            delay(600) // quick presses add up and seek once
            val local = target - catchupOffset
            val streamLength = engine.durationMs()
            if (streamLength > 0 && local in 0..streamLength) {
                pendingSeek = null
                engine.seekTo(local)
                engine.play()
            } else {
                val original = catchup ?: return@launch
                catchupRestart = true
                open(original.copy(startMs = ((catchupStart + target) / 60_000 * 60_000).coerceAtLeast(catchupStart), endMs = catchupEnd))
            }
        }
    }

    /** Past programmes of the channel that its archive still has (newest first), plus the one on air (start over). */
    private var archive: List<Programme> = emptyList()

    private fun loadArchive(channel: Channel) {
        archive = emptyList()
        ui.catchupAvailable = channel.catchupDays > 0
        if (channel.catchupDays <= 0) return
        val key = channel.epgChannelId
        scope.launch {
            suspend fun load() {
                val now = nowMs()
                val from = now - channel.catchupDays * 86_400_000L
                val list = key?.let { runCatching { graph.epg.schedule(channel.playlistId, it, from, now + 1) }.getOrNull() }.orEmpty()
                val all = withContext(Dispatchers.Default) {
                    withArchiveSlots(list.distinctBy { it.startMs }, key ?: channel.id, channel.name, from, now)
                        .filter { channel.canCatchUp(it, now) || it.isOnAt(now) }.sortedByDescending { it.startMs }
                }
                if (ui.channel?.id == channel.id) archive = all
            }
            load()
            if (runCatching { graph.epg.ensureArchive(channel.playlistId, listOf(channel)) }.getOrDefault(false)) load()
        }
    }

    private fun catchupChoices(): List<Choice> {
        val channel = ui.channel ?: return emptyList()
        if (archive.isEmpty()) return listOf(Choice(if (channel.epgChannelId == null) "No guide for this channel" else "No past programmes in the guide", "Catch-up needs the TV guide to find programmes"))
        val now = nowMs()
        val today = dayLabel(now)
        val playing = catchup?.takeIf { request?.kind == ContentKind.CATCHUP }?.startMs
        return archive.map { p ->
            val day = dayLabel(p.startMs).let { if (it == today) "Today" else it }
            Choice(if (p.isOnAt(now)) "Start over · ${p.title}" else p.title, "$day  ${clock(p.startMs)} – ${clock(p.stopMs)}", selected = p.startMs == playing) {
                ui.sheet = null
                ui.overlay = Overlay.NONE
                open(PlaybackRequest(channel.playlistId, ContentKind.CATCHUP, channel.id, contextId = request?.contextId, startMs = p.startMs, endMs = p.stopMs, titleHint = p.title))
            }
        }
    }

    override fun goLive() {
        ui.channel?.let { open(liveRequest(it)) }
    }

    override fun timeshift(atMs: Long) {
        val channel = ui.channel ?: return
        if (atMs >= nowMs() - 5_000) return goLive()
        if (!ui.catchupAvailable) {
            ui.pill = "Rewinding needs catch-up on this channel"
            return
        }
        val programme = ui.programmes.firstOrNull { it.isOnAt(atMs) }
        open(
            PlaybackRequest(
                channel.playlistId, ContentKind.CATCHUP, channel.id, contextId = request?.contextId,
                startMs = atMs, endMs = programme?.stopMs?.coerceAtLeast(atMs + 60_000) ?: nowMs(), titleHint = programme?.title ?: channel.name,
            ),
        )
    }

    override fun jumpToLive() {
        if (ui.catchup) goLive() else ui.pill = "Live"
    }

    // ---- Channels, episodes, favourites ----

    private fun liveRequest(channel: Channel) =
        PlaybackRequest(channel.playlistId, ContentKind.LIVE, channel.id, contextId = request?.takeIf { it.kind == ContentKind.LIVE || it.kind == ContentKind.CATCHUP }?.contextId)

    /** The name changes at once; the stream opens when the presses stop (quick zapping opens only the last channel). */
    override fun playChannel(channel: Channel) {
        val current = request ?: return
        if (channel.id == current.itemId && channel.playlistId == current.playlistId && current.kind == ContentKind.LIVE && zap?.isActive != true) return
        ui.channel = channel
        ui.title = channel.name
        ui.subtitle = null
        ui.programmes = emptyList()
        ui.isLive = true
        ui.touch++
        zap?.cancel()
        zap = scope.launch {
            delay(250)
            zap = null // open() ends a waiting one
            open(liveRequest(channel))
        }
    }

    override fun nextEpisode() {
        upNext.firstOrNull()?.let { open(it.request) }
    }

    override fun toggleFavourite() {
        val current = request ?: return
        scope.launch {
            val added = !ui.favourite
            graph.catalog.toggleFavorite(current.playlistId, current.kind, current.itemId)
            ui.pill = if (added) "Added to favourites" else "Removed from favourites"
        }
    }

    /** Multiview starts with what is on screen in its first window; the running stream moves there. */
    override fun openMultiview() {
        val current = item
        val channel = if (ui.single && current != null) Channel(PlayerHooks.NO_PLAYLIST, current.request.itemId, current.title, null, null, null, null, 0) else ui.channel
        if (channel != null) EngineHandoff.giveToMultiview(channel, give())
        leaveFor(PlayerHooks.Destination.MULTIVIEW)
    }

    /** Settings opens beside the picture; the stream keeps playing. */
    override fun openSettings() {
        ui.sheet = null
        ui.overlay = Overlay.NONE
        ui.settingsOpen = true
    }

    override fun loadGroups() {
        val current = request ?: return
        scope.launch {
            val groups = graph.catalog.categories(current.playlistId, ContentKind.LIVE).first()
            ui.groups = listOf(CategoryIds.ALL to "All channels", CategoryIds.FAVORITES to "Favourites") + groups.map { it.id to it.name }
        }
    }

    override fun openGroup(groupId: String) {
        val current = request ?: return
        ui.groupId = groupId
        scope.launch {
            ui.channels = graph.catalog.guideChannels(current.playlistId, groupId, graph.parental.includeLocked.first(), limit = 100_000)
            ui.listLevel = 0
            labelGroup(current.playlistId, groupId)
        }
    }

    override fun openSection(destination: PlayerHooks.Destination) {
        ui.sheet = null
        when (destination) {
            PlayerHooks.Destination.SETTINGS -> openSettings()
            PlayerHooks.Destination.GUIDE -> { PlayerHooks.request(destination); close() }
            else -> leaveFor(destination)
        }
    }

    override fun playRequest(request: PlaybackRequest) = open(request)

    override fun openInApp(destination: PlayerHooks.Destination) {
        ui.settingsOpen = false
        leaveFor(destination)
    }

    // ---- Sheets ----

    override fun setAudioDelay(ms: Int) {
        ui.audioDelayMs = ms
        engine.setAudioDelayMs(ms)
    }

    /** What was chosen, shown at once: VLC needs a moment to switch. */
    private var chosenAudio: Int? = null
    private var chosenSubtitle: Int? = null

    override fun choices(sheet: Sheet): List<Choice> = when (sheet) {
        Sheet.AUDIO -> engine.audioTracks().let { names ->
            val current = chosenAudio ?: engine.currentAudio()
            if (names.isEmpty()) listOf(Choice("No audio tracks")) else names.mapIndexed { i, name ->
                Choice(name, selected = i == current) {
                    chosenAudio = i
                    engine.selectAudio(i)
                    ui.audioLabel = name
                    ui.tracks++
                }
            }
        }
        Sheet.SUBTITLES -> engine.subtitleTracks().let { names ->
            val current = chosenSubtitle ?: engine.currentSubtitle()
            (listOf(-1 to "Off") + names.mapIndexed { i, name -> i to name }).map { (i, name) ->
                Choice(name, selected = i == current) {
                    chosenSubtitle = i
                    engine.selectSubtitle(i)
                    ui.subtitleLabel = name
                    ui.tracks++
                }
            }
        }
        Sheet.ASPECT -> AspectModes.map { a -> Choice(a.label, a.detail, selected = a === aspect, radio = true) { setAspect(a) } } +
            Choice(if (ui.isLive || ui.catchup) "Apply to all channels" else "Apply to all movies and episodes", "Use ${aspect.label} by default") { applyAspectToAll() }
        Sheet.SPEED -> listOf(0.5f, 0.75f, 1f, 1.25f, 1.5f, 2f).map { rate ->
            Choice(if (rate == 1f) "Normal" else "$rate×", selected = ui.speed == rate) {
                engine.setRate(rate)
                ui.speed = rate
            }
        }
        Sheet.SLEEP -> listOf(0, 15, 30, 45, 60, 90, 120).map { minutes ->
            Choice(if (minutes == 0) "Off" else "$minutes minutes", selected = minutes == sleepMinutes) { sleepIn(minutes) }
        }
        Sheet.STREAM_OPTIONS -> streamOptions()
        Sheet.CATCH_UP -> catchupChoices()
        Sheet.RECORD -> recordChoices()
        Sheet.VIDEO, Sheet.AUDIO_DELAY, Sheet.CHANNELS, Sheet.RECENT -> emptyList()
    }

    private fun streamOptions(): List<Choice> = buildList {
        add(Choice("Reload stream", "Reconnect to the provider") { ui.sheet = null; reopen() })
        val i = engine.info()
        if (i.height > 0) add(Choice("Video", listOfNotNull("${i.width} × ${i.height}", i.fps.takeIf { it > 0 }?.let { "${it.roundToInt()} fps" }, i.videoCodec.ifEmpty { null }).joinToString(" · ")))
        if (i.audioCodec.isNotEmpty()) add(Choice("Audio", listOfNotNull(i.audioCodec, i.channels.takeIf { it > 0 }?.let { if (it == 1) "1 channel" else "$it channels" }, i.sampleRate.takeIf { it > 0 }?.let { "${it / 1000} kHz" }).joinToString(" · ")))
        if (i.shown > 0) add(Choice("Frames", "${i.shown} shown · ${i.lost} lost"))
    }

    // ---- Display mode: remembered per channel or video, with a default for each kind (the same settings as Android) ----

    private fun isLiveKind(r: PlaybackRequest) = r.kind == ContentKind.LIVE || r.kind == ContentKind.CATCHUP
    private fun aspectKey(r: PlaybackRequest) = "${r.playlistId}/${if (isLiveKind(r)) "live" else r.kind.name.lowercase()}/${r.itemId}"
    private fun aspectItems(): Map<String, String> = runCatching {
        (Json.parseToJsonElement(graph.options.options.value.string(Opt.ASPECT_ITEMS)) as JsonObject).mapValues { (it.value as? JsonPrimitive)?.contentOrNull.orEmpty() }
    }.getOrDefault(emptyMap())

    private suspend fun saveAspects(items: Map<String, String>) = graph.options.set(Opt.ASPECT_ITEMS, JsonObject(items.mapValues { JsonPrimitive(it.value) }).toString())

    private fun defaultAspect(r: PlaybackRequest) = graph.options.options.value.string(if (isLiveKind(r)) Opt.ASPECT_LIVE else Opt.ASPECT_VOD)

    private fun restoreAspect(r: PlaybackRequest) {
        val id = aspectItems()[aspectKey(r)] ?: defaultAspect(r)
        aspect = AspectModes.firstOrNull { it.id == id } ?: AspectModes.first()
        ui.aspectLabel = aspect.label
        engine.setAspect(aspect.id)
    }

    private fun setAspect(mode: AspectMode) {
        aspect = mode
        ui.aspectLabel = mode.label
        engine.setAspect(mode.id)
        val r = request ?: return
        scope.launch {
            val items = aspectItems() - aspectKey(r)
            val own = if (mode.id == defaultAspect(r).ifEmpty { AspectModes.first().id }) items else items + (aspectKey(r) to mode.id)
            saveAspects(own.entries.toList().takeLast(400).associate { it.key to it.value })
        }
    }

    private fun applyAspectToAll() {
        val r = request ?: return
        val live = isLiveKind(r)
        ui.sheet = null
        scope.launch {
            graph.options.set(if (live) Opt.ASPECT_LIVE else Opt.ASPECT_VOD, aspect.id)
            saveAspects(aspectItems().filterKeys { "/live/" in it != live })
            ui.pill = "${aspect.label} for all " + if (live) "channels" else "movies and episodes"
        }
    }

    // ---- Recording and downloads (Documents/Solapuri, as Android's Download/Solapuri) ----

    private var recordingIds: Set<String> = emptySet()
    private var connectionLimit: Int? = null

    /** Record sheet: stop, or record until the programme ends / for a set time (as Android). */
    private fun recordChoices(): List<Choice> {
        val r = request?.takeIf { it.kind == ContentKind.LIVE } ?: return emptyList()
        val job = graph.media.jobs.value.firstOrNull { it.kind == MediaKind.RECORDING && it.active && it.itemId == r.itemId }
        if (job != null) {
            return listOf(
                Choice("Recording to Files › Solapuri Streams › Solapuri › Recordings", job.stopAtMs?.let { "Until ${clock(it)}" }),
                Choice("Stop recording", "Keeps what was recorded") {
                    graph.media.stopRecording(job.id)
                    ui.pill = "Recording saved"
                    ui.sheet = null
                },
            )
        }
        val now = nowMs()
        val programme = ui.programmes.firstOrNull { it.startMs <= now && it.stopMs > now }
        val options = buildList {
            if (programme != null) add(Triple("Until this programme ends", "${programme.title} · ends ${clock(programme.stopMs)}", programme.stopMs))
            add(Triple("30 minutes", null, now + 30 * 60_000L))
            add(Triple("1 hour", null, now + 60 * 60_000L))
            add(Triple("2 hours", null, now + 2 * 60 * 60_000L))
            add(Triple("Until I stop it", "Up to 4 hours", now + 4 * 60 * 60_000L))
        }
        // iPhone and iPad record over a second connection (Android can reuse the stream being watched).
        val note = listOf(Choice("Keep the app open: iPhone and iPad stop a recording when you leave it.")) +
            if (connectionLimit == 1) listOf(Choice("Your account allows 1 connection: a recording needs a second one, so it may fail while you watch.")) else emptyList()
        return note + options.map { (label, detail, stopAt) ->
            val pad = if (programme != null && stopAt == programme.stopMs) graph.options.options.value.int(Opt.RECORD_AFTER) * 60_000L else 0L
            Choice(label, detail) {
                ui.sheet = null
                save("Recording…") { graph.media.record(r.playlistId, r.itemId, stopAt + pad, programme?.title) }
            }
        }
    }

    override fun download() {
        val r = request ?: return
        save("Downloading to Files › Solapuri Streams") {
            when (r.kind) {
                ContentKind.MOVIE -> graph.media.downloadMovie(r.playlistId, r.itemId)
                ContentKind.EPISODE -> graph.media.downloadEpisode(r.playlistId, r.itemId)
                // The whole programme, also after seeking inside it.
                ContentKind.CATCHUP -> (catchup ?: r).let { graph.media.downloadCatchUp(it, it.titleHint ?: ui.title, ui.channel?.name ?: "Catch-up") }
                else -> Unit
            }
        }
    }

    /** Runs [block], then says [done], or why it could not. */
    private fun save(done: String, block: suspend () -> Unit) {
        scope.launch {
            ui.pill = try {
                block()
                done
            } catch (e: Exception) {
                e.userMessage()
            }
        }
    }

    private fun clock(epochMs: Long): String = platform.Foundation.NSDateFormatter().apply {
        dateStyle = platform.Foundation.NSDateFormatterNoStyle
        timeStyle = platform.Foundation.NSDateFormatterShortStyle
    }.stringFromDate(platform.Foundation.NSDate.dateWithTimeIntervalSince1970(epochMs / 1000.0))

    private var sleepMinutes = 0

    private fun sleepIn(minutes: Int) {
        sleep?.cancel()
        sleepMinutes = minutes
        ui.sleepLabel = if (minutes == 0) "Off" else "$minutes min"
        ui.pill = if (minutes == 0) "Sleep timer off" else "Stops in $minutes minutes"
        if (minutes == 0) return
        sleep = scope.launch {
            for (left in minutes downTo 1) {
                ui.sleepLabel = "$left min"
                delay(60_000)
            }
            sleepMinutes = 0
            ui.sleepLabel = "Off"
            engine.pause()
            UIApplication.sharedApplication.idleTimerDisabled = false // the display may go off
            ui.message = PlayerMessage("Sleep timer: playback stopped.", listOf("Close" to { close() }, "Keep watching" to {
                UIApplication.sharedApplication.idleTimerDisabled = true
                ui.message = null
                if (item?.isLive == true) reopen() else engine.play()
            }))
        }
    }

    override fun adjustBrightness(delta: Float): Float {
        val screen = UIScreen.mainScreen
        val level = (screen.brightness.toFloat() + delta).coerceIn(0f, 1f)
        screen.brightness = level.toDouble()
        return level
    }

    /** iOS keeps the device's volume to its own buttons: this is the player's part of it. */
    private var volume = 1f

    override fun adjustVolume(delta: Float): Float {
        volume = (volume + delta).coerceIn(0f, 1f)
        engine.setVolume(volume)
        return volume
    }

    private companion object {
        const val MAX_RETRIES = 3
    }
}
