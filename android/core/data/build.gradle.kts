plugins {
    alias(libs.plugins.streams.android.library)
}

android {
    namespace = "solapuri.streams.core.data"
}

dependencies {
    api(project(":core:model"))
    api(project(":core:database"))
    api(project(":source:xtream"))
    implementation(project(":source:m3u"))
    implementation(project(":source:xmltv"))

    api(libs.okhttp)
    api(libs.kotlinx.coroutines.android)
    api(libs.androidx.paging.runtime)
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.datastore.preferences)
    implementation(libs.androidx.work.runtime.ktx)
    implementation(libs.androidx.profileinstaller) // already in the apps (Compose brings it)
    implementation(libs.kotlinx.serialization.json)

    testImplementation(libs.kotlinx.coroutines.test)
}
