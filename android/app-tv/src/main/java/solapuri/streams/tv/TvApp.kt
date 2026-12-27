package solapuri.streams.tv

import android.app.Application
import coil3.ImageLoader
import coil3.PlatformContext
import coil3.SingletonImageLoader
import solapuri.streams.brand.Brand
import solapuri.streams.core.data.AppGraph
import solapuri.streams.core.data.AppGraphOwner
import solapuri.streams.core.data.update.UpdateConfig
import solapuri.streams.core.player.StreamsImages
import androidx.compose.runtime.CompositionLocalProvider
import solapuri.streams.core.designsystem.StreamsTheme
import solapuri.streams.core.player.PlayerHooks
import solapuri.streams.feature.catalog.LocalAppGraph
import solapuri.streams.tv.ui.TvSettingsPanel

class TvApp : Application(), AppGraphOwner, SingletonImageLoader.Factory {
    override fun onCreate() {
        super.onCreate()
        // Many Android TVs and boxes do not report the "leanback" feature: the TV app counts as TV everywhere.
        solapuri.streams.core.data.DeviceKind.markTvApp()
        graph.onAppStart() // schedules the 12-hour guide refresh
        // Settings opens over the full-screen player, so the stream keeps playing behind it.
        PlayerHooks.settingsPanel = { onClose, openInApp ->
            CompositionLocalProvider(LocalAppGraph provides graph) {
                solapuri.streams.feature.catalog.UserTheme(Brand.tokens) { tokens, fontScale ->
                    StreamsTheme(tokens = tokens, fontScale = fontScale) {
                        StreamsTvTheme(tokens = tokens, fontScale = fontScale) {
                            TvSettingsPanel(onAddPlaylist = { openInApp(PlayerHooks.Destination.ADD_PLAYLIST) }, onClose = onClose)
                        }
                    }
                }
            }
        }
    }

    /** The User-Agent identifies this app honestly (brand and version); it never imitates other players. */
    override val graph: AppGraph by lazy {
        AppGraph(
            this,
            device = "TV",
            appName = "${Brand.DISPLAY_NAME.replace(" ", "").lowercase().replaceFirstChar(Char::uppercase)} v${BuildConfig.VERSION_NAME.substringBefore('-')}",
            updateConfig = UpdateConfig(
                variant = "tv",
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
