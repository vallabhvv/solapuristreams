plugins {
    alias(libs.plugins.streams.android.library)
}

android {
    namespace = "solapuri.streams.source.xtream"
}

dependencies {
    api(libs.okhttp)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.kotlinx.coroutines.android)

    testImplementation(libs.okhttp.mockwebserver3)
    testImplementation(libs.kotlinx.coroutines.test)
}
