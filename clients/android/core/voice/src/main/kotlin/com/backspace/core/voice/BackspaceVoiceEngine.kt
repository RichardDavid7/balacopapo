package com.backspace.core.voice

import android.content.Context
import android.content.Intent
import android.media.AudioManager
import android.media.ToneGenerator
import java.util.concurrent.ConcurrentHashMap
import com.backspace.core.model.AudioChannelsMode
import com.backspace.core.model.AudioMode
import com.backspace.core.model.AudioOutputRoute
import com.backspace.core.model.AudioPolicyResolver
import com.backspace.core.model.Channel
import com.backspace.core.model.ChannelCategory
import com.backspace.core.model.EffectiveAudioConfig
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
import io.livekit.android.LiveKit
import io.livekit.android.RoomOptions
import io.livekit.android.events.RoomEvent
import io.livekit.android.events.collect
import io.livekit.android.renderer.TextureViewRenderer
import io.livekit.android.room.Room
import io.livekit.android.room.participant.AudioTrackPublishDefaults
import io.livekit.android.room.participant.VideoTrackPublishDefaults
import io.livekit.android.room.track.DataPublishReliability
import io.livekit.android.room.track.LocalAudioTrack
import io.livekit.android.room.track.LocalAudioTrackOptions
import io.livekit.android.room.track.LocalVideoTrack
import io.livekit.android.room.track.LocalVideoTrackOptions
import io.livekit.android.room.track.RemoteAudioTrack
import io.livekit.android.room.track.Track
import io.livekit.android.room.track.VideoCaptureParameter
import io.livekit.android.room.track.VideoEncoding
import io.livekit.android.room.track.VideoTrack
import io.livekit.android.room.track.screencapture.ScreenCaptureParams
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.math.round
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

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
)

data class VoiceParticipantUi(
    val userId: String,
    val username: String,
    val isSpeaking: Boolean = false,
    val isMuted: Boolean = false,
    val isDeafened: Boolean = false,
    val hasVideo: Boolean = false,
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
    val isCameraOn: Boolean = false,
    val isScreenSharing: Boolean = false,
    val isIdleSuspended: Boolean = false,
    val micInputLevel: Float = 0f,
    val connectionQuality: String = "GOOD",
    val outputRoute: AudioOutputRoute = AudioOutputRoute.SPEAKER,
    val userPrefs: UserAudioPreferences = UserAudioPreferences(),
    val effectiveAudio: EffectiveAudioConfig = AudioPolicyResolver.resolveEffectiveConfig(
        policy = AudioPolicyResolver.resolvePolicy(),
        userPrefs = UserAudioPreferences(),
    ),
    val participants: List<VoiceParticipantUi> = emptyList(),
    val videoTiles: List<VoiceVideoTile> = emptyList(),
    val participantVolumes: Map<String, Float> = emptyMap(),
    val localMutedUsers: Set<String> = emptySet(),
    val telemetry: VoiceTelemetry = VoiceTelemetry(),
    val instanceRttMs: Int? = null,
    val p2pPeerLastSeenMs: Map<String, Long> = emptyMap(),
    val soundboardVolume: Float = 0.8f,
    val lastSoundboardEvent: String? = null,
    val streamPointers: List<StreamPointerEvent> = emptyList(),
    val errorMessage: String? = null,
)

/**
 * Motor de voz nativo estilo Mumble para o Backspace.
 * Integra LiveKit C++ WebRTC + Opus hierárquico + ForegroundService + Idle Suspend.
 */
