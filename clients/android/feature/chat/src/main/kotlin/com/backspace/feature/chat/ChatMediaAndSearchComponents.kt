package com.backspace.feature.chat

import android.app.DownloadManager
import android.content.Context
import android.media.MediaPlayer
import android.net.Uri
import android.os.Environment
import android.widget.MediaController
import android.widget.Toast
import android.widget.VideoView
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AudioFile
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import coil.compose.AsyncImage
import coil.request.ImageRequest
import com.backspace.core.designsystem.AetherAvatar
import com.backspace.core.designsystem.AetherPrimaryButton
import com.backspace.core.designsystem.AetherSurfaceCard
import com.backspace.core.designsystem.AetherTheme
import com.backspace.core.model.Message
import com.backspace.core.model.SearchQueryParser
import com.backspace.core.model.UploadUrlResolver
import com.backspace.core.network.BackspaceRestClient
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

fun saveMediaToDownloads(
    context: Context,
    url: String,
    instanceUrl: String,
    jwtToken: String,
    fileName: String,
    mimeType: String? = null,
) {
    val cleanUrl = url.trim()
    if (cleanUrl.isBlank()) return
    val safeName = fileName.trim().ifBlank { "balacopapo_arquivo" }
        .replace(Regex("""[\\/:*?"<>|]"""), "_")
    runCatching {
        val req = DownloadManager.Request(Uri.parse(cleanUrl))
            .setTitle(safeName)
            .setDescription("Baixando pelo Balacopapo")
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
            .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, safeName)
        if (jwtToken.isNotBlank() && UploadUrlResolver.isSameOriginAsInstance(cleanUrl, instanceUrl)) {
            req.addRequestHeader("Authorization", "Bearer $jwtToken")
        }
        if (!mimeType.isNullOrBlank()) {
            req.setMimeType(mimeType)
        }
        val dm = context.getSystemService(Context.DOWNLOAD_SERVICE) as? DownloadManager
            ?: error("Gerenciador de downloads indisponível")
        dm.enqueue(req)
    }.onSuccess {
        Toast.makeText(context, "Download iniciado: $safeName", Toast.LENGTH_SHORT).show()
    }.onFailure { err ->
        Toast.makeText(context, err.message ?: "Erro ao salvar mídia.", Toast.LENGTH_SHORT).show()
    }
}

private fun formatDurationMs(ms: Int): String {
    val totalSec = (ms / 1000).coerceAtLeast(0)
    val min = totalSec / 60
    val sec = totalSec % 60
    return "%d:%02d".format(min, sec)
}

/**
 * Gerenciador singleton de reprodução inline de áudio no chat:
 * garante no máximo 1 `MediaPlayer` ativo por vez e libera imediatamente ao concluir,
 * trocar de faixa ou sair da tela (evitando exaustão de codecs nativos).
 */
private object ChatAudioPlaybackManager {
    private var activePlayer: MediaPlayer? = null
    private var activeUrl: String? = null
    private var activeStopCallback: (() -> Unit)? = null

    fun stopCurrent(notifyPrevious: Boolean = true) {
        val prevCallback = activeStopCallback
        activeStopCallback = null
        activeUrl = null
        val mp = activePlayer
        activePlayer = null
        if (mp != null) {
            runCatching { if (mp.isPlaying) mp.stop() }
            runCatching { mp.release() }
        }
        if (notifyPrevious) {
            prevCallback?.invoke()
        }
    }

    fun isCurrentUrl(url: String): Boolean = activeUrl == url

    fun currentPlayerFor(url: String): MediaPlayer? = if (activeUrl == url) activePlayer else null

