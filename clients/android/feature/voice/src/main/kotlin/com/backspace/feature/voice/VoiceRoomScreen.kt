package com.backspace.feature.voice

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.content.pm.ActivityInfo
import android.media.projection.MediaProjectionManager
import android.view.Gravity
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.calculatePan
import androidx.compose.foundation.gestures.calculateZoom
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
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
import androidx.compose.material.icons.filled.SportsEsports
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.VolumeOff
import androidx.compose.material.icons.filled.AspectRatio
import androidx.compose.material.icons.filled.BluetoothAudio
import androidx.compose.material.icons.filled.CallEnd
import androidx.compose.material.icons.filled.Cameraswitch
import androidx.compose.material.icons.filled.Chat
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.EditNote
import androidx.compose.material.icons.filled.Fullscreen
import androidx.compose.material.icons.filled.Headset
import androidx.compose.material.icons.filled.HeadsetOff
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.MicOff
import androidx.compose.material.icons.filled.MusicNote
import androidx.compose.material.icons.filled.MyLocation
import androidx.compose.material.icons.filled.PhoneInTalk
import androidx.compose.material.icons.filled.PictureInPictureAlt
import androidx.compose.material.icons.filled.ScreenRotation
import androidx.compose.material.icons.filled.ScreenShare
import androidx.compose.material.icons.filled.StopScreenShare
import androidx.compose.material.icons.filled.SwapHoriz
import androidx.compose.material.icons.filled.Tune
import androidx.compose.material.icons.filled.Videocam
import androidx.compose.material.icons.filled.VideocamOff
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material.icons.filled.VolumeUp
import androidx.compose.material.icons.filled.ZoomOutMap
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.scale
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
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
import com.backspace.core.model.InstanceStreamingLimits
import com.backspace.core.model.NoiseSuppressionMode
import com.backspace.core.model.StreamPointerEvent
import com.backspace.core.model.TransmissionMode
import com.backspace.core.voice.BackspaceVoiceEngine
import com.backspace.core.voice.VoiceConnectionStatus
import com.backspace.core.voice.VoiceParticipantUi
import com.backspace.core.voice.VoiceSessionState
import com.backspace.core.voice.VoiceVideoTile
import io.livekit.android.renderer.TextureViewRenderer
import java.util.Locale
import kotlin.math.roundToInt
import livekit.org.webrtc.RendererCommon

