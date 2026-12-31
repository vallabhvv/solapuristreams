package solapuri.streams.feature.catalog

import androidx.compose.runtime.Composable

@Composable
actual fun isTvDevice(): Boolean = false

@Composable
internal actual fun rememberOpenWebsite(): (String) -> Unit = { url ->
    platform.Foundation.NSURL.URLWithString(url)?.let { platform.UIKit.UIApplication.sharedApplication.openURL(it, emptyMap<Any?, Any>(), null) }
}

/** The message on screen now (shown by ToastHost at the iOS app's root). */
val toastMessage = kotlinx.coroutines.flow.MutableStateFlow<String?>(null)

internal actual fun showToast(graph: solapuri.streams.core.data.StreamsGraph, text: String, long: Boolean) {
    toastMessage.value = text
}

actual val ON_IOS: Boolean = true
