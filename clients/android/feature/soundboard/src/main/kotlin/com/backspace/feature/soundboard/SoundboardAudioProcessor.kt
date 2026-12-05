package com.backspace.feature.soundboard

import android.content.Context
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.net.Uri
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.abs
import kotlin.math.roundToInt

data class ProcessedAudioClip(
    val fileName: String,
    val mimeType: String,
    val bytes: ByteArray,
    val durationMs: Int,
)

/**
 * Utilitário nativo Android (MediaExtractor + MediaCodec) para recortar trecho (início/fim),
 * normalizar pico e aplicar ganho (0.2x..2.0x) em clipes de áudio antes do upload para o Soundboard,
 * exportando WAV PCM 16-bit compatível com o servidor Balacopapo (limite 5 MB).
 */
object SoundboardAudioProcessor {
    const val MAX_SOUNDBOARD_BYTES: Int = 5 * 1024 * 1024
    private const val MAX_SAFE_WAV_BYTES: Int = 4_800_000

    fun probeDurationMs(context: Context, uri: Uri): Long? {
        val retriever = MediaMetadataRetriever()
        return try {
            retriever.setDataSource(context, uri)
            retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull()
        } catch (_: Throwable) {
            null
        } finally {
            runCatching { retriever.release() }
        }
    }

