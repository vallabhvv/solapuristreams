plugins {
    alias(libs.plugins.streams.android.library)
    alias(libs.plugins.streams.android.room)
}

android {
    namespace = "solapuri.streams.core.database"
}

dependencies {
    api(project(":core:model"))
    api(libs.androidx.paging.runtime)
    api(libs.androidx.room.runtime)
}
