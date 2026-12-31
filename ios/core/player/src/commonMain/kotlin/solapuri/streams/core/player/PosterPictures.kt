package solapuri.streams.core.player

import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.unit.IntSize
import coil3.SingletonImageLoader
import coil3.compose.LocalPlatformContext
import coil3.intercept.Interceptor
import coil3.request.ImageRequest
import coil3.request.ImageResult
import coil3.size.Dimension
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

/** TMDB pictures (most providers' posters) are asked for in the size they are shown: much less to download. */
internal object ShownSize : Interceptor {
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

/**
 * Loads the pictures of the next two screens of a poster grid while the user looks at this one, at the size the tiles
 * show them, so they are there when they scroll in.
 */
@Composable
fun PrefetchPosters(grid: LazyGridState, count: Int, decodeSize: IntSize, poster: (Int) -> String?) {
    val context = LocalPlatformContext.current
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
