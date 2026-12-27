plugins {
    alias(libs.plugins.streams.android.library)
}

android {
    namespace = "solapuri.streams.source.xmltv"
}

dependencies {
    testImplementation(libs.kxml2)
}
