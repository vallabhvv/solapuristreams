plugins {
    alias(libs.plugins.streams.kmp.library)
}

kotlin {
    android {
        namespace = "solapuri.streams.core.data"
        androidResources { enable = true } // notification icon, network security config
    }
    sourceSets {
        commonMain.dependencies {
            api(project(":core:model"))
            api(project(":core:database"))
            api(project(":source:xtream"))
            implementation(project(":source:m3u"))
            implementation(project(":source:xmltv"))
            implementation(libs.kotlinx.serialization.json)
            api(libs.kotlinx.coroutines.core)
            api(libs.androidx.paging.common)
            implementation(libs.androidx.datastore.preferences.core)
        }
        commonTest.dependencies {
            implementation(libs.kotlinx.coroutines.test)
        }
        iosMain.dependencies {
            implementation(libs.stately.concurrent.collections)
        }
        iosTest.dependencies {
            implementation(libs.androidx.sqlite.bundled)
        }
        androidMain.dependencies {
            api(libs.okhttp)
            api(libs.kotlinx.coroutines.android)
            api(libs.androidx.paging.runtime)
            implementation(libs.androidx.core.ktx)
            implementation(libs.androidx.datastore.preferences)
            implementation(libs.androidx.work.runtime.ktx)
            implementation(libs.androidx.profileinstaller) // already in the apps (Compose brings it)
        }
        getByName("androidHostTest").dependencies {
            implementation(libs.junit)
            implementation(libs.kotlinx.coroutines.test)
        }
    }
}
