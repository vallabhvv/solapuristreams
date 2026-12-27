package solapuri.streams.source.xmltv

import org.xmlpull.v1.XmlPullParser
import java.io.BufferedInputStream
import java.io.InputStream
import java.util.zip.GZIPInputStream

/** `<channel id="..."><display-name>..</display-name><icon src=".."/></channel>` */
data class XmltvChannel(val id: String, val displayNames: List<String>, val icon: String?)

/** `<programme start=".." stop=".." channel=".."><title>..</title><desc>..</desc></programme>` */
data class XmltvProgramme(
    val channelId: String,
    val startMs: Long,
    val stopMs: Long,
    val title: String,
    val description: String?,
    val category: String?,
)

sealed interface XmltvItem {
    data class Channel(val channel: XmltvChannel) : XmltvItem
    data class Programme(val programme: XmltvProgramme) : XmltvItem
}

/**
 * Pull-based streaming reader for XMLTV guides. Call [next] until it returns null.
 * Only the current element is held in memory, so multi-hundred-megabyte guides are fine.
 * The caller supplies the XmlPullParser (Android's `Xml.newPullParser()` on devices, kxml2 in JVM tests).
 * Programmes with unparsable times or without a title are skipped and counted in [skipped].
 */
class XmltvReader(input: InputStream, private val parser: XmlPullParser) {

    var channels = 0
        private set
    var programmes = 0
        private set
    var skipped = 0
        private set

    init {
        parser.setFeature(XmlPullParser.FEATURE_PROCESS_NAMESPACES, false)
        parser.setInput(decompressIfNeeded(input), null)
    }

    fun next(): XmltvItem? {
        while (true) {
            val event = parser.next()
            if (event == XmlPullParser.END_DOCUMENT) return null
            if (event != XmlPullParser.START_TAG) continue
            when (parser.name) {
                "channel" -> readChannel()?.let { channels++; return XmltvItem.Channel(it) }
                "programme" -> {
                    val programme = readProgramme()
                    if (programme == null) skipped++ else {
                        programmes++
                        return XmltvItem.Programme(programme)
                    }
                }
            }
        }
    }

    private fun readChannel(): XmltvChannel? {
        val id = parser.getAttributeValue(null, "id")?.trim()
        val names = mutableListOf<String>()
        var icon: String? = null
        val depth = parser.depth
        while (true) {
            val event = parser.next()
            if (event == XmlPullParser.END_DOCUMENT) break
            if (event == XmlPullParser.END_TAG && parser.depth == depth) break
            if (event != XmlPullParser.START_TAG) continue
            when (parser.name) {
                "display-name" -> parser.nextTextSafe()?.let { names += it }
                "icon" -> icon = icon ?: parser.getAttributeValue(null, "src")?.trim()?.ifEmpty { null }
            }
        }
        if (id.isNullOrEmpty()) return null
        return XmltvChannel(id, names, icon)
    }

    private fun readProgramme(): XmltvProgramme? {
        val channel = parser.getAttributeValue(null, "channel")?.trim()
        val start = XmltvTime.parse(parser.getAttributeValue(null, "start"))
        val stop = XmltvTime.parse(parser.getAttributeValue(null, "stop"))
        var title: String? = null
        var desc: String? = null
        var category: String? = null
        val depth = parser.depth
        while (true) {
            val event = parser.next()
            if (event == XmlPullParser.END_DOCUMENT) break
            if (event == XmlPullParser.END_TAG && parser.depth == depth) break
            if (event != XmlPullParser.START_TAG) continue
            when (parser.name) {
                "title" -> title = title ?: parser.nextTextSafe()
                "desc" -> desc = desc ?: parser.nextTextSafe()
                "category" -> category = category ?: parser.nextTextSafe()
            }
        }
        if (channel.isNullOrEmpty() || start == null || title.isNullOrEmpty()) return null
        // Some guides omit stop; give such entries a nominal 30 minutes so they remain usable.
        val end = stop?.takeIf { it > start } ?: (start + 30 * 60_000L)
        return XmltvProgramme(channel, start, end, title, desc, category)
    }

    /** Text of a simple element; tolerates nested markup by concatenating text. */
    private fun XmlPullParser.nextTextSafe(): String? {
        val depth = depth
        val sb = StringBuilder()
        while (true) {
            val event = next()
            if (event == XmlPullParser.TEXT || event == XmlPullParser.CDSECT) sb.append(text)
            if (event == XmlPullParser.END_DOCUMENT) break
            if (event == XmlPullParser.END_TAG && this.depth == depth) break
        }
        return sb.toString().trim().ifEmpty { null }
    }

    companion object {
        /** Wraps gzip-compressed guides (`.xml.gz`) transparently by checking the magic bytes. */
        fun decompressIfNeeded(input: InputStream): InputStream {
            val buffered = if (input.markSupported()) input else BufferedInputStream(input, 64 * 1024)
            buffered.mark(2)
            val b1 = buffered.read()
            val b2 = buffered.read()
            buffered.reset()
            return if (b1 == 0x1f && b2 == 0x8b) BufferedInputStream(GZIPInputStream(buffered, 64 * 1024), 64 * 1024) else buffered
        }
    }
}
