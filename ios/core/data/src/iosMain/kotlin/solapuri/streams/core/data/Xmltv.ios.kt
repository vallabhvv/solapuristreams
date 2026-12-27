package solapuri.streams.core.data

import solapuri.streams.source.xmltv.XmltvReader
import solapuri.streams.source.xtream.SourceResponse
import solapuri.streams.source.xmltv.xmltvReaderOf as readGuide

internal actual fun xmltvReaderOf(response: SourceResponse): XmltvReader = readGuide(response.body)
