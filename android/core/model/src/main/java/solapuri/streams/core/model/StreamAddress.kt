package solapuri.streams.core.model

/**
 * DRM licence details a playlist gives for a stream (Kodi `inputstream.adaptive` properties). The player only uses
 * what the playlist provides: a licence server, or ClearKey keys published with the stream.
 */
data class StreamDrm(
    /** [WIDEVINE], [PLAYREADY] or [CLEARKEY]. */
    val scheme: String,
    /** Licence server address, when the playlist gives one. */
    val licenseUrl: String? = null,
    val licenseHeaders: Map<String, String> = emptyMap(),
    /** ClearKey keys given in the playlist, as the JSON licence response (EME ClearKey format); null if none. */
    val clearKeyResponse: String? = null,
) {
    companion object {
        const val WIDEVINE = "widevine"
        const val PLAYREADY = "playready"
        const val CLEARKEY = "clearkey"
    }
}

/**
 * Stream addresses with their playback properties.
 *
 * M3U playlists attach properties to a stream on extra lines (`#KODIPROP:`, `#EXTVLCOPT:`, `#EXTHTTP:`) or after a `|`
 * at the end of the address (`http://host/a.mpd|User-Agent=X&Referer=Y`). They are stored with the address, one
 * `key=value` per line after it (addresses never contain line breaks), and split again for playback by [decode].
 */
object StreamAddress {
    const val DASH_MIME = "application/dash+xml"
    const val HLS_MIME = "application/x-mpegURL"
    const val SMOOTH_MIME = "application/vnd.ms-sstr+xml"

    /** Header properties are stored as `header:<Name>`. */
    const val HEADER = "header:"
    const val LICENSE_TYPE = "license_type"
    const val LICENSE_KEY = "license_key"
    const val MANIFEST_TYPE = "manifest_type"

    data class Parsed(
        val url: String,
        val headers: Map<String, String> = emptyMap(),
        val drm: StreamDrm? = null,
        /** "mpd", "hls" or null (decided by the address). */
        val manifest: String? = null,
    ) {
        /** Player content type hint: DASH, HLS or null (anything else, detected from the data). */
        val mimeType: String?
            get() {
                val path = url.substringBefore('?').substringBefore('#').lowercase()
                return when {
                    manifest == "mpd" || path.endsWith(".mpd") || "format=mpd" in url.lowercase() -> DASH_MIME
                    manifest == "hls" || path.endsWith(".m3u8") -> HLS_MIME
                    else -> null
                }
            }
    }

    /** Address plus properties, for storing. Without properties the address is returned unchanged. */
    fun encode(url: String, props: Map<String, String>): String {
        val clean = props.filter { (k, v) -> k.isNotBlank() && v.isNotBlank() && '\n' !in k && '\n' !in v && '\r' !in v }
        if (clean.isEmpty()) return url
        return buildString {
            append(url)
            clean.forEach { (k, v) -> append('\n').append(k).append('=').append(v) }
        }
    }

    fun decode(stored: String): Parsed {
        val lines = stored.split('\n')
        val props = LinkedHashMap<String, String>()
        lines.drop(1).forEach { line ->
            val at = line.indexOf('=')
            if (at > 0) props[line.substring(0, at)] = line.substring(at + 1)
        }
        // Kodi style headers after "|" in the address itself.
        var url = lines.first().trim()
        val pipe = url.indexOf('|')
        if (pipe > 0 && "://" in url.substring(0, pipe)) {
            val tail = url.substring(pipe + 1)
            if (tail.isEmpty() || '=' in tail) {
                url = url.substring(0, pipe)
                val (drm, headers) = drmFromTail(tail)
                drm.forEach { (k, v) -> props.putIfAbsent(k, v) }
                parseHeaders(headers).forEach { (k, v) -> props.putIfAbsent(HEADER + k, v) }
            }
        }
        val headers = LinkedHashMap<String, String>()
        props.forEach { (k, v) -> if (k.startsWith(HEADER)) headers[k.removePrefix(HEADER)] = v }
        return Parsed(
            url = url,
            headers = headers,
            drm = drmOf(props[LICENSE_TYPE], props[LICENSE_KEY]),
            manifest = props[MANIFEST_TYPE]?.lowercase()?.let { if (it == "mpd" || it == "dash") "mpd" else if (it == "hls") "hls" else null },
        )
    }

