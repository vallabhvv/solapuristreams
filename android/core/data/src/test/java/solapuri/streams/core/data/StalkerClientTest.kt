package solapuri.streams.core.data

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.ResponseBody.Companion.toResponseBody
import solapuri.streams.core.data.stalker.StalkerClient

class StalkerClientTest {

    @Test
    fun normalisesMacAddresses() {
        assertEquals("00:1A:79:AB:CD:EF", StalkerClient.normalizeMac("00:1a:79:ab:cd:ef"))
        assertEquals("00:1A:79:AB:CD:EF", StalkerClient.normalizeMac(" 00-1A-79-AB-CD-EF "))
        assertEquals("00:1A:79:AB:CD:EF", StalkerClient.normalizeMac("001A79ABCDEF"))
        assertNull(StalkerClient.normalizeMac("00:1A:79:AB:CD"))
        assertNull(StalkerClient.normalizeMac("00:1A:79:AB:CD:XZ"))
    }

    @Test
    fun findsApiAddressesForCommonPortalForms() {
        val c = StalkerClient.apiCandidates("http://example.com:8080/c/").map { it.toString() }
        assertEquals("http://example.com:8080/portal.php", c.first())
        assertTrue("http://example.com:8080/server/load.php" in c)
        assertTrue("http://example.com:8080/stalker_portal/server/load.php" in c)

        val s = StalkerClient.apiCandidates("example.com/stalker_portal/c/").map { it.toString() }
        assertEquals("http://example.com/stalker_portal/server/load.php", s.first())

        val direct = StalkerClient.apiCandidates("http://example.com:88/portal.php").map { it.toString() }
        assertEquals("http://example.com:88/portal.php", direct.first())

        assertTrue(StalkerClient.apiCandidates("   ").isEmpty())
    }

    /** A portal that answers through [answer] (no network), keyed by the request's "action". */
    private fun portal(answer: (okhttp3.HttpUrl) -> String) = StalkerClient(
        okhttp3.OkHttpClient.Builder().addInterceptor { chain ->
            val url = chain.request().url
            val body = if (url.queryParameter("action") == "handshake") """{"js":{"token":"T"}}""" else answer(url)
            okhttp3.Response.Builder().request(chain.request()).protocol(okhttp3.Protocol.HTTP_1_1).code(200).message("OK")
                .body(body.toResponseBody(null)).build()
        }.build(),
    )

    private val account = solapuri.streams.core.data.stalker.StalkerAccount(
        "http://portal.example/portal.php".toHttpUrl(), "00:1A:79:00:00:01",
    )

    @Test
    fun channelsComeGroupByGroupWhenTheOneCallListIsEmpty() = kotlinx.coroutines.runBlocking {
        val client = portal { url ->
            when (url.queryParameter("action")) {
                "get_profile" -> """{"js":{"status":0}}"""
                "get_all_channels" -> """{"js":{"total_items":0,"data":[]}}"""
                "get_ordered_list" -> {
                    val genre = url.queryParameter("genre")
                    val page = url.queryParameter("p")
                    when {
                        genre == "1" && page == "1" -> """{"js":{"total_items":3,"data":[{"id":"10","name":"A","cmd":"ffrt http://l/ch/10"},{"id":"11","name":"B","cmd":"","cmds":[{"id":"5","url":"ffrt http://l/ch/11"}]}]}}"""
                        genre == "1" && page == "2" -> """{"js":{"total_items":3,"data":[{"id":"12","name":"C","cmd":"ffrt http://l/ch/12","tv_genre_id":"1"}]}}"""
                        // PHP notices in front of the JSON.
                        genre == "2" -> "<br /><b>Notice</b>: x<br />\n" + """{"js":{"total_items":1,"data":[{"id":"20","name":"D","cmd":"ffrt http://l/ch/20"}]}}"""
                        else -> """{"js":{"total_items":0,"data":[]}}"""
                    }
                }
                else -> """{"js":[]}"""
            }
        }
        val channels = client.channels(account, listOf(solapuri.streams.core.data.stalker.StalkerGenre("1", "News"), solapuri.streams.core.data.stalker.StalkerGenre("2", "Sport")))
        assertEquals(listOf("10", "11", "12", "20"), channels.map { it.id })
        assertEquals("ffrt http://l/ch/11", channels[1].cmd)
        assertEquals(listOf("1", "1", "1", "2"), channels.map { it.genreId })
    }

    @Test
    fun catchUpDaysFromTheArchiveLength() {
        assertEquals(0, StalkerClient.archiveDaysOf(false, "168"))
        assertEquals(7, StalkerClient.archiveDaysOf(true, "168")) // hours (Ministra)
        assertEquals(2, StalkerClient.archiveDaysOf(true, "36"))
        assertEquals(5, StalkerClient.archiveDaysOf(true, "5")) // days (XUI)
        assertEquals(7, StalkerClient.archiveDaysOf(true, null))
    }

