plugins {
    alias(libs.plugins.android.library)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.serialization)
}

android {
    namespace = "com.backspace.core.voice"
    compileSdk = 35

    // Usa o NDK já pré-instalado no runner/SDK local (evita download de 1GB e falhas de ZIP no CI)
    val preinstalledNdk = sequenceOf(
        System.getenv("ANDROID_NDK_LATEST_HOME"),
        System.getenv("ANDROID_NDK_HOME"),
        System.getenv("ANDROID_NDK_ROOT"),
    ).filterNotNull()
        .map { file(it) }
        .firstOrNull { it.isDirectory && it.resolve("source.properties").exists() }
        ?.name
        ?: sequenceOf(
            System.getenv("ANDROID_HOME"),
            System.getenv("ANDROID_SDK_ROOT"),
        ).filterNotNull()
            .map { file(it).resolve("ndk") }
            .firstOrNull { it.isDirectory }
            ?.listFiles()
            ?.filter { it.isDirectory && it.resolve("source.properties").exists() }
            ?.maxByOrNull { it.name }
            ?.name
    if (!preinstalledNdk.isNullOrBlank()) {
        ndkVersion = preinstalledNdk
    }

    defaultConfig {
        minSdk = 26
        externalNativeBuild {
            cmake {
                cFlags("-O3", "-Wno-unused-variable", "-Wno-sign-compare")
            }
        }
        ndk {
            abiFilters += listOf("arm64-v8a", "armeabi-v7a", "x86_64")
        }
    }

    externalNativeBuild {
        cmake {
            path = file("src/main/cpp/CMakeLists.txt")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_21
        targetCompatibility = JavaVersion.VERSION_21
    }

    kotlinOptions {
        jvmTarget = "21"
    }
}

dependencies {
    api(project(":core:model"))
    api(libs.livekit.android)
    implementation(project(":core:network"))
    implementation(libs.androidx.core.ktx)
    implementation(libs.kotlinx.coroutines.core)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.kotlinx.serialization.json)
}
