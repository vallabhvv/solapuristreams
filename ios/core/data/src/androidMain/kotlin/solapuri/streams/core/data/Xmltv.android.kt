package solapuri.streams.core.data

import android.util.Xml
import solapuri.streams.source.xmltv.XmltvReader
import solapuri.streams.source.xtream.SourceResponse

internal actual fun xmltvReaderOf(response: SourceResponse): XmltvReader = XmltvReader(response.body.inputStream(), Xml.newPullParser())
