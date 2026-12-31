@file:OptIn(kotlinx.cinterop.ExperimentalForeignApi::class)

package solapuri.streams.source.xtream

import kotlinx.cinterop.readBytes
import okio.Buffer
import okio.BufferedSource
import okio.FileSystem
import okio.IOException
import okio.Path.Companion.toPath
import okio.buffer
import platform.Foundation.HTTPShouldHandleCookies
import platform.Foundation.NSData
import platform.Foundation.NSError
import platform.Foundation.NSFileManager
import platform.Foundation.NSHTTPURLResponse
import platform.Foundation.NSMutableURLRequest
import platform.Foundation.NSTemporaryDirectory
import platform.Foundation.NSURL
import platform.Foundation.NSURLRequest
import platform.Foundation.NSURLRequestReloadIgnoringLocalCacheData
import platform.Foundation.NSURLSession
import platform.Foundation.NSURLSessionConfiguration
import platform.Foundation.NSURLSessionDataDelegateProtocol
import platform.Foundation.NSURLSessionDataTask
import platform.Foundation.NSURLSessionTask
import platform.Foundation.NSURLSessionTaskDelegateProtocol
import platform.Foundation.NSUUID
import platform.Foundation.dataTaskWithRequest
import platform.Foundation.downloadTaskWithRequest
import platform.Foundation.setValue
import platform.Foundation.valueForHTTPHeaderField
import platform.darwin.DISPATCH_TIME_FOREVER
import platform.darwin.NSObject
import platform.darwin.dispatch_semaphore_create
import platform.darwin.dispatch_semaphore_signal
import platform.darwin.dispatch_semaphore_wait

/**
 * [SourceHttp] over NSURLSession, set up like the Android OkHttp client: 60 s without data = timeout, redirects
 * followed, no cookie store or cache; a missing User-Agent header gets [userAgent]. Bodies are downloaded to a
 * temporary file first (playlists and guides can be hundreds of MB) and read from there; closing deletes it.
 */
class UrlSessionSourceHttp(private val userAgent: (String) -> String) : SourceHttp {
    private val session = NSURLSession.sessionWithConfiguration(
        NSURLSessionConfiguration.ephemeralSessionConfiguration.apply {
            timeoutIntervalForRequest = 60.0
            HTTPShouldSetCookies = false
            URLCache = null
            requestCachePolicy = NSURLRequestReloadIgnoringLocalCacheData
        },
        delegate = Redirects(userAgent),
        delegateQueue = null,
    )

    override fun get(url: HttpUrl, headers: Map<String, String>): SourceResponse {
        val nsUrl = NSURL.URLWithString(url.toString()) ?: throw IOException("Invalid address")
        val request = NSMutableURLRequest(uRL = nsUrl)
        request.HTTPShouldHandleCookies = false
        headers.forEach { (k, v) -> request.setValue(v, forHTTPHeaderField = k) }
        if (headers.keys.none { it.equals("User-Agent", ignoreCase = true) }) request.setValue(userAgent(url.toString()), forHTTPHeaderField = "User-Agent")

        val done = dispatch_semaphore_create(0)
        var file: String? = null
        var status = 0
        var charset: String? = null
        var answer: NSHTTPURLResponse? = null
        var failure: String? = null
        session.downloadTaskWithRequest(request) { location, response, error ->
            if (location != null) {
                // The download is deleted when this handler returns: keep it.
                val target = NSTemporaryDirectory() + "src-" + NSUUID().UUIDString
                if (NSFileManager.defaultManager.moveItemAtURL(location, NSURL.fileURLWithPath(target), null)) file = target
            }
            (response as? NSHTTPURLResponse)?.let {
                status = it.statusCode.toInt()
                charset = it.textEncodingName
                answer = it
            }
            failure = error?.localizedDescription
            dispatch_semaphore_signal(done)
        }.resume()
        dispatch_semaphore_wait(done, DISPATCH_TIME_FOREVER)

        val path = file
        if (failure != null || path == null) {
            path?.let { FileSystem.SYSTEM.delete(it.toPath(), mustExist = false) }
            throw IOException(failure ?: "No answer from the server")
        }
        return FileResponse(status, path, charset, answer)
    }

