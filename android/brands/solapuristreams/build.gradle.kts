plugins {
    alias(libs.plugins.streams.android.library)
}

android {
    namespace = "solapuri.streams.brand.solapuristreams"
}

dependencies {
    implementation(project(":core:designsystem"))
}
