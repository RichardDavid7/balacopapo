package com.backspace.feature.soundboard

import android.media.AudioAttributes
import android.media.MediaPlayer
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.VolumeOff
import androidx.compose.material.icons.automirrored.filled.VolumeUp
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.filled.Folder
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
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
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.backspace.core.designsystem.AetherPurpleSlider
import com.backspace.core.designsystem.AetherSurfaceCard
import com.backspace.core.designsystem.AetherTheme
import com.backspace.core.model.SoundboardListResponse
import com.backspace.core.model.SoundboardSound
import com.backspace.core.model.SoundboardUrlValidator
import com.backspace.core.model.UploadUrlResolver
import com.backspace.core.network.BackspaceRestClient
import com.backspace.core.voice.BackspaceVoiceEngine
import java.util.Locale
import kotlin.math.abs
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun SoundboardScreen(
    instanceUrl: String,
    jwtToken: String,
    spaceId: String,
    restClient: BackspaceRestClient,
    voiceEngine: BackspaceVoiceEngine,
    title: String,
    searchPlaceholder: String,
    volumeLabel: String,
    emptyText: String,
    onBack: () -> Unit,
) {
    val colors = AetherTheme.colors
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val voiceState by voiceEngine.state.collectAsStateWithLifecycle()

    var data by remember { mutableStateOf<SoundboardListResponse?>(null) }
    var isLoading by remember { mutableStateOf(true) }
    var isUploading by remember { mutableStateOf(false) }
    var errorText by remember { mutableStateOf<String?>(null) }
    var query by remember { mutableStateOf("") }
    var editingSound by remember { mutableStateOf<SoundboardSound?>(null) }
    var soundPendingDelete by remember { mutableStateOf<SoundboardSound?>(null) }
    var pendingUploadUri by remember { mutableStateOf<Uri?>(null) }
    var uploadName by remember { mutableStateOf("") }
    var uploadEmoji by remember { mutableStateOf("🔊") }
    var uploadFolder by remember { mutableStateOf("") }
    var uploadDetectedDurationMs by remember { mutableStateOf<Long?>(null) }
    var uploadTrimStart by remember { mutableStateOf("0.0") }
    var uploadTrimEnd by remember { mutableStateOf("") }
    var uploadGain by remember { mutableFloatStateOf(1.0f) }
    var uploadNormalize by remember { mutableStateOf(false) }

    // Estado de seções / pastas recolhíveis (por chave: "scope:space", "scope:instance", "folder:...")
    var collapsedKeys by remember { mutableStateOf<Set<String>>(emptySet()) }

    // Mutar rápido: guarda o último volume > 0 para restaurar com 1 toque
    var lastNonZeroVolume by remember {
        mutableFloatStateOf(voiceState.soundboardVolume.takeIf { it > 0.01f } ?: 0.8f)
    }

    // Player exclusivo para prévia local (nunca dispara DataChannel para a call!)
    var previewPlayer by remember { mutableStateOf<MediaPlayer?>(null) }
    var previewingSoundId by remember { mutableStateOf<String?>(null) }
    var previewStopJob by remember { mutableStateOf<Job?>(null) }

    fun stopLocalPreview() {
        previewStopJob?.cancel()
        previewStopJob = null
        val mp = previewPlayer
        previewPlayer = null
        previewingSoundId = null
        if (mp != null) {
            runCatching {
                if (mp.isPlaying) mp.stop()
            }
            runCatching { mp.release() }
        }
    }

    fun toggleRemoteLocalPreview(sound: SoundboardSound) {
        if (previewingSoundId == sound.id) {
            stopLocalPreview()
            return
        }
        stopLocalPreview()

        val relUrl = sound.resolvedFileUrl
        if (!SoundboardUrlValidator.isSafeFileUrl(relUrl)) {
            errorText = "URL de áudio inválida para prévia local."
            return
        }
        val fullUrl = "${instanceUrl.trimEnd('/')}$relUrl"
        if (!UploadUrlResolver.isSameOriginAsInstance(fullUrl, instanceUrl)) {
            errorText = "Prévia bloqueada: origem externa não confiável."
            return
        }

        val baseVol = if (voiceState.soundboardVolume > 0.01f) voiceState.soundboardVolume else 0.75f
        val effectiveVol = (baseVol * sound.volume.toFloat()).coerceIn(0f, 1f)
        val headers = if (jwtToken.isNotBlank() && UploadUrlResolver.isSameOriginAsInstance(fullUrl, instanceUrl)) {
            mapOf("Authorization" to "Bearer $jwtToken")
        } else {
            emptyMap()
        }

        val mp = MediaPlayer().apply {
            setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                    .build(),
            )
            setVolume(effectiveVol, effectiveVol)
            setOnPreparedListener { it.start() }
            setOnCompletionListener { stopLocalPreview() }
            setOnErrorListener { _, _, _ ->
                stopLocalPreview()
                errorText = "Não foi possível reproduzir a prévia local."
                true
            }
        }
        previewPlayer = mp
        previewingSoundId = sound.id
        runCatching {
            mp.setDataSource(context, Uri.parse(fullUrl), headers)
            mp.prepareAsync()
        }.onFailure { err ->
            stopLocalPreview()
            errorText = err.message ?: "Erro ao carregar prévia local."
        }
    }

    fun toggleUploadClipPreview(uri: Uri, startSec: Float, endSec: Float?, gain: Float) {
        val uploadPreviewKey = "__upload_preview__"
        if (previewingSoundId == uploadPreviewKey) {
            stopLocalPreview()
            return
        }
        stopLocalPreview()

        val startMs = (startSec.coerceAtLeast(0f) * 1000f).toInt()
        val endMs = endSec?.takeIf { it > startSec }?.let { (it * 1000f).toInt() }
        val previewVol = gain.coerceIn(0.2f, 1.0f)

        val mp = MediaPlayer().apply {
            setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                    .build(),
            )
            setVolume(previewVol, previewVol)
            setOnPreparedListener { prepared ->
                if (startMs > 0) {
                    runCatching { prepared.seekTo(startMs) }
                }
                prepared.start()
                if (endMs != null && endMs > startMs) {
                    val clipMs = (endMs - startMs).toLong().coerceAtLeast(150L)
                    previewStopJob = scope.launch {
                        delay(clipMs)
                        stopLocalPreview()
                    }
                }
            }
            setOnCompletionListener { stopLocalPreview() }
            setOnErrorListener { _, _, _ ->
                stopLocalPreview()
                true
            }
        }
        previewPlayer = mp
        previewingSoundId = uploadPreviewKey
        runCatching {
            mp.setDataSource(context, uri)
            mp.prepareAsync()
        }.onFailure {
            stopLocalPreview()
        }
    }

    DisposableEffect(Unit) {
        onDispose {
            stopLocalPreview()
        }
    }

    fun reload() {
        scope.launch {
            isLoading = true
            errorText = null
            runCatching {
                restClient.getSoundboard(instanceUrl, jwtToken, spaceId)
            }.onSuccess { resp ->
                data = resp
            }.onFailure { err ->
                errorText = err.message
            }
            isLoading = false
        }
    }

    val audioPicker = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.GetContent(),
    ) { uri: Uri? ->
        if (uri != null) {
            stopLocalPreview()
            pendingUploadUri = uri
            var guessedName = "Som"
            context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                if (c.moveToFirst()) {
                    val idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (idx >= 0) guessedName = (c.getString(idx) ?: guessedName).substringBeforeLast('.')
                }
            }
            uploadName = guessedName.take(40)
            uploadEmoji = "🔊"
            uploadFolder = ""
            uploadDetectedDurationMs = null
            uploadTrimStart = "0.0"
            uploadTrimEnd = ""
            uploadGain = 1.0f
            uploadNormalize = false
        }
    }

    LaunchedEffect(pendingUploadUri) {
        val uri = pendingUploadUri ?: return@LaunchedEffect
        val probedMs = withContext(Dispatchers.IO) {
            SoundboardAudioProcessor.probeDurationMs(context, uri)
        }
        uploadDetectedDurationMs = probedMs
        if (probedMs != null && probedMs > 0L) {
            uploadTrimStart = "0.0"
            uploadTrimEnd = String.format(Locale.US, "%.1f", probedMs / 1000.0)
        }
    }

    LaunchedEffect(spaceId) {
        reload()
    }

    val canManage = (data?.canManageScope == true) || (data?.canManageInstance == true)

    // Dialog de Upload de novo som com recorte, ganho padrão (0.2x..2.0x), normalização e prévia local
    val uploadUri = pendingUploadUri
    if (uploadUri != null) {
        val parsedStart = uploadTrimStart.replace(',', '.').toFloatOrNull()?.coerceAtLeast(0f) ?: 0f
        val parsedEnd = uploadTrimEnd.replace(',', '.').toFloatOrNull()
        val detectedDurationSec = uploadDetectedDurationMs?.let { it / 1000f }
        val trimInvalid = parsedEnd != null && parsedEnd <= parsedStart
        val isPreviewingUpload = previewingSoundId == "__upload_preview__"

        AlertDialog(
            onDismissRequest = {
                if (!isUploading) {
                    stopLocalPreview()
                    pendingUploadUri = null
                }
            },
            containerColor = colors.bgChannel,
            title = { Text("Adicionar som ao Soundboard", color = colors.textPrimary) },
            text = {
                Column(
                    modifier = Modifier.verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    OutlinedTextField(
                        value = uploadName,
                        onValueChange = { uploadName = it.take(40) },
                        label = { Text("Nome") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    OutlinedTextField(
                        value = uploadEmoji,
                        onValueChange = { uploadEmoji = it.take(8) },
                        label = { Text("Emoji") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    OutlinedTextField(
                        value = uploadFolder,
                        onValueChange = { uploadFolder = it.take(32) },
                        label = { Text("Pasta (opcional)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )

                    // Seção de Recorte (início / fim em segundos)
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
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    text = "Recorte e Volume",
                                    style = MaterialTheme.typography.titleSmall,
                                    color = colors.textPrimary,
                                )
                                if (detectedDurationSec != null) {
                                    Text(
                                        text = "Total: ${String.format(Locale.US, "%.1fs", detectedDurationSec)}",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = colors.accentSky,
                                    )
                                }
                            }

                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                OutlinedTextField(
                                    value = uploadTrimStart,
                                    onValueChange = { uploadTrimStart = it.take(8) },
                                    label = { Text("Início (s)") },
                                    singleLine = true,
                                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                                    modifier = Modifier.weight(1f),
                                )
                                OutlinedTextField(
                                    value = uploadTrimEnd,
                                    onValueChange = { uploadTrimEnd = it.take(8) },
                                    label = { Text("Fim (s)") },
                                    singleLine = true,
                                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                                    modifier = Modifier.weight(1f),
                                )
                            }

                            if (trimInvalid) {
                                Text(
                                    text = "O tempo final deve ser maior que o tempo inicial.",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = colors.accentPeach,
                                )
                            } else if (parsedEnd != null) {
                                val clipLen = (parsedEnd - parsedStart).coerceAtLeast(0f)
                                Text(
                                    text = "Trecho selecionado: ${String.format(Locale.US, "%.1fs", clipLen)}",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = colors.textSecondary,
                                )
                            }

                            Text(
                                text = "Ganho / Volume padrão: ${String.format(Locale.US, "%.2fx", uploadGain)} (${(uploadGain * 100).toInt()}%)",
                                style = MaterialTheme.typography.bodySmall,
                                color = colors.textSecondary,
                            )
                            AetherPurpleSlider(
                                value = uploadGain,
                                onValueChange = { uploadGain = it.coerceIn(0.2f, 2.0f) },
                                valueRange = 0.2f..2.0f,
                            )

                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween,
                            ) {
                                Column(modifier = Modifier.weight(1f).padding(end = 8.dp)) {
                                    Text(
                                        text = "Normalizar volume ao enviar",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = colors.textPrimary,
                                    )
                                    Text(
                                        text = "Equilibra o pico do áudio antes de aplicar o ganho",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = colors.textTertiary,
                                    )
                                }
                                Switch(
                                    checked = uploadNormalize,
                                    onCheckedChange = { uploadNormalize = it },
                                )
                            }

                            OutlinedButton(
                                onClick = {
                                    toggleUploadClipPreview(
                                        uri = uploadUri,
                                        startSec = parsedStart,
                                        endSec = parsedEnd,
                                        gain = uploadGain,
                                    )
                                },
                                enabled = !trimInvalid,
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Icon(
                                    imageVector = if (isPreviewingUpload) Icons.Default.Stop else Icons.Default.PlayArrow,
                                    contentDescription = null,
                                    tint = if (isPreviewingUpload) colors.accentPeach else colors.accentSky,
                                    modifier = Modifier.size(18.dp),
                                )
                                Spacer(Modifier.width(6.dp))
                                Text(
                                    text = if (isPreviewingUpload) "Parar prévia do recorte" else "Ouvir prévia local",
                                    color = if (isPreviewingUpload) colors.accentPeach else colors.accentSky,
                                )
                            }
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(
                    enabled = !isUploading && !trimInvalid,
                    onClick = {
                        val targetUri = uploadUri
                        val cleanName = uploadName.trim().ifBlank { "Som" }
                        val cleanEmoji = uploadEmoji.trim().ifBlank { "🔊" }
                        val cleanFolder = uploadFolder.trim().ifBlank { null }
                        val startSecToUse = parsedStart
                        val endSecToUse = parsedEnd
                        val gainToUse = uploadGain
                        val normalizeToUse = uploadNormalize
                        val origDurSec = detectedDurationSec

                        stopLocalPreview()
                        isUploading = true
                        pendingUploadUri = null

                        scope.launch {
                            errorText = null
                            runCatching {
                                val (fileName, mimeType, bytes) = withContext(Dispatchers.IO) {
                                    val resolver = context.contentResolver
                                    var fname = "sound.mp3"
                                    resolver.query(targetUri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                                        if (c.moveToFirst()) {
                                            val idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                                            if (idx >= 0) fname = c.getString(idx) ?: fname
                                        }
                                    }
                                    val needsTrim = startSecToUse > 0.05f ||
                                        (endSecToUse != null && (origDurSec == null || endSecToUse < origDurSec - 0.1f))
                                    val needsDsp = needsTrim || normalizeToUse || abs(gainToUse - 1.0f) > 0.02f

                                    val processed = if (needsDsp) {
                                        SoundboardAudioProcessor.processTrimAndNormalizeToWav(
                                            context = context,
                                            uri = targetUri,
                                            baseFileName = fname,
                                            startSec = startSecToUse,
                                            endSec = endSecToUse,
                                            gain = gainToUse,
                                            normalize = normalizeToUse,
                                        )
                                    } else {
                                        null
                                    }

                                    if (processed != null) {
                                        Triple(processed.fileName, processed.mimeType, processed.bytes)
                                    } else {
                                        val mime = resolver.getType(targetUri) ?: "audio/mpeg"
                                        val dataBytes = resolver.openInputStream(targetUri)?.use { it.readBytes() }
                                            ?: throw IllegalStateException("Não foi possível ler o áudio")
                                        Triple(fname, mime, dataBytes)
                                    }
                                }
                                if (bytes.size > SoundboardAudioProcessor.MAX_SOUNDBOARD_BYTES) {
                                    throw IllegalStateException("O áudio excede o limite de 5 MB. Recorte um trecho menor.")
                                }
                                restClient.uploadSoundboardSound(
                                    instanceUrl = instanceUrl,
                                    token = jwtToken,
                                    spaceId = spaceId,
                                    name = cleanName,
                                    emoji = cleanEmoji,
                                    folder = cleanFolder,
                                    fileName = fileName,
                                    mimeType = mimeType,
                                    bytes = bytes,
                                )
                            }.onSuccess { reload() }
                                .onFailure { errorText = it.message }
                            isUploading = false
                        }
                    },
                ) {
                    Text(if (isUploading) "Enviando..." else "Enviar", color = colors.accentMint)
                }
            },
            dismissButton = {
                TextButton(
                    enabled = !isUploading,
                    onClick = {
                        stopLocalPreview()
                        pendingUploadUri = null
                    },
                ) {
                    Text("Cancelar", color = colors.textSecondary)
                }
            },
        )
    }

    // Dialog de Editar / Excluir som (toque longo)
    val editTarget = editingSound
    if (editTarget != null) {
        var editName by remember(editTarget.id) { mutableStateOf(editTarget.name) }
        var editEmoji by remember(editTarget.id) { mutableStateOf(editTarget.emoji) }
        var editFolder by remember(editTarget.id) { mutableStateOf(editTarget.folder.orEmpty()) }
        AlertDialog(
            onDismissRequest = { editingSound = null },
            containerColor = colors.bgChannel,
            title = { Text("Gerenciar som", color = colors.textPrimary) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = editName,
                        onValueChange = { editName = it.take(40) },
                        label = { Text("Nome") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    OutlinedTextField(
                        value = editEmoji,
                        onValueChange = { editEmoji = it.take(8) },
                        label = { Text("Emoji") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    OutlinedTextField(
                        value = editFolder,
                        onValueChange = { editFolder = it.take(32) },
                        label = { Text("Pasta (opcional)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    TextButton(
                        onClick = {
                            editingSound = null
                            soundPendingDelete = editTarget
                        },
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text("Excluir som", color = colors.accentPeach)
                    }
                }
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        val id = editTarget.id
                        val n = editName.trim().ifBlank { editTarget.name }
                        val e = editEmoji.trim().ifBlank { "🔊" }
                        val f = editFolder.trim().ifBlank { null }
                        editingSound = null
                        scope.launch {
                            runCatching {
                                restClient.updateSoundboardSound(instanceUrl, jwtToken, id, n, e, f)
                            }.onSuccess { reload() }
                                .onFailure { errorText = it.message }
                        }
                    },
                ) {
                    Text("Salvar", color = colors.accentPrimary)
                }
            },
            dismissButton = {
                TextButton(onClick = { editingSound = null }) {
                    Text("Cancelar", color = colors.textSecondary)
                }
            },
        )
    }

    val deleteTarget = soundPendingDelete
    if (deleteTarget != null) {
        AlertDialog(
            onDismissRequest = { soundPendingDelete = null },
            containerColor = colors.bgChannel,
            title = { Text("Excluir som?", color = colors.textPrimary) },
            text = {
                Text(
                    text = "Tem certeza que deseja excluir \"${deleteTarget.name}\" do Soundboard? Esta ação não pode ser desfeita.",
                    color = colors.textSecondary,
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        val id = deleteTarget.id
                        soundPendingDelete = null
                        scope.launch {
                            runCatching {
                                restClient.deleteSoundboardSound(instanceUrl, jwtToken, id)
                            }.onSuccess { reload() }
                                .onFailure { errorText = it.message }
                        }
                    },
                ) {
                    Text("Excluir", color = colors.accentPeach)
                }
            },
            dismissButton = {
                TextButton(onClick = { soundPendingDelete = null }) {
                    Text("Cancelar", color = colors.textSecondary)
                }
            },
        )
    }

    val filteredSpaceSounds = remember(data, query) {
        val raw = data?.scopedSounds?.filterNot { it.hidden }.orEmpty()
        filterSoundsByQuery(raw, query)
    }
    val filteredInstanceSounds = remember(data, query) {
        val allowed = data?.spaceSettings?.allowInstanceSounds != false
        val raw = if (allowed) data?.instanceSounds?.filterNot { it.hidden }.orEmpty() else emptyList()
        filterSoundsByQuery(raw, query)
    }
    val totalFilteredCount = filteredSpaceSounds.size + filteredInstanceSounds.size

    fun toggleCollapse(key: String) {
        collapsedKeys = if (collapsedKeys.contains(key)) {
            collapsedKeys - key
        } else {
            collapsedKeys + key
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.bgBase)
            .systemBarsPadding()
            .padding(16.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = onBack) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                        contentDescription = "Voltar",
                        tint = colors.textPrimary,
                    )
                }
                Text(
                    text = title,
                    style = MaterialTheme.typography.titleLarge,
                    color = colors.textPrimary,
                )
            }
            if (canManage) {
                IconButton(
                    enabled = !isUploading,
                    onClick = { audioPicker.launch("audio/*") },
                ) {
                    Icon(
                        imageVector = Icons.Default.Add,
                        contentDescription = "Adicionar som",
                        tint = colors.accentPrimary,
                    )
                }
            }
        }

        Spacer(Modifier.height(8.dp))

        // Card de Volume do Soundboard com botão de Mutar Rápido (0% <-> volume anterior)
        val isSbMuted = voiceState.soundboardVolume <= 0.01f
        AetherSurfaceCard {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    IconButton(
                        onClick = {
                            if (isSbMuted) {
                                voiceEngine.setSoundboardVolume(lastNonZeroVolume.coerceIn(0.1f, 1f))
                            } else {
                                lastNonZeroVolume = voiceState.soundboardVolume.coerceIn(0.1f, 1f)
                                voiceEngine.setSoundboardVolume(0f)
                            }
                        },
                        modifier = Modifier
                            .size(36.dp)
                            .clip(CircleShape)
                            .background(
                                if (isSbMuted) colors.accentPeach.copy(alpha = 0.2f) else colors.bgElevated,
                            ),
                    ) {
                        Icon(
                            imageVector = if (isSbMuted) Icons.AutoMirrored.Filled.VolumeOff else Icons.AutoMirrored.Filled.VolumeUp,
                            contentDescription = if (isSbMuted) "Restaurar volume do Soundboard" else "Mutar Soundboard",
                            tint = if (isSbMuted) colors.accentPeach else colors.accentPrimary,
                            modifier = Modifier.size(20.dp),
                        )
                    }
                    Column {
                        Text(
                            text = "$volumeLabel: ${(voiceState.soundboardVolume * 100).toInt()}%",
                            style = MaterialTheme.typography.bodySmall,
                            color = if (isSbMuted) colors.accentPeach else colors.textSecondary,
                        )
                        if (isSbMuted) {
                            Text(
                                text = "Mudo rápido ativo (toque no ícone para restaurar)",
                                style = MaterialTheme.typography.labelSmall,
                                color = colors.textTertiary,
                            )
                        }
                    }
                }
                Surface(
                    onClick = {
                        if (isSbMuted) {
                            voiceEngine.setSoundboardVolume(lastNonZeroVolume.coerceIn(0.1f, 1f))
                        } else {
                            lastNonZeroVolume = voiceState.soundboardVolume.coerceIn(0.1f, 1f)
                            voiceEngine.setSoundboardVolume(0f)
                        }
                    },
                    shape = RoundedCornerShape(10.dp),
                    color = if (isSbMuted) colors.accentMint.copy(alpha = 0.16f) else colors.accentPeach.copy(alpha = 0.16f),
                    border = BorderStroke(
                        width = 1.dp,
                        color = if (isSbMuted) colors.accentMint.copy(alpha = 0.45f) else colors.accentPeach.copy(alpha = 0.45f),
                    ),
                ) {
                    Text(
                        text = if (isSbMuted) "Restaurar" else "Mutar",
                        style = MaterialTheme.typography.labelSmall,
                        color = if (isSbMuted) colors.accentMint else colors.accentPeach,
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
                    )
                }
            }
            AetherPurpleSlider(
                value = voiceState.soundboardVolume,
                onValueChange = { v ->
                    if (v > 0.01f) {
                        lastNonZeroVolume = v
                    }
                    voiceEngine.setSoundboardVolume(v)
                },
                valueRange = 0f..1f,
            )
            val lastEvent = voiceState.lastSoundboardEvent
            if (!lastEvent.isNullOrBlank()) {
                Text(
                    text = lastEvent,
                    style = MaterialTheme.typography.labelMedium,
                    color = colors.accentMint,
                )
            }
        }

        Spacer(Modifier.height(10.dp))

        OutlinedTextField(
            value = query,
            onValueChange = { query = it },
            placeholder = { Text(searchPlaceholder) },
            singleLine = true,
            modifier = Modifier.fillMaxWidth(),
        )

        Spacer(Modifier.height(12.dp))

        if (isUploading) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(bottom = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                CircularProgressIndicator(
                    color = colors.accentPrimary,
                    modifier = Modifier.size(18.dp),
                    strokeWidth = 2.dp,
                )
                Text(
                    text = "Processando e enviando som...",
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.accentSky,
                )
            }
        }

        val currentError = errorText
        when {
            isLoading -> {
                CircularProgressIndicator(
                    color = colors.accentPrimary,
                    modifier = Modifier.align(Alignment.CenterHorizontally),
                )
            }
            !currentError.isNullOrBlank() && totalFilteredCount == 0 -> {
                Text(text = currentError, color = colors.accentPeach)
            }
            totalFilteredCount == 0 -> {
                AetherSurfaceCard {
                    Text(text = emptyText, color = colors.textSecondary)
                }
            }
            else -> {
                if (!currentError.isNullOrBlank()) {
                    Text(
                        text = currentError,
                        color = colors.accentPeach,
                        style = MaterialTheme.typography.bodySmall,
                        modifier = Modifier.padding(bottom = 8.dp),
                    )
                }

                val spaceFolders = remember(filteredSpaceSounds) { groupByFolder(filteredSpaceSounds) }
                val instanceFolders = remember(filteredInstanceSounds) { groupByFolder(filteredInstanceSounds) }

                LazyVerticalGrid(
                    columns = GridCells.Fixed(2),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                    modifier = Modifier.weight(1f),
                ) {
                    // Seção 1: Sons do Grupo (recolhível com contagem + subpastas recolhíveis)
                    if (filteredSpaceSounds.isNotEmpty()) {
                        val scopeKey = "scope:space"
                        val scopeCollapsed = collapsedKeys.contains(scopeKey)
                        item(key = scopeKey, span = { GridItemSpan(maxLineSpan) }) {
                            CollapsibleSectionHeader(
                                title = "Sons do Grupo",
                                count = filteredSpaceSounds.size,
                                collapsed = scopeCollapsed,
                                isSubfolder = false,
                                onToggle = { toggleCollapse(scopeKey) },
                            )
                        }
                        if (!scopeCollapsed) {
                            val showSubfolders = spaceFolders.size > 1 || (spaceFolders.size == 1 && spaceFolders.first().first != null)
                            spaceFolders.forEach { (folderLabel, folderSounds) ->
                                val folderKey = "folder:space:${folderLabel ?: "__root__"}"
                                val folderCollapsed = showSubfolders && collapsedKeys.contains(folderKey)
                                if (showSubfolders) {
                                    item(key = folderKey, span = { GridItemSpan(maxLineSpan) }) {
                                        CollapsibleSectionHeader(
                                            title = folderLabel ?: "Sem pasta",
                                            count = folderSounds.size,
                                            collapsed = folderCollapsed,
                                            isSubfolder = true,
                                            onToggle = { toggleCollapse(folderKey) },
                                        )
                                    }
                                }
                                if (!folderCollapsed) {
                                    items(folderSounds, key = { "space:${it.id}" }) { sound ->
                                        SoundboardCardItem(
                                            sound = sound,
                                            isPreviewing = previewingSoundId == sound.id,
                                            canManage = canManage,
                                            onPlayToRoom = { voiceEngine.playSoundboardSound(sound) },
                                            onToggleLocalPreview = { toggleRemoteLocalPreview(sound) },
                                            onLongPressManage = { editingSound = sound },
                                        )
                                    }
                                }
                            }
                        }
                    }

                    // Seção 2: Sons da Instância (recolhível com contagem + subpastas recolhíveis)
                    if (filteredInstanceSounds.isNotEmpty()) {
                        val scopeKey = "scope:instance"
                        val scopeCollapsed = collapsedKeys.contains(scopeKey)
                        item(key = scopeKey, span = { GridItemSpan(maxLineSpan) }) {
                            CollapsibleSectionHeader(
                                title = "Sons da Instância",
                                count = filteredInstanceSounds.size,
                                collapsed = scopeCollapsed,
                                isSubfolder = false,
                                onToggle = { toggleCollapse(scopeKey) },
                            )
                        }
                        if (!scopeCollapsed) {
                            val showSubfolders = instanceFolders.size > 1 || (instanceFolders.size == 1 && instanceFolders.first().first != null)
                            instanceFolders.forEach { (folderLabel, folderSounds) ->
                                val folderKey = "folder:instance:${folderLabel ?: "__root__"}"
                                val folderCollapsed = showSubfolders && collapsedKeys.contains(folderKey)
                                if (showSubfolders) {
                                    item(key = folderKey, span = { GridItemSpan(maxLineSpan) }) {
                                        CollapsibleSectionHeader(
                                            title = folderLabel ?: "Sem pasta",
                                            count = folderSounds.size,
                                            collapsed = folderCollapsed,
                                            isSubfolder = true,
                                            onToggle = { toggleCollapse(folderKey) },
                                        )
                                    }
                                }
                                if (!folderCollapsed) {
                                    items(folderSounds, key = { "inst:${it.id}" }) { sound ->
                                        SoundboardCardItem(
                                            sound = sound,
                                            isPreviewing = previewingSoundId == sound.id,
                                            canManage = data?.canManageInstance == true,
                                            onPlayToRoom = { voiceEngine.playSoundboardSound(sound) },
                                            onToggleLocalPreview = { toggleRemoteLocalPreview(sound) },
                                            onLongPressManage = { editingSound = sound },
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

private fun filterSoundsByQuery(sounds: List<SoundboardSound>, query: String): List<SoundboardSound> {
    if (query.isBlank()) return sounds
    val q = query.trim().lowercase()
    return sounds.filter { sound ->
        val f = sound.folder
        sound.name.lowercase().contains(q) || (!f.isNullOrBlank() && f.lowercase().contains(q))
    }
}

private fun groupByFolder(sounds: List<SoundboardSound>): List<Pair<String?, List<SoundboardSound>>> {
    val grouped = LinkedHashMap<String?, MutableList<SoundboardSound>>()
    for (s in sounds) {
        val key = s.folder?.trim()?.takeIf { it.isNotEmpty() }
        grouped.getOrPut(key) { mutableListOf() }.add(s)
    }
    return grouped.entries
        .sortedWith(compareBy<Map.Entry<String?, MutableList<SoundboardSound>>>({ it.key == null }, { it.key?.lowercase().orEmpty() }))
        .map { it.key to it.value.toList() }
}

@Composable
private fun CollapsibleSectionHeader(
    title: String,
    count: Int,
    collapsed: Boolean,
    isSubfolder: Boolean,
    onToggle: () -> Unit,
) {
    val colors = AetherTheme.colors
    Surface(
        shape = RoundedCornerShape(12.dp),
        color = if (isSubfolder) colors.bgElevated.copy(alpha = 0.7f) else colors.bgChannel,
        border = BorderStroke(1.dp, colors.borderSoft),
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onToggle),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = if (isSubfolder) 12.dp else 14.dp, vertical = if (isSubfolder) 8.dp else 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                modifier = Modifier.weight(1f),
            ) {
                Icon(
                    imageVector = if (collapsed) Icons.Default.ChevronRight else Icons.Default.ExpandMore,
                    contentDescription = if (collapsed) "Expandir $title" else "Recolher $title",
                    tint = if (isSubfolder) colors.textSecondary else colors.accentPrimary,
                    modifier = Modifier.size(20.dp),
                )
                if (isSubfolder) {
                    Icon(
                        imageVector = Icons.Default.Folder,
                        contentDescription = null,
                        tint = colors.accentSky,
                        modifier = Modifier.size(16.dp),
                    )
                }
                Text(
                    text = title,
                    style = if (isSubfolder) MaterialTheme.typography.labelLarge else MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.SemiBold,
                    color = colors.textPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            Surface(
                shape = RoundedCornerShape(10.dp),
                color = colors.bgBase,
                border = BorderStroke(1.dp, colors.borderSoft),
            ) {
                Text(
                    text = "$count",
                    style = MaterialTheme.typography.labelSmall,
                    color = colors.textSecondary,
                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
                )
            }
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun SoundboardCardItem(
    sound: SoundboardSound,
    isPreviewing: Boolean,
    canManage: Boolean,
    onPlayToRoom: () -> Unit,
    onToggleLocalPreview: () -> Unit,
    onLongPressManage: () -> Unit,
) {
    val colors = AetherTheme.colors
    val folderLabel = sound.folder
    AetherSurfaceCard(
        modifier = Modifier.combinedClickable(
            onClick = onPlayToRoom,
            onLongClick = {
                if (canManage) onLongPressManage()
            },
        ),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Text(
                text = sound.emoji.ifBlank { "🔊" },
                style = MaterialTheme.typography.headlineSmall,
            )
            // Botão de Prévia Local (toca apenas localmente, sem disparar DataChannel para a call)
            Surface(
                onClick = onToggleLocalPreview,
                shape = CircleShape,
                color = if (isPreviewing) colors.accentPeach.copy(alpha = 0.22f) else colors.bgElevated,
                border = BorderStroke(
                    width = 1.dp,
                    color = if (isPreviewing) colors.accentPeach.copy(alpha = 0.6f) else colors.borderSoft,
                ),
                modifier = Modifier.size(32.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxSize(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.Center,
                ) {
                    Icon(
                        imageVector = if (isPreviewing) Icons.Default.Stop else Icons.Default.PlayArrow,
                        contentDescription = if (isPreviewing) "Parar prévia local" else "Prévia local",
                        tint = if (isPreviewing) colors.accentPeach else colors.accentSky,
                        modifier = Modifier.size(18.dp),
                    )
                }
            }
        }
        Spacer(Modifier.height(6.dp))
        Text(
            text = sound.name,
            style = MaterialTheme.typography.titleSmall,
            color = colors.textPrimary,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (!folderLabel.isNullOrBlank()) {
                Text(
                    text = folderLabel,
                    style = MaterialTheme.typography.labelSmall,
                    color = colors.textTertiary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
            } else {
                Spacer(Modifier.weight(1f))
            }
            if (sound.durationMs > 0) {
                Text(
                    text = String.format(Locale.US, "%.1fs", sound.durationMs / 1000.0),
                    style = MaterialTheme.typography.labelSmall,
                    color = colors.textTertiary,
                )
            }
        }
    }
}