    @Test
    fun channelsMarkedWithArchiveGetCatchUp() = kotlinx.coroutines.runBlocking {
        val client = portal { url ->
            when (url.queryParameter("action")) {
                "get_all_channels" -> """{"js":{"data":[
                    {"id":"1","name":"A","cmd":"ffrt http://l/1","archive":1,"tv_archive_duration":72},
                    {"id":"2","name":"B","cmd":"ffrt http://l/2","tv_archive":"1","tv_archive_duration":"5"},
                    {"id":"3","name":"C","cmd":"ffrt http://l/3","enable_tv_archive":"0"}]}}"""
                else -> """{"js":{}}"""
            }
        }
        assertEquals(listOf(3, 5, 0), client.channels(account).map { it.archiveDays })
    }

    @Test
    fun archiveDayReadsEveryPage() = kotlinx.coroutines.runBlocking {
        val now = System.currentTimeMillis() / 1000 - 86_400
        val client = portal { url ->
            when (url.queryParameter("p")) {
                "1" -> """{"js":{"total_items":3,"max_page_items":2,"data":[
                    {"id":"1","start_timestamp":"${now}","stop_timestamp":"${now + 60}","name":"One"},
                    {"id":"2","start_timestamp":"${now + 60}","stop_timestamp":"${now + 120}","name":"Two","mark_archive":"0"}]}}"""
                "2" -> """{"js":{"total_items":3,"max_page_items":2,"data":[{"id":"3","start_timestamp":"${now + 120}","stop_timestamp":"${now + 180}","name":"Three"}]}}"""
                else -> """{"js":{"data":[]}}"""
            }
        }
        // Two days asked, the same answer each: one copy per programme, the unrecorded one left out.
        assertEquals(listOf("One", "Three"), client.archive(account, "7", 2).sortedBy { it.startMs }.map { it.title })
    }

    @Test
    fun archiveLinkPlaysTheProgrammeOnAtThatTime() = kotlinx.coroutines.runBlocking {
        var linked: String? = null
        val client = portal { url ->
            when (url.queryParameter("action")) {
                "get_simple_data_table" -> """{"js":{"total_items":2,"max_page_items":10,"data":[
                    {"id":"501","name":"News","start_timestamp":"1000","stop_timestamp":"2800","mark_archive":"1"},
                    {"id":"502","name":"Film","start_timestamp":"2800","stop_timestamp":"9000","mark_archive":"1"}]}}"""
                "create_link" -> {
                    linked = url.queryParameter("cmd")
                    """{"js":{"cmd":"ffrt http://archive.example/502.ts"}}"""
                }
                else -> """{"js":{}}"""
            }
        }
        assertEquals("http://archive.example/502.ts", client.archiveLink(account, "7", 3_000_000L))
        assertEquals("auto /media/502.mpg", linked)
    }

    @Test
    fun handshakeFallsBackToTheClientsOwnToken() = kotlinx.coroutines.runBlocking {
        // A portal that answers the usual handshakes with an empty token but accepts the client's own one.
        var bearerSeen: String? = null
        val client = StalkerClient(
            okhttp3.OkHttpClient.Builder().addInterceptor { chain ->
                val request = chain.request()
                val action = request.url.queryParameter("action")
                val body = when {
                    action == "handshake" && request.header("Authorization") == null -> """{"js":{"token":""}}"""
                    action == "handshake" -> """{"js":{}}"""
                    else -> {
                        bearerSeen = request.header("Authorization")
                        """{"js":{"status":0}}"""
                    }
                }
                okhttp3.Response.Builder().request(request).protocol(okhttp3.Protocol.HTTP_1_1).code(200).message("OK")
                    .body(body.toResponseBody(null)).build()
            }.build(),
        )
        val logged = client.login("http://portal.example/c/", "00:1A:79:00:00:01")
        assertEquals("http://portal.example/portal.php", logged.apiUrl.toString())
        assertTrue(bearerSeen!!.startsWith("Bearer ") && bearerSeen!!.length > 20)
    }

    @Test
    fun optionalLoginFieldsOnlyWhenGiven() {
        assertNull(StalkerExtras().toAccountTemplate())
        assertNull(StalkerExtras(login = "  ").toAccountTemplate())
        val t = StalkerExtras(login = " user ", password = "p w", serial = "", deviceId = "ABC").toAccountTemplate()!!
        assertEquals("user", t.login)
        assertEquals("p w", t.password)
        assertNull(t.serial)
        assertEquals("ABC", t.deviceId)
        assertNull(t.deviceId2)
    }
}