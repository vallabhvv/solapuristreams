package solapuri.streams.core.data.stalker

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import solapuri.streams.core.data.UserFacingException
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap

/**
 * A Stalker (Ministra) portal account: the portal's API address and the MAC address the provider registered, plus
 * what some portals also ask for: a login (username / password) and the box's serial number and device ids
 * (when not given, they are derived from the MAC as MAG boxes do).
 */
data class StalkerAccount(
    val apiUrl: HttpUrl,
    val mac: String,
    val login: String? = null,
    val password: String? = null,
    val serial: String? = null,
    val deviceId: String? = null,
    val deviceId2: String? = null,
) {
    val key: String get() = "$apiUrl|$mac|${login.orEmpty()}"

    /** Same portal, other address (found while logging in). */
    fun at(api: HttpUrl) = copy(apiUrl = api)
}

data class StalkerGenre(val id: String, val title: String)

data class StalkerChannel(
    val id: String,
    val name: String,
    val number: Int?,
    val logo: String?,
    val genreId: String?,
    val cmd: String,
    val archiveDays: Int,
)

data class StalkerVodItem(
    val id: String,
    val name: String,
    val poster: String?,
    val cmd: String?,
    val rating: Double?,
    val year: String?,
    val description: String?,
    val isSeries: Boolean,
    val addedAtMs: Long?,
    val categoryId: String?,
)

/** [supported]: false when the portal has no such section (Ministra answers "false" instead of a list). */
data class StalkerVodPage(val items: List<StalkerVodItem>, val totalItems: Int, val pageSize: Int, val supported: Boolean = true)

/** A season of a show: its episodes are numbers played through the season's command. */
data class StalkerSeason(val id: String, val name: String, val cmd: String, val episodes: List<Int>)

/** Ministra 5 shows: a season, and its episodes (each episode has its own files). */
data class StalkerShowSeason(val id: String, val number: Int?, val name: String)
data class StalkerShowEpisode(val id: String, val number: Int?, val name: String)

data class StalkerProgramme(val channelId: String, val startMs: Long, val stopMs: Long, val title: String, val description: String?)

/** A recorded programme of a channel's TV archive; [id] is what the portal plays it by. */
data class StalkerArchiveProgramme(val id: String, val startMs: Long, val stopMs: Long, val title: String, val description: String?)

data class StalkerAccountInfo(val expiresAtMs: Long?, val status: String?, val phone: String?)

/**
 * Talks to Stalker / Ministra middleware portals (the "portal URL + MAC address" login of MAG set-top boxes):
 * handshake for a session token, profile, live genres and channels, VOD and series lists, per-play stream links and
 * the guide. Portals expect the requests a MAG box makes (its User-Agent and headers, a cookie with the MAC); the
 * MAC is the one the user's provider registered for their subscription.
 */
class StalkerClient(private val http: OkHttpClient) {
    private val json = Json { ignoreUnknownKeys = true; isLenient = true }
    private val tokens = ConcurrentHashMap<String, String>()

    /** Debug builds: log each portal request's action and time (logcat "StreamsStalker"). */
    @Volatile
    var debugLog = false

    /** When the app last asked the portal for something the user is waiting for (see [call]). */
    @Volatile
    private var lastUserCallAt = 0L

    // --- session ---------------------------------------------------------------------------------

    /**
     * Finds the portal's API (load.php / portal.php) for [portalInput] and logs in; returns the working account.
     * [extras] carries the optional login, serial number and device ids (its address and MAC are replaced).
     */
    suspend fun login(portalInput: String, macInput: String, extras: StalkerAccount? = null): StalkerAccount {
        val mac = normalizeMac(macInput) ?: throw UserFacingException("The MAC address is not valid. Example: 00:1A:79:12:34:56")
        val candidates = apiCandidates(portalInput)
        if (candidates.isEmpty()) throw UserFacingException("The portal address is not valid. Example: http://example.com:8080/c/")
        var lastError: Exception? = null
        for (api in candidates) {
            val account = extras?.copy(apiUrl = api, mac = mac) ?: StalkerAccount(api, mac)
            try {
                handshake(account)
                authorise(account)
                profile(account)
                return account
            } catch (e: UserFacingException) {
                // A portal that answered with a blocked profile for this MAC: no point trying other addresses. (A
                // refused session can be the wrong address of the portal: the next one may work.)
                if (e.message?.startsWith(BLOCKED) == true) throw e
                lastError = e
            } catch (e: Exception) {
                lastError = e
            }
        }
        val reason = lastError?.message?.takeIf { lastError is UserFacingException }?.let { " ($it)" }.orEmpty()
        throw UserFacingException("Could not log in to the portal$reason. Check the portal address and the MAC address.", lastError)
    }

    /** Per account: the handshake form its portal accepted ([HANDSHAKES]), tried first next time. */
    private val handshakeForm = ConcurrentHashMap<String, Int>()

