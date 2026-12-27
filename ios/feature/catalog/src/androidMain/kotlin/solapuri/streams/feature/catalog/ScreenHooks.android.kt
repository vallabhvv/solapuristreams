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