@OptIn(ExperimentalMaterial3Api::class)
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
    @Suppress("UNUSED_PARAMETER") spaceMuteLabel: String,
    @Suppress("UNUSED_PARAMETER") spaceDeafenLabel: String,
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
    var expandedCardTileId by remember { mutableStateOf<String?>(null) }
    var isLandscapeForced by remember { mutableStateOf(false) }
    var showFullscreenControls by remember { mutableStateOf(true) }
    var fullscreenFillMode by remember { mutableStateOf(false) }
    var showLocalPipPreview by remember { mutableStateOf(true) }
    var showFullscreenVolumeBar by remember(fullscreenTileId) { mutableStateOf(false) }
    var pointerModeEnabled by remember(fullscreenTileId) { mutableStateOf(false) }
    var dragAimOffset by remember(fullscreenTileId) { mutableStateOf<Offset?>(null) }
    var fullscreenVideoSize by remember(fullscreenTileId) { mutableStateOf(IntSize.Zero) }
    var selectedParticipantId by remember { mutableStateOf<String?>(null) }
    var moveTargetParticipant by remember { mutableStateOf<VoiceParticipantUi?>(null) }
    var showAudioDialog by remember { mutableStateOf(false) }
    var showOutputRouteSheet by remember { mutableStateOf(false) }
    var showScreenShareQualitySheet by remember { mutableStateOf(false) }
    var showP2PDialog by remember { mutableStateOf(false) }
    var showStatusDialog by remember { mutableStateOf(false) }
    var statusDraft by remember { mutableStateOf("") }
    var lastProbeSentCount by remember { mutableStateOf<Int?>(null) }
    var showChatOverlay by remember { mutableStateOf(false) }
    var showActivitiesOverlay by remember { mutableStateOf(false) }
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

    if (showActivitiesOverlay) {
        val localParticipant = state.participants.firstOrNull { it.isLocal }
        CallActivitiesOverlay(
            voiceEngine = voiceEngine,
            myUserId = localParticipant?.userId?.takeIf { it.isNotBlank() } ?: "local",
            myDisplayName = localParticipant?.username?.takeIf { it.isNotBlank() } ?: "Jogador",
            onClose = { showActivitiesOverlay = false },
        )
        return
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

    LaunchedEffect(fullscreenTile != null) {
        if (fullscreenTile != null) {
            showFullscreenControls = true
            fullscreenFillMode = false
            showLocalPipPreview = true
            showFullscreenVolumeBar = false
        }
    }

    DisposableEffect(fullscreenTile != null) {
        onDispose {
            activity?.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            isLandscapeForced = false
        }
    }

    if (showOutputRouteSheet) {
        AudioOutputRouteSheet(
            currentRoute = state.outputRoute,
            isWiredHeadsetConnected = state.isWiredHeadsetConnected,
            isBluetoothConnected = state.isBluetoothConnected,
            onSelectRoute = { route ->
                voiceEngine.setOutputRoute(route)
                showOutputRouteSheet = false
            },
            onDismiss = { showOutputRouteSheet = false },
        )
    }

    if (showScreenShareQualitySheet) {
        ScreenShareQualitySheet(
            currentResolution = state.userPrefs.screenShareResolution,
            currentFps = state.userPrefs.screenShareFps,
            currentBitrateKbps = state.userPrefs.screenShareBitrateKbps,
            limits = state.streamingLimits,
            onStartShare = { res, fps, bitrateKbps ->
                voiceEngine.updateUserAudioPreferences {
                    it.copy(
                        screenShareResolution = res,
                        screenShareFps = fps,
                        screenShareBitrateKbps = bitrateKbps,
                    )
                }
                showScreenShareQualitySheet = false
                val mgr = context.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
                screenCaptureLauncher.launch(mgr.createScreenCaptureIntent())
            },
            onDismiss = { showScreenShareQualitySheet = false },
        )
    }

    if (fullscreenTile != null) {
        val density = LocalDensity.current
        val fingerOffsetPx = with(density) { 64.dp.toPx() }
        val halfReticlePx = with(density) { 18.dp.toPx() }.roundToInt()
        val activeFullscreenPointers = state.streamPointers.filter { it.streamIdentity == fullscreenTile.id }
        val currentScalingType = if (fullscreenFillMode) {
            RendererCommon.ScalingType.SCALE_ASPECT_FILL
        } else {
            RendererCommon.ScalingType.SCALE_ASPECT_FIT
        }
        var zoomScale by remember(fullscreenTile.id) { mutableFloatStateOf(1f) }
        var panOffset by remember(fullscreenTile.id) { mutableStateOf(Offset.Zero) }

        val otherTiles = state.videoTiles.filter { it.id != fullscreenTile.id }
        val pipTile = if (!fullscreenTile.isLocal) {
            otherTiles.firstOrNull { it.isLocal && !it.isScreenShare }
                ?: otherTiles.firstOrNull { it.isLocal }
                ?: otherTiles.firstOrNull()
        } else {
            otherTiles.firstOrNull { !it.isLocal && !it.isScreenShare }
                ?: otherTiles.firstOrNull { !it.isLocal }
                ?: otherTiles.firstOrNull()
        }
        val exitFullscreen: () -> Unit = {
            pointerModeEnabled = false
            dragAimOffset = null
            zoomScale = 1f
            panOffset = Offset.Zero
            fullscreenTileId = null
            activity?.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            isLandscapeForced = false
        }

        BackHandler(enabled = true) {
            exitFullscreen()
        }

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
                    .clipToBounds()
                    .onSizeChanged { fullscreenVideoSize = it }
                    .pointerInput(fullscreenTile.id, pointerModeEnabled) {
                        if (!pointerModeEnabled) {
                            detectTapGestures(
                                onTap = {
                                    showFullscreenControls = !showFullscreenControls
                                },
                                onDoubleTap = {
                                    if (zoomScale > 1.05f) {
                                        zoomScale = 1f
                                        panOffset = Offset.Zero
                                    } else {
                                        zoomScale = 2.2f
                                        panOffset = Offset.Zero
                                    }
                                },
                            )
                        }
                    }
                    .pointerInput(fullscreenTile.id, pointerModeEnabled) {
                        if (!pointerModeEnabled) {
                            detectTransformGestures { _, pan, zoom, _ ->
                                val nextScale = (zoomScale * zoom).coerceIn(1f, 5f)
                                val w = fullscreenVideoSize.width.toFloat()
                                val h = fullscreenVideoSize.height.toFloat()
                                val maxX = ((w * (nextScale - 1f)) / 2f).coerceAtLeast(0f)
                                val maxY = ((h * (nextScale - 1f)) / 2f).coerceAtLeast(0f)
                                zoomScale = nextScale
                                panOffset = if (nextScale <= 1.02f) {
                                    Offset.Zero
                                } else {
                                    Offset(
                                        x = (panOffset.x + pan.x).coerceIn(-maxX, maxX),
                                        y = (panOffset.y + pan.y).coerceIn(-maxY, maxY),
                                    )
                                }
                            }
                        }
                    },
            ) {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .graphicsLayer(
                            scaleX = zoomScale,
                            scaleY = zoomScale,
                            translationX = panOffset.x,
                            translationY = panOffset.y,
                        ),
                ) {
                    key(fullscreenTile.id) {
                        LiveKitVideoBox(
                            tile = fullscreenTile,
                            voiceEngine = voiceEngine,
                            scalingType = currentScalingType,
                            modifier = Modifier.fillMaxSize(),
                        )
                    }
                    StreamPointersOverlay(
                        pointers = activeFullscreenPointers,
                        modifier = Modifier.fillMaxSize(),
                    )
                }

                if (zoomScale > 1.05f && !pointerModeEnabled) {
                    Surface(
                        onClick = {
                            zoomScale = 1f
                            panOffset = Offset.Zero
                        },
                        shape = RoundedCornerShape(16.dp),
                        color = Color.Black.copy(alpha = 0.68f),
                        border = BorderStroke(1.dp, colors.accentPrimary.copy(alpha = 0.6f)),
                        modifier = Modifier
                            .align(Alignment.TopCenter)
                            .padding(top = if (showFullscreenControls) 72.dp else 14.dp),
                    ) {
                        Text(
                            text = "${String.format(Locale.US, "%.1fx", zoomScale)} · Toque 2x p/ resetar",
                            color = Color.White,
                            style = MaterialTheme.typography.labelSmall,
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
                        )
                    }
                }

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
                                    .padding(bottom = if (showFullscreenControls) 128.dp else 22.dp),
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

            // Barra superior no Fullscreen (visível quando showFullscreenControls == true)
            if (showFullscreenControls) {
                Row(
                    modifier = Modifier
                        .align(Alignment.TopCenter)
                        .fillMaxWidth()
                        .background(
                            Brush.verticalGradient(
                                colors = listOf(Color.Black.copy(alpha = 0.78f), Color.Transparent),
                            ),
                        )
                        .padding(horizontal = 10.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.weight(1f),
                    ) {
                        IconButton(
                            onClick = exitFullscreen,
                            modifier = Modifier
                                .clip(CircleShape)
                                .background(Color.Black.copy(alpha = 0.5f)),
                        ) {
                            Icon(
                                imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                                contentDescription = "Minimizar vídeo",
                                tint = Color.White,
                            )
                        }
                        Spacer(Modifier.width(10.dp))
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = if (fullscreenTile.isLocal) "Você" else fullscreenTile.participantName,
                                style = MaterialTheme.typography.titleSmall,
                                color = Color.White,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            Text(
                                text = if (fullscreenTile.isScreenShare) "Tela" else "Câmera",
                                style = MaterialTheme.typography.labelSmall,
                                color = Color.White.copy(alpha = 0.75f),
                                maxLines = 1,
                            )
                        }
                    }

                    Row(
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        if (!fullscreenTile.isLocal && fullscreenTile.isScreenShare) {
                            IconButton(
                                onClick = { showFullscreenVolumeBar = !showFullscreenVolumeBar },
                                modifier = Modifier
                                    .clip(CircleShape)
                                    .background(
                                        if (showFullscreenVolumeBar) colors.accentPrimary.copy(alpha = 0.75f) else Color.Black.copy(alpha = 0.55f),
                                    ),
                            ) {
                                Icon(
                                    imageVector = Icons.Default.VolumeUp,
                                    contentDescription = "Volume da transmissão",
                                    tint = Color.White,
                                )
                            }
                        }
                        if (!fullscreenTile.isLocal) {
                            IconButton(
                                onClick = {
                                    val targetId = fullscreenTile.id
                                    exitFullscreen()
                                    voiceEngine.unwatchStream(targetId)
                                },
                                modifier = Modifier
                                    .clip(CircleShape)
                                    .background(colors.accentPeach.copy(alpha = 0.35f)),
                            ) {
                                Icon(
                                    imageVector = Icons.Default.VisibilityOff,
                                    contentDescription = "Parar de assistir",
                                    tint = colors.accentPeach,
                                )
                            }
                        }
                        if (fullscreenTile.isScreenShare) {
                            Surface(
                                onClick = {
                                    pointerModeEnabled = !pointerModeEnabled
                                    if (!pointerModeEnabled) {
                                        dragAimOffset = null
                                    } else {
                                        zoomScale = 1f
                                        panOffset = Offset.Zero
                                    }
                                },
                                shape = RoundedCornerShape(20.dp),
                                color = if (pointerModeEnabled) colors.accentPrimary else Color.Black.copy(alpha = 0.6f),
                            ) {
                                Row(
                                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                                ) {
                                    Icon(
                                        imageVector = Icons.Default.MyLocation,
                                        contentDescription = null,
                                        tint = Color.White,
                                        modifier = Modifier.size(15.dp),
                                    )
                                    Text(
                                        text = if (pointerModeEnabled) "Apontando" else "Apontar",
                                        color = Color.White,
                                        style = MaterialTheme.typography.labelMedium,
                                    )
                                }
                            }
                        }
                        if (pipTile != null && !showLocalPipPreview) {
                            IconButton(
                                onClick = { showLocalPipPreview = true },
                                modifier = Modifier
                                    .clip(CircleShape)
                                    .background(Color.Black.copy(alpha = 0.55f)),
                            ) {
                                Icon(
                                    imageVector = Icons.Default.PictureInPictureAlt,
                                    contentDescription = "Mostrar prévia",
                                    tint = Color.White,
                                )
                            }
                        }
                        IconButton(
                            onClick = { fullscreenFillMode = !fullscreenFillMode },
                            modifier = Modifier
                                .clip(CircleShape)
                                .background(
                                    if (fullscreenFillMode) colors.accentPrimary.copy(alpha = 0.75f) else Color.Black.copy(alpha = 0.55f),
                                ),
                        ) {
                            Icon(
                                imageVector = if (fullscreenFillMode) Icons.Default.AspectRatio else Icons.Default.ZoomOutMap,
                                contentDescription = if (fullscreenFillMode) "Ajustar vídeo" else "Preencher tela",
                                tint = Color.White,
                            )
                        }
                        IconButton(
                            onClick = {
                                isLandscapeForced = !isLandscapeForced
                                activity?.requestedOrientation = if (isLandscapeForced) {
                                    ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                                } else {
                                    ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
                                }
                            },
                            modifier = Modifier
                                .clip(CircleShape)
                                .background(Color.Black.copy(alpha = 0.55f)),
                        ) {
                            Icon(
                                imageVector = Icons.Default.ScreenRotation,
                                contentDescription = "Rotacionar tela",
                                tint = Color.White,
                            )
                        }
                    }
                }
            }

            if (showFullscreenControls && showFullscreenVolumeBar && !fullscreenTile.isLocal && fullscreenTile.isScreenShare) {
                val streamVol = state.streamVolumes[fullscreenTile.id] ?: 1.0f
                Surface(
                    shape = RoundedCornerShape(16.dp),
                    color = Color.Black.copy(alpha = 0.78f),
                    border = BorderStroke(1.dp, Color.White.copy(alpha = 0.16f)),
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .fillMaxWidth()
                        .padding(start = 16.dp, end = 16.dp, bottom = 112.dp),
                ) {
                    Column(modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp)) {
                        Text(
                            text = "Volume da transmissão: ${(streamVol * 100).toInt()}%",
                            style = MaterialTheme.typography.labelMedium,
                            color = Color.White,
                        )
                        AetherPurpleSlider(
                            value = streamVol,
                            onValueChange = { voiceEngine.setStreamVolume(fullscreenTile.id, it) },
                            valueRange = 0f..2f,
                        )
                    }
                }
            }

            // Pop-up flutuante estilo WhatsApp (inverte ao clicar!)
            if (pipTile != null && showLocalPipPreview) {
                Surface(
                    shape = RoundedCornerShape(14.dp),
                    color = Color.Black,
                    border = BorderStroke(1.5.dp, Color.White.copy(alpha = 0.75f)),
                    shadowElevation = 8.dp,
                    modifier = Modifier
                        .align(Alignment.BottomEnd)
                        .padding(
                            end = 14.dp,
                            bottom = if (showFullscreenControls) 122.dp else 20.dp,
                        )
                        .width(112.dp)
                        .height(158.dp)
                        .clickable {
                            pointerModeEnabled = false
                            dragAimOffset = null
                            fullscreenTileId = pipTile.id
                        },
                ) {
                    Box(modifier = Modifier.fillMaxSize()) {
                        key(pipTile.id) {
                            LiveKitVideoBox(
                                tile = pipTile,
                                voiceEngine = voiceEngine,
                                scalingType = RendererCommon.ScalingType.SCALE_ASPECT_FIT,
                                modifier = Modifier.fillMaxSize(),
                            )
                        }
                        Box(
                            modifier = Modifier
                                .align(Alignment.TopEnd)
                                .padding(4.dp)
                                .size(22.dp)
                                .clip(CircleShape)
                                .background(Color.Black.copy(alpha = 0.65f))
                                .clickable { showLocalPipPreview = false },
                            contentAlignment = Alignment.Center,
                        ) {
                            Icon(
                                imageVector = Icons.Default.Close,
                                contentDescription = "Ocultar prévia",
                                tint = Color.White,
                                modifier = Modifier.size(14.dp),
                            )
                        }
                        Surface(
                            color = Color.Black.copy(alpha = 0.62f),
                            shape = RoundedCornerShape(6.dp),
                            modifier = Modifier
                                .align(Alignment.BottomStart)
                                .padding(5.dp),
                        ) {
                            Text(
                                text = if (pipTile.isLocal) "Você" else pipTile.participantName,
                                color = Color.White,
                                style = MaterialTheme.typography.labelSmall,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.padding(horizontal = 5.dp, vertical = 2.dp),
                            )
                        }
                    }
                }
            }

            // Dock inferior completo no Fullscreen (quando showFullscreenControls == true)
            if (showFullscreenControls) {
                val fsSpeakerIcon = when (state.outputRoute) {
                    AudioOutputRoute.SPEAKER -> Icons.Default.VolumeUp
                    AudioOutputRoute.BLUETOOTH -> Icons.Default.BluetoothAudio
                    AudioOutputRoute.WIRED_HEADSET -> Icons.Default.Headset
                    AudioOutputRoute.EARPIECE -> Icons.Default.PhoneInTalk
                }
                val fsSpeakerLabel = when (state.outputRoute) {
                    AudioOutputRoute.SPEAKER -> "Viva-voz"
                    AudioOutputRoute.BLUETOOTH -> "Bluetooth"
                    AudioOutputRoute.WIRED_HEADSET -> "Fone fio"
                    AudioOutputRoute.EARPIECE -> "Ouvido"
                }
                val fsSpeakerTint = when (state.outputRoute) {
                    AudioOutputRoute.SPEAKER -> colors.accentPrimary
                    AudioOutputRoute.BLUETOOTH -> colors.accentSky
                    AudioOutputRoute.WIRED_HEADSET -> colors.accentMint
                    else -> Color.White
                }
                val fsSpeakerBg = when (state.outputRoute) {
                    AudioOutputRoute.SPEAKER -> colors.accentPrimary.copy(alpha = 0.28f)
                    AudioOutputRoute.BLUETOOTH -> colors.accentSky.copy(alpha = 0.24f)
                    AudioOutputRoute.WIRED_HEADSET -> colors.accentMint.copy(alpha = 0.22f)
                    else -> Color.White.copy(alpha = 0.14f)
                }

                Surface(
                    shape = RoundedCornerShape(22.dp),
                    color = Color.Black.copy(alpha = 0.72f),
                    border = BorderStroke(1.dp, Color.White.copy(alpha = 0.14f)),
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .fillMaxWidth()
                        .padding(horizontal = 12.dp, vertical = 12.dp),
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 6.dp, vertical = 10.dp),
                        horizontalArrangement = Arrangement.SpaceEvenly,
                        verticalAlignment = Alignment.Top,
                    ) {
                        DockControlButton(
                            icon = if (state.isMuted) Icons.Default.MicOff else Icons.Default.Mic,
                            label = if (state.isMuted) "Mudo" else "Mic",
                            tint = if (state.isMuted) colors.accentPeach else colors.accentMint,
                            bg = if (state.isMuted) colors.accentPeach.copy(alpha = 0.24f) else Color.White.copy(alpha = 0.14f),
                            labelColor = if (state.isMuted) colors.accentPeach else Color.White,
                            onClick = { voiceEngine.toggleMute() },
                        )
                        DockControlButton(
                            icon = fsSpeakerIcon,
                            label = fsSpeakerLabel,
                            tint = fsSpeakerTint,
                            bg = fsSpeakerBg,
                            labelColor = when (state.outputRoute) {
                                AudioOutputRoute.SPEAKER -> colors.accentPrimary
                                AudioOutputRoute.BLUETOOTH -> colors.accentSky
                                AudioOutputRoute.WIRED_HEADSET -> colors.accentMint
                                else -> Color.White
                            },
                            onClick = { showOutputRouteSheet = true },
                        )
                        DockControlButton(
                            icon = if (state.isCameraOn) Icons.Default.Videocam else Icons.Default.VideocamOff,
                            label = "Câmera",
                            tint = if (state.isCameraOn) colors.accentMint else Color.White,
                            bg = if (state.isCameraOn) colors.accentMint.copy(alpha = 0.24f) else Color.White.copy(alpha = 0.14f),
                            labelColor = if (state.isCameraOn) colors.accentMint else Color.White,
                            onClick = { voiceEngine.toggleCamera() },
                        )
                        if (state.isCameraOn) {
                            DockControlButton(
                                icon = Icons.Default.Cameraswitch,
                                label = "Virar câm.",
                                tint = colors.accentSky,
                                bg = colors.accentSky.copy(alpha = 0.22f),
                                labelColor = Color.White,
                                onClick = { voiceEngine.switchCamera() },
                            )
                        } else {
                            DockControlButton(
                                icon = if (state.isScreenSharing) Icons.Default.StopScreenShare else Icons.Default.ScreenShare,
                                label = "Tela",
                                tint = if (state.isScreenSharing) colors.accentSky else Color.White,
                                bg = if (state.isScreenSharing) colors.accentSky.copy(alpha = 0.24f) else Color.White.copy(alpha = 0.14f),
                                labelColor = if (state.isScreenSharing) colors.accentSky else Color.White,
                                onClick = {
                                    if (state.isScreenSharing) {
                                        voiceEngine.stopScreenShare()
                                    } else {
                                        showScreenShareQualitySheet = true
                                    }
                                },
                            )
                        }
                        DockControlButton(
                            icon = Icons.Default.CallEnd,
                            label = "Desligar",
                            tint = Color.White,
                            bg = Color(0xFFD94A5A),
                            labelColor = colors.accentPeach,
                            onClick = {
                                exitFullscreen()
                                voiceEngine.leaveChannel()
                                safeBack()
                            },
                        )
                    }
                }
            }
        }
        return
    }

    // Modo Leigo: interface dedicada, acessível e intuitiva para chamadas diretas e canais de voz
    if (state.userPrefs.easyModeEnabled) {
        EasyModeDmCallScreen(
            state = state,
            voiceEngine = voiceEngine,
            screenShareBadge = screenShareBadge,
            onBack = safeBack,
            onOpenFullscreen = { tileId -> fullscreenTileId = tileId },
            onOpenOutputSelector = { showOutputRouteSheet = true },
            onToggleScreenShare = {
                if (state.isScreenSharing) {
                    voiceEngine.stopScreenShare()
                } else {
                    showScreenShareQualitySheet = true
                }
            },
            onHangUp = {
                voiceEngine.leaveChannel()
                safeBack()
            },
        )
        return
    }

    // Sheet M3 de opções do participante + streams + soundboard mute + Moderação de Voz completa
    val selectedParticipant = selectedParticipantId?.let { targetId ->
        state.participants.firstOrNull { it.userId == targetId && !it.isLocal }
    }
    if (selectedParticipant != null) {
        val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
        val currentVol = state.participantVolumes[selectedParticipant.userId] ?: 1.0f
        val isLocallyMuted = state.localMutedUsers.contains(selectedParticipant.userId)
        val isSoundboardMuted = state.mutedSoundboardUserIds.contains(selectedParticipant.userId)
        val participantStreams = state.availableRemoteStreams.filter { it.userId == selectedParticipant.userId }
        val allowMuteMod = state.spaceId != null && (state.canSpaceMute || canModerateVoice)
        val allowDeafenMod = state.spaceId != null && (state.canSpaceDeafen || canModerateVoice)
        val allowMoveMod = state.spaceId != null && (state.canMoveMembers || canModerateVoice)
        val allowDisconnectMod = state.spaceId != null && (state.canDisconnectMembers || canModerateVoice)
        val hasAnyModPermission = allowMuteMod || allowDeafenMod || allowMoveMod || allowDisconnectMod

        ModalBottomSheet(
            onDismissRequest = { selectedParticipantId = null },
            sheetState = sheetState,
            containerColor = colors.bgChannel,
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .navigationBarsPadding()
                    .padding(horizontal = 20.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = selectedParticipant.username,
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.SemiBold,
                            color = colors.textPrimary,
                        )
                        val statusBadges = buildList {
                            if (selectedParticipant.isSpeaking) add("Falando")
                            if (selectedParticipant.isSpaceMuted) add("Mutado no Grupo")
                            if (selectedParticipant.isSpaceDeafened) add("Ensurdecido no Grupo")
                            if (selectedParticipant.hasScreenShare) add("Compartilhando tela")
                            if (selectedParticipant.hasCamera) add("Câmera ligada")
                        }
                        if (statusBadges.isNotEmpty()) {
                            Text(
                                text = statusBadges.joinToString(" · "),
                                style = MaterialTheme.typography.labelSmall,
                                color = colors.textSecondary,
                            )
                        }
                    }
                    TextButton(onClick = { selectedParticipantId = null }) {
                        Text("Fechar", color = colors.accentPrimary)
                    }
                }

                // Volume individual
                Column {
                    Text(
                        text = "$userVolumeLabel: ${(currentVol * 100).toInt()}%",
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.textSecondary,
                    )
                    AetherPurpleSlider(
                        value = currentVol,
                        onValueChange = { v -> voiceEngine.setParticipantVolume(selectedParticipant.userId, v) },
                        valueRange = 0f..2f,
                    )
                }

                // Mutar localmente
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text(localMuteLabel, color = colors.textPrimary)
                    Switch(
                        checked = isLocallyMuted,
                        onCheckedChange = { voiceEngine.toggleLocalMuteParticipant(selectedParticipant.userId) },
                    )
                }

                // Silenciar soundboard deste usuário
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Column(modifier = Modifier.weight(1f).padding(end = 12.dp)) {
                        Text("Silenciar soundboard deste usuário", color = colors.textPrimary)
                        Text(
                            text = "Ignora sons disparados por ${selectedParticipant.username} na chamada",
                            style = MaterialTheme.typography.labelSmall,
                            color = colors.textTertiary,
                        )
                    }
                    Switch(
                        checked = isSoundboardMuted,
                        onCheckedChange = { voiceEngine.toggleMuteSoundboardForUser(selectedParticipant.userId) },
                    )
                }

                // Streams deste participante (opt-in / parar de assistir / volume da transmissão)
                if (participantStreams.isNotEmpty()) {
                    HorizontalDivider(color = colors.borderSoft)
                    Text(
                        text = "Transmissões de ${selectedParticipant.username}",
                        style = MaterialTheme.typography.labelLarge,
                        color = colors.textSecondary,
                    )
                    participantStreams.forEach { stream ->
                        val streamKindLabel = if (stream.isScreenShare) "tela" else "câmera"
                        Surface(
                            shape = RoundedCornerShape(12.dp),
                            color = colors.bgElevated,
                            border = BorderStroke(1.dp, colors.borderSoft),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Column(
                                modifier = Modifier.padding(12.dp),
                                verticalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                ) {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                                    ) {
                                        Icon(
                                            imageVector = if (stream.isScreenShare) Icons.Default.ScreenShare else Icons.Default.Videocam,
                                            contentDescription = null,
                                            tint = if (stream.isWatched) colors.accentMint else colors.textSecondary,
                                            modifier = Modifier.size(18.dp),
                                        )
                                        Text(
                                            text = if (stream.isScreenShare) "Tela compartilhada" else "Câmera",
                                            color = colors.textPrimary,
                                            style = MaterialTheme.typography.bodyMedium,
                                        )
                                    }
                                    OutlinedButton(
                                        onClick = { voiceEngine.toggleWatchStream(stream.key) },
                                    ) {
                                        Text(
                                            text = if (stream.isWatched) "Parar de assistir" else "Assistir $streamKindLabel",
                                            color = if (stream.isWatched) colors.accentPeach else colors.accentMint,
                                        )
                                    }
                                }
                                if (stream.isWatched && stream.isScreenShare) {
                                    val sVol = state.streamVolumes[stream.key] ?: 1.0f
                                    Text(
                                        text = "Volume da transmissão: ${(sVol * 100).toInt()}%",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = colors.textSecondary,
                                    )
                                    AetherPurpleSlider(
                                        value = sVol,
                                        onValueChange = { voiceEngine.setStreamVolume(stream.key, it) },
                                        valueRange = 0f..2f,
                                    )
                                }
                            }
                        }
                    }
                }

                // Menu completo de Moderação de Voz
                if (hasAnyModPermission) {
                    HorizontalDivider(color = colors.borderSoft)
                    Text(
                        text = "Moderação de Voz no Grupo",
                        style = MaterialTheme.typography.labelLarge,
                        color = colors.accentAmber,
                    )
                    if (allowMuteMod) {
                        val isTargetMutedInSpace = selectedParticipant.isSpaceMuted
                        OutlinedButton(
                            onClick = {
                                voiceEngine.moderateSpaceMute(selectedParticipant.userId, !isTargetMutedInSpace)
                                selectedParticipantId = null
                            },
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Icon(
                                imageVector = if (isTargetMutedInSpace) Icons.Default.Mic else Icons.Default.MicOff,
                                contentDescription = null,
                                tint = if (isTargetMutedInSpace) colors.accentMint else colors.accentAmber,
                                modifier = Modifier.size(18.dp),
                            )
                            Spacer(Modifier.width(8.dp))
                            Text(
                                text = if (isTargetMutedInSpace) "Desmutar no Grupo" else "Mutar no Grupo",
                                color = if (isTargetMutedInSpace) colors.accentMint else colors.accentAmber,
                            )
                        }
                    }
                    if (allowDeafenMod) {
                        val isTargetDeafenedInSpace = selectedParticipant.isSpaceDeafened
                        OutlinedButton(
                            onClick = {
                                voiceEngine.moderateSpaceDeafen(selectedParticipant.userId, !isTargetDeafenedInSpace)
                                selectedParticipantId = null
                            },
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Icon(
                                imageVector = if (isTargetDeafenedInSpace) Icons.Default.Headset else Icons.Default.HeadsetOff,
                                contentDescription = null,
                                tint = if (isTargetDeafenedInSpace) colors.accentMint else colors.accentAmber,
                                modifier = Modifier.size(18.dp),
                            )
                            Spacer(Modifier.width(8.dp))
                            Text(
                                text = if (isTargetDeafenedInSpace) "Desensurdecer no Grupo" else "Ensurdecer no Grupo",
                                color = if (isTargetDeafenedInSpace) colors.accentMint else colors.accentAmber,
                            )
                        }
                    }
                    if (allowMoveMod) {
                        val otherVoiceChannels = state.spaceVoiceChannels.filter { it.id != state.channelId }
                        OutlinedButton(
                            onClick = {
                                val target = selectedParticipant
                                selectedParticipantId = null
                                moveTargetParticipant = target
                            },
                            enabled = otherVoiceChannels.isNotEmpty(),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Icon(
                                imageVector = Icons.Default.SwapHoriz,
                                contentDescription = null,
                                tint = if (otherVoiceChannels.isNotEmpty()) colors.accentSky else colors.textTertiary,
                                modifier = Modifier.size(18.dp),
                            )
                            Spacer(Modifier.width(8.dp))
                            Text(
                                text = if (otherVoiceChannels.isNotEmpty()) {
                                    "Mover para outro canal de voz"
                                } else {
                                    "Sem outros canais de voz no Grupo"
                                },
                                color = if (otherVoiceChannels.isNotEmpty()) colors.accentSky else colors.textTertiary,
                            )
                        }
                    }
                    if (allowDisconnectMod) {
                        OutlinedButton(
                            onClick = {
                                voiceEngine.moderateDisconnect(selectedParticipant.userId)
                                selectedParticipantId = null
                            },
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Icon(
                                imageVector = Icons.Default.CallEnd,
                                contentDescription = null,
                                tint = colors.accentPeach,
                                modifier = Modifier.size(18.dp),
                            )
                            Spacer(Modifier.width(8.dp))
                            Text(disconnectUserLabel, color = colors.accentPeach)
                        }
                    }
                }

                Spacer(Modifier.height(10.dp))
            }
        }
    }

    // Sheet M3: Mover participante para outro canal de voz do Grupo
    val participantToMove = moveTargetParticipant
    if (participantToMove != null) {
        val moveSheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
        val targetChannels = state.spaceVoiceChannels.filter { it.id != state.channelId }
        ModalBottomSheet(
            onDismissRequest = { moveTargetParticipant = null },
            sheetState = moveSheetState,
            containerColor = colors.bgChannel,
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .navigationBarsPadding()
                    .padding(horizontal = 20.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Text(
                    text = "Mover ${participantToMove.username} para...",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = colors.textPrimary,
                )
                if (targetChannels.isEmpty()) {
                    Text(
                        text = "Nenhum outro canal de voz disponível neste Grupo.",
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.textSecondary,
                    )
                } else {
                    targetChannels.forEach { ch ->
                        val catName = ch.categoryName
                        Surface(
                            onClick = {
                                voiceEngine.moderateMoveMember(participantToMove.userId, ch.id)
                                moveTargetParticipant = null
                            },
                            shape = RoundedCornerShape(12.dp),
                            color = colors.bgElevated,
                            border = BorderStroke(1.dp, colors.borderSoft),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 14.dp, vertical = 12.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween,
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    ) {
                                        Icon(
                                            imageVector = Icons.Default.VolumeUp,
                                            contentDescription = null,
                                            tint = colors.accentSky,
                                            modifier = Modifier.size(16.dp),
                                        )
                                        Text(
                                            text = ch.name,
                                            style = MaterialTheme.typography.bodyMedium,
                                            fontWeight = FontWeight.Medium,
                                            color = colors.textPrimary,
                                        )
                                    }
                                    if (!catName.isNullOrBlank()) {
                                        Text(
                                            text = catName,
                                            style = MaterialTheme.typography.labelSmall,
                                            color = colors.textTertiary,
                                        )
                                    }
                                }
                                Text(
                                    text = "${ch.participantCount} na call",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = colors.accentSky,
                                )
                            }
                        }
                    }
                }
                Spacer(Modifier.height(10.dp))
            }
        }
    }

    // Modal rápido de Opus, Gate VAD & Telemetria WebRTC real acessível pelo ícone 🎛️ no topo
    if (showAudioDialog) {
        val pingMs = state.telemetry.pingMs ?: state.instanceRttMs
        val jitterMs = state.telemetry.jitterMs
        val lossPct = state.telemetry.packetLossPercent
        val txKbps = state.telemetry.sendBitrateKbps ?: 0
        val rxKbps = state.telemetry.recvBitrateKbps ?: 0

        AlertDialog(
            onDismissRequest = { showAudioDialog = false },
            containerColor = colors.bgChannel,
            title = { Text(opusTitle, color = colors.textPrimary) },
            text = {
                Column(
                    modifier = Modifier.verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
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
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        FilterChip(
                            selected = state.userPrefs.transmissionMode == TransmissionMode.VOICE_ACTIVITY,
                            onClick = {
                                voiceEngine.updateUserAudioPreferences { it.copy(transmissionMode = TransmissionMode.VOICE_ACTIVITY) }
                            },
                            label = { Text("VAD") },
                        )
                        FilterChip(
                            selected = state.userPrefs.transmissionMode == TransmissionMode.PUSH_TO_TALK,
                            onClick = {
                                voiceEngine.updateUserAudioPreferences { it.copy(transmissionMode = TransmissionMode.PUSH_TO_TALK) }
                            },
                            label = { Text("PTT") },
                        )
                    }
                    if (state.userPrefs.transmissionMode == TransmissionMode.VOICE_ACTIVITY) {
                        val vadVal = state.userPrefs.vadThreshold.coerceIn(0.0f, 0.8f)
                        val isAutoVad = vadVal <= 0.005f
                        val vadPct = (vadVal * 100f).toInt()
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                text = if (isAutoVad) "Gate VAD (Automático)" else "Gate VAD ($vadPct%)",
                                style = MaterialTheme.typography.bodySmall,
                                color = colors.textSecondary,
                            )
                            Text(
                                text = when {
                                    isAutoVad -> "AUTO"
                                    state.isVadGateOpen -> "ABERTO"
                                    else -> "FECHADO"
                                },
                                style = MaterialTheme.typography.labelSmall,
                                fontWeight = FontWeight.Bold,
                                color = if (isAutoVad || state.isVadGateOpen) colors.accentMint else colors.textTertiary,
                            )
                        }
                        AetherPurpleSlider(
                            value = vadVal,
                            onValueChange = { v ->
                                val snapped = if (v < 0.01f) 0.0f else v
                                voiceEngine.updateUserAudioPreferences { it.copy(vadThreshold = snapped) }
                            },
                            valueRange = 0.0f..0.8f,
                        )
                    }
                    Text(
                        text = "Filtro de ruído",
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.textSecondary,
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        FilterChip(
                            selected = state.userPrefs.noiseSuppressionMode == NoiseSuppressionMode.OFF,
                            onClick = {
                                voiceEngine.updateUserAudioPreferences {
                                    it.copy(
                                        noiseSuppressionMode = NoiseSuppressionMode.OFF,
                                        noiseSuppression = false,
                                    )
                                }
                            },
                            label = { Text("Desativado") },
                        )
                        FilterChip(
                            selected = state.userPrefs.noiseSuppressionMode == NoiseSuppressionMode.STANDARD,
                            onClick = {
                                voiceEngine.updateUserAudioPreferences {
                                    it.copy(
                                        noiseSuppressionMode = NoiseSuppressionMode.STANDARD,
                                        noiseSuppression = true,
                                    )
                                }
                            },
                            label = { Text("Padrão") },
                        )
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        FilterChip(
                            selected = state.userPrefs.noiseSuppressionMode == NoiseSuppressionMode.RNNOISE,
                            onClick = {
                                voiceEngine.updateUserAudioPreferences {
                                    it.copy(
                                        noiseSuppressionMode = NoiseSuppressionMode.RNNOISE,
                                        noiseSuppression = true,
                                    )
                                }
                            },
                            label = { Text("RNNoise") },
                        )
                        FilterChip(
                            selected = state.userPrefs.noiseSuppressionMode == NoiseSuppressionMode.HYBRID,
                            onClick = {
                                voiceEngine.updateUserAudioPreferences {
                                    it.copy(
                                        noiseSuppressionMode = NoiseSuppressionMode.HYBRID,
                                        noiseSuppression = true,
                                    )
                                }
                            },
                            label = { Text("Híbrido") },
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
                            text = "${state.effectiveAudio.bitrateKbps} kbps (máx. ${policy.maxBitrateKbps} kbps)",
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

                    // Card de Telemetria WebRTC Real
                    Surface(
                        shape = RoundedCornerShape(12.dp),
                        color = colors.bgElevated,
                        border = BorderStroke(1.dp, colors.borderSoft),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Column(
                            modifier = Modifier.padding(12.dp),
                            verticalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            Text(
                                text = telemetryTitle,
                                style = MaterialTheme.typography.labelLarge,
                                color = colors.accentPrimary,
                            )
                            Text(
                                text = "Codec: ${state.telemetry.codec ?: "opus"} · ${state.telemetry.channelsMode.name} · ${state.effectiveAudio.mode.name}",
                                style = MaterialTheme.typography.bodySmall,
                                color = colors.textPrimary,
                            )
                            Text(
                                text = "ICE: ${state.iceState} · Qualidade: ${state.connectionQuality}",
                                style = MaterialTheme.typography.bodySmall,
                                color = colors.textSecondary,
                            )
                            Text(
                                text = "RTT: ${pingMs?.let { "${it} ms" } ?: "—"} · " +
                                    "Jitter: ${jitterMs?.let { String.format(Locale.US, "%.1f ms", it) } ?: "—"} · " +
                                    "Perda: ${lossPct?.let { String.format(Locale.US, "%.1f%%", it) } ?: "—"}",
                                style = MaterialTheme.typography.bodySmall,
                                color = colors.accentSky,
                            )
                            Text(
                                text = "TX: $txKbps kbps · RX: $rxKbps kbps · " +
                                    "DTX: ${if (state.effectiveAudio.dtx) "ON" else "OFF"} · " +
                                    "RED: ${if (state.effectiveAudio.red) "ON" else "OFF"}",
                                style = MaterialTheme.typography.bodySmall,
                                color = colors.textSecondary,
                            )
                        }
                    }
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
        val rttLabel = (state.telemetry.pingMs ?: state.instanceRttMs)?.let { "${it} ms" } ?: "Medindo..."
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
                                text = "Latência WebRTC / Instância",
                                style = MaterialTheme.typography.bodySmall,
                                color = colors.textSecondary,
                            )
                            Text(
                                text = rttLabel,
                                style = MaterialTheme.typography.labelLarge,
                                color = if ((state.telemetry.pingMs ?: state.instanceRttMs) != null) colors.accentSky else colors.textTertiary,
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

    if (showStatusDialog && !state.isDmCall) {
        val currentTopicForDismiss = state.channelTopic
        AlertDialog(
            onDismissRequest = { showStatusDialog = false },
            containerColor = colors.bgChannel,
            title = { Text("Status da Call", color = colors.textPrimary) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = statusDraft,
                        onValueChange = { statusDraft = it.take(120) },
                        label = { Text("O que estão fazendo na call?") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Text(
                        text = "${statusDraft.length}/120",
                        style = MaterialTheme.typography.labelSmall,
                        color = colors.textTertiary,
                    )
                }
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        voiceEngine.updateVoiceChannelStatus(statusDraft)
                        showStatusDialog = false
                    },
                ) {
                    Text("Salvar", color = colors.accentPrimary)
                }
            },
            dismissButton = {
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    if (!currentTopicForDismiss.isNullOrBlank()) {
                        TextButton(
                            onClick = {
                                voiceEngine.updateVoiceChannelStatus(null)
                                showStatusDialog = false
                            },
                        ) {
                            Text("Limpar", color = colors.accentPeach)
                        }
                    }
                    TextButton(onClick = { showStatusDialog = false }) {
                        Text("Cancelar", color = colors.textSecondary)
                    }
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
                            contentDescription = "Voltar",
                            tint = colors.textPrimary,
                        )
                    }
                    Column {
                        Text(
                            text = state.channelName.ifBlank { "Voz" },
                            style = MaterialTheme.typography.titleLarge,
                            color = colors.textPrimary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Text(
                            text = if (state.isOutgoingRinging) {
                                "Chamando..."
                            } else {
                                "${state.spaceName} · Opus ${state.effectiveAudio.bitrateKbps} kbps"
                            },
                            style = MaterialTheme.typography.bodySmall,
                            color = if (state.isOutgoingRinging) colors.accentAmber else colors.textSecondary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    val p2pColor = if (state.userPrefs.p2pEnabled) colors.accentMint else colors.textTertiary
                    val rttMs = state.telemetry.pingMs ?: state.instanceRttMs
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
                    if (state.videoTiles.isNotEmpty() || state.availableRemoteStreams.isNotEmpty() || state.userPrefs.hideNonVideoParticipants) {
                        IconButton(
                            onClick = {
                                val nextHidden = !state.userPrefs.hideNonVideoParticipants
                                voiceEngine.updateUserAudioPreferences {
                                    it.copy(hideNonVideoParticipants = nextHidden)
                                }
                                Toast.makeText(
                                    context,
                                    if (nextHidden) "Ocultando participantes sem vídeo" else "Mostrando todos os participantes",
                                    Toast.LENGTH_SHORT,
                                ).show()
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

                    // Faixa secundária discreta (Ensurdecer, Trocar câmera, Soundboard, Status)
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
                        SecondaryDockChip(
                            icon = Icons.Default.SportsEsports,
                            label = "Atividades",
                            active = showActivitiesOverlay,
                            activeColor = colors.accentPrimary,
                            onClick = { showActivitiesOverlay = true },
                        )
                        if (onOpenSoundboard != null) {
                            SecondaryDockChip(
                                icon = Icons.Default.MusicNote,
                                label = "Sons",
                                active = false,
                                activeColor = colors.accentPrimary,
                                onClick = onOpenSoundboard,
                            )
                        }
                        if (!state.isDmCall) {
                            SecondaryDockChip(
                                icon = Icons.Default.EditNote,
                                label = "Status da call",
                                active = !state.channelTopic.isNullOrBlank(),
                                activeColor = colors.accentPrimary,
                                onClick = {
                                    statusDraft = state.channelTopic.orEmpty()
                                    showStatusDialog = true
                                },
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
                        AudioOutputRoute.WIRED_HEADSET -> "Fone fio"
                        AudioOutputRoute.EARPIECE -> "Ouvido"
                    }
                    val speakerTint = when (state.outputRoute) {
                        AudioOutputRoute.SPEAKER -> colors.accentPrimary
                        AudioOutputRoute.BLUETOOTH -> colors.accentSky
                        AudioOutputRoute.WIRED_HEADSET -> colors.accentMint
                        else -> colors.textPrimary
                    }
                    val speakerBg = when (state.outputRoute) {
                        AudioOutputRoute.SPEAKER -> colors.accentPrimary.copy(alpha = 0.22f)
                        AudioOutputRoute.BLUETOOTH -> colors.accentSky.copy(alpha = 0.18f)
                        AudioOutputRoute.WIRED_HEADSET -> colors.accentMint.copy(alpha = 0.18f)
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
                            labelColor = when (state.outputRoute) {
                                AudioOutputRoute.SPEAKER -> colors.accentPrimary
                                AudioOutputRoute.BLUETOOTH -> colors.accentSky
                                AudioOutputRoute.WIRED_HEADSET -> colors.accentMint
                                else -> colors.textSecondary
                            },
                            onClick = { showOutputRouteSheet = true },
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
                                    showScreenShareQualitySheet = true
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
            val errMsg = state.errorMessage
            if (!errMsg.isNullOrBlank()) {
                Text(
                    text = errMsg,
                    color = colors.accentPeach,
                    style = MaterialTheme.typography.bodySmall,
                )
            }

            val modNotice = state.moderationNotice
            if (!modNotice.isNullOrBlank()) {
                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = colors.accentAmber.copy(alpha = 0.16f),
                    border = BorderStroke(1.dp, colors.accentAmber.copy(alpha = 0.45f)),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 12.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text(
                            text = modNotice,
                            style = MaterialTheme.typography.bodySmall,
                            color = colors.accentAmber,
                            modifier = Modifier.weight(1f),
                        )
                        IconButton(
                            onClick = { voiceEngine.clearModerationNotice() },
                            modifier = Modifier.size(28.dp),
                        ) {
                            Icon(
                                imageVector = Icons.Default.Close,
                                contentDescription = "Dispensar aviso",
                                tint = colors.accentAmber,
                                modifier = Modifier.size(16.dp),
                            )
                        }
                    }
                }
            }

            if (state.isOutgoingRinging) {
                OutgoingRingingCard(
                    targetName = state.channelName.ifBlank { "contato" },
                )
            }

            // Controle de Volume da Chamada (0% – 250% com Boost) em ligações diretas
            if (state.isDmCall) {
                val dmVol = state.userPrefs.dmCallVolume.coerceIn(0f, 2.5f)
                val dmVolPct = (dmVol * 100).toInt()
                AetherSurfaceCard {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text(
                            text = "Volume da chamada · $dmVolPct%",
                            style = MaterialTheme.typography.titleSmall,
                            color = colors.textPrimary,
                        )
                        if (dmVol > 1.05f) {
                            Surface(
                                shape = RoundedCornerShape(8.dp),
                                color = colors.accentAmber.copy(alpha = 0.2f),
                                border = BorderStroke(1.dp, colors.accentAmber.copy(alpha = 0.6f)),
                            ) {
                                Text(
                                    text = "BOOST",
                                    style = MaterialTheme.typography.labelSmall,
                                    fontWeight = FontWeight.Bold,
                                    color = colors.accentAmber,
                                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
                                )
                            }
                        }
                    }
                    AetherPurpleSlider(
                        value = dmVol,
                        valueRange = 0f..2.5f,
                        onValueChange = { voiceEngine.setDmCallVolume(it) },
                    )
                }
            }

            val currentTopic = state.channelTopic?.takeIf { it.isNotBlank() }
            if (!state.isDmCall && currentTopic != null) {
                Surface(
                    onClick = {
                        statusDraft = currentTopic
                        showStatusDialog = true
                    },
                    shape = RoundedCornerShape(16.dp),
                    color = colors.accentPrimary.copy(alpha = 0.14f),
                    border = BorderStroke(1.dp, colors.accentPrimary.copy(alpha = 0.35f)),
                ) {
                    Text(
                        text = "💬 $currentTopic",
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.textPrimary,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 7.dp),
                    )
                }
            }

            // Painel opt-in de múltiplos streams remotos (câmeras e telas disponíveis)
            if (state.availableRemoteStreams.isNotEmpty()) {
                val watchedCount = state.availableRemoteStreams.count { it.isWatched }
                AetherSurfaceCard {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text(
                            text = "Transmissões na sala ($watchedCount/${state.availableRemoteStreams.size})",
                            style = MaterialTheme.typography.titleSmall,
                            color = colors.textPrimary,
                        )
                        if (watchedCount > 1) {
                            TextButton(onClick = { voiceEngine.stopWatchingAllStreams() }) {
                                Text("Parar todas", color = colors.accentPeach)
                            }
                        }
                    }
                    Spacer(Modifier.height(6.dp))
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        state.availableRemoteStreams.forEach { stream ->
                            val streamVol = state.streamVolumes[stream.key] ?: 1.0f
                            Surface(
                                shape = RoundedCornerShape(12.dp),
                                color = colors.bgElevated,
                                border = BorderStroke(
                                    width = 1.dp,
                                    color = if (stream.isWatched) colors.accentMint.copy(alpha = 0.5f) else colors.borderSoft,
                                ),
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Column(
                                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                                    verticalArrangement = Arrangement.spacedBy(6.dp),
                                ) {
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                    ) {
                                        Row(
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                                            modifier = Modifier.weight(1f),
                                        ) {
                                            Icon(
                                                imageVector = if (stream.isScreenShare) Icons.Default.ScreenShare else Icons.Default.Videocam,
                                                contentDescription = null,
                                                tint = if (stream.isWatched) colors.accentMint else colors.accentSky,
                                                modifier = Modifier.size(18.dp),
                                            )
                                            Column {
                                                Text(
                                                    text = stream.participantName,
                                                    style = MaterialTheme.typography.bodyMedium,
                                                    color = colors.textPrimary,
                                                    maxLines = 1,
                                                    overflow = TextOverflow.Ellipsis,
                                                )
                                                Text(
                                                    text = if (stream.isScreenShare) screenShareBadge else "Câmera",
                                                    style = MaterialTheme.typography.labelSmall,
                                                    color = colors.textSecondary,
                                                )
                                            }
                                        }
                                        Surface(
                                            onClick = { voiceEngine.toggleWatchStream(stream.key) },
                                            shape = RoundedCornerShape(10.dp),
                                            color = if (stream.isWatched) {
                                                colors.accentPeach.copy(alpha = 0.16f)
                                            } else {
                                                colors.accentMint.copy(alpha = 0.16f)
                                            },
                                            border = BorderStroke(
                                                width = 1.dp,
                                                color = if (stream.isWatched) {
                                                    colors.accentPeach.copy(alpha = 0.5f)
                                                } else {
                                                    colors.accentMint.copy(alpha = 0.5f)
                                                },
                                            ),
                                        ) {
                                            Text(
                                                text = if (stream.isWatched) "Parar de assistir" else "Assistir",
                                                style = MaterialTheme.typography.labelMedium,
                                                color = if (stream.isWatched) colors.accentPeach else colors.accentMint,
                                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                                            )
                                        }
                                    }
                                    if (stream.isWatched && stream.isScreenShare) {
                                        Text(
                                            text = "Volume do áudio da tela: ${(streamVol * 100).toInt()}%",
                                            style = MaterialTheme.typography.labelSmall,
                                            color = colors.textSecondary,
                                        )
                                        AetherPurpleSlider(
                                            value = streamVol,
                                            onValueChange = { voiceEngine.setStreamVolume(stream.key, it) },
                                            valueRange = 0f..2f,
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // Grade adaptativa de vídeos/transmissões assistidos (com card expandido + pinch-to-zoom inline + parar de assistir)
            if (state.videoTiles.isNotEmpty()) {
                val sortedTiles = state.videoTiles.sortedByDescending { it.isScreenShare }
                val expandedTile = sortedTiles.firstOrNull { it.id == expandedCardTileId }
                if (sortedTiles.size == 1 || expandedTile != null) {
                    val primaryTile = expandedTile ?: sortedTiles.first()
                    VideoTileCard(
                        tile = primaryTile,
                        voiceEngine = voiceEngine,
                        screenShareBadge = screenShareBadge,
                        pointers = state.streamPointers.filter { it.streamIdentity == primaryTile.id },
                        enableInlineZoom = true,
                        isExpanded = expandedTile != null,
                        modifier = Modifier
                            .fillMaxWidth()
                            .aspectRatio(16f / 9f),
                        onClick = { fullscreenTileId = primaryTile.id },
                        onToggleExpand = if (sortedTiles.size > 1) {
                            { expandedCardTileId = if (expandedCardTileId == primaryTile.id) null else primaryTile.id }
                        } else {
                            null
                        },
                        onStopWatching = if (!primaryTile.isLocal) {
                            {
                                if (expandedCardTileId == primaryTile.id) expandedCardTileId = null
                                voiceEngine.unwatchStream(primaryTile.id)
                            }
                        } else {
                            null
                        },
                    )
                    val remainingTiles = sortedTiles.filter { it.id != primaryTile.id }
                    if (remainingTiles.isNotEmpty()) {
                        remainingTiles.chunked(2).forEach { rowTiles ->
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
                                        enableInlineZoom = false,
                                        isExpanded = false,
                                        modifier = Modifier
                                            .weight(1f)
                                            .aspectRatio(16f / 10f),
                                        onClick = { expandedCardTileId = tile.id },
                                        onToggleExpand = { fullscreenTileId = tile.id },
                                        onStopWatching = if (!tile.isLocal) {
                                            { voiceEngine.unwatchStream(tile.id) }
                                        } else {
                                            null
                                        },
                                    )
                                }
                                if (rowTiles.size == 1) {
                                    Spacer(Modifier.weight(1f))
                                }
                            }
                        }
                    }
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
                                    enableInlineZoom = true,
                                    isExpanded = false,
                                    modifier = Modifier
                                        .weight(1f)
                                        .aspectRatio(16f / 10f),
                                    onClick = { expandedCardTileId = tile.id },
                                    onToggleExpand = { fullscreenTileId = tile.id },
                                    onStopWatching = if (!tile.isLocal) {
                                        { voiceEngine.unwatchStream(tile.id) }
                                    } else {
                                        null
                                    },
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
                        val sbMuted = state.mutedSoundboardUserIds.contains(p.userId)
                        val volPct = ((state.participantVolumes[p.userId] ?: 1.0f) * 100).toInt()
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable(enabled = !p.isLocal) { selectedParticipantId = p.userId }
                                .padding(vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                modifier = Modifier.weight(1f),
                            ) {
                                AetherStatusDot(status = if (p.isSpeaking) "online" else "offline")
                                Spacer(Modifier.width(10.dp))
                                Text(
                                    text = if (p.isLocal) "${p.username} (Você)" else p.username,
                                    color = if (p.isSpeaking) colors.accentMint else colors.textPrimary,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                if (!p.isLocal && sbMuted) {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(2.dp),
                                    ) {
                                        Icon(
                                            imageVector = Icons.AutoMirrored.Filled.VolumeOff,
                                            contentDescription = "Soundboard silenciado",
                                            tint = colors.textTertiary,
                                            modifier = Modifier.size(14.dp),
                                        )
                                        Text(
                                            text = "SB",
                                            style = MaterialTheme.typography.labelSmall,
                                            color = colors.textTertiary,
                                        )
                                    }
                                }
                                if (!p.isLocal && (localMuted || volPct != 100)) {
                                    Text(
                                        text = if (localMuted) "0%" else "$volPct%",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = if (localMuted) colors.accentPeach else colors.accentSky,
                                    )
                                }
                                if (p.hasScreenShare) {
                                    Icon(
                                        imageVector = Icons.Default.ScreenShare,
                                        contentDescription = "Tela",
                                        tint = colors.accentSky,
                                        modifier = Modifier.size(16.dp),
                                    )
                                }
                                if (p.hasCamera) {
                                    Icon(
                                        imageVector = Icons.Default.Videocam,
                                        contentDescription = "Câmera",
                                        tint = colors.accentMint,
                                        modifier = Modifier.size(16.dp),
                                    )
                                }
                                if (p.isDeafened) {
                                    Icon(
                                        imageVector = Icons.Default.HeadsetOff,
                                        contentDescription = "Ensurdecido",
                                        tint = colors.accentPeach,
                                        modifier = Modifier.size(18.dp),
                                    )
                                }
                                if (p.isMuted) {
                                    Icon(
                                        imageVector = Icons.Default.MicOff,
                                        contentDescription = "Silenciado",
                                        tint = colors.accentPeach,
                                        modifier = Modifier.size(18.dp),
                                    )
                                }
                            }
                        }
                    }
                }
            }

            // VU Meter fino e discreto com indicação do Gate VAD
            if (state.micInputLevel > 0.02f || state.isPttPressed || state.isVadGateOpen) {
                LinearProgressIndicator(
                    progress = { state.micInputLevel.coerceIn(0f, 1f) },
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(5.dp)
                        .clip(RoundedCornerShape(4.dp)),
                    color = if (state.isVadGateOpen || state.isPttPressed || state.micInputLevel >= state.userPrefs.vadThreshold) {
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
    enableInlineZoom: Boolean = true,
    isExpanded: Boolean = false,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
    onToggleExpand: (() -> Unit)? = null,
    onStopWatching: (() -> Unit)? = null,
) {
    val colors = AetherTheme.colors
    var cardScale by remember(tile.id) { mutableFloatStateOf(1f) }
    var cardPan by remember(tile.id) { mutableStateOf(Offset.Zero) }
    var cardSize by remember(tile.id) { mutableStateOf(IntSize.Zero) }

    Box(
        modifier = modifier
            .clip(RoundedCornerShape(14.dp))
            .clipToBounds()
            .background(Color.Black)
            .onSizeChanged { cardSize = it }
            .pointerInput(tile.id, enableInlineZoom) {
                detectTapGestures(
                    onTap = { onClick() },
                    onDoubleTap = {
                        if (enableInlineZoom) {
                            if (cardScale > 1.05f) {
                                cardScale = 1f
                                cardPan = Offset.Zero
                            } else {
                                cardScale = 2.0f
                                cardPan = Offset.Zero
                            }
                        } else {
                            onClick()
                        }
                    },
                )
            }
            .pointerInput(tile.id, enableInlineZoom) {
                if (enableInlineZoom) {
                    awaitEachGesture {
                        awaitFirstDown(requireUnconsumed = false)
                        do {
                            val event = awaitPointerEvent()
                            val activePointers = event.changes.count { it.pressed }
                            if (activePointers >= 2 || cardScale > 1.02f) {
                                val zoomChange = event.calculateZoom()
                                val panChange = event.calculatePan()
                                if (zoomChange != 1f || panChange != Offset.Zero) {
                                    val nextScale = (cardScale * zoomChange).coerceIn(1f, 4f)
                                    val maxX = ((cardSize.width.toFloat() * (nextScale - 1f)) / 2f).coerceAtLeast(0f)
                                    val maxY = ((cardSize.height.toFloat() * (nextScale - 1f)) / 2f).coerceAtLeast(0f)
                                    cardScale = nextScale
                                    cardPan = if (nextScale <= 1.02f) {
                                        Offset.Zero
                                    } else {
                                        Offset(
                                            x = (cardPan.x + panChange.x).coerceIn(-maxX, maxX),
                                            y = (cardPan.y + panChange.y).coerceIn(-maxY, maxY),
                                        )
                                    }
                                    event.changes.forEach { it.consume() }
                                }
                            }
                        } while (event.changes.any { it.pressed })
                    }
                }
            },
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .graphicsLayer(
                    scaleX = cardScale,
                    scaleY = cardScale,
                    translationX = cardPan.x,
                    translationY = cardPan.y,
                ),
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
        }

        // Controles superiores do card (Zoom badge, Tela cheia, Parar de assistir)
        Row(
            modifier = Modifier
                .align(Alignment.TopEnd)
                .padding(6.dp),
            horizontalArrangement = Arrangement.spacedBy(4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (cardScale > 1.05f) {
                Surface(
                    onClick = {
                        cardScale = 1f
                        cardPan = Offset.Zero
                    },
                    color = Color.Black.copy(alpha = 0.72f),
                    shape = RoundedCornerShape(8.dp),
                ) {
                    Text(
                        text = String.format(Locale.US, "%.1fx", cardScale),
                        color = colors.accentMint,
                        style = MaterialTheme.typography.labelSmall,
                        modifier = Modifier.padding(horizontal = 6.dp, vertical = 3.dp),
                    )
                }
            }
            if (onToggleExpand != null) {
                Box(
                    modifier = Modifier
                        .size(28.dp)
                        .clip(CircleShape)
                        .background(Color.Black.copy(alpha = 0.65f))
                        .clickable(onClick = onToggleExpand),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        imageVector = if (isExpanded) Icons.Default.AspectRatio else Icons.Default.Fullscreen,
                        contentDescription = if (isExpanded) "Recolher card" else "Tela cheia",
                        tint = Color.White,
                        modifier = Modifier.size(16.dp),
                    )
                }
            }
            if (onStopWatching != null) {
                Box(
                    modifier = Modifier
                        .size(28.dp)
                        .clip(CircleShape)
                        .background(Color.Black.copy(alpha = 0.72f))
                        .clickable(onClick = onStopWatching),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        imageVector = Icons.Default.Close,
                        contentDescription = "Parar de assistir",
                        tint = colors.accentPeach,
                        modifier = Modifier.size(16.dp),
                    )
                }
            }
        }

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
private fun OutgoingRingingCard(
    targetName: String,
) {
    val colors = AetherTheme.colors
    val infiniteTransition = rememberInfiniteTransition(label = "outgoingRing")
    val pulseScale by infiniteTransition.animateFloat(
        initialValue = 1.0f,
        targetValue = 1.38f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 1400, easing = FastOutSlowInEasing),
            repeatMode = RepeatMode.Restart,
        ),
        label = "ringScale",
    )
    val pulseAlpha by infiniteTransition.animateFloat(
        initialValue = 0.55f,
        targetValue = 0.0f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 1400, easing = FastOutSlowInEasing),
            repeatMode = RepeatMode.Restart,
        ),
        label = "ringAlpha",
    )

    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(18.dp),
        color = colors.bgChannel,
        border = BorderStroke(1.dp, colors.accentMint.copy(alpha = 0.35f)),
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 20.dp, vertical = 22.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Box(
                modifier = Modifier.size(74.dp),
                contentAlignment = Alignment.Center,
            ) {
                Box(
                    modifier = Modifier
                        .size(54.dp)
                        .scale(pulseScale)
                        .border(2.5.dp, colors.accentMint.copy(alpha = pulseAlpha), CircleShape),
                )
                Box(
                    modifier = Modifier
                        .size(54.dp)
                        .clip(CircleShape)
                        .background(colors.accentMint.copy(alpha = 0.18f))
                        .border(1.5.dp, colors.accentMint.copy(alpha = 0.65f), CircleShape),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        imageVector = Icons.Default.PhoneInTalk,
                        contentDescription = null,
                        tint = colors.accentMint,
                        modifier = Modifier.size(26.dp),
                    )
                }
            }
            Text(
                text = "Chamando $targetName...",
                style = MaterialTheme.typography.titleMedium,
                color = colors.textPrimary,
                textAlign = TextAlign.Center,
            )
            Text(
                text = "Aguardando atendimento",
                style = MaterialTheme.typography.bodySmall,
                color = colors.textSecondary,
                textAlign = TextAlign.Center,
            )
        }
    }
}

@Composable
fun VoicePipOverlay(
    voiceEngine: BackspaceVoiceEngine,
) {
    val colors = AetherTheme.colors
    val state by voiceEngine.state.collectAsStateWithLifecycle()

    val primaryTile = remember(state.videoTiles) {
        state.videoTiles.firstOrNull { !it.isLocal && it.isScreenShare }
            ?: state.videoTiles.firstOrNull { !it.isLocal }
            ?: state.videoTiles.firstOrNull()
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black),
        contentAlignment = Alignment.Center,
    ) {
        if (primaryTile != null) {
            key(primaryTile.id, primaryTile.videoTrack) {
                LiveKitVideoBox(
                    tile = primaryTile,
                    voiceEngine = voiceEngine,
                    scalingType = RendererCommon.ScalingType.SCALE_ASPECT_FIT,
                    modifier = Modifier.fillMaxSize(),
                )
            }
        } else {
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(6.dp),
                modifier = Modifier.padding(12.dp),
            ) {
                AetherStatusDot(status = "online")
                Text(
                    text = state.channelName.ifBlank { "Balacopapo" },
                    style = MaterialTheme.typography.labelMedium,
                    color = colors.textPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

@Composable
private fun LiveKitVideoBox(
    tile: VoiceVideoTile,
    voiceEngine: BackspaceVoiceEngine,
    scalingType: RendererCommon.ScalingType = RendererCommon.ScalingType.SCALE_ASPECT_FIT,
    modifier: Modifier = Modifier,
) {
    val engineState by voiceEngine.state.collectAsStateWithLifecycle()
    val shouldMirror = tile.isLocal && !tile.isScreenShare && engineState.isFrontCamera

    key(tile.videoTrack) {
        val rendererHolder = remember { arrayOfNulls<TextureViewRenderer>(1) }
        val appliedScalingHolder = remember { arrayOfNulls<RendererCommon.ScalingType>(1) }
        val appliedMirrorHolder = remember { arrayOfNulls<Boolean>(1) }

        DisposableEffect(tile.videoTrack) {
            onDispose {
                rendererHolder[0]?.let { r ->
                    runCatching { tile.videoTrack.removeRenderer(r) }
                    runCatching { r.release() }
                }
                rendererHolder[0] = null
                appliedScalingHolder[0] = null
                appliedMirrorHolder[0] = null
            }
        }

        AndroidView(
            modifier = modifier,
            factory = { ctx ->
                val container = FrameLayout(ctx).apply {
                    setBackgroundColor(android.graphics.Color.BLACK)
                }
                val renderer = TextureViewRenderer(ctx).also { r ->
                    voiceEngine.initVideoRenderer(r)
                    r.setEnableHardwareScaler(true)
                    r.setScalingType(scalingType)
                    r.setMirror(shouldMirror)
                    val sizeMode = if (scalingType == RendererCommon.ScalingType.SCALE_ASPECT_FILL) {
                        ViewGroup.LayoutParams.MATCH_PARENT
                    } else {
                        ViewGroup.LayoutParams.WRAP_CONTENT
                    }
                    r.layoutParams = FrameLayout.LayoutParams(sizeMode, sizeMode, Gravity.CENTER)
                    tile.videoTrack.addRenderer(r)
                    rendererHolder[0] = r
                    appliedScalingHolder[0] = scalingType
                    appliedMirrorHolder[0] = shouldMirror
                }
                container.addView(renderer)
                container
            },
            update = { container ->
                val renderer = (container.getChildAt(0) as? TextureViewRenderer) ?: return@AndroidView
                if (appliedScalingHolder[0] != scalingType) {
                    renderer.setScalingType(scalingType)
                    val sizeMode = if (scalingType == RendererCommon.ScalingType.SCALE_ASPECT_FILL) {
                        ViewGroup.LayoutParams.MATCH_PARENT
                    } else {
                        ViewGroup.LayoutParams.WRAP_CONTENT
                    }
                    renderer.layoutParams = FrameLayout.LayoutParams(sizeMode, sizeMode, Gravity.CENTER)
                    renderer.requestLayout()
                    appliedScalingHolder[0] = scalingType
                }
                if (appliedMirrorHolder[0] != shouldMirror) {
                    renderer.setMirror(shouldMirror)
                    appliedMirrorHolder[0] = shouldMirror
                }
                if (rendererHolder[0] !== renderer) {
                    rendererHolder[0] = renderer
                }
            },
        )
    }
}

private tailrec fun Context.findActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
}

private data class AudioOutputOption(
    val route: AudioOutputRoute,
    val title: String,
    val subtitle: String,
    val subtitleColor: Color,
    val icon: ImageVector,
    val accentColor: Color,
    val connectedDotColor: Color? = null,
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AudioOutputRouteSheet(
    currentRoute: AudioOutputRoute,
    isWiredHeadsetConnected: Boolean,
    isBluetoothConnected: Boolean,
    onSelectRoute: (AudioOutputRoute) -> Unit,
    onDismiss: () -> Unit,
) {
    val colors = AetherTheme.colors
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val options = listOf(
        AudioOutputOption(
            route = AudioOutputRoute.SPEAKER,
            title = "Viva-voz",
            subtitle = "Alto-falante principal",
            subtitleColor = colors.textSecondary,
            icon = Icons.Default.VolumeUp,
            accentColor = colors.accentPrimary,
        ),
        AudioOutputOption(
            route = AudioOutputRoute.EARPIECE,
            title = "Ouvido",
            subtitle = "Auricular superior",
            subtitleColor = colors.textSecondary,
            icon = Icons.Default.PhoneInTalk,
            accentColor = colors.accentPrimary,
        ),
        AudioOutputOption(
            route = AudioOutputRoute.WIRED_HEADSET,
            title = "Fone com fio",
            subtitle = if (isWiredHeadsetConnected) "Conectado (P2 / USB)" else "Não conectado",
            subtitleColor = if (isWiredHeadsetConnected) colors.accentMint else colors.textTertiary,
            icon = Icons.Default.Headset,
            accentColor = colors.accentMint,
            connectedDotColor = if (isWiredHeadsetConnected) colors.accentMint else null,
        ),
        AudioOutputOption(
            route = AudioOutputRoute.BLUETOOTH,
            title = "Bluetooth",
            subtitle = if (isBluetoothConnected) "Conectado" else "Não conectado",
            subtitleColor = if (isBluetoothConnected) colors.accentSky else colors.textTertiary,
            icon = Icons.Default.BluetoothAudio,
            accentColor = colors.accentSky,
            connectedDotColor = if (isBluetoothConnected) colors.accentSky else null,
        ),
    )

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = colors.bgChannel,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .navigationBarsPadding()
                .padding(horizontal = 20.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text(
                    text = "Saída de áudio",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = colors.textPrimary,
                )
                TextButton(onClick = onDismiss) {
                    Text("Fechar", color = colors.accentPrimary)
                }
            }

            options.forEach { option ->
                val isSelected = currentRoute == option.route
                val dotColor = option.connectedDotColor
                Surface(
                    onClick = { onSelectRoute(option.route) },
                    shape = RoundedCornerShape(14.dp),
                    color = if (isSelected) option.accentColor.copy(alpha = 0.14f) else colors.bgElevated,
                    border = BorderStroke(
                        width = if (isSelected) 1.5.dp else 1.dp,
                        color = if (isSelected) option.accentColor.copy(alpha = 0.7f) else colors.borderSoft,
                    ),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 14.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Box(
                            modifier = Modifier
                                .size(40.dp)
                                .clip(CircleShape)
                                .background(
                                    if (isSelected) option.accentColor.copy(alpha = 0.22f) else colors.bgChannel,
                                ),
                            contentAlignment = Alignment.Center,
                        ) {
                            Icon(
                                imageVector = option.icon,
                                contentDescription = null,
                                tint = if (isSelected) option.accentColor else colors.textPrimary,
                                modifier = Modifier.size(22.dp),
                            )
                        }
                        Column(
                            modifier = Modifier.weight(1f),
                            verticalArrangement = Arrangement.spacedBy(2.dp),
                        ) {
                            Text(
                                text = option.title,
                                style = MaterialTheme.typography.bodyLarge,
                                fontWeight = if (isSelected) FontWeight.SemiBold else FontWeight.Medium,
                                color = if (isSelected) option.accentColor else colors.textPrimary,
                            )
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                if (dotColor != null) {
                                    Box(
                                        modifier = Modifier
                                            .size(7.dp)
                                            .clip(CircleShape)
                                            .background(dotColor),
                                    )
                                }
                                Text(
                                    text = option.subtitle,
                                    style = MaterialTheme.typography.labelSmall,
                                    color = option.subtitleColor,
                                )
                            }
                        }
                        if (isSelected) {
                            Icon(
                                imageVector = Icons.Default.Check,
                                contentDescription = "Selecionado",
                                tint = option.accentColor,
                                modifier = Modifier.size(22.dp),
                            )
                        }
                    }
                }
            }

            Spacer(Modifier.height(10.dp))
        }
    }
}