    fun startNew(
        context: Context,
        url: String,
        headers: Map<String, String>,
        onPrepared: (Int) -> Unit,
        onCompleted: () -> Unit,
        onError: (String) -> Unit,
        onStoppedExternally: () -> Unit,
    ) {
        stopCurrent(notifyPrevious = true)
        val mp = MediaPlayer()
        activePlayer = mp
        activeUrl = url
        activeStopCallback = onStoppedExternally
        runCatching {
            mp.setDataSource(context, Uri.parse(url), headers)
            mp.setOnPreparedListener { ready ->
                if (activePlayer !== ready) {
                    runCatching { ready.release() }
                    return@setOnPreparedListener
                }
                val dur = ready.duration.coerceAtLeast(0)
                ready.start()
                onPrepared(dur)
            }
            mp.setOnCompletionListener {
                stopCurrent(notifyPrevious = false)
                onCompleted()
            }
            mp.setOnErrorListener { _, _, _ ->
                stopCurrent(notifyPrevious = false)
                onError("Não foi possível reproduzir áudio.")
                true
            }
            mp.prepareAsync()
        }.onFailure { err ->
            stopCurrent(notifyPrevious = false)
            onError(err.message ?: "Erro ao abrir áudio.")
        }
    }
}

@Composable
fun InlineAudioPlayerCard(
    url: String,
    instanceUrl: String,
    jwtToken: String,
    fileName: String,
    durationSec: Double?,
    onDownload: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = AetherTheme.colors
    val context = LocalContext.current
    var isPreparing by remember(url) { mutableStateOf(false) }
    var isPlaying by remember(url) { mutableStateOf(false) }
    var positionMs by remember(url) { mutableIntStateOf(0) }
    var durationMs by remember(url) {
        mutableIntStateOf(((durationSec ?: 0.0) * 1000.0).toInt().coerceAtLeast(0))
    }
    var errorMsg by remember(url) { mutableStateOf<String?>(null) }

    DisposableEffect(url) {
        onDispose {
            if (ChatAudioPlaybackManager.isCurrentUrl(url)) {
                ChatAudioPlaybackManager.stopCurrent(notifyPrevious = false)
            }
        }
    }

    LaunchedEffect(isPlaying, url) {
        while (isPlaying) {
            val mp = ChatAudioPlaybackManager.currentPlayerFor(url)
            if (mp != null) {
                runCatching {
                    positionMs = mp.currentPosition
                    if (mp.duration > 0) durationMs = mp.duration
                }
            } else {
                isPlaying = false
            }
            delay(250L)
        }
    }

    Surface(
        color = colors.bgElevated,
        shape = RoundedCornerShape(10.dp),
        border = BorderStroke(1.dp, colors.borderSoft),
        modifier = modifier.fillMaxWidth(),
    ) {
        Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier.weight(1f),
                ) {
                    IconButton(
                        enabled = !isPreparing,
                        onClick = {
                            val existing = ChatAudioPlaybackManager.currentPlayerFor(url)
                            if (existing != null) {
                                if (isPlaying) {
                                    runCatching { existing.pause() }
                                    isPlaying = false
                                } else {
                                    runCatching { existing.start() }
                                    isPlaying = true
                                }
                            } else {
                                errorMsg = null
                                isPreparing = true
                                val headers = if (jwtToken.isNotBlank() && UploadUrlResolver.isSameOriginAsInstance(url, instanceUrl)) {
                                    mapOf("Authorization" to "Bearer $jwtToken")
                                } else {
                                    emptyMap()
                                }
                                ChatAudioPlaybackManager.startNew(
                                    context = context,
                                    url = url,
                                    headers = headers,
                                    onPrepared = { dur ->
                                        isPreparing = false
                                        if (dur > 0) durationMs = dur
                                        isPlaying = true
                                    },
                                    onCompleted = {
                                        isPreparing = false
                                        isPlaying = false
                                        positionMs = 0
                                    },
                                    onError = { msg ->
                                        isPreparing = false
                                        isPlaying = false
                                        errorMsg = msg
                                    },
                                    onStoppedExternally = {
                                        isPreparing = false
                                        isPlaying = false
                                        positionMs = 0
                                    },
                                )
                            }
                        },
                    ) {
                        Icon(
                            imageVector = if (isPlaying) Icons.Default.Pause else Icons.Default.PlayArrow,
                            contentDescription = if (isPlaying) "Pausar" else "Reproduzir",
                            tint = colors.accentPrimary,
                        )
                    }
                    Icon(
                        imageVector = Icons.Default.AudioFile,
                        contentDescription = null,
                        tint = colors.accentSky,
                        modifier = Modifier.size(18.dp),
                    )
                    Spacer(Modifier.width(8.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = fileName,
                            style = MaterialTheme.typography.bodySmall,
                            color = colors.textPrimary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        val timeText = if (isPreparing) {
                            "Carregando áudio..."
                        } else if (durationMs > 0) {
                            "${formatDurationMs(positionMs)} / ${formatDurationMs(durationMs)}"
                        } else {
                            "Áudio"
                        }
                        Text(
                            text = timeText,
                            style = MaterialTheme.typography.labelSmall,
                            color = colors.textTertiary,
                        )
                    }
                }
                IconButton(onClick = onDownload) {
                    Icon(
                        imageVector = Icons.Default.Download,
                        contentDescription = "Salvar áudio",
                        tint = colors.textSecondary,
                    )
                }
            }
            val progress = if (durationMs > 0) {
                (positionMs.toFloat() / durationMs.toFloat()).coerceIn(0f, 1f)
            } else {
                0f
            }
            LinearProgressIndicator(
                progress = { progress },
                modifier = Modifier
                    .fillMaxWidth()
                    .height(4.dp)
                    .clip(RoundedCornerShape(2.dp)),
                color = colors.accentPrimary,
                trackColor = colors.bgBase,
            )
            val err = errorMsg
            if (!err.isNullOrBlank()) {
                Text(err, style = MaterialTheme.typography.labelSmall, color = colors.accentPeach)
            }
        }
    }
}

