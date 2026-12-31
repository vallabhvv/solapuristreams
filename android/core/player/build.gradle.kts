plugins {
    alias(libs.plugins.streams.android.library.compose)
}

android {
    namespace = "solapuri.streams.core.player"
}

dependencies {
    implementation(project(":core:data"))
    // The player overlay is Compose (animations, D-pad focus); colours, type and motion from the design system.
    implementation(project(":core:designsystem"))
    implementation(libs.coil.compose)
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.activity.ktx)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    // Exposed: multi-screen (feature:catalog and the apps) works with ExoPlayer and PlayerView directly.
    api(libs.media3.exoplayer)
    implementation(libs.media3.exoplayer.hls)
    // DASH (.mpd) streams, also with DRM licences from the playlist.
    implementation(libs.media3.exoplayer.dash)
    // SmoothStreaming (.ism), rtsp:// and rtmp:// streams.
    implementation(libs.media3.exoplayer.smoothstreaming)
    implementation(libs.media3.exoplayer.rtsp)
    implementation(libs.media3.datasource.rtmp)
    // Video effects pipeline: the deinterlacing shader (Settings › Playback › Deinterlace).
    implementation(libs.media3.effect)
    implementation(libs.media3.datasource.okhttp)
    api(libs.media3.ui)
    implementation(libs.media3.session)
    // Chromecast: Media3 CastPlayer + Google Cast framework (works only where Google Play services exist).
    implementation(libs.media3.cast)
    implementation(libs.androidx.mediarouter)
    implementation(libs.androidx.appcompat)
    // Channel logos in the player overlay (the apps register the OkHttp network fetcher).
    implementation(libs.coil.core)
    implementation(libs.coil.network.okhttp)
    // FFmpeg audio decoders, when built (see settings.gradle.kts); used only when the device lacks a decoder.
    findProject(":third_party:media3-decoder-ffmpeg")?.let { implementation(it) }
}