@Composable
private fun EasyModeDmCallScreen(
    state: VoiceSessionState,
    voiceEngine: BackspaceVoiceEngine,
    screenShareBadge: String,
    onBack: () -> Unit,
    onOpenFullscreen: (String) -> Unit,
    onOpenOutputSelector: () -> Unit,
    onToggleScreenShare: () -> Unit,
    onHangUp: () -> Unit,
) {
    val colors = AetherTheme.colors
    val dmVol = state.userPrefs.dmCallVolume.coerceIn(0f, 2.5f)
    val dmVolPct = (dmVol * 100).toInt()
    val speakerIcon = when (state.outputRoute) {
        AudioOutputRoute.SPEAKER -> Icons.Default.VolumeUp
        AudioOutputRoute.BLUETOOTH -> Icons.Default.BluetoothAudio
        AudioOutputRoute.WIRED_HEADSET -> Icons.Default.Headset
        AudioOutputRoute.EARPIECE -> Icons.Default.PhoneInTalk
    }
    val outputLabel = when (state.outputRoute) {
        AudioOutputRoute.SPEAKER -> "Viva-voz"
        AudioOutputRoute.BLUETOOTH -> "Bluetooth"
        AudioOutputRoute.WIRED_HEADSET -> "Fone com fio"
        AudioOutputRoute.EARPIECE -> "Ouvido"
    }
    val outputActive = state.outputRoute != AudioOutputRoute.EARPIECE
    val outputActiveColor = when (state.outputRoute) {
        AudioOutputRoute.SPEAKER -> colors.accentPrimary
        AudioOutputRoute.BLUETOOTH -> colors.accentSky
        AudioOutputRoute.WIRED_HEADSET -> colors.accentMint
        AudioOutputRoute.EARPIECE -> colors.textPrimary
    }

    Scaffold(
        containerColor = colors.bgBase,
        topBar = {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(colors.bgBase)
                    .statusBarsPadding()
                    .padding(horizontal = 8.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                IconButton(onClick = onBack) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                        contentDescription = "Voltar",
                        tint = colors.textPrimary,
                        modifier = Modifier.size(28.dp),
                    )
                }
                Spacer(Modifier.width(8.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = state.channelName.ifBlank { "Chamada" },
                        style = MaterialTheme.typography.headlineSmall,
                        fontWeight = FontWeight.Bold,
                        color = colors.textPrimary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        text = when {
                            state.isOutgoingRinging -> "Chamando..."
                            !state.isDmCall -> "Em chamada · ${state.participants.size} na sala"
                            else -> "Em chamada"
                        },
                        style = MaterialTheme.typography.titleSmall,
                        color = if (state.isOutgoingRinging) colors.accentAmber else colors.accentMint,
                    )
                }
            }
        },
        bottomBar = {
            Surface(
                color = colors.bgBase,
                modifier = Modifier
                    .fillMaxWidth()
                    .navigationBarsPadding()
                    .padding(horizontal = 16.dp, vertical = 12.dp),
            ) {
                Button(
                    onClick = onHangUp,
                    colors = ButtonDefaults.buttonColors(
                        containerColor = Color(0xFFD94A5A),
                        contentColor = Color.White,
                    ),
                    shape = RoundedCornerShape(18.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(64.dp),
                ) {
                    Icon(
                        imageVector = Icons.Default.CallEnd,
                        contentDescription = null,
                        tint = Color.White,
                        modifier = Modifier.size(28.dp),
                    )
                    Spacer(Modifier.width(12.dp))
                    Text(
                        text = "DESLIGAR CHAMADA",
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold,
                        color = Color.White,
                    )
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
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            val errMsg = state.errorMessage
            if (!errMsg.isNullOrBlank()) {
                Text(
                    text = errMsg,
                    color = colors.accentPeach,
                    style = MaterialTheme.typography.bodyMedium,
                )
            }

            if (state.isOutgoingRinging) {
                OutgoingRingingCard(
                    targetName = state.channelName.ifBlank { "contato" },
                )
            }

            if (state.videoTiles.isNotEmpty()) {
                val sortedTiles = state.videoTiles.sortedByDescending { it.isScreenShare }
                if (sortedTiles.size == 1) {
                    val singleTile = sortedTiles.first()
                    VideoTileCard(
                        tile = singleTile,
                        voiceEngine = voiceEngine,
                        screenShareBadge = screenShareBadge,
                        pointers = state.streamPointers.filter { it.streamIdentity == singleTile.id },
                        enableInlineZoom = true,
                        modifier = Modifier
                            .fillMaxWidth()
                            .aspectRatio(16f / 9f),
                        onClick = { onOpenFullscreen(singleTile.id) },
                        onStopWatching = if (!singleTile.isLocal) {
                            { voiceEngine.unwatchStream(singleTile.id) }
                        } else {
                            null
                        },
                    )
                } else {
                    sortedTiles.chunked(2).forEach { rowTiles ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            rowTiles.forEach { tile ->
                                VideoTileCard(
                                    tile = tile,
                                    voiceEngine = voiceEngine,
                                    screenShareBadge = screenShareBadge,
                                    pointers = state.streamPointers.filter { it.streamIdentity == tile.id },
                                    enableInlineZoom = true,
                                    modifier = Modifier
                                        .weight(1f)
                                        .aspectRatio(16f / 10f),
                                    onClick = { onOpenFullscreen(tile.id) },
                                    onStopWatching = if (!tile.isLocal) {
                                        { voiceEngine.unwatchStream(tile.id) }
                                    } else {
                                        null
                                    },
                                )
                            }
                            if (rowTiles.size == 1) {
                                Spacer(Modifier.weight(1f))
                            }
                        }
                    }
                }
            }

            // Card grande de Volume da Chamada (0% – 250%) com botões − e + (±25%) + slider
            AetherSurfaceCard {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text(
                        text = "Volume da chamada · $dmVolPct%",
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = colors.textPrimary,
                    )
                    if (dmVol > 1.05f) {
                        Surface(
                            shape = RoundedCornerShape(8.dp),
                            color = colors.accentAmber.copy(alpha = 0.22f),
                            border = BorderStroke(1.dp, colors.accentAmber.copy(alpha = 0.65f)),
                        ) {
                            Text(
                                text = "BOOST",
                                style = MaterialTheme.typography.labelMedium,
                                fontWeight = FontWeight.Bold,
                                color = colors.accentAmber,
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 3.dp),
                            )
                        }
                    }
                }
                Spacer(Modifier.height(10.dp))
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Surface(
                        onClick = { voiceEngine.setDmCallVolume((dmVol - 0.25f).coerceIn(0f, 2.5f)) },
                        shape = RoundedCornerShape(14.dp),
                        color = colors.bgElevated,
                        border = BorderStroke(1.5.dp, colors.borderSoft),
                        modifier = Modifier.size(54.dp),
                    ) {
                        Box(contentAlignment = Alignment.Center) {
                            Text(
                                text = "−",
                                style = MaterialTheme.typography.headlineSmall,
                                fontWeight = FontWeight.Bold,
                                color = colors.textPrimary,
                            )
                        }
                    }
                    AetherPurpleSlider(
                        value = dmVol,
                        valueRange = 0f..2.5f,
                        onValueChange = { voiceEngine.setDmCallVolume(it) },
                        modifier = Modifier.weight(1f),
                    )
                    Surface(
                        onClick = { voiceEngine.setDmCallVolume((dmVol + 0.25f).coerceIn(0f, 2.5f)) },
                        shape = RoundedCornerShape(14.dp),
                        color = colors.bgElevated,
                        border = BorderStroke(1.5.dp, colors.borderSoft),
                        modifier = Modifier.size(54.dp),
                    ) {
                        Box(contentAlignment = Alignment.Center) {
                            Text(
                                text = "+",
                                style = MaterialTheme.typography.headlineSmall,
                                fontWeight = FontWeight.Bold,
                                color = colors.textPrimary,
                            )
                        }
                    }
                }
            }

            // Grade 2x2 de botões grandes de alto contraste
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    EasyModeActionTile(
                        icon = if (state.isMuted) Icons.Default.MicOff else Icons.Default.Mic,
                        label = if (state.isMuted) "Mutado" else "Falar",
                        active = state.isMuted,
                        activeColor = colors.accentPeach,
                        inactiveColor = colors.accentMint,
                        onClick = { voiceEngine.toggleMute() },
                        modifier = Modifier.weight(1f),
                    )
                    EasyModeActionTile(
                        icon = speakerIcon,
                        label = outputLabel,
                        active = outputActive,
                        activeColor = outputActiveColor,
                        inactiveColor = colors.textPrimary,
                        onClick = onOpenOutputSelector,
                        modifier = Modifier.weight(1f),
                    )
                }
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    EasyModeActionTile(
                        icon = if (state.isCameraOn) Icons.Default.Videocam else Icons.Default.VideocamOff,
                        label = if (state.isCameraOn) "Desligar Câmera" else "Ligar Câmera",
                        active = state.isCameraOn,
                        activeColor = colors.accentMint,
                        inactiveColor = colors.textPrimary,
                        onClick = { voiceEngine.toggleCamera() },
                        modifier = Modifier.weight(1f),
                    )
                    EasyModeActionTile(
                        icon = if (state.isScreenSharing) Icons.Default.StopScreenShare else Icons.Default.ScreenShare,
                        label = if (state.isScreenSharing) "Parar Tela" else "Compartilhar Tela",
                        active = state.isScreenSharing,
                        activeColor = colors.accentSky,
                        inactiveColor = colors.textPrimary,
                        onClick = onToggleScreenShare,
                        modifier = Modifier.weight(1f),
                    )
                }
            }
        }
    }
}

