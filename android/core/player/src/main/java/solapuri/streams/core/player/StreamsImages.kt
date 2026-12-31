package solapuri.streams.core.player

import android.content.Context
import android.content.pm.ApplicationInfo
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.IntSize
import coil3.ImageLoader
import coil3.SingletonImageLoader
import coil3.disk.DiskCache
import coil3.disk.directory
import coil3.memory.MemoryCache
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import coil3.bitmapFactoryMaxParallelism
import coil3.intercept.Interceptor
import coil3.request.ImageRequest
import coil3.request.ImageResult
import coil3.request.allowRgb565
import coil3.request.crossfade
import coil3.size.Dimension
import coil3.util.DebugLogger
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import okhttp3.Dispatcher
import solapuri.streams.core.data.appGraph
import java.io.IOException
import java.net.ConnectException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

/**
 * The app-wide image loader for posters, covers and channel logos (used by Compose screens and the player
 * overlay alike): a fast artwork HTTP client (short timeouts, high per-host concurrency, dead-host fast-fail),
 * a 25% memory cache and a disk cache of 2 % of the storage (at most 256 MB). Debug builds log failed image requests.
 */
object StreamsImages {
    /** A host is skipped for this long after [DEAD_AFTER] failures in a row (one slow picture is not a dead host). */
    private const val DEAD_HOST_TTL_MS = 30_000L
    private const val DEAD_AFTER = 4
    private const val MAX_DEAD_HOSTS = 200

    fun newImageLoader(context: Context): ImageLoader {
        val app = context.applicationContext
        val deadHosts = ConcurrentHashMap<String, Long>()
        val failures = ConcurrentHashMap<String, Int>()
        val imageClient = app.appGraph.httpClient.newBuilder()
            .connectTimeout(3, TimeUnit.SECONDS)
            .readTimeout(6, TimeUnit.SECONDS)
            .callTimeout(7, TimeUnit.SECONDS)
            .retryOnConnectionFailure(false)
            .dispatcher(Dispatcher().apply {
                maxRequests = 64
                maxRequestsPerHost = 16
            })
            .addInterceptor { chain ->
                val req = chain.request()
                val key = "${req.url.host}:${req.url.port}"
                val now = System.currentTimeMillis()
                val failedAt = deadHosts[key]
                if (failedAt != null && now - failedAt < DEAD_HOST_TTL_MS) {
                    throw IOException("Artwork host temporarily unreachable ($key)")
                }
                try {
                    chain.proceed(req).also { failures.remove(key) }
                } catch (e: IOException) {
                    if (e is UnknownHostException || e is ConnectException || e is SocketTimeoutException || e.cause is SocketTimeoutException) {
                        if (deadHosts.size >= MAX_DEAD_HOSTS) deadHosts.clear()
                        val inARow = (failures[key] ?: 0) + 1
                        failures[key] = inARow
                        if (inARow >= DEAD_AFTER || e is UnknownHostException) deadHosts[key] = System.currentTimeMillis()
                    }
                    throw e
                }
            }
            .build()
        val isTv = solapuri.streams.core.data.DeviceKind.isTv(app)
        return ImageLoader.Builder(app)
            .components {
                add(ShownSize)
                add(OkHttpNetworkFetcherFactory(callFactory = { imageClient }))
            }
            .memoryCache { MemoryCache.Builder().maxSizePercent(app, 0.25).build() }
            .diskCache {
                DiskCache.Builder()
                    .directory(app.cacheDir.resolve("artwork"))
                    // 2 % of the storage, at most 256 MB: a Fire TV Stick has 5 GB for everything.
                    .maxSizePercent(0.02)
                    .maximumMaxSizeBytes(256L * 1024 * 1024)
                    .build()
            }
            // Parallel decoding keeps poster grids snappy while scrolling; TV disables crossfade and prefers RGB565.
            .bitmapFactoryMaxParallelism(4)
            .apply {
                if (isTv) {
                    crossfade(false)
                    allowRgb565(true)
                } else {
                    crossfade(120)
                    // Phones with little memory: half the memory per picture.
                    if ((app.getSystemService(Context.ACTIVITY_SERVICE) as android.app.ActivityManager).isLowRamDevice) allowRgb565(true)
                }
            }
            .apply { if (app.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) logger(DebugLogger()) }
            .build()
    }

    /** TMDB pictures (most providers' posters) are asked for in the size they are shown: much less to download. */
    private object ShownSize : Interceptor {
        override suspend fun intercept(chain: Interceptor.Chain): ImageResult {
            val width = (chain.size.width as? Dimension.Pixels)?.px
            val smaller = (chain.request.data as? String)?.let { url -> width?.let { tmdbSized(url, it) } } ?: return chain.proceed()
            return chain.withRequest(chain.request.newBuilder().data(smaller).build()).proceed()
        }
    }

    private val TMDB = Regex("""^(https?://image\.tmdb\.org/t/p/)([^/]+)(/.+)$""", RegexOption.IGNORE_CASE)
    private val TMDB_WIDTHS = listOf(92, 154, 185, 342, 500, 780, 1280)

    /** [url] at the smallest TMDB size that still fills [width] pixels, or null when it is not a larger TMDB picture. */
    internal fun tmdbSized(url: String, width: Int): String? {
        val (start, size, path) = TMDB.find(url)?.destructured ?: return null
        val wanted = TMDB_WIDTHS.firstOrNull { it >= width * 0.9f } ?: return null
        val now = Regex("""^[wh](\d+)""").find(size)?.groupValues?.get(1)?.toIntOrNull() ?: Int.MAX_VALUE // "original"
        return if (now > wanted) "${start}w$wanted$path" else null
    }
}

/**
 * Loads the pictures of the next two screens of a poster grid while the user looks at this one, at the size the tiles
 * show them, so they are there when they scroll in.
 */
@Composable
fun PrefetchPosters(grid: LazyGridState, count: Int, decodeSize: IntSize, poster: (Int) -> String?) {
    val context = LocalContext.current
    val last by remember(grid) { derivedStateOf { grid.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0 } }
    val asked = remember(grid) { intArrayOf(-1) } // each picture once, however often the list is scrolled
    val scrolling = grid.isScrollInProgress
    LaunchedEffect(last, count, scrolling) {
        // Only while the list rests: decoding pictures ahead during a fling takes the processor from the scrolling.
        if (count == 0 || scrolling) return@LaunchedEffect
        delay(120)
        val ahead = grid.layoutInfo.visibleItemsInfo.size.coerceIn(6, 24) * 2
        val from = maxOf(last, asked[0]) + 1
        val to = minOf(last + ahead, count - 1)
        if (from > to) return@LaunchedEffect
        asked[0] = to
        val urls = (from..to).mapNotNull { poster(it)?.takeIf(String::isNotBlank) }
        withContext(Dispatchers.Default) {
            val loader = SingletonImageLoader.get(context)
            urls.forEach { loader.enqueue(ImageRequest.Builder(context).data(it).size(decodeSize.width, decodeSize.height).build()) }
        }
    }
}
