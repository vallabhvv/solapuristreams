package solapuri.streams.source.xtream

import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.test.runTest
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test

class XtreamClientTest {

    private val server = MockWebServer()
    private lateinit var client: XtreamClient
    private lateinit var credentials: XtreamCredentials

    @Before
    fun setUp() {
        server.start()
        client = XtreamClient(OkHttpClient())
        credentials = XtreamCredentials(XtreamUrls.normalizeServer(server.url("/").toString())!!, "user", "p@ss")
    }

    @After
    fun tearDown() = server.close()

    private fun respond(body: String, code: Int = 200) =
        server.enqueue(MockResponse.Builder().code(code).body(body).build())

    @Test
    fun authenticateParsesAccount() = runTest {
        respond(
            """{"user_info":{"username":"user","auth":1,"status":"Active","exp_date":"1767225600","is_trial":"0",
               "active_cons":"0","max_connections":"2","allowed_output_formats":["m3u8","ts"]},
               "server_info":{"url":"example","port":"8080"}}""",
        )
        val account = client.authenticate(credentials)
        assertEquals("Active", account.status)
        assertEquals(1767225600L, account.expiresAtEpochSec)
        assertEquals(2, account.maxConnections)
        assertEquals(listOf("m3u8", "ts"), account.allowedOutputFormats)
        assertEquals(null, account.serverTimezone)
        val request = server.takeRequest()
        assertEquals("/player_api.php", request.url.encodedPath)
        assertEquals("user", request.url.queryParameter("username"))
        assertEquals("p@ss", request.url.queryParameter("password"))
        assertNull(request.url.queryParameter("action"))
    }

    @Test
    fun authenticateRejectsWrongPasswordExpiredAndNonXtream() = runTest {
        respond("""{"user_info":{"auth":0}}""")
        expectReason(XtreamException.Reason.AUTH) { client.authenticate(credentials) }

        respond("""{"user_info":{"auth":"1","status":"Expired"}}""")
        expectReason(XtreamException.Reason.ACCOUNT) { client.authenticate(credentials) }

        respond("<html><body>Welcome</body></html>")
        expectReason(XtreamException.Reason.PROTOCOL) { client.authenticate(credentials) }

        respond("", code = 403)
        expectReason(XtreamException.Reason.AUTH) { client.authenticate(credentials) }
    }

    @Test
    fun liveStreamsAreParsedLenientlyAndInvalidItemsSkipped() = runTest {
        respond(
            """
            [
              {"num":1,"name":"News HD","stream_type":"live","stream_id":101,"stream_icon":"http://i/1.png",
               "epg_channel_id":"news.uk","category_id":"5","tv_archive":1,"tv_archive_duration":"7"},
              {"num":"2","name":"Sports","stream_id":"102","stream_icon":"","category_id":null,"tv_archive":"0"},
              {"name":"broken entry without id"}
            ]
            """.trimIndent(),
        )
        val streams = client.liveStreams(credentials).toList()
        assertEquals(2, streams.size)
        assertEquals(XtreamLiveStream("101", "News HD", "http://i/1.png", "5", "news.uk", 1, 7), streams[0])
        assertEquals(XtreamLiveStream("102", "Sports", null, null, null, 2, 0), streams[1])
        assertEquals("get_live_streams", server.takeRequest().url.queryParameter("action"))
    }

    @Test
    fun objectShapedListAndEmptyBodyAreHandled() = runTest {
        respond("""{"0":{"stream_id":"7","name":"Film","container_extension":"mkv","rating":"7.5","added":"1700000000"}}""")
        val vod = client.vodStreams(credentials).toList().single()
        assertEquals("mkv", vod.containerExtension)
        assertEquals(7.5, vod.rating!!, 0.0001)
        assertEquals(1700000000L, vod.addedEpochSec)

        respond("")
        assertTrue(client.seriesList(credentials).toList().isEmpty())
    }

    @Test
    fun seriesInfoHandlesEpisodesKeyedBySeasonAndEmptyInfoArrays() = runTest {
        respond(
            """
            {"seasons":[],"info":{"name":"Show","cover":"http://c","plot":"P","backdrop_path":["http://b1","http://b2"]},
             "episodes":{
               "2":[{"id":"21","episode_num":"1","title":"S2E1","container_extension":"mp4","info":[]}],
               "1":[{"id":"12","episode_num":2,"title":"S1E2","container_extension":"mkv","info":{"duration_secs":"1500","plot":"x"}},
                    {"id":"11","episode_num":1,"title":"S1E1","container_extension":"mkv","season":1,"info":{"movie_image":"http://e"}}]
             }}
            """.trimIndent(),
        )
        val info = client.seriesInfo(credentials, "9")
        assertEquals(listOf(1, 2), info.seasons)
        assertEquals(listOf("11", "12", "21"), info.episodes.map { it.id })
        assertEquals(1500, info.episodes[1].durationSecs)
        assertEquals("http://e", info.episodes[0].image)
        assertEquals("http://b1", info.backdrop)
        val request = server.takeRequest()
        assertEquals("get_series_info", request.url.queryParameter("action"))
        assertEquals("9", request.url.queryParameter("series_id"))
    }

    @Test
    fun urlNormalisationAndStreamUrls() {
        assertEquals("http://example.com:8080/", XtreamUrls.normalizeServer(" example.com:8080 ").toString())
        assertEquals("https://tv.example/", XtreamUrls.normalizeServer("https://tv.example/player_api.php?x=1").toString())
        assertEquals("http://h.example/panel/", XtreamUrls.normalizeServer("http://h.example/panel/get.php").toString())
        assertNull(XtreamUrls.normalizeServer("ftp://nope"))
        assertNull(XtreamUrls.normalizeServer("   "))

        val fromM3u = XtreamUrls.credentialsFromM3uUrl("http://h.example:80/get.php?username=a&password=b&type=m3u_plus&output=ts")
        assertNotNull(fromM3u)
        assertEquals("a", fromM3u!!.username)
        assertEquals("b", fromM3u.password)
        assertNull(XtreamUrls.credentialsFromM3uUrl("http://h.example/list.m3u"))

        val c = XtreamCredentials(XtreamUrls.normalizeServer("http://h.example:8080")!!, "u s", "p/w")
        assertEquals("http://h.example:8080/live/u%20s/p%2Fw/101.ts", XtreamUrls.live(c, "101", "ts"))
        assertEquals("http://h.example:8080/movie/u%20s/p%2Fw/7.mkv", XtreamUrls.movie(c, "7", "mkv"))
        assertEquals("http://h.example:8080/series/u%20s/p%2Fw/21.mp4", XtreamUrls.episode(c, "21", null))
        assertTrue(c.toString().contains("password=***"))
    }

    @Test
    fun timeshiftUrlUsesServerTimezone() {
        val c = XtreamCredentials(XtreamUrls.normalizeServer("http://h.example:8080")!!, "u", "p")
        val noonUtc = 1_795_608_000_000L // 2026-11-25 12:00 UTC
        assertEquals("http://h.example:8080/timeshift/u/p/60/2026-11-25:12-00/101.ts", XtreamUrls.timeshift(c, "101", noonUtc, 60, null))
        assertEquals("http://h.example:8080/timeshift/u/p/45/2026-11-25:17-30/101.ts", XtreamUrls.timeshift(c, "101", noonUtc, 45, "Asia/Kolkata"))
        assertEquals("http://h.example:8080/timeshift/u/p/1/2026-11-25:12-00/7.ts", XtreamUrls.timeshift(c, "7", noonUtc, 0, "UTC"))
    }

    @Test
    fun authenticateReadsServerTimezone() = runTest {
        respond("""{"user_info":{"auth":1,"status":"Active"},"server_info":{"timezone":"Europe/London"}}""")
        assertEquals("Europe/London", client.authenticate(credentials).serverTimezone)
    }

    private suspend fun expectReason(reason: XtreamException.Reason, block: suspend () -> Unit) {
        try {
            block()
            fail("Expected XtreamException($reason)")
        } catch (e: XtreamException) {
            assertEquals(reason, e.reason)
        }
    }
}
