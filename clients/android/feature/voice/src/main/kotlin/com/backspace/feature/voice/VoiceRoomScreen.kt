package com.backspace.feature.voice

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.content.pm.ActivityInfo
import android.media.projection.MediaProjectionManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.BluetoothAudio
import androidx.compose.material.icons.filled.CallEnd
import androidx.compose.material.icons.filled.Cameraswitch
import androidx.compose.material.icons.filled.Chat
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Headset
import androidx.compose.material.icons.filled.HeadsetOff
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.MicOff
import androidx.compose.material.icons.filled.MusicNote
import androidx.compose.material.icons.filled.PhoneInTalk
import androidx.compose.material.icons.filled.ScreenRotation
import androidx.compose.material.icons.filled.ScreenShare
import androidx.compose.material.icons.filled.StopScreenShare
import androidx.compose.material.icons.filled.Tune
import androidx.compose.material.icons.filled.Videocam
import androidx.compose.material.icons.filled.VideocamOff
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material.icons.filled.VolumeUp
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.backspace.core.designsystem.AetherPurpleSlider
import com.backspace.core.designsystem.AetherStatusDot
import com.backspace.core.designsystem.AetherSurfaceCard
import com.backspace.core.designsystem.AetherTheme
import com.backspace.core.model.AudioMode
import com.backspace.core.model.AudioOutputRoute
import com.backspace.core.model.StreamPointerEvent
import com.backspace.core.model.TransmissionMode
import com.backspace.core.voice.BackspaceVoiceEngine
import com.backspace.core.voice.VoiceConnectionStatus
import com.backspace.core.voice.VoiceParticipantUi
import com.backspace.core.voice.VoiceVideoTile
import io.livekit.android.renderer.TextureViewRenderer
import kotlin.math.roundToInt
import livekit.org.webrtc.RendererCommon

