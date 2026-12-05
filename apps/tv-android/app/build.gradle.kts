plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// The page the app opens. Pass -PtvUrl=https://<your QuDesk address>/tv when building.
val tvUrl: String = (project.findProperty("tvUrl") as String?) ?: "https://qudesk.vercel.app/tv"

android {
    namespace = "com.qudesk.tv"
    compileSdk = 34
    defaultConfig {
        applicationId = "com.qudesk.tv"
        minSdk = 23
        targetSdk = 34
        versionCode = 1
        versionName = "1.0.0"
        buildConfigField("String", "TV_URL", "\"$tvUrl\"")
    }
    buildFeatures { buildConfig = true }
    // Release signing comes from the owner's key, never from the repository (instructions §7).
    signingConfigs {
        create("release") {
            val store = System.getenv("TV_KEYSTORE_PATH")
            if (store != null) {
                storeFile = file(store)
                storePassword = System.getenv("TV_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("TV_KEY_ALIAS")
                keyPassword = System.getenv("TV_KEY_PASSWORD")
            }
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = false
            if (System.getenv("TV_KEYSTORE_PATH") != null) signingConfig = signingConfigs.getByName("release")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
}
