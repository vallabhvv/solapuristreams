package solapuri.streams.source.xtream

import okio.BufferedSource

/**
 * Blocking HTTP GET used by the playlist and portal clients (call it off the main thread).
 * Android: OkHttp (`OkHttpSourceHttp`); iOS: Foundation's URL loading. Network failures throw okio.IOException.
 */
interface SourceHttp {
    fun get(url: HttpUrl, headers: Map<String, String> = emptyMap()): SourceResponse

    /** The first [bytes] of an answer as text, without waiting for the rest (it may be an endless live stream). */
    fun head(url: HttpUrl, headers: Map<String, String>, bytes: Long): String =
        get(url, headers).use { r -> r.body.apply { request(bytes) }.buffer.snapshot().let { it.substring(0, minOf(it.size, bytes.toInt())) }.utf8() }
}

/** One response; closing it releases the connection. Read the body one way only. */
abstract class SourceResponse(val code: Int) : AutoCloseable {
    val isSuccessful: Boolean get() = code in 200..299

    open fun header(name: String): String? = null

    /** Raw bytes. */
    abstract val body: BufferedSource

    /** The whole body as text, decoded with the server's charset (UTF-8 when it names none). */
    abstract fun readText(): String

    /** Line reader over the body (same decoding as [readText]); returns null at the end. */
    abstract fun lineReader(): () -> String?
}