@Composable
fun VoiceRoomScreen(
    voiceEngine: BackspaceVoiceEngine,
    opusTitle: String,
    telemetryTitle: String,
    voiceModeLabel: String,
    musicModeLabel: String,
    stereoLabel: String,
    autoBitrateLabel: String,
    idleSuspendLabel: String,
    hideNonVideoLabel: String,
    screenShareBadge: String,
    userVolumeLabel: String,
    localMuteLabel: String,
    spaceMuteLabel: String,
    spaceDeafenLabel: String,
    disconnectUserLabel: String,
    canModerateVoice: Boolean = false,
    onOpenSoundboard: (() -> Unit)? = null,
    chatSheetContent: (@Composable (onClose: () -> Unit) -> Unit)? = null,
    onBack: () -> Unit,
) {
    val colors = AetherTheme.colors
    val context = LocalContext.current
    val activity = remember(context) { context.findActivity() }
    val state by voiceEngine.state.collectAsStateWithLifecycle()
    val policy = state.effectiveAudio.policy
    var fullscreenTileId by remember { mutableStateOf<String?>(null) }
    var isLandscapeForced by remember { mutableStateOf(false) }
    var pointerModeEnabled by remember(fullscreenTileId) { mutableStateOf(false) }
    var dragAimOffset by remember(fullscreenTileId) { mutableStateOf<Offset?>(null) }
    var fullscreenVideoSize by remember(fullscreenTileId) { mutableStateOf(IntSize.Zero) }
    var selectedParticipant by remember { mutableStateOf<VoiceParticipantUi?>(null) }
    var showAudioDialog by remember { mutableStateOf(false) }
    var showP2PDialog by remember { mutableStateOf(false) }
    var lastProbeSentCount by remember { mutableStateOf<Int?>(null) }
    var showChatOverlay by remember { mutableStateOf(false) }
    var sawActiveCall by remember { mutableStateOf(state.status != VoiceConnectionStatus.IDLE) }
    var didPopBack by remember { mutableStateOf(false) }

    val safeBack: () -> Unit = {
        if (!didPopBack) {
            didPopBack = true
            onBack()
        }
    }

    // Se a call foi encerrada remotamente (ex: entrou pelo PC enquanto a tela estava apagada), fecha a tela sem congelar
    LaunchedEffect(state.status) {
        if (state.status == VoiceConnectionStatus.CONNECTING ||
            state.status == VoiceConnectionStatus.CONNECTED ||
            state.status == VoiceConnectionStatus.RECONNECTING
        ) {
            sawActiveCall = true
        } else if (state.status == VoiceConnectionStatus.IDLE && sawActiveCall) {
            safeBack()
        }
    }

    if (showChatOverlay && chatSheetContent != null) {
        Surface(
            modifier = Modifier.fillMaxSize(),
            color = colors.bgBase,
        ) {
            chatSheetContent { showChatOverlay = false }
        }
        return
    }

    val screenCaptureLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.StartActivityForResult(),
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK && result.data != null) {
            voiceEngine.startScreenShare(result.data!!)
        }
    }

    val fullscreenTile = state.videoTiles.firstOrNull { it.id == fullscreenTileId }

    DisposableEffect(fullscreenTile != null) {
        onDispose {
            if (isLandscapeForced) {
                activity?.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                isLandscapeForced = false
            }
        }
    }

    if (fullscreenTile != null) {
        val density = LocalDensity.current
        val fingerOffsetPx = with(density) { 64.dp.toPx() }
        val halfReticlePx = with(density) { 18.dp.toPx() }.roundToInt()
        val activeFullscreenPointers = state.streamPointers.filter { it.streamIdentity == fullscreenTile.id }

        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Color.Black)
                .statusBarsPadding()
                .navigationBarsPadding(),
        ) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .onSizeChanged { fullscreenVideoSize = it },
            ) {
                LiveKitVideoBox(
                    tile = fullscreenTile,
                    voiceEngine = voiceEngine,
                    modifier = Modifier.fillMaxSize(),
                )
                StreamPointersOverlay(
                    pointers = activeFullscreenPointers,
                    modifier = Modifier.fillMaxSize(),
                )
                if (pointerModeEnabled) {
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .pointerInput(fullscreenTile.id, pointerModeEnabled) {
                                var lastSentMs = 0L
                                detectDragGestures(
                                    onDragStart = { startOffset ->
                                        val w = fullscreenVideoSize.width.toFloat()
                                        val h = fullscreenVideoSize.height.toFloat()
                                        if (w > 0f && h > 0f) {
                                            val aimed = Offset(
                                                x = startOffset.x.coerceIn(0f, w),
                                                y = (startOffset.y - fingerOffsetPx).coerceIn(0f, h),
                                            )
                                            dragAimOffset = aimed
                                            lastSentMs = System.currentTimeMillis()
                                            voiceEngine.sendStreamPointer(
                                                streamIdentity = fullscreenTile.id,
                                                x = (aimed.x / w).toDouble(),
                                                y = (aimed.y / h).toDouble(),
                                                mode = "drag",
                                            )
                                        }
                                    },
                                    onDrag = { change, _ ->
                                        change.consume()
                                        val w = fullscreenVideoSize.width.toFloat()
                                        val h = fullscreenVideoSize.height.toFloat()
                                        if (w > 0f && h > 0f) {
                                            val pos = change.position
                                            val aimed = Offset(
                                                x = pos.x.coerceIn(0f, w),
                                                y = (pos.y - fingerOffsetPx).coerceIn(0f, h),
                                            )
                                            dragAimOffset = aimed
                                            val now = System.currentTimeMillis()
                                            if (now - lastSentMs >= 80L) {
                                                lastSentMs = now
                                                voiceEngine.sendStreamPointer(
                                                    streamIdentity = fullscreenTile.id,
                                                    x = (aimed.x / w).toDouble(),
                                                    y = (aimed.y / h).toDouble(),
                                                    mode = "drag",
                                                )
                                            }
                                        }
                                    },
                                    onDragEnd = {
                                        val finalAim = dragAimOffset
                                        val w = fullscreenVideoSize.width.toFloat()
                                        val h = fullscreenVideoSize.height.toFloat()
                                        if (finalAim != null && w > 0f && h > 0f) {
                                            voiceEngine.sendStreamPointer(
                                                streamIdentity = fullscreenTile.id,
                                                x = (finalAim.x / w).toDouble(),
                                                y = (finalAim.y / h).toDouble(),
                                                mode = "ping",
                                            )
                                        }
                                        dragAimOffset = null
                                    },
                                    onDragCancel = {
                                        dragAimOffset = null
                                    },
                                )
                            },
                    ) {
                        val currentAim = dragAimOffset
                        if (currentAim != null) {
                            Box(
                                modifier = Modifier
                                    .offset {
                                        IntOffset(
                                            x = currentAim.x.roundToInt() - halfReticlePx,
                                            y = currentAim.y.roundToInt() - halfReticlePx,
                                        )
                                    }
                                    .size(36.dp)
                                    .border(2.dp, colors.accentPrimary, CircleShape)
                                    .background(colors.accentPrimary.copy(alpha = 0.22f), CircleShape),
                                contentAlignment = Alignment.Center,
                            ) {
                                Box(
                                    modifier = Modifier
                                        .size(8.dp)
                                        .background(Color.White, CircleShape),
                                )
                            }
                        } else {
                            Surface(
                                color = Color.Black.copy(alpha = 0.65f),
                                shape = RoundedCornerShape(16.dp),
                                modifier = Modifier
                                    .align(Alignment.BottomCenter)
                                    .padding(bottom = 18.dp),
                            ) {
                                Text(
                                    text = "Arraste para apontar (mira acima do dedo)",
                                    color = Color.White,
                                    style = MaterialTheme.typography.labelSmall,
                                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                                )
                            }
                        }
                    }
                }
            }
            Row(
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .padding(16.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Surface(
                    onClick = {
                        pointerModeEnabled = !pointerModeEnabled
                        if (!pointerModeEnabled) {
                            dragAimOffset = null
                        }
                    },
                    shape = RoundedCornerShape(20.dp),
                    color = if (pointerModeEnabled) colors.accentPrimary else Color.Black.copy(alpha = 0.6f),
                ) {
                    Text(
                        text = if (pointerModeEnabled) "🎯 Apontando" else "🎯 Apontar",
                        color = Color.White,
                        style = MaterialTheme.typography.labelMedium,
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                    )
                }
                IconButton(
                    onClick = {
                        isLandscapeForced = !isLandscapeForced
                        activity?.requestedOrientation = if (isLandscapeForced) {
                            ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                        } else {
                            ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                        }
                    },
                    modifier = Modifier
                        .clip(CircleShape)
                        .background(Color.Black.copy(alpha = 0.6f)),
                ) {
                    Icon(Icons.Default.ScreenRotation, contentDescription = "Rotate", tint = Color.White)
                }
                IconButton(
                    onClick = {
                        pointerModeEnabled = false
                        dragAimOffset = null
                        fullscreenTileId = null
                        if (isLandscapeForced) {
                            activity?.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                            isLandscapeForced = false
                        }
                    },
                    modifier = Modifier
                        .clip(CircleShape)
                        .background(Color.Black.copy(alpha = 0.6f)),
                ) {
                    Icon(Icons.Default.Close, contentDescription = "Close fullscreen", tint = Color.White)
                }
            }
        }
        return
    }

    // Menu de opções do participante (equivalente ao botão direito no PC)
    selectedParticipant?.let { participant ->
        val currentVol = state.participantVolumes[participant.userId] ?: 1.0f
        val isLocallyMuted = state.localMutedUsers.contains(participant.userId)

        AlertDialog(
            onDismissRequest = { selectedParticipant = null },
            containerColor = colors.bgChannel,
            title = { Text(participant.username, color = colors.textPrimary) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(
                        text = "$userVolumeLabel: ${(currentVol * 100).toInt()}%",
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.textSecondary,
                    )
                    AetherPurpleSlider(
                        value = currentVol,
                        onValueChange = { v -> voiceEngine.setParticipantVolume(participant.userId, v) },
                        valueRange = 0f..2f,
                    )
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text(localMuteLabel, color = colors.textPrimary)
                        Switch(
                            checked = isLocallyMuted,
                            onCheckedChange = { voiceEngine.toggleLocalMuteParticipant(participant.userId) },
                        )
                    }
                    if (canModerateVoice && state.spaceId != null) {
                        OutlinedButton(
                            onClick = {
                                voiceEngine.moderateSpaceMute(participant.userId, !participant.isMuted)
                                selectedParticipant = null
                            },
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text(spaceMuteLabel, color = colors.accentAmber)
                        }
                        OutlinedButton(
                            onClick = {
                                voiceEngine.moderateSpaceDeafen(participant.userId, true)
                                selectedParticipant = null
                            },
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text(spaceDeafenLabel, color = colors.accentAmber)
                        }
                        OutlinedButton(
                            onClick = {
                                voiceEngine.moderateDisconnect(participant.userId)
                                selectedParticipant = null
                            },
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text(disconnectUserLabel, color = colors.accentPeach)
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { selectedParticipant = null }) {
                    Text("OK", color = colors.accentPrimary)
                }
            },
        )
    }

    // Modal rápido de Opus & Telemetria acessível pelo ícone 🎛️ no topo
    if (showAudioDialog) {
        AlertDialog(
            onDismissRequest = { showAudioDialog = false },
            containerColor = colors.bgChannel,
            title = { Text(opusTitle, color = colors.textPrimary) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        FilterChip(
                            selected = state.effectiveAudio.mode == AudioMode.VOICE,
                            onClick = {
                                voiceEngine.updateUserAudioPreferences { it.copy(mode = AudioMode.VOICE) }
                            },
                            label = { Text(voiceModeLabel) },
                        )
                        FilterChip(
                            selected = state.effectiveAudio.mode == AudioMode.MUSIC,
                            enabled = policy.allowMusicMode,
                            onClick = {
                                voiceEngine.updateUserAudioPreferences { it.copy(mode = AudioMode.MUSIC) }
                            },
                            label = { Text(musicModeLabel) },
                        )
                    }
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text(text = stereoLabel, color = colors.textPrimary)
                        Switch(
                            checked = state.effectiveAudio.stereo,
                            enabled = policy.allowStereoAudio,
                            onCheckedChange = { checked ->
                                voiceEngine.updateUserAudioPreferences { it.copy(stereo = checked) }
                            },
                        )
                    }
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text(text = "$autoBitrateLabel (${policy.defaultBitrateKbps} kbps)", color = colors.textPrimary)
                        Switch(
                            checked = state.userPrefs.bitrateAuto,
                            onCheckedChange = { checked ->
                                voiceEngine.updateUserAudioPreferences { it.copy(bitrateAuto = checked) }
                            },
                        )
                    }
                    if (!state.userPrefs.bitrateAuto) {
                        val maxRange = policy.maxBitrateKbps.coerceAtLeast(16).toFloat()
                        Text(
                            text = "${state.effectiveAudio.bitrateKbps} kbps (max ${policy.maxBitrateKbps} kbps)",
                            style = MaterialTheme.typography.bodySmall,
                            color = colors.textSecondary,
                        )
                        AetherPurpleSlider(
                            value = state.effectiveAudio.bitrateKbps.toFloat().coerceIn(8f, maxRange),
                            onValueChange = { v ->
                                voiceEngine.updateUserAudioPreferences { it.copy(manualBitrateKbps = v.toInt()) }
                            },
                            valueRange = 8f..maxRange,
                        )
                    }
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text(text = idleSuspendLabel, color = colors.textPrimary)
                        Switch(
                            checked = state.userPrefs.idleSuspendEnabled,
                            onCheckedChange = { checked ->
                                voiceEngine.updateUserAudioPreferences { it.copy(idleSuspendEnabled = checked) }
                            },
                        )
                    }
                    Text(
                        text = "$telemetryTitle: ${state.telemetry.codec ?: "opus"} · ${state.telemetry.channelsMode.name} · " +
                            "TX: ${state.telemetry.sendBitrateKbps ?: 0} kbps · " +
                            "DTX: ${if (state.effectiveAudio.dtx) "ON" else "OFF"} · " +
                            "RED: ${if (state.effectiveAudio.red) "ON" else "OFF"}",
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.textSecondary,
                    )
                }
            },
            confirmButton = {
                TextButton(onClick = { showAudioDialog = false }) {
                    Text("OK", color = colors.accentPrimary)
                }
            },
        )
    }

    // Modal Mapa da Malha P2P & Latência acessível pela pílula "P2P" no topo
    if (showP2PDialog) {
        val remoteParticipants = state.participants.filterNot { it.isLocal }
        val rttLabel = state.instanceRttMs?.let { "${it} ms" } ?: "Medindo..."
        val peerSeenMap = state.p2pPeerLastSeenMs.ifEmpty { voiceEngine.getP2PPeerLastSeenMs() }
        val nowMs = System.currentTimeMillis()
        AlertDialog(
            onDismissRequest = { showP2PDialog = false },
            containerColor = colors.bgChannel,
            title = { Text("Malha P2P & Latência", color = colors.textPrimary) },
            text = {
                Column(
                    modifier = Modifier.verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "Modo P2P Híbrido",
                                style = MaterialTheme.typography.bodyMedium,
                                color = colors.textPrimary,
                            )
                            Text(
                                text = if (state.userPrefs.p2pEnabled) "Ativo" else "Desativado",
                                style = MaterialTheme.typography.bodySmall,
                                color = if (state.userPrefs.p2pEnabled) colors.accentMint else colors.textTertiary,
                            )
                        }
                        Switch(
                            checked = state.userPrefs.p2pEnabled,
                            onCheckedChange = { checked ->
                                voiceEngine.updateUserAudioPreferences { it.copy(p2pEnabled = checked) }
                            },
                        )
                    }

                    Surface(
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(10.dp),
                        color = colors.bgElevated,
                        border = BorderStroke(1.dp, colors.borderSoft),
                    ) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 12.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Text(
                                text = "Latência até a instância",
                                style = MaterialTheme.typography.bodySmall,
                                color = colors.textSecondary,
                            )
                            Text(
                                text = rttLabel,
                                style = MaterialTheme.typography.labelLarge,
                                color = if (state.instanceRttMs != null) colors.accentSky else colors.textTertiary,
                            )
                        }
                    }

                    OutlinedButton(
                        onClick = {
                            lastProbeSentCount = voiceEngine.sendP2PHelloToRoom()
                        },
                        enabled = state.userPrefs.p2pEnabled && remoteParticipants.isNotEmpty(),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text(
                            text = "Sondar Malha P2P",
                            color = if (state.userPrefs.p2pEnabled && remoteParticipants.isNotEmpty()) {
                                colors.accentMint
                            } else {
                                colors.textTertiary
                            },
                        )
                    }

                    val probeSent = lastProbeSentCount
                    if (probeSent != null) {
                        Text(
                            text = "Sonda P2P enviada para $probeSent participante(s).",
                            style = MaterialTheme.typography.bodySmall,
                            color = colors.accentSky,
                        )
                    }

                    Text(
                        text = "Participantes remotos (${remoteParticipants.size})",
                        style = MaterialTheme.typography.labelLarge,
                        color = colors.textSecondary,
                    )

                    if (remoteParticipants.isEmpty()) {
                        Text(
                            text = "Nenhum outro participante na sala no momento.",
                            style = MaterialTheme.typography.bodySmall,
                            color = colors.textTertiary,
                        )
                    } else {
                        remoteParticipants.forEach { peer ->
                            val lastSeen = peerSeenMap[peer.userId]
                            val (statusText, statusColor) = when {
                                !state.userPrefs.p2pEnabled -> "P2P desativado" to colors.textTertiary
                                lastSeen != null && (nowMs - lastSeen) < 30_000L -> {
                                    val secs = ((nowMs - lastSeen) / 1000L).coerceAtLeast(0L)
                                    "Sinal P2P ativo (${secs}s atrás)" to colors.accentMint
                                }
                                lastSeen != null -> "Visto na malha" to colors.accentSky
                                else -> "Via instância (aguardando sonda)" to colors.textSecondary
                            }
                            Surface(
                                modifier = Modifier.fillMaxWidth(),
                                shape = RoundedCornerShape(10.dp),
                                color = colors.bgElevated,
                                border = BorderStroke(1.dp, colors.borderSoft),
                            ) {
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(horizontal = 12.dp, vertical = 8.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                ) {
                                    Text(
                                        text = peer.username,
                                        style = MaterialTheme.typography.bodyMedium,
                                        color = colors.textPrimary,
                                        modifier = Modifier.weight(1f),
                                    )
                                    Text(
                                        text = statusText,
                                        style = MaterialTheme.typography.labelSmall,
                                        color = statusColor,
                                    )
                                }
                            }
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { showP2PDialog = false }) {
                    Text("Fechar", color = colors.accentPrimary)
                }
            },
        )
    }

    Scaffold(
        containerColor = colors.bgBase,
        topBar = {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(colors.bgBase)
                    .statusBarsPadding()
                    .padding(horizontal = 8.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                    IconButton(onClick = onBack) {
                        Icon(
                            imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                            contentDescription = "Back",
                            tint = colors.textPrimary,
                        )
                    }
                    Column {
                        Text(
                            text = state.channelName.ifBlank { "Voice" },
                            style = MaterialTheme.typography.titleLarge,
                            color = colors.textPrimary,
                        )
                        Text(
                            text = "${state.spaceName} · Opus ${state.effectiveAudio.bitrateKbps} kbps",
                            style = MaterialTheme.typography.bodySmall,
                            color = colors.textSecondary,
                        )
                    }
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    val p2pColor = if (state.userPrefs.p2pEnabled) colors.accentMint else colors.textTertiary
                    val rttMs = state.instanceRttMs
                    Surface(
                        onClick = {
                            lastProbeSentCount = null
                            showP2PDialog = true
                        },
                        shape = RoundedCornerShape(12.dp),
                        color = p2pColor.copy(alpha = 0.14f),
                        border = BorderStroke(1.dp, p2pColor.copy(alpha = 0.45f)),
                        modifier = Modifier.padding(end = 4.dp),
                    ) {
                        Text(
                            text = if (rttMs != null) "P2P · ${rttMs}ms" else "P2P",
                            style = MaterialTheme.typography.labelSmall,
                            color = p2pColor,
                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                        )
                    }
                    if (chatSheetContent != null) {
                        IconButton(onClick = { showChatOverlay = true }) {
                            Icon(
                                imageVector = Icons.Default.Chat,
                                contentDescription = "Chat",
                                tint = colors.textSecondary,
                            )
                        }
                    }
                    // Botão rápido de ocultar/mostrar participantes sem vídeo direto no topo!
                    IconButton(
                        onClick = {
                            voiceEngine.updateUserAudioPreferences {
                                it.copy(hideNonVideoParticipants = !it.hideNonVideoParticipants)
                            }
                        },
                    ) {
                        Icon(
                            imageVector = if (state.userPrefs.hideNonVideoParticipants) {
                                Icons.Default.VisibilityOff
                            } else {
                                Icons.Default.Visibility
                            },
                            contentDescription = hideNonVideoLabel,
                            tint = if (state.userPrefs.hideNonVideoParticipants) colors.accentPrimary else colors.textSecondary,
                        )
                    }
                    // Botão rápido de Opus & Telemetria no topo
                    IconButton(onClick = { showAudioDialog = true }) {
                        Icon(
                            imageVector = Icons.Default.Tune,
                            contentDescription = opusTitle,
                            tint = colors.textSecondary,
                        )
                    }
                }
            }
        },
        bottomBar = {
            Surface(
                color = colors.bgChannel,
                tonalElevation = 4.dp,
                shape = RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp),
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .navigationBarsPadding()
                        .padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    // Botão grande Push-to-Talk (segurar para falar) estilo Mumble/Mumla
                    if (state.userPrefs.transmissionMode == TransmissionMode.PUSH_TO_TALK) {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(54.dp)
                                .clip(RoundedCornerShape(14.dp))
                                .background(
                                    if (state.isPttPressed) colors.accentMint else colors.accentPrimary,
                                )
                                .pointerInput(Unit) {
                                    awaitEachGesture {
                                        awaitFirstDown(requireUnconsumed = false)
                                        voiceEngine.setPttPressed(true)
                                        waitForUpOrCancellation()
                                        voiceEngine.setPttPressed(false)
                                    }
                                },
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(
                                text = if (state.isPttPressed) "TRANSMITINDO (PTT)" else "SEGURE PARA FALAR (PTT)",
                                style = MaterialTheme.typography.titleSmall,
                                color = if (state.isPttPressed) Color.Black else Color.White,
                            )
                        }
                    }

                    // Faixa secundária discreta (Ensurdecer, Trocar câmera, Soundboard)
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        SecondaryDockChip(
                            icon = if (state.isDeafened) Icons.Default.HeadsetOff else Icons.Default.Headset,
                            label = if (state.isDeafened) "Ensurdecido" else "Ensurdecer",
                            active = state.isDeafened,
                            activeColor = colors.accentPeach,
                            onClick = { voiceEngine.toggleDeafen() },
                        )
                        if (state.isCameraOn) {
                            SecondaryDockChip(
                                icon = Icons.Default.Cameraswitch,
                                label = "Trocar câm.",
                                active = false,
                                activeColor = colors.accentSky,
                                onClick = { voiceEngine.switchCamera() },
                            )
                        }
                        if (onOpenSoundboard != null) {
                            SecondaryDockChip(
                                icon = Icons.Default.MusicNote,
                                label = "Sons",
                                active = false,
                                activeColor = colors.accentPrimary,
                                onClick = onOpenSoundboard,
                            )
                        }
                    }

                    // Dock principal com 5 controles diretos (ícone + rótulo curto)
                    val speakerIcon = when (state.outputRoute) {
                        AudioOutputRoute.SPEAKER -> Icons.Default.VolumeUp
                        AudioOutputRoute.BLUETOOTH -> Icons.Default.BluetoothAudio
                        AudioOutputRoute.WIRED_HEADSET -> Icons.Default.Headset
                        AudioOutputRoute.EARPIECE -> Icons.Default.PhoneInTalk
                    }
                    val speakerLabel = when (state.outputRoute) {
                        AudioOutputRoute.SPEAKER -> "Viva-voz"
                        AudioOutputRoute.BLUETOOTH -> "Bluetooth"
                        AudioOutputRoute.WIRED_HEADSET -> "Fone"
                        AudioOutputRoute.EARPIECE -> "Ouvido"
                    }
                    val speakerTint = when (state.outputRoute) {
                        AudioOutputRoute.SPEAKER -> colors.accentPrimary
                        AudioOutputRoute.BLUETOOTH -> colors.accentSky
                        else -> colors.textPrimary
                    }
                    val speakerBg = when (state.outputRoute) {
                        AudioOutputRoute.SPEAKER -> colors.accentPrimary.copy(alpha = 0.22f)
                        AudioOutputRoute.BLUETOOTH -> colors.accentSky.copy(alpha = 0.18f)
                        else -> colors.bgElevated
                    }

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceEvenly,
                        verticalAlignment = Alignment.Top,
                    ) {
                        DockControlButton(
                            icon = if (state.isMuted) Icons.Default.MicOff else Icons.Default.Mic,
                            label = if (state.isMuted) "Mudo" else "Mic",
                            tint = if (state.isMuted) colors.accentPeach else colors.accentMint,
                            bg = if (state.isMuted) colors.accentPeach.copy(alpha = 0.20f) else colors.bgElevated,
                            labelColor = if (state.isMuted) colors.accentPeach else colors.textSecondary,
                            onClick = { voiceEngine.toggleMute() },
                        )
                        DockControlButton(
                            icon = speakerIcon,
                            label = speakerLabel,
                            tint = speakerTint,
                            bg = speakerBg,
                            labelColor = if (state.outputRoute == AudioOutputRoute.SPEAKER) {
                                colors.accentPrimary
                            } else {
                                colors.textSecondary
                            },
                            onClick = { voiceEngine.toggleSpeakerphone() },
                        )
                        DockControlButton(
                            icon = if (state.isCameraOn) Icons.Default.Videocam else Icons.Default.VideocamOff,
                            label = "Câmera",
                            tint = if (state.isCameraOn) colors.accentMint else colors.textPrimary,
                            bg = if (state.isCameraOn) colors.accentMint.copy(alpha = 0.20f) else colors.bgElevated,
                            labelColor = if (state.isCameraOn) colors.accentMint else colors.textSecondary,
                            onClick = { voiceEngine.toggleCamera() },
                        )
                        DockControlButton(
                            icon = if (state.isScreenSharing) Icons.Default.StopScreenShare else Icons.Default.ScreenShare,
                            label = "Tela",
                            tint = if (state.isScreenSharing) colors.accentSky else colors.textPrimary,
                            bg = if (state.isScreenSharing) colors.accentSky.copy(alpha = 0.20f) else colors.bgElevated,
                            labelColor = if (state.isScreenSharing) colors.accentSky else colors.textSecondary,
                            onClick = {
                                if (state.isScreenSharing) {
                                    voiceEngine.stopScreenShare()
                                } else {
                                    val mgr = context.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
                                    screenCaptureLauncher.launch(mgr.createScreenCaptureIntent())
                                }
                            },
                        )
                        DockControlButton(
                            icon = Icons.Default.CallEnd,
                            label = "Desligar",
                            tint = Color.White,
                            bg = Color(0xFFD94A5A),
                            labelColor = colors.accentPeach,
                            onClick = {
                                voiceEngine.leaveChannel()
                                safeBack()
                            },
                        )
                    }
                }
            }
        },
    ) { innerPadding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            if (!state.errorMessage.isNullOrBlank()) {
                Text(
                    text = state.errorMessage!!,
                    color = colors.accentPeach,
                    style = MaterialTheme.typography.bodySmall,
                )
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                listOf(
                    AudioOutputRoute.BLUETOOTH to "Bluetooth",
                    AudioOutputRoute.SPEAKER to "Viva-voz",
                    AudioOutputRoute.EARPIECE to "Ouvido",
                ).forEach { (route, label) ->
                    FilterChip(
                        selected = state.outputRoute == route,
                        onClick = { voiceEngine.setOutputRoute(route) },
                        label = { Text(label) },
                    )
                }
            }

            // Grade adaptativa de vídeos/transmissões (1 coluna para 1 stream, 2 colunas para múltiplos)
            if (state.videoTiles.isNotEmpty()) {
                val sortedTiles = state.videoTiles.sortedByDescending { it.isScreenShare }
                if (sortedTiles.size == 1) {
                    val singleTile = sortedTiles.first()
                    VideoTileCard(
                        tile = singleTile,
                        voiceEngine = voiceEngine,
                        screenShareBadge = screenShareBadge,
                        pointers = state.streamPointers.filter { it.streamIdentity == singleTile.id },
                        modifier = Modifier
                            .fillMaxWidth()
                            .aspectRatio(16f / 9f),
                        onClick = { fullscreenTileId = singleTile.id },
                    )
                } else {
                    sortedTiles.chunked(2).forEach { rowTiles ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            rowTiles.forEach { tile ->
                                VideoTileCard(
                                    tile = tile,
                                    voiceEngine = voiceEngine,
                                    screenShareBadge = screenShareBadge,
                                    pointers = state.streamPointers.filter { it.streamIdentity == tile.id },
                                    modifier = Modifier
                                        .weight(1f)
                                        .aspectRatio(16f / 10f),
                                    onClick = { fullscreenTileId = tile.id },
                                )
                            }
                            if (rowTiles.size == 1) {
                                Spacer(Modifier.weight(1f))
                            }
                        }
                    }
                }
            }

            val visibleParticipants = if (state.userPrefs.hideNonVideoParticipants && state.videoTiles.isNotEmpty()) {
                state.participants.filter { it.hasVideo }
            } else {
                state.participants
            }

            if (visibleParticipants.isNotEmpty()) {
                AetherSurfaceCard {
                    visibleParticipants.forEach { p ->
                        val localMuted = state.localMutedUsers.contains(p.userId)
                        val volPct = ((state.participantVolumes[p.userId] ?: 1.0f) * 100).toInt()
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable(enabled = !p.isLocal) { selectedParticipant = p }
                                .padding(vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                AetherStatusDot(status = if (p.isSpeaking) "online" else "offline")
                                Spacer(Modifier.width(10.dp))
                                Text(
                                    text = if (p.isLocal) "${p.username} (You)" else p.username,
                                    color = if (p.isSpeaking) colors.accentMint else colors.textPrimary,
                                )
                            }
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                if (!p.isLocal && (localMuted || volPct != 100)) {
                                    Text(
                                        text = if (localMuted) "0%" else "$volPct%",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = if (localMuted) colors.accentPeach else colors.accentSky,
                                    )
                                }
                                if (p.isMuted) {
                                    Icon(
                                        imageVector = Icons.Default.MicOff,
                                        contentDescription = null,
                                        tint = colors.accentPeach,
                                    )
                                }
                            }
                        }
                    }
                }
            }

            // VU Meter fino e discreto (telemetria completa fica no botão 🎛️ do topo)
            if (state.micInputLevel > 0.02f || state.isPttPressed) {
                LinearProgressIndicator(
                    progress = { state.micInputLevel.coerceIn(0f, 1f) },
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(5.dp)
                        .clip(RoundedCornerShape(4.dp)),
                    color = if (state.micInputLevel >= state.userPrefs.vadThreshold || state.isPttPressed) {
                        colors.accentMint
                    } else {
                        colors.accentPrimary
                    },
                    trackColor = colors.bgChannel,
                )
            }
        }
    }
}