    /**
     * Gets a session token. Portals differ in what they accept, so the forms MAG boxes and other players use are tried
     * in turn: the MAC cookie URL-encoded or plain, and a token the client makes itself (some portals hand back an
     * empty token and expect the client's own).
     */
    private suspend fun handshake(account: StalkerAccount): String {
        val known = handshakeForm[account.key] ?: 0
        var lastError: Exception? = null
        for (form in listOf(known) + (0 until HANDSHAKES).filter { it != known }) {
            handshakeForm[account.key] = form
            val own = if (form == 2) randomToken() else null
            val params = if (own != null) mapOf("type" to "stb", "action" to "handshake", "token" to own)
            else mapOf("type" to "stb", "action" to "handshake", "token" to "", "prehash" to "0")
            try {
                val js = call(account, params, authorised = false, bearer = own)
                val token = (js as? JsonObject)?.str("token")?.takeIf { it.isNotBlank() }
                    ?: own?.takeIf { js is JsonObject }
                    ?: throw UserFacingException("The portal did not accept the login.")
                tokens[account.key] = token
                return token
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                lastError = e
                // Not a portal at this address (page missing, a web page instead of the API): other forms won't help.
                val text = e.message.orEmpty()
                if ("HTTP 404" in text || "not understood" in text || e is java.io.IOException) break
            }
        }
        handshakeForm[account.key] = known
        throw lastError ?: UserFacingException("The portal did not accept the login.")
    }

    private fun randomToken(): String {
        val bytes = ByteArray(16).also { java.security.SecureRandom().nextBytes(it) }
        return bytes.joinToString("") { "%02X".format(it) }
    }

    /** Portals with user accounts: the username and password, after the handshake. */
    private suspend fun authorise(account: StalkerAccount, inLogin: Boolean = false) {
        val login = account.login?.takeIf { it.isNotBlank() } ?: return
        val js = call(
            account,
            mapOf(
                "type" to "stb", "action" to "do_auth", "login" to login, "password" to account.password.orEmpty(),
                "device_id" to deviceIdOf(account), "device_id2" to deviceId2Of(account),
            ),
            allowRelogin = !inLogin,
        )
        if ((js as? JsonPrimitive)?.contentOrNull == "false") throw UserFacingException("The portal refused the username or password.")
    }

    private fun serialOf(account: StalkerAccount) = account.serial?.takeIf { it.isNotBlank() } ?: md5(account.mac).uppercase().take(13)
    private fun deviceIdOf(account: StalkerAccount) = account.deviceId?.takeIf { it.isNotBlank() } ?: sha256(account.mac).uppercase()
    private fun deviceId2Of(account: StalkerAccount) = account.deviceId2?.takeIf { it.isNotBlank() } ?: deviceIdOf(account)

    private suspend fun profile(account: StalkerAccount, inLogin: Boolean = false): JsonObject {
        val sn = serialOf(account)
        val deviceId = deviceIdOf(account)
        val js = call(
            account,
            mapOf(
                "type" to "stb", "action" to "get_profile", "hd" to "1", "ver" to VER, "num_banks" to "2", "sn" to sn,
                "stb_type" to "MAG250", "image_version" to "218", "video_out" to "hdmi", "device_id" to deviceId,
                "device_id2" to deviceId2Of(account), "signature" to sha256(sn + account.mac).uppercase(), "auth_second_step" to "1",
                "hw_version" to "1.7-BD-00", "not_valid_token" to "0", "api_signature" to "262",
            ),
            allowRelogin = !inLogin,
        ) as? JsonObject ?: return JsonObject(emptyMap()) // some portals answer the profile with nothing useful: go on
        val blocked = js.str("blocked") == "1" || js.str("status") == "1" && js.str("msg")?.isNotBlank() == true
        if (blocked) throw UserFacingException("$BLOCKED: ${js.str("msg") ?: "account blocked"}")
        return js
    }

    suspend fun accountInfo(account: StalkerAccount): StalkerAccountInfo {
        val js = runCatching { call(account, mapOf("type" to "account_info", "action" to "get_main_info")) as? JsonObject }.getOrNull()
        val end = js?.str("end_date") ?: js?.str("expire_billing_date")
        return StalkerAccountInfo(parseDate(end), js?.str("status"), js?.str("phone"))
    }

    /** Logs in ahead (app start), so the first thing the user opens does not wait for the portal's login. */
    suspend fun warmUp(account: StalkerAccount) {
        withContext(Dispatchers.IO) { if (tokens[account.key] == null) runCatching { relogin(account, null) } }
    }

    // --- live ------------------------------------------------------------------------------------

    suspend fun genres(account: StalkerAccount): List<StalkerGenre> =
        (call(account, mapOf("type" to "itv", "action" to "get_genres")) as? JsonArray).orEmpty()
            .mapNotNull { it as? JsonObject }
            .mapNotNull { g -> g.str("id")?.takeIf { it != "*" }?.let { StalkerGenre(it, g.str("title") ?: it) } }

