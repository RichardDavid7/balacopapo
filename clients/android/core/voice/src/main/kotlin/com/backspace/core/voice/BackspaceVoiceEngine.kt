package com.backspace.core.voice

import android.content.Context
import android.content.Intent
import android.media.AudioManager
import android.media.ToneGenerator
import com.backspace.core.model.AudioChannelsMode
import com.backspace.core.model.AudioMode
import com.backspace.core.model.AudioOutputRoute
import com.backspace.core.model.AudioPolicyResolver
import com.backspace.core.model.Channel
import com.backspace.core.model.ChannelCategory
import com.backspace.core.model.EffectiveAudioConfig
import com.backspace.core.model.InstanceStreamingLimits
import com.backspace.core.model.NoiseSuppressionMode
import com.backspace.core.model.OpusFmtpParser
import com.backspace.core.model.PermissionBits
import com.backspace.core.model.SoundboardPlayPayload
import com.backspace.core.model.SoundboardSound
import com.backspace.core.model.SoundboardUrlValidator
import com.backspace.core.model.Space
import com.backspace.core.model.StreamPointerEvent
import com.backspace.core.model.TransmissionMode
import com.backspace.core.model.UserAudioPreferences
import com.backspace.core.model.VoiceTelemetry
import com.backspace.core.network.BackspaceRestClient
import com.backspace.core.network.BackspaceWebSocketClient
import com.backspace.core.network.RealtimeSnapshot
import com.backspace.core.network.VoiceMovedEvent
import io.livekit.android.AudioOptions
import io.livekit.android.ConnectOptions
import io.livekit.android.LiveKit
import io.livekit.android.LiveKitOverrides
import io.livekit.android.RoomOptions
import io.livekit.android.audio.AudioProcessorInterface
import io.livekit.android.audio.AudioProcessorOptions
import io.livekit.android.events.RoomEvent
import io.livekit.android.events.collect
import io.livekit.android.renderer.TextureViewRenderer
import io.livekit.android.room.Room
import io.livekit.android.room.participant.AudioTrackPublishDefaults
import io.livekit.android.room.participant.AudioTrackPublishOptions
import io.livekit.android.room.participant.VideoTrackPublishDefaults
import io.livekit.android.room.track.DataPublishReliability
import io.livekit.android.room.track.LocalAudioTrack
import io.livekit.android.room.track.LocalAudioTrackOptions
import io.livekit.android.room.track.LocalVideoTrack
import io.livekit.android.room.track.LocalVideoTrackOptions
import io.livekit.android.room.track.RemoteAudioTrack
import io.livekit.android.room.track.RemoteTrackPublication
import io.livekit.android.room.track.Track
import io.livekit.android.room.track.VideoCaptureParameter
import io.livekit.android.room.track.VideoEncoding
import io.livekit.android.room.track.VideoTrack
import io.livekit.android.room.track.screencapture.ScreenCaptureParams
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.ConcurrentHashMap
import kotlin.coroutines.resume
import kotlin.math.abs
import kotlin.math.round
import kotlin.math.roundToInt
import kotlin.math.sqrt
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import livekit.org.webrtc.RTCStatsCollectorCallback
import livekit.org.webrtc.RTCStatsReport

enum class VoiceConnectionStatus {
    IDLE,
    CONNECTING,
    CONNECTED,
    RECONNECTING,
    ERROR,
}

data class VoiceVideoTile(
    val id: String,
    val participantName: String,
    val isScreenShare: Boolean,
    val isLocal: Boolean,
    val videoTrack: VideoTrack,
    val userId: String = "",
)

data class RemoteStreamInfo(
    val key: String,
    val userId: String,
    val participantSid: String,
    val participantName: String,
    val publicationSid: String,
    val isScreenShare: Boolean,
    val isWatched: Boolean,
    val hasAudioTrack: Boolean = false,
)

data class VoiceChannelOption(
    val id: String,
    val name: String,
    val categoryName: String? = null,
    val participantCount: Int = 0,
)

data class VoiceParticipantUi(
    val userId: String,
    val username: String,
    val isSpeaking: Boolean = false,
    val isMuted: Boolean = false,
    val isDeafened: Boolean = false,
    val hasVideo: Boolean = false,
    val hasCamera: Boolean = false,
    val hasScreenShare: Boolean = false,
    val isSpaceMuted: Boolean = false,
    val isSpaceDeafened: Boolean = false,
    val isLocal: Boolean = false,
)

data class VoiceSessionState(
    val status: VoiceConnectionStatus = VoiceConnectionStatus.IDLE,
    val spaceId: String? = null,
    val spaceName: String = "",
    val channelId: String? = null,
    val channelName: String = "",
    val channelTopic: String? = null,
    val isDmCall: Boolean = false,
    val isOutgoingRinging: Boolean = false,
    val isMuted: Boolean = false,
    val isDeafened: Boolean = false,
    val isPttPressed: Boolean = false,
    val isVadGateOpen: Boolean = false,
    val isCameraOn: Boolean = false,
    val isFrontCamera: Boolean = true,
    val isScreenSharing: Boolean = false,
    val isIdleSuspended: Boolean = false,
    val micInputLevel: Float = 0f,
    val connectionQuality: String = "GOOD",
    val iceState: String = "IDLE",
    val opusFmtpLine: String? = null,
    val outputRoute: AudioOutputRoute = AudioOutputRoute.SPEAKER,
    val isWiredHeadsetConnected: Boolean = false,
    val isBluetoothConnected: Boolean = false,
    val userPrefs: UserAudioPreferences = UserAudioPreferences(),
    val streamingLimits: InstanceStreamingLimits = InstanceStreamingLimits(),
    val effectiveAudio: EffectiveAudioConfig = AudioPolicyResolver.resolveEffectiveConfig(
        policy = AudioPolicyResolver.resolvePolicy(),
        userPrefs = UserAudioPreferences(),
    ),
    val participants: List<VoiceParticipantUi> = emptyList(),
    val videoTiles: List<VoiceVideoTile> = emptyList(),
    val watchedStreamKeys: Set<String> = emptySet(),
    val availableRemoteStreams: List<RemoteStreamInfo> = emptyList(),
    val participantVolumes: Map<String, Float> = emptyMap(),
    val streamVolumes: Map<String, Float> = emptyMap(),
    val localMutedUsers: Set<String> = emptySet(),
    val mutedSoundboardUserIds: Set<String> = emptySet(),
    val spaceVoiceChannels: List<VoiceChannelOption> = emptyList(),
    val canSpaceMute: Boolean = false,
    val canSpaceDeafen: Boolean = false,
    val canMoveMembers: Boolean = false,
    val canDisconnectMembers: Boolean = false,
    val moderationNotice: String? = null,
    val telemetry: VoiceTelemetry = VoiceTelemetry(),
    val instanceRttMs: Int? = null,
    val p2pPeerLastSeenMs: Map<String, Long> = emptyMap(),
    val soundboardVolume: Float = 0.8f,
    val lastSoundboardEvent: String? = null,
    val streamPointers: List<StreamPointerEvent> = emptyList(),
    val errorMessage: String? = null,
)

/**
 * Processador DSP de captura em tempo real para RNNoise neural + medidor de microfone + Gate VAD opcional:
 * - Quando `rnnoiseEnabled == true`, aplica supressão de ruído neural local (RNNoise 48 kHz / 10 ms)
 *   com suporte automático a 48 kHz direto (1:1) e resample linear para 16/32 kHz, sem alocações no loop.
 * - Quando `vadEnabled == false` ou `vadThreshold <= 0.005f` (Automático), o gate opera em pass-through puro
 *   sem zerar nenhum sample PCM (deixa NS/AEC/AGC/DTX/RNNoise atuarem sem cortar sílabas).
 * - Mede o RMS na banda base de voz (banda 0, 0–8 kHz) com detecção de escala travada.
 */
private class VadGateAudioProcessor : AudioProcessorInterface {
    @Volatile var vadEnabled: Boolean = false
    @Volatile var vadThreshold: Float = 0.0f
    @Volatile var rnnoiseEnabled: Boolean = false
    @Volatile var latestRmsLevel: Float = 0f
    @Volatile var isGateOpen: Boolean = false
    @Volatile var lastFrameTimeMs: Long = 0L

    private var channels: Int = 1
    private var currentGain: Float = 1.0f
    private var lastVoiceDetectedMs: Long = 0L
    private var floatUsesInt16Scale: Boolean = false

    private val rnnoiseLock = Any()
    private var rnnoiseStates: Array<NativeRnnoise?> = emptyArray()
    @Volatile private var rnnoiseLoadFailed: Boolean = false
    private var rnnoiseIn = FloatArray(NativeRnnoise.FRAME_SIZE)
    private var rnnoiseOut = FloatArray(NativeRnnoise.FRAME_SIZE)

    private val holdDurationMs = 750L

    override fun isEnabled(): Boolean = true

    override fun getName(): String = "BalacopapoVadGate"

    override fun initializeAudioProcessing(sampleRateHz: Int, numChannels: Int) {
        channels = numChannels.coerceAtLeast(1)
        currentGain = 1.0f
        floatUsesInt16Scale = false
        isGateOpen = !vadEnabled || vadThreshold <= 0.005f
    }

    override fun resetAudioProcessing(newRate: Int) {
        currentGain = 1.0f
        floatUsesInt16Scale = false
        releaseRnnoise()
    }

    fun releaseRnnoise() {
        synchronized(rnnoiseLock) {
            for (st in rnnoiseStates) {
                runCatching { st?.close() }
            }
            rnnoiseStates = emptyArray()
        }
    }

    private fun ensureRnnoiseStatesLocked(channelCount: Int): Boolean {
        if (!rnnoiseEnabled || rnnoiseLoadFailed) return false
        if (rnnoiseStates.size == channelCount && rnnoiseStates.all { it != null }) return true
        for (st in rnnoiseStates) {
            runCatching { st?.close() }
        }
        val created = Array<NativeRnnoise?>(channelCount) {
            NativeRnnoise.create()
        }
        if (created.any { it == null }) {
            for (st in created) {
                runCatching { st?.close() }
            }
            rnnoiseStates = emptyArray()
            rnnoiseLoadFailed = true
            return false
        }
        rnnoiseStates = created
        val frameSize = (created[0]?.frameSize ?: 480).coerceAtLeast(1)
        if (rnnoiseIn.size != frameSize) {
            rnnoiseIn = FloatArray(frameSize)
            rnnoiseOut = FloatArray(frameSize)
        }
        return true
    }

    private fun applyRnnoiseFloat(
        fb: java.nio.FloatBuffer,
        numBands: Int,
        framesPerBand: Int,
        ch: Int,
    ) {
        val totalCount = fb.remaining()
        val band0Stride = framesPerBand * ch
        if (totalCount < band0Stride) return

        // Detecta se o buffer float do WebRTC está na faixa int16 (-32768..32767) ou normalizado (-1..1)
        for (i in 0 until band0Stride) {
            if (abs(fb.get(i)) > 2.0f) {
                floatUsesInt16Scale = true
                break
            }
        }
        val scale = if (floatUsesInt16Scale) 32768.0f else 1.0f
        val invScale = 1.0f / scale

        synchronized(rnnoiseLock) {
            if (!ensureRnnoiseStatesLocked(ch)) return
            val frameSize = rnnoiseIn.size
            var avgSpeechProb = 0f

            for (c in 0 until ch) {
                val st = rnnoiseStates.getOrNull(c) ?: continue
                val baseOffset = c * framesPerBand

                // Copia (ou faz upsample linear) da banda 0 para rnnoiseIn [-1..1]
                if (framesPerBand == frameSize) {
                    for (i in 0 until frameSize) {
                        rnnoiseIn[i] = (fb.get(baseOffset + i) * invScale).coerceIn(-1.0f, 1.0f)
                    }
                } else {
                    val lastSrc = (framesPerBand - 1).coerceAtLeast(1)
                    val ratio = lastSrc.toFloat() / (frameSize - 1).coerceAtLeast(1).toFloat()
                    for (i in 0 until frameSize) {
                        val pos = i * ratio
                        val idx = pos.toInt().coerceIn(0, framesPerBand - 1)
                        val nextIdx = (idx + 1).coerceAtMost(framesPerBand - 1)
                        val frac = pos - idx
                        val s0 = fb.get(baseOffset + idx)
                        val s1 = fb.get(baseOffset + nextIdx)
                        rnnoiseIn[i] = ((s0 + (s1 - s0) * frac) * invScale).coerceIn(-1.0f, 1.0f)
                    }
                }

                val prob = runCatching { st.processFrame(rnnoiseIn, rnnoiseOut) }.getOrDefault(1.0f)
                avgSpeechProb += prob.coerceIn(0f, 1f)

                // Escreve de volta (ou faz downsample linear) para a banda 0
                if (framesPerBand == frameSize) {
                    for (i in 0 until frameSize) {
                        fb.put(baseOffset + i, rnnoiseOut[i] * scale)
                    }
                } else {
                    val lastOut = (frameSize - 1).coerceAtLeast(1)
                    val ratio = lastOut.toFloat() / (framesPerBand - 1).coerceAtLeast(1).toFloat()
                    for (i in 0 until framesPerBand) {
                        val pos = i * ratio
                        val idx = pos.toInt().coerceIn(0, frameSize - 1)
                        val nextIdx = (idx + 1).coerceAtMost(frameSize - 1)
                        val frac = pos - idx
                        val s0 = rnnoiseOut[idx]
                        val s1 = rnnoiseOut[nextIdx]
                        fb.put(baseOffset + i, (s0 + (s1 - s0) * frac) * scale)
                    }
                }
            }

            // Se o WebRTC forneceu split-band (numBands > 1), atenua suavemente chiado nas bandas altas
            if (numBands > 1 && totalCount > band0Stride) {
                val speechProb = (avgSpeechProb / ch.toFloat()).coerceIn(0f, 1f)
                val hfGain = 0.20f + 0.80f * speechProb
                for (i in band0Stride until totalCount) {
                    fb.put(i, fb.get(i) * hfGain)
                }
            }
        }
    }

    private fun applyRnnoiseShort(
        sb: java.nio.ShortBuffer,
        numBands: Int,
        framesPerBand: Int,
        ch: Int,
    ) {
        val totalCount = sb.remaining()
        val band0Stride = framesPerBand * ch
        if (totalCount < band0Stride) return

        synchronized(rnnoiseLock) {
            if (!ensureRnnoiseStatesLocked(ch)) return
            val frameSize = rnnoiseIn.size
            var avgSpeechProb = 0f

            for (c in 0 until ch) {
                val st = rnnoiseStates.getOrNull(c) ?: continue
                if (framesPerBand == frameSize) {
                    for (i in 0 until frameSize) {
                        rnnoiseIn[i] = (sb.get(i * ch + c).toFloat() / 32768.0f).coerceIn(-1.0f, 1.0f)
                    }
                } else {
                    val lastSrc = (framesPerBand - 1).coerceAtLeast(1)
                    val ratio = lastSrc.toFloat() / (frameSize - 1).coerceAtLeast(1).toFloat()
                    for (i in 0 until frameSize) {
                        val pos = i * ratio
                        val idx = pos.toInt().coerceIn(0, framesPerBand - 1)
                        val nextIdx = (idx + 1).coerceAtMost(framesPerBand - 1)
                        val frac = pos - idx
                        val s0 = sb.get(idx * ch + c).toFloat()
                        val s1 = sb.get(nextIdx * ch + c).toFloat()
                        rnnoiseIn[i] = ((s0 + (s1 - s0) * frac) / 32768.0f).coerceIn(-1.0f, 1.0f)
                    }
                }

                val prob = runCatching { st.processFrame(rnnoiseIn, rnnoiseOut) }.getOrDefault(1.0f)
                avgSpeechProb += prob.coerceIn(0f, 1f)

                if (framesPerBand == frameSize) {
                    for (i in 0 until frameSize) {
                        val sample = (rnnoiseOut[i] * 32767.0f).roundToInt().coerceIn(-32768, 32767)
                        sb.put(i * ch + c, sample.toShort())
                    }
                } else {
                    val lastOut = (frameSize - 1).coerceAtLeast(1)
                    val ratio = lastOut.toFloat() / (framesPerBand - 1).coerceAtLeast(1).toFloat()
                    for (i in 0 until framesPerBand) {
                        val pos = i * ratio
                        val idx = pos.toInt().coerceIn(0, frameSize - 1)
                        val nextIdx = (idx + 1).coerceAtMost(frameSize - 1)
                        val frac = pos - idx
                        val s0 = rnnoiseOut[idx]
                        val s1 = rnnoiseOut[nextIdx]
                        val sample = ((s0 + (s1 - s0) * frac) * 32767.0f).roundToInt().coerceIn(-32768, 32767)
                        sb.put(i * ch + c, sample.toShort())
                    }
                }
            }

            if (numBands > 1 && totalCount > band0Stride) {
                val speechProb = (avgSpeechProb / ch.toFloat()).coerceIn(0f, 1f)
                val hfGain = 0.20f + 0.80f * speechProb
                for (i in band0Stride until totalCount) {
                    val sample = (sb.get(i) * hfGain).roundToInt().coerceIn(-32768, 32767)
                    sb.put(i, sample.toShort())
                }
            }
        }
    }

