plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.opxpop.app"
    compileSdk = 34
    // Pinned so a Termux SDK built from the phone's own tools matches exactly.
    buildToolsVersion = "34.0.0"

    defaultConfig {
        applicationId = "com.opxpop.app"
        minSdk = 24
        targetSdk = 34
        versionCode = 2
        versionName = "1.1"

        // ওয়ার্কফ্লো বিল্ডের সময় সার্ভার URL ও ডিভাইস টোকেন APK-তে বসিয়ে দেয়,
        // তাই ফোনে কিছু লিখতে বা কপি করতে হয় না।
        val apiUrl = (project.findProperty("opx-pop.server") as String?).orEmpty()
        val apiToken = (project.findProperty("opx-pop.token") as String?).orEmpty()
        buildConfigField("String", "API_URL", "\"$apiUrl\"")
        buildConfigField("String", "API_TOKEN", "\"$apiToken\"")
    }

    buildFeatures {
        buildConfig = true
    }

    signingConfigs {
        create("release") {
            // রিপোতে রাখা স্থায়ী keystore — প্রতিবার একই সাইনেচার হবে,
            // তাই ফোনে নতুন APK আপডেট হিসেবে ইনস্টল হবে।
            val ks = rootProject.file("keystore/opx-pop.jks")
            if (ks.exists()) {
                storeFile = ks
                storePassword = "ghorcam123"
                keyAlias = "ghorcam"
                keyPassword = "ghorcam123"
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            if (rootProject.file("keystore/opx-pop.jks").exists()) {
                signingConfig = signingConfigs.getByName("release")
            }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    // রিলিজ বিল্ডের সময় ভারী lint চালানোর দরকার নেই (APK সাইজ/স্পিড দুটোই বাঁচে)
    lint {
        checkReleaseBuilds = false
        abortOnError = false
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.7.0")

    val camerax = "1.3.4"
    implementation("androidx.camera:camera-core:$camerax")
    implementation("androidx.camera:camera-camera2:$camerax")
    implementation("androidx.camera:camera-lifecycle:$camerax")
    implementation("androidx.camera:camera-video:$camerax")

    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1")
}