    /**
     * Every channel. Portals that switch off the one-call list (or answer it with nothing) are read group by group,
     * page by page, as MAG boxes do.
     */
    suspend fun channels(account: StalkerAccount, genres: List<StalkerGenre> = emptyList()): List<StalkerChannel> {
        // A failed answer (portal busy, connection lost) stops the update, so the channels already saved stay: only a
        // complete list may replace them (a partial one once dropped 2,268 of 8,719 channels).
        val listed = parseChannels(account, call(account, mapOf("type" to "itv", "action" to "get_all_channels")))
        if (listed.isNotEmpty()) return listed
        // The portal answered the one-call list with nothing: read it group by group, every page or nothing.
        val paged = LinkedHashMap<String, StalkerChannel>()
        for (genre in genres.ifEmpty { listOf(StalkerGenre("*", "All")) }) {
            var page = 1
            var seen = 0
            while (page <= MAX_CHANNEL_PAGES) {
                val js = call(account, mapOf("type" to "itv", "action" to "get_ordered_list", "genre" to genre.id, "fav" to "0", "sortby" to "number", "hd" to "0", "p" to page.toString())) as? JsonObject
                    ?: break
                val items = parseChannels(account, js)
                if (items.isEmpty()) break
                // The group the channel was listed under, when the channel itself does not say.
                items.forEach { c -> paged.putIfAbsent(c.id, if (c.genreId.isNullOrBlank() && genre.id != "*") c.copy(genreId = genre.id) else c) }
                seen += items.size
                val total = js.str("total_items")?.toIntOrNull() ?: break
                if (seen >= total) break
                page++
            }
        }
        return paged.values.toList()
    }

    private fun parseChannels(account: StalkerAccount, js: JsonElement?): List<StalkerChannel> {
        val data = ((js as? JsonObject)?.get("data") as? JsonArray) ?: (js as? JsonArray) ?: return emptyList()
        return data.mapNotNull { it as? JsonObject }.mapNotNull { c ->
            val id = c.str("id") ?: return@mapNotNull null
            // Ministra 5 can leave "cmd" empty and list the addresses under "cmds".
            val cmd = c.str("cmd")?.takeIf { it.isNotBlank() }
                ?: (c["cmds"] as? JsonArray)?.firstNotNullOfOrNull { (it as? JsonObject)?.str("url")?.takeIf { u -> u.isNotBlank() } }
                ?: return@mapNotNull null
            StalkerChannel(
                id = id,
                name = c.str("name") ?: id,
                number = c.str("number")?.toIntOrNull(),
                logo = absolute(account, c.str("logo")),
                genreId = c.str("tv_genre_id"),
                cmd = cmd,
                // Portals mark an archive differently: "tv_archive", "archive" (Ministra) or "enable_tv_archive".
                archiveDays = archiveDaysOf(listOf(c.str("tv_archive"), c.str("archive"), c.str("enable_tv_archive")).any { it == "1" || it == "true" }, c.str("tv_archive_duration")),
            )
        }
    }

    /** The playable address for a channel / movie / episode command (the portal gives a fresh link per play). */
    suspend fun createLink(account: StalkerAccount, type: String, cmd: String, series: Int? = null): String {
        // Ministra 5 movies have files: the portal plays a file (/media/file_<id>.mpg). Asking for the movie itself
        // makes some portals check their storage first, which can fail ("nothing_to_play").
        if (type == "vod" && series == null) {
            val movieId = MOVIE_CMD.find(cmd)?.groupValues?.get(1)
            if (movieId != null) {
                val fileCmd = runCatching { movieFileCmd(account, movieId) }.getOrNull()
                if (fileCmd != null) runCatching { link(account, type, fileCmd, null) }.getOrNull()?.let { return it }
            }
        }
        return link(account, type, cmd, series)
    }

    private suspend fun link(account: StalkerAccount, type: String, cmd: String, series: Int?): String {
        val params = buildMap {
            put("type", type); put("action", "create_link"); put("cmd", cmd); put("forced_storage", "undefined"); put("disable_ad", "0")
            put("download", "0")
            series?.let { put("series", it.toString()) }
        }
        val js = call(account, params) as? JsonObject ?: throw UserFacingException("The portal did not return a stream address.")
        val link = js.str("cmd")?.trim().orEmpty()
        val url = link.substringAfter(' ', link).trim().ifEmpty { link }
        if (!url.startsWith("http", ignoreCase = true) && !url.startsWith("rtmp", ignoreCase = true) && !url.startsWith("udp", ignoreCase = true)) {
            throw UserFacingException("The portal did not return a playable address.")
        }
        return url
    }

    // --- movies and shows ------------------------------------------------------------------------