@Composable
fun InlineVideoPlayerCard(
    thumbnailUrl: String?,
    instanceUrl: String,
    jwtToken: String,
    fileName: String,
    durationSec: Double?,
    onPlayFullscreen: () -> Unit,
    onDownload: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = AetherTheme.colors
    val context = LocalContext.current
    Surface(
        color = colors.bgElevated,
        shape = RoundedCornerShape(10.dp),
        border = BorderStroke(1.dp, colors.borderSoft),
        modifier = modifier.fillMaxWidth(),
    ) {
        Column {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(170.dp)
                    .background(Color.Black)
                    .clickable(onClick = onPlayFullscreen),
                contentAlignment = Alignment.Center,
            ) {
                val thumb = thumbnailUrl?.takeIf { it.isNotBlank() }
                if (thumb != null) {
                    val req = remember(thumb, jwtToken, instanceUrl) {
                        ImageRequest.Builder(context)
                            .data(thumb)
                            .apply {
                                if (jwtToken.isNotBlank() && UploadUrlResolver.isSameOriginAsInstance(thumb, instanceUrl)) {
                                    addHeader("Authorization", "Bearer $jwtToken")
                                }
                            }
                            .crossfade(true)
                            .build()
                    }
                    AsyncImage(
                        model = req,
                        contentDescription = fileName,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.fillMaxSize(),
                    )
                }
                Surface(
                    color = Color.Black.copy(alpha = 0.65f),
                    shape = CircleShape,
                    modifier = Modifier.size(52.dp),
                ) {
                    Box(contentAlignment = Alignment.Center) {
                        Icon(
                            imageVector = Icons.Default.PlayArrow,
                            contentDescription = "Reproduzir vídeo",
                            tint = Color.White,
                            modifier = Modifier.size(32.dp),
                        )
                    }
                }
                if (durationSec != null && durationSec > 0.0) {
                    Surface(
                        color = Color.Black.copy(alpha = 0.72f),
                        shape = RoundedCornerShape(6.dp),
                        modifier = Modifier
                            .align(Alignment.BottomEnd)
                            .padding(8.dp),
                    ) {
                        Text(
                            text = formatDurationMs((durationSec * 1000.0).toInt()),
                            color = Color.White,
                            style = MaterialTheme.typography.labelSmall,
                            modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                        )
                    }
                }
            }
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 10.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text(
                    text = fileName,
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.textPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                IconButton(onClick = onDownload, modifier = Modifier.size(32.dp)) {
                    Icon(
                        imageVector = Icons.Default.Download,
                        contentDescription = "Salvar vídeo",
                        tint = colors.textSecondary,
                        modifier = Modifier.size(18.dp),
                    )
                }
            }
        }
    }
}