    fun processTrimAndNormalizeToWav(
        context: Context,
        uri: Uri,
        baseFileName: String,
        startSec: Float,
        endSec: Float?,
        gain: Float,
        normalize: Boolean,
    ): ProcessedAudioClip? {
        val extractor = MediaExtractor()
        var codec: MediaCodec? = null
        try {
            extractor.setDataSource(context, uri, null)
            var audioTrackIndex = -1
            var inputFormat: MediaFormat? = null
            for (i in 0 until extractor.trackCount) {
                val fmt = extractor.getTrackFormat(i)
                val mime = fmt.getString(MediaFormat.KEY_MIME).orEmpty()
                if (mime.startsWith("audio/", ignoreCase = true)) {
                    audioTrackIndex = i
                    inputFormat = fmt
                    break
                }
            }
            if (audioTrackIndex < 0 || inputFormat == null) return null

            val mime = inputFormat.getString(MediaFormat.KEY_MIME) ?: return null
            var sampleRate = if (inputFormat.containsKey(MediaFormat.KEY_SAMPLE_RATE)) {
                inputFormat.getInteger(MediaFormat.KEY_SAMPLE_RATE).coerceAtLeast(8000)
            } else {
                44100
            }
            var channelCount = if (inputFormat.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) {
                inputFormat.getInteger(MediaFormat.KEY_CHANNEL_COUNT).coerceIn(1, 2)
            } else {
                1
            }

            extractor.selectTrack(audioTrackIndex)
            val startUs = (startSec.coerceAtLeast(0f).toDouble() * 1_000_000.0).toLong()
            val endUs = endSec?.takeIf { it > startSec }?.let { (it.toDouble() * 1_000_000.0).toLong() }

            if (startUs > 0L) {
                extractor.seekTo(startUs, MediaExtractor.SEEK_TO_CLOSEST_SYNC)
            }

            val decoder = MediaCodec.createDecoderByType(mime)
            codec = decoder
            decoder.configure(inputFormat, null, null, 0)
            decoder.start()

            val pcmOut = ByteArrayOutputStream()
            val bufferInfo = MediaCodec.BufferInfo()
            var inputDone = false
            var outputDone = false
            // Permite decodificar até ~9 MB estéreo (será reduzido para mono se necessário para caber em 4.8 MB)
            val maxRawPcmBytes = MAX_SAFE_WAV_BYTES * 2

            while (!outputDone) {
                if (!inputDone) {
                    val inIdx = decoder.dequeueInputBuffer(10_000L)
                    if (inIdx >= 0) {
                        val inBuf = decoder.getInputBuffer(inIdx)
                        if (inBuf != null) {
                            val sampleSize = extractor.readSampleData(inBuf, 0)
                            if (sampleSize < 0) {
                                decoder.queueInputBuffer(inIdx, 0, 0, 0L, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                                inputDone = true
                            } else {
                                val ptsUs = extractor.sampleTime
                                if (endUs != null && ptsUs > endUs + 500_000L) {
                                    decoder.queueInputBuffer(inIdx, 0, 0, ptsUs, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                                    inputDone = true
                                } else {
                                    decoder.queueInputBuffer(inIdx, 0, sampleSize, ptsUs, 0)
                                    extractor.advance()
                                }
                            }
                        }
                    }
                }

                val outIdx = decoder.dequeueOutputBuffer(bufferInfo, 10_000L)
                when {
                    outIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
                        val outFmt = decoder.outputFormat
                        if (outFmt.containsKey(MediaFormat.KEY_SAMPLE_RATE)) {
                            sampleRate = outFmt.getInteger(MediaFormat.KEY_SAMPLE_RATE).coerceAtLeast(8000)
                        }
                        if (outFmt.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) {
                            channelCount = outFmt.getInteger(MediaFormat.KEY_CHANNEL_COUNT).coerceIn(1, 2)
                        }
                    }
                    outIdx >= 0 -> {
                        val outBuf = decoder.getOutputBuffer(outIdx)
                        val chunkSize = bufferInfo.size
                        val ptsUs = bufferInfo.presentationTimeUs
                        if (outBuf != null && chunkSize > 0) {
                            val bytesPerFrame = channelCount * 2
                            val frameCount = chunkSize / bytesPerFrame.coerceAtLeast(2)
                            val chunkDurationUs = (frameCount.toLong() * 1_000_000L) / sampleRate.toLong()
                            val chunkEndUs = ptsUs + chunkDurationUs

                            val overlapsStart = chunkEndUs >= startUs
                            val overlapsEnd = endUs == null || ptsUs <= endUs
                            if (overlapsStart && overlapsEnd) {
                                outBuf.position(bufferInfo.offset)
                                outBuf.limit(bufferInfo.offset + chunkSize)

                                val trimStartFrames = if (ptsUs < startUs) {
                                    (((startUs - ptsUs) * sampleRate.toLong()) / 1_000_000L)
                                        .toInt()
                                        .coerceIn(0, frameCount)
                                } else {
                                    0
                                }
                                val trimEndFrames = if (endUs != null && chunkEndUs > endUs) {
                                    (((endUs - ptsUs) * sampleRate.toLong()) / 1_000_000L)
                                        .toInt()
                                        .coerceIn(trimStartFrames, frameCount)
                                } else {
                                    frameCount
                                }

                                val byteStart = trimStartFrames * bytesPerFrame
                                val byteLen = (trimEndFrames - trimStartFrames) * bytesPerFrame
                                if (byteLen > 0) {
                                    val copyBuf = ByteArray(byteLen)
                                    outBuf.position(bufferInfo.offset + byteStart)
                                    outBuf.get(copyBuf, 0, byteLen)
                                    pcmOut.write(copyBuf)
                                }
                            }
                            if (endUs != null && ptsUs > endUs) {
                                outputDone = true
                            }
                        }
                        decoder.releaseOutputBuffer(outIdx, false)
                        if ((bufferInfo.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
                            outputDone = true
                        }
                        if (pcmOut.size() >= maxRawPcmBytes) {
                            outputDone = true
                        }
                    }
                }
            }

            val rawBytes = pcmOut.toByteArray()
            if (rawBytes.size < 4) return null

            val totalShorts = rawBytes.size / 2
            var samples = ShortArray(totalShorts)
            ByteBuffer.wrap(rawBytes, 0, totalShorts * 2)
                .order(ByteOrder.LITTLE_ENDIAN)
                .asShortBuffer()
                .get(samples)

            // Se estéreo exceder o teto seguro do servidor, faz downmix para mono automaticamente
            if (channelCount == 2 && samples.size * 2 > MAX_SAFE_WAV_BYTES - 44) {
                val monoCount = samples.size / 2
                val mono = ShortArray(monoCount)
                for (i in 0 until monoCount) {
                    val mixed = (samples[i * 2].toInt() + samples[i * 2 + 1].toInt()) / 2
                    mono[i] = mixed.coerceIn(-32768, 32767).toShort()
                }
                samples = mono
                channelCount = 1
            }

            // Garante que o WAV final nunca ultrapasse MAX_SAFE_WAV_BYTES
            val maxSamples = (MAX_SAFE_WAV_BYTES - 44) / 2
            if (samples.size > maxSamples) {
                samples = samples.copyOf(maxSamples - (maxSamples % channelCount.coerceAtLeast(1)))
            }

            val normScale = if (normalize) {
                var peak = 0
                for (s in samples) {
                    val a = abs(s.toInt())
                    if (a > peak) peak = a
                }
                if (peak > 0) 30000.0 / peak.toDouble() else 1.0
            } else {
                1.0
            }

            val clampedGain = gain.coerceIn(0.2f, 2.0f).toDouble()
            val finalScale = normScale * clampedGain
            if (abs(finalScale - 1.0) > 0.005) {
                for (i in samples.indices) {
                    val scaled = (samples[i].toDouble() * finalScale).roundToInt().coerceIn(-32768, 32767)
                    samples[i] = scaled.toShort()
                }
            }

            val wavBytes = encodeWavPcm16(samples, sampleRate, channelCount)
            val frameCount = samples.size / channelCount.coerceAtLeast(1)
            val durationMs = ((frameCount.toLong() * 1000L) / sampleRate.toLong()).toInt().coerceAtLeast(100)
            val cleanBase = baseFileName.substringBeforeLast('.').ifBlank { "sound" }
            return ProcessedAudioClip(
                fileName = "$cleanBase.wav",
                mimeType = "audio/wav",
                bytes = wavBytes,
                durationMs = durationMs,
            )
        } catch (_: Throwable) {
            return null
        } finally {
            runCatching { codec?.stop() }
            runCatching { codec?.release() }
            runCatching { extractor.release() }
        }
    }

    private fun encodeWavPcm16(samples: ShortArray, sampleRate: Int, channels: Int): ByteArray {
        val dataBytes = samples.size * 2
        val totalSize = 44 + dataBytes
        val out = ByteBuffer.allocate(totalSize).order(ByteOrder.LITTLE_ENDIAN)
        val byteRate = sampleRate * channels * 2
        val blockAlign = (channels * 2).toShort()

        // RIFF header
        out.put('R'.code.toByte())
        out.put('I'.code.toByte())
        out.put('F'.code.toByte())
        out.put('F'.code.toByte())
        out.putInt(36 + dataBytes)
        out.put('W'.code.toByte())
        out.put('A'.code.toByte())
        out.put('V'.code.toByte())
        out.put('E'.code.toByte())

        // fmt subchunk
        out.put('f'.code.toByte())
        out.put('m'.code.toByte())
        out.put('t'.code.toByte())
        out.put(' '.code.toByte())
        out.putInt(16) // PCM subchunk size
        out.putShort(1) // PCM format
        out.putShort(channels.toShort())
        out.putInt(sampleRate)
        out.putInt(byteRate)
        out.putShort(blockAlign)
        out.putShort(16) // bits per sample

        // data subchunk
        out.put('d'.code.toByte())
        out.put('a'.code.toByte())
        out.put('t'.code.toByte())
        out.put('a'.code.toByte())
        out.putInt(dataBytes)
        for (s in samples) {
            out.putShort(s)
        }
        return out.array()
    }
}
