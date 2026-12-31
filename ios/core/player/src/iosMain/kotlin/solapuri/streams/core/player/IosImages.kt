@file:OptIn(kotlinx.cinterop.ExperimentalForeignApi::class, coil3.annotation.ExperimentalCoilApi::class)

package solapuri.streams.core.player

import coil3.ImageLoader
import coil3.PlatformContext
import coil3.disk.DiskCache
import coil3.memory.MemoryCache
import coil3.network.NetworkClient
import coil3.network.NetworkFetcher
import coil3.network.NetworkHeaders
import coil3.network.NetworkRequest
import coil3.network.NetworkResponse
import coil3.network.NetworkResponseBody
import coil3.request.crossfade
import kotlinx.cinterop.readBytes
import kotlinx.coroutines.suspendCancellableCoroutine
import okio.Buffer
import okio.FileSystem
import okio.IOException
import okio.Path.Companion.toPath
import platform.Foundation.NSCachesDirectory
import platform.Foundation.NSData
import platform.Foundation.NSHTTPURLResponse
import platform.Foundation.NSMutableURLRequest
import platform.Foundation.NSSearchPathForDirectoriesInDomains
import platform.Foundation.NSURL
import platform.Foundation.NSURLErrorCancelled
import platform.Foundation.NSURLSession
import platform.Foundation.NSURLSessionConfiguration
import platform.Foundation.NSUserDomainMask
import platform.Foundation.dataTaskWithRequest
import platform.Foundation.setValue
import solapuri.streams.core.data.nowMs
import kotlin.concurrent.Volatile

/**
 * Posters, covers and channel logos on iOS, set up like Android's StreamsImages: short timeouts, a server that does not
 * answer is left alone for a while, a memory cache and a disk cache of at most 256 MB. [userAgent]: by address.
 */
fun iosImageLoader(context: PlatformContext, userAgent: (String) -> String): ImageLoader = ImageLoader.Builder(context)
    .components {
        add(ShownSize)
        add(NetworkFetcher.Factory(networkClient = { UrlSessionImages(userAgent) }))
    }
    .memoryCache { MemoryCache.Builder().maxSizePercent(context, 0.2).build() }
    .diskCache {
        DiskCache.Builder()
            .fileSystem(FileSystem.SYSTEM)
            .directory(((NSSearchPathForDirectoriesInDomains(NSCachesDirectory, NSUserDomainMask, true).first() as String) + "/artwork").toPath())
            .maxSizePercent(0.02)
            .maximumMaxSizeBytes(256L * 1024 * 1024)
            .build()
    }
    .crossfade(120)
    .build()

private class UrlSessionImages(private val userAgent: (String) -> String) : NetworkClient {
    private val session = NSURLSession.sessionWithConfiguration(
        NSURLSessionConfiguration.ephemeralSessionConfiguration.apply {
            timeoutIntervalForRequest = 6.0
            timeoutIntervalForResource = 20.0
            HTTPMaximumConnectionsPerHost = 8
            URLCache = null
        },
    )

    /** Host -> when it failed [DEAD_AFTER] times in a row (replaced as a whole: read from several threads). */
    @Volatile private var dead: Map<String, Long> = emptyMap()
    @Volatile private var failures: Map<String, Int> = emptyMap()

    override suspend fun <T> executeRequest(request: NetworkRequest, block: suspend (response: NetworkResponse) -> T): T {
        val url = NSURL.URLWithString(request.url) ?: throw IOException("Invalid address")
        val host = "${url.host}:${url.port}"
        if (nowMs() - (dead[host] ?: 0L) < DEAD_HOST_TTL_MS) throw IOException("Artwork host temporarily unreachable")
        val call = NSMutableURLRequest(uRL = url)
        request.headers.asMap().forEach { (name, values) -> values.forEach { call.setValue(it, forHTTPHeaderField = name) } }
        call.setValue(userAgent(request.url), forHTTPHeaderField = "User-Agent")
        val asked = nowMs()
        val (data, response) = suspendCancellableCoroutine<Pair<NSData, NSHTTPURLResponse>> { cont ->
            val task = session.dataTaskWithRequest(call) { data, response, error ->
                val http = response as? NSHTTPURLResponse
                val result = if (error == null && data != null && http != null) {
                    failures = failures - host
                    Result.success(data to http)
                } else {
                    if (error?.code != NSURLErrorCancelled) failed(host)
                    Result.failure(IOException(error?.localizedDescription ?: "No answer"))
                }
                if (cont.isActive) cont.resumeWith(result)
            }
            cont.invokeOnCancellation { task.cancel() }
            task.resume()
        }
        val headers = NetworkHeaders.Builder().apply { response.allHeaderFields.forEach { (name, value) -> set(name.toString(), value.toString()) } }.build()
        val size = data.length.toInt()
        val body = Buffer().apply { if (size > 0) write(data.bytes!!.readBytes(size)) }
        return block(NetworkResponse(response.statusCode.toInt(), asked, nowMs(), headers, NetworkResponseBody(body)))
    }

    private fun failed(host: String) {
        val n = (failures[host] ?: 0) + 1
        failures = failures + (host to n)
        if (n >= DEAD_AFTER) dead = dead + (host to nowMs())
    }

    private companion object {
        const val DEAD_HOST_TTL_MS = 30_000L
        const val DEAD_AFTER = 4
    }
}
