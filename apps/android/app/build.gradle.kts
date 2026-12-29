plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
}

// Apply Google Services only when google-services.json exists so local builds work before Firebase setup.
if (file("google-services.json").exists()) {
    apply(plugin = "com.google.gms.google-services")
}

android {
    namespace = "com.bagiin"
    compileSdk = 37
    buildToolsVersion = "37.0.0"

    defaultConfig {
        applicationId = "com.bagiin"
        minSdk = 26
        targetSdk = 37
        versionCode = 1
        versionName = "0.2.0"

        buildConfigField("String", "API_BASE_URL", "\"https://bagiin-api.vercel.app\"")
        buildConfigField("String", "WEB_APP_URL", "\"https://bagiin-web.vercel.app\"")
        buildConfigField("String", "SUPABASE_URL", "\"https://xmyvqijpfbtngflpopie.supabase.co\"")
        buildConfigField("String", "SUPABASE_ANON_KEY", "\"sb_publishable_WjBH9pxH4NbpZNp1lZke8w_qn8oFiqL\"")
        buildConfigField("String", "GOOGLE_WEB_CLIENT_ID", "\"534798182074-u1fe1mlf29un69p6pki3lf4t06uit7ss.apps.googleusercontent.com\"")
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_21
        targetCompatibility = JavaVersion.VERSION_21
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.16.0")
    implementation("androidx.activity:activity-compose:1.13.0")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.8.7")

    // ColorOS 17 UI library (https://github.com/suqi8/coui)
    implementation("io.github.suqi8.coui.kmp:coui-ui:2.3.0")

    // Google Sign-In via Android Credential Manager
    implementation("androidx.credentials:credentials:1.6.0")
    implementation("androidx.credentials:credentials-play-services-auth:1.6.0")
    implementation("com.google.android.libraries.identity.googleid:googleid:1.2.1")

    // Firebase Cloud Messaging (instant high-priority pop-up notifications)
    implementation(platform("com.google.firebase:firebase-bom:35.3.0"))
    implementation("com.google.firebase:firebase-messaging")

    // On-device receipt OCR (free, works offline, no external API key)
    implementation("com.google.mlkit:text-recognition:16.0.1")

    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.8.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.1")

    testImplementation("junit:junit:4.13.2")
}
