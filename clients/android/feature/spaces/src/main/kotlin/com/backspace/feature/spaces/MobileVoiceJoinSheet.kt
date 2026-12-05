package com.backspace.feature.spaces

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Chat
import androidx.compose.material.icons.automirrored.filled.VolumeUp
import androidx.compose.material.icons.filled.HeadsetOff
import androidx.compose.material.icons.filled.MicOff
import androidx.compose.material.icons.filled.ScreenShare
import androidx.compose.material.icons.filled.Tune
import androidx.compose.material.icons.filled.Videocam
import androidx.compose.material3.Badge
import androidx.compose.material3.BottomSheetDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.backspace.core.designsystem.AetherAvatar
import com.backspace.core.designsystem.AetherPrimaryButton
import com.backspace.core.designsystem.AetherTheme
import com.backspace.core.model.AudioPolicyResolver
import com.backspace.core.model.Channel
import com.backspace.core.model.ChannelCategory
import com.backspace.core.model.InstanceStreamingLimits
import com.backspace.core.model.MemberWithUser
import com.backspace.core.model.Space
import com.backspace.core.model.SpaceVoiceState
import com.backspace.core.model.VoiceUserState

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun MobileVoiceJoinSheet(
    instanceUrl: String,
    space: Space,
    category: ChannelCategory?,
    channel: Channel,
    participantIds: List<String>,
    memberById: Map<String, MemberWithUser>,
    voiceUserStates: Map<String, VoiceUserState>,
    spaceVoiceStates: Map<String, SpaceVoiceState>,
    streamingLimits: InstanceStreamingLimits,
    canConnect: Boolean,
    unreadCount: Int,
    mentionCount: Int,
    onJoinVoice: () -> Unit,
    onOpenChat: () -> Unit,
    onDismiss: () -> Unit,
) {
    val colors = AetherTheme.colors
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

    val audioPolicy = remember(streamingLimits, space, category, channel) {
        AudioPolicyResolver.resolvePolicy(
            instance = streamingLimits,
            space = space,
            category = category,
            channel = channel,
        )
    }

    val channelBitrate = channel.audioBitrateKbps
    val categoryBitrate = category?.audioBitrateKbps
    val spaceBitrate = space.audioBitrateKbps
    val bitrateOriginLabel = when {
        channelBitrate != null -> "Bitrate do canal"
        categoryBitrate != null -> "Padrão da categoria"
        spaceBitrate != null -> "Padrão do Grupo"
        else -> "Padrão da instância"
    }

    val topicText = channel.topic?.trim()
    val categoryName = category?.name?.trim()?.takeIf { it.isNotBlank() }
    val locationLabel = if (categoryName != null) {
        "${space.name} · $categoryName"
    } else {
        space.name
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = colors.bgChannel,
        contentColor = colors.textPrimary,
        dragHandle = {
            BottomSheetDefaults.DragHandle(color = colors.textTertiary)
        },
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .navigationBarsPadding()
                .padding(horizontal = 20.dp)
                .padding(bottom = 20.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            // Cabeçalho do canal de voz
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Surface(
                    shape = RoundedCornerShape(14.dp),
                    color = colors.accentPrimary.copy(alpha = 0.16f),
                    border = BorderStroke(1.dp, colors.borderSoft),
                    modifier = Modifier.size(46.dp),
                ) {
                    Box(contentAlignment = Alignment.Center) {
                        Icon(
                            imageVector = Icons.AutoMirrored.Filled.VolumeUp,
                            contentDescription = null,
                            tint = colors.accentPrimary,
                            modifier = Modifier.size(24.dp),
                        )
                    }
                }
                Column(
                    modifier = Modifier.weight(1f),
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    Text(
                        text = channel.name,
                        style = MaterialTheme.typography.titleLarge,
                        fontWeight = FontWeight.SemiBold,
                        color = colors.textPrimary,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        text = locationLabel,
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.textSecondary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                Surface(
                    shape = RoundedCornerShape(999.dp),
                    color = if (participantIds.isNotEmpty()) {
                        colors.accentMint.copy(alpha = 0.14f)
                    } else {
                        colors.bgElevated
                    },
                    border = BorderStroke(
                        width = 1.dp,
                        color = if (participantIds.isNotEmpty()) {
                            colors.accentMint.copy(alpha = 0.35f)
                        } else {
                            colors.borderSoft
                        },
                    ),
                ) {
                    Text(
                        text = if (participantIds.isEmpty()) "Vazio" else "${participantIds.size} na voz",
                        style = MaterialTheme.typography.labelMedium,
                        color = if (participantIds.isNotEmpty()) colors.accentMint else colors.textSecondary,
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
                    )
                }
            }

            // Tópico do canal (quando definido)
            if (!topicText.isNullOrBlank()) {
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                    color = colors.bgElevated,
                    border = BorderStroke(1.dp, colors.borderSoft),
                ) {
                    Text(
                        text = "💬 $topicText",
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.accentSky,
                        maxLines = 3,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                    )
                }
            }

            // Informações de áudio e bitrate Opus
            Surface(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(12.dp),
                color = colors.bgElevated,
                border = BorderStroke(1.dp, colors.borderSoft),
            ) {
                Column(
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Icon(
                            imageVector = Icons.Default.Tune,
                            contentDescription = null,
                            tint = colors.accentSky,
                            modifier = Modifier.size(18.dp),
                        )
                        Text(
                            text = "Áudio Opus · ${audioPolicy.defaultBitrateKbps} kbps",
                            style = MaterialTheme.typography.titleSmall,
                            fontWeight = FontWeight.Medium,
                            color = colors.textPrimary,
                        )
                    }
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        VoiceAudioInfoPill(
                            text = bitrateOriginLabel,
                            textColor = colors.textSecondary,
                            borderColor = colors.borderSoft,
                            containerColor = colors.bgChannel,
                        )
                        if (audioPolicy.maxBitrateKbps > audioPolicy.defaultBitrateKbps) {
                            VoiceAudioInfoPill(
                                text = "Máx. ${audioPolicy.maxBitrateKbps} kbps",
                                textColor = colors.accentSky,
                                borderColor = colors.borderSoft,
                                containerColor = colors.bgChannel,
                            )
                        }
                        if (audioPolicy.allowStereoAudio) {
                            VoiceAudioInfoPill(
                                text = "Estéreo",
                                textColor = colors.accentMint,
                                borderColor = colors.borderSoft,
                                containerColor = colors.bgChannel,
                            )
                        }
                        if (audioPolicy.allowMusicMode) {
                            VoiceAudioInfoPill(
                                text = "Modo Música",
                                textColor = colors.accentPrimary,
                                borderColor = colors.borderSoft,
                                containerColor = colors.bgChannel,
                            )
                        }
                    }
                }
            }

            HorizontalDivider(color = colors.borderSoft)

            // Lista visual de participantes atuais
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    text = "PARTICIPANTES (${participantIds.size})",
                    style = MaterialTheme.typography.labelSmall,
                    fontWeight = FontWeight.SemiBold,
                    color = colors.textTertiary,
                )

                if (participantIds.isEmpty()) {
                    Surface(
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(12.dp),
                        color = colors.bgElevated.copy(alpha = 0.65f),
                        border = BorderStroke(1.dp, colors.borderSoft),
                    ) {
                        Text(
                            text = "Canal vazio — seja o primeiro a entrar",
                            style = MaterialTheme.typography.bodyMedium,
                            color = colors.textSecondary,
                            modifier = Modifier.padding(horizontal = 14.dp, vertical = 14.dp),
                        )
                    }
                } else {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        participantIds.forEach { uid ->
                            val member = memberById[uid]
                            val memberUser = member?.user
                            val displayName = member?.label ?: uid
                            val customStatus = memberUser?.customStatus?.trim()
                            val avatarUrl = memberUser?.avatarUrl(instanceUrl)
                            val userStatus = memberUser?.status ?: "online"
                            val roleColorHex = member?.highestRoleColorHex
                            val roleColor = roleColorHex?.let { hex ->
                                runCatching { Color(android.graphics.Color.parseColor(hex)) }.getOrNull()
                            } ?: colors.textPrimary

                            val vState = voiceUserStates[uid]
                            val sState = spaceVoiceStates["${space.id}:$uid"] ?: spaceVoiceStates[uid]
                            val isMuted = (vState?.isMuted == true) ||
                                (sState?.spaceMuted == true) ||
                                (sState?.permissionMuted == true)
                            val isDeafened = (vState?.isDeafened == true) ||
                                (sState?.spaceDeafened == true)
                            val isCameraOn = vState?.isCameraOn == true
                            val isScreenSharing = vState?.isScreenSharing == true

                            Surface(
                                modifier = Modifier.fillMaxWidth(),
                                shape = RoundedCornerShape(12.dp),
                                color = colors.bgElevated,
                                border = BorderStroke(1.dp, colors.borderSoft),
                            ) {
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(horizontal = 12.dp, vertical = 9.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                                ) {
                                    AetherAvatar(
                                        imageUrl = avatarUrl,
                                        fallbackLabel = displayName,
                                        size = 36.dp,
                                        status = userStatus,
                                    )
                                    Column(
                                        modifier = Modifier.weight(1f),
                                        verticalArrangement = Arrangement.spacedBy(1.dp),
                                    ) {
                                        Text(
                                            text = displayName,
                                            style = MaterialTheme.typography.bodyMedium,
                                            fontWeight = FontWeight.Medium,
                                            color = roleColor,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                        if (!customStatus.isNullOrBlank()) {
                                            Text(
                                                text = customStatus,
                                                style = MaterialTheme.typography.labelSmall,
                                                color = colors.textSecondary,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis,
                                            )
                                        }
                                    }
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    ) {
                                        if (isScreenSharing) {
                                            Icon(
                                                imageVector = Icons.Default.ScreenShare,
                                                contentDescription = "Compartilhando tela",
                                                tint = colors.accentMint,
                                                modifier = Modifier.size(16.dp),
                                            )
                                        }
                                        if (isCameraOn) {
                                            Icon(
                                                imageVector = Icons.Default.Videocam,
                                                contentDescription = "Câmera ativa",
                                                tint = colors.accentSky,
                                                modifier = Modifier.size(16.dp),
                                            )
                                        }
                                        if (isMuted) {
                                            Icon(
                                                imageVector = Icons.Default.MicOff,
                                                contentDescription = "Microfone silenciado",
                                                tint = colors.accentPeach,
                                                modifier = Modifier.size(16.dp),
                                            )
                                        }
                                        if (isDeafened) {
                                            Icon(
                                                imageVector = Icons.Default.HeadsetOff,
                                                contentDescription = "Áudio silenciado",
                                                tint = colors.accentPeach,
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

            if (!canConnect) {
                Text(
                    text = "Você não tem permissão para entrar neste canal de voz.",
                    style = MaterialTheme.typography.labelSmall,
                    color = colors.accentAmber,
                )
            }

            Spacer(Modifier.height(2.dp))

            // Ações: Entrar na Chamada (primário) e Abrir Chat do Canal (secundário)
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                AetherPrimaryButton(
                    text = "Entrar na Chamada",
                    enabled = canConnect,
                    onClick = onJoinVoice,
                )

                val chatBorderColor = when {
                    mentionCount > 0 -> colors.accentPeach
                    unreadCount > 0 -> colors.accentSky
                    else -> colors.borderSoft
                }
                OutlinedButton(
                    onClick = onOpenChat,
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                    border = BorderStroke(1.dp, chatBorderColor),
                ) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Filled.Chat,
                        contentDescription = null,
                        tint = when {
                            mentionCount > 0 -> colors.accentPeach
                            unreadCount > 0 -> colors.accentSky
                            else -> colors.textPrimary
                        },
                        modifier = Modifier.size(18.dp),
                    )
                    Spacer(Modifier.width(8.dp))
                    Text(
                        text = "Abrir Chat do Canal",
                        color = colors.textPrimary,
                    )
                    if (mentionCount > 0) {
                        Spacer(Modifier.width(8.dp))
                        Badge(containerColor = colors.accentPeach) {
                            Text("$mentionCount")
                        }
                    } else if (unreadCount > 0) {
                        Spacer(Modifier.width(8.dp))
                        Box(
                            modifier = Modifier
                                .size(8.dp)
                                .clip(CircleShape)
                                .background(colors.accentSky),
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun VoiceAudioInfoPill(
    text: String,
    textColor: Color,
    borderColor: Color,
    containerColor: Color,
) {
    Surface(
        shape = RoundedCornerShape(999.dp),
        color = containerColor,
        border = BorderStroke(1.dp, borderColor),
    ) {
        Text(
            text = text,
            style = MaterialTheme.typography.labelSmall,
            color = textColor,
            modifier = Modifier.padding(horizontal = 9.dp, vertical = 4.dp),
        )
    }
}
