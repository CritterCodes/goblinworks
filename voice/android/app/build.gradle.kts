plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "dev.crittercodes.goblinworks.voice"
    compileSdk = 35

    defaultConfig {
        applicationId = "dev.crittercodes.goblinworks.voice"
        minSdk = 31
        targetSdk = 35
        // build-apk.sh passes the commit count, so every build from a newer commit is a newer version.
        versionCode = (project.findProperty("versionCode") as String?)?.toInt() ?: 2
        versionName = "0.23.1"
        // Bolin is drawn live with Filament (native code): phones are arm64, so only that is shipped.
        ndk { abiFilters += listOf("arm64-v8a") + if (project.hasProperty("emulator")) listOf("x86_64") else listOf() }   // -Pemulator: also x86_64
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    buildFeatures {
        compose = true
    }
    // The GLB is stored as is (it is already compressed), so it can be read straight from the APK.
    androidResources { noCompress += "glb" }
    testOptions {
        unitTests.isReturnDefaultValues = true
    }
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2024.09.00")
    implementation(composeBom)
    implementation("androidx.activity:activity-compose:1.9.2")
    implementation("androidx.compose.material3:material3")
    // Icons (the Android counterpart of BARF's Lucide icons); R8 would strip the unused ones in a release build.
    implementation("androidx.compose.material:material-icons-extended")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.6")
    implementation("androidx.work:work-runtime-ktx:2.9.1")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    // Bolin in 3D (DECISIONS 32): his GLB with its named clips, played live. 1.75.1 is the last release that
    // builds against compileSdk 35 (1.76+ need 37 and a newer Android Gradle plugin).
    implementation("com.google.android.filament:filament-android:1.75.1")
    implementation("com.google.android.filament:gltfio-android:1.75.1")
    implementation("com.google.android.filament:filament-utils-android:1.75.1")

    testImplementation("junit:junit:4.13.2")
    // The real org.json: Android's copy is a stub in plain JVM unit tests.
    testImplementation("org.json:json:20240303")
    testImplementation("com.squareup.okhttp3:mockwebserver:4.12.0")
}

tasks.withType<Test>().configureEach {
    // For LiveServerTest (skipped when unset).
    listOf("GOBLIN_VOICE_LIVE_ENV", "GOBLIN_VOICE_LIVE_URL").forEach { k -> System.getenv(k)?.let { environment(k, it) } }
    testLogging { showStandardStreams = true }
}