    override fun processAudio(numBands: Int, numFrames: Int, buffer: ByteBuffer) {
        val dup = buffer.duplicate().order(ByteOrder.LITTLE_ENDIAN)
        val remainingBytes = dup.remaining()
        if (remainingBytes <= 0) return

        val nowMs = System.currentTimeMillis()
        lastFrameTimeMs = nowMs

        val ch = channels.coerceAtLeast(1)
        val framesPerBand = numFrames.coerceAtLeast(1)
        val expectedSamples = numBands.coerceAtLeast(1) * framesPerBand * ch
        val isFloatBuffer = expectedSamples > 0 && remainingBytes == expectedSamples * 4

        // 1. Aplica RNNoise neural antes da medição RMS / gate manual (quando ativo)
        if (rnnoiseEnabled && !rnnoiseLoadFailed) {
            if (isFloatBuffer) {
                applyRnnoiseFloat(dup.asFloatBuffer(), numBands.coerceAtLeast(1), framesPerBand, ch)
            } else {
                applyRnnoiseShort(dup.asShortBuffer(), numBands.coerceAtLeast(1), framesPerBand, ch)
            }
        }

        // 2. Mede o RMS na banda base de voz (banda 0, 0-8kHz)
        val rmsNormalized: Float = if (isFloatBuffer) {
            val fb = dup.asFloatBuffer()
            val totalCount = fb.remaining()
            if (totalCount <= 0) return
            val band0Count = minOf(totalCount, framesPerBand * ch)
            var sumSq = 0.0
            var maxAbs = 0f
            for (i in 0 until band0Count) {
                val s = fb.get(i)
                val a = abs(s)
                if (a > maxAbs) maxAbs = a
                sumSq += s.toDouble() * s.toDouble()
            }
            if (maxAbs > 2.0f) {
                floatUsesInt16Scale = true
            }
            val rawRms = sqrt(sumSq / band0Count.toDouble()).toFloat()
            val scale = if (floatUsesInt16Scale) 32768.0f else 1.0f
            ((rawRms / scale) * 4.5f).coerceIn(0f, 1f)
        } else {
            val sb = dup.asShortBuffer()
            val totalCount = sb.remaining()
            if (totalCount <= 0) return
            val band0Count = minOf(totalCount, framesPerBand * ch)
            var sumSq = 0.0
            for (i in 0 until band0Count) {
                val s = sb.get(i).toDouble() / 32768.0
                sumSq += s * s
            }
            val rawRms = sqrt(sumSq / band0Count.toDouble()).toFloat()
            (rawRms * 4.5f).coerceIn(0f, 1f)
        }

        latestRmsLevel = rmsNormalized

        // Modo Automático (padrão) ou PTT: pass-through puro sem alterar o PCM do microfone
        val activeThreshold = vadThreshold.coerceIn(0.0f, 0.8f)
        if (!vadEnabled || activeThreshold <= 0.005f) {
            isGateOpen = rmsNormalized >= 0.015f
            currentGain = 1.0f
            return
        }

        val openThreshold = activeThreshold.coerceIn(0.01f, 0.8f)
        val closeThreshold = (openThreshold * 0.55f).coerceAtLeast(0.008f)

        val shouldHoldOpen = if (isGateOpen) {
            rmsNormalized >= closeThreshold
        } else {
            rmsNormalized >= openThreshold
        }

        if (shouldHoldOpen) {
            lastVoiceDetectedMs = nowMs
            isGateOpen = true
        } else if (isGateOpen && (nowMs - lastVoiceDetectedMs) >= holdDurationMs) {
            isGateOpen = false
        }

        val targetGain = if (isGateOpen) 1.0f else 0.0f
        currentGain = when {
            // Ataque instantâneo para não cortar o início de palavras/consoantes
            targetGain > currentGain -> 1.0f
            // Liberação suave (~160ms) para evitar corte seco
            targetGain < currentGain -> (currentGain - 0.06f).coerceAtLeast(0.0f)
            else -> currentGain
        }

        if (currentGain >= 0.999f) return

        val gain = if (currentGain <= 0.001f) 0.0f else currentGain
        if (isFloatBuffer) {
            val fb = dup.asFloatBuffer()
            val count = fb.remaining()
            for (i in 0 until count) {
                fb.put(i, if (gain == 0.0f) 0.0f else fb.get(i) * gain)
            }
        } else {
            val sb = dup.asShortBuffer()
            val count = sb.remaining()
            for (i in 0 until count) {
                val sample = if (gain == 0.0f) 0 else (sb.get(i) * gain).roundToInt().coerceIn(-32768, 32767)
                sb.put(i, sample.toShort())
            }
        }
    }
}

private data class ParsedRtcStats(
    val rttMs: Int? = null,
    val jitterMs: Double? = null,
    val packetLossPercent: Double? = null,
    val txBytes: Long? = null,
    val txTimestampUs: Double? = null,
    val rxBytes: Long? = null,
    val rxTimestampUs: Double? = null,
    val rxPacketsReceived: Long? = null,
    val rxPacketsLost: Long? = null,
    val codec: String? = null,
    val sdpFmtpLine: String? = null,
    val iceState: String? = null,
)

/**
 * Motor de voz nativo estilo Mumble para o Balacopapo.
 * Integra LiveKit C++ WebRTC + Opus hierárquico + Gate VAD real + Telemetria WebRTC +
 * Múltiplos streams opt-in + ForegroundService + Idle Suspend.
 */