@Composable
private fun VideoTileCard(
    tile: VoiceVideoTile,
    voiceEngine: BackspaceVoiceEngine,
    screenShareBadge: String,
    pointers: List<StreamPointerEvent> = emptyList(),
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    Box(
        modifier = modifier
            .clip(RoundedCornerShape(14.dp))
            .background(Color.Black)
            .clickable(onClick = onClick),
    ) {
        LiveKitVideoBox(
            tile = tile,
            voiceEngine = voiceEngine,
            modifier = Modifier.fillMaxSize(),
        )
        StreamPointersOverlay(
            pointers = pointers,
            modifier = Modifier.fillMaxSize(),
        )
        Surface(
            color = Color.Black.copy(alpha = 0.65f),
            shape = RoundedCornerShape(8.dp),
            modifier = Modifier
                .align(Alignment.BottomStart)
                .padding(6.dp),
        ) {
            val badge = if (tile.isScreenShare) " · $screenShareBadge" else ""
            Text(
                text = "${tile.participantName}$badge",
                color = Color.White,
                style = MaterialTheme.typography.labelSmall,
                modifier = Modifier.padding(horizontal = 6.dp, vertical = 3.dp),
            )
        }
    }
}

@Composable
private fun StreamPointersOverlay(
    pointers: List<StreamPointerEvent>,
    modifier: Modifier = Modifier,
) {
    if (pointers.isEmpty()) return
    BoxWithConstraints(modifier = modifier) {
        val boxW = maxWidth
        val boxH = maxHeight
        pointers.forEach { pointer ->
            val pointerColor = parseHexColor(pointer.color)
            val xDp = (boxW * pointer.x.toFloat().coerceIn(0f, 1f) - 12.dp).coerceAtLeast(0.dp)
            val yDp = (boxH * pointer.y.toFloat().coerceIn(0f, 1f) - 12.dp).coerceAtLeast(0.dp)
            Row(
                modifier = Modifier.offset(x = xDp, y = yDp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Box(
                    modifier = Modifier
                        .size(24.dp)
                        .border(2.5.dp, pointerColor, CircleShape)
                        .background(pointerColor.copy(alpha = 0.25f), CircleShape),
                    contentAlignment = Alignment.Center,
                ) {
                    Box(
                        modifier = Modifier
                            .size(8.dp)
                            .background(pointerColor, CircleShape),
                    )
                }
                if (pointer.senderName.isNotBlank()) {
                    Surface(
                        color = Color.Black.copy(alpha = 0.72f),
                        shape = RoundedCornerShape(8.dp),
                        border = BorderStroke(1.dp, pointerColor.copy(alpha = 0.75f)),
                    ) {
                        Text(
                            text = pointer.senderName,
                            color = Color.White,
                            style = MaterialTheme.typography.labelSmall,
                            maxLines = 1,
                            modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                        )
                    }
                }
            }
        }
    }
}

private fun parseHexColor(hex: String, fallback: Color = Color(0xFFA78BFA)): Color {
    return runCatching {
        Color(android.graphics.Color.parseColor(hex.trim()))
    }.getOrDefault(fallback)
}

@Composable
private fun DockControlButton(
    icon: ImageVector,
    label: String,
    tint: Color,
    bg: Color,
    labelColor: Color,
    onClick: () -> Unit,
) {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        IconButton(
            onClick = onClick,
            modifier = Modifier
                .size(50.dp)
                .clip(CircleShape)
                .background(bg),
        ) {
            Icon(
                imageVector = icon,
                contentDescription = label,
                tint = tint,
                modifier = Modifier.size(24.dp),
            )
        }
        Text(
            text = label,
            style = MaterialTheme.typography.labelSmall,
            color = labelColor,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
private fun SecondaryDockChip(
    icon: ImageVector,
    label: String,
    active: Boolean,
    activeColor: Color,
    onClick: () -> Unit,
) {
    val colors = AetherTheme.colors
    val contentColor = if (active) activeColor else colors.textSecondary
    Surface(
        onClick = onClick,
        shape = RoundedCornerShape(16.dp),
        color = if (active) activeColor.copy(alpha = 0.16f) else colors.bgElevated,
        border = BorderStroke(
            width = 1.dp,
            color = if (active) activeColor.copy(alpha = 0.45f) else colors.borderSoft,
        ),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Icon(
                imageVector = icon,
                contentDescription = label,
                tint = contentColor,
                modifier = Modifier.size(16.dp),
            )
            Text(
                text = label,
                style = MaterialTheme.typography.labelSmall,
                color = contentColor,
                maxLines = 1,
            )
        }
    }
}

@Composable
private fun LiveKitVideoBox(
    tile: VoiceVideoTile,
    voiceEngine: BackspaceVoiceEngine,
    modifier: Modifier = Modifier,
) {
    val rendererHolder = remember { arrayOfNulls<TextureViewRenderer>(1) }

    DisposableEffect(tile.videoTrack) {
        onDispose {
            rendererHolder[0]?.let { r ->
                runCatching { tile.videoTrack.removeRenderer(r) }
                runCatching { r.release() }
            }
            rendererHolder[0] = null
        }
    }

    AndroidView(
        modifier = modifier,
        factory = { ctx ->
            TextureViewRenderer(ctx).also { renderer ->
                voiceEngine.initVideoRenderer(renderer)
                renderer.setEnableHardwareScaler(true)
                renderer.setScalingType(RendererCommon.ScalingType.SCALE_ASPECT_FIT)
                tile.videoTrack.addRenderer(renderer)
                rendererHolder[0] = renderer
            }
        },
        update = { renderer ->
            renderer.setEnableHardwareScaler(true)
            renderer.setScalingType(RendererCommon.ScalingType.SCALE_ASPECT_FIT)
            if (rendererHolder[0] !== renderer) {
                rendererHolder[0] = renderer
            }
        },
    )
}

private tailrec fun Context.findActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
}