    /** [type] "vod" (movies) or "series". */
    suspend fun vodCategories(account: StalkerAccount, type: String): List<StalkerGenre> =
        (runCatching { call(account, mapOf("type" to type, "action" to "get_categories")) }.getOrNull() as? JsonArray).orEmpty()
            .mapNotNull { it as? JsonObject }
            .mapNotNull { g -> g.str("id")?.takeIf { it != "*" }?.let { StalkerGenre(it, g.str("title") ?: it) } }

    /**
     * One page (14 titles) of a group; [search] lists the titles matching a text instead (portal-side search).
     * "genre" is another list of ids on Ministra portals: always "*" (a group id there matches nothing).
     */
    suspend fun vodPage(account: StalkerAccount, type: String, categoryId: String, page: Int, search: String? = null, background: Boolean = false): StalkerVodPage {
        val params = mapOf("type" to type, "action" to "get_ordered_list", "category" to categoryId, "genre" to "*", "p" to page.toString(), "sortby" to "added", "fav" to "0") +
            (search?.let { mapOf("search" to it) } ?: emptyMap())
        val js = call(account, params, background = background) ?: return StalkerVodPage(emptyList(), 0, 14)
        if (js !is JsonObject) return StalkerVodPage(emptyList(), 0, 14, supported = false)
        val data = (js["data"] as? JsonArray).orEmpty().mapNotNull { it as? JsonObject }
        val items = data.mapNotNull { v ->
            val id = v.str("id") ?: return@mapNotNull null
            StalkerVodItem(
                id = id,
                name = v.str("name") ?: v.str("o_name") ?: id,
                poster = absolute(account, v.str("screenshot_uri") ?: v.str("cover_big") ?: v.str("pic")),
                cmd = v.str("cmd"),
                rating = (v.str("rating_imdb") ?: v.str("rating_kinopoisk"))?.toDoubleOrNull()?.takeIf { it > 0 },
                year = v.str("year"),
                description = v.str("description"),
                isSeries = type == "series" || v.str("is_series") == "1",
                addedAtMs = v.str("added")?.let { parseDate(it) },
                categoryId = v.str("category_id") ?: v.str("genre_id"),
            )
        }
        return StalkerVodPage(items, js.str("total_items")?.toIntOrNull() ?: items.size, js.str("max_page_items")?.toIntOrNull()?.takeIf { it > 0 } ?: 14)
    }

