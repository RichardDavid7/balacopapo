# Regras ProGuard/R8 para Balacopapo Android

# Modelos de domínio, rede e updater (kotlinx.serialization / JSON)
-keep class com.backspace.core.model.** { *; }
-keep class com.backspace.core.network.** { *; }
-keep class com.backspace.core.updater.** { *; }

# kotlinx.serialization (mantém serializers gerados e Companions)
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.AnnotationsKt
-keepclassmembers class kotlinx.serialization.json.** {
    *** Companion;
}
-keepclasseswithmembers class kotlinx.serialization.json.** {
    kotlinx.serialization.KSerializer serializer(...);
}
-keep,includedescriptorclasses class com.backspace.**$$serializer { *; }
-keepclassmembers class com.backspace.** {
    *** Companion;
}
-keepclasseswithmembers class com.backspace.** {
    kotlinx.serialization.KSerializer serializer(...);
}

# LiveKit & WebRTC (JNI / reflexão nativa)
-keep class io.livekit.** { *; }
-keep class livekit.** { *; }
-keep class org.webrtc.** { *; }
-keep class cn.enaium.rnnoise.** { *; }
-dontwarn io.livekit.**
-dontwarn livekit.**
-dontwarn org.webrtc.**
-dontwarn cn.enaium.rnnoise.**

# OkHttp / Okio / Conscrypt / BouncyCastle (warnings transitivos)
-dontwarn okhttp3.**
-dontwarn okio.**
-dontwarn javax.annotation.**
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**
-dontwarn com.google.errorprone.**