    /** Only the beginning is wanted: the task is stopped as soon as it is there (a live stream never ends). */
    override fun head(url: HttpUrl, headers: Map<String, String>, bytes: Long): String {
        val nsUrl = NSURL.URLWithString(url.toString()) ?: throw IOException("Invalid address")
        val request = NSMutableURLRequest(uRL = nsUrl)
        headers.forEach { (k, v) -> request.setValue(v, forHTTPHeaderField = k) }
        if (headers.keys.none { it.equals("User-Agent", ignoreCase = true) }) request.setValue(userAgent(url.toString()), forHTTPHeaderField = "User-Agent")
        val start = StartOnly(bytes)
        val own = NSURLSession.sessionWithConfiguration(NSURLSessionConfiguration.ephemeralSessionConfiguration.apply { timeoutIntervalForRequest = 15.0 }, delegate = start, delegateQueue = null)
        own.dataTaskWithRequest(request).resume()
        dispatch_semaphore_wait(start.done, DISPATCH_TIME_FOREVER)
        own.invalidateAndCancel()
        return start.text.readUtf8()
    }
}

/** A redirect to another server gets that server's User-Agent: the playlist's name stays with its own server. */
private class Redirects(private val userAgent: (String) -> String) : NSObject(), NSURLSessionTaskDelegateProtocol {
    override fun URLSession(session: NSURLSession, task: NSURLSessionTask, willPerformHTTPRedirection: NSHTTPURLResponse, newRequest: NSURLRequest, completionHandler: (NSURLRequest?) -> Unit) {
        val from = task.originalRequest
        val own = from?.URL?.absoluteString?.let(userAgent)
        val to = newRequest.URL?.absoluteString
        if (to == null || own == null || from.valueForHTTPHeaderField("User-Agent") != own) return completionHandler(newRequest) // the caller's own
        completionHandler((newRequest.mutableCopy() as NSMutableURLRequest).apply { setValue(userAgent(to), forHTTPHeaderField = "User-Agent") })
    }
}

private class StartOnly(private val wanted: Long) : NSObject(), NSURLSessionDataDelegateProtocol {
    val done = dispatch_semaphore_create(0)
    val text = Buffer()

    override fun URLSession(session: NSURLSession, dataTask: NSURLSessionDataTask, didReceiveData: NSData) {
        val size = minOf(didReceiveData.length.toLong(), wanted - text.size).toInt()
        if (size > 0) text.write(didReceiveData.bytes!!.readBytes(size))
        if (text.size >= wanted) dataTask.cancel()
    }

    override fun URLSession(session: NSURLSession, task: NSURLSessionTask, didCompleteWithError: NSError?) {
        dispatch_semaphore_signal(done)
    }
}

private class FileResponse(code: Int, private val path: String, private val charset: String?, private val answer: NSHTTPURLResponse?) : SourceResponse(code) {
    override fun header(name: String): String? = answer?.valueForHTTPHeaderField(name)

    private var opened: BufferedSource? = null

    override val body: BufferedSource
        get() = opened ?: FileSystem.SYSTEM.source(path.toPath()).buffer().also { opened = it }

    /** UTF-8 (a BOM is skipped) unless the server names ISO-8859-1 / Latin-1. */
    override fun readText(): String {
        val bytes = body.readByteArray()
        val latin1 = charset?.lowercase()?.let { it == "iso-8859-1" || it == "latin1" || it == "us-ascii" } == true
        if (latin1) return CharArray(bytes.size) { (bytes[it].toInt() and 0xFF).toChar() }.concatToString()
        val bom = bytes.size >= 3 && bytes[0] == 0xEF.toByte() && bytes[1] == 0xBB.toByte() && bytes[2] == 0xBF.toByte()
        return bytes.decodeToString(if (bom) 3 else 0, bytes.size)
    }

    // shortcut: UTF-8 lines ("\n" or "\r\n"); M3U playlists are UTF-8. Add charset/"\r" handling if a provider differs.
    override fun lineReader(): () -> String? = { body.readUtf8Line() }

    override fun close() {
        runCatching { opened?.close() }
        FileSystem.SYSTEM.delete(path.toPath(), mustExist = false)
    }
}