class BackspaceVoiceEngine(
    private val appContext: Context,
    private val restClient: BackspaceRestClient,
    private val wsClient: BackspaceWebSocketClient,
) {
    private val scope = CoroutineScope(
        SupervisorJob() + Dispatchers.Main.immediate + CoroutineExceptionHandler { _, _ -> },
    )
    private val audioRouter = VoiceAudioRouter(appContext)
    private val prefsStorage = AudioPreferencesStorage(appContext)
    private val uiSounds = VoiceUiSoundPlayer(appContext)
    private val soundboardPlayer = SoundboardAudioPlayer(appContext)
    private val vadGateProcessor = VadGateAudioProcessor()
    @Volatile private var lastMicRecoveryAtMs: Long = 0L
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }

    private val _state = MutableStateFlow(
        run {
            val savedPrefs = prefsStorage.load()
            VoiceSessionState(
                userPrefs = savedPrefs,
                effectiveAudio = AudioPolicyResolver.resolveEffectiveConfig(
                    policy = AudioPolicyResolver.resolvePolicy(),
                    userPrefs = savedPrefs,
                ),
                soundboardVolume = prefsStorage.loadSoundboardVolume(),
                mutedSoundboardUserIds = prefsStorage.loadMutedSoundboardUserIds(),
                isWiredHeadsetConnected = audioRouter.hasWiredHeadset(),
                isBluetoothConnected = audioRouter.hasBluetoothHeadset(),
            )
        },
    )
    val state: StateFlow<VoiceSessionState> = _state.asStateFlow()

    private var room: Room? = null
    private val _activityMessages = MutableSharedFlow<String>(extraBufferCapacity = 64)
    val activityMessages: SharedFlow<String> = _activityMessages.asSharedFlow()

    fun publishActivityData(jsonPayload: String) {
        val lkRoom = room ?: return
        scope.launch {
            runCatching {
                lkRoom.localParticipant.publishData(
                    data = jsonPayload.toByteArray(Charsets.UTF_8),
                    reliability = DataPublishReliability.RELIABLE,
                )
            }
        }
    }
    private var roomEventsJob: Job? = null
    private var policyObserverJob: Job? = null
    private var voiceStatusObserverJob: Job? = null
    private var voiceMovedObserverJob: Job? = null
    private var voiceModerationObserverJob: Job? = null
    private var ringbackJob: Job? = null
    private var idleSuspendJob: Job? = null
    private var telemetryJob: Job? = null
    private var pttReleaseJob: Job? = null
    private var reconfigureJob: Job? = null
    private var pointerSweepJob: Job? = null
    private val streamPointerMap = LinkedHashMap<String, StreamPointerEvent>()
    private val deafenedIdentities = ConcurrentHashMap.newKeySet<String>()
    private val dismissedDmStreamKeys = ConcurrentHashMap.newKeySet<String>()

    private val pointerPalette = listOf(
        "#a78bfa",
        "#34d399",
        "#38bdf8",
        "#fbbf24",
        "#fb7185",
        "#f472b6",
        "#2dd4bf",
        "#fb923c",
    )

    private var currentInstanceUrl: String? = null
    private var currentJwt: String? = null

    init {
        syncVadProcessorState(_state.value)
        VoiceServiceControllerBridge.onToggleMute = { toggleMute() }
        VoiceServiceControllerBridge.onToggleDeafen = { toggleDeafen() }
        VoiceServiceControllerBridge.onDisconnect = { leaveChannel() }
        startVoiceModerationObservers()
    }

    private fun startVoiceModerationObservers() {
        voiceMovedObserverJob?.cancel()
        voiceMovedObserverJob = scope.launch {
            wsClient.voiceMovedEvents.collect { event ->
                handleVoiceMovedEvent(event)
            }
        }
        voiceModerationObserverJob?.cancel()
        voiceModerationObserverJob = scope.launch {
            wsClient.voiceModerationEvents.collect { eventType ->
                handleVoiceModerationEvent(eventType)
            }
        }
    }

    private suspend fun handleVoiceMovedEvent(event: VoiceMovedEvent) {
        val currentState = _state.value
        if (currentState.status == VoiceConnectionStatus.IDLE || currentState.isDmCall) return
        if (event.channelId.isBlank() || event.channelId == currentState.channelId) return

        val instUrl = currentInstanceUrl ?: return
        val tok = currentJwt ?: return
        val targetSpaceId = event.spaceId.ifBlank { currentState.spaceId.orEmpty() }
        if (targetSpaceId.isBlank()) return

        var targetSpace = wsClient.snapshot.value.spaces.firstOrNull { it.id == targetSpaceId }
        var targetChannel = targetSpace?.channels?.firstOrNull { it.id == event.channelId }
        if (targetSpace == null || targetChannel == null) {
            val fetched = runCatching { restClient.getSpaceDetail(instUrl, tok, targetSpaceId) }.getOrNull()
            if (fetched != null) {
                targetSpace = fetched
                targetChannel = fetched.channels.firstOrNull { it.id == event.channelId }
            }
        }
        val resolvedSpace = targetSpace ?: return
        val resolvedChannel = targetChannel ?: return
        val resolvedCategory = resolvedSpace.categories.firstOrNull { it.id == resolvedChannel.categoryId }

        _state.update {
            it.copy(
                status = VoiceConnectionStatus.RECONNECTING,
                moderationNotice = "Movido para #${resolvedChannel.name}",
            )
        }
        joinChannel(
            instanceUrl = instUrl,
            jwtToken = tok,
            space = resolvedSpace,
            category = resolvedCategory,
            channel = resolvedChannel,
        )
    }

    private suspend fun handleVoiceModerationEvent(eventType: String) {
        val cur = _state.value
        if (cur.status == VoiceConnectionStatus.IDLE || cur.isDmCall) return
        val spaceId = cur.spaceId
        val myUserId = wsClient.snapshot.value.currentUser?.id
        val spaceState = if (!spaceId.isNullOrBlank() && !myUserId.isNullOrBlank()) {
            wsClient.snapshot.value.spaceVoiceStates["$spaceId:$myUserId"]
        } else {
            null
        }

        when (eventType) {
            "voice_disconnected" -> {
                _state.update {
                    it.copy(moderationNotice = "Você foi desconectado da chamada por um moderador.")
                }
                leaveChannel(notifyServerLeave = false)
            }
            "voice_space_muted", "voice_permission_muted" -> {
                val forcedMuted = spaceState?.spaceMuted == true || spaceState?.permissionMuted == true
                if (forcedMuted) {
                    _state.update {
                        it.copy(moderationNotice = "Seu microfone foi silenciado no Grupo por um moderador.")
                    }
                    if (!cur.isMuted) {
                        applyMuteDeafenState(isMuted = true, isDeafened = cur.isDeafened)
                    }
                } else {
                    _state.update { it.copy(moderationNotice = null) }
                    room?.let { refreshParticipants(it) }
                }
            }
            "voice_space_deafened" -> {
                val forcedDeafened = spaceState?.spaceDeafened == true
                if (forcedDeafened) {
                    _state.update {
                        it.copy(moderationNotice = "Seu áudio foi ensurdecido no Grupo por um moderador.")
                    }
                    if (!cur.isDeafened) {
                        applyMuteDeafenState(isMuted = true, isDeafened = true)
                    }
                } else {
                    _state.update { it.copy(moderationNotice = null) }
                    room?.let { refreshParticipants(it) }
                }
            }
        }
    }

    fun clearModerationNotice() {
        _state.update { it.copy(moderationNotice = null) }
    }

    fun joinChannel(
        instanceUrl: String,
        jwtToken: String,
        space: Space,
        category: ChannelCategory?,
        channel: Channel,
    ) {
        scope.launch {
            if (_state.value.channelId == channel.id && _state.value.status == VoiceConnectionStatus.CONNECTED) {
                return@launch
            }
            cleanupRoomOnly()

            currentInstanceUrl = instanceUrl
            currentJwt = jwtToken

            val snapshot = wsClient.snapshot.value
            val policy = AudioPolicyResolver.resolvePolicy(
                instance = snapshot.streamingLimits,
                space = space,
                category = category,
                channel = channel,
            )
            val effective = AudioPolicyResolver.resolveEffectiveConfig(policy, _state.value.userPrefs)
            val preferredRoute = audioRouter.detectPreferredRoute()
            val wiredConnected = audioRouter.hasWiredHeadset()
            val btConnected = audioRouter.hasBluetoothHeadset()

            _state.update {
                it.copy(
                    status = VoiceConnectionStatus.CONNECTING,
                    spaceId = space.id,
                    spaceName = space.name,
                    channelId = channel.id,
                    channelName = channel.name,
                    channelTopic = channel.topic,
                    isDmCall = false,
                    isOutgoingRinging = false,
                    isMuted = false,
                    isDeafened = false,
                    isVadGateOpen = false,
                    iceState = "CHECKING",
                    effectiveAudio = effective,
                    outputRoute = preferredRoute,
                    isWiredHeadsetConnected = wiredConnected,
                    isBluetoothConnected = btConnected,
                    watchedStreamKeys = emptySet(),
                    availableRemoteStreams = emptyList(),
                    isIdleSuspended = false,
                    errorMessage = null,
                )
            }
            refreshSpaceContext(snapshot)
            syncVadProcessorState(_state.value)

            runCatching {
                wsClient.sendVoiceJoin(channel.id)
                val tokenResp = restClient.requestLiveKitToken(instanceUrl, jwtToken, channel.id)

                audioRouter.enterVoiceMode()
                audioRouter.setOutputRoute(preferredRoute)
                delay(180L)

                val lkRoom = createConfiguredRoom(effective)
                room = lkRoom
                observeRoomEvents(lkRoom)

                // Opt-in para streams de vídeo/tela em canais de Grupo (áudio de voz sempre assinado!)
                lkRoom.connect(
                    url = tokenResp.url,
                    token = tokenResp.token,
                    options = ConnectOptions(autoSubscribe = false),
                )
                syncRemoteSubscriptions(lkRoom)

                // Mantém hardware do microfone aquecido para VAD/PTT sem corte no início da fala
                lkRoom.localParticipant.setMicrophoneEnabled(true)
                delay(120L)
                val desiredMicEnabled = computeDesiredMicEnabled(_state.value)
                val micPub = lkRoom.localParticipant.audioTrackPublications
                    .firstOrNull { (pub, _) -> pub.source == Track.Source.MICROPHONE }
                if (micPub == null || micPub.first.muted || micPub.second == null) {
                    runCatching { lkRoom.localParticipant.setMicrophoneEnabled(true) }
                }
                (lkRoom.localParticipant.audioTrackPublications
                    .firstOrNull { (pub, _) -> pub.source == Track.Source.MICROPHONE }
                    ?.second as? LocalAudioTrack)?.enabled = desiredMicEnabled
                uiSounds.play(VoiceUiSound.USER_JOIN, _state.value.userPrefs.uiSoundsEnabled)

                wsClient.sendVoiceStatus(
                    isMuted = false,
                    isDeafened = false,
                    isCameraOn = false,
                    isScreenSharing = false,
                )

                VoiceForegroundService.startOrUpdate(
                    context = appContext,
                    spaceName = space.name,
                    channelName = channel.name,
                    isMuted = _state.value.isMuted,
                    isDeafened = _state.value.isDeafened,
                    bitrateKbps = effective.bitrateKbps,
                )

                _state.update {
                    it.copy(
                        status = VoiceConnectionStatus.CONNECTED,
                        iceState = "CONNECTED",
                    )
                }
                syncVadProcessorState(_state.value)
                refreshParticipants(lkRoom)
                startPolicyObserver()
                startVoiceStatusObserver()
                startTelemetryLoop()
                scheduleIdleSuspendCheck()
            }.onFailure { err ->
                cleanupRoomOnly()
                wsClient.sendVoiceLeave()
                _state.update {
                    it.copy(
                        status = VoiceConnectionStatus.ERROR,
                        iceState = "FAILED",
                        errorMessage = err.message ?: "Voice connection failed",
                    )
                }
            }
        }
    }

    fun joinDmCall(
        instanceUrl: String,
        jwtToken: String,
        dmChannelId: String,
        dmTitle: String,
        isOutgoing: Boolean = true,
    ) {
        scope.launch {
            if (_state.value.channelId == dmChannelId && _state.value.status == VoiceConnectionStatus.CONNECTED) {
                return@launch
            }
            cleanupRoomOnly()

            currentInstanceUrl = instanceUrl
            currentJwt = jwtToken

            val snapshot = wsClient.snapshot.value
            val policy = AudioPolicyResolver.resolvePolicy(instance = snapshot.streamingLimits)
            val effective = AudioPolicyResolver.resolveEffectiveConfig(policy, _state.value.userPrefs)
            val preferredRoute = audioRouter.detectPreferredRoute()
            val wiredConnected = audioRouter.hasWiredHeadset()
            val btConnected = audioRouter.hasBluetoothHeadset()

            _state.update {
                it.copy(
                    status = VoiceConnectionStatus.CONNECTING,
                    spaceId = null,
                    spaceName = "DM",
                    channelId = dmChannelId,
                    channelName = dmTitle,
                    channelTopic = null,
                    isDmCall = true,
                    isOutgoingRinging = isOutgoing,
                    isMuted = false,
                    isDeafened = false,
                    isVadGateOpen = false,
                    iceState = "CHECKING",
                    effectiveAudio = effective,
                    outputRoute = preferredRoute,
                    isWiredHeadsetConnected = wiredConnected,
                    isBluetoothConnected = btConnected,
                    watchedStreamKeys = emptySet(),
                    availableRemoteStreams = emptyList(),
                    spaceVoiceChannels = emptyList(),
                    canSpaceMute = false,
                    canSpaceDeafen = false,
                    canMoveMembers = false,
                    canDisconnectMembers = false,
                    moderationNotice = null,
                    isIdleSuspended = false,
                    errorMessage = null,
                )
            }
            syncVadProcessorState(_state.value)

            if (isOutgoing) {
                startOutgoingRingbackLoop()
            }

            runCatching {
                val tokenResp = restClient.requestLiveKitDmToken(instanceUrl, jwtToken, dmChannelId)
                audioRouter.enterVoiceMode()
                audioRouter.setOutputRoute(preferredRoute)
                delay(180L)

                val lkRoom = createConfiguredRoom(effective)
                room = lkRoom
                observeRoomEvents(lkRoom)

                lkRoom.connect(
                    url = tokenResp.url,
                    token = tokenResp.token,
                    options = ConnectOptions(autoSubscribe = false),
                )
                syncRemoteSubscriptions(lkRoom)

                // Mantém hardware do microfone aquecido para VAD/PTT sem corte no início da fala
                lkRoom.localParticipant.setMicrophoneEnabled(true)
                delay(120L)
                val desiredMicEnabled = computeDesiredMicEnabled(_state.value)
                val micPub = lkRoom.localParticipant.audioTrackPublications
                    .firstOrNull { (pub, _) -> pub.source == Track.Source.MICROPHONE }
                if (micPub == null || micPub.first.muted || micPub.second == null) {
                    runCatching { lkRoom.localParticipant.setMicrophoneEnabled(true) }
                }
                (lkRoom.localParticipant.audioTrackPublications
                    .firstOrNull { (pub, _) -> pub.source == Track.Source.MICROPHONE }
                    ?.second as? LocalAudioTrack)?.enabled = desiredMicEnabled
                uiSounds.play(VoiceUiSound.USER_JOIN, _state.value.userPrefs.uiSoundsEnabled)

                wsClient.sendVoiceStatus(
                    isMuted = false,
                    isDeafened = false,
                    isCameraOn = false,
                    isScreenSharing = false,
                )

                VoiceForegroundService.startOrUpdate(
                    context = appContext,
                    spaceName = "DM",
                    channelName = dmTitle,
                    isMuted = _state.value.isMuted,
                    isDeafened = _state.value.isDeafened,
                    bitrateKbps = effective.bitrateKbps,
                )

                _state.update {
                    it.copy(
                        status = VoiceConnectionStatus.CONNECTED,
                        iceState = "CONNECTED",
                    )
                }
                syncVadProcessorState(_state.value)
                refreshParticipants(lkRoom)
                startVoiceStatusObserver()
                startTelemetryLoop()
                scheduleIdleSuspendCheck()
            }.onFailure { err ->
                cleanupRoomOnly()
                _state.update {
                    it.copy(
                        status = VoiceConnectionStatus.ERROR,
                        iceState = "FAILED",
                        isDmCall = false,
                        isOutgoingRinging = false,
                        errorMessage = err.message ?: "DM call failed",
                    )
                }
            }
        }
    }

    private fun startOutgoingRingbackLoop() {
        ringbackJob?.cancel()
        ringbackJob = scope.launch(Dispatchers.IO) {
            var tone: ToneGenerator? = null
            try {
                tone = runCatching {
                    ToneGenerator(AudioManager.STREAM_VOICE_CALL, 55)
                }.getOrNull()
                while (
                    isActive &&
                    _state.value.isDmCall &&
                    _state.value.isOutgoingRinging &&
                    _state.value.participants.none { !it.isLocal } &&
                    _state.value.status != VoiceConnectionStatus.IDLE
                ) {
                    runCatching { tone?.startTone(ToneGenerator.TONE_SUP_RINGTONE, 1200) }
                    delay(3200L)
                }
            } finally {
                runCatching { tone?.stopTone() }
                runCatching { tone?.release() }
            }
        }
    }

    fun leaveChannel() {
        leaveChannel(notifyServerLeave = true)
    }

    private fun leaveChannel(notifyServerLeave: Boolean) {
        val wasConnected = _state.value.status == VoiceConnectionStatus.CONNECTED
        val wasOutgoingDmCall = _state.value.isDmCall && _state.value.isOutgoingRinging
        val dmChannelIdToEnd = _state.value.channelId
        val uiSoundsOn = _state.value.userPrefs.uiSoundsEnabled
        val lkRoomToRelease = detachRoomImmediately()
        vadGateProcessor.releaseRnnoise()

        // Atualiza o estado da UI para IDLE imediatamente (0ms, sem travar a Main thread)
        _state.update {
            it.copy(
                status = VoiceConnectionStatus.IDLE,
                spaceId = null,
                spaceName = "",
                channelId = null,
                channelName = "",
                channelTopic = null,
                isDmCall = false,
                isOutgoingRinging = false,
                isIdleSuspended = false,
                isPttPressed = false,
                isVadGateOpen = false,
                micInputLevel = 0f,
                iceState = "IDLE",
                opusFmtpLine = null,
                isCameraOn = false,
                isScreenSharing = false,
                participants = emptyList(),
                videoTiles = emptyList(),
                watchedStreamKeys = emptySet(),
                availableRemoteStreams = emptyList(),
                spaceVoiceChannels = emptyList(),
                canSpaceMute = false,
                canSpaceDeafen = false,
                canMoveMembers = false,
                canDisconnectMembers = false,
                streamPointers = emptyList(),
                telemetry = VoiceTelemetry(),
                instanceRttMs = null,
                p2pPeerLastSeenMs = emptyMap(),
                errorMessage = null,
            )
        }
        syncVadProcessorState(_state.value)

        if (wasConnected) {
            uiSounds.play(VoiceUiSound.DISCONNECT, uiSoundsOn)
        }
        if (wasOutgoingDmCall && !dmChannelIdToEnd.isNullOrBlank()) {
            runCatching { wsClient.sendDmCallEnd(dmChannelIdToEnd) }
        }
        if (notifyServerLeave) {
            runCatching { wsClient.sendVoiceLeave() }
        }
        runCatching { VoiceForegroundService.stop(appContext) }
        runCatching { audioRouter.exitVoiceMode() }

        // Desconecta e libera o Room WebRTC fora da Main thread com timeout de segurança
        if (lkRoomToRelease != null) {
            scope.launch(Dispatchers.IO) {
                withTimeoutOrNull(2500L) {
                    runCatching { lkRoomToRelease.disconnect() }
                    runCatching { lkRoomToRelease.release() }
                }
            }
        }
    }

    fun updateVoiceChannelStatus(topic: String?) {
        val instUrl = currentInstanceUrl
        val tok = currentJwt
        val chId = _state.value.channelId
        if (instUrl.isNullOrBlank() || tok.isNullOrBlank() || chId.isNullOrBlank() || _state.value.isDmCall) return
        val cleaned = topic?.trim()?.take(120)?.ifBlank { null }
        scope.launch {
            runCatching {
                restClient.updateVoiceChannelStatus(instUrl, tok, chId, cleaned)
            }.onSuccess { updated ->
                _state.update { it.copy(channelTopic = updated.topic) }
            }.onFailure { err ->
                _state.update { it.copy(errorMessage = err.message ?: "Não foi possível atualizar o status da call") }
            }
        }
    }

    fun setPttPressed(pressed: Boolean) {
        if (_state.value.userPrefs.transmissionMode != TransmissionMode.PUSH_TO_TALK) return
        pttReleaseJob?.cancel()
        if (pressed) {
            if (_state.value.isPttPressed) return
            _state.update { it.copy(isPttPressed = true) }
            val lkRoom = room ?: return
            // Abre o gate da track instantaneamente (0ms de latência, sem recriar captura Android)
            applyInstantMicGate(lkRoom, enabled = !_state.value.isMuted && !_state.value.isDeafened)
            if (_state.value.userPrefs.audioDuckingEnabled) {
                applyRemoteAudioVolume(lkRoom, muted = _state.value.isDeafened)
            }
        } else {
            // Tail release de 250ms estilo Mumble para nunca cortar a última sílaba
            pttReleaseJob = scope.launch {
                delay(250L)
                _state.update { it.copy(isPttPressed = false) }
                val lkRoom = room ?: return@launch
                applyInstantMicGate(lkRoom, enabled = false)
                if (_state.value.userPrefs.audioDuckingEnabled) {
                    applyRemoteAudioVolume(lkRoom, muted = _state.value.isDeafened)
                }
            }
        }
    }

    private fun applyInstantMicGate(lkRoom: Room, enabled: Boolean) {
        val micPub = lkRoom.localParticipant.audioTrackPublications
            .firstOrNull { (pub, _) -> pub.source == Track.Source.MICROPHONE }
        if (enabled && (micPub == null || micPub.first.muted || micPub.second == null)) {
            scope.launch {
                runCatching { lkRoom.localParticipant.setMicrophoneEnabled(true) }
                val refreshedAudio = lkRoom.localParticipant.audioTrackPublications
                    .firstOrNull { (p, _) -> p.source == Track.Source.MICROPHONE }
                    ?.second as? LocalAudioTrack
                refreshedAudio?.enabled = true
            }
        } else {
            (micPub?.second as? LocalAudioTrack)?.enabled = enabled
        }
    }

    fun resetAudioPreferencesToDefault() {
        updateUserAudioPreferences { UserAudioPreferences() }
        setSoundboardVolume(0.8f)
    }

    private fun computeDesiredMicEnabled(s: VoiceSessionState): Boolean {
        if (s.isMuted || s.isDeafened || s.isIdleSuspended) return false
        return when (s.userPrefs.transmissionMode) {
            TransmissionMode.VOICE_ACTIVITY -> true
            TransmissionMode.PUSH_TO_TALK -> s.isPttPressed
        }
    }

    private fun syncVadProcessorState(s: VoiceSessionState) {
        val threshold = s.userPrefs.vadThreshold.coerceIn(0.0f, 0.8f)
        val isMusic = s.effectiveAudio.mode == AudioMode.MUSIC
        val activeMic = !s.isMuted && !s.isDeafened && !s.isIdleSuspended
        val wantsRnnoise = !isMusic &&
            activeMic &&
            (s.userPrefs.noiseSuppressionMode == NoiseSuppressionMode.RNNOISE ||
                s.userPrefs.noiseSuppressionMode == NoiseSuppressionMode.HYBRID)
        vadGateProcessor.vadThreshold = threshold
        vadGateProcessor.vadEnabled = s.userPrefs.transmissionMode == TransmissionMode.VOICE_ACTIVITY &&
            threshold > 0.005f &&
            activeMic
        vadGateProcessor.rnnoiseEnabled = wantsRnnoise
        if (!wantsRnnoise) {
            vadGateProcessor.releaseRnnoise()
        }
    }

    fun toggleMute() {
        scope.launch {
            val nextMuted = !_state.value.isMuted
            val nextDeafened = if (!nextMuted) false else _state.value.isDeafened
            uiSounds.play(
                if (nextMuted) VoiceUiSound.MUTE else VoiceUiSound.UNMUTE,
                _state.value.userPrefs.uiSoundsEnabled,
            )
            applyMuteDeafenState(isMuted = nextMuted, isDeafened = nextDeafened)
        }
    }

    fun toggleDeafen() {
        scope.launch {
            val nextDeafened = !_state.value.isDeafened
            val nextMuted = if (nextDeafened) true else _state.value.isMuted
            uiSounds.play(
                if (nextDeafened) VoiceUiSound.DEAFEN else VoiceUiSound.UNDEAFEN,
                _state.value.userPrefs.uiSoundsEnabled,
            )
            applyMuteDeafenState(isMuted = nextMuted, isDeafened = nextDeafened)
        }
    }

    fun initVideoRenderer(renderer: TextureViewRenderer) {
        room?.initVideoRenderer(renderer)
    }

    fun toggleCamera() {
        scope.launch {
            val lkRoom = room ?: return@launch
            val nextCamera = !_state.value.isCameraOn
            runCatching {
                lkRoom.localParticipant.setCameraEnabled(nextCamera)
            }.onSuccess {
                _state.update {
                    it.copy(
                        isCameraOn = nextCamera,
                        isFrontCamera = if (nextCamera) true else it.isFrontCamera,
                    )
                }
                wsClient.sendVoiceStatus(
                    isMuted = _state.value.isMuted,
                    isDeafened = _state.value.isDeafened,
                    isCameraOn = nextCamera,
                    isScreenSharing = _state.value.isScreenSharing,
                )
                refreshParticipants(lkRoom)
            }.onFailure { err ->
                _state.update { it.copy(errorMessage = err.message) }
            }
        }
    }

    fun switchCamera() {
        scope.launch {
            val lkRoom = room ?: return@launch
            val camTrack = lkRoom.localParticipant.videoTrackPublications
                .firstOrNull { (pub, _) -> pub.source == Track.Source.CAMERA }
                ?.second as? LocalVideoTrack
            runCatching { camTrack?.switchCamera() }
                .onSuccess {
                    if (camTrack != null) {
                        _state.update { it.copy(isFrontCamera = !it.isFrontCamera) }
                    }
                }
        }
    }

    fun startScreenShare(mediaProjectionPermissionResultData: Intent) {
        scope.launch {
            val lkRoom = room ?: return@launch
            // Android 14+ exige mediaProjection no ForegroundService ANTES de iniciar captura
            VoiceForegroundService.startOrUpdate(
                context = appContext,
                spaceName = _state.value.spaceName,
                channelName = _state.value.channelName,
                isMuted = _state.value.isMuted,
                isDeafened = _state.value.isDeafened,
                bitrateKbps = _state.value.effectiveAudio.bitrateKbps,
                isScreenSharing = true,
            )
            delay(200L)
            val (captureDefaults, publishDefaults) = buildScreenShareDefaults(
                prefs = _state.value.userPrefs,
                limits = wsClient.snapshot.value.streamingLimits,
            )
            lkRoom.localParticipant.screenShareTrackCaptureDefaults = captureDefaults
            lkRoom.localParticipant.screenShareTrackPublishDefaults = publishDefaults
            runCatching {
                lkRoom.localParticipant.setScreenShareEnabled(
                    enabled = true,
                    screenCaptureParams = ScreenCaptureParams(
                        mediaProjectionPermissionResultData = mediaProjectionPermissionResultData,
                    ),
                )
            }.onSuccess {
                _state.update { it.copy(isScreenSharing = true) }
                wsClient.sendVoiceStatus(
                    isMuted = _state.value.isMuted,
                    isDeafened = _state.value.isDeafened,
                    isCameraOn = _state.value.isCameraOn,
                    isScreenSharing = true,
                )
                refreshParticipants(lkRoom)
            }.onFailure { err ->
                _state.update { it.copy(errorMessage = err.message) }
            }
        }
    }

    fun stopScreenShare() {
        scope.launch {
            val lkRoom = room ?: return@launch
            runCatching {
                lkRoom.localParticipant.setScreenShareEnabled(false)
            }
            _state.update { it.copy(isScreenSharing = false) }
            wsClient.sendVoiceStatus(
                isMuted = _state.value.isMuted,
                isDeafened = _state.value.isDeafened,
                isCameraOn = _state.value.isCameraOn,
                isScreenSharing = false,
            )
            VoiceForegroundService.startOrUpdate(
                context = appContext,
                spaceName = _state.value.spaceName,
                channelName = _state.value.channelName,
                isMuted = _state.value.isMuted,
                isDeafened = _state.value.isDeafened,
                bitrateKbps = _state.value.effectiveAudio.bitrateKbps,
                isScreenSharing = false,
            )
            refreshParticipants(lkRoom)
        }
    }

    fun setOutputRoute(route: AudioOutputRoute) {
        audioRouter.setOutputRoute(route)
        _state.update {
            it.copy(
                outputRoute = route,
                isWiredHeadsetConnected = audioRouter.hasWiredHeadset(),
                isBluetoothConnected = audioRouter.hasBluetoothHeadset(),
            )
        }
        scope.launch {
            val before = _state.value
            if (before.status != VoiceConnectionStatus.CONNECTED || before.isMuted || before.isDeafened) {
                return@launch
            }
            delay(80L)
            val after = _state.value
            if (after.status != VoiceConnectionStatus.CONNECTED || after.isMuted || after.isDeafened) {
                return@launch
            }
            audioRouter.ensureHardwareMicUnmuted()
            if (after.isIdleSuspended) return@launch
            val lkRoom = room ?: return@launch
            val desiredEnabled = computeDesiredMicEnabled(after)
            val micEntry = lkRoom.localParticipant.audioTrackPublications
                .firstOrNull { (pub, _) -> pub.source == Track.Source.MICROPHONE }
            val micPub = micEntry?.first
            val localAudio = micEntry?.second as? LocalAudioTrack
            val needsReactivate = localAudio == null ||
                micPub == null ||
                micPub.muted ||
                (desiredEnabled && !localAudio.enabled)
            if (needsReactivate) {
                runCatching { lkRoom.localParticipant.setMicrophoneEnabled(true) }
                val postState = _state.value
                val refreshedTrack = lkRoom.localParticipant.audioTrackPublications
                    .firstOrNull { (pub, _) -> pub.source == Track.Source.MICROPHONE }
                    ?.second as? LocalAudioTrack
                refreshedTrack?.enabled = computeDesiredMicEnabled(postState)
                if (postState.isMuted || postState.isDeafened) {
                    runCatching { lkRoom.localParticipant.setMicrophoneEnabled(false) }
                }
            } else {
                localAudio?.enabled = desiredEnabled
            }
        }
    }

    fun toggleSpeakerphone() {
        val current = _state.value.outputRoute
        val next = if (current == AudioOutputRoute.SPEAKER) {
            when {
                audioRouter.hasBluetoothHeadset() -> AudioOutputRoute.BLUETOOTH
                audioRouter.hasWiredHeadset() -> AudioOutputRoute.WIRED_HEADSET
                else -> AudioOutputRoute.EARPIECE
            }
        } else {
            AudioOutputRoute.SPEAKER
        }
        setOutputRoute(next)
    }

    fun setSoundboardVolume(volume: Float) {
        val clamped = volume.coerceIn(0f, 1f)
        prefsStorage.saveSoundboardVolume(clamped)
        _state.update { it.copy(soundboardVolume = clamped) }
    }

    fun setDmCallVolume(volume: Float) {
        val clamped = volume.coerceIn(0f, 2.5f)
        val updatedPrefs = _state.value.userPrefs.copy(dmCallVolume = clamped)
        prefsStorage.save(updatedPrefs)
        _state.update { it.copy(userPrefs = updatedPrefs) }
        room?.let { applyRemoteAudioVolume(it, muted = _state.value.isDeafened) }
    }

    fun setEasyModeEnabled(enabled: Boolean) {
        val updatedPrefs = _state.value.userPrefs.copy(easyModeEnabled = enabled)
        prefsStorage.save(updatedPrefs)
        _state.update { it.copy(userPrefs = updatedPrefs) }
    }

    fun setParticipantVolume(userId: String, volume: Float) {
        val clamped = volume.coerceIn(0f, 2f)
        _state.update { cur ->
            cur.copy(participantVolumes = cur.participantVolumes + (userId to clamped))
        }
        room?.let { applyRemoteAudioVolume(it, muted = _state.value.isDeafened) }
    }

    fun setStreamVolume(streamKey: String, volume: Float) {
        val clamped = volume.coerceIn(0f, 2f)
        _state.update { cur ->
            cur.copy(streamVolumes = cur.streamVolumes + (streamKey to clamped))
        }
        room?.let { applyRemoteAudioVolume(it, muted = _state.value.isDeafened) }
    }

    fun toggleLocalMuteParticipant(userId: String) {
        _state.update { cur ->
            val next = if (cur.localMutedUsers.contains(userId)) {
                cur.localMutedUsers - userId
            } else {
                cur.localMutedUsers + userId
            }
            cur.copy(localMutedUsers = next)
        }
        room?.let { applyRemoteAudioVolume(it, muted = _state.value.isDeafened) }
    }

    fun toggleMuteSoundboardForUser(userId: String) {
        if (userId.isBlank()) return
        _state.update { cur ->
            val next = if (cur.mutedSoundboardUserIds.contains(userId)) {
                cur.mutedSoundboardUserIds - userId
            } else {
                cur.mutedSoundboardUserIds + userId
            }
            prefsStorage.saveMutedSoundboardUserIds(next)
            cur.copy(mutedSoundboardUserIds = next)
        }
    }

    fun setMuteSoundboardForUser(userId: String, muted: Boolean) {
        if (userId.isBlank()) return
        _state.update { cur ->
            val next = if (muted) {
                cur.mutedSoundboardUserIds + userId
            } else {
                cur.mutedSoundboardUserIds - userId
            }
            prefsStorage.saveMutedSoundboardUserIds(next)
            cur.copy(mutedSoundboardUserIds = next)
        }
    }

    // ── Múltiplos Streams Opt-In & Parar de Assistir ──

    fun watchStream(streamKey: String) {
        if (streamKey.isBlank()) return
        dismissedDmStreamKeys.remove(streamKey)
        _state.update { cur ->
            cur.copy(watchedStreamKeys = cur.watchedStreamKeys + streamKey)
        }
        room?.let { lkRoom ->
            syncRemoteSubscriptions(lkRoom)
            refreshParticipants(lkRoom)
        }
    }

    fun unwatchStream(streamKey: String) {
        if (streamKey.isBlank()) return
        if (_state.value.isDmCall) {
            dismissedDmStreamKeys.add(streamKey)
        }
        _state.update { cur ->
            cur.copy(watchedStreamKeys = cur.watchedStreamKeys - streamKey)
        }
        room?.let { lkRoom ->
            syncRemoteSubscriptions(lkRoom)
            refreshParticipants(lkRoom)
        }
    }

    fun toggleWatchStream(streamKey: String) {
        if (_state.value.watchedStreamKeys.contains(streamKey)) {
            unwatchStream(streamKey)
        } else {
            watchStream(streamKey)
        }
    }

    fun stopWatchingAllStreams() {
        if (_state.value.isDmCall) {
            dismissedDmStreamKeys.addAll(_state.value.watchedStreamKeys)
        }
        _state.update { it.copy(watchedStreamKeys = emptySet()) }
        room?.let { lkRoom ->
            syncRemoteSubscriptions(lkRoom)
            refreshParticipants(lkRoom)
        }
    }

    private fun syncRemoteSubscriptions(lkRoom: Room) {
        val isDm = _state.value.isDmCall
        val currentWatched = _state.value.watchedStreamKeys.toMutableSet()
        var watchedChanged = false

        lkRoom.remoteParticipants.values.forEach { remote ->
            val remoteSid = remote.sid.value
            val watchedScreenForParticipant = mutableSetOf<String>()

            // 1. Streams de vídeo (Câmera / Tela) — opt-in em canais de Grupo; auto-watch em DM salvo dispensa
            remote.videoTrackPublications.forEach { (pub, _) ->
                val remotePub = pub as? RemoteTrackPublication ?: return@forEach
                val key = "$remoteSid:${pub.sid}"
                if (isDm && !pub.muted && !dismissedDmStreamKeys.contains(key) && !currentWatched.contains(key)) {
                    currentWatched.add(key)
                    watchedChanged = true
                }
                val shouldWatch = !pub.muted && currentWatched.contains(key)
                if (shouldWatch && pub.source == Track.Source.SCREEN_SHARE) {
                    watchedScreenForParticipant.add(key)
                }
                if (remotePub.subscribed != shouldWatch) {
                    runCatching { remotePub.setSubscribed(shouldWatch) }
                }
            }

            // 2. Streams de áudio (Microfone sempre assinado; SCREEN_SHARE_AUDIO apenas se tela estiver assistida)
            remote.audioTrackPublications.forEach { (pub, _) ->
                val remotePub = pub as? RemoteTrackPublication ?: return@forEach
                val shouldSubscribe = if (pub.source == Track.Source.SCREEN_SHARE_AUDIO) {
                    watchedScreenForParticipant.isNotEmpty()
                } else {
                    true
                }
                if (remotePub.subscribed != shouldSubscribe) {
                    runCatching { remotePub.setSubscribed(shouldSubscribe) }
                }
            }
        }

        if (watchedChanged) {
            _state.update { it.copy(watchedStreamKeys = currentWatched) }
        }
    }

    // ── Moderação de Voz (WebSocket) ──

    fun moderateSpaceMute(targetUserId: String, muted: Boolean) {
        if (_state.value.spaceId == null || targetUserId.isBlank()) return
        wsClient.sendVoiceSpaceMute(userId = targetUserId, muted = muted)
    }

    fun moderateSpaceDeafen(targetUserId: String, deafened: Boolean) {
        if (_state.value.spaceId == null || targetUserId.isBlank()) return
        wsClient.sendVoiceSpaceDeafen(userId = targetUserId, deafened = deafened)
    }

    fun moderateMoveMember(targetUserId: String, targetChannelId: String) {
        if (_state.value.spaceId == null || targetUserId.isBlank() || targetChannelId.isBlank()) return
        wsClient.sendVoiceMove(userId = targetUserId, targetChannelId = targetChannelId)
    }

    fun moderateDisconnect(targetUserId: String) {
        if (_state.value.spaceId == null || targetUserId.isBlank()) return
        wsClient.sendVoiceDisconnect(userId = targetUserId)
    }

    fun sendP2PHelloToRoom(): Int {
        val chId = _state.value.channelId ?: return 0
        val roomKey = if (_state.value.spaceId == null) "dm:$chId" else "ch:$chId"
        val remotes = _state.value.participants.filterNot { it.isLocal }
        var sent = 0
        remotes.forEach { peer ->
            if (peer.userId.isNotBlank()) {
                wsClient.sendP2PSignal(
                    targetUserId = peer.userId,
                    roomKey = roomKey,
                    kind = "hello",
                )
                sent += 1
            }
        }
        return sent
    }

    fun getP2PPeerLastSeenMs(): Map<String, Long> = wsClient.snapshot.value.p2pPeerLastSeenMs

    fun sendStreamPointer(streamIdentity: String, x: Double, y: Double, mode: String) {
        val lkRoom = room ?: return
        val clampedX = round(x.coerceIn(0.0, 1.0) * 10_000.0) / 10_000.0
        val clampedY = round(y.coerceIn(0.0, 1.0) * 10_000.0) / 10_000.0

        val localIdentity = lkRoom.localParticipant.identity?.value.orEmpty()
        val myUser = wsClient.snapshot.value.currentUser
        val senderIdentity = localIdentity.ifBlank { myUser?.id ?: "me" }
        val senderName = localIdentity.split(":").getOrNull(1)?.takeIf { it.isNotBlank() }
            ?: myUser?.label
            ?: "Você"
        val color = pointerColorForIdentity(senderIdentity)

        upsertStreamPointer(
            streamIdentity = streamIdentity,
            senderIdentity = senderIdentity,
            senderName = senderName,
            x = clampedX,
            y = clampedY,
            mode = mode,
            color = color,
        )

        val payloadBytes = buildJsonObject {
            put("type", "stream_pointer")
            put("streamIdentity", streamIdentity)
            put("x", clampedX)
            put("y", clampedY)
            put("mode", mode)
            put("color", color)
        }.toString().toByteArray(Charsets.UTF_8)

        val reliability = if (mode == "drag") {
            DataPublishReliability.LOSSY
        } else {
            DataPublishReliability.RELIABLE
        }

        scope.launch {
            runCatching {
                lkRoom.localParticipant.publishData(
                    data = payloadBytes,
                    reliability = reliability,
                )
            }
        }
    }

    fun playSoundboardSound(sound: SoundboardSound) {
        scope.launch {
            val lkRoom = room ?: return@launch
            val baseUrl = currentInstanceUrl ?: return@launch
            val fileUrl = sound.resolvedFileUrl
            if (!SoundboardUrlValidator.isSafeFileUrl(fileUrl)) return@launch

            val myUserId = wsClient.snapshot.value.currentUser?.id ?: "me"
            val payload = SoundboardPlayPayload(
                soundId = sound.id,
                fileUrl = fileUrl,
                name = sound.name,
                emoji = sound.emoji,
                senderUserId = myUserId,
                durationMs = sound.durationMs,
                volumeScale = sound.volume,
            )

            // Envia via LiveKit DataChannel para todos na sala
            runCatching {
                val bytes = json.encodeToString(SoundboardPlayPayload.serializer(), payload)
                    .toByteArray(Charsets.UTF_8)
                lkRoom.localParticipant.publishData(
                    data = bytes,
                    reliability = DataPublishReliability.RELIABLE,
                )
            }

            // Toca localmente se não estiver ensurdecido
            if (!_state.value.isDeafened) {
                val maxConcurrent = wsClient.snapshot.value.streamingLimits.maxConcurrentSoundboardSounds
                val effectiveVol = (_state.value.soundboardVolume * sound.volume.toFloat()).coerceIn(0f, 1f)
                soundboardPlayer.play("$baseUrl$fileUrl", effectiveVol, maxConcurrent)
                _state.update { it.copy(lastSoundboardEvent = "${sound.emoji} ${sound.name}") }
            }
        }
    }

    fun updateUserAudioPreferences(transform: (UserAudioPreferences) -> UserAudioPreferences) {
        scope.launch {
            val oldPrefs = _state.value.userPrefs
            val oldEffective = _state.value.effectiveAudio
            val updatedPrefs = transform(oldPrefs)
            prefsStorage.save(updatedPrefs)
            val currentPolicy = oldEffective.policy
            val newEffective = AudioPolicyResolver.resolveEffectiveConfig(currentPolicy, updatedPrefs)

            val publishSettingsChanged = newEffective != oldEffective ||
                updatedPrefs.opusFrameSizeMs != oldPrefs.opusFrameSizeMs
            val captureFiltersChanged = updatedPrefs.echoCancellation != oldPrefs.echoCancellation ||
                updatedPrefs.noiseSuppression != oldPrefs.noiseSuppression ||
                updatedPrefs.noiseSuppressionMode != oldPrefs.noiseSuppressionMode ||
                updatedPrefs.autoGainControl != oldPrefs.autoGainControl
            val txModeChanged = updatedPrefs.transmissionMode != oldPrefs.transmissionMode

            _state.update { cur ->
                cur.copy(
                    userPrefs = updatedPrefs,
                    effectiveAudio = newEffective,
                    isPttPressed = if (updatedPrefs.transmissionMode != TransmissionMode.PUSH_TO_TALK) false else cur.isPttPressed,
                )
            }
            syncVadProcessorState(_state.value)

            val lkRoom = room
            if (lkRoom != null && _state.value.status == VoiceConnectionStatus.CONNECTED) {
                if (txModeChanged) {
                    applyInstantMicGate(lkRoom, enabled = computeDesiredMicEnabled(_state.value))
                }
                applyRemoteAudioVolume(lkRoom, muted = _state.value.isDeafened)

                if (publishSettingsChanged) {
                    scheduleLiveAudioReconfigure(newEffective, updatedPrefs)
                } else if (captureFiltersChanged) {
                    val appliedInPlace = applyCaptureOptionsLive(lkRoom, newEffective, updatedPrefs)
                    if (!appliedInPlace) {
                        scheduleLiveAudioReconfigure(newEffective, updatedPrefs)
                    }
                }
            }
            scheduleIdleSuspendCheck()
        }
    }

    private fun buildCaptureOptions(effective: EffectiveAudioConfig, prefs: UserAudioPreferences): LocalAudioTrackOptions {
        val isMusic = effective.mode == AudioMode.MUSIC
        val useWebRtcNs = !isMusic && (
            prefs.noiseSuppressionMode == NoiseSuppressionMode.STANDARD ||
                prefs.noiseSuppressionMode == NoiseSuppressionMode.HYBRID
            )
        return LocalAudioTrackOptions(
            noiseSuppression = useWebRtcNs,
            echoCancellation = !isMusic && prefs.echoCancellation,
            autoGainControl = !isMusic && prefs.autoGainControl,
        )
    }

    private fun applyCaptureOptionsLive(
        lkRoom: Room,
        effective: EffectiveAudioConfig,
        prefs: UserAudioPreferences,
    ): Boolean {
        val captureOpts = buildCaptureOptions(effective, prefs)
        lkRoom.localParticipant.audioTrackCaptureDefaults = captureOpts
        val localAudio = lkRoom.localParticipant.audioTrackPublications
            .firstOrNull { (pub, _) -> pub.source == Track.Source.MICROPHONE }
            ?.second as? LocalAudioTrack ?: return true
        // LiveKit 2.14.0 não garante LocalAudioTrack.applyOptions (introduzido em 2.15+);
        // tenta invocar dinamicamente e faz fallback para republicação ao vivo se indisponível.
        return runCatching {
            val method = localAudio.javaClass.methods.firstOrNull { m ->
                m.name == "applyOptions" &&
                    m.parameterTypes.size == 1 &&
                    m.parameterTypes[0].isAssignableFrom(LocalAudioTrackOptions::class.java)
            } ?: return@runCatching false
            method.invoke(localAudio, captureOpts)
            true
        }.getOrDefault(false)
    }

    private fun scheduleLiveAudioReconfigure(
        effective: EffectiveAudioConfig,
        prefs: UserAudioPreferences,
    ) {
        reconfigureJob?.cancel()
        reconfigureJob = scope.launch {
            // Pequeno debounce (280ms) para evitar republicar 20x durante o arraste do slider de bitrate
            delay(280L)
            reapplyLiveKitAudioSettings(effective, prefs)
        }
    }

    private suspend fun applyMuteDeafenState(isMuted: Boolean, isDeafened: Boolean) {
        idleSuspendJob?.cancel()
        _state.update {
            it.copy(
                isMuted = isMuted,
                isDeafened = isDeafened,
                isIdleSuspended = false,
            )
        }
        syncVadProcessorState(_state.value)

        val lkRoom = room ?: return
        val txMode = _state.value.userPrefs.transmissionMode
        if (!isMuted && !isDeafened) {
            when (txMode) {
                TransmissionMode.VOICE_ACTIVITY -> {
                    runCatching { lkRoom.localParticipant.setMicrophoneEnabled(true) }
                    val localAudio = lkRoom.localParticipant.audioTrackPublications
                        .firstOrNull { (pub, _) -> pub.source == Track.Source.MICROPHONE }
                        ?.second as? LocalAudioTrack
                    localAudio?.enabled = true
                }
                TransmissionMode.PUSH_TO_TALK -> {
                    runCatching { lkRoom.localParticipant.setMicrophoneEnabled(true) }
                    val localAudio = lkRoom.localParticipant.audioTrackPublications
                        .firstOrNull { (pub, _) -> pub.source == Track.Source.MICROPHONE }
                        ?.second as? LocalAudioTrack
                    localAudio?.enabled = _state.value.isPttPressed
                }
            }
        } else {
            val localAudio = lkRoom.localParticipant.audioTrackPublications
                .firstOrNull { (pub, _) -> pub.source == Track.Source.MICROPHONE }
                ?.second as? LocalAudioTrack
            localAudio?.enabled = false
            if (txMode == TransmissionMode.VOICE_ACTIVITY) {
                runCatching { lkRoom.localParticipant.setMicrophoneEnabled(false) }
            }
        }
        applyRemoteAudioVolume(lkRoom, muted = isDeafened)
        publishDeafenDataChannel(lkRoom, isDeafened)
        wsClient.sendVoiceStatus(
            isMuted = isMuted,
            isDeafened = isDeafened,
            isCameraOn = _state.value.isCameraOn,
            isScreenSharing = _state.value.isScreenSharing,
        )

        VoiceForegroundService.startOrUpdate(
            context = appContext,
            spaceName = _state.value.spaceName,
            channelName = _state.value.channelName,
            isMuted = isMuted,
            isDeafened = isDeafened,
            bitrateKbps = _state.value.effectiveAudio.bitrateKbps,
            isScreenSharing = _state.value.isScreenSharing,
        )
        refreshParticipants(lkRoom)
        scheduleIdleSuspendCheck()
    }

    private fun buildScreenShareDefaults(
        prefs: UserAudioPreferences,
        limits: InstanceStreamingLimits,
    ): Pair<LocalVideoTrackOptions, VideoTrackPublishDefaults> {
        val dm = appContext.resources.displayMetrics
        val nativeShort = minOf(dm.widthPixels, dm.heightPixels).coerceAtLeast(480)
        val nativeLong = maxOf(dm.widthPixels, dm.heightPixels).coerceAtLeast(854)
        val isPortrait = dm.heightPixels > dm.widthPixels

        val allowedResUpper = limits.maxResolution.coerceIn(480, 2160)
        val wantsNative = prefs.screenShareResolution <= 0
        val (targetWidth, targetHeight) = if (wantsNative) {
            val scale = if (nativeShort > allowedResUpper && limits.allowedResolutions.none { it.equals("native", ignoreCase = true) }) {
                allowedResUpper.toFloat() / nativeShort.toFloat()
            } else {
                1f
            }
            val w = (dm.widthPixels * scale).roundToInt().coerceAtLeast(480)
            val h = (dm.heightPixels * scale).roundToInt().coerceAtLeast(480)
            // Garante dimensões pares (exigido por encoders H.264/VP8/AV1 em hardware)
            (w and 1.inv()) to (h and 1.inv())
        } else {
            val cappedShort = minOf(prefs.screenShareResolution, allowedResUpper).coerceAtLeast(480)
            val aspect = nativeLong.toFloat() / nativeShort.toFloat()
            val computedLong = (cappedShort * aspect).roundToInt().coerceAtLeast(cappedShort)
            val w = if (isPortrait) cappedShort else computedLong
            val h = if (isPortrait) computedLong else cappedShort
            (w and 1.inv()) to (h and 1.inv())
        }

        val effectiveMaxFps = maxOf(
            limits.maxFramerate,
            limits.allowedFramerates.maxOrNull() ?: 0,
        ).coerceIn(15, 120)
        val targetFps = minOf(prefs.screenShareFps.coerceIn(15, 120), effectiveMaxFps)

        val minKbps = limits.minBitrateKbps.coerceIn(250, 50000)
        val maxKbps = limits.maxBitrateKbps.coerceIn(minKbps, 50000)
        val shortSide = minOf(targetWidth, targetHeight)
        val autoBitrateKbps = when {
            shortSide <= 480 -> when {
                targetFps >= 90 -> 3500
                targetFps >= 60 -> 2200
                else -> 1500
            }
            shortSide <= 720 -> when {
                targetFps >= 90 -> 6500
                targetFps >= 60 -> 4000
                else -> 2500
            }
            shortSide <= 1080 -> when {
                targetFps >= 90 -> 11000
                targetFps >= 60 -> 7000
                else -> 4500
            }
            shortSide <= 1440 -> when {
                targetFps >= 90 -> 18000
                targetFps >= 60 -> 12000
                else -> 8000
            }
            else -> when {
                targetFps >= 90 -> 30000
                targetFps >= 60 -> 20000
                else -> 14000
            }
        }
        val chosenKbps = if (limits.allowCustomBitrate && prefs.screenShareBitrateKbps > 0) {
            prefs.screenShareBitrateKbps.coerceIn(minKbps, maxKbps)
        } else {
            autoBitrateKbps.coerceIn(minKbps, maxKbps)
        }

        val captureDefaults = LocalVideoTrackOptions(
            captureParams = VideoCaptureParameter(
                width = targetWidth,
                height = targetHeight,
                maxFps = targetFps,
            ),
        )
        val publishDefaults = VideoTrackPublishDefaults(
            videoEncoding = VideoEncoding(
                maxBitrate = chosenKbps * 1000,
                maxFps = targetFps,
            ),
        )
        return captureDefaults to publishDefaults
    }

    private fun createConfiguredRoom(effective: EffectiveAudioConfig): Room {
        val prefs = _state.value.userPrefs
        val limits = wsClient.snapshot.value.streamingLimits
        val (screenCaptureDefaults, screenPublishDefaults) = buildScreenShareDefaults(prefs, limits)

        val options = RoomOptions(
            adaptiveStream = true,
            dynacast = true,
            audioTrackCaptureDefaults = buildCaptureOptions(effective, prefs),
            audioTrackPublishDefaults = AudioTrackPublishDefaults(
                audioBitrate = effective.maxBitrateBps,
                dtx = effective.dtx,
                red = effective.red,
            ),
            screenShareTrackCaptureDefaults = screenCaptureDefaults,
            screenShareTrackPublishDefaults = screenPublishDefaults,
        )
        val overrides = LiveKitOverrides(
            audioOptions = AudioOptions(
                audioProcessorOptions = AudioProcessorOptions(
                    capturePostProcessor = vadGateProcessor,
                    capturePostBypass = false,
                ),
            ),
        )
        return LiveKit.create(appContext = appContext, options = options, overrides = overrides)
    }

    private suspend fun reapplyLiveKitAudioSettings(
        effective: EffectiveAudioConfig,
        prefs: UserAudioPreferences = _state.value.userPrefs,
    ) {
        val lkRoom = room ?: return
        if (_state.value.status != VoiceConnectionStatus.CONNECTED) return

        val captureOpts = buildCaptureOptions(effective, prefs)
        val publishDefaults = AudioTrackPublishDefaults(
            audioBitrate = effective.maxBitrateBps,
            dtx = effective.dtx,
            red = effective.red,
        )
        lkRoom.localParticipant.audioTrackCaptureDefaults = captureOpts
        lkRoom.localParticipant.audioTrackPublishDefaults = publishDefaults

        // Republicação ao vivo da track de microfone aplicando bitrate/modo/DTX/RED/filtros imediatamente
        val shouldKeepMicPublished = !_state.value.isMuted && !_state.value.isDeafened && !_state.value.isIdleSuspended
        val existingTrack = lkRoom.localParticipant.audioTrackPublications
            .firstOrNull { (pub, _) -> pub.source == Track.Source.MICROPHONE }
            ?.second as? LocalAudioTrack

        if (existingTrack != null) {
            runCatching { lkRoom.localParticipant.unpublishTrack(existingTrack, stopOnUnpublish = true) }
        }

        if (shouldKeepMicPublished) {
            val republishOk = runCatching {
                val freshTrack = lkRoom.localParticipant.createAudioTrack(
                    name = "microphone",
                    options = captureOpts,
                )
                val publishedResult: Any? = lkRoom.localParticipant.publishAudioTrack(
                    track = freshTrack,
                    options = AudioTrackPublishOptions(
                        name = "microphone",
                        audioBitrate = effective.maxBitrateBps,
                        dtx = effective.dtx,
                        red = effective.red,
                        source = Track.Source.MICROPHONE,
                    ),
                )
                freshTrack.enabled = computeDesiredMicEnabled(_state.value)
                when (publishedResult) {
                    is Boolean -> publishedResult
                    else -> lkRoom.localParticipant.audioTrackPublications.any { (pub, _) ->
                        pub.source == Track.Source.MICROPHONE
                    }
                }
            }.getOrDefault(false)

            if (!republishOk) {
                runCatching { lkRoom.localParticipant.setMicrophoneEnabled(true) }
                (lkRoom.localParticipant.audioTrackPublications
                    .firstOrNull { (pub, _) -> pub.source == Track.Source.MICROPHONE }
                    ?.second as? LocalAudioTrack)?.enabled = computeDesiredMicEnabled(_state.value)
            }
        }

        VoiceForegroundService.startOrUpdate(
            context = appContext,
            spaceName = _state.value.spaceName,
            channelName = _state.value.channelName,
            isMuted = _state.value.isMuted,
            isDeafened = _state.value.isDeafened,
            bitrateKbps = effective.bitrateKbps,
            isScreenSharing = _state.value.isScreenSharing,
        )
    }

    private fun observeRoomEvents(lkRoom: Room) {
        roomEventsJob?.cancel()
        roomEventsJob = scope.launch {
            lkRoom.events.collect { event ->
                when (event) {
                    is RoomEvent.ParticipantConnected -> {
                        uiSounds.play(VoiceUiSound.USER_JOIN, _state.value.userPrefs.uiSoundsEnabled)
                        syncRemoteSubscriptions(lkRoom)
                        refreshParticipants(lkRoom)
                        if (_state.value.isDeafened) {
                            publishDeafenDataChannel(lkRoom, true)
                        }
                        scheduleIdleSuspendCheck()
                    }
                    is RoomEvent.ParticipantDisconnected -> {
                        uiSounds.play(VoiceUiSound.USER_LEAVE, _state.value.userPrefs.uiSoundsEnabled)
                        val disconnectedPrefix = "${event.participant.sid.value}:"
                        _state.update { cur ->
                            cur.copy(watchedStreamKeys = cur.watchedStreamKeys.filterNot { it.startsWith(disconnectedPrefix) }.toSet())
                        }
                        refreshParticipants(lkRoom)
                        scheduleIdleSuspendCheck()
                    }
                    is RoomEvent.TrackPublished -> {
                        syncRemoteSubscriptions(lkRoom)
                        refreshParticipants(lkRoom)
                    }
                    is RoomEvent.TrackUnpublished -> {
                        val key = "${event.participant.sid.value}:${event.publication.sid}"
                        dismissedDmStreamKeys.remove(key)
                        _state.update { cur ->
                            cur.copy(watchedStreamKeys = cur.watchedStreamKeys - key)
                        }
                        syncRemoteSubscriptions(lkRoom)
                        refreshParticipants(lkRoom)
                    }
                    is RoomEvent.TrackSubscribed -> {
                        val remoteAudioTrack = event.track as? RemoteAudioTrack
                        if (remoteAudioTrack != null) {
                            val remoteSid = event.participant.sid.value
                            val remoteUserId = (event.participant.identity?.value ?: "").split(":").firstOrNull().orEmpty()
                            val localUserId = (lkRoom.localParticipant.identity?.value ?: "").split(":").firstOrNull().orEmpty()
                            val isSiblingSelf = localUserId.isNotBlank() && remoteUserId == localUserId
                            val vol = if (event.publication.source == Track.Source.SCREEN_SHARE_AUDIO) {
                                val matchingScreenKey = event.participant.videoTrackPublications
                                    .firstOrNull { (vPub, _) -> vPub.source == Track.Source.SCREEN_SHARE }
                                    ?.let { (vPub, _) -> "$remoteSid:${vPub.sid}" }
                                    ?: "$remoteSid:${event.publication.sid}"
                                computeStreamAudioVolume(matchingScreenKey, remoteUserId, deafened = _state.value.isDeafened)
                            } else if (isSiblingSelf) {
                                // Never echo our own microphone from another device logged into the same account
                                0f
                            } else {
                                computeRemoteVolume(remoteUserId, deafened = _state.value.isDeafened)
                            }
                            remoteAudioTrack.setVolume(vol)
                        }
                        refreshParticipants(lkRoom)
                    }
                    is RoomEvent.TrackUnsubscribed,
                    is RoomEvent.TrackMuted,
                    is RoomEvent.TrackUnmuted -> {
                        syncRemoteSubscriptions(lkRoom)
                        refreshParticipants(lkRoom)
                    }
                    is RoomEvent.ActiveSpeakersChanged -> {
                        refreshParticipants(lkRoom)
                        if (_state.value.userPrefs.audioDuckingEnabled) {
                            applyRemoteAudioVolume(lkRoom, muted = _state.value.isDeafened)
                        }
                    }
                    is RoomEvent.DataReceived -> handleDataReceived(event)
                    is RoomEvent.Reconnecting -> {
                        _state.update {
                            it.copy(
                                status = VoiceConnectionStatus.RECONNECTING,
                                iceState = "CHECKING",
                            )
                        }
                    }
                    is RoomEvent.Reconnected -> {
                        _state.update {
                            it.copy(
                                status = VoiceConnectionStatus.CONNECTED,
                                iceState = "CONNECTED",
                            )
                        }
                        runCatching {
                            audioRouter.enterVoiceMode()
                            audioRouter.ensureHardwareMicUnmuted()
                            audioRouter.setOutputRoute(_state.value.outputRoute)
                        }
                        val cur = _state.value
                        val shouldMicBeOn = !cur.isMuted && !cur.isDeafened && !cur.isIdleSuspended &&
                            (cur.userPrefs.transmissionMode != TransmissionMode.PUSH_TO_TALK || cur.isPttPressed)
                        runCatching { lkRoom.localParticipant.setMicrophoneEnabled(shouldMicBeOn) }
                        applyRemoteAudioVolume(lkRoom, muted = cur.isDeafened)
                        syncRemoteSubscriptions(lkRoom)
                        refreshParticipants(lkRoom)
                    }
                    is RoomEvent.Disconnected -> {
                        if (_state.value.status != VoiceConnectionStatus.IDLE) {
                            leaveChannel()
                        }
                    }
                    else -> Unit
                }
            }
        }
    }

    private fun refreshSpaceContext(snap: RealtimeSnapshot) {
        val spaceId = _state.value.spaceId ?: return
        val space = snap.spaces.firstOrNull { it.id == spaceId } ?: return
        val myUserId = snap.currentUser?.id.orEmpty()
        val categoriesById = space.categories.associateBy { it.id }

        val voiceChannels = space.channels
            .filter { it.isVoice }
            .sortedWith(
                compareBy<Channel>(
                    { categoriesById[it.categoryId]?.position ?: -1 },
                    { it.position },
                ),
            )
            .map { ch ->
                VoiceChannelOption(
                    id = ch.id,
                    name = ch.name,
                    categoryName = ch.categoryId?.let { categoriesById[it]?.name },
                    participantCount = snap.voiceStates[ch.id]?.size ?: 0,
                )
            }

        val rawPerms = space.myPermissions
        val isOwnerOrAdmin = (myUserId.isNotBlank() && space.ownerId == myUserId) ||
            (snap.currentUser?.isAdmin == true) ||
            (!rawPerms.isNullOrBlank() && PermissionBits.hasPermission(rawPerms, PermissionBits.ADMINISTRATOR))

        val canMute = isOwnerOrAdmin ||
            (!rawPerms.isNullOrBlank() && PermissionBits.hasPermission(rawPerms, PermissionBits.MUTE_MEMBERS))
        val canDeafen = isOwnerOrAdmin ||
            (!rawPerms.isNullOrBlank() && PermissionBits.hasPermission(rawPerms, PermissionBits.DEAFEN_MEMBERS))
        val canMove = isOwnerOrAdmin ||
            (!rawPerms.isNullOrBlank() && PermissionBits.hasPermission(rawPerms, PermissionBits.MOVE_MEMBERS))
        val canDisconnect = isOwnerOrAdmin ||
            (!rawPerms.isNullOrBlank() && PermissionBits.hasPermission(rawPerms, PermissionBits.DISCONNECT_MEMBERS))

        val cur = _state.value
        if (
            cur.spaceVoiceChannels != voiceChannels ||
            cur.canSpaceMute != canMute ||
            cur.canSpaceDeafen != canDeafen ||
            cur.canMoveMembers != canMove ||
            cur.canDisconnectMembers != canDisconnect
        ) {
            _state.update {
                it.copy(
                    spaceVoiceChannels = voiceChannels,
                    canSpaceMute = canMute,
                    canSpaceDeafen = canDeafen,
                    canMoveMembers = canMove,
                    canDisconnectMembers = canDisconnect,
                )
            }
        }
    }

    private fun startPolicyObserver() {
        policyObserverJob?.cancel()
        policyObserverJob = scope.launch {
            wsClient.snapshot.collect { snap ->
                if (snap.streamingLimits != _state.value.streamingLimits) {
                    _state.update { it.copy(streamingLimits = snap.streamingLimits) }
                }
                refreshSpaceContext(snap)
                val spaceId = _state.value.spaceId ?: return@collect
                val channelId = _state.value.channelId ?: return@collect
                val space = snap.spaces.firstOrNull { it.id == spaceId } ?: return@collect
                val channel = space.channels.firstOrNull { it.id == channelId } ?: return@collect
                val category = space.categories.firstOrNull { it.id == channel.categoryId }

                if (channel.topic != _state.value.channelTopic) {
                    _state.update { it.copy(channelTopic = channel.topic) }
                }

                val newPolicy = AudioPolicyResolver.resolvePolicy(
                    instance = snap.streamingLimits,
                    space = space,
                    category = category,
                    channel = channel,
                )
                val newEffective = AudioPolicyResolver.resolveEffectiveConfig(newPolicy, _state.value.userPrefs)
                if (newEffective != _state.value.effectiveAudio) {
                    _state.update { it.copy(effectiveAudio = newEffective) }
                    scheduleLiveAudioReconfigure(newEffective, _state.value.userPrefs)
                }
            }
        }
    }

    private fun startVoiceStatusObserver() {
        voiceStatusObserverJob?.cancel()
        voiceStatusObserverJob = scope.launch {
            var lastVoiceUserStates = wsClient.snapshot.value.voiceUserStates
            var lastSpaceVoiceStates = wsClient.snapshot.value.spaceVoiceStates
            wsClient.snapshot.collect { snap ->
                val changed = snap.voiceUserStates != lastVoiceUserStates ||
                    snap.spaceVoiceStates != lastSpaceVoiceStates
                if (changed) {
                    lastVoiceUserStates = snap.voiceUserStates
                    lastSpaceVoiceStates = snap.spaceVoiceStates
                    val lkRoom = room
                    if (lkRoom != null && _state.value.status == VoiceConnectionStatus.CONNECTED) {
                        refreshParticipants(lkRoom)
                    }
                }
            }
        }
    }

    private suspend fun collectTrackStats(track: Track?): RTCStatsReport? {
        val getter = track?.statsGetter ?: return null
        return withTimeoutOrNull(1200L) {
            suspendCancellableCoroutine { cont ->
                runCatching {
                    getter(
                        RTCStatsCollectorCallback { report ->
                            if (cont.isActive) cont.resume(report)
                        },
                    )
                }.onFailure {
                    if (cont.isActive) cont.resume(null)
                }
            }
        }
    }

    private suspend fun collectRoomPeerStats(lkRoom: Room, methodName: String): RTCStatsReport? {
        val method = runCatching {
            lkRoom.javaClass.getMethod(methodName, RTCStatsCollectorCallback::class.java)
        }.getOrNull() ?: return null
        return withTimeoutOrNull(1200L) {
            suspendCancellableCoroutine { cont ->
                runCatching {
                    method.invoke(
                        lkRoom,
                        RTCStatsCollectorCallback { report ->
                            if (cont.isActive) cont.resume(report)
                        },
                    )
                }.onFailure {
                    if (cont.isActive) cont.resume(null)
                }
            }
        }
    }

    private fun Map<String, Any>.doubleMember(key: String): Double? = when (val v = this[key]) {
        is Number -> v.toDouble()
        is String -> v.toDoubleOrNull()
        else -> null
    }

    private fun Map<String, Any>.longMember(key: String): Long? = when (val v = this[key]) {
        is Number -> v.toLong()
        is String -> v.toLongOrNull()
        else -> null
    }

    private fun Map<String, Any>.stringMember(key: String): String? = this[key]?.toString()

    private fun parseRtcStatsReport(report: RTCStatsReport?): ParsedRtcStats {
        if (report == null) return ParsedRtcStats()
        val statsMap = report.statsMap ?: return ParsedRtcStats()

        val codecsById = HashMap<String, Pair<String?, String?>>()
        var selectedPairId: String? = null
        var transportIceState: String? = null

        for ((id, stat) in statsMap) {
            when (stat.type) {
                "codec" -> {
                    val mime = stat.members.stringMember("mimeType")
                    val fmtp = stat.members.stringMember("sdpFmtpLine")
                    codecsById[id] = mime to fmtp
                }
                "transport" -> {
                    selectedPairId = stat.members.stringMember("selectedCandidatePairId") ?: selectedPairId
                    transportIceState = stat.members.stringMember("iceState")
                        ?: stat.members.stringMember("dtlsState")
                        ?: transportIceState
                }
            }
        }

        var rttMs: Int? = null
        var jitterMs: Double? = null
        var fractionLossPct: Double? = null
        var txBytesTotal = 0L
        var txTsUs: Double? = null
        var rxBytesTotal = 0L
        var rxTsUs: Double? = null
        var rxPacketsReceivedTotal = 0L
        var rxPacketsLostTotal = 0L
        var hasTx = false
        var hasRx = false
        var codecName: String? = null
        var fmtpLine: String? = null
        var candidateIceState: String? = null

        for ((id, stat) in statsMap) {
            val m = stat.members
            val kind = m.stringMember("kind") ?: m.stringMember("mediaType")
            when (stat.type) {
                "outbound-rtp" -> {
                    if (kind == "audio" || kind == null) {
                        m.longMember("bytesSent")?.let {
                            txBytesTotal += it
                            hasTx = true
                            txTsUs = stat.timestampUs
                        }
                        val cId = m.stringMember("codecId")
                        val codecEntry = cId?.let { codecsById[it] }
                        if (codecEntry != null) {
                            codecName = codecEntry.first?.substringAfter('/')?.lowercase() ?: codecName
                            fmtpLine = codecEntry.second ?: fmtpLine
                        }
                    }
                }
                "inbound-rtp" -> {
                    if (kind == "audio" || kind == null) {
                        m.longMember("bytesReceived")?.let {
                            rxBytesTotal += it
                            hasRx = true
                            rxTsUs = stat.timestampUs
                        }
                        m.longMember("packetsReceived")?.let { rxPacketsReceivedTotal += it }
                        m.longMember("packetsLost")?.let { rxPacketsLostTotal += it.coerceAtLeast(0L) }
                        m.doubleMember("jitter")?.let { jSec ->
                            if (jSec >= 0.0) {
                                jitterMs = (jSec * 1000.0)
                            }
                        }
                        if (fmtpLine == null) {
                            val cId = m.stringMember("codecId")
                            val codecEntry = cId?.let { codecsById[it] }
                            if (codecEntry != null) {
                                codecName = codecEntry.first?.substringAfter('/')?.lowercase() ?: codecName
                                fmtpLine = codecEntry.second ?: fmtpLine
                            }
                        }
                    }
                }
                "remote-inbound-rtp" -> {
                    if (kind == "audio" || kind == null) {
                        m.doubleMember("roundTripTime")?.let { rttSec ->
                            if (rttSec >= 0.0) rttMs = (rttSec * 1000.0).roundToInt()
                        }
                        if (jitterMs == null) {
                            m.doubleMember("jitter")?.let { jSec ->
                                if (jSec >= 0.0) jitterMs = jSec * 1000.0
                            }
                        }
                        m.doubleMember("fractionLost")?.let { fl ->
                            if (fl in 0.0..1.0) fractionLossPct = fl * 100.0
                        }
                    }
                }
                "candidate-pair" -> {
                    val stateStr = m.stringMember("state")
                    val nominated = (m["nominated"] as? Boolean) == true
                    val isSelected = (selectedPairId != null && id == selectedPairId) ||
                        (stateStr == "succeeded" && nominated)
                    if (isSelected) {
                        if (rttMs == null) {
                            m.doubleMember("currentRoundTripTime")?.let { rttSec ->
                                if (rttSec >= 0.0) rttMs = (rttSec * 1000.0).roundToInt()
                            }
                        }
                        candidateIceState = stateStr
                    }
                }
            }
        }

        if (fmtpLine == null) {
            val opusCodec = codecsById.values.firstOrNull { (mime, _) ->
                mime?.contains("opus", ignoreCase = true) == true
            }
            if (opusCodec != null) {
                codecName = "opus"
                fmtpLine = opusCodec.second
            }
        }

        val resolvedIce = (transportIceState ?: candidateIceState)?.uppercase()

        return ParsedRtcStats(
            rttMs = rttMs,
            jitterMs = jitterMs,
            packetLossPercent = fractionLossPct,
            txBytes = if (hasTx) txBytesTotal else null,
            txTimestampUs = txTsUs,
            rxBytes = if (hasRx) rxBytesTotal else null,
            rxTimestampUs = rxTsUs,
            rxPacketsReceived = if (hasRx) rxPacketsReceivedTotal else null,
            rxPacketsLost = if (hasRx) rxPacketsLostTotal else null,
            codec = codecName,
            sdpFmtpLine = fmtpLine,
            iceState = resolvedIce,
        )
    }

    private fun startTelemetryLoop() {
        telemetryJob?.cancel()
        telemetryJob = scope.launch(Dispatchers.Default) {
            var lastRttCheckMs = 0L
            var lastRtcStatsPollMs = 0L
            var lastDeviceCheckMs = 0L
            var rttInFlight = false

            var prevTxBytes: Long? = null
            var prevTxTsUs: Double? = null
            var prevRxBytes: Long? = null
            var prevRxTsUs: Double? = null
            var prevRxPacketsRecv: Long? = null
            var prevRxPacketsLost: Long? = null

            var latestPingMs: Int? = null
            var latestJitterMs: Double? = null
            var latestPacketLossPct: Double? = null
            var latestTxKbps: Int? = null
            var latestRxKbps: Int? = null
            var latestCodec: String? = null
            var latestFmtpLine: String? = null
            var latestIceState: String? = null

            while (isActive) {
                delay(150L)
                val lkRoom = room ?: continue
                // Se o LiveKit desconectou enquanto a tela estava apagada (ex: entrou pelo PC), limpa imediatamente
                if (lkRoom.state == Room.State.DISCONNECTED && _state.value.status == VoiceConnectionStatus.CONNECTED) {
                    withContext(Dispatchers.Main.immediate) {
                        leaveChannel()
                    }
                    break
                }

                val nowMs = System.currentTimeMillis()
                val instUrl = currentInstanceUrl
                if (instUrl != null && !rttInFlight && (nowMs - lastRttCheckMs >= 8_000L)) {
                    lastRttCheckMs = nowMs
                    rttInFlight = true
                    scope.launch(Dispatchers.IO) {
                        try {
                            val rtt = restClient.measureInstanceHealthRttMs(instUrl)
                            if (_state.value.status == VoiceConnectionStatus.CONNECTED && _state.value.instanceRttMs != rtt) {
                                _state.update { it.copy(instanceRttMs = rtt) }
                            }
                        } finally {
                            rttInFlight = false
                        }
                    }
                }

                // Checagem periódica de dispositivos conectados (fone com fio / Bluetooth)
                var wiredConnected = _state.value.isWiredHeadsetConnected
                var btConnected = _state.value.isBluetoothConnected
                if (nowMs - lastDeviceCheckMs >= 2_000L) {
                    lastDeviceCheckMs = nowMs
                    wiredConnected = audioRouter.hasWiredHeadset()
                    btConnected = audioRouter.hasBluetoothHeadset()
                }

                // Coleta real de estatísticas WebRTC a cada 1,5s sem sobrecarregar JNI
                if (nowMs - lastRtcStatsPollMs >= 1_500L) {
                    lastRtcStatsPollMs = nowMs

                    val localMicTrack = lkRoom.localParticipant.audioTrackPublications
                        .firstOrNull { (pub, _) -> pub.source == Track.Source.MICROPHONE }
                        ?.second
                    val firstRemoteAudioTrack = lkRoom.remoteParticipants.values
                        .asSequence()
                        .flatMap { it.audioTrackPublications.asSequence() }
                        .mapNotNull { (_, track) -> track }
                        .firstOrNull()

                    val pubReport = collectRoomPeerStats(lkRoom, "getPublisherRTCStats")
                        ?: collectTrackStats(localMicTrack)
                    val subReport = collectRoomPeerStats(lkRoom, "getSubscriberRTCStats")
                        ?: collectTrackStats(firstRemoteAudioTrack)

                    val pubParsed = parseRtcStatsReport(pubReport)
                    val subParsed = parseRtcStatsReport(subReport)

                    // Bitrate TX real por delta de bytesSent
                    val curTxBytes = pubParsed.txBytes
                    val curTxTs = pubParsed.txTimestampUs
                    if (curTxBytes != null && curTxTs != null) {
                        val pBytes = prevTxBytes
                        val pTs = prevTxTsUs
                        if (pBytes != null && pTs != null && curTxTs > pTs && curTxBytes >= pBytes) {
                            val deltaSec = (curTxTs - pTs) / 1_000_000.0
                            if (deltaSec > 0.1) {
                                latestTxKbps = (((curTxBytes - pBytes) * 8.0) / (deltaSec * 1000.0))
                                    .roundToInt()
                                    .coerceAtLeast(0)
                            }
                        }
                        prevTxBytes = curTxBytes
                        prevTxTsUs = curTxTs
                    }

                    // Bitrate RX real por delta de bytesReceived
                    val curRxBytes = subParsed.rxBytes
                    val curRxTs = subParsed.rxTimestampUs
                    if (curRxBytes != null && curRxTs != null) {
                        val pBytes = prevRxBytes
                        val pTs = prevRxTsUs
                        if (pBytes != null && pTs != null && curRxTs > pTs && curRxBytes >= pBytes) {
                            val deltaSec = (curRxTs - pTs) / 1_000_000.0
                            if (deltaSec > 0.1) {
                                latestRxKbps = (((curRxBytes - pBytes) * 8.0) / (deltaSec * 1000.0))
                                    .roundToInt()
                                    .coerceAtLeast(0)
                            }
                        }
                        prevRxBytes = curRxBytes
                        prevRxTsUs = curRxTs
                    } else if (lkRoom.remoteParticipants.isEmpty()) {
                        latestRxKbps = 0
                    }

                    // Perda de pacotes real por delta inbound ou remote-inbound fractionLost
                    val curRxRecv = subParsed.rxPacketsReceived
                    val curRxLost = subParsed.rxPacketsLost
                    if (curRxRecv != null && curRxLost != null) {
                        val pRecv = prevRxPacketsRecv
                        val pLost = prevRxPacketsLost
                        if (pRecv != null && pLost != null && curRxRecv >= pRecv && curRxLost >= pLost) {
                            val dRecv = curRxRecv - pRecv
                            val dLost = curRxLost - pLost
                            val totalPkts = dRecv + dLost
                            if (totalPkts > 0L) {
                                val pct = (dLost.toDouble() / totalPkts.toDouble()) * 100.0
                                latestPacketLossPct = (round(pct * 10.0) / 10.0).coerceIn(0.0, 100.0)
                            }
                        }
                        prevRxPacketsRecv = curRxRecv
                        prevRxPacketsLost = curRxLost
                    } else if (pubParsed.packetLossPercent != null) {
                        latestPacketLossPct = (round(pubParsed.packetLossPercent * 10.0) / 10.0).coerceIn(0.0, 100.0)
                    }

                    (pubParsed.rttMs ?: subParsed.rttMs)?.let { latestPingMs = it }
                    (subParsed.jitterMs ?: pubParsed.jitterMs)?.let { j ->
                        latestJitterMs = (round(j * 10.0) / 10.0).coerceAtLeast(0.0)
                    }
                    (pubParsed.codec ?: subParsed.codec)?.let { latestCodec = it }
                    (pubParsed.sdpFmtpLine ?: subParsed.sdpFmtpLine)?.let { latestFmtpLine = it }
                    (pubParsed.iceState ?: subParsed.iceState)?.let { latestIceState = it }
                }

                val cur = _state.value
                val effective = cur.effectiveAudio
                val parsedChannels = OpusFmtpParser.detectChannelsMode(latestFmtpLine)
                val channelsMode = if (parsedChannels != AudioChannelsMode.UNKNOWN) {
                    parsedChannels
                } else {
                    if (effective.stereo) AudioChannelsMode.STEREO else AudioChannelsMode.MONO
                }

                val processorFresh = (nowMs - vadGateProcessor.lastFrameTimeMs) < 1_000L
                val micShouldBeCapturing = cur.status == VoiceConnectionStatus.CONNECTED &&
                    !cur.isMuted && !cur.isDeafened && !cur.isIdleSuspended &&
                    (cur.userPrefs.transmissionMode != TransmissionMode.PUSH_TO_TALK || cur.isPttPressed)
                if (
                    micShouldBeCapturing &&
                    vadGateProcessor.lastFrameTimeMs > 0L &&
                    (nowMs - vadGateProcessor.lastFrameTimeMs) > 6_000L &&
                    (nowMs - lastMicRecoveryAtMs) > 15_000L
                ) {
                    lastMicRecoveryAtMs = nowMs
                    scope.launch {
                        runCatching {
                            audioRouter.enterVoiceMode()
                            audioRouter.ensureHardwareMicUnmuted()
                            audioRouter.setOutputRoute(_state.value.outputRoute)
                            lkRoom.localParticipant.setMicrophoneEnabled(false)
                            delay(150L)
                            val latest = _state.value
                            if (
                                latest.status == VoiceConnectionStatus.CONNECTED &&
                                !latest.isMuted && !latest.isDeafened && !latest.isIdleSuspended &&
                                (latest.userPrefs.transmissionMode != TransmissionMode.PUSH_TO_TALK || latest.isPttPressed)
                            ) {
                                lkRoom.localParticipant.setMicrophoneEnabled(true)
                            }
                        }
                    }
                }
                val rawLevel = when {
                    cur.isMuted || cur.isDeafened || cur.isIdleSuspended -> 0f
                    cur.userPrefs.transmissionMode == TransmissionMode.PUSH_TO_TALK && !cur.isPttPressed -> 0f
                    processorFresh -> vadGateProcessor.latestRmsLevel.coerceIn(0f, 1f)
                    else -> lkRoom.localParticipant.audioLevel.coerceIn(0f, 1f)
                }
                val localLevel = if (abs(rawLevel - cur.micInputLevel) >= 0.03f || (rawLevel == 0f && cur.micInputLevel != 0f)) {
                    rawLevel
                } else {
                    cur.micInputLevel
                }

                val nextVadOpen = when {
                    cur.isMuted || cur.isDeafened || cur.isIdleSuspended -> false
                    cur.userPrefs.transmissionMode == TransmissionMode.PUSH_TO_TALK -> cur.isPttPressed
                    processorFresh -> vadGateProcessor.isGateOpen
                    else -> rawLevel >= cur.userPrefs.vadThreshold
                }

                val quality = lkRoom.localParticipant.connectionQuality.name
                val peerLastSeen = wsClient.snapshot.value.p2pPeerLastSeenMs
                val fallbackTx = if (cur.isMuted || cur.isIdleSuspended) 0 else effective.bitrateKbps
                val nextTxBitrate = if (cur.isMuted || cur.isIdleSuspended) 0 else (latestTxKbps ?: fallbackTx)
                val nextRxBitrate = latestRxKbps ?: cur.telemetry.recvBitrateKbps
                val nextPing = latestPingMs ?: cur.instanceRttMs
                val nextCodec = latestCodec ?: "opus"
                val nextIceState = latestIceState ?: when (lkRoom.state) {
                    Room.State.CONNECTED -> "CONNECTED"
                    Room.State.RECONNECTING, Room.State.CONNECTING -> "CHECKING"
                    Room.State.DISCONNECTED -> "DISCONNECTED"
                }

                val changed = localLevel != cur.micInputLevel ||
                    nextVadOpen != cur.isVadGateOpen ||
                    quality != cur.connectionQuality ||
                    nextIceState != cur.iceState ||
                    latestFmtpLine != cur.opusFmtpLine ||
                    wiredConnected != cur.isWiredHeadsetConnected ||
                    btConnected != cur.isBluetoothConnected ||
                    peerLastSeen != cur.p2pPeerLastSeenMs ||
                    nextPing != cur.telemetry.pingMs ||
                    latestJitterMs != cur.telemetry.jitterMs ||
                    latestPacketLossPct != cur.telemetry.packetLossPercent ||
                    nextTxBitrate != cur.telemetry.sendBitrateKbps ||
                    nextRxBitrate != cur.telemetry.recvBitrateKbps ||
                    nextCodec != cur.telemetry.codec ||
                    channelsMode != cur.telemetry.channelsMode ||
                    effective.mode != cur.telemetry.opusMode

                if (changed) {
                    _state.update {
                        it.copy(
                            micInputLevel = localLevel,
                            isVadGateOpen = nextVadOpen,
                            connectionQuality = quality,
                            iceState = nextIceState,
                            opusFmtpLine = latestFmtpLine,
                            isWiredHeadsetConnected = wiredConnected,
                            isBluetoothConnected = btConnected,
                            p2pPeerLastSeenMs = peerLastSeen,
                            telemetry = it.telemetry.copy(
                                pingMs = nextPing,
                                jitterMs = latestJitterMs,
                                packetLossPercent = latestPacketLossPct,
                                sendBitrateKbps = nextTxBitrate,
                                recvBitrateKbps = nextRxBitrate,
                                codec = nextCodec,
                                channelsMode = channelsMode,
                                opusMode = effective.mode,
                            ),
                        )
                    }
                }

                if (cur.userPrefs.audioDuckingEnabled) {
                    withContext(Dispatchers.Main.immediate) {
                        applyRemoteAudioVolume(lkRoom, muted = _state.value.isDeafened)
                    }
                }
            }
        }
    }

    /**
     * Suspensão de áudio em inatividade (paridade PR #494):
     * Se o usuário ficar sozinho no canal ou mutado por `idleSuspendTimeoutSeconds`,
     * libera a captura ativa de microfone para economizar bateria/CPU.
     */
    private fun scheduleIdleSuspendCheck() {
        idleSuspendJob?.cancel()
        val stateNow = _state.value
        if (!stateNow.userPrefs.idleSuspendEnabled || stateNow.status != VoiceConnectionStatus.CONNECTED) {
            return
        }
        if (stateNow.isOutgoingRinging) {
            return
        }
        val aloneInChannel = (room?.remoteParticipants?.isEmpty() == true)
        if (!aloneInChannel && !stateNow.isMuted && !stateNow.isDeafened) {
            if (stateNow.isIdleSuspended) {
                _state.update { it.copy(isIdleSuspended = false) }
                syncVadProcessorState(_state.value)
                scope.launch {
                    val cur = _state.value
                    if (cur.status != VoiceConnectionStatus.CONNECTED || cur.isMuted || cur.isDeafened || cur.isIdleSuspended) {
                        return@launch
                    }
                    val lkRoom = room ?: return@launch
                    audioRouter.ensureHardwareMicUnmuted()
                    runCatching { lkRoom.localParticipant.setMicrophoneEnabled(true) }
                    val localAudio = lkRoom.localParticipant.audioTrackPublications
                        .firstOrNull { (pub, _) -> pub.source == Track.Source.MICROPHONE }
                        ?.second as? LocalAudioTrack
                    localAudio?.enabled = computeDesiredMicEnabled(_state.value)
                    refreshParticipants(lkRoom)
                }
            }
            return
        }
        idleSuspendJob = scope.launch {
            delay(stateNow.userPrefs.idleSuspendTimeoutSeconds * 1000L)
            val lkRoom = room ?: return@launch
            val latest = _state.value
            if (latest.status != VoiceConnectionStatus.CONNECTED || latest.isOutgoingRinging) {
                return@launch
            }
            if (lkRoom.remoteParticipants.isEmpty() || latest.isMuted) {
                runCatching { lkRoom.localParticipant.setMicrophoneEnabled(false) }
                _state.update { it.copy(isIdleSuspended = true) }
                syncVadProcessorState(_state.value)
            }
        }
    }

    private fun refreshParticipants(lkRoom: Room) {
        val local = lkRoom.localParticipant
        val localIdParts = (local.identity?.value ?: "").split(":")
        val localUserId = localIdParts.getOrElse(0) { wsClient.snapshot.value.currentUser?.id ?: "me" }
        val localName = localIdParts.getOrElse(1) { wsClient.snapshot.value.currentUser?.label ?: "Você" }
        val tiles = mutableListOf<VoiceVideoTile>()
        val availableStreams = mutableListOf<RemoteStreamInfo>()

        var actualLocalCamera = false
        var actualLocalScreenShare = false

        local.videoTrackPublications.forEach { (pub, track) ->
            val vTrack = track as? VideoTrack ?: return@forEach
            if (!pub.muted) {
                if (pub.source == Track.Source.CAMERA) actualLocalCamera = true
                if (pub.source == Track.Source.SCREEN_SHARE) actualLocalScreenShare = true
                tiles.add(
                    VoiceVideoTile(
                        id = "local:${pub.sid}",
                        participantName = localName,
                        isScreenShare = pub.source == Track.Source.SCREEN_SHARE,
                        isLocal = true,
                        videoTrack = vTrack,
                        userId = localUserId,
                    ),
                )
            }
        }

        // Sincroniza estado real se o Android encerrou a captura de tela ou câmera externamente
        val prev = _state.value
        val mediaStateChanged = (prev.isCameraOn != actualLocalCamera) || (prev.isScreenSharing != actualLocalScreenShare)
        if (mediaStateChanged && prev.status == VoiceConnectionStatus.CONNECTED) {
            wsClient.sendVoiceStatus(
                isMuted = prev.isMuted,
                isDeafened = prev.isDeafened,
                isCameraOn = actualLocalCamera,
                isScreenSharing = actualLocalScreenShare,
            )
            VoiceForegroundService.startOrUpdate(
                context = appContext,
                spaceName = prev.spaceName,
                channelName = prev.channelName,
                isMuted = prev.isMuted,
                isDeafened = prev.isDeafened,
                bitrateKbps = prev.effectiveAudio.bitrateKbps,
                isScreenSharing = actualLocalScreenShare,
            )
        }

        val snap = wsClient.snapshot.value
        val voiceUserStates = snap.voiceUserStates
        val spaceVoiceStates = snap.spaceVoiceStates
        val currentSpaceId = prev.spaceId
        val localSpaceVoice = currentSpaceId?.let { spaceVoiceStates["$it:$localUserId"] }

        val list = mutableListOf(
            VoiceParticipantUi(
                userId = localUserId,
                username = localName,
                isSpeaking = local.isSpeaking || prev.isVadGateOpen,
                isMuted = prev.isMuted,
                isDeafened = prev.isDeafened,
                hasVideo = tiles.any { it.isLocal },
                hasCamera = actualLocalCamera,
                hasScreenShare = actualLocalScreenShare,
                isSpaceMuted = localSpaceVoice?.spaceMuted == true || localSpaceVoice?.permissionMuted == true,
                isSpaceDeafened = localSpaceVoice?.spaceDeafened == true,
                isLocal = true,
            ),
        )

        val watchedKeys = prev.watchedStreamKeys
        val validRemoteStreamKeys = mutableSetOf<String>()
        val remoteByUserId = LinkedHashMap<String, VoiceParticipantUi>()

        lkRoom.remoteParticipants.values.forEach { remote ->
            val rawIdentity = remote.identity?.value.orEmpty()
            val parts = rawIdentity.split(":")
            val remoteUserId = parts.getOrElse(0) { remote.sid.value }
            val remoteName = parts.getOrElse(1) { remote.name ?: "Usuário" }
            var remoteHasCamera = false
            var remoteHasScreenShare = false
            val remoteHasScreenAudio = remote.audioTrackPublications.any { (pub, _) ->
                pub.source == Track.Source.SCREEN_SHARE_AUDIO && !pub.muted
            }

            remote.videoTrackPublications.forEach { (pub, track) ->
                if (pub.muted) return@forEach
                val isScreen = pub.source == Track.Source.SCREEN_SHARE
                if (isScreen) remoteHasScreenShare = true else remoteHasCamera = true
                val streamKey = "${remote.sid.value}:${pub.sid}"
                validRemoteStreamKeys.add(streamKey)
                val isWatched = watchedKeys.contains(streamKey)
                availableStreams.add(
                    RemoteStreamInfo(
                        key = streamKey,
                        userId = remoteUserId,
                        participantSid = remote.sid.value,
                        participantName = remoteName,
                        publicationSid = pub.sid,
                        isScreenShare = isScreen,
                        isWatched = isWatched,
                        hasAudioTrack = isScreen && remoteHasScreenAudio,
                    ),
                )
                val vTrack = track as? VideoTrack
                if (isWatched && vTrack != null) {
                    tiles.add(
                        VoiceVideoTile(
                            id = streamKey,
                            participantName = remoteName,
                            isScreenShare = isScreen,
                            isLocal = false,
                            videoTrack = vTrack,
                            userId = remoteUserId,
                        ),
                    )
                }
            }

            // Same account connected on another device (e.g. PC + Android): merge media/speaking
            // into the local entry without duplicating the user row or clobbering local mute.
            if (localUserId.isNotBlank() && remoteUserId == localUserId) {
                val localEntry = list[0]
                list[0] = localEntry.copy(
                    isSpeaking = localEntry.isSpeaking || remote.isSpeaking,
                    hasVideo = localEntry.hasVideo || remoteHasCamera || remoteHasScreenShare,
                    hasCamera = localEntry.hasCamera || remoteHasCamera,
                    hasScreenShare = localEntry.hasScreenShare || remoteHasScreenShare,
                )
                return@forEach
            }

            val wsDeafened = voiceUserStates[remoteUserId]?.isDeafened == true
            val dcDeafened = deafenedIdentities.contains(remoteUserId) ||
                (rawIdentity.isNotBlank() && deafenedIdentities.contains(rawIdentity)) ||
                deafenedIdentities.contains(remote.sid.value)
            val remoteSpaceVoice = currentSpaceId?.let { spaceVoiceStates["$it:$remoteUserId"] }
            val isRemoteSpaceMuted = remoteSpaceVoice?.spaceMuted == true || remoteSpaceVoice?.permissionMuted == true
            val isRemoteSpaceDeafened = remoteSpaceVoice?.spaceDeafened == true
            val deviceMuted = !remote.isMicrophoneEnabled() || isRemoteSpaceMuted
            val deviceDeafened = wsDeafened || dcDeafened || isRemoteSpaceDeafened

            val existing = remoteByUserId[remoteUserId]
            remoteByUserId[remoteUserId] = if (existing == null) {
                VoiceParticipantUi(
                    userId = remoteUserId,
                    username = remoteName,
                    isSpeaking = remote.isSpeaking,
                    isMuted = deviceMuted,
                    isDeafened = deviceDeafened,
                    hasVideo = remoteHasCamera || remoteHasScreenShare,
                    hasCamera = remoteHasCamera,
                    hasScreenShare = remoteHasScreenShare,
                    isSpaceMuted = isRemoteSpaceMuted,
                    isSpaceDeafened = isRemoteSpaceDeafened,
                    isLocal = false,
                )
            } else {
                // Multi-device remote user: muted only if ALL devices are muted; media/speaking if ANY is active
                existing.copy(
                    isSpeaking = existing.isSpeaking || remote.isSpeaking,
                    isMuted = existing.isMuted && deviceMuted,
                    isDeafened = existing.isDeafened && deviceDeafened,
                    hasVideo = existing.hasVideo || remoteHasCamera || remoteHasScreenShare,
                    hasCamera = existing.hasCamera || remoteHasCamera,
                    hasScreenShare = existing.hasScreenShare || remoteHasScreenShare,
                    isSpaceMuted = existing.isSpaceMuted || isRemoteSpaceMuted,
                    isSpaceDeafened = existing.isSpaceDeafened || isRemoteSpaceDeafened,
                )
            }
        }
        list.addAll(remoteByUserId.values)

        val prunedWatched = watchedKeys.intersect(validRemoteStreamKeys)
        val hasRemoteParticipants = lkRoom.remoteParticipants.isNotEmpty()
        val nextOutgoingRinging = if (hasRemoteParticipants) {
            ringbackJob?.cancel()
            ringbackJob = null
            false
        } else {
            prev.isOutgoingRinging
        }

        _state.update {
            it.copy(
                isCameraOn = actualLocalCamera,
                isScreenSharing = actualLocalScreenShare,
                isOutgoingRinging = nextOutgoingRinging,
                participants = list,
                videoTiles = tiles,
                watchedStreamKeys = prunedWatched,
                availableRemoteStreams = availableStreams,
            )
        }
    }

    private fun isLocalTalkingNow(stateNow: VoiceSessionState): Boolean =
        stateNow.isPttPressed || stateNow.isVadGateOpen || (room?.localParticipant?.isSpeaking == true)

    private fun computeRemoteVolume(userId: String, deafened: Boolean): Double {
        if (deafened) return 0.0
        val stateNow = _state.value
        if (stateNow.localMutedUsers.contains(userId)) return 0.0
        val userVol = (stateNow.participantVolumes[userId] ?: 1.0f).toDouble()
        val masterVol = if (stateNow.isDmCall) {
            stateNow.userPrefs.dmCallVolume.coerceIn(0f, 2.5f).toDouble()
        } else {
            stateNow.userPrefs.masterOutputVolume.coerceIn(0f, 2.5f).toDouble()
        }
        val duckFactor = if (stateNow.userPrefs.audioDuckingEnabled && isLocalTalkingNow(stateNow)) 0.35 else 1.0
        return (userVol * masterVol * duckFactor).coerceIn(0.0, 2.5)
    }

    private fun computeStreamAudioVolume(streamKey: String, userId: String, deafened: Boolean): Double {
        if (deafened) return 0.0
        val stateNow = _state.value
        val streamVol = (stateNow.streamVolumes[streamKey]
            ?: stateNow.streamVolumes["stream:$userId"]
            ?: 1.0f).toDouble()
        val masterVol = if (stateNow.isDmCall) {
            stateNow.userPrefs.dmCallVolume.coerceIn(0f, 2.5f).toDouble()
        } else {
            stateNow.userPrefs.masterOutputVolume.coerceIn(0f, 2.5f).toDouble()
        }
        val localTalking = isLocalTalkingNow(stateNow)
        val anyRemoteSpeaking = room?.remoteParticipants?.values?.any { it.isSpeaking } == true
        val duckFactor = when {
            !stateNow.userPrefs.audioDuckingEnabled -> 1.0
            localTalking -> 0.25
            anyRemoteSpeaking -> 0.55
            else -> 1.0
        }
        return (streamVol * masterVol * duckFactor).coerceIn(0.0, 2.5)
    }

    private fun applyRemoteAudioVolume(lkRoom: Room, muted: Boolean) {
        val localUserId = (lkRoom.localParticipant.identity?.value ?: "").split(":").firstOrNull().orEmpty()
        lkRoom.remoteParticipants.values.forEach { remote ->
            val remoteSid = remote.sid.value
            val uid = (remote.identity?.value ?: "").split(":").firstOrNull().orEmpty()
            val isSiblingSelf = localUserId.isNotBlank() && uid == localUserId
            val screenKey = remote.videoTrackPublications
                .firstOrNull { (pub, _) -> pub.source == Track.Source.SCREEN_SHARE }
                ?.let { (pub, _) -> "$remoteSid:${pub.sid}" }
            remote.audioTrackPublications.forEach { (pub, track) ->
                val audioTrack = track as? RemoteAudioTrack ?: return@forEach
                val vol = if (pub.source == Track.Source.SCREEN_SHARE_AUDIO) {
                    computeStreamAudioVolume(screenKey ?: "$remoteSid:${pub.sid}", uid, deafened = muted)
                } else if (isSiblingSelf) {
                    0f
                } else {
                    computeRemoteVolume(uid, deafened = muted)
                }
                audioTrack.setVolume(vol)
            }
        }
    }

    private suspend fun publishDeafenDataChannel(lkRoom: Room, deafened: Boolean) {
        val payload = buildJsonObject {
            put("type", "deafen")
            put("deafened", deafened)
        }.toString().toByteArray(Charsets.UTF_8)
        runCatching {
            lkRoom.localParticipant.publishData(
                data = payload,
                reliability = DataPublishReliability.RELIABLE,
            )
        }
    }

    private fun handleDataReceived(event: RoomEvent.DataReceived) {
        val raw = runCatching { event.data.toString(Charsets.UTF_8) }.getOrNull() ?: return
        if (raw.contains("\"deafen\"")) {
            handleDeafenData(raw, event)
            return
        }
        if (raw.contains("\"stream_pointer\"")) {
            handleStreamPointerData(raw, event)
            return
        }
        if (raw.contains("\"activity_")) {
            _activityMessages.tryEmit(raw)
            return
        }
        if (!raw.contains("\"soundboard_play\"")) return
        if (_state.value.isDeafened) return
        if (event.participant?.attributes?.get("sb") == "0") return

        val payload = runCatching {
            json.decodeFromString(SoundboardPlayPayload.serializer(), raw)
        }.getOrNull() ?: return

        // Respeita silenciamento individual de soundboard por usuário
        val senderFromParticipant = event.participant?.identity?.value?.split(":")?.firstOrNull().orEmpty()
        val mutedSbUsers = _state.value.mutedSoundboardUserIds
        if (payload.senderUserId.isNotBlank() && mutedSbUsers.contains(payload.senderUserId)) return
        if (senderFromParticipant.isNotBlank() && mutedSbUsers.contains(senderFromParticipant)) return

        val baseUrl = currentInstanceUrl ?: return
        if (!SoundboardUrlValidator.isSafeFileUrl(payload.fileUrl)) return

        val maxConcurrent = wsClient.snapshot.value.streamingLimits.maxConcurrentSoundboardSounds
        val effectiveVol = (_state.value.soundboardVolume * payload.volumeScale.toFloat()).coerceIn(0f, 1f)
        soundboardPlayer.play("$baseUrl${payload.fileUrl}", effectiveVol, maxConcurrent)
        _state.update { it.copy(lastSoundboardEvent = "${payload.emoji} ${payload.name}") }
    }

    private fun handleDeafenData(raw: String, event: RoomEvent.DataReceived) {
        val obj = runCatching { json.parseToJsonElement(raw).jsonObject }.getOrNull() ?: return
        if (obj["type"]?.jsonPrimitive?.contentOrNull != "deafen") return
        val deafened = obj["deafened"]?.jsonPrimitive?.booleanOrNull ?: return

        val participant = event.participant ?: return
        val rawIdentity = participant.identity?.value.orEmpty()
        val userId = rawIdentity.split(":").firstOrNull().orEmpty()
        val sid = participant.sid.value

        if (deafened) {
            if (userId.isNotBlank()) deafenedIdentities.add(userId)
            if (rawIdentity.isNotBlank()) deafenedIdentities.add(rawIdentity)
            if (sid.isNotBlank()) deafenedIdentities.add(sid)
        } else {
            if (userId.isNotBlank()) deafenedIdentities.remove(userId)
            if (rawIdentity.isNotBlank()) deafenedIdentities.remove(rawIdentity)
            if (sid.isNotBlank()) deafenedIdentities.remove(sid)
        }
        room?.let { refreshParticipants(it) }
    }

    private fun handleStreamPointerData(raw: String, event: RoomEvent.DataReceived) {
        val obj = runCatching { json.parseToJsonElement(raw).jsonObject }.getOrNull() ?: return
        if (obj["type"]?.jsonPrimitive?.contentOrNull != "stream_pointer") return

        val streamIdentity = obj["streamIdentity"]?.jsonPrimitive?.contentOrNull
            ?.takeIf { it.isNotBlank() } ?: return
        val x = obj["x"]?.jsonPrimitive?.doubleOrNull?.coerceIn(0.0, 1.0) ?: return
        val y = obj["y"]?.jsonPrimitive?.doubleOrNull?.coerceIn(0.0, 1.0) ?: return
        val mode = obj["mode"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() } ?: "ping"

        val participant = event.participant
        val rawIdentity = participant?.identity?.value.orEmpty()
        val senderIdentity = rawIdentity.ifBlank { participant?.sid?.value ?: "unknown" }
        val senderName = rawIdentity.split(":").getOrNull(1)?.takeIf { it.isNotBlank() }
            ?: participant?.name?.takeIf { it.isNotBlank() }
            ?: senderIdentity
        val color = obj["color"]?.jsonPrimitive?.contentOrNull
            ?.takeIf { it.isNotBlank() }
            ?: pointerColorForIdentity(senderIdentity)

        upsertStreamPointer(
            streamIdentity = streamIdentity,
            senderIdentity = senderIdentity,
            senderName = senderName,
            x = x,
            y = y,
            mode = mode,
            color = color,
        )
    }

    private fun upsertStreamPointer(
        streamIdentity: String,
        senderIdentity: String,
        senderName: String,
        x: Double,
        y: Double,
        mode: String,
        color: String,
    ) {
        val ttlMs = when (mode) {
            "drag" -> 1400L
            "clear" -> 350L
            else -> 2600L
        }
        val key = "$streamIdentity:$senderIdentity"
        val pointer = StreamPointerEvent(
            streamIdentity = streamIdentity,
            senderIdentity = senderIdentity,
            senderName = senderName,
            x = x,
            y = y,
            mode = mode,
            color = color,
            expiresAtMs = System.currentTimeMillis() + ttlMs,
        )
        val snapshot = synchronized(streamPointerMap) {
            streamPointerMap[key] = pointer
            streamPointerMap.values.toList()
        }
        _state.update { it.copy(streamPointers = snapshot) }
        ensurePointerSweepRunning()
    }

    private fun ensurePointerSweepRunning() {
        if (pointerSweepJob?.isActive == true) return
        pointerSweepJob = scope.launch {
            while (isActive) {
                delay(250L)
                val now = System.currentTimeMillis()
                var changed = false
                val remaining = synchronized(streamPointerMap) {
                    val iter = streamPointerMap.entries.iterator()
                    while (iter.hasNext()) {
                        if (iter.next().value.expiresAtMs <= now) {
                            iter.remove()
                            changed = true
                        }
                    }
                    streamPointerMap.values.toList()
                }
                if (changed) {
                    _state.update { it.copy(streamPointers = remaining) }
                }
                if (remaining.isEmpty()) {
                    break
                }
            }
            pointerSweepJob = null
        }
    }

    private fun pointerColorForIdentity(identity: String): String {
        var hash = 0
        for (ch in identity) {
            hash = (hash * 31) + ch.code
        }
        val idx = (hash and 0x7fffffff) % pointerPalette.size
        return pointerPalette[idx]
    }

    private fun detachRoomImmediately(): Room? {
        soundboardPlayer.stopAll()
        ringbackJob?.cancel()
        ringbackJob = null
        pttReleaseJob?.cancel()
        reconfigureJob?.cancel()
        reconfigureJob = null
        roomEventsJob?.cancel()
        policyObserverJob?.cancel()
        voiceStatusObserverJob?.cancel()
        voiceStatusObserverJob = null
        idleSuspendJob?.cancel()
        telemetryJob?.cancel()
        pointerSweepJob?.cancel()
        pointerSweepJob = null
        deafenedIdentities.clear()
        dismissedDmStreamKeys.clear()
        synchronized(streamPointerMap) {
            streamPointerMap.clear()
        }
        val old = room
        room = null
        return old
    }

    private fun cleanupRoomOnly() {
        val old = detachRoomImmediately() ?: return
        scope.launch(Dispatchers.IO) {
            withTimeoutOrNull(2500L) {
                runCatching { old.disconnect() }
                runCatching { old.release() }
            }
        }
    }
}
