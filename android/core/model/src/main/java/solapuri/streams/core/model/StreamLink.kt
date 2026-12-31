package solapuri.streams.core.model

/** One stream opened by its address (Single stream), with what its server wants to be sent. */
data class StreamLink(
    val url: String = "",
    val cookie: String = "",
    val referer: String = "",
    val origin: String = "",
    /** Licence server address, or ClearKey keys ("kid:key"). Empty: the stream is not protected. */
    val license: String = "",
    val drmScheme: String = StreamDrm.WIDEVINE,
    /** A name from [AGENTS]; [CUSTOM] sends [customAgent]. */
    val agent: String = DEFAULT_AGENT,
    val customAgent: String = "",
    val playedAt: Long = 0,
) {
    private val userAgent: String get() = if (agent == CUSTOM) customAgent else AGENTS[agent].orEmpty()

    /** What the player opens (see [StreamAddress]). Details typed here win over ones after a "|" in the address. */
    val address: String
        get() = StreamAddress.encode(
            url.trim(),
            linkedMapOf(
                StreamAddress.HEADER + "Cookie" to cookie.trim(),
                StreamAddress.HEADER + "Referer" to referer.trim(),
                StreamAddress.HEADER + "Origin" to origin.trim(),
                StreamAddress.HEADER + "User-Agent" to userAgent.trim(),
                StreamAddress.LICENSE_TYPE to if (license.isBlank()) "" else drmScheme,
                StreamAddress.LICENSE_KEY to license.trim(),
            ),
        )

    /** The file or stream name in the address, for the player's title and the history. */
    val name: String
        get() {
            val clean = url.trim().substringBefore('|').substringBefore('?').substringBefore('#')
            val host = clean.substringAfter("://").substringBefore('/')
            val last = clean.substringAfter("://").trimEnd('/').substringAfterLast('/', "")
            return if (last.isEmpty() || last == host) host else "$last · $host"
        }

    /** Why it cannot be played as typed, or null. */
    val problem: String?
        get() = when {
            url.isBlank() -> "Enter the stream address."
            !Regex("[a-zA-Z][a-zA-Z0-9+.-]*://[^\\s/].*").matches(url.trim()) -> "The address must start with http://, https://, rtsp:// or rtmp://"
            agent == CUSTOM && customAgent.isBlank() -> "Enter your own User-Agent, or choose Default."
            license.isNotBlank() && StreamAddress.drmOf(drmScheme, license) == null -> "These keys are not readable. Write them as kid:key"
            else -> null
        }

    companion object {
        const val DEFAULT_AGENT = "Default"
        const val CUSTOM = "Custom"

        /** User-Agents some servers insist on, by the name shown. Default sends the app's own. */
        val AGENTS: Map<String, String> = linkedMapOf(
            DEFAULT_AGENT to "",
            "Chrome (Android)" to "Mozilla/5.0 (Linux; Android 13; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36",
            "Chrome (PC)" to "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
            "Internet Explorer (PC)" to "Mozilla/5.0 (Windows NT 10.0; WOW64; Trident/7.0; rv:11.0) like Gecko",
            "Firefox (PC)" to "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:143.0) Gecko/20100101 Firefox/143.0",
            "iPhone" to "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1",
            "Nokia" to "NokiaN97/21.1.107 (SymbianOS/9.4; Series60/5.0 Mozilla/5.0; Profile/MIDP-2.1 Configuration/CLDC-1.1) AppleWebKit/525 (KHTML, like Gecko) BrowserNG/7.1.4",
            CUSTOM to "",
        )
        val DRM_SCHEMES = listOf(StreamDrm.WIDEVINE, StreamDrm.PLAYREADY, StreamDrm.CLEARKEY)

        // Characters no address, header or key contains.
        private const val FIELD = '\u001F'
        private const val ENTRY = '\u001E'

        /** The history as one text, to be stored. */
        fun write(list: List<StreamLink>): String = list.joinToString(ENTRY.toString()) { l ->
            listOf(l.url, l.cookie, l.referer, l.origin, l.license, l.drmScheme, l.agent, l.customAgent, l.playedAt.toString()).joinToString(FIELD.toString())
        }

        fun read(text: String): List<StreamLink> = text.split(ENTRY).mapNotNull { entry ->
            val f = entry.split(FIELD)
            if (f.size < 9) null else StreamLink(f[0], f[1], f[2], f[3], f[4], f[5], f[6], f[7], f[8].toLongOrNull() ?: 0)
        }
    }
}
