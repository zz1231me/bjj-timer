import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Release signing lives outside this (public) repository. local.properties points to it:
//   signing.properties=/path/to/signing.properties  (storeFile, storePassword, keyAlias, keyPassword)
fun loadProps(f: File) = Properties().apply { if (f.isFile) f.inputStream().use { load(it) } }
val signingPath: String? = loadProps(rootProject.file("local.properties")).getProperty("signing.properties")
val signing = signingPath?.let { loadProps(File(it)) }?.takeIf { it.containsKey("storeFile") }

android {
    namespace = "com.bjjtimer.app"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.bjjtimer.app"
        minSdk = 24
        targetSdk = 34
        versionCode = 5
        versionName = "1.4"
    }

    signingConfigs {
        if (signing != null) create("release") {
            storeFile = File(signing.getProperty("storeFile"))
            storePassword = signing.getProperty("storePassword")
            keyAlias = signing.getProperty("keyAlias")
            keyPassword = signing.getProperty("keyPassword")
        }
    }

    buildTypes {
        release {
            signingConfig = signingConfigs.findByName("release")
            isMinifyEnabled = false
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_11
        targetCompatibility = JavaVersion.VERSION_11
    }

    kotlinOptions {
        jvmTarget = "11"
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.12.0")
    implementation("androidx.appcompat:appcompat:1.6.1")
    implementation("androidx.webkit:webkit:1.10.0")
}
