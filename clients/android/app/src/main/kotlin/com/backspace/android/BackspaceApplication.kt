package com.backspace.android

import android.app.Application
import coil.ImageLoader
import coil.ImageLoaderFactory
import coil.disk.DiskCache
import coil.memory.MemoryCache
import com.backspace.core.model.UploadUrlResolver
import com.backspace.core.network.BackspaceRestClient
import com.backspace.core.network.BackspaceWebSocketClient
import com.backspace.core.network.SecureSessionStorage
import com.backspace.core.updater.GitHubReleaseUpdater
import com.backspace.core.voice.BackspaceVoiceEngine

class AppContainer(application: Application) {
    val sessionStorage: SecureSessionStorage by lazy { SecureSessionStorage(application) }
    val restClient: BackspaceRestClient by lazy { BackspaceRestClient() }
    val wsClient: BackspaceWebSocketClient by lazy { BackspaceWebSocketClient(restClient) }
    val voiceEngine: BackspaceVoiceEngine by lazy { BackspaceVoiceEngine(application, restClient, wsClient) }
    val releaseUpdater: GitHubReleaseUpdater by lazy { GitHubReleaseUpdater(restClient.okHttpClient) }
}

class BackspaceApplication : Application(), ImageLoaderFactory {
    lateinit var container: AppContainer
        private set

    override fun onCreate() {
        super.onCreate()
        container = AppContainer(this)
    }

    override fun newImageLoader(): ImageLoader {
        val imageHttpClient = container.restClient.okHttpClient.newBuilder()
            .addInterceptor { chain ->
                val original = chain.request()
                val builder = original.newBuilder()
                if (original.header("Accept").isNullOrBlank()) {
                    builder.header("Accept", "image/webp, image/avif, image/png, image/jpeg, */*")
                }
                if (original.header("Authorization").isNullOrBlank()) {
                    val session = container.sessionStorage.load()
                    if (session != null &&
                        session.token.isNotBlank() &&
                        UploadUrlResolver.isSameOriginAsInstance(original.url.toString(), session.instanceUrl)
                    ) {
                        builder.header("Authorization", "Bearer ${session.token}")
                    }
                }
                chain.proceed(builder.build())
            }
            .build()

        return ImageLoader.Builder(this)
            .okHttpClient(imageHttpClient)
            .memoryCache {
                MemoryCache.Builder(this)
                    .maxSizePercent(0.20)
                    .build()
            }
            .diskCache {
                DiskCache.Builder()
                    .directory(cacheDir.resolve("image_cache_v2"))
                    .maxSizeBytes(100L * 1024L * 1024L)
                    .build()
            }
            .crossfade(true)
            .build()
    }
}