@Composable
private fun EasyModeActionTile(
    icon: ImageVector,
    label: String,
    active: Boolean,
    activeColor: Color,
    inactiveColor: Color,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = AetherTheme.colors
    val accent = if (active) activeColor else inactiveColor
    val bgColor = if (active) activeColor.copy(alpha = 0.22f) else colors.bgChannel
    val borderColor = if (active) activeColor.copy(alpha = 0.75f) else colors.borderSoft

    Surface(
        onClick = onClick,
        shape = RoundedCornerShape(18.dp),
        color = bgColor,
        border = BorderStroke(1.5.dp, borderColor),
        modifier = modifier.height(84.dp),
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(horizontal = 10.dp, vertical = 8.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
        ) {
            Icon(
                imageVector = icon,
                contentDescription = label,
                tint = accent,
                modifier = Modifier.size(32.dp),
            )
            Spacer(Modifier.height(6.dp))
            Text(
                text = label,
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.SemiBold,
                color = if (active) activeColor else colors.textPrimary,
                textAlign = TextAlign.Center,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ScreenShareQualitySheet(
    currentResolution: Int,
    currentFps: Int,
    currentBitrateKbps: Int,
    limits: InstanceStreamingLimits,
    onStartShare: (resolution: Int, fps: Int, bitrateKbps: Int) -> Unit,
    onDismiss: () -> Unit,
) {
    val colors = AetherTheme.colors
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

    val maxRes = limits.maxResolution.coerceIn(480, 2160)
    val effectiveMaxFps = maxOf(
        limits.maxFramerate,
        limits.allowedFramerates.maxOrNull() ?: 0,
    ).coerceIn(15, 120)
    val minKbps = limits.minBitrateKbps.coerceIn(250, 50000)
    val maxKbps = limits.maxBitrateKbps.coerceIn(minKbps, 50000)
    val stepKbps = limits.bitrateStepKbps.coerceAtLeast(250)
    val allowedResSet = limits.allowedResolutions.map { it.trim().lowercase() }.toSet()
    val allowedFpsSet = limits.allowedFramerates.toSet()

    var selectedRes by remember(currentResolution) { mutableStateOf(currentResolution) }
    var selectedFps by remember(currentFps) { mutableStateOf(currentFps.coerceIn(15, effectiveMaxFps)) }
    var selectedBitrateKbps by remember(currentBitrateKbps) {
        mutableStateOf(
            if (currentBitrateKbps <= 0 || !limits.allowCustomBitrate) 0
            else currentBitrateKbps.coerceIn(minKbps, maxKbps),
        )
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = colors.bgChannel,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp)
                .padding(bottom = 28.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Icon(
                    imageVector = Icons.Default.ScreenShare,
                    contentDescription = null,
                    tint = colors.accentSky,
                    modifier = Modifier.size(22.dp),
                )
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = "Qualidade da transmissão",
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold,
                        color = colors.textPrimary,
                    )
                    Text(
                        text = "Limite da instância: ${maxRes}p · ${effectiveMaxFps} FPS · até ${maxKbps / 1000} Mbps",
                        style = MaterialTheme.typography.labelSmall,
                        color = colors.textTertiary,
                    )
                }
            }

            // ── Resolução ──
            Text(
                text = "Resolução",
                style = MaterialTheme.typography.labelMedium,
                color = colors.textSecondary,
            )
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                listOf(480 to "480p", 720 to "720p", 1080 to "1080p").forEach { (res, label) ->
                    val enabled = if (allowedResSet.isNotEmpty()) {
                        res.toString() in allowedResSet && res <= maxRes
                    } else {
                        res <= maxRes
                    }
                    FilterChip(
                        selected = selectedRes == res,
                        enabled = enabled,
                        onClick = { selectedRes = res },
                        label = { Text(label) },
                    )
                }
            }
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                listOf(1440 to "1440p", 2160 to "4K", 0 to "Nativa").forEach { (res, label) ->
                    val enabled = if (res == 0) {
                        allowedResSet.isEmpty() || "native" in allowedResSet
                    } else if (allowedResSet.isNotEmpty()) {
                        res.toString() in allowedResSet && res <= maxRes
                    } else {
                        res <= maxRes
                    }
                    FilterChip(
                        selected = selectedRes == res,
                        enabled = enabled,
                        onClick = { selectedRes = res },
                        label = { Text(label) },
                    )
                }
            }

            // ── Taxa de quadros (FPS / Hz) ──
            Text(
                text = "Taxa de quadros (FPS / Hz)",
                style = MaterialTheme.typography.labelMedium,
                color = colors.textSecondary,
            )
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                listOf(15, 30, 60).forEach { fps ->
                    val enabled = if (allowedFpsSet.isNotEmpty()) {
                        fps in allowedFpsSet && fps <= effectiveMaxFps
                    } else {
                        fps <= effectiveMaxFps
                    }
                    FilterChip(
                        selected = selectedFps == fps,
                        enabled = enabled,
                        onClick = { selectedFps = fps },
                        label = { Text("$fps FPS") },
                    )
                }
            }
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                listOf(90, 120).forEach { fps ->
                    val enabled = if (allowedFpsSet.isNotEmpty()) {
                        fps in allowedFpsSet && fps <= effectiveMaxFps
                    } else {
                        fps <= effectiveMaxFps
                    }
                    FilterChip(
                        selected = selectedFps == fps,
                        enabled = enabled,
                        onClick = { selectedFps = fps },
                        label = { Text(if (fps == 120) "120 FPS (120Hz)" else "$fps FPS") },
                    )
                }
            }
            if (effectiveMaxFps < 120) {
                Text(
                    text = "Para liberar 90/120 Hz, aumente o FPS máximo em Admin da Instância → Transmissão.",
                    style = MaterialTheme.typography.labelSmall,
                    color = colors.textTertiary,
                )
            }

            // ── Bitrate de vídeo ──
            val isAuto = selectedBitrateKbps <= 0 || !limits.allowCustomBitrate
            Text(
                text = if (isAuto) {
                    "Bitrate de vídeo: Automático"
                } else {
                    val mbps = selectedBitrateKbps / 1000f
                    "Bitrate de vídeo: ${String.format(Locale.US, "%.1f", mbps)} Mbps ($selectedBitrateKbps kbps)"
                },
                style = MaterialTheme.typography.labelMedium,
                color = colors.textSecondary,
            )
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                FilterChip(
                    selected = isAuto,
                    onClick = { selectedBitrateKbps = 0 },
                    label = { Text("Auto") },
                )
                if (limits.allowCustomBitrate) {
                    listOf(4000, 8000, 15000).filter { it in minKbps..maxKbps }.forEach { kbps ->
                        FilterChip(
                            selected = !isAuto && selectedBitrateKbps == kbps,
                            onClick = { selectedBitrateKbps = kbps },
                            label = { Text("${kbps / 1000}M") },
                        )
                    }
                }
            }
            if (limits.allowCustomBitrate && !isAuto && maxKbps > minKbps) {
                AetherPurpleSlider(
                    value = selectedBitrateKbps.toFloat().coerceIn(minKbps.toFloat(), maxKbps.toFloat()),
                    onValueChange = { v ->
                        selectedBitrateKbps = ((v / stepKbps).toInt() * stepKbps).coerceIn(minKbps, maxKbps)
                    },
                    valueRange = minKbps.toFloat()..maxKbps.toFloat(),
                )
            }

            HorizontalDivider(color = colors.borderSoft)

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                OutlinedButton(
                    onClick = onDismiss,
                    modifier = Modifier.weight(1f),
                ) {
                    Text("Cancelar", color = colors.textSecondary)
                }
                Button(
                    onClick = { onStartShare(selectedRes, selectedFps, selectedBitrateKbps) },
                    colors = ButtonDefaults.buttonColors(
                        containerColor = colors.accentPrimary,
                        contentColor = Color.White,
                    ),
                    modifier = Modifier.weight(1.4f),
                ) {
                    Icon(
                        imageVector = Icons.Default.ScreenShare,
                        contentDescription = null,
                        modifier = Modifier.size(18.dp),
                    )
                    Spacer(Modifier.width(6.dp))
                    Text("Iniciar transmissão")
                }
            }
        }
    }
}