    /** Seasons of a show (Ministra lists each season with the numbers of its episodes). */
    suspend fun seasons(account: StalkerAccount, type: String, seriesId: String): List<StalkerSeason> {
        val js = call(account, mapOf("type" to type, "action" to "get_ordered_list", "movie_id" to seriesId, "season_id" to "0", "episode_id" to "0", "p" to "1")) as? JsonObject
            ?: return emptyList()
        return (js["data"] as? JsonArray).orEmpty().mapNotNull { it as? JsonObject }.mapNotNull { s ->
            val cmd = s.str("cmd") ?: return@mapNotNull null
            val episodes = (s["series"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.contentOrNull?.toIntOrNull() }
            StalkerSeason(s.str("id") ?: cmd, s.str("name") ?: "Season", cmd, episodes)
        }
    }

    /** Ministra 5: the entries under a movie (files), a show (seasons) or a season (episodes). */
    private suspend fun entries(account: StalkerAccount, movieId: String, seasonId: String = "0", episodeId: String = "0"): List<JsonObject> {
        val all = ArrayList<JsonObject>()
        var page = 1
        while (page <= 50) {
            val js = call(
                account,
                mapOf("type" to "vod", "action" to "get_ordered_list", "movie_id" to movieId, "season_id" to seasonId, "episode_id" to episodeId, "p" to page.toString()),
            ) as? JsonObject ?: break
            val data = (js["data"] as? JsonArray).orEmpty().mapNotNull { it as? JsonObject }
            if (data.isEmpty()) break
            all += data
            val total = js.str("total_items")?.toIntOrNull() ?: all.size
            if (all.size >= total) break
            page++
        }
        return all
    }

    private fun JsonObject.flag(key: String) = (this[key] as? JsonPrimitive)?.contentOrNull == "true"

    /** The best file of [entries] (highest quality), as the command the portal plays. */
    private fun bestFile(entries: List<JsonObject>): String? =
        entries.filter { it.flag("is_file") }
            .maxByOrNull { it.str("quality")?.toIntOrNull() ?: 0 }
            ?.str("id")?.let { "/media/file_$it.mpg" }

    /** The file to play for movie [movieId]; for a show listed as a movie, its first episode. Null: no file list. */
    suspend fun movieFileCmd(account: StalkerAccount, movieId: String): String? {
        val top = entries(account, movieId)
        bestFile(top)?.let { return it }
        val season = top.firstOrNull { it.flag("is_season") }?.str("id") ?: return null
        val episode = entries(account, movieId, season).firstOrNull { it.flag("is_episode") }?.str("id") ?: return null
        return bestFile(entries(account, movieId, season, episode))
    }

    /** Ministra 5 shows: their seasons (empty when the portal lists shows the older way). */
    suspend fun showSeasons(account: StalkerAccount, showId: String): List<StalkerShowSeason> =
        entries(account, showId).filter { it.flag("is_season") }.mapNotNull { s ->
            val id = s.str("id") ?: return@mapNotNull null
            StalkerShowSeason(id, s.str("season_number")?.toIntOrNull(), s.str("season_name")?.takeIf { it.isNotBlank() } ?: s.str("name").orEmpty())
        }

    suspend fun showEpisodes(account: StalkerAccount, showId: String, seasonId: String): List<StalkerShowEpisode> =
        entries(account, showId, seasonId).filter { it.flag("is_episode") }.mapNotNull { e ->
            val id = e.str("id") ?: return@mapNotNull null
            StalkerShowEpisode(id, e.str("series_number")?.toIntOrNull(), e.str("name").orEmpty())
        }

    /** Stream address of one episode of a Ministra 5 show (through its best file). */
    suspend fun episodeLink(account: StalkerAccount, showId: String, seasonId: String, episodeId: String): String {
        val file = bestFile(entries(account, showId, seasonId, episodeId)) ?: throw UserFacingException("The portal has no file for this episode.")
        return link(account, "vod", file, null)
    }

    // --- catch-up (TV archive) --------------------------------------------------------------------

    /**
     * The archived programmes of a channel for the last [days] days (newest day first), as MAG boxes list them: the
     * guide of each day, page by page (`epg` / `get_simple_data_table`), keeping the programmes the portal marks as
     * recorded.
     */
    suspend fun archive(account: StalkerAccount, channelId: String, days: Int, firstDay: Int = 0): List<StalkerArchiveProgramme> {
        val format = java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.US)
        val now = System.currentTimeMillis()
        val dates = (firstDay until days.coerceIn(1, 14)).map { format.format(java.util.Date(now - it * 86_400_000L)) }
        return kotlinx.coroutines.coroutineScope {
            // A few days at a time: a burst of requests makes portals refuse them (HTTP 429).
            val slots = kotlinx.coroutines.sync.Semaphore(3)
            dates.map { date -> async { slots.withPermit { runCatching { archiveDay(account, channelId, date) }.getOrDefault(emptyList()) } } }.flatMap { it.await() }
        }.filter { it.stopMs <= now }.distinctBy { it.startMs }
            .also { found ->
                val key = "${account.key}|$channelId"
                // Older days asked after the recent ones: kept together for playing.
                if (found.isNotEmpty()) archiveSeen[key] = if (firstDay > 0) (archiveSeen[key].orEmpty() + found).distinctBy { it.startMs } else found
            }
    }

