plugins {
    alias(libs.plugins.streams.android.library.compose)
}

android {
    namespace = "solapuri.streams.feature.catalog"
}

dependencies {
    api(project(":core:data"))
    api(project(":core:player"))
    implementation(project(":core:designsystem"))
    api(libs.androidx.lifecycle.viewmodel.ktx)
    api(libs.androidx.lifecycle.viewmodel.compose)
    api(libs.androidx.paging.runtime)
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.foundation)
    implementation(libs.androidx.compose.material3)

    testImplementation(libs.kotlinx.coroutines.test)
}
