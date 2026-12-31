package solapuri.streams.feature.catalog

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import solapuri.streams.core.data.DeviceKind

@Composable
actual fun isTvDevice(): Boolean {
    val context = LocalContext.current
    return remember(context) { DeviceKind.isTv(context) }
}

@Composable
internal actual fun rememberOpenWebsite(): (String) -> Unit {
    val context = androidx.compose.ui.platform.LocalContext.current
    return { url -> openWebsite(context, url) }
}

internal actual fun showToast(graph: solapuri.streams.core.data.StreamsGraph, text: String, long: Boolean) =
    android.widget.Toast.makeText((graph as solapuri.streams.core.data.AppGraph).appContext, text, if (long) android.widget.Toast.LENGTH_LONG else android.widget.Toast.LENGTH_SHORT).show()

actual val ON_IOS: Boolean = false