    /**
     * Normalises one playlist property line (without its `#KODIPROP:` / `#EXTVLCOPT:` prefix) into stored properties.
     * [kind] is "kodi", "vlc" or "http" (`#EXTHTTP:` JSON object).
     */
    fun propsFromLine(kind: String, body: String): Map<String, String> {
        val text = body.trim()
        return when (kind) {
            "vlc" -> {
                val key = text.substringBefore('=').trim().lowercase()
                val value = text.substringAfter('=', "").trim()
                when (key) {
                    "http-user-agent" -> mapOf(HEADER + "User-Agent" to value)
                    "http-referrer", "http-referer" -> mapOf(HEADER + "Referer" to value)
                    "http-origin" -> mapOf(HEADER + "Origin" to value)
                    "http-cookie" -> mapOf(HEADER + "Cookie" to value)
                    else -> emptyMap()
                }
            }
            "http" -> JSON_PAIR.findAll(text).associate { HEADER + canonicalHeader(it.groupValues[1]) to it.groupValues[2] }
            "kodi" -> {
                val key = text.substringBefore('=').trim().lowercase().removePrefix("inputstream.adaptive.")
                val value = text.substringAfter('=', "").trim()
                when (key) {
                    "license_type" -> mapOf(LICENSE_TYPE to value)
                    "license_key" -> mapOf(LICENSE_KEY to value)
                    "manifest_type" -> mapOf(MANIFEST_TYPE to value)
                    "stream_headers", "manifest_headers", "common_headers" -> parseHeaders(value).mapKeys { HEADER + it.key }
                    "drm" -> drmFromJson(value)
                    // Newer Kodi form: "key system|licence key" (headers may follow as a third part).
                    "drm_legacy" -> {
                        val parts = value.split('|')
                        buildMap {
                            put(LICENSE_TYPE, parts[0].trim())
                            parts.getOrNull(1)?.trim()?.takeIf { it.isNotEmpty() }?.let { key2 ->
                                val headers = parts.getOrNull(2)?.trim().orEmpty()
                                put(LICENSE_KEY, if (headers.isNotEmpty() && key2.startsWith("http", true)) "$key2|$headers" else key2)
                            }
                        }
                    }
                    else -> emptyMap()
                }
            }
            else -> emptyMap()
        }
    }

    /**
     * Licence details some playlists write after the "|" with the headers:
     * `drmScheme=clearkey&drmLicense=<kid>:<key>` (or `license_type` / `license_key`, or a licence server address,
     * which may contain "&" itself). Returns them as stored properties, and the rest (the headers).
     */
    private fun drmFromTail(tail: String): Pair<Map<String, String>, String> {
        if (!tail.contains("drm", ignoreCase = true) && !tail.contains("license", ignoreCase = true)) return emptyMap<String, String>() to tail
        val drm = LinkedHashMap<String, String>()
        val rest = ArrayList<String>()
        var licence = false // the part before was a licence address: an unknown "x=y" still belongs to it
        tail.split('&', '|').forEach { part ->
            val name = part.substringBefore('=').trim().lowercase()
            val value = part.substringAfter('=', "").trim()
            when (name) {
                "drmscheme", "license_type", "drm_scheme" -> { drm[LICENSE_TYPE] = value; licence = false }
                "drmlicense", "license_key", "drm_license", "drm_license_uri" -> {
                    drm[LICENSE_KEY] = runCatching { java.net.URLDecoder.decode(value.replace("+", "%2B"), "UTF-8") }.getOrDefault(value)
                    licence = value.startsWith("http", ignoreCase = true)
                }
                "manifest_type" -> { drm[MANIFEST_TYPE] = value; licence = false }
                "user-agent", "useragent", "referer", "referrer", "origin", "cookie", "authorization" -> { rest += part; licence = false }
                else -> if (licence) drm[LICENSE_KEY] = drm[LICENSE_KEY] + "&" + part else rest += part
            }
        }
        return drm to rest.joinToString("&")
    }