class BackspaceVoiceEngine(
    private val appContext: Context,
    private val restClient: BackspaceRestClient,
    private val wsClient: BackspaceWebSocketClient,
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val audioRouter = VoiceAudioRouter(appContext)
    private val prefsStorage = AudioPreferencesStorage(appContext)
    private val uiSounds = VoiceUiSoundPlayer(appContext)
    private val soundboardPlayer = SoundboardAudioPlayer(appContext)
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
            )
        },
    )
    val state: StateFlow<VoiceSessionState> = _state.asStateFlow()

    private var room: Room? = null
    private var roomEventsJob: Job? = null
    private var policyObserverJob: Job? = null
    private var voiceStatusObserverJob: Job? = null
    private var ringbackJob: Job? = null
    private var idleSuspendJob: Job? = null
    private var telemetryJob: Job? = null
    private var pttReleaseJob: Job? = null
    private var pointerSweepJob: Job? = null
    private val streamPointerMap = LinkedHashMap<String, StreamPointerEvent>()
    private val deafenedIdentities = ConcurrentHashMap.newKeySet<String>()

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
        VoiceServiceControllerBridge.onToggleMute = { toggleMute() }
        VoiceServiceControllerBridge.onToggleDeafen = { toggleDeafen() }
        VoiceServiceControllerBridge.onDisconnect = { leaveChannel() }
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
                    effectiveAudio = effective,
                    outputRoute = preferredRoute,
                    isIdleSuspended = false,
                    errorMessage = null,
                )
            }

            runCatching {
                wsClient.sendVoiceJoin(channel.id)
                val tokenResp = restClient.requestLiveKitToken(instanceUrl, jwtToken, channel.id)

                audioRouter.enterVoiceMode()
                audioRouter.setOutputRoute(preferredRoute)
                delay(180L)

                val lkRoom = createConfiguredRoom(effective)
                room = lkRoom
                observeRoomEvents(lkRoom)

                lkRoom.connect(url = tokenResp.url, token = tokenResp.token)
                // Mantém hardware do microfone aquecido para PTT sem corte no início da fala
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

                _state.update { it.copy(status = VoiceConnectionStatus.CONNECTED) }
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
                    effectiveAudio = effective,
                    outputRoute = preferredRoute,
                    isIdleSuspended = false,
                    errorMessage = null,
                )
            }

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

                lkRoom.connect(url = tokenResp.url, token = tokenResp.token)
                // Mantém hardware do microfone aquecido para PTT sem corte no início da fala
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

                _state.update { it.copy(status = VoiceConnectionStatus.CONNECTED) }
                refreshParticipants(lkRoom)
                startVoiceStatusObserver()
                startTelemetryLoop()
                scheduleIdleSuspendCheck()
            }.onFailure { err ->
                cleanupRoomOnly()
                _state.update {
                    it.copy(
                        status = VoiceConnectionStatus.ERROR,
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
        val wasConnected = _state.value.status == VoiceConnectionStatus.CONNECTED
        val wasOutgoingDmCall = _state.value.isDmCall && _state.value.isOutgoingRinging
        val dmChannelIdToEnd = _state.value.channelId
        val uiSoundsOn = _state.value.userPrefs.uiSoundsEnabled
        val lkRoomToRelease = detachRoomImmediately()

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
                micInputLevel = 0f,
                isCameraOn = false,
                isScreenSharing = false,
                participants = emptyList(),
                videoTiles = emptyList(),
                streamPointers = emptyList(),
                telemetry = VoiceTelemetry(),
                instanceRttMs = null,
                p2pPeerLastSeenMs = emptyMap(),
                errorMessage = null,
            )
        }

        if (wasConnected) {
            uiSounds.play(VoiceUiSound.DISCONNECT, uiSoundsOn)
        }
        if (wasOutgoingDmCall && !dmChannelIdToEnd.isNullOrBlank()) {
            runCatching { wsClient.sendDmCallEnd(dmChannelIdToEnd) }
        }
        runCatching { wsClient.sendVoiceLeave() }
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
        if (s.isMuted || s.isDeafened) return false
        return when (s.userPrefs.transmissionMode) {
            TransmissionMode.VOICE_ACTIVITY -> true
            TransmissionMode.PUSH_TO_TALK -> s.isPttPressed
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
                _state.update { it.copy(isCameraOn = nextCamera) }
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
        _state.update { it.copy(outputRoute = route) }
    }

    fun toggleSpeakerphone() {
        val current = _state.value.outputRoute
        val next = if (current == AudioOutputRoute.SPEAKER) {
            AudioOutputRoute.EARPIECE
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

    fun moderateSpaceMute(targetUserId: String, muted: Boolean) {
        val spaceId = _state.value.spaceId ?: return
        wsClient.sendVoiceSpaceMute(spaceId, targetUserId, muted)
    }

    fun moderateSpaceDeafen(targetUserId: String, deafened: Boolean) {
        val spaceId = _state.value.spaceId ?: return
        wsClient.sendVoiceSpaceDeafen(spaceId, targetUserId, deafened)
    }

    fun moderateDisconnect(targetUserId: String) {
        val spaceId = _state.value.spaceId ?: return
        wsClient.sendVoiceDisconnect(spaceId, targetUserId)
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
            val updatedPrefs = transform(_state.value.userPrefs)
            prefsStorage.save(updatedPrefs)
            val currentPolicy = _state.value.effectiveAudio.policy
            val newEffective = AudioPolicyResolver.resolveEffectiveConfig(currentPolicy, updatedPrefs)
            val needsReconfigure = newEffective != _state.value.effectiveAudio

            _state.update {
                it.copy(
                    userPrefs = updatedPrefs,
                    effectiveAudio = newEffective,
                )
            }

            val lkRoom = room
            if (lkRoom != null && _state.value.status == VoiceConnectionStatus.CONNECTED) {
                lkRoom.localParticipant.setMicrophoneEnabled(computeDesiredMicEnabled(_state.value))
                applyRemoteAudioVolume(lkRoom, muted = _state.value.isDeafened)
                if (needsReconfigure) {
                    reapplyLiveKitAudioSettings(newEffective)
                }
            }
            scheduleIdleSuspendCheck()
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

    private fun createConfiguredRoom(effective: EffectiveAudioConfig): Room {
        val isMusic = effective.mode == AudioMode.MUSIC
        val prefs = _state.value.userPrefs
        val limits = wsClient.snapshot.value.streamingLimits
        val maxHeight = minOf(prefs.screenShareResolution, limits.maxResolution).coerceAtLeast(480)
        val width = if (maxHeight >= 1080) 1920 else 1280
        val maxFps = minOf(prefs.screenShareFps, limits.maxFramerate).coerceIn(15, 60)
        val maxVideoBitrate = limits.maxBitrateKbps.coerceIn(500, 10000) * 1000

        val options = RoomOptions(
            adaptiveStream = true,
            dynacast = true,
            audioTrackCaptureDefaults = LocalAudioTrackOptions(
                noiseSuppression = !isMusic && prefs.noiseSuppression,
                echoCancellation = !isMusic && prefs.echoCancellation,
                autoGainControl = !isMusic && prefs.autoGainControl,
            ),
            audioTrackPublishDefaults = AudioTrackPublishDefaults(
                audioBitrate = effective.maxBitrateBps,
                dtx = effective.dtx,
                red = effective.red,
            ),
            screenShareTrackCaptureDefaults = LocalVideoTrackOptions(
                captureParams = VideoCaptureParameter(
                    width = width,
                    height = maxHeight,
                    maxFps = maxFps,
                ),
            ),
            screenShareTrackPublishDefaults = VideoTrackPublishDefaults(
                videoEncoding = VideoEncoding(
                    maxBitrate = maxVideoBitrate,
                    maxFps = maxFps,
                ),
            ),
        )
        return LiveKit.create(appContext = appContext, options = options)
    }

    private suspend fun reapplyLiveKitAudioSettings(effective: EffectiveAudioConfig) {
        val lkRoom = room ?: return
        // Re-habilita microfone aplicando novos parâmetros Opus quando conectado
        val shouldEnableMic = !_state.value.isMuted && !_state.value.isDeafened
        if (shouldEnableMic) {
            lkRoom.localParticipant.setMicrophoneEnabled(false)
            lkRoom.localParticipant.setMicrophoneEnabled(true)
        }
        VoiceForegroundService.startOrUpdate(
            context = appContext,
            spaceName = _state.value.spaceName,
            channelName = _state.value.channelName,
            isMuted = _state.value.isMuted,
            isDeafened = _state.value.isDeafened,
            bitrateKbps = effective.bitrateKbps,
        )
    }

    private fun observeRoomEvents(lkRoom: Room) {
        roomEventsJob?.cancel()
        roomEventsJob = scope.launch {
            lkRoom.events.collect { event ->
                when (event) {
                    is RoomEvent.ParticipantConnected -> {
                        uiSounds.play(VoiceUiSound.USER_JOIN, _state.value.userPrefs.uiSoundsEnabled)
                        refreshParticipants(lkRoom)
                        if (_state.value.isDeafened) {
                            publishDeafenDataChannel(lkRoom, true)
                        }
                        scheduleIdleSuspendCheck()
                    }
                    is RoomEvent.ParticipantDisconnected -> {
                        uiSounds.play(VoiceUiSound.USER_LEAVE, _state.value.userPrefs.uiSoundsEnabled)
                        refreshParticipants(lkRoom)
                        scheduleIdleSuspendCheck()
                    }
                    is RoomEvent.TrackSubscribed -> {
                        if (event.track is RemoteAudioTrack) {
                            val remoteUserId = (event.participant.identity?.value ?: "").split(":").firstOrNull().orEmpty()
                            val effectiveVol = computeRemoteVolume(remoteUserId, deafened = _state.value.isDeafened)
                            (event.track as RemoteAudioTrack).setVolume(effectiveVol)
                        }
                        refreshParticipants(lkRoom)
                    }
                    is RoomEvent.TrackUnsubscribed,
                    is RoomEvent.TrackPublished,
                    is RoomEvent.TrackUnpublished,
                    is RoomEvent.TrackMuted,
                    is RoomEvent.TrackUnmuted -> refreshParticipants(lkRoom)
                    is RoomEvent.ActiveSpeakersChanged -> refreshParticipants(lkRoom)
                    is RoomEvent.DataReceived -> handleDataReceived(event)
                    is RoomEvent.Reconnecting -> {
                        _state.update { it.copy(status = VoiceConnectionStatus.RECONNECTING) }
                    }
                    is RoomEvent.Reconnected -> {
                        _state.update { it.copy(status = VoiceConnectionStatus.CONNECTED) }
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

    private fun startPolicyObserver() {
        policyObserverJob?.cancel()
        policyObserverJob = scope.launch {
            wsClient.snapshot.collect { snap ->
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
                    reapplyLiveKitAudioSettings(newEffective)
                }
            }
        }
    }

    private fun startVoiceStatusObserver() {
        voiceStatusObserverJob?.cancel()
        voiceStatusObserverJob = scope.launch {
            var lastVoiceUserStates = wsClient.snapshot.value.voiceUserStates
            wsClient.snapshot.collect { snap ->
                if (snap.voiceUserStates != lastVoiceUserStates) {
                    lastVoiceUserStates = snap.voiceUserStates
                    val lkRoom = room
                    if (lkRoom != null && _state.value.status == VoiceConnectionStatus.CONNECTED) {
                        refreshParticipants(lkRoom)
                    }
                }
            }
        }
    }

    private fun startTelemetryLoop() {
        telemetryJob?.cancel()
        telemetryJob = scope.launch(Dispatchers.Default) {
            var lastRttCheckMs = 0L
            var rttInFlight = false
            while (isActive) {
                delay(350L)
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
                val cur = _state.value
                val effective = cur.effectiveAudio
                val channelsMode = if (effective.stereo) AudioChannelsMode.STEREO else AudioChannelsMode.MONO
                val rawLevel = if (computeDesiredMicEnabled(cur)) {
                    lkRoom.localParticipant.audioLevel.coerceIn(0f, 1f)
                } else {
                    0f
                }
                val localLevel = if (kotlin.math.abs(rawLevel - cur.micInputLevel) >= 0.03f || (rawLevel == 0f && cur.micInputLevel != 0f)) {
                    rawLevel
                } else {
                    cur.micInputLevel
                }
                val quality = lkRoom.localParticipant.connectionQuality.name
                val peerLastSeen = wsClient.snapshot.value.p2pPeerLastSeenMs
                val nextBitrate = if (cur.isMuted || cur.isIdleSuspended) 0 else effective.bitrateKbps
                val changed = localLevel != cur.micInputLevel ||
                    quality != cur.connectionQuality ||
                    peerLastSeen != cur.p2pPeerLastSeenMs ||
                    nextBitrate != cur.telemetry.sendBitrateKbps ||
                    channelsMode != cur.telemetry.channelsMode ||
                    effective.mode != cur.telemetry.opusMode
                if (changed) {
                    _state.update {
                        it.copy(
                            micInputLevel = localLevel,
                            connectionQuality = quality,
                            p2pPeerLastSeenMs = peerLastSeen,
                            telemetry = it.telemetry.copy(
                                sendBitrateKbps = nextBitrate,
                                codec = "opus",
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
        val aloneInChannel = (room?.remoteParticipants?.isEmpty() == true)
        if (!aloneInChannel && !stateNow.isMuted) {
            if (stateNow.isIdleSuspended) {
                _state.update { it.copy(isIdleSuspended = false) }
            }
            return
        }
        idleSuspendJob = scope.launch {
            delay(stateNow.userPrefs.idleSuspendTimeoutSeconds * 1000L)
            val lkRoom = room ?: return@launch
            if (lkRoom.remoteParticipants.isEmpty() || _state.value.isMuted) {
                lkRoom.localParticipant.setMicrophoneEnabled(false)
                _state.update { it.copy(isIdleSuspended = true) }
            }
        }
    }

    private fun refreshParticipants(lkRoom: Room) {
        val local = lkRoom.localParticipant
        val localIdParts = (local.identity?.value ?: "").split(":")
        val localName = localIdParts.getOrElse(1) { wsClient.snapshot.value.currentUser?.label ?: "You" }
        val tiles = mutableListOf<VoiceVideoTile>()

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

        val voiceUserStates = wsClient.snapshot.value.voiceUserStates
        val list = mutableListOf(
            VoiceParticipantUi(
                userId = localIdParts.getOrElse(0) { "me" },
                username = localName,
                isSpeaking = local.isSpeaking,
                isMuted = _state.value.isMuted || _state.value.isIdleSuspended,
                isDeafened = _state.value.isDeafened,
                hasVideo = tiles.any { it.isLocal },
                isLocal = true,
            ),
        )
        lkRoom.remoteParticipants.values.forEach { remote ->
            val rawIdentity = remote.identity?.value.orEmpty()
            val parts = rawIdentity.split(":")
            val remoteUserId = parts.getOrElse(0) { remote.sid.value }
            val remoteName = parts.getOrElse(1) { remote.name ?: "User" }
            var remoteHasVideo = false

            remote.videoTrackPublications.forEach { (pub, track) ->
                val vTrack = track as? VideoTrack ?: return@forEach
                if (!pub.muted) {
                    remoteHasVideo = true
                    tiles.add(
                        VoiceVideoTile(
                            id = "${remote.sid.value}:${pub.sid}",
                            participantName = remoteName,
                            isScreenShare = pub.source == Track.Source.SCREEN_SHARE,
                            isLocal = false,
                            videoTrack = vTrack,
                        ),
                    )
                }
            }

            val wsDeafened = voiceUserStates[remoteUserId]?.isDeafened == true
            val dcDeafened = deafenedIdentities.contains(remoteUserId) ||
                (rawIdentity.isNotBlank() && deafenedIdentities.contains(rawIdentity)) ||
                deafenedIdentities.contains(remote.sid.value)

            list.add(
                VoiceParticipantUi(
                    userId = remoteUserId,
                    username = remoteName,
                    isSpeaking = remote.isSpeaking,
                    isMuted = !remote.isMicrophoneEnabled(),
                    isDeafened = wsDeafened || dcDeafened,
                    hasVideo = remoteHasVideo,
                    isLocal = false,
                ),
            )
        }
        val hasRemoteParticipants = lkRoom.remoteParticipants.isNotEmpty()
        val nextOutgoingRinging = if (hasRemoteParticipants) {
            ringbackJob?.cancel()
            ringbackJob = null
            false
        } else {
            _state.value.isOutgoingRinging
        }
        _state.update {
            it.copy(
                isCameraOn = actualLocalCamera,
                isScreenSharing = actualLocalScreenShare,
                isOutgoingRinging = nextOutgoingRinging,
                participants = list,
                videoTiles = tiles,
            )
        }
    }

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
        val isTalking = stateNow.isPttPressed || (room?.localParticipant?.isSpeaking == true)
        val duckFactor = if (stateNow.userPrefs.audioDuckingEnabled && isTalking) 0.35 else 1.0
        return (userVol * masterVol * duckFactor).coerceIn(0.0, 2.5)
    }

    private fun applyRemoteAudioVolume(lkRoom: Room, muted: Boolean) {
        lkRoom.remoteParticipants.values.forEach { remote ->
            val uid = (remote.identity?.value ?: "").split(":").firstOrNull().orEmpty()
            val vol = computeRemoteVolume(uid, deafened = muted)
            remote.audioTrackPublications.forEach { (_, track) ->
                (track as? RemoteAudioTrack)?.setVolume(vol)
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
        if (!raw.contains("\"soundboard_play\"")) return
        if (_state.value.isDeafened) return
        if (event.participant?.attributes?.get("sb") == "0") return

        val payload = runCatching {
            json.decodeFromString(SoundboardPlayPayload.serializer(), raw)
        }.getOrNull() ?: return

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
        roomEventsJob?.cancel()
        policyObserverJob?.cancel()
        voiceStatusObserverJob?.cancel()
        voiceStatusObserverJob = null
        idleSuspendJob?.cancel()
        telemetryJob?.cancel()
        pointerSweepJob?.cancel()
        pointerSweepJob = null
        deafenedIdentities.clear()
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