@Composable
fun FullscreenVideoDialog(
    url: String,
    instanceUrl: String,
    jwtToken: String,
    fileName: String,
    onDownload: () -> Unit,
    onDismiss: () -> Unit,
) {
    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        BackHandler { onDismiss() }
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Color.Black)
                .systemBarsPadding(),
        ) {
            AndroidView(
                factory = { ctx ->
                    VideoView(ctx).apply {
                        val controller = MediaController(ctx)
                        controller.setAnchorView(this)
                        setMediaController(controller)
                        val headers = if (jwtToken.isNotBlank() && UploadUrlResolver.isSameOriginAsInstance(url, instanceUrl)) {
                            mapOf("Authorization" to "Bearer $jwtToken")
                        } else {
                            emptyMap()
                        }
                        setVideoURI(Uri.parse(url), headers)
                        setOnPreparedListener { mp ->
                            mp.isLooping = false
                            start()
                        }
                    }
                },
                onRelease = { view ->
                    runCatching { view.stopPlayback() }
                },
                modifier = Modifier
                    .fillMaxSize()
                    .align(Alignment.Center),
            )
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .align(Alignment.TopCenter)
                    .background(Color.Black.copy(alpha = 0.55f))
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text(
                    text = fileName,
                    color = Color.White,
                    style = MaterialTheme.typography.titleSmall,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                Row {
                    IconButton(onClick = onDownload) {
                        Icon(
                            imageVector = Icons.Default.Download,
                            contentDescription = "Salvar vídeo",
                            tint = Color.White,
                        )
                    }
                    IconButton(onClick = onDismiss) {
                        Icon(
                            imageVector = Icons.Default.Close,
                            contentDescription = "Fechar",
                            tint = Color.White,
                        )
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ChatServerSearchDialog(
    instanceUrl: String,
    jwtToken: String,
    channelId: String,
    isDm: Boolean,
    restClient: BackspaceRestClient,
    onJumpToMessage: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val colors = AetherTheme.colors
    val scope = rememberCoroutineScope()
    val formatter = remember { SimpleDateFormat("dd/MM/yyyy HH:mm", Locale.getDefault()) }

    var queryInput by remember { mutableStateOf("") }
    var results by remember { mutableStateOf<List<Message>>(emptyList()) }
    var totalCount by remember { mutableIntStateOf(0) }
    var isSearching by remember { mutableStateOf(false) }
    var hasSearched by remember { mutableStateOf(false) }
    var errorMsg by remember { mutableStateOf<String?>(null) }

    fun executeSearch(offset: Int, append: Boolean) {
        scope.launch {
            isSearching = true
            errorMsg = null
            val parsed = SearchQueryParser.parse(queryInput)
            runCatching {
                if (isDm) {
                    val resp = restClient.searchDmMessages(
                        instanceUrl = instanceUrl,
                        token = jwtToken,
                        dmChannelId = channelId,
                        q = parsed.text.ifBlank { null },
                        from = parsed.from,
                        has = parsed.has,
                        before = parsed.before,
                        after = parsed.after,
                        offset = offset,
                        limit = 25,
                    )
                    resp.results.map { it.toChannelMessage() } to resp.totalCount
                } else {
                    val resp = restClient.searchChannelMessages(
                        instanceUrl = instanceUrl,
                        token = jwtToken,
                        channelId = channelId,
                        q = parsed.text.ifBlank { null },
                        from = parsed.from,
                        has = parsed.has,
                        before = parsed.before,
                        after = parsed.after,
                        offset = offset,
                        limit = 25,
                    )
                    resp.results to resp.totalCount
                }
            }.onSuccess { (items, total) ->
                hasSearched = true
                totalCount = total
                results = if (append) (results + items).distinctBy { it.id } else items
            }.onFailure { err ->
                errorMsg = err.message ?: "Erro ao buscar mensagens."
            }
            isSearching = false
        }
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = colors.bgChannel,
        title = { Text("Buscar na conversa", color = colors.textPrimary) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    OutlinedTextField(
                        value = queryInput,
                        onValueChange = { queryInput = it },
                        placeholder = { Text("Ex.: from:ana has:image palavra") },
                        singleLine = true,
                        modifier = Modifier.weight(1f),
                    )
                    IconButton(
                        enabled = !isSearching,
                        onClick = { executeSearch(offset = 0, append = false) },
                    ) {
                        Icon(
                            imageVector = Icons.Default.Search,
                            contentDescription = "Buscar",
                            tint = colors.accentPrimary,
                        )
                    }
                }
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    listOf(
                        "from:" to "from:usuario",
                        "has:image" to "has:image",
                        "has:file" to "has:file",
                        "has:link" to "has:link",
                        "before:" to "before:AAAA-MM-DD",
                        "after:" to "after:AAAA-MM-DD",
                    ).forEach { (token, label) ->
                        FilterChip(
                            selected = queryInput.contains(token, ignoreCase = true),
                            onClick = {
                                val sep = if (queryInput.isBlank() || queryInput.endsWith(" ")) "" else " "
                                queryInput = "$queryInput$sep$token"
                            },
                            label = { Text(label, style = MaterialTheme.typography.labelSmall) },
                        )
                    }
                }
                AetherPrimaryButton(
                    text = if (isSearching) "Buscando..." else "Pesquisar no servidor",
                    enabled = !isSearching,
                    onClick = { executeSearch(offset = 0, append = false) },
                )
                val err = errorMsg
                if (!err.isNullOrBlank()) {
                    Text(err, color = colors.accentPeach, style = MaterialTheme.typography.bodySmall)
                }
                if (hasSearched) {
                    Text(
                        text = "$totalCount resultado(s) encontrado(s)",
                        color = colors.textSecondary,
                        style = MaterialTheme.typography.labelSmall,
                    )
                }
                LazyColumn(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(max = 280.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    items(results, key = { it.id }) { item ->
                        AetherSurfaceCard(
                            modifier = Modifier.clickable {
                                onJumpToMessage(item.id)
                                onDismiss()
                            },
                        ) {
                            Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        modifier = Modifier.weight(1f),
                                    ) {
                                        AetherAvatar(
                                            imageUrl = item.user?.avatarUrl(instanceUrl),
                                            fallbackLabel = item.authorLabel,
                                            size = 20.dp,
                                        )
                                        Spacer(Modifier.width(6.dp))
                                        Text(
                                            text = item.authorLabel,
                                            style = MaterialTheme.typography.labelMedium,
                                            fontWeight = FontWeight.SemiBold,
                                            color = colors.textPrimary,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                    }
                                    if (item.createdAt > 0L) {
                                        Text(
                                            text = formatter.format(Date(item.createdAt)),
                                            style = MaterialTheme.typography.labelSmall,
                                            color = colors.textTertiary,
                                        )
                                    }
                                }
                                Text(
                                    text = item.safeContent.ifBlank { "[anexo]" },
                                    style = MaterialTheme.typography.bodySmall,
                                    color = colors.textSecondary,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                        }
                    }
                    if (hasSearched && results.size < totalCount) {
                        item(key = "load_more_search") {
                            OutlinedButton(
                                enabled = !isSearching,
                                modifier = Modifier.fillMaxWidth(),
                                onClick = { executeSearch(offset = results.size, append = true) },
                            ) {
                                Text("Carregar mais resultados")
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) {
                Text("Fechar", color = colors.textSecondary)
            }
        },
    )
}