    /** Newest Kodi form: `{"org.w3.clearkey":{"license":{"keyids":{"kid":"key"}}}}` or `{"<system>":{"license":{"server_url":"…"}}}`. */
    private fun drmFromJson(json: String): Map<String, String> {
        val type = Regex(""""((?:org|com)\.[a-z0-9.]+)"\s*:""", RegexOption.IGNORE_CASE).find(json)?.groupValues?.get(1) ?: return emptyMap()
        val key = Regex(""""server_url"\s*:\s*"([^"]+)"""").find(json)?.groupValues?.get(1)?.replace("\\/", "/")
            ?: Regex(""""keyids"\s*:\s*(\{[^}]*\})""").find(json)?.groupValues?.get(1)
        return listOfNotNull(LICENSE_TYPE to type, key?.let { LICENSE_KEY to it }).toMap()
    }

    /**
     * True for a link that is one stream, not a playlist file: a manifest or video file, or a streaming protocol.
     * `.m3u8` can be either (looked at when it is opened).
     */
    fun isSingleStream(url: String): Boolean {
        if (url.substringBefore("://", "").lowercase() in STREAM_SCHEMES) return true
        val path = url.substringBefore('?').substringBefore('#').lowercase()
        return path.substringAfterLast('/').substringAfterLast('.', "") in STREAM_FILES || ".ism/" in path || ".isml/" in path
    }

    /** Whether a stream can be saved as one file: DASH, SmoothStreaming and DRM streams come in separate (locked) pieces. */
    fun saveable(drm: StreamDrm?, mimeType: String?): Boolean = drm == null && mimeType != DASH_MIME && mimeType != SMOOTH_MIME

    /** What the first characters of an address's answer say it is: DASH, HLS, SmoothStreaming, or null. */
    fun manifestType(head: String): String? = when {
        "<MPD" in head -> DASH_MIME
        "#EXT-X-" in head -> HLS_MIME
        "<SmoothStreamingMedia" in head -> SMOOTH_MIME
        else -> null
    }

    private val STREAM_SCHEMES = setOf("rtsp", "rtsps", "rtmp", "rtmps", "udp", "rtp")
    private val STREAM_FILES = setOf("mpd", "ism", "isml", "ts", "mp4", "mkv", "m4v", "webm", "flv", "avi", "mov", "mp3", "aac")

    /** `A=1&B=2` (values may be URL-encoded) to a header map. */
    fun parseHeaders(text: String): Map<String, String> {
        val out = LinkedHashMap<String, String>()
        text.split('&').forEach { part ->
            val at = part.indexOf('=')
            if (at <= 0) return@forEach
            val name = part.substring(0, at).trim()
            val value = part.substring(at + 1).trim()
            if (name.isEmpty() || !name.all { it.isLetterOrDigit() || it == '-' || it == '_' }) return@forEach
            out[canonicalHeader(name)] = runCatching { java.net.URLDecoder.decode(value.replace("+", "%2B"), "UTF-8") }.getOrDefault(value)
        }
        return out
    }

    private fun canonicalHeader(name: String): String = when (name.lowercase()) {
        "user-agent", "useragent" -> "User-Agent"
        "referer", "referrer" -> "Referer"
        "origin" -> "Origin"
        "cookie" -> "Cookie"
        else -> name
    }

    /** Licence details from Kodi's license_type / license_key, or null when the stream needs none. */
    fun drmOf(type: String?, key: String?): StreamDrm? {
        val scheme = when (type?.trim()?.lowercase()) {
            null, "" -> if (key != null && looksLikeClearKeys(key)) StreamDrm.CLEARKEY else return null
            "com.widevine.alpha", "widevine" -> StreamDrm.WIDEVINE
            "com.microsoft.playready", "playready", "com.microsoft.playready.recommendation" -> StreamDrm.PLAYREADY
            "org.w3.clearkey", "clearkey" -> StreamDrm.CLEARKEY
            else -> return null
        }
        val value = key?.trim().orEmpty()
        if (value.startsWith("http://", true) || value.startsWith("https://", true)) {
            // Kodi: URL|headers|post data|response format (only the first two are used).
            val parts = value.split('|')
            return StreamDrm(scheme, licenseUrl = parts[0], licenseHeaders = parts.getOrNull(1)?.let(::parseHeaders).orEmpty())
        }
        if (scheme == StreamDrm.CLEARKEY && value.isNotEmpty()) {
            return StreamDrm(scheme, clearKeyResponse = clearKeyJson(value) ?: return null)
        }
        return StreamDrm(scheme)
    }

    private fun looksLikeClearKeys(text: String) = clearKeyJson(text) != null

    /**
     * ClearKey licence response from what playlists write: "kid:key" pairs in hex (comma separated), a JSON object
     * {"kid":"key",…} in hex, or a ready EME response {"keys":[…]}.
     */
    fun clearKeyJson(text: String): String? {
        val t = text.trim()
        if (t.startsWith("{") && "\"keys\"" in t) return t
        val pairs: List<Pair<String, String>> = if (t.startsWith("{")) {
            JSON_PAIR.findAll(t).map { it.groupValues[1] to it.groupValues[2] }.toList()
        } else {
            t.split(',', ';', ' ').filter { ':' in it }.map { it.substringBefore(':') to it.substringAfter(':') }
        }
        val keys = pairs.mapNotNull { (kid, key) ->
            val k = hex(kid) ?: return@mapNotNull null
            val v = hex(key) ?: return@mapNotNull null
            if (k.size != 16 || v.size != 16) null else k to v
        }
        if (keys.isEmpty()) return null
        return keys.joinToString(",", prefix = "{\"keys\":[", postfix = "],\"type\":\"temporary\"}") { (k, v) ->
            "{\"kty\":\"oct\",\"kid\":\"${base64Url(k)}\",\"k\":\"${base64Url(v)}\"}"
        }
    }

    private fun hex(text: String): ByteArray? {
        val s = text.trim().replace("-", "")
        if (s.length % 2 != 0 || s.isEmpty() || !s.all { it.isDigit() || it.lowercaseChar() in 'a'..'f' }) return null
        return ByteArray(s.length / 2) { i -> s.substring(i * 2, i * 2 + 2).toInt(16).toByte() }
    }

    private const val B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"

    /** Base64url without padding (what ClearKey licences use). */
    fun base64Url(bytes: ByteArray): String = buildString {
        var i = 0
        while (i < bytes.size) {
            val b0 = bytes[i].toInt() and 0xFF
            val b1 = if (i + 1 < bytes.size) bytes[i + 1].toInt() and 0xFF else -1
            val b2 = if (i + 2 < bytes.size) bytes[i + 2].toInt() and 0xFF else -1
            append(B64[b0 shr 2])
            append(B64[((b0 and 3) shl 4) or (if (b1 < 0) 0 else b1 shr 4)])
            if (b1 >= 0) append(B64[((b1 and 15) shl 2) or (if (b2 < 0) 0 else b2 shr 6)])
            if (b2 >= 0) append(B64[b2 and 63])
            i += 3
        }
    }

    private val JSON_PAIR = Regex(""""([^"]+)"\s*:\s*"([^"]*)"""")
}
