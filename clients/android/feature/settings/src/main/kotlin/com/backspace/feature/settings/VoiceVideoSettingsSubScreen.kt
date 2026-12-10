package com.backspace.feature.settings

import android.Manifest
import android.annotation.SuppressLint
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.backspace.core.designsystem.AetherPurpleSlider
import com.backspace.core.designsystem.AetherSurfaceCard
import com.backspace.core.designsystem.LocalAetherColors
import com.backspace.core.model.AudioMode
import com.backspace.core.model.InstanceStreamingLimits
import com.backspace.core.model.NoiseSuppressionMode
import com.backspace.core.model.PttHardwareKey
import com.backspace.core.model.TransmissionMode
import com.backspace.core.voice.BackspaceVoiceEngine
import com.backspace.core.voice.VoiceConnectionStatus
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withContext
import kotlin.math.sqrt

@SuppressLint("MissingPermission")
private fun createMicTestAudioRecord(sampleRate: Int, bufferBytes: Int): AudioRecord? {
    val primary = runCatching {
        AudioRecord(
            MediaRecorder.AudioSource.VOICE_COMMUNICATION,
            sampleRate,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT,
            bufferBytes,
        )
    }.getOrNull()
    if (primary != null && primary.state == AudioRecord.STATE_INITIALIZED) {
        return primary
    }
    runCatching { primary?.release() }

    val fallback = runCatching {
        AudioRecord(
            MediaRecorder.AudioSource.MIC,
            sampleRate,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT,
            bufferBytes,
        )
    }.getOrNull()
    if (fallback != null && fallback.state == AudioRecord.STATE_INITIALIZED) {
        return fallback
    }
    runCatching { fallback?.release() }
    return null
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun VoiceVideoSettingsSubScreen(
    voiceEngine: BackspaceVoiceEngine,
    instanceLimits: InstanceStreamingLimits,
) {
    val colors = LocalAetherColors.current
    val context = LocalContext.current
    val voiceState by voiceEngine.state.collectAsStateWithLifecycle()
    val prefs = voiceState.userPrefs
    var showResetDialog by remember { mutableStateOf(false) }

    var isTestingMic by remember { mutableStateOf(false) }
    var micTestLevel by remember { mutableFloatStateOf(0f) }
    var micTestPeak by remember { mutableFloatStateOf(0f) }
    var micTestError by remember { mutableStateOf<String?>(null) }
    val activeRecorderRef = remember { AtomicReference<AudioRecord?>(null) }

    fun stopAndReleaseMicTest() {
        activeRecorderRef.getAndSet(null)?.let { rec ->
            runCatching { rec.stop() }
            runCatching { rec.release() }
        }
    }

    val micPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission(),
    ) { granted ->
        if (granted) {
            micTestError = null
            isTestingMic = true
        } else {
            isTestingMic = false
            micTestError = "Permissão de microfone negada. Libere o acesso ao microfone para testar a captação."
        }
    }

    DisposableEffect(Unit) {
        onDispose {
            isTestingMic = false
            stopAndReleaseMicTest()
        }
    }

    LaunchedEffect(isTestingMic) {
        if (!isTestingMic) {
            stopAndReleaseMicTest()
            micTestLevel = 0f
            micTestPeak = 0f
            return@LaunchedEffect
        }

        val hasPermission = context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) ==
            PackageManager.PERMISSION_GRANTED
        if (!hasPermission) {
            micTestError = "Permissão de microfone não concedida."
            isTestingMic = false
            return@LaunchedEffect
        }

        micTestError = null
        withContext(Dispatchers.IO) {
            val sampleRate = 16000
            val minBuffer = AudioRecord.getMinBufferSize(
                sampleRate,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT,
            )
            if (minBuffer <= 0) {
                withContext(Dispatchers.Main) {
                    micTestError = "Hardware de microfone indisponível neste dispositivo."
                    isTestingMic = false
                }
                return@withContext
            }

            val bufferBytes = maxOf(minBuffer, 2048)
            val recorder = createMicTestAudioRecord(sampleRate, bufferBytes)
            if (recorder == null) {
                withContext(Dispatchers.Main) {
                    micTestError = "Não foi possível iniciar o microfone. Verifique se outro aplicativo está gravando."
                    isTestingMic = false
                }
                return@withContext
            }

            activeRecorderRef.set(recorder)
            val startResult = runCatching { recorder.startRecording() }
            if (startResult.isFailure) {
                stopAndReleaseMicTest()
                withContext(Dispatchers.Main) {
                    micTestError = startResult.exceptionOrNull()?.message
                        ?: "Erro ao iniciar captura do microfone."
                    isTestingMic = false
                }
                return@withContext
            }

            val pcmBuffer = ShortArray((bufferBytes / 2).coerceAtLeast(512))
            var smoothed = 0f
            var peak = 0f
            try {
                while (isActive && isTestingMic) {
                    val readResult = runCatching { recorder.read(pcmBuffer, 0, pcmBuffer.size) }
                    if (readResult.isFailure) {
                        val err = readResult.exceptionOrNull()
                        withContext(Dispatchers.Main) {
                            micTestError = err?.message ?: "Erro ao ler áudio do microfone."
                            isTestingMic = false
                        }
                        break
                    }
                    val readCount = readResult.getOrNull() ?: 0
                    if (readCount > 0) {
                        var sumSquares = 0.0
                        for (i in 0 until readCount) {
                            val sample = pcmBuffer[i].toDouble() / 32768.0
                            sumSquares += sample * sample
                        }
                        val rms = sqrt(sumSquares / readCount.toDouble()).toFloat()
                        val normalized = (rms * 4.5f).coerceIn(0f, 1f)
                        smoothed = (smoothed * 0.4f + normalized * 0.6f).coerceIn(0f, 1f)
                        peak = maxOf(peak * 0.94f, smoothed).coerceIn(0f, 1f)
                        val levelSnapshot = smoothed
                        val peakSnapshot = peak
                        withContext(Dispatchers.Main.immediate) {
                            micTestLevel = levelSnapshot
                            micTestPeak = peakSnapshot
                        }
                    } else if (readCount < 0) {
                        withContext(Dispatchers.Main) {
                            micTestError = "A captura do microfone foi interrompida pelo sistema."
                            isTestingMic = false
                        }
                        break
                    }
                }
            } finally {
                stopAndReleaseMicTest()
                withContext(NonCancellable + Dispatchers.Main.immediate) {
                    micTestLevel = 0f
                    micTestPeak = 0f
                }
            }
        }
    }

    val maxAudioBitrateKbps = instanceLimits.maxAudioBitrateKbps.coerceIn(16, 512)
    val maxRes = instanceLimits.maxResolution
    val maxFps = instanceLimits.maxFramerate

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.bgBase)
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        // ── Card 0: Modo Leigo (Chamadas simplificadas) ──
        AetherSurfaceCard {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Column(
                    modifier = Modifier
                        .weight(1f)
                        .padding(end = 12.dp),
                ) {
                    Text(
                        text = "Modo Leigo (Chamadas simplificadas)",
                        style = MaterialTheme.typography.titleMedium,
                        color = colors.textPrimary,
                    )
                    Spacer(Modifier.height(4.dp))
                    Text(
                        text = "Deixa a tela de chamada direta com botões grandes, alto contraste e controle de volume simplificado.",
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.textSecondary,
                    )
                }
                Switch(
                    checked = prefs.easyModeEnabled,
                    onCheckedChange = { next ->
                        voiceEngine.setEasyModeEnabled(next)
                    },
                )
            }
        }

        // ── Card 1: Microfone & Transmissão ──
        AetherSurfaceCard {
            Text(
                text = "Microfone & Transmissão",
                style = MaterialTheme.typography.titleMedium,
                color = colors.textPrimary,
            )
            Spacer(Modifier.height(4.dp))
            Text(
                text = "Escolha como sua voz é enviada nas chamadas.",
                style = MaterialTheme.typography.bodySmall,
                color = colors.textSecondary,
            )
            Spacer(Modifier.height(10.dp))

            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                FilterChip(
                    selected = prefs.transmissionMode == TransmissionMode.VOICE_ACTIVITY,
                    onClick = {
                        voiceEngine.updateUserAudioPreferences {
                            it.copy(transmissionMode = TransmissionMode.VOICE_ACTIVITY)
                        }
                    },
                    label = { Text("Automático (VAD)") },
                )
                FilterChip(
                    selected = prefs.transmissionMode == TransmissionMode.PUSH_TO_TALK,
                    onClick = {
                        voiceEngine.updateUserAudioPreferences {
                            it.copy(transmissionMode = TransmissionMode.PUSH_TO_TALK)
                        }
                    },
                    label = { Text("Apertar p/ Falar (PTT)") },
                )
            }

            if (prefs.transmissionMode == TransmissionMode.PUSH_TO_TALK) {
                Spacer(Modifier.height(8.dp))
                Text(
                    text = "Segure o botão na chamada ou a tecla física escolhida abaixo para transmitir sua voz.",
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.textSecondary,
                )
                Spacer(Modifier.height(8.dp))
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    listOf(
                        PttHardwareKey.NONE to "Só na tela",
                        PttHardwareKey.VOLUME_UP to "Botão Vol +",
                        PttHardwareKey.VOLUME_DOWN to "Botão Vol -",
                    ).forEach { (key, label) ->
                        FilterChip(
                            selected = prefs.pttHardwareKey == key,
                            onClick = {
                                voiceEngine.updateUserAudioPreferences { it.copy(pttHardwareKey = key) }
                            },
                            label = { Text(label) },
                        )
                    }
                }
            } else {
                Spacer(Modifier.height(8.dp))
                val vadSliderVal = prefs.vadThreshold.coerceIn(0.0f, 0.8f)
                val vadLabel = if (vadSliderVal <= 0.005f) {
                    "Sensibilidade VAD: Automático (sem corte) — recomendável para evitar voz picotada."
                } else {
                    "Sensibilidade VAD: ${(vadSliderVal * 100).toInt()}% — deixe em 0% (Automático) se sua voz estiver cortando."
                }
                Text(
                    text = vadLabel,
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.textSecondary,
                )
                AetherPurpleSlider(
                    value = vadSliderVal,
                    onValueChange = { v ->
                        val snapped = if (v < 0.01f) 0.0f else v
                        voiceEngine.updateUserAudioPreferences { it.copy(vadThreshold = snapped) }
                    },
                    valueRange = 0.0f..0.8f,
                )
                Text(
                    text = "Nível do microfone ao vivo",
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.textTertiary,
                )
                Spacer(Modifier.height(4.dp))
                LinearProgressIndicator(
                    progress = { voiceState.micInputLevel.coerceIn(0f, 1f) },
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(8.dp)
                        .clip(RoundedCornerShape(4.dp)),
                    color = colors.accentMint,
                    trackColor = colors.bgBase,
                )
            }
        }

        // ── Card 1B: Testar Microfone (fora de chamada) ──
        AetherSurfaceCard {
            val vadThreshold = prefs.vadThreshold.coerceIn(0.0f, 0.8f)
            val effectiveTestThreshold = if (vadThreshold <= 0.005f) 0.015f else vadThreshold
            val passedVad = isTestingMic && micTestLevel >= effectiveTestThreshold
            val activeLevelPct = (micTestLevel * 100f).toInt().coerceIn(0, 100)
            val vadPct = (vadThreshold * 100f).toInt().coerceIn(0, 80)

            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = "Testar Microfone",
                        style = MaterialTheme.typography.titleMedium,
                        color = colors.textPrimary,
                    )
                    Spacer(Modifier.height(2.dp))
                    Text(
                        text = "Verifique a captação e o limiar VAD sem entrar em uma chamada.",
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.textSecondary,
                    )
                }
            }

            if (voiceState.status == VoiceConnectionStatus.CONNECTED) {
                Spacer(Modifier.height(6.dp))
                Text(
                    text = "Nota: há uma chamada de voz ativa. Em alguns aparelhos, o sistema pode bloquear o teste simultâneo.",
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.accentAmber,
                )
            }

            Spacer(Modifier.height(10.dp))

            val barColor = if (passedVad) colors.accentMint else colors.accentSky
            val trackBg = colors.bgBase
            val vadMarkerColor = colors.accentAmber
            val peakColor = colors.textPrimary.copy(alpha = 0.75f)
            Canvas(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(18.dp)
                    .clip(RoundedCornerShape(9.dp)),
            ) {
                val corner = CornerRadius(size.height / 2f, size.height / 2f)
                drawRoundRect(
                    color = trackBg,
                    cornerRadius = corner,
                )
                val level = micTestLevel.coerceIn(0f, 1f)
                if (level > 0f) {
                    drawRoundRect(
                        color = barColor,
                        size = Size(width = size.width * level, height = size.height),
                        cornerRadius = corner,
                    )
                }
                val peak = micTestPeak.coerceIn(0f, 1f)
                if (isTestingMic && peak > 0.02f) {
                    val peakX = (size.width * peak).coerceIn(2.dp.toPx(), size.width - 2.dp.toPx())
                    drawLine(
                        color = peakColor,
                        start = Offset(peakX, 3.dp.toPx()),
                        end = Offset(peakX, size.height - 3.dp.toPx()),
                        strokeWidth = 2.dp.toPx(),
                    )
                }
                if (vadThreshold > 0.005f) {
                    val vadX = (size.width * vadThreshold).coerceIn(2.dp.toPx(), size.width - 2.dp.toPx())
                    drawLine(
                        color = vadMarkerColor,
                        start = Offset(vadX, 0f),
                        end = Offset(vadX, size.height),
                        strokeWidth = 2.5.dp.toPx(),
                    )
                }
            }

            Spacer(Modifier.height(8.dp))
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = when {
                        !isTestingMic -> "Teste parado · Limiar VAD: $vadPct%"
                        passedVad -> "Voz detectada ($activeLevelPct% >= $vadPct%)"
                        else -> "Abaixo do limiar VAD ($activeLevelPct% / $vadPct%)"
                    },
                    style = MaterialTheme.typography.bodySmall,
                    fontWeight = if (passedVad) FontWeight.SemiBold else FontWeight.Normal,
                    color = when {
                        !isTestingMic -> colors.textTertiary
                        passedVad -> colors.accentMint
                        else -> colors.textSecondary
                    },
                )
                Text(
                    text = "Linha amarela = VAD",
                    style = MaterialTheme.typography.labelSmall,
                    color = colors.accentAmber,
                )
            }

            val currentMicError = micTestError
            if (!currentMicError.isNullOrBlank()) {
                Spacer(Modifier.height(6.dp))
                Text(
                    text = currentMicError,
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.accentPeach,
                )
            }

            Spacer(Modifier.height(10.dp))
            if (isTestingMic) {
                OutlinedButton(
                    onClick = {
                        isTestingMic = false
                        stopAndReleaseMicTest()
                        micTestLevel = 0f
                        micTestPeak = 0f
                    },
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Icon(
                        imageVector = Icons.Default.Stop,
                        contentDescription = null,
                        tint = colors.accentPeach,
                        modifier = Modifier.size(18.dp),
                    )
                    Spacer(Modifier.width(8.dp))
                    Text("Parar teste", color = colors.accentPeach)
                }
            } else {
                Button(
                    onClick = {
                        val hasPermission = context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) ==
                            PackageManager.PERMISSION_GRANTED
                        if (hasPermission) {
                            micTestError = null
                            isTestingMic = true
                        } else {
                            micPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
                        }
                    },
                    shape = RoundedCornerShape(12.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = colors.accentPrimary,
                        contentColor = colors.textPrimary,
                    ),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Icon(
                        imageVector = Icons.Default.Mic,
                        contentDescription = null,
                        modifier = Modifier.size(18.dp),
                    )
                    Spacer(Modifier.width(8.dp))
                    Text("Iniciar teste de microfone")
                }
            }
        }

        // ── Card 2: Áudio & Volume ──
        AetherSurfaceCard {
            Text(
                text = "Áudio & Volume",
                style = MaterialTheme.typography.titleMedium,
                color = colors.textPrimary,
            )
            Spacer(Modifier.height(10.dp))

            Text(
                text = "Volume geral da chamada: ${(prefs.masterOutputVolume * 100).toInt()}%",
                style = MaterialTheme.typography.bodySmall,
                color = colors.textSecondary,
            )
            AetherPurpleSlider(
                value = prefs.masterOutputVolume.coerceIn(0f, 2f),
                onValueChange = { v ->
                    voiceEngine.updateUserAudioPreferences { it.copy(masterOutputVolume = v) }
                },
                valueRange = 0f..2f,
            )

            Spacer(Modifier.height(6.dp))
            Text(
                text = "Volume do Soundboard: ${(voiceState.soundboardVolume * 100).toInt()}%",
                style = MaterialTheme.typography.bodySmall,
                color = colors.textSecondary,
            )
            AetherPurpleSlider(
                value = voiceState.soundboardVolume.coerceIn(0f, 1f),
                onValueChange = { voiceEngine.setSoundboardVolume(it) },
                valueRange = 0f..1f,
            )

            Spacer(Modifier.height(6.dp))
            VoiceToggleRow(
                label = "Sons do app (mutar / entrar / sair)",
                checked = prefs.uiSoundsEnabled,
                onCheckedChange = { v ->
                    voiceEngine.updateUserAudioPreferences { it.copy(uiSoundsEnabled = v) }
                },
            )
            VoiceToggleRow(
                label = "Abaixar volume da sala quando eu falar (Ducking)",
                checked = prefs.audioDuckingEnabled,
                onCheckedChange = { v ->
                    voiceEngine.updateUserAudioPreferences { it.copy(audioDuckingEnabled = v) }
                },
            )
            VoiceToggleRow(
                label = "Cancelamento de Eco (AEC)",
                checked = prefs.echoCancellation,
                onCheckedChange = { v ->
                    voiceEngine.updateUserAudioPreferences { it.copy(echoCancellation = v) }
                },
            )
            Spacer(Modifier.height(6.dp))
            Text(
                text = "Filtro de Ruído",
                style = MaterialTheme.typography.bodyMedium,
                fontWeight = FontWeight.Medium,
                color = colors.textPrimary,
            )
            Spacer(Modifier.height(2.dp))
            Text(
                text = when (prefs.noiseSuppressionMode) {
                    NoiseSuppressionMode.OFF -> "Desativado — áudio puro sem filtragem (ideal para música/estúdio)."
                    NoiseSuppressionMode.STANDARD -> "Padrão — supressor nativo do Android/WebRTC (leve e econômico)."
                    NoiseSuppressionMode.RNNOISE -> "RNNoise — rede neural local que remove ventilador, teclado e trânsito mantendo voz natural."
                    NoiseSuppressionMode.HYBRID -> "Híbrido — RNNoise neural + filtro nativo do sistema juntos (ambientes muito barulhentos)."
                },
                style = MaterialTheme.typography.bodySmall,
                color = colors.textSecondary,
            )
            Spacer(Modifier.height(6.dp))
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                listOf(
                    NoiseSuppressionMode.OFF to "Desativado",
                    NoiseSuppressionMode.STANDARD to "Padrão",
                    NoiseSuppressionMode.RNNOISE to "RNNoise",
                    NoiseSuppressionMode.HYBRID to "Híbrido",
                ).forEach { (nsMode, label) ->
                    FilterChip(
                        selected = prefs.noiseSuppressionMode == nsMode,
                        onClick = {
                            voiceEngine.updateUserAudioPreferences {
                                it.copy(
                                    noiseSuppressionMode = nsMode,
                                    noiseSuppression = nsMode != NoiseSuppressionMode.OFF,
                                )
                            }
                        },
                        label = { Text(label) },
                    )
                }
            }
            Spacer(Modifier.height(6.dp))
            VoiceToggleRow(
                label = "Ganho Automático (AGC)",
                checked = prefs.autoGainControl,
                onCheckedChange = { v ->
                    voiceEngine.updateUserAudioPreferences { it.copy(autoGainControl = v) }
                },
            )
            VoiceToggleRow(
                label = "Suspender áudio quando ocioso (Idle Suspend)",
                checked = prefs.idleSuspendEnabled,
                onCheckedChange = { v ->
                    voiceEngine.updateUserAudioPreferences { it.copy(idleSuspendEnabled = v) }
                },
            )
        }

        // ── Card 3: Qualidade Opus / Rede ──
        AetherSurfaceCard {
            Text(
                text = "Qualidade Opus / Rede",
                style = MaterialTheme.typography.titleMedium,
                color = colors.textPrimary,
            )
            Spacer(Modifier.height(4.dp))
            Text(
                text = "Limite da instância: até ${maxAudioBitrateKbps} kbps.",
                style = MaterialTheme.typography.bodySmall,
                color = colors.textSecondary,
            )
            Spacer(Modifier.height(10.dp))

            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                FilterChip(
                    selected = prefs.mode == AudioMode.VOICE,
                    onClick = {
                        voiceEngine.updateUserAudioPreferences { it.copy(mode = AudioMode.VOICE) }
                    },
                    label = { Text("Voz") },
                )
                FilterChip(
                    selected = prefs.mode == AudioMode.MUSIC,
                    enabled = instanceLimits.allowMusicMode,
                    onClick = {
                        voiceEngine.updateUserAudioPreferences { it.copy(mode = AudioMode.MUSIC) }
                    },
                    label = { Text("Música") },
                )
            }
            if (!instanceLimits.allowMusicMode) {
                Spacer(Modifier.height(4.dp))
                Text(
                    text = "Modo Música desabilitado pela política da instância.",
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.textTertiary,
                )
            }

            Spacer(Modifier.height(6.dp))
            VoiceToggleRow(
                label = "Áudio Estéreo",
                checked = prefs.stereo && instanceLimits.allowStereoAudio,
                enabled = instanceLimits.allowStereoAudio,
                onCheckedChange = { v ->
                    voiceEngine.updateUserAudioPreferences { it.copy(stereo = v) }
                },
            )
            VoiceToggleRow(
                label = "Bitrate automático",
                checked = prefs.bitrateAuto,
                onCheckedChange = { v ->
                    voiceEngine.updateUserAudioPreferences { it.copy(bitrateAuto = v) }
                },
            )

            if (!prefs.bitrateAuto) {
                val effectiveManual = prefs.manualBitrateKbps.coerceIn(8, maxAudioBitrateKbps)
                Text(
                    text = "Bitrate manual: $effectiveManual kbps (máx. $maxAudioBitrateKbps kbps)",
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.textSecondary,
                )
                AetherPurpleSlider(
                    value = effectiveManual.toFloat(),
                    onValueChange = { v ->
                        voiceEngine.updateUserAudioPreferences {
                            it.copy(manualBitrateKbps = v.toInt().coerceIn(8, maxAudioBitrateKbps))
                        }
                    },
                    valueRange = 8f..maxAudioBitrateKbps.toFloat(),
                )
            }

            VoiceToggleRow(
                label = "Economia de dados móveis (24 kbps)",
                checked = prefs.dataSaverMode,
                onCheckedChange = { v ->
                    voiceEngine.updateUserAudioPreferences { it.copy(dataSaverMode = v) }
                },
            )

            Spacer(Modifier.height(8.dp))
            Text(
                text = "Tamanho do pacote Opus (menor = menos atraso):",
                style = MaterialTheme.typography.bodySmall,
                color = colors.textSecondary,
            )
            Spacer(Modifier.height(6.dp))
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                listOf(10, 20, 40).forEach { ms ->
                    FilterChip(
                        selected = prefs.opusFrameSizeMs == ms,
                        onClick = {
                            voiceEngine.updateUserAudioPreferences { it.copy(opusFrameSizeMs = ms) }
                        },
                        label = { Text("${ms}ms") },
                    )
                }
            }

            Spacer(Modifier.height(10.dp))
            Text(
                text = "Buffer contra jitter (maior = mais estabilidade em redes instáveis):",
                style = MaterialTheme.typography.bodySmall,
                color = colors.textSecondary,
            )
            Spacer(Modifier.height(6.dp))
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                listOf(
                    0 to "Automático",
                    40 to "40 ms",
                    80 to "80 ms",
                    120 to "120 ms",
                ).forEach { (ms, label) ->
                    FilterChip(
                        selected = prefs.jitterBufferMs == ms,
                        onClick = {
                            voiceEngine.updateUserAudioPreferences { it.copy(jitterBufferMs = ms) }
                        },
                        label = { Text(label) },
                    )
                }
            }
        }

        // ── Card 4: Vídeo & Transmissão ──
        AetherSurfaceCard {
            Text(
                text = "Vídeo & Transmissão",
                style = MaterialTheme.typography.titleMedium,
                color = colors.textPrimary,
            )
            Spacer(Modifier.height(6.dp))
            VoiceToggleRow(
                label = "Ocultar participantes sem vídeo",
                checked = prefs.hideNonVideoParticipants,
                onCheckedChange = { v ->
                    voiceEngine.updateUserAudioPreferences { it.copy(hideNonVideoParticipants = v) }
                },
            )

            Spacer(Modifier.height(8.dp))
            val effectiveMaxFps = maxOf(
                maxFps,
                instanceLimits.allowedFramerates.maxOrNull() ?: 0,
            ).coerceIn(15, 120)
            val minVidKbps = instanceLimits.minBitrateKbps.coerceIn(250, 50000)
            val maxVidKbps = instanceLimits.maxBitrateKbps.coerceIn(minVidKbps, 50000)
            val allowedResSet = instanceLimits.allowedResolutions.map { it.trim().lowercase() }.toSet()
            val allowedFpsSet = instanceLimits.allowedFramerates.toSet()

            Text(
                text = "Qualidade do compartilhamento de tela (limite da instância: ${maxRes}p @ ${effectiveMaxFps} FPS · até ${maxVidKbps / 1000} Mbps):",
                style = MaterialTheme.typography.bodySmall,
                color = colors.textSecondary,
            )
            Spacer(Modifier.height(8.dp))
            Text(
                text = "Resolução",
                style = MaterialTheme.typography.bodySmall,
                color = colors.textTertiary,
            )
            Spacer(Modifier.height(4.dp))
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                listOf(
                    480 to "480p",
                    720 to "720p",
                    1080 to "1080p",
                    1440 to "1440p",
                    2160 to "4K",
                    0 to "Nativa",
                ).forEach { (res, label) ->
                    val enabled = if (res == 0) {
                        allowedResSet.isEmpty() || "native" in allowedResSet
                    } else if (allowedResSet.isNotEmpty()) {
                        res.toString() in allowedResSet && res <= maxRes
                    } else {
                        res <= maxRes
                    }
                    FilterChip(
                        selected = prefs.screenShareResolution == res,
                        enabled = enabled,
                        onClick = {
                            voiceEngine.updateUserAudioPreferences { it.copy(screenShareResolution = res) }
                        },
                        label = { Text(label) },
                    )
                }
            }

            Spacer(Modifier.height(8.dp))
            Text(
                text = "Taxa de quadros (FPS / Hz)",
                style = MaterialTheme.typography.bodySmall,
                color = colors.textTertiary,
            )
            Spacer(Modifier.height(4.dp))
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                listOf(15, 30, 60, 90, 120).forEach { fps ->
                    val enabled = if (allowedFpsSet.isNotEmpty()) {
                        fps in allowedFpsSet && fps <= effectiveMaxFps
                    } else {
                        fps <= effectiveMaxFps
                    }
                    FilterChip(
                        selected = prefs.screenShareFps == fps,
                        enabled = enabled,
                        onClick = {
                            voiceEngine.updateUserAudioPreferences { it.copy(screenShareFps = fps) }
                        },
                        label = { Text(if (fps == 120) "120 FPS (120Hz)" else "$fps FPS") },
                    )
                }
            }

            Spacer(Modifier.height(10.dp))
            val isAutoBitrate = prefs.screenShareBitrateKbps <= 0 || !instanceLimits.allowCustomBitrate
            val currentBitrateKbps = if (isAutoBitrate) {
                0
            } else {
                prefs.screenShareBitrateKbps.coerceIn(minVidKbps, maxVidKbps)
            }
            Text(
                text = if (isAutoBitrate) {
                    "Bitrate de vídeo: Automático (ajustado à resolução e FPS)"
                } else {
                    val mbps = currentBitrateKbps / 1000f
                    "Bitrate de vídeo: ${String.format(java.util.Locale.US, "%.1f", mbps)} Mbps ($currentBitrateKbps kbps)"
                },
                style = MaterialTheme.typography.bodySmall,
                color = colors.textTertiary,
            )
            Spacer(Modifier.height(4.dp))
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                FilterChip(
                    selected = isAutoBitrate,
                    onClick = {
                        voiceEngine.updateUserAudioPreferences { it.copy(screenShareBitrateKbps = 0) }
                    },
                    label = { Text("Automático") },
                )
                if (instanceLimits.allowCustomBitrate) {
                    listOf(2500, 5000, 8000, 12000, 20000).filter { it in minVidKbps..maxVidKbps }.forEach { kbps ->
                        FilterChip(
                            selected = !isAutoBitrate && currentBitrateKbps == kbps,
                            onClick = {
                                voiceEngine.updateUserAudioPreferences { it.copy(screenShareBitrateKbps = kbps) }
                            },
                            label = {
                                val label = if (kbps % 1000 == 0) "${kbps / 1000} Mbps" else "${kbps / 1000f} Mbps"
                                Text(label)
                            },
                        )
                    }
                }
            }
            if (instanceLimits.allowCustomBitrate && !isAutoBitrate && maxVidKbps > minVidKbps) {
                val step = instanceLimits.bitrateStepKbps.coerceAtLeast(250)
                AetherPurpleSlider(
                    value = currentBitrateKbps.toFloat().coerceIn(minVidKbps.toFloat(), maxVidKbps.toFloat()),
                    onValueChange = { v ->
                        val snapped = ((v / step).toInt() * step).coerceIn(minVidKbps, maxVidKbps)
                        voiceEngine.updateUserAudioPreferences { it.copy(screenShareBitrateKbps = snapped) }
                    },
                    valueRange = minVidKbps.toFloat()..maxVidKbps.toFloat(),
                )
            }
        }

        // ── Card 5: Malha P2P Híbrida ──
        AetherSurfaceCard {
            Text(
                text = "Malha P2P Híbrida",
                style = MaterialTheme.typography.titleMedium,
                color = colors.textPrimary,
            )
            Spacer(Modifier.height(4.dp))
            Text(
                text = "Prioriza conexão direta (peer-to-peer) entre participantes quando compensa para reduzir latência e mantém fallback automático para a instância caso a rede bloqueie ou a instância oscile.",
                style = MaterialTheme.typography.bodySmall,
                color = colors.textSecondary,
            )
            Spacer(Modifier.height(6.dp))
            VoiceToggleRow(
                label = "Habilitar P2P (latência reduzida e modo sobrevivência)",
                checked = prefs.p2pEnabled,
                onCheckedChange = { next ->
                    voiceEngine.updateUserAudioPreferences { it.copy(p2pEnabled = next) }
                },
            )
        }

        // ── Restaurar padrões de áudio ──
        OutlinedButton(
            onClick = { showResetDialog = true },
            modifier = Modifier.fillMaxWidth(),
        ) {
            Text("Restaurar padrões de áudio", color = colors.accentAmber)
        }

        Spacer(Modifier.height(16.dp))
    }

    if (showResetDialog) {
        AlertDialog(
            onDismissRequest = { showResetDialog = false },
            containerColor = colors.bgChannel,
            title = {
                Text(
                    text = "Restaurar padrões de áudio?",
                    color = colors.textPrimary,
                )
            },
            text = {
                Text(
                    text = "Todas as preferências de microfone, volume, Opus e transmissão de tela voltarão aos valores recomendados.",
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.textSecondary,
                )
            },
            confirmButton = {
                Button(
                    colors = ButtonDefaults.buttonColors(
                        containerColor = colors.accentPrimary,
                        contentColor = colors.textPrimary,
                    ),
                    onClick = {
                        voiceEngine.resetAudioPreferencesToDefault()
                        showResetDialog = false
                    },
                ) {
                    Text("Restaurar")
                }
            },
            dismissButton = {
                TextButton(onClick = { showResetDialog = false }) {
                    Text("Cancelar", color = colors.textSecondary)
                }
            },
        )
    }
}

@Composable
private fun VoiceToggleRow(
    label: String,
    checked: Boolean,
    enabled: Boolean = true,
    onCheckedChange: (Boolean) -> Unit,
) {
    val colors = LocalAetherColors.current
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Text(
            text = label,
            color = if (enabled) colors.textPrimary else colors.textTertiary,
            style = MaterialTheme.typography.bodyMedium,
            modifier = Modifier
                .weight(1f)
                .padding(end = 12.dp),
        )
        Switch(
            checked = checked,
            enabled = enabled,
            onCheckedChange = onCheckedChange,
        )
    }
}