    /** The archive lists last shown, per channel: playing one of their programmes needs no new listing. */
    private val archiveSeen = object : java.util.LinkedHashMap<String, List<StalkerArchiveProgramme>>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, List<StalkerArchiveProgramme>>?) = size > 40
    }.let { java.util.Collections.synchronizedMap(it) }

    /** One day of a channel's archive: page 1 says how many pages there are; the others are asked for together. */
    private suspend fun archiveDay(account: StalkerAccount, channelId: String, date: String): List<StalkerArchiveProgramme> {
        suspend fun page(p: Int) = call(account, mapOf("type" to "epg", "action" to "get_simple_data_table", "ch_id" to channelId, "date" to date, "p" to p.toString())) as? JsonObject
        val first = page(1) ?: return emptyList()
        val firstData = (first["data"] as? JsonArray).orEmpty().mapNotNull { it as? JsonObject }
        if (firstData.isEmpty()) return emptyList()
        val total = first.str("total_items")?.toIntOrNull() ?: firstData.size
        val pageSize = first.str("max_page_items")?.toIntOrNull()?.takeIf { it > 0 } ?: firstData.size
        val pages = ((total + pageSize - 1) / pageSize).coerceIn(1, 30)
        val rest = if (pages <= 1) emptyList() else kotlinx.coroutines.coroutineScope {
            (2..pages).map { p -> async { runCatching { page(p) }.getOrNull()?.let { (it["data"] as? JsonArray).orEmpty().mapNotNull { e -> e as? JsonObject } }.orEmpty() } }
                .flatMap { it.await() }
        }
        return (firstData + rest).mapNotNull { p ->
            val id = p.str("id") ?: return@mapNotNull null
            val start = p.str("start_timestamp")?.toLongOrNull() ?: return@mapNotNull null
            val stop = p.str("stop_timestamp")?.toLongOrNull() ?: return@mapNotNull null
            // "mark_archive" 0: not recorded. Portals without the field are taken at their word (the channel has an archive).
            if (p.str("mark_archive") == "0") return@mapNotNull null
            StalkerArchiveProgramme(id, start * 1000, stop * 1000, p.str("name").orEmpty(), p.str("descr")?.takeIf { it.isNotBlank() })
        }
    }

    /**
     * Stream address of the archived programme playing at [timeMs] on [channelId] (the portal plays archives by
     * programme). Null when the portal has no recorded programme at that time.
     */
    suspend fun archiveLink(account: StalkerAccount, channelId: String, timeMs: Long): String? {
        fun List<StalkerArchiveProgramme>.at(t: Long) = firstOrNull { it.startMs == t } ?: firstOrNull { it.startMs <= t && t < it.stopMs }
        archiveSeen["${account.key}|$channelId"]?.at(timeMs)?.let { return link(account, "tv_archive", "auto /media/${it.id}.mpg", null) }
        val format = java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.US)
        // The day of the programme, and the day before (a programme that started before midnight).
        val programme = listOf(timeMs, timeMs - 86_400_000L).map { format.format(java.util.Date(it)) }.distinct()
            .flatMap { runCatching { archiveDay(account, channelId, it) }.getOrDefault(emptyList()) }
            .let { list -> list.firstOrNull { it.startMs == timeMs } ?: list.firstOrNull { it.startMs <= timeMs && timeMs < it.stopMs } }
            ?: return null
        return link(account, "tv_archive", "auto /media/${programme.id}.mpg", null)
    }

    // --- guide -----------------------------------------------------------------------------------

    /**
     * The next programmes of one channel. Portals that switch off the whole-guide download ([epg] returns nothing)
     * still answer this per channel.
     */
    suspend fun shortEpg(account: StalkerAccount, channelId: String, size: Int = 20): List<StalkerProgramme> {
        val js = call(account, mapOf("type" to "itv", "action" to "get_short_epg", "ch_id" to channelId, "size" to size.toString())) as? JsonArray
            ?: return emptyList()
        return js.mapNotNull { it as? JsonObject }.mapNotNull { p ->
            val start = p.str("start_timestamp")?.toLongOrNull() ?: return@mapNotNull null
            val stop = p.str("stop_timestamp")?.toLongOrNull() ?: return@mapNotNull null
            StalkerProgramme(channelId, start * 1000, stop * 1000, p.str("name") ?: "", p.str("descr")?.takeIf { it.isNotBlank() })
        }
    }

    /** Guide of every channel for the next [hours] hours (and the recent past the portal includes). */
    suspend fun epg(account: StalkerAccount, hours: Int): List<StalkerProgramme> {
        val js = call(account, mapOf("type" to "itv", "action" to "get_epg_info", "period" to hours.toString()))
        val data = ((js as? JsonObject)?.get("data") as? JsonObject) ?: return emptyList()
        return data.entries.flatMap { (channelId, list) ->
            (list as? JsonArray).orEmpty().mapNotNull { it as? JsonObject }.mapNotNull { p ->
                val start = p.str("start_timestamp")?.toLongOrNull() ?: return@mapNotNull null
                val stop = p.str("stop_timestamp")?.toLongOrNull() ?: return@mapNotNull null
                StalkerProgramme(channelId, start * 1000, stop * 1000, p.str("name") ?: "", p.str("descr")?.takeIf { it.isNotBlank() })
            }
        }
    }

    // --- transport -------------------------------------------------------------------------------

    /**
     * One API call; the "js" part of the answer. Portals limit how fast one MAC may ask (HTTP 429): the app keeps to
     * that limit, waits when told to slow down, and logs in again only when the session really expired (logging in
     * again after every error made the portal block the MAC for a while).
     */
    private suspend fun call(
        account: StalkerAccount,
        params: Map<String, String>,
        authorised: Boolean = true,
        bearer: String? = null,
        background: Boolean = false,
        allowRelogin: Boolean = true,
    ): JsonElement? =
        withContext(Dispatchers.IO) {
            // What the user is doing (playing, catch-up, guide, opening a group) goes first: background loading waits
            // while the portal is being asked for something else, and asks at most twelve things at a time.
            if (!background) {
                lastUserCallAt = System.currentTimeMillis()
                return@withContext authorisedCall(account, params, authorised, bearer, allowRelogin)
            }
            backgroundSlots.withPermit {
                while (System.currentTimeMillis() - lastUserCallAt < YIELD_MS) kotlinx.coroutines.delay(200)
                authorisedCall(account, params, authorised, bearer, allowRelogin)
            }
        }

    private suspend fun authorisedCall(account: StalkerAccount, params: Map<String, String>, authorised: Boolean, bearer: String?, allowRelogin: Boolean): JsonElement? {
        if (!authorised) return patient { request(account, params, false, bearer) }
        val before = tokens[account.key] ?: relogin(account, null)
        val result = patient { request(account, params, true) }
        if (result != AUTH_FAILED || !allowRelogin) return result
        relogin(account, before)
        val retry = patient { request(account, params, true) }
        if (retry == AUTH_FAILED) throw UserFacingException("The portal refused the session. Check the MAC address.")
        return retry
    }

    /**
     * A new session, unless another request already got one since [stale] was used (requests that fail together log
     * in once, not once each).
     */
    private suspend fun relogin(account: StalkerAccount, stale: String?): String =
        loginLocks.getOrPut(account.key) { kotlinx.coroutines.sync.Mutex() }.withLock {
            tokens[account.key]?.takeIf { it != stale }?.let { return@withLock it }
            // The login steps themselves never log in again (that would wait on this lock).
            handshake(account).also { runCatching { authorise(account, inLogin = true); profile(account, inLogin = true) } }
        }

    /** Runs [block] again after a pause when the portal says it is asked too often (HTTP 429 / 503). */
    private suspend fun <T> patient(block: () -> T): T {
        var wait = 1_500L
        repeat(4) {
            try {
                return block()
            } catch (e: Busy) {
                kotlinx.coroutines.delay(e.retryAfterMs ?: wait)
                wait *= 2
            }
        }
        return block()
    }

    /** The portal asked the app to slow down. */
    private class Busy(val retryAfterMs: Long?) : java.io.IOException("The portal is busy. Try again in a moment.")

    private val loginLocks = ConcurrentHashMap<String, kotlinx.coroutines.sync.Mutex>()
    private val backgroundSlots = kotlinx.coroutines.sync.Semaphore(12)

    private fun request(account: StalkerAccount, params: Map<String, String>, authorised: Boolean, bearer: String? = null): JsonElement? {
        val url = account.apiUrl.newBuilder().apply {
            params.forEach { (k, v) -> addQueryParameter(k, v) }
            addQueryParameter("JsHttpRequest", "1-xml")
        }.build()
        // Handshake form 0: the MAC cookie URL-encoded as MAG boxes send it; the other forms send it plain.
        val zone = java.util.TimeZone.getDefault().id
        val cookie = if ((handshakeForm[account.key] ?: 0) == 0) "mac=${encode(account.mac)}; stb_lang=en; timezone=${encode(zone)}"
        else "mac=${account.mac}; stb_lang=en; timezone=$zone"
        val builder = Request.Builder().url(url).get()
            .header("User-Agent", USER_AGENT)
            .header("X-User-Agent", "Model: MAG250; Link: WiFi")
            .header("Referer", refererFor(account.apiUrl))
            .header("Accept", "*/*")
            .header("Cookie", cookie)
        (if (authorised) tokens[account.key] else bearer)?.let { builder.header("Authorization", "Bearer $it") }
        val started = System.currentTimeMillis()
        http.newCall(builder.build()).execute().use { response ->
            val body = response.body.string()
            // Debug builds only: which portal request took how long (no addresses, MAC or tokens).
            if (debugLog) android.util.Log.i("StreamsStalker", "${params["type"]}/${params["action"]} p=${params["p"] ?: "-"} -> ${response.code} ${body.length}B in ${System.currentTimeMillis() - started} ms")
            if (response.code == 429 || response.code == 503) {
                throw Busy(response.header("Retry-After")?.trim()?.toLongOrNull()?.coerceIn(1, 30)?.times(1000))
            }
            if (!authorised && (response.code == 401 || response.code == 403)) throw UserFacingException("the portal refused the connection, HTTP ${response.code}")
            if (response.code == 401 || response.code == 403 || body.contains("Authorization failed", ignoreCase = true)) return AUTH_FAILED
            if (!response.isSuccessful) throw UserFacingException("The portal answered HTTP ${response.code}.")
            val root = parseRoot(body) ?: throw UserFacingException("The portal sent an answer that is not understood.")
            return root["js"]
        }
    }

    /** The answer's JSON, also when the portal puts PHP notices or a byte-order mark in front of it. */
    private fun parseRoot(body: String): JsonObject? =
        runCatching { json.parseToJsonElement(body) }.getOrNull() as? JsonObject
            ?: body.indexOf('{').takeIf { it > 0 }?.let { start ->
                runCatching { json.parseToJsonElement(body.substring(start, body.lastIndexOf('}') + 1)) }.getOrNull() as? JsonObject
            }

    private fun encode(value: String) = java.net.URLEncoder.encode(value, "UTF-8")

    private fun absolute(account: StalkerAccount, path: String?): String? {
        val p = path?.trim()?.takeIf { it.isNotEmpty() && it != "null" } ?: return null
        if (p.startsWith("http", ignoreCase = true)) return p
        val base = account.apiUrl
        val root = "${base.scheme}://${base.host}:${base.port}"
        if (p.startsWith("/")) return root + p
        // A bare file name ("14349.png") is a channel logo in the portal's logo folder, as MAG boxes load it.
        if ('/' !in p) return root + portalPath(base) + "/misc/logos/320/" + p
        return "$root/$p"
    }

    private fun JsonObject.str(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it !is JsonNull }?.contentOrNull

    private fun parseDate(text: String?): Long? {
        val t = text?.trim()?.takeIf { it.isNotEmpty() && it != "0000-00-00 00:00:00" } ?: return null
        t.toLongOrNull()?.let { return if (it > 100_000_000_000L) it else it * 1000 }
        return runCatching { java.text.SimpleDateFormat("yyyy-MM-dd HH:mm:ss", java.util.Locale.US).parse(t)?.time }.getOrNull()
            ?: runCatching { java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.US).parse(t)?.time }.getOrNull()
    }

    companion object {
        /** The client MAG set-top boxes send; Stalker portals refuse others. */
        const val USER_AGENT = "Mozilla/5.0 (QtEmbedded; U; Linux; C) AppleWebKit/533.3 (KHTML, like Gecko) MAG200 stbapp ver: 2 rev: 250 Safari/533.3"
        private const val VER = "ImageDescription: 0.2.18-r23-250; ImageDate: Thu Sep 13 11:31:16 EEST 2018; PORTAL version: 5.6.2; API Version: JS API version: 343; STB API version: 146; Player Engine version: 0x58c"
        private val AUTH_FAILED = JsonPrimitive("__auth_failed__")
        private const val BLOCKED = "The portal refused this MAC address"
        /** Handshake forms: 0 encoded MAC cookie, 1 plain cookie, 2 plain cookie with the client's own token. */
        private const val HANDSHAKES = 3
        /** Background requests wait this long after the last request the user is waiting for. */
        private const val YIELD_MS = 1_500L
        /** Channel list pages per group at most (14 or more channels a page). */
        private const val MAX_CHANNEL_PAGES = 300

        /**
         * Catch-up days of a channel with an archive. Ministra gives the length in hours (24, 72, 168…); panels that
         * emulate a portal (XUI) give days (1…14): values under 24 are taken as days. No length: the usual week.
         */
        fun archiveDaysOf(hasArchive: Boolean, duration: String?): Int {
            if (!hasArchive) return 0
            val value = duration?.toIntOrNull()?.takeIf { it > 0 } ?: return 7
            return (if (value < 24) value else (value + 23) / 24).coerceIn(1, 30)
        }

        fun normalizeMac(input: String): String? {
            val hex = input.trim().uppercase().replace("-", ":").replace(".", ":")
            val compact = hex.replace(":", "")
            if (compact.length != 12 || !compact.all { it in '0'..'9' || it in 'A'..'F' }) return null
            return compact.chunked(2).joinToString(":")
        }

        /**
         * API addresses to try for a portal address as providers write it ("http://host:port/c/",
         * "http://host/stalker_portal/c/", "http://host:port"), most likely first.
         */
        fun apiCandidates(input: String): List<HttpUrl> {
            var text = input.trim()
            if (text.isEmpty()) return emptyList()
            if (!text.startsWith("http://", true) && !text.startsWith("https://", true)) text = "http://$text"
            val url = text.toHttpUrlOrNull() ?: return emptyList()
            val root = "${url.scheme}://${url.host}:${url.port}"
            val path = url.encodedPath.trimEnd('/')
            val list = mutableListOf<String>()
            if (path.endsWith("load.php") || path.endsWith("portal.php")) list += root + path
            if (path.contains("stalker_portal")) list += root + path.substringBefore("stalker_portal") + "stalker_portal/server/load.php"
            val beforeC = path.removeSuffix("/c").trimEnd('/')
            list += "$root$beforeC/portal.php"
            list += "$root$beforeC/server/load.php"
            list += "$root/stalker_portal/server/load.php"
            list += "$root/portal.php"
            return list.distinct().mapNotNull { it.toHttpUrlOrNull() }
        }

        /** The portal's folder: "/stalker_portal" for …/stalker_portal/server/load.php, "" for /portal.php. */
        fun portalPath(api: HttpUrl): String {
            val path = api.encodedPath
            return when {
                path.contains("/server/load.php") -> path.substringBefore("/server/load.php")
                else -> path.substringBeforeLast('/')
            }
        }

        private fun refererFor(api: HttpUrl): String {
            val path = api.encodedPath
            val base = when {
                path.contains("/server/load.php") -> path.substringBefore("/server/load.php") + "/c/"
                else -> path.substringBeforeLast('/') + "/c/"
            }
            return "${api.scheme}://${api.host}:${api.port}$base"
        }

        /** A movie command: /media/<id>.mpg (not a file command, /media/file_<id>.mpg). */
        private val MOVIE_CMD = Regex("^/media/(\\d+)\\.mpg")

        private fun md5(s: String) = hash("MD5", s)
        private fun sha256(s: String) = hash("SHA-256", s)
        private fun hash(algorithm: String, s: String): String =
            MessageDigest.getInstance(algorithm).digest(s.toByteArray()).joinToString("") { "%02x".format(it) }
    }
}
