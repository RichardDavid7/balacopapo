package com.backspace.feature.chat

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.net.Uri
import android.view.ViewGroup
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.MediaController
import android.widget.Toast
import android.widget.VideoView
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.OpenInNew
import androidx.compose.material.icons.filled.AudioFile
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Link
import androidx.compose.material.icons.filled.MusicNote
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Videocam
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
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
import coil.compose.AsyncImage
import coil.request.ImageRequest
import com.backspace.core.designsystem.AetherTheme
import com.backspace.core.model.LinkEmbedHelper
import com.backspace.core.model.MessageEmbed
import java.net.URI
import java.util.Locale
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
fun ChatLinkEmbedsList(
    embeds: List<MessageEmbed>,
    onOpenFullscreenImage: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    if (embeds.isEmpty()) return
    Column(
        modifier = modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        embeds.forEach { embed ->
            ChatLinkEmbedCard(
                embed = embed,
                onOpenFullscreenImage = onOpenFullscreenImage,
            )
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun UnembeddedLinkChipsRow(
    urls: List<String>,
    modifier: Modifier = Modifier,
) {
    if (urls.isEmpty()) return
    val colors = AetherTheme.colors
    val context = LocalContext.current
    FlowRow(
        modifier = modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        urls.forEach { url ->
            val label = remember(url) { formatCompactLinkLabel(url) }
            Surface(
                color = colors.bgElevated,
                shape = RoundedCornerShape(999.dp),
                border = BorderStroke(1.dp, colors.accentSky.copy(alpha = 0.35f)),
                modifier = Modifier
                    .clip(RoundedCornerShape(999.dp))
                    .clickable { openSafeExternalUrl(context, url) },
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                ) {
                    Icon(
                        imageVector = Icons.Default.Link,
                        contentDescription = null,
                        tint = colors.accentSky,
                        modifier = Modifier.size(14.dp),
                    )
                    Text(
                        text = label,
                        style = MaterialTheme.typography.labelSmall,
                        color = colors.accentSky,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Icon(
                        imageVector = Icons.AutoMirrored.Filled.OpenInNew,
                        contentDescription = "Abrir link",
                        tint = colors.accentSky.copy(alpha = 0.85f),
                        modifier = Modifier.size(12.dp),
                    )
                }
            }
        }
    }
}

@Composable
private fun ChatLinkEmbedCard(
    embed: MessageEmbed,
    onOpenFullscreenImage: (String) -> Unit,
) {
    val ytId = remember(embed.url) { LinkEmbedHelper.extractYouTubeVideoId(embed.url) }
    val safeIframeBase = remember(embed.embedUrl, ytId) {
        LinkEmbedHelper.sanitizeIframeEmbedUrl(embed.embedUrl)
            ?: ytId?.let { "https://www.youtube-nocookie.com/embed/$it" }
    }

    when (embed.effectiveType) {
        "video" -> {
            if (safeIframeBase != null) {
                IframeVideoEmbedCard(
                    embed = embed,
                    safeIframeBase = safeIframeBase,
                    ytId = ytId,
                )
            } else {
                DirectVideoEmbedCard(embed = embed)
            }
        }

        "image" -> ImageEmbedCard(
            embed = embed,
            onOpenFullscreenImage = onOpenFullscreenImage,
        )

        "audio" -> AudioEmbedCard(embed = embed)

        "rich" -> RichEmbedCard(
            embed = embed,
            safeIframeUrl = safeIframeBase,
        )

        else -> {
            if (ytId != null && safeIframeBase != null) {
                IframeVideoEmbedCard(
                    embed = embed,
                    safeIframeBase = safeIframeBase,
                    ytId = ytId,
                )
            } else {
                GenericLinkEmbedCard(embed = embed)
            }
        }
    }
}

@Composable
private fun IframeVideoEmbedCard(
    embed: MessageEmbed,
    safeIframeBase: String,
    ytId: String?,
) {
    val colors = AetherTheme.colors
    val context = LocalContext.current
    var isPlaying by remember(embed.id, embed.url) { mutableStateOf(false) }

    val safeExternalUrl = remember(embed.url) { LinkEmbedHelper.sanitizeHttpUrl(embed.url) }
    val thumbnailUrl = remember(embed.effectiveImage, ytId) {
        LinkEmbedHelper.sanitizeHttpUrl(embed.effectiveImage)
            ?: ytId?.let { "https://i.ytimg.com/vi/$it/hqdefault.jpg" }
    }
    val providerLabel = remember(embed.effectiveProvider, safeIframeBase, ytId) {
        val prov = embed.effectiveProvider.orEmpty()
        when {
            prov.contains("vimeo", ignoreCase = true) ||
                safeIframeBase.contains("vimeo.com", ignoreCase = true) -> "Vimeo"
            ytId != null ||
                prov.contains("youtube", ignoreCase = true) ||
                safeIframeBase.contains("youtube", ignoreCase = true) -> "YouTube"
            prov.isNotBlank() -> prov
            else -> "Vídeo"
        }
    }
    val titleText = embed.title?.takeIf { it.isNotBlank() } ?: providerLabel
    val autoplayUrl = remember(safeIframeBase) { buildAutoplayIframeUrl(safeIframeBase) }

    Surface(
        color = colors.bgElevated,
        shape = RoundedCornerShape(12.dp),
        border = BorderStroke(1.dp, colors.borderSoft),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(modifier = Modifier.fillMaxWidth()) {
            if (isPlaying) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .aspectRatio(16f / 9f)
                        .background(Color.Black),
                ) {
                    SafeEmbedWebView(
                        url = autoplayUrl,
                        backgroundColor = android.graphics.Color.BLACK,
                        modifier = Modifier.fillMaxSize(),
                    )
                    Surface(
                        color = Color.Black.copy(alpha = 0.72f),
                        shape = CircleShape,
                        modifier = Modifier
                            .align(Alignment.TopEnd)
                            .padding(6.dp),
                    ) {
                        IconButton(
                            onClick = { isPlaying = false },
                            modifier = Modifier.size(30.dp),
                        ) {
                            Icon(
                                imageVector = Icons.Default.Close,
                                contentDescription = "Fechar player",
                                tint = Color.White,
                                modifier = Modifier.size(16.dp),
                            )
                        }
                    }
                }
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 10.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text(
                        text = titleText,
                        style = MaterialTheme.typography.bodySmall,
                        fontWeight = FontWeight.Medium,
                        color = colors.textPrimary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                    )
                    if (safeExternalUrl != null) {
                        Row(
                            modifier = Modifier
                                .clip(RoundedCornerShape(6.dp))
                                .clickable { openSafeExternalUrl(context, safeExternalUrl) }
                                .padding(horizontal = 6.dp, vertical = 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            Icon(
                                imageVector = Icons.AutoMirrored.Filled.OpenInNew,
                                contentDescription = null,
                                tint = colors.accentSky,
                                modifier = Modifier.size(14.dp),
                            )
                            Text(
                                text = "Abrir no app / navegador",
                                style = MaterialTheme.typography.labelSmall,
                                color = colors.accentSky,
                            )
                        }
                    }
                }
            } else {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .aspectRatio(16f / 9f)
                        .background(Color.Black)
                        .clickable { isPlaying = true },
                    contentAlignment = Alignment.Center,
                ) {
                    if (thumbnailUrl != null) {
                        AsyncImage(
                            model = ImageRequest.Builder(context)
                                .data(thumbnailUrl)
                                .crossfade(true)
                                .build(),
                            contentDescription = titleText,
                            contentScale = ContentScale.Crop,
                            modifier = Modifier.fillMaxSize(),
                        )
                    }
                    Surface(
                        color = Color.Black.copy(alpha = 0.72f),
                        shape = RoundedCornerShape(6.dp),
                        modifier = Modifier
                            .align(Alignment.TopStart)
                            .padding(8.dp),
                    ) {
                        Text(
                            text = providerLabel,
                            style = MaterialTheme.typography.labelSmall,
                            fontWeight = FontWeight.SemiBold,
                            color = Color.White,
                            modifier = Modifier.padding(horizontal = 7.dp, vertical = 3.dp),
                        )
                    }
                    Surface(
                        color = Color.Black.copy(alpha = 0.68f),
                        shape = CircleShape,
                        border = BorderStroke(1.5.dp, Color.White.copy(alpha = 0.85f)),
                        modifier = Modifier.size(54.dp),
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
                }
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 10.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Column(
                        modifier = Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(6.dp))
                            .clickable(enabled = safeExternalUrl != null) {
                                openSafeExternalUrl(context, safeExternalUrl)
                            },
                        verticalArrangement = Arrangement.spacedBy(2.dp),
                    ) {
                        Text(
                            text = titleText,
                            style = MaterialTheme.typography.titleSmall,
                            fontWeight = FontWeight.SemiBold,
                            color = if (safeExternalUrl != null) colors.accentSky else colors.textPrimary,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                        )
                        val hostLabel = remember(embed.url) { extractHostLabel(embed.url) }
                        if (hostLabel.isNotBlank() && !titleText.equals(hostLabel, ignoreCase = true)) {
                            Text(
                                text = hostLabel,
                                style = MaterialTheme.typography.labelSmall,
                                color = colors.textTertiary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                    if (safeExternalUrl != null) {
                        Row(
                            modifier = Modifier
                                .clip(RoundedCornerShape(6.dp))
                                .clickable { openSafeExternalUrl(context, safeExternalUrl) }
                                .padding(horizontal = 6.dp, vertical = 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            Text(
                                text = "Abrir",
                                style = MaterialTheme.typography.labelSmall,
                                color = colors.textSecondary,
                            )
                            Icon(
                                imageVector = Icons.AutoMirrored.Filled.OpenInNew,
                                contentDescription = "Abrir link externo",
                                tint = colors.textSecondary,
                                modifier = Modifier.size(14.dp),
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun DirectVideoEmbedCard(embed: MessageEmbed) {
    val colors = AetherTheme.colors
    val context = LocalContext.current
    val safeUrl = remember(embed.url) { LinkEmbedHelper.sanitizeHttpUrl(embed.url) }
    val thumbUrl = remember(embed.effectiveImage) { LinkEmbedHelper.sanitizeHttpUrl(embed.effectiveImage) }
    val titleText = remember(embed.title, embed.url) {
        embed.title?.takeIf { it.isNotBlank() }
            ?: embed.url.substringAfterLast('/').substringBefore('?').substringBefore('#').ifBlank { "Vídeo" }
    }
    var isPlayingInline by remember(embed.id, safeUrl) { mutableStateOf(false) }

    Surface(
        color = colors.bgElevated,
        shape = RoundedCornerShape(12.dp),
        border = BorderStroke(1.dp, colors.borderSoft),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(modifier = Modifier.fillMaxWidth()) {
            if (isPlayingInline && safeUrl != null) {
                var videoViewRef by remember(embed.id, safeUrl) { mutableStateOf<VideoView?>(null) }

                DisposableEffect(embed.id, safeUrl) {
                    onDispose {
                        val current = videoViewRef
                        videoViewRef = null
                        current?.let { v ->
                            runCatching { v.stopPlayback() }
                        }
                    }
                }

                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .aspectRatio(16f / 9f)
                        .background(Color.Black),
                ) {
                    AndroidView(
                        modifier = Modifier.fillMaxSize(),
                        factory = { ctx ->
                            VideoView(ctx).apply {
                                layoutParams = ViewGroup.LayoutParams(
                                    ViewGroup.LayoutParams.MATCH_PARENT,
                                    ViewGroup.LayoutParams.MATCH_PARENT,
                                )
                                val controller = MediaController(ctx)
                                controller.setAnchorView(this)
                                setMediaController(controller)
                                setVideoURI(Uri.parse(safeUrl))
                                setOnPreparedListener { mp ->
                                    mp.isLooping = false
                                    start()
                                }
                                setOnErrorListener { _, _, _ ->
                                    isPlayingInline = false
                                    Toast.makeText(
                                        ctx,
                                        "Abrindo vídeo no player externo...",
                                        Toast.LENGTH_SHORT,
                                    ).show()
                                    openSafeExternalUrl(ctx, safeUrl)
                                    true
                                }
                            }.also { videoViewRef = it }
                        },
                    )
                    Surface(
                        color = Color.Black.copy(alpha = 0.72f),
                        shape = CircleShape,
                        modifier = Modifier
                            .align(Alignment.TopEnd)
                            .padding(6.dp),
                    ) {
                        IconButton(
                            onClick = { isPlayingInline = false },
                            modifier = Modifier.size(30.dp),
                        ) {
                            Icon(
                                imageVector = Icons.Default.Close,
                                contentDescription = "Fechar vídeo",
                                tint = Color.White,
                                modifier = Modifier.size(16.dp),
                            )
                        }
                    }
                }
            } else if (thumbUrl != null && safeUrl != null) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .aspectRatio(16f / 9f)
                        .background(Color.Black)
                        .clickable { isPlayingInline = true },
                    contentAlignment = Alignment.Center,
                ) {
                    AsyncImage(
                        model = ImageRequest.Builder(context)
                            .data(thumbUrl)
                            .crossfade(true)
                            .build(),
                        contentDescription = titleText,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.fillMaxSize(),
                    )
                    Surface(
                        color = Color.Black.copy(alpha = 0.68f),
                        shape = CircleShape,
                        modifier = Modifier.size(48.dp),
                    ) {
                        Box(contentAlignment = Alignment.Center) {
                            Icon(
                                imageVector = Icons.Default.PlayArrow,
                                contentDescription = "Reproduzir vídeo",
                                tint = Color.White,
                                modifier = Modifier.size(28.dp),
                            )
                        }
                    }
                }
            }

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable(enabled = safeUrl != null && !isPlayingInline) {
                        isPlayingInline = true
                    }
                    .padding(horizontal = 10.dp, vertical = 9.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Surface(
                    color = colors.accentPrimary.copy(alpha = 0.18f),
                    shape = CircleShape,
                    modifier = Modifier.size(36.dp),
                ) {
                    Box(contentAlignment = Alignment.Center) {
                        Icon(
                            imageVector = if (isPlayingInline) Icons.Default.Videocam else Icons.Default.PlayArrow,
                            contentDescription = "Reproduzir vídeo",
                            tint = colors.accentPrimary,
                            modifier = Modifier.size(20.dp),
                        )
                    }
                }
                Column(
                    modifier = Modifier.weight(1f),
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    Text(
                        text = titleText,
                        style = MaterialTheme.typography.bodySmall,
                        fontWeight = FontWeight.SemiBold,
                        color = colors.textPrimary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        text = extractHostLabel(embed.url),
                        style = MaterialTheme.typography.labelSmall,
                        color = colors.textTertiary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                if (safeUrl != null) {
                    IconButton(
                        onClick = { openSafeExternalUrl(context, safeUrl) },
                        modifier = Modifier.size(32.dp),
                    ) {
                        Icon(
                            imageVector = Icons.AutoMirrored.Filled.OpenInNew,
                            contentDescription = "Abrir vídeo externamente",
                            tint = colors.accentSky,
                            modifier = Modifier.size(18.dp),
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun ImageEmbedCard(
    embed: MessageEmbed,
    onOpenFullscreenImage: (String) -> Unit,
) {
    val colors = AetherTheme.colors
    val context = LocalContext.current
    val imgUrl = remember(embed.effectiveImage, embed.url) {
        LinkEmbedHelper.sanitizeHttpUrl(embed.effectiveImage)
            ?: LinkEmbedHelper.sanitizeHttpUrl(embed.url)
    }
    if (imgUrl == null) {
        GenericLinkEmbedCard(embed = embed)
        return
    }
    Surface(
        color = colors.bgElevated,
        shape = RoundedCornerShape(12.dp),
        border = BorderStroke(1.dp, colors.borderSoft),
        modifier = Modifier.fillMaxWidth(),
    ) {
        AsyncImage(
            model = ImageRequest.Builder(context)
                .data(imgUrl)
                .crossfade(true)
                .build(),
            contentDescription = embed.title ?: "Imagem",
            contentScale = ContentScale.Crop,
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = 120.dp, max = 220.dp)
                .clip(RoundedCornerShape(12.dp))
                .clickable { onOpenFullscreenImage(imgUrl) },
        )
    }
}

@Composable
private fun AudioEmbedCard(embed: MessageEmbed) {
    val colors = AetherTheme.colors
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val safeUrl = remember(embed.url) { LinkEmbedHelper.sanitizeHttpUrl(embed.url) }
    val audioTitle = remember(embed.title, embed.url) {
        embed.title?.takeIf { it.isNotBlank() }
            ?: embed.url.substringAfterLast('/').substringBefore('?').substringBefore('#').ifBlank { "Áudio" }
    }

    var player by remember(embed.id, safeUrl) { mutableStateOf<MediaPlayer?>(null) }
    var isPreparing by remember(embed.id, safeUrl) { mutableStateOf(false) }
    var isPlaying by remember(embed.id, safeUrl) { mutableStateOf(false) }
    var positionMs by remember(embed.id, safeUrl) { mutableIntStateOf(0) }
    var durationMs by remember(embed.id, safeUrl) { mutableIntStateOf(0) }
    var errorMsg by remember(embed.id, safeUrl) { mutableStateOf<String?>(null) }
    val isActiveRef = remember(embed.id, safeUrl) { AtomicBoolean(true) }
    val playerLock = remember(embed.id, safeUrl) { Any() }

    DisposableEffect(embed.id, safeUrl) {
        isActiveRef.set(true)
        onDispose {
            synchronized(playerLock) {
                isActiveRef.set(false)
                val current = player
                player = null
                if (current != null) {
                    runCatching { if (current.isPlaying) current.stop() }
                    runCatching { current.release() }
                }
            }
        }
    }

    LaunchedEffect(isPlaying, embed.id, safeUrl) {
        while (isPlaying) {
            val current = player
            if (current != null) {
                runCatching {
                    positionMs = current.currentPosition.coerceAtLeast(0)
                    if (current.duration > 0) durationMs = current.duration
                }
            } else {
                isPlaying = false
            }
            delay(250L)
        }
    }

    Surface(
        color = colors.bgElevated,
        shape = RoundedCornerShape(12.dp),
        border = BorderStroke(1.dp, colors.borderSoft),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(
            modifier = Modifier.padding(10.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                IconButton(
                    enabled = safeUrl != null && !isPreparing,
                    onClick = {
                        if (safeUrl != null) {
                            val current = player
                            if (current != null) {
                                if (isPlaying) {
                                    runCatching { current.pause() }
                                    isPlaying = false
                                } else {
                                    runCatching { current.start() }
                                        .onSuccess { isPlaying = true }
                                        .onFailure {
                                            isPlaying = false
                                            errorMsg = "Não foi possível reproduzir áudio."
                                        }
                                }
                            } else {
                                errorMsg = null
                                isPreparing = true
                                val mp = MediaPlayer().apply {
                                    setAudioAttributes(
                                        AudioAttributes.Builder()
                                            .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                                            .setUsage(AudioAttributes.USAGE_MEDIA)
                                            .build(),
                                    )
                                    setOnPreparedListener { ready ->
                                        if (!isActiveRef.get()) {
                                            runCatching { ready.release() }
                                        } else {
                                            isPreparing = false
                                            durationMs = ready.duration.coerceAtLeast(0)
                                            runCatching { ready.start() }
                                                .onSuccess { isPlaying = true }
                                                .onFailure {
                                                    isPlaying = false
                                                    errorMsg = "Não foi possível reproduzir áudio."
                                                }
                                        }
                                    }
                                    setOnCompletionListener { completed ->
                                        isPlaying = false
                                        positionMs = 0
                                        runCatching { completed.seekTo(0) }
                                    }
                                    setOnErrorListener { failed, _, _ ->
                                        isPreparing = false
                                        isPlaying = false
                                        errorMsg = "Não foi possível reproduzir áudio."
                                        synchronized(playerLock) {
                                            if (player === failed) player = null
                                            runCatching { failed.release() }
                                        }
                                        true
                                    }
                                }
                                synchronized(playerLock) {
                                    player = mp
                                }
                                scope.launch {
                                    val initResult = withContext(Dispatchers.IO) {
                                        runCatching {
                                            synchronized(playerLock) {
                                                if (isActiveRef.get() && player === mp) {
                                                    mp.setDataSource(context, Uri.parse(safeUrl))
                                                    mp.prepareAsync()
                                                }
                                            }
                                        }
                                    }
                                    initResult.onFailure { err ->
                                        isPreparing = false
                                        isPlaying = false
                                        errorMsg = err.message ?: "Erro ao abrir áudio."
                                        synchronized(playerLock) {
                                            if (player === mp) player = null
                                            runCatching { mp.release() }
                                        }
                                    }
                                }
                            }
                        }
                    },
                    modifier = Modifier.size(36.dp),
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
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = audioTitle,
                        style = MaterialTheme.typography.bodySmall,
                        fontWeight = FontWeight.SemiBold,
                        color = colors.textPrimary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    val subtitle = when {
                        isPreparing -> "Carregando áudio..."
                        durationMs > 0 -> "${formatEmbedDurationMs(positionMs)} / ${formatEmbedDurationMs(durationMs)}"
                        else -> extractHostLabel(embed.url)
                    }
                    Text(
                        text = subtitle,
                        style = MaterialTheme.typography.labelSmall,
                        color = colors.textTertiary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                if (safeUrl != null) {
                    IconButton(
                        onClick = { openSafeExternalUrl(context, safeUrl) },
                        modifier = Modifier.size(32.dp),
                    ) {
                        Icon(
                            imageVector = Icons.AutoMirrored.Filled.OpenInNew,
                            contentDescription = "Abrir link do áudio",
                            tint = colors.textSecondary,
                            modifier = Modifier.size(16.dp),
                        )
                    }
                }
            }
            if (durationMs > 0) {
                val progress = (positionMs.toFloat() / durationMs.toFloat()).coerceIn(0f, 1f)
                LinearProgressIndicator(
                    progress = { progress },
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(4.dp)
                        .clip(RoundedCornerShape(2.dp)),
                    color = colors.accentPrimary,
                    trackColor = colors.bgBase,
                )
            }
            val currentErr = errorMsg
            if (!currentErr.isNullOrBlank()) {
                Text(
                    text = currentErr,
                    style = MaterialTheme.typography.labelSmall,
                    color = colors.accentPeach,
                )
            }
        }
    }
}

@Composable
private fun RichEmbedCard(
    embed: MessageEmbed,
    safeIframeUrl: String?,
) {
    val colors = AetherTheme.colors
    val context = LocalContext.current
    val safeUrl = remember(embed.url) { LinkEmbedHelper.sanitizeHttpUrl(embed.url) }
    val thumbUrl = remember(embed.effectiveImage) { LinkEmbedHelper.sanitizeHttpUrl(embed.effectiveImage) }
    val isSpotify = remember(embed.effectiveProvider, safeIframeUrl, embed.url) {
        embed.effectiveProvider?.contains("spotify", ignoreCase = true) == true ||
            safeIframeUrl?.contains("open.spotify.com", ignoreCase = true) == true ||
            embed.url.contains("spotify.com", ignoreCase = true)
    }
    val playerHeight = if (isSpotify) 152.dp else 200.dp
    val sideColor = remember(embed.color, isSpotify, colors.accentMint, colors.accentPrimary) {
        parseEmbedColor(embed.color) ?: if (isSpotify) colors.accentMint else colors.accentPrimary
    }
    val providerLabel = remember(embed.effectiveProvider, embed.url) {
        embed.effectiveProvider ?: extractHostLabel(embed.url)
    }
    val titleText = embed.title?.takeIf { it.isNotBlank() }
    val descText = embed.description?.takeIf { it.isNotBlank() }

    var showPlayer by remember(embed.id, embed.url) { mutableStateOf(false) }

    Surface(
        color = colors.bgElevated,
        shape = RoundedCornerShape(12.dp),
        border = BorderStroke(1.dp, colors.borderSoft),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(IntrinsicSize.Min),
        ) {
            Box(
                modifier = Modifier
                    .width(3.dp)
                    .fillMaxHeight()
                    .background(sideColor),
            )
            Column(
                modifier = Modifier
                    .weight(1f)
                    .padding(10.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(8.dp))
                        .clickable(enabled = safeUrl != null) {
                            openSafeExternalUrl(context, safeUrl)
                        },
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalAlignment = Alignment.Top,
                ) {
                    Column(
                        modifier = Modifier.weight(1f),
                        verticalArrangement = Arrangement.spacedBy(3.dp),
                    ) {
                        if (providerLabel.isNotBlank()) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(4.dp),
                            ) {
                                if (isSpotify) {
                                    Icon(
                                        imageVector = Icons.Default.MusicNote,
                                        contentDescription = null,
                                        tint = colors.accentMint,
                                        modifier = Modifier.size(13.dp),
                                    )
                                }
                                Text(
                                    text = providerLabel,
                                    style = MaterialTheme.typography.labelSmall,
                                    color = colors.textTertiary,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                        }
                        if (titleText != null) {
                            Text(
                                text = titleText,
                                style = MaterialTheme.typography.titleSmall,
                                fontWeight = FontWeight.SemiBold,
                                color = colors.accentSky,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                        if (descText != null) {
                            Text(
                                text = descText,
                                style = MaterialTheme.typography.bodySmall,
                                color = colors.textSecondary,
                                maxLines = 3,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                    if (thumbUrl != null) {
                        AsyncImage(
                            model = ImageRequest.Builder(context)
                                .data(thumbUrl)
                                .crossfade(true)
                                .build(),
                            contentDescription = titleText,
                            contentScale = ContentScale.Crop,
                            modifier = Modifier
                                .size(72.dp)
                                .clip(RoundedCornerShape(8.dp))
                                .background(colors.bgBase),
                        )
                    }
                }

                if (safeIframeUrl != null) {
                    if (showPlayer) {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(playerHeight)
                                .clip(RoundedCornerShape(10.dp))
                                .background(colors.bgBase),
                        ) {
                            SafeEmbedWebView(
                                url = safeIframeUrl,
                                backgroundColor = android.graphics.Color.TRANSPARENT,
                                modifier = Modifier.fillMaxSize(),
                            )
                            Surface(
                                color = Color.Black.copy(alpha = 0.72f),
                                shape = CircleShape,
                                modifier = Modifier
                                    .align(Alignment.TopEnd)
                                    .padding(6.dp),
                            ) {
                                IconButton(
                                    onClick = { showPlayer = false },
                                    modifier = Modifier.size(28.dp),
                                ) {
                                    Icon(
                                        imageVector = Icons.Default.Close,
                                        contentDescription = "Fechar player",
                                        tint = Color.White,
                                        modifier = Modifier.size(15.dp),
                                    )
                                }
                            }
                        }
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            TextButton(onClick = { showPlayer = false }) {
                                Text(
                                    text = "Fechar player",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = colors.textSecondary,
                                )
                            }
                            if (safeUrl != null) {
                                TextButton(onClick = { openSafeExternalUrl(context, safeUrl) }) {
                                    Icon(
                                        imageVector = Icons.AutoMirrored.Filled.OpenInNew,
                                        contentDescription = null,
                                        tint = colors.accentSky,
                                        modifier = Modifier.size(14.dp),
                                    )
                                    Spacer(Modifier.width(4.dp))
                                    Text(
                                        text = "Abrir",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = colors.accentSky,
                                    )
                                }
                            }
                        }
                    } else {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            OutlinedButton(
                                onClick = { showPlayer = true },
                                border = BorderStroke(1.dp, sideColor.copy(alpha = 0.65f)),
                                modifier = Modifier.weight(1f),
                            ) {
                                Icon(
                                    imageVector = Icons.Default.PlayArrow,
                                    contentDescription = null,
                                    tint = sideColor,
                                    modifier = Modifier.size(16.dp),
                                )
                                Spacer(Modifier.width(4.dp))
                                Text(
                                    text = "Carregar player",
                                    style = MaterialTheme.typography.labelMedium,
                                    color = sideColor,
                                )
                            }
                            if (safeUrl != null) {
                                IconButton(
                                    onClick = { openSafeExternalUrl(context, safeUrl) },
                                    modifier = Modifier.size(34.dp),
                                ) {
                                    Icon(
                                        imageVector = Icons.AutoMirrored.Filled.OpenInNew,
                                        contentDescription = "Abrir link externo",
                                        tint = colors.textSecondary,
                                        modifier = Modifier.size(16.dp),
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

@Composable
private fun GenericLinkEmbedCard(embed: MessageEmbed) {
    val colors = AetherTheme.colors
    val context = LocalContext.current
    val safeUrl = remember(embed.url) { LinkEmbedHelper.sanitizeHttpUrl(embed.url) }
    val thumbUrl = remember(embed.effectiveImage) { LinkEmbedHelper.sanitizeHttpUrl(embed.effectiveImage) }
    val sideColor = remember(embed.color, colors.accentPrimary) {
        parseEmbedColor(embed.color) ?: colors.accentPrimary
    }
    val providerOrHost = remember(embed.effectiveProvider, embed.url) {
        embed.effectiveProvider ?: extractHostLabel(embed.url)
    }
    val titleText = embed.title?.takeIf { it.isNotBlank() }
    val descText = embed.description?.takeIf { it.isNotBlank() }

    Surface(
        color = colors.bgElevated,
        shape = RoundedCornerShape(12.dp),
        border = BorderStroke(1.dp, colors.borderSoft),
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .clickable(enabled = safeUrl != null) {
                openSafeExternalUrl(context, safeUrl)
            },
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(IntrinsicSize.Min),
        ) {
            Box(
                modifier = Modifier
                    .width(3.dp)
                    .fillMaxHeight()
                    .background(sideColor),
            )
            Row(
                modifier = Modifier
                    .weight(1f)
                    .padding(10.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.Top,
            ) {
                Column(
                    modifier = Modifier.weight(1f),
                    verticalArrangement = Arrangement.spacedBy(3.dp),
                ) {
                    if (providerOrHost.isNotBlank()) {
                        Text(
                            text = providerOrHost,
                            style = MaterialTheme.typography.labelSmall,
                            color = colors.textTertiary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    if (titleText != null) {
                        Text(
                            text = titleText,
                            style = MaterialTheme.typography.titleSmall,
                            fontWeight = FontWeight.SemiBold,
                            color = colors.accentSky,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                        )
                    } else if (safeUrl != null) {
                        Text(
                            text = safeUrl,
                            style = MaterialTheme.typography.bodySmall,
                            color = colors.accentSky,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    if (descText != null) {
                        Text(
                            text = descText,
                            style = MaterialTheme.typography.bodySmall,
                            color = colors.textSecondary,
                            maxLines = 3,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
                if (thumbUrl != null) {
                    AsyncImage(
                        model = ImageRequest.Builder(context)
                            .data(thumbUrl)
                            .crossfade(true)
                            .build(),
                        contentDescription = titleText,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier
                            .size(72.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .background(colors.bgBase),
                    )
                }
            }
        }
    }
}

@SuppressLint("SetJavaScriptEnabled")
@Composable
private fun SafeEmbedWebView(
    url: String,
    backgroundColor: Int,
    modifier: Modifier = Modifier,
) {
    val verifiedUrl = remember(url) { LinkEmbedHelper.sanitizeIframeEmbedUrl(url) }
    if (verifiedUrl == null) return

    var webViewRef by remember(verifiedUrl) { mutableStateOf<WebView?>(null) }

    DisposableEffect(verifiedUrl) {
        onDispose {
            val current = webViewRef
            webViewRef = null
            current?.apply {
                onPause()
                stopLoading()
                loadUrl("about:blank")
                destroy()
            }
        }
    }

    AndroidView(
        modifier = modifier,
        factory = { ctx ->
            WebView(ctx).apply {
                layoutParams = ViewGroup.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT,
                )
                setBackgroundColor(backgroundColor)
                settings.javaScriptEnabled = true
                settings.domStorageEnabled = true
                settings.mediaPlaybackRequiresUserGesture = false
                settings.allowFileAccess = false
                settings.allowContentAccess = false
                settings.mixedContentMode = android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW
                webChromeClient = WebChromeClient()
                webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(
                        view: WebView?,
                        request: WebResourceRequest?,
                    ): Boolean {
                        val reqUrl = request?.url?.toString() ?: return true
                        if (request.isForMainFrame) {
                            if (LinkEmbedHelper.sanitizeIframeEmbedUrl(reqUrl) != null) {
                                return false
                            }
                            openSafeExternalUrl(ctx, reqUrl)
                            return true
                        }
                        return !reqUrl.startsWith("https://", ignoreCase = true)
                    }
                }
                val host = runCatching { URI(verifiedUrl).host?.lowercase(Locale.ROOT) }.getOrNull().orEmpty()
                if (host.contains("youtube")) {
                    loadUrl(verifiedUrl, mapOf("Referer" to "https://www.youtube-nocookie.com/"))
                } else {
                    loadUrl(verifiedUrl)
                }
            }.also { webViewRef = it }
        },
    )
}

private fun buildAutoplayIframeUrl(safeBase: String): String {
    val host = runCatching { URI(safeBase).host?.lowercase(Locale.ROOT) }.getOrNull().orEmpty()
    val isVideoProvider = host == "www.youtube-nocookie.com" ||
        host == "www.youtube.com" ||
        host == "youtube.com" ||
        host == "player.vimeo.com"
    if (!isVideoProvider) return safeBase
    val params = buildList {
        if (!safeBase.contains("autoplay=", ignoreCase = true)) add("autoplay=1")
        if (!safeBase.contains("playsinline=", ignoreCase = true)) add("playsinline=1")
        if (!safeBase.contains("rel=", ignoreCase = true)) add("rel=0")
    }
    if (params.isEmpty()) return safeBase
    val sep = if (safeBase.contains('?')) "&" else "?"
    return "$safeBase$sep${params.joinToString("&")}"
}

private fun openSafeExternalUrl(context: Context, rawUrl: String?) {
    val safe = LinkEmbedHelper.sanitizeHttpUrl(rawUrl) ?: return
    runCatching {
        context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(safe)))
    }
}

private fun extractHostLabel(rawUrl: String): String {
    return runCatching {
        URI(rawUrl).host?.removePrefix("www.")?.takeIf { it.isNotBlank() }
    }.getOrNull() ?: rawUrl
}

private fun formatCompactLinkLabel(rawUrl: String): String {
    return runCatching {
        val uri = URI(rawUrl)
        val host = uri.host?.removePrefix("www.")?.takeIf { it.isNotBlank() }
        if (host == null) {
            rawUrl.take(36)
        } else {
            val path = uri.path?.takeIf { it.isNotBlank() && it != "/" }.orEmpty()
            val combined = "$host$path"
            if (combined.length > 36) "${combined.take(33)}..." else combined
        }
    }.getOrElse {
        if (rawUrl.length > 36) "${rawUrl.take(33)}..." else rawUrl
    }
}

private fun parseEmbedColor(raw: String?): Color? {
    val c = raw?.trim()?.takeIf { it.isNotBlank() && it != "transparent" } ?: return null
    return runCatching { Color(android.graphics.Color.parseColor(c)) }.getOrNull()
        ?: if (!c.startsWith("#")) {
            runCatching { Color(android.graphics.Color.parseColor("#$c")) }.getOrNull()
        } else {
            null
        }
}

private fun formatEmbedDurationMs(ms: Int): String {
    val totalSec = (ms / 1000).coerceAtLeast(0)
    val min = totalSec / 60
    val sec = totalSec % 60
    return String.format(Locale.getDefault(), "%d:%02d", min, sec)
}
