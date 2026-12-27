package solapuri.streams.mobile.ui

import androidx.compose.ui.graphics.vector.ImageVector

/** The phone's main sections (tabs on wide screens, bottom bar in portrait). */
enum class Tab(val label: String, val icon: ImageVector) {
    LIVE("Live TV", solapuri.streams.core.designsystem.StreamsLineIcons.Tv),
    MOVIES("Movies", solapuri.streams.core.designsystem.StreamsLineIcons.Film),
    SERIES("Series", solapuri.streams.core.designsystem.StreamsLineIcons.Library),
    SEARCH("Search", solapuri.streams.core.designsystem.StreamsLineIcons.Search),
    SETTINGS("Settings", solapuri.streams.core.designsystem.StreamsLineIcons.Settings),
}
