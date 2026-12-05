package com.backspace.core.voice

import android.content.Context
import android.media.AudioAttributes
import android.media.MediaPlayer
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors

/**
 * Player nativo leve para clipes do Soundboard usando AudioAttributes de comunicação/mídia
 * com limite de sons simultâneos, controle de volume e cache em disco LRU.
 */
class SoundboardAudioPlayer(
    appContext: Context? = null,
) {
    private val activePlayers = CopyOnWriteArrayList<MediaPlayer>()
    private val ioExecutor = Executors.newSingleThreadExecutor()
    private val cacheDir: File? = appContext?.cacheDir?.let { File(it, "soundboard_cache").apply { mkdirs() } }
    private val maxCacheBytes = 25L * 1024L * 1024L

    fun play(
        fullUrl: String,
        volume: Float,
        maxConcurrent: Int,
    ) {
        val clampedMax = maxConcurrent.coerceIn(1, 8)
        while (activePlayers.size >= clampedMax) {
            val oldest = activePlayers.firstOrNull() ?: break
            releasePlayer(oldest)
        }

        val clampedVol = volume.coerceIn(0f, 1f)
        val cachedFile = resolveCachedFile(fullUrl)
        if (cachedFile != null && cachedFile.exists() && cachedFile.length() > 0L) {
            cachedFile.setLastModified(System.currentTimeMillis())
            startPlayer(dataSource = cachedFile.absolutePath, volume = clampedVol)
            return
        }

        if (cacheDir != null && (fullUrl.startsWith("https://") || fullUrl.startsWith("http://"))) {
            ioExecutor.execute {
                val downloaded = downloadToCache(fullUrl, cachedFile)
                val source = downloaded?.absolutePath ?: fullUrl
                startPlayer(dataSource = source, volume = clampedVol)
            }
        } else {
            startPlayer(dataSource = fullUrl, volume = clampedVol)
        }
    }

    private fun startPlayer(dataSource: String, volume: Float) {
        val player = MediaPlayer().apply {
            setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build(),
            )
            setVolume(volume, volume)
            setOnPreparedListener { it.start() }
            setOnCompletionListener { releasePlayer(it) }
            setOnErrorListener { mp, _, _ ->
                releasePlayer(mp)
                true
            }
        }

        runCatching {
            activePlayers.add(player)
            player.setDataSource(dataSource)
            player.prepareAsync()
        }.onFailure {
            releasePlayer(player)
        }
    }

    private fun resolveCachedFile(fullUrl: String): File? {
        val dir = cacheDir ?: return null
        val digest = MessageDigest.getInstance("SHA-256").digest(fullUrl.toByteArray(Charsets.UTF_8))
        val key = digest.joinToString("") { "%02x".format(it) }.take(32)
        return File(dir, "$key.snd")
    }

    private fun downloadToCache(fullUrl: String, target: File?): File? {
        if (target == null) return null
        return runCatching {
            val conn = (URL(fullUrl).openConnection() as HttpURLConnection).apply {
                connectTimeout = 5_000
                readTimeout = 10_000
                instanceFollowRedirects = true
            }
            try {
                if (conn.responseCode !in 200..299) return@runCatching null
                val tmp = File(target.parentFile, "${target.name}.tmp")
                conn.inputStream.use { input ->
                    tmp.outputStream().use { out ->
                        input.copyTo(out)
                    }
                }
                if (tmp.length() > 0L) {
                    if (target.exists()) target.delete()
                    if (tmp.renameTo(target)) {
                        trimCacheLru()
                        target
                    } else {
                        tmp.delete()
                        null
                    }
                } else {
                    tmp.delete()
                    null
                }
            } finally {
                conn.disconnect()
            }
        }.getOrNull()
    }

    private fun trimCacheLru() {
        val dir = cacheDir ?: return
        val files = dir.listFiles()?.filter { it.isFile && !it.name.endsWith(".tmp") } ?: return
        var total = files.sumOf { it.length() }
        if (total <= maxCacheBytes) return
        files.sortedBy { it.lastModified() }.forEach { f ->
            if (total <= maxCacheBytes) return
            val len = f.length()
            if (f.delete()) {
                total -= len
            }
        }
    }

    fun stopAll() {
        activePlayers.toList().forEach { releasePlayer(it) }
    }

    private fun releasePlayer(player: MediaPlayer) {
        activePlayers.remove(player)
        runCatching {
            if (player.isPlaying) player.stop()
        }
        runCatching { player.release() }
    }
}
