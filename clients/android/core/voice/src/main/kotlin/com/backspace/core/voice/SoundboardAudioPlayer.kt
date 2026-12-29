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
                // Security (MED-23): fail CLOSED if downloadToCache rejects a redirect
                // or oversized (>5 MiB) payload — never fall back to passing `fullUrl`
                // directly to MediaPlayer.setDataSource().
                val downloaded = downloadToCache(fullUrl, cachedFile) ?: return@execute
                startPlayer(dataSource = downloaded.absolutePath, volume = clampedVol)
            }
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
            val parsed = URL(fullUrl)
            if (parsed.protocol != "https" && parsed.protocol != "http") return@runCatching null
            val conn = (parsed.openConnection() as HttpURLConnection).apply {
                connectTimeout = 5_000
                readTimeout = 10_000
                // Security (MED-23): Disable automatic redirects to prevent cross-origin SSRF/redirect abuse.
                instanceFollowRedirects = false
            }
            try {
                if (conn.responseCode !in 200..299) return@runCatching null
                val maxSingleFileBytes = 5L * 1024L * 1024L
                val declaredLen = conn.contentLengthLong
                if (declaredLen > maxSingleFileBytes) return@runCatching null
                val tmp = File(target.parentFile, "${target.name}.tmp")
                var totalRead = 0L
                val buffer = ByteArray(8192)
                conn.inputStream.use { input ->
                    tmp.outputStream().use { out ->
                        while (true) {
                            val read = input.read(buffer)
                            if (read <= 0) break
                            totalRead += read
                            if (totalRead > maxSingleFileBytes) {
                                tmp.delete()
                                return@runCatching null
                            }
                            out.write(buffer, 0, read)
                        }
                    }
                }
                if (totalRead > 0L) {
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
