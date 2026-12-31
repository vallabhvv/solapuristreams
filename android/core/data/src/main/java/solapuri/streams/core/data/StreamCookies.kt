package solapuri.streams.core.data

import java.util.concurrent.ConcurrentHashMap
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import okhttp3.OkHttpClient

/**
 * Cookies a stream's server sets while it plays (some CDNs give one with the manifest and refuse the pieces without
 * it). Kept in memory, for one player or for the downloads. A Cookie header the playlist or the user gave is sent along with them.
 */
class StreamCookies : CookieJar {
    private val kept = ConcurrentHashMap<String, Cookie>()

    override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) = cookies.forEach { kept["${it.domain}|${it.path}|${it.name}"] = it }

    override fun loadForRequest(url: HttpUrl): List<Cookie> = kept.values.filter { it.matches(url) && it.expiresAt > System.currentTimeMillis() }

    companion object {
        /** OkHttp would replace a given Cookie header by the kept ones: it travels under this name until they are joined. */
        private const val GIVEN = "X-Given-Cookie"

        fun client(base: OkHttpClient): OkHttpClient = base.newBuilder()
            .cookieJar(StreamCookies())
            .addInterceptor { chain ->
                val given = chain.request().header("Cookie") ?: return@addInterceptor chain.proceed(chain.request())
                chain.proceed(chain.request().newBuilder().removeHeader("Cookie").header(GIVEN, given).build())
            }
            .addNetworkInterceptor { chain ->
                val request = chain.request()
                val given = request.header(GIVEN) ?: return@addNetworkInterceptor chain.proceed(request)
                chain.proceed(request.newBuilder().removeHeader(GIVEN).header("Cookie", join(given, request.header("Cookie"))).build())
            }
            .build()

        /** The given cookies, then the kept ones; a cookie the server set since replaces the given one of that name. */
        internal fun join(given: String, kept: String?): String {
            if (kept.isNullOrBlank()) return given
            val set = kept.split(';').map { it.trim().substringBefore('=') }.toSet()
            return (given.split(';').map { it.trim() }.filter { it.isNotEmpty() && it.substringBefore('=') !in set } + kept).joinToString("; ")
        }
    }
}