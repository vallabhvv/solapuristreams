package solapuri.streams.mobile

import android.app.Application
import androidx.compose.runtime.CompositionLocalProvider
import coil3.ImageLoader
import coil3.PlatformContext
import coil3.SingletonImageLoader
import solapuri.streams.brand.Brand
import solapuri.streams.core.data.AppGraph
import solapuri.streams.core.data.AppGraphOwner
import solapuri.streams.core.data.update.UpdateConfig
import solapuri.streams.core.designsystem.StreamsTheme
import solapuri.streams.core.player.PlayerHooks
import solapuri.streams.core.player.StreamsCast
import solapuri.streams.core.player.StreamsImages
import solapuri.streams.feature.catalog.LocalAppGraph
import solapuri.streams.feature.catalog.UserTheme
import solapuri.streams.mobile.ui.PlayerSettingsPanel

class MobileApp : Application(), AppGraphOwner, SingletonImageLoader.Factory {
    override fun onCreate() {
        super.onCreate()
        graph.onAppStart() // schedules the 12-hour guide refresh
        StreamsCast.initialize(this) // phone only: the TV app is itself a Cast target
        // Settings opens beside the full-screen video, so the stream keeps playing.
        PlayerHooks.settingsPanel = { onClose, openInApp ->
            CompositionLocalProvider(LocalAppGraph provides graph) {
                UserTheme(Brand.tokens) { tokens, fontScale ->
                    StreamsTheme(tokens = tokens, fontScale = fontScale) {
                        PlayerSettingsPanel(onAddPlaylist = { openInApp(PlayerHooks.Destination.ADD_PLAYLIST) }, onClose = onClose)
                    }
                }
            }
        }
    }

    /** The User-Agent identifies this app honestly (brand and version); it never imitates other players. */
    override val graph: AppGraph by lazy {
        AppGraph(
            this,
            device = "Mobile",
            appName = "${Brand.DISPLAY_NAME.replace(" ", "").lowercase().replaceFirstChar(Char::uppercase)} v${BuildConfig.VERSION_NAME.substringBefore('-')}",
            updateConfig = UpdateConfig(
                variant = "mobile",
                versionCode = BuildConfig.VERSION_CODE.toLong(),
                versionName = BuildConfig.VERSION_NAME,
                enabled = BuildConfig.DISTRIBUTION == "direct", // Play builds are updated by Google Play
                manifestUrl = BuildConfig.UPDATE_URL,
            ),
        )
    }

    /** One image loader for all artwork: shared HTTP client, memory and disk caches. */
    override fun newImageLoader(context: PlatformContext): ImageLoader = StreamsImages.newImageLoader(this)
}
