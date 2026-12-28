package com.backspace.feature.spaces

import android.content.Intent
import android.net.Uri
import android.widget.Toast
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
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
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Chat
import androidx.compose.material.icons.automirrored.filled.VolumeUp
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.AdminPanelSettings
import androidx.compose.material.icons.filled.CreateNewFolder
import androidx.compose.material.icons.filled.ExpandLess
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.filled.Flag
import androidx.compose.material.icons.filled.Folder
import androidx.compose.material.icons.filled.FolderOpen
import androidx.compose.material.icons.filled.Group
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.NotificationsOff
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Tag
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Badge
import androidx.compose.material3.BottomSheetDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.backspace.core.designsystem.AetherAvatar
import com.backspace.core.designsystem.AetherPrimaryButton
import com.backspace.core.designsystem.AetherPurpleSlider
import com.backspace.core.designsystem.AetherSurfaceCard
import com.backspace.core.designsystem.AetherTheme
import com.backspace.core.model.Channel
import com.backspace.core.model.ChannelCategory
import com.backspace.core.model.ChannelTreeBuilder
import com.backspace.core.model.ChosenUserStatus
import com.backspace.core.model.ExploreSpaceItem
import com.backspace.core.model.LastFmNowPlayingResponse
import com.backspace.core.model.MemberWithUser
import com.backspace.core.model.PermissionBits
import com.backspace.core.model.Space
import com.backspace.core.model.SpaceBanItem
import androidx.compose.ui.draw.clip
import com.backspace.core.model.DirectorySpaceItem
import com.backspace.core.model.InvitePreviewResponse
import com.backspace.core.model.MyJoinRequestItem
import com.backspace.core.model.NotificationPolicyHelper
import com.backspace.core.model.NotificationSetting
import com.backspace.core.model.SpaceFolder
import com.backspace.core.model.SpaceLayoutItem
import com.backspace.core.model.SpaceTreeItem
import com.backspace.core.model.StatusRevertDuration
import com.backspace.core.model.UserMutualsResponse
import com.backspace.core.network.BackspaceRestClient
import com.backspace.core.network.BackspaceWebSocketClient
import com.backspace.core.network.UpdateSpaceAdminRequest
import com.backspace.core.voice.BackspaceVoiceEngine
import com.backspace.core.voice.VoiceConnectionStatus
import kotlinx.coroutines.launch

@OptIn(ExperimentalFoundationApi::class, ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun SpacesScreen(
    instanceUrl: String,
    jwtToken: String,
    restClient: BackspaceRestClient,
    wsClient: BackspaceWebSocketClient,
    voiceEngine: BackspaceVoiceEngine,
    spacesTitle: String,
    noSpacesText: String,
    activeVoiceBannerPrefix: String,
    statusPickerTitle: String,
    statusOnlineLabel: String,
    statusIdleLabel: String,
    statusDndLabel: String,
    customStatusPlaceholder: String,
    revertTimerLabel: String,
    membersTitle: String,
    sendDmLabel: String,
    spaceAdminTitle: String,
    saveLabel: String,
    cancelLabel: String,
    onOpenDirectDm: (dmChannelId: String, dmTitle: String) -> Unit,
    onOpenTextChannel: (Channel) -> Unit,
    onJoinVoiceChannel: (Space, ChannelCategory?, Channel) -> Unit,
    onOpenActiveVoice: () -> Unit,
    showVoiceBanner: Boolean = true,
    modifier: Modifier = Modifier,
) {
    val colors = AetherTheme.colors
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val snapshot by wsClient.snapshot.collectAsStateWithLifecycle()
    val voiceState by voiceEngine.state.collectAsStateWithLifecycle()

    var selectedSpaceId by rememberSaveable { mutableStateOf<String?>(null) }
    var showStatusDialog by remember { mutableStateOf(false) }
    var showMembersDialog by remember { mutableStateOf(false) }
    var selectedProfileMember by remember { mutableStateOf<MemberWithUser?>(null) }
    var showSpaceAdminDialog by remember { mutableStateOf(false) }
    var showAddOrExploreDialog by remember { mutableStateOf(false) }
    var showFoldersManagerDialog by remember { mutableStateOf(false) }
    var notifTarget by remember { mutableStateOf<SpaceNotifTarget?>(null) }
    var actionChannelForMenu by remember { mutableStateOf<Channel?>(null) }
    var actionCategoryForMenu by remember { mutableStateOf<ChannelCategory?>(null) }
    var voiceJoinTarget by remember { mutableStateOf<VoiceJoinSheetTarget?>(null) }
    val expandedFolders = remember { mutableStateMapOf<String, Boolean>() }
    var editingChannel by remember { mutableStateOf<Channel?>(null) }
    var editingCategory by remember { mutableStateOf<ChannelCategory?>(null) }
    var showCreateChannelOrCategory by remember { mutableStateOf(false) }
    var showReorderStructure by remember { mutableStateOf(false) }
    var memberPendingKick by remember { mutableStateOf<MemberWithUser?>(null) }
    var memberPendingBan by remember { mutableStateOf<MemberWithUser?>(null) }
    var memberPendingInstanceBan by remember { mutableStateOf<MemberWithUser?>(null) }
    var instanceBanReason by remember { mutableStateOf("") }
    var instanceBanDurationDays by remember { mutableStateOf<Int?>(null) }
    var instanceBanDeleteAccount by remember { mutableStateOf(false) }
    var isSubmittingInstanceBan by remember { mutableStateOf(false) }
    var memberPendingReport by remember { mutableStateOf<MemberWithUser?>(null) }
    var reportReason by remember { mutableStateOf("spam") }
    var reportDetails by remember { mutableStateOf("") }
    var isSubmittingReport by remember { mutableStateOf(false) }
    val collapsedCategories = remember { mutableStateMapOf<String, Boolean>() }

    val selectedSpace = snapshot.spaces.firstOrNull { it.id == selectedSpaceId }
        ?: snapshot.spaces.firstOrNull()
    val isSpaceAdmin = selectedSpace != null && (
        PermissionBits.hasPermission(selectedSpace.myPermissions, PermissionBits.ADMINISTRATOR) ||
            selectedSpace.ownerId == snapshot.currentUser?.id
        )
    val isInstanceAdmin = snapshot.currentUser?.isAdmin == true

    // Telas dedicadas em tela cheia (Fase 2) — substituindo diálogos apertados
    if (showSpaceAdminDialog && selectedSpace != null) {
        Box(modifier = modifier.fillMaxSize()) {
            SpaceSettingsHostScreen(
                instanceUrl = instanceUrl,
                token = jwtToken,
                space = selectedSpace,
                currentUserId = snapshot.currentUser?.id.orEmpty(),
                restClient = restClient,
                onSpaceUpdated = {
                    scope.launch { runCatching { wsClient.refreshSpaceDetail(selectedSpace.id) } }
                },
                onSpaceLeftOrDeleted = {
                    showSpaceAdminDialog = false
                    selectedSpaceId = snapshot.spaces.firstOrNull { it.id != selectedSpace.id }?.id
                },
                onBack = { showSpaceAdminDialog = false },
            )
        }
        return
    }

    if (editingChannel != null && selectedSpace != null) {
        val targetChannel = editingChannel!!
        Box(modifier = modifier.fillMaxSize()) {
            ChannelSettingsHostScreen(
                instanceUrl = instanceUrl,
                token = jwtToken,
                space = selectedSpace,
                channel = targetChannel,
                restClient = restClient,
                onChanged = {
                    scope.launch { runCatching { wsClient.refreshSpaceDetail(selectedSpace.id) } }
                },
                onDeleted = {
                    editingChannel = null
                    scope.launch { runCatching { wsClient.refreshSpaceDetail(selectedSpace.id) } }
                },
                onBack = { editingChannel = null },
            )
        }
        return
    }

    if (editingCategory != null && selectedSpace != null) {
        val targetCategory = editingCategory!!
        Box(modifier = modifier.fillMaxSize()) {
            CategorySettingsHostScreen(
                instanceUrl = instanceUrl,
                token = jwtToken,
                space = selectedSpace,
                category = targetCategory,
                restClient = restClient,
                onChanged = {
                    scope.launch { runCatching { wsClient.refreshSpaceDetail(selectedSpace.id) } }
                },
                onDeleted = {
                    editingCategory = null
                    scope.launch { runCatching { wsClient.refreshSpaceDetail(selectedSpace.id) } }
                },
                onBack = { editingCategory = null },
            )
        }
        return
    }

    if (showStatusDialog) {
        StatusPickerDialog(
            currentStatus = snapshot.currentUser?.status ?: "online",
            currentCustomStatus = snapshot.currentUser?.customStatus.orEmpty(),
            title = statusPickerTitle,
            onlineLabel = statusOnlineLabel,
            idleLabel = statusIdleLabel,
            dndLabel = statusDndLabel,
            customStatusPlaceholder = customStatusPlaceholder,
            revertTimerLabel = revertTimerLabel,
            saveLabel = saveLabel,
            cancelLabel = cancelLabel,
            onDismiss = { showStatusDialog = false },
            onSave = { status, custom, revert ->
                wsClient.setStatusWithOptionalRevert(status, custom.ifBlank { null }, revert)
                showStatusDialog = false
            },
        )
    }

    if (showMembersDialog && selectedSpace != null) {
        MembersListDialog(
            instanceUrl = instanceUrl,
            title = "$membersTitle (${selectedSpace.members.size})",
            members = selectedSpace.members,
            onSelectMember = { member ->
                showMembersDialog = false
                selectedProfileMember = member
            },
            onDismiss = { showMembersDialog = false },
        )
    }

    selectedProfileMember?.let { member ->
        UserProfileDialog(
            instanceUrl = instanceUrl,
            jwtToken = jwtToken,
            restClient = restClient,
            member = member,
            isMe = member.userId == snapshot.currentUser?.id,
            canModerate = isSpaceAdmin && member.userId != snapshot.currentUser?.id,
            isInstanceAdmin = isInstanceAdmin,
            sendDmLabel = sendDmLabel,
            onSendDm = {
                selectedProfileMember = null
                scope.launch {
                    runCatching {
                        val dm = restClient.createOrOpenDm(instanceUrl, jwtToken, member.userId)
                        wsClient.addOrUpdateDmChannel(dm)
                        dm
                    }.onSuccess { dm ->
                        onOpenDirectDm(dm.id, dm.displayTitle(snapshot.currentUser?.id))
                    }
                }
            },
            onKick = {
                selectedProfileMember = null
                memberPendingKick = member
            },
            onBan = {
                selectedProfileMember = null
                memberPendingBan = member
            },
            onReport = {
                selectedProfileMember = null
                reportReason = "spam"
                reportDetails = ""
                memberPendingReport = member
            },
            onBanFromInstance = {
                selectedProfileMember = null
                instanceBanReason = ""
                instanceBanDurationDays = null
                instanceBanDeleteAccount = false
                memberPendingInstanceBan = member
            },
            onDismiss = { selectedProfileMember = null },
        )
    }

    memberPendingReport?.let { targetMember ->
        val reportReasons = remember {
            listOf(
                "spam" to "Spam",
                "harassment" to "Assédio",
                "hate_speech" to "Discurso de ódio",
                "nsfw" to "Conteúdo impróprio (NSFW)",
                "impersonation" to "Falsidade ideológica",
                "foi_paia" to "Foi paia",
                "trava_zap" to "Trava zap",
                "other" to "Outro",
            )
        }
        AlertDialog(
            onDismissRequest = { if (!isSubmittingReport) memberPendingReport = null },
            containerColor = colors.bgChannel,
            title = { Text("Denunciar ${targetMember.label}", color = colors.textPrimary) },
            text = {
                Column(
                    modifier = Modifier.verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Text(
                        text = "Selecione o motivo da denúncia:",
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.textSecondary,
                    )
                    reportReasons.forEach { (code, label) ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable(enabled = !isSubmittingReport) { reportReason = code }
                                .padding(vertical = 2.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            RadioButton(
                                selected = reportReason == code,
                                onClick = { if (!isSubmittingReport) reportReason = code },
                            )
                            Text(
                                text = label,
                                style = MaterialTheme.typography.bodyMedium,
                                color = colors.textPrimary,
                            )
                        }
                    }
                    Spacer(Modifier.height(4.dp))
                    OutlinedTextField(
                        value = reportDetails,
                        onValueChange = { reportDetails = it },
                        label = { Text("Detalhes (opcional)") },
                        maxLines = 3,
                        enabled = !isSubmittingReport,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            },
            confirmButton = {
                TextButton(
                    enabled = !isSubmittingReport,
                    onClick = {
                        val spaceId = selectedSpace?.id
                        isSubmittingReport = true
                        scope.launch {
                            runCatching {
                                restClient.createReport(
                                    instanceUrl = instanceUrl,
                                    token = jwtToken,
                                    targetType = "user",
                                    reason = reportReason,
                                    targetUserId = targetMember.userId,
                                    spaceId = spaceId,
                                    details = reportDetails.trim().ifBlank { null },
                                )
                            }.onSuccess {
                                isSubmittingReport = false
                                memberPendingReport = null
                                Toast.makeText(context, "Denúncia enviada com sucesso.", Toast.LENGTH_SHORT).show()
                            }.onFailure { err ->
                                isSubmittingReport = false
                                Toast.makeText(
                                    context,
                                    err.message ?: "Erro ao enviar denúncia.",
                                    Toast.LENGTH_SHORT,
                                ).show()
                            }
                        }
                    },
                ) {
                    Text(
                        text = if (isSubmittingReport) "Enviando..." else "Enviar denúncia",
                        color = colors.accentAmber,
                    )
                }
            },
            dismissButton = {
                TextButton(
                    enabled = !isSubmittingReport,
                    onClick = { memberPendingReport = null },
                ) {
                    Text(cancelLabel, color = colors.textSecondary)
                }
            },
        )
    }

    memberPendingKick?.let { member ->
        AlertDialog(
            onDismissRequest = { memberPendingKick = null },
            containerColor = colors.bgChannel,
            title = { Text("Expulsar membro?", color = colors.textPrimary) },
            text = {
                Text(
                    text = "Tem certeza que deseja expulsar ${member.label} deste Grupo?",
                    color = colors.textSecondary,
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        val sid = selectedSpace?.id
                        memberPendingKick = null
                        if (sid != null) {
                            scope.launch {
                                runCatching {
                                    restClient.kickMember(instanceUrl, jwtToken, sid, member.userId)
                                    wsClient.refreshSpaceDetail(sid)
                                }
                            }
                        }
                    },
                ) {
                    Text("Expulsar", color = colors.accentAmber)
                }
            },
            dismissButton = {
                TextButton(onClick = { memberPendingKick = null }) {
                    Text(cancelLabel, color = colors.textSecondary)
                }
            },
        )
    }

    memberPendingBan?.let { member ->
        AlertDialog(
            onDismissRequest = { memberPendingBan = null },
            containerColor = colors.bgChannel,
            title = { Text("Banir membro?", color = colors.textPrimary) },
            text = {
                Text(
                    text = "Tem certeza que deseja banir ${member.label} deste Grupo? O usuário não poderá entrar novamente até ser desbanido.",
                    color = colors.textSecondary,
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        val sid = selectedSpace?.id
                        memberPendingBan = null
                        if (sid != null) {
                            scope.launch {
                                runCatching {
                                    restClient.banMember(instanceUrl, jwtToken, sid, member.userId)
                                    wsClient.refreshSpaceDetail(sid)
                                }
                            }
                        }
                    },
                ) {
                    Text("Banir", color = colors.accentPeach)
                }
            },
            dismissButton = {
                TextButton(onClick = { memberPendingBan = null }) {
                    Text(cancelLabel, color = colors.textSecondary)
                }
            },
        )
    }

    val targetInstanceBanMember = memberPendingInstanceBan
    if (targetInstanceBanMember != null) {
        val banDurationOptions = remember {
            listOf(
                null to "Permanente",
                7 to "7 dias",
                30 to "30 dias",
            )
        }
        AlertDialog(
            onDismissRequest = { if (!isSubmittingInstanceBan) memberPendingInstanceBan = null },
            containerColor = colors.bgChannel,
            title = { Text("Banir ${targetInstanceBanMember.label} da Instância", color = colors.textPrimary) },
            text = {
                Column(
                    modifier = Modifier.verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Text(
                        text = "Bloqueia a conta e impede novos acessos nesta instância.",
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.textSecondary,
                    )
                    OutlinedTextField(
                        value = instanceBanReason,
                        onValueChange = { instanceBanReason = it.take(300) },
                        label = { Text("Motivo (opcional)") },
                        minLines = 2,
                        maxLines = 4,
                        enabled = !isSubmittingInstanceBan,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Text(
                        text = "Duração",
                        style = MaterialTheme.typography.labelMedium,
                        color = colors.textSecondary,
                    )
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        banDurationOptions.forEach { (days, label) ->
                            FilterChip(
                                selected = instanceBanDurationDays == days,
                                enabled = !isSubmittingInstanceBan,
                                onClick = { instanceBanDurationDays = days },
                                label = { Text(label) },
                            )
                        }
                    }
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = "Excluir conta permanentemente",
                            style = MaterialTheme.typography.bodySmall,
                            color = colors.textPrimary,
                            modifier = Modifier.weight(1f),
                        )
                        Spacer(Modifier.width(12.dp))
                        Switch(
                            checked = instanceBanDeleteAccount,
                            enabled = !isSubmittingInstanceBan,
                            onCheckedChange = { instanceBanDeleteAccount = it },
                        )
                    }
                }
            },
            confirmButton = {
                TextButton(
                    enabled = !isSubmittingInstanceBan,
                    onClick = {
                        val sid = selectedSpace?.id
                        val targetUserId = targetInstanceBanMember.user?.id?.takeIf { it.isNotBlank() }
                            ?: targetInstanceBanMember.userId
                        val reasonVal = instanceBanReason.trim().ifBlank { null }
                        val durationVal = instanceBanDurationDays
                        val deleteVal = instanceBanDeleteAccount
                        isSubmittingInstanceBan = true
                        scope.launch {
                            runCatching {
                                restClient.banAdminUser(
                                    instanceUrl = instanceUrl,
                                    token = jwtToken,
                                    userId = targetUserId,
                                    reason = reasonVal,
                                    durationDays = durationVal,
                                    deleteAccount = deleteVal,
                                )
                            }.onSuccess {
                                isSubmittingInstanceBan = false
                                memberPendingInstanceBan = null
                                Toast.makeText(
                                    context,
                                    "${targetInstanceBanMember.label} banido da instância.",
                                    Toast.LENGTH_SHORT,
                                ).show()
                                if (sid != null) {
                                    runCatching { wsClient.refreshSpaceDetail(sid) }
                                }
                            }.onFailure { err ->
                                isSubmittingInstanceBan = false
                                Toast.makeText(
                                    context,
                                    err.message ?: "Erro ao banir usuário da instância.",
                                    Toast.LENGTH_SHORT,
                                ).show()
                            }
                        }
                    },
                ) {
                    Text(
                        text = if (isSubmittingInstanceBan) "Banindo..." else "Banir da Instância",
                        color = colors.accentPeach,
                    )
                }
            },
            dismissButton = {
                TextButton(
                    enabled = !isSubmittingInstanceBan,
                    onClick = { memberPendingInstanceBan = null },
                ) {
                    Text(cancelLabel, color = colors.textSecondary)
                }
            },
        )
    }

    if (showCreateChannelOrCategory && selectedSpace != null) {
        CreateChannelOrCategoryDialog(
            instanceUrl = instanceUrl,
            token = jwtToken,
            space = selectedSpace,
            restClient = restClient,
            onCreated = {
                showCreateChannelOrCategory = false
                scope.launch { runCatching { wsClient.refreshSpaceDetail(selectedSpace.id) } }
            },
            onDismiss = { showCreateChannelOrCategory = false },
        )
    }

    if (showReorderStructure && selectedSpace != null) {
        ReorderSpaceStructureDialog(
            instanceUrl = instanceUrl,
            token = jwtToken,
            space = selectedSpace,
            restClient = restClient,
            onSaved = {
                showReorderStructure = false
                scope.launch { runCatching { wsClient.refreshSpaceDetail(selectedSpace.id) } }
            },
            onDismiss = { showReorderStructure = false },
        )
    }

    if (showAddOrExploreDialog) {
        AddOrExploreSpaceDialog(
            instanceUrl = instanceUrl,
            jwtToken = jwtToken,
            restClient = restClient,
            wsClient = wsClient,
            onSpaceJoined = { spaceId ->
                selectedSpaceId = spaceId
                showAddOrExploreDialog = false
            },
            onDismiss = { showAddOrExploreDialog = false },
        )
    }

    if (showFoldersManagerDialog) {
        SpaceFoldersManagerDialog(
            instanceUrl = instanceUrl,
            token = jwtToken,
            spaces = snapshot.spaces,
            layout = snapshot.spaceLayout,
            folders = snapshot.spaceFolders,
            restClient = restClient,
            wsClient = wsClient,
            onDismiss = { showFoldersManagerDialog = false },
        )
    }

    notifTarget?.let { target ->
        NotificationSettingsDialog(
            instanceUrl = instanceUrl,
            token = jwtToken,
            title = target.title,
            spaceId = target.spaceId,
            categoryId = target.categoryId,
            channelId = target.channelId,
            currentSetting = target.currentSetting,
            restClient = restClient,
            wsClient = wsClient,
            onDismiss = { notifTarget = null },
        )
    }

    voiceJoinTarget?.let { target ->
        val targetSpace = snapshot.spaces.firstOrNull { it.id == target.spaceId }
        val targetChannel = targetSpace?.channels?.firstOrNull { it.id == target.channelId }
        if (targetSpace != null && targetChannel != null) {
            val targetCategory = target.categoryId?.let { cid ->
                targetSpace.categories.firstOrNull { it.id == cid }
            }
            val targetMemberById = remember(targetSpace.members) {
                targetSpace.members.associateBy { it.userId }
            }
            val targetChannelPerms = targetChannel.myPermissions?.takeIf { it.isNotBlank() }
                ?: targetSpace.myPermissions
            val canConnectTarget = PermissionBits.hasPermission(targetChannelPerms, PermissionBits.CONNECT)
            MobileVoiceJoinSheet(
                instanceUrl = instanceUrl,
                space = targetSpace,
                category = targetCategory,
                channel = targetChannel,
                participantIds = snapshot.voiceStates[targetChannel.id].orEmpty(),
                memberById = targetMemberById,
                voiceUserStates = snapshot.voiceUserStates,
                spaceVoiceStates = snapshot.spaceVoiceStates,
                streamingLimits = snapshot.streamingLimits,
                canConnect = canConnectTarget,
                unreadCount = snapshot.channelUnreadCounts[targetChannel.id] ?: 0,
                mentionCount = snapshot.channelMentionCounts[targetChannel.id] ?: 0,
                onJoinVoice = {
                    voiceJoinTarget = null
                    onJoinVoiceChannel(targetSpace, targetCategory, targetChannel)
                },
                onOpenChat = {
                    voiceJoinTarget = null
                    onOpenTextChannel(targetChannel)
                },
                onDismiss = { voiceJoinTarget = null },
            )
        } else {
            LaunchedEffect(target) {
                voiceJoinTarget = null
            }
        }
    }

    val currentSpaceForMenus = selectedSpace
    actionChannelForMenu?.let { ch ->
        if (currentSpaceForMenus != null) {
            val channelSheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
            val channelMuted = NotificationPolicyHelper.isMuted(
                settings = snapshot.notificationSettings,
                spaceId = currentSpaceForMenus.id,
                categoryId = ch.categoryId,
                channelId = ch.id,
            )
            val channelMenuMentions = snapshot.channelMentionCounts[ch.id] ?: 0
            val channelMenuUnreads = snapshot.channelUnreadCounts[ch.id] ?: 0
            ModalBottomSheet(
                onDismissRequest = { actionChannelForMenu = null },
                sheetState = channelSheetState,
                containerColor = colors.bgChannel,
                contentColor = colors.textPrimary,
                dragHandle = {
                    BottomSheetDefaults.DragHandle(color = colors.textTertiary)
                },
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .navigationBarsPadding()
                        .padding(horizontal = 20.dp)
                        .padding(bottom = 20.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Surface(
                            shape = RoundedCornerShape(12.dp),
                            color = colors.bgElevated,
                            border = BorderStroke(1.dp, colors.borderSoft),
                            modifier = Modifier.size(40.dp),
                        ) {
                            Box(contentAlignment = Alignment.Center) {
                                Icon(
                                    imageVector = if (ch.isVoice) Icons.AutoMirrored.Filled.VolumeUp else Icons.Default.Tag,
                                    contentDescription = null,
                                    tint = if (ch.isVoice) colors.accentPrimary else colors.textSecondary,
                                    modifier = Modifier.size(20.dp),
                                )
                            }
                        }
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = if (ch.isVoice) ch.name else "#${ch.name}",
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.SemiBold,
                                color = colors.textPrimary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            Text(
                                text = if (ch.isVoice) {
                                    "Canal de voz · ${currentSpaceForMenus.name}"
                                } else {
                                    "Canal de texto · ${currentSpaceForMenus.name}"
                                },
                                style = MaterialTheme.typography.bodySmall,
                                color = colors.textSecondary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }

                    HorizontalDivider(color = colors.borderSoft)

                    if (ch.isVoice) {
                        SpacesActionSheetRow(
                            icon = Icons.AutoMirrored.Filled.Chat,
                            iconTint = if (channelMenuMentions > 0) colors.accentPeach else colors.accentSky,
                            title = "Abrir Chat do Canal",
                            subtitle = "Ler e enviar mensagens sem entrar na chamada",
                            mentionCount = channelMenuMentions,
                            unreadCount = channelMenuUnreads,
                            onClick = {
                                actionChannelForMenu = null
                                onOpenTextChannel(ch)
                            },
                        )
                    }

                    SpacesActionSheetRow(
                        icon = if (channelMuted) Icons.Default.NotificationsOff else Icons.Default.Notifications,
                        iconTint = if (channelMuted) colors.accentAmber else colors.accentPrimary,
                        title = "Notificações do Canal",
                        subtitle = if (channelMuted) {
                            "Silenciado — toque para ajustar"
                        } else {
                            "Alertas, menções e silenciamento"
                        },
                        onClick = {
                            notifTarget = SpaceNotifTarget(
                                title = if (ch.isVoice) "Notificações · ${ch.name}" else "Notificações · #${ch.name}",
                                spaceId = currentSpaceForMenus.id,
                                channelId = ch.id,
                                currentSetting = NotificationPolicyHelper.findForChannel(
                                    snapshot.notificationSettings,
                                    ch.id,
                                ),
                            )
                            actionChannelForMenu = null
                        },
                    )

                    if (isSpaceAdmin) {
                        SpacesActionSheetRow(
                            icon = Icons.Default.Settings,
                            iconTint = colors.accentAmber,
                            title = "Configurar Canal",
                            subtitle = "Nome, tópico, permissões e ajustes",
                            onClick = {
                                editingChannel = ch
                                actionChannelForMenu = null
                            },
                        )
                    }
                }
            }
        } else {
            LaunchedEffect(ch.id) {
                actionChannelForMenu = null
            }
        }
    }

    actionCategoryForMenu?.let { cat ->
        if (currentSpaceForMenus != null) {
            val categorySheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
            val categoryMuted = NotificationPolicyHelper.isMuted(
                settings = snapshot.notificationSettings,
                spaceId = currentSpaceForMenus.id,
                categoryId = cat.id,
                channelId = null,
            )
            ModalBottomSheet(
                onDismissRequest = { actionCategoryForMenu = null },
                sheetState = categorySheetState,
                containerColor = colors.bgChannel,
                contentColor = colors.textPrimary,
                dragHandle = {
                    BottomSheetDefaults.DragHandle(color = colors.textTertiary)
                },
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .navigationBarsPadding()
                        .padding(horizontal = 20.dp)
                        .padding(bottom = 20.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Surface(
                            shape = RoundedCornerShape(12.dp),
                            color = colors.bgElevated,
                            border = BorderStroke(1.dp, colors.borderSoft),
                            modifier = Modifier.size(40.dp),
                        ) {
                            Box(contentAlignment = Alignment.Center) {
                                Icon(
                                    imageVector = Icons.Default.Folder,
                                    contentDescription = null,
                                    tint = colors.accentPrimary,
                                    modifier = Modifier.size(20.dp),
                                )
                            }
                        }
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = cat.name,
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.SemiBold,
                                color = colors.textPrimary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            Text(
                                text = "Categoria · ${currentSpaceForMenus.name}",
                                style = MaterialTheme.typography.bodySmall,
                                color = colors.textSecondary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }

                    HorizontalDivider(color = colors.borderSoft)

                    SpacesActionSheetRow(
                        icon = if (categoryMuted) Icons.Default.NotificationsOff else Icons.Default.Notifications,
                        iconTint = if (categoryMuted) colors.accentAmber else colors.accentPrimary,
                        title = "Notificações da Categoria",
                        subtitle = if (categoryMuted) {
                            "Silenciada — toque para ajustar"
                        } else {
                            "Alertas para todos os canais da categoria"
                        },
                        onClick = {
                            notifTarget = SpaceNotifTarget(
                                title = "Notificações · ${cat.name}",
                                spaceId = currentSpaceForMenus.id,
                                categoryId = cat.id,
                                currentSetting = NotificationPolicyHelper.findForCategory(
                                    snapshot.notificationSettings,
                                    cat.id,
                                ),
                            )
                            actionCategoryForMenu = null
                        },
                    )

                    if (isSpaceAdmin) {
                        SpacesActionSheetRow(
                            icon = Icons.Default.Settings,
                            iconTint = colors.accentAmber,
                            title = "Configurar Categoria",
                            subtitle = "Renomear, permissões e opções da categoria",
                            onClick = {
                                editingCategory = cat
                                actionCategoryForMenu = null
                            },
                        )
                    }
                }
            }
        } else {
            LaunchedEffect(cat.id) {
                actionCategoryForMenu = null
            }
        }
    }

    Column(
        modifier = modifier
            .fillMaxSize()
            .background(colors.bgBase)
            .padding(horizontal = 16.dp, vertical = 12.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier
                    .weight(1f)
                    .clickable { showStatusDialog = true },
            ) {
                AetherAvatar(
                    imageUrl = snapshot.currentUser?.avatarUrl(instanceUrl),
                    fallbackLabel = snapshot.currentUser?.label ?: "?",
                    size = 38.dp,
                    status = snapshot.currentUser?.status ?: "offline",
                )
                Spacer(Modifier.width(10.dp))
                Column {
                    Text(
                        text = snapshot.currentUser?.label ?: spacesTitle,
                        style = MaterialTheme.typography.titleMedium,
                        color = colors.textPrimary,
                    )
                    val subtitle = snapshot.currentUser?.customStatus?.takeIf { it.isNotBlank() }
                        ?: selectedSpace?.name
                        ?: snapshot.connectionState.name
                    Text(
                        text = subtitle,
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.textSecondary,
                    )
                }
            }
            Row {
                IconButton(onClick = { showAddOrExploreDialog = true }) {
                    Icon(
                        imageVector = Icons.Default.Add,
                        contentDescription = "Create / Join / Explore Space",
                        tint = colors.accentPrimary,
                    )
                }
                IconButton(onClick = { showFoldersManagerDialog = true }) {
                    Icon(
                        imageVector = Icons.Default.CreateNewFolder,
                        contentDescription = "Pastas e ordem dos Grupos",
                        tint = colors.textSecondary,
                    )
                }
                if (selectedSpace != null) {
                    val spaceMuted = NotificationPolicyHelper.isMuted(
                        settings = snapshot.notificationSettings,
                        spaceId = selectedSpace.id,
                        categoryId = null,
                        channelId = null,
                    )
                    IconButton(
                        onClick = {
                            notifTarget = SpaceNotifTarget(
                                title = "Notificações · ${selectedSpace.name}",
                                spaceId = selectedSpace.id,
                                currentSetting = NotificationPolicyHelper.findForSpace(
                                    snapshot.notificationSettings,
                                    selectedSpace.id,
                                ),
                            )
                        },
                    ) {
                        Icon(
                            imageVector = if (spaceMuted) Icons.Default.NotificationsOff else Icons.Default.Notifications,
                            contentDescription = "Notificações do Grupo",
                            tint = if (spaceMuted) colors.accentAmber else colors.textSecondary,
                        )
                    }
                    IconButton(onClick = { showMembersDialog = true }) {
                        Icon(
                            imageVector = Icons.Default.Group,
                            contentDescription = "Members",
                            tint = colors.textSecondary,
                        )
                    }
                }
                if (isSpaceAdmin) {
                    IconButton(onClick = { showSpaceAdminDialog = true }) {
                        Icon(
                            imageVector = Icons.Default.AdminPanelSettings,
                            contentDescription = "Space Admin",
                            tint = colors.accentAmber,
                        )
                    }
                }
            }
        }

        Spacer(Modifier.height(10.dp))

        if (showVoiceBanner && (voiceState.status == VoiceConnectionStatus.CONNECTED || voiceState.status == VoiceConnectionStatus.CONNECTING)) {
            Surface(
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable(onClick = onOpenActiveVoice),
                shape = RoundedCornerShape(14.dp),
                color = colors.accentPrimary.copy(alpha = 0.2f),
            ) {
                Row(
                    modifier = Modifier.padding(14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Column {
                        Text(
                            text = "$activeVoiceBannerPrefix · ${voiceState.channelName}",
                            style = MaterialTheme.typography.titleSmall,
                            color = colors.accentMint,
                        )
                        Text(
                            text = "${voiceState.spaceName} · Opus ${voiceState.effectiveAudio.bitrateKbps} kbps",
                            style = MaterialTheme.typography.bodySmall,
                            color = colors.textSecondary,
                        )
                    }
                    Icon(
                        imageVector = Icons.AutoMirrored.Filled.VolumeUp,
                        contentDescription = null,
                        tint = colors.accentMint,
                    )
                }
            }
            Spacer(Modifier.height(10.dp))
        }

        if (snapshot.spaces.isEmpty()) {
            AetherSurfaceCard {
                Text(text = noSpacesText, color = colors.textSecondary)
            }
            return
        }

        // Lista horizontal de Grupos e Pastas sincronizados via space-layout + bolinha de menções
        val expandedFoldersSnapshot = expandedFolders.toMap()
        val spaceBarItems = remember(
            snapshot.spaces,
            snapshot.spaceLayout,
            snapshot.spaceFolders,
            expandedFoldersSnapshot,
        ) {
            val spaceById = snapshot.spaces.associateBy { it.id }
            val folderById = snapshot.spaceFolders.associateBy { it.id }
            val result = mutableListOf<SpaceBarEntry>()
            val coveredSpaceIds = mutableSetOf<String>()
            val coveredFolderIds = mutableSetOf<String>()

            fun appendFolder(folder: SpaceFolder) {
                val members = folder.spaceIds.mapNotNull { sid ->
                    if (coveredSpaceIds.add(sid)) spaceById[sid] else null
                }
                if (members.isNotEmpty()) {
                    val isExpanded = expandedFoldersSnapshot[folder.id] == true
                    result.add(SpaceBarEntry.FolderChip(folder = folder, members = members, isExpanded = isExpanded))
                    if (isExpanded) {
                        members.forEach { sp ->
                            result.add(
                                SpaceBarEntry.SingleSpace(
                                    space = sp,
                                    inFolderColorHex = folder.color,
                                    keyPrefix = "fld_${folder.id}",
                                ),
                            )
                        }
                    }
                }
            }

            snapshot.spaceLayout.forEach { item ->
                if (item.t == "f" && coveredFolderIds.add(item.id)) {
                    folderById[item.id]?.let(::appendFolder)
                } else if (item.t == "s") {
                    val sp = spaceById[item.id]
                    if (sp != null && coveredSpaceIds.add(sp.id)) {
                        result.add(SpaceBarEntry.SingleSpace(space = sp))
                    }
                }
            }
            snapshot.spaceFolders.forEach { folder ->
                if (coveredFolderIds.add(folder.id)) {
                    appendFolder(folder)
                }
            }
            snapshot.spaces.forEach { sp ->
                if (coveredSpaceIds.add(sp.id)) {
                    result.add(SpaceBarEntry.SingleSpace(space = sp))
                }
            }
            result.toList()
        }

        LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            items(spaceBarItems, key = { it.stableKey }) { entry ->
                when (entry) {
                    is SpaceBarEntry.FolderChip -> {
                        val folderColor = parseFolderColor(entry.folder.color, colors.accentPrimary)
                        val folderMentions = entry.members.sumOf { snapshot.mentionsForSpace(it) }
                        val containsSelected = entry.members.any { it.id == selectedSpace?.id }
                        FilterChip(
                            selected = entry.isExpanded || containsSelected,
                            onClick = { expandedFolders[entry.folder.id] = !entry.isExpanded },
                            leadingIcon = {
                                Icon(
                                    imageVector = if (entry.isExpanded) Icons.Default.FolderOpen else Icons.Default.Folder,
                                    contentDescription = null,
                                    tint = folderColor,
                                    modifier = Modifier.size(18.dp),
                                )
                            },
                            trailingIcon = if (folderMentions > 0) {
                                {
                                    Badge(containerColor = colors.accentPeach) {
                                        Text("$folderMentions")
                                    }
                                }
                            } else {
                                null
                            },
                            label = {
                                Text(
                                    text = entry.folder.name?.takeIf { it.isNotBlank() } ?: "Pasta (${entry.members.size})",
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            },
                        )
                    }

                    is SpaceBarEntry.SingleSpace -> {
                        val space = entry.space
                        val spaceMentions = snapshot.mentionsForSpace(space)
                        FilterChip(
                            selected = space.id == selectedSpace?.id,
                            onClick = { selectedSpaceId = space.id },
                            leadingIcon = {
                                AetherAvatar(
                                    imageUrl = space.iconUrl(instanceUrl),
                                    fallbackLabel = space.name,
                                    size = 22.dp,
                                )
                            },
                            trailingIcon = if (spaceMentions > 0) {
                                {
                                    Badge(containerColor = colors.accentPeach) {
                                        Text("$spaceMentions")
                                    }
                                }
                            } else {
                                null
                            },
                            label = { Text(space.name) },
                        )
                    }
                }
            }
        }

        Spacer(Modifier.height(10.dp))

        if (selectedSpace != null && isSpaceAdmin) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                OutlinedButton(
                    onClick = { showCreateChannelOrCategory = true },
                    modifier = Modifier.weight(1f),
                ) {
                    Text("+ Canal / Categoria", maxLines = 1)
                }
                OutlinedButton(
                    onClick = { showReorderStructure = true },
                    modifier = Modifier.weight(1f),
                ) {
                    Text("Reordenar", maxLines = 1)
                }
            }
            Spacer(Modifier.height(8.dp))
        }

        if (selectedSpace != null) {
            val treeItems = remember(selectedSpace) { ChannelTreeBuilder.build(selectedSpace) }
            val categoryById = remember(selectedSpace.categories) { selectedSpace.categories.associateBy { it.id } }
            val memberById = remember(selectedSpace.members) { selectedSpace.members.associateBy { it.userId } }

            fun isAnyAncestorCollapsed(startCategoryId: String?): Boolean {
                var currentId = startCategoryId
                val visited = mutableSetOf<String>()
                while (currentId != null && visited.add(currentId)) {
                    if (collapsedCategories[currentId] == true) return true
                    currentId = categoryById[currentId]?.parentId
                }
                return false
            }

            fun descendantCategoryIds(rootId: String): Set<String> {
                val result = mutableSetOf(rootId)
                var added = true
                while (added) {
                    added = false
                    selectedSpace.categories.forEach { cat ->
                        if (cat.parentId != null && cat.parentId in result && result.add(cat.id)) {
                            added = true
                        }
                    }
                }
                return result
            }

            val visibleTreeItems = treeItems.filter { item ->
                when (item) {
                    is SpaceTreeItem.CategoryHeader -> !isAnyAncestorCollapsed(item.category.parentId)
                    is SpaceTreeItem.ChannelRow -> !isAnyAncestorCollapsed(item.category?.id)
                }
            }

            LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                items(visibleTreeItems, key = { it.stableKey }) { item ->
                    when (item) {
                        is SpaceTreeItem.CategoryHeader -> {
                            val collapsed = collapsedCategories[item.category.id] == true
                            val indent = (item.depth * 14).dp
                            val catIds = remember(item.category.id, selectedSpace.categories) {
                                descendantCategoryIds(item.category.id)
                            }
                            val catChannels = selectedSpace.channels.filter { it.categoryId in catIds }
                            val hasDescendantMentions = collapsed && catChannels.any {
                                (snapshot.channelMentionCounts[it.id] ?: 0) > 0
                            }
                            val hasDescendantUnreads = collapsed && catChannels.any {
                                (snapshot.channelUnreadCounts[it.id] ?: 0) > 0
                            }
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .combinedClickable(
                                        onClick = { collapsedCategories[item.category.id] = !collapsed },
                                        onLongClick = { actionCategoryForMenu = item.category },
                                    )
                                    .padding(start = indent, top = 8.dp, bottom = 2.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Icon(
                                    imageVector = if (collapsed) Icons.Default.ExpandMore else Icons.Default.ExpandLess,
                                    contentDescription = null,
                                    tint = colors.textTertiary,
                                )
                                Spacer(Modifier.width(4.dp))
                                Text(
                                    text = item.category.name.uppercase(),
                                    style = MaterialTheme.typography.labelMedium,
                                    color = colors.textSecondary,
                                )
                                if (hasDescendantMentions || hasDescendantUnreads) {
                                    Spacer(Modifier.width(6.dp))
                                    Box(
                                        modifier = Modifier
                                            .size(7.dp)
                                            .clip(CircleShape)
                                            .background(if (hasDescendantMentions) colors.accentPeach else colors.accentSky),
                                    )
                                }
                            }
                        }

                        is SpaceTreeItem.ChannelRow -> {
                            val indent = (item.depth * 10).dp
                            val ch = item.channel
                            if (ch.isVoice) {
                                val userIds = snapshot.voiceStates[ch.id].orEmpty()
                                val isCurrent = voiceState.channelId == ch.id &&
                                    voiceState.status != VoiceConnectionStatus.IDLE &&
                                    voiceState.status != VoiceConnectionStatus.ERROR
                                val voiceMentions = snapshot.channelMentionCounts[ch.id] ?: 0
                                val voiceUnreads = snapshot.channelUnreadCounts[ch.id] ?: 0
                                AetherSurfaceCard(
                                    modifier = Modifier
                                        .padding(start = indent)
                                        .combinedClickable(
                                            onClick = {
                                                if (isCurrent) {
                                                    onOpenActiveVoice()
                                                } else {
                                                    voiceJoinTarget = VoiceJoinSheetTarget(
                                                        spaceId = selectedSpace.id,
                                                        categoryId = item.category?.id,
                                                        channelId = ch.id,
                                                    )
                                                }
                                            },
                                            onLongClick = { actionChannelForMenu = ch },
                                        ),
                                ) {
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                    ) {
                                        Row(
                                            verticalAlignment = Alignment.CenterVertically,
                                            modifier = Modifier.weight(1f),
                                        ) {
                                            Icon(
                                                imageVector = Icons.AutoMirrored.Filled.VolumeUp,
                                                contentDescription = null,
                                                tint = if (isCurrent) colors.accentMint else colors.accentPrimary,
                                            )
                                            Spacer(Modifier.width(10.dp))
                                            Column(modifier = Modifier.weight(1f)) {
                                                Text(
                                                    text = ch.name,
                                                    style = MaterialTheme.typography.titleMedium,
                                                    fontWeight = if (isCurrent || voiceMentions > 0 || voiceUnreads > 0) {
                                                        FontWeight.SemiBold
                                                    } else {
                                                        FontWeight.Normal
                                                    },
                                                    color = if (isCurrent) colors.accentMint else colors.textPrimary,
                                                    maxLines = 1,
                                                    overflow = TextOverflow.Ellipsis,
                                                )
                                                val voiceTopic = ch.topic?.trim()
                                                if (!voiceTopic.isNullOrBlank()) {
                                                    Text(
                                                        text = "💬 $voiceTopic",
                                                        style = MaterialTheme.typography.bodySmall,
                                                        color = colors.accentSky,
                                                        maxLines = 1,
                                                        overflow = TextOverflow.Ellipsis,
                                                    )
                                                }
                                            }
                                        }
                                        Spacer(Modifier.width(8.dp))
                                        Row(
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                                        ) {
                                            if (userIds.isNotEmpty()) {
                                                Text(
                                                    text = "${userIds.size}",
                                                    style = MaterialTheme.typography.labelLarge,
                                                    color = colors.accentMint,
                                                )
                                            }
                                            val voiceChatBorderColor = when {
                                                voiceMentions > 0 -> colors.accentPeach
                                                voiceUnreads > 0 -> colors.accentSky
                                                else -> colors.borderSoft
                                            }
                                            val voiceChatTint = when {
                                                voiceMentions > 0 -> colors.accentPeach
                                                voiceUnreads > 0 -> colors.accentSky
                                                else -> colors.textSecondary
                                            }
                                            Surface(
                                                shape = RoundedCornerShape(999.dp),
                                                color = colors.bgElevated,
                                                border = BorderStroke(1.dp, voiceChatBorderColor),
                                                modifier = Modifier
                                                    .clip(RoundedCornerShape(999.dp))
                                                    .clickable { onOpenTextChannel(ch) },
                                            ) {
                                                Row(
                                                    modifier = Modifier.padding(horizontal = 9.dp, vertical = 5.dp),
                                                    verticalAlignment = Alignment.CenterVertically,
                                                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                                                ) {
                                                    Icon(
                                                        imageVector = Icons.AutoMirrored.Filled.Chat,
                                                        contentDescription = "Chat do canal ${ch.name}",
                                                        tint = voiceChatTint,
                                                        modifier = Modifier.size(15.dp),
                                                    )
                                                    Text(
                                                        text = "Chat",
                                                        style = MaterialTheme.typography.labelSmall,
                                                        color = voiceChatTint,
                                                    )
                                                    if (voiceMentions > 0) {
                                                        Badge(containerColor = colors.accentPeach) {
                                                            Text("$voiceMentions")
                                                        }
                                                    } else if (voiceUnreads > 0) {
                                                        Box(
                                                            modifier = Modifier
                                                                .size(7.dp)
                                                                .clip(CircleShape)
                                                                .background(colors.accentSky),
                                                        )
                                                    }
                                                }
                                            }
                                        }
                                    }
                                    if (userIds.isNotEmpty()) {
                                        Spacer(Modifier.height(6.dp))
                                        val names = userIds.map { uid -> memberById[uid]?.label ?: uid }
                                        Text(
                                            text = names.joinToString(", "),
                                            style = MaterialTheme.typography.bodySmall,
                                            color = colors.textSecondary,
                                        )
                                    }
                                }
                            } else {
                                val channelMentions = snapshot.channelMentionCounts[ch.id] ?: 0
                                val channelUnreads = snapshot.channelUnreadCounts[ch.id] ?: 0
                                AetherSurfaceCard(
                                    modifier = Modifier
                                        .padding(start = indent)
                                        .combinedClickable(
                                            onClick = { onOpenTextChannel(ch) },
                                            onLongClick = { actionChannelForMenu = ch },
                                        ),
                                ) {
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                    ) {
                                        Row(verticalAlignment = Alignment.CenterVertically) {
                                            Icon(
                                                imageVector = Icons.Default.Tag,
                                                contentDescription = null,
                                                tint = colors.textSecondary,
                                            )
                                            Spacer(Modifier.width(10.dp))
                                            Text(
                                                text = ch.name,
                                                style = MaterialTheme.typography.titleMedium,
                                                fontWeight = if (channelUnreads > 0 || channelMentions > 0) FontWeight.SemiBold else FontWeight.Normal,
                                                color = colors.textPrimary,
                                            )
                                        }
                                        if (channelMentions > 0) {
                                            Badge(containerColor = colors.accentPeach) {
                                                Text("$channelMentions")
                                            }
                                        } else if (channelUnreads > 0) {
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
                }
            }
        }
    }
}

@Composable
private fun MembersListDialog(
    instanceUrl: String,
    title: String,
    members: List<MemberWithUser>,
    onSelectMember: (MemberWithUser) -> Unit,
    onDismiss: () -> Unit,
) {
    val colors = AetherTheme.colors
    val sorted = remember(members) {
        members.sortedWith(
            compareBy<MemberWithUser> { if ((it.user?.status ?: "offline") == "offline") 1 else 0 }
                .thenBy { it.label.lowercase() },
        )
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = colors.bgChannel,
        title = { Text(title, color = colors.textPrimary) },
        text = {
            LazyColumn(
                modifier = Modifier.heightIn(max = 420.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                items(sorted, key = { it.userId }) { member ->
                    val roleColor = member.highestRoleColorHex?.let {
                        runCatching { Color(android.graphics.Color.parseColor(it)) }.getOrNull()
                    } ?: colors.textPrimary

                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { onSelectMember(member) }
                            .padding(vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        AetherAvatar(
                            imageUrl = member.user?.avatarUrl(instanceUrl),
                            fallbackLabel = member.label,
                            size = 34.dp,
                            status = member.user?.status ?: "offline",
                        )
                        Spacer(Modifier.width(10.dp))
                        Column {
                            Text(text = member.label, color = roleColor, style = MaterialTheme.typography.bodyMedium)
                            val custom = member.user?.customStatus
                            if (!custom.isNullOrBlank()) {
                                Text(text = custom, color = colors.textSecondary, style = MaterialTheme.typography.bodySmall)
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) {
                Text("OK", color = colors.accentPrimary)
            }
        },
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun UserProfileDialog(
    instanceUrl: String,
    jwtToken: String,
    restClient: BackspaceRestClient,
    member: MemberWithUser,
    isMe: Boolean,
    canModerate: Boolean,
    isInstanceAdmin: Boolean,
    sendDmLabel: String,
    onSendDm: () -> Unit,
    onKick: () -> Unit,
    onBan: () -> Unit,
    onReport: () -> Unit,
    onBanFromInstance: () -> Unit,
    onDismiss: () -> Unit,
) {
    val colors = AetherTheme.colors
    val context = LocalContext.current
    val clipboard = LocalClipboardManager.current
    val user = member.user
    val roleColor = member.highestRoleColorHex?.let {
        runCatching { Color(android.graphics.Color.parseColor(it)) }.getOrNull()
    } ?: colors.textPrimary

    var lastFm by remember(member.userId) { mutableStateOf<LastFmNowPlayingResponse?>(null) }
    var mutuals by remember(member.userId) { mutableStateOf<UserMutualsResponse?>(null) }
    var profileTab by remember(member.userId) { mutableIntStateOf(0) } // 0 = Sobre, 1 = Amigos, 2 = Grupos
    var copiedLinkLabel by remember(member.userId) { mutableStateOf<String?>(null) }

    LaunchedEffect(member.userId, user?.lastfmUsername, user?.lastfmShowNowPlaying) {
        lastFm = null
        val lfmUser = user?.lastfmUsername
        val showNowPlaying = user?.lastfmShowNowPlaying ?: false
        val targetId = user?.id?.takeIf { it.isNotBlank() } ?: member.userId
        if (!lfmUser.isNullOrBlank() && showNowPlaying && targetId.isNotBlank()) {
            runCatching { restClient.getUserLastFm(instanceUrl, jwtToken, targetId) }
                .onSuccess { lastFm = it }
        }
        if (!isMe && targetId.isNotBlank()) {
            runCatching { restClient.getUserMutuals(instanceUrl, jwtToken, targetId) }
                .onSuccess { mutuals = it }
        }
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = colors.bgChannel,
        title = {
            Row(verticalAlignment = Alignment.CenterVertically) {
                AetherAvatar(
                    imageUrl = user?.avatarUrl(instanceUrl),
                    fallbackLabel = member.label,
                    size = 48.dp,
                    status = user?.status ?: "offline",
                )
                Spacer(Modifier.width(12.dp))
                Column {
                    Text(text = member.label, color = roleColor, style = MaterialTheme.typography.titleMedium)
                    Text(text = "@${user?.username ?: member.userId}", color = colors.textSecondary, style = MaterialTheme.typography.bodySmall)
                }
            }
        },
        text = {
            val customStatus = user?.customStatus
            val bio = user?.bio
            val socialConnections = user?.socialConnections.orEmpty()
            val lfm = lastFm
            val track = lfm?.track
            val hasTrack = lfm != null && track != null && (track.name.isNotBlank() || track.artist.isNotBlank())
            Column(
                modifier = Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                if (!isMe) {
                    val mFriendsCount = mutuals?.mutualFriends?.size ?: 0
                    val mSpacesCount = mutuals?.mutualSpaces?.size ?: 0
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        item { FilterChip(selected = profileTab == 0, onClick = { profileTab = 0 }, label = { Text("Sobre") }) }
                        item { FilterChip(selected = profileTab == 1, onClick = { profileTab = 1 }, label = { Text("Amigos ($mFriendsCount)") }) }
                        item { FilterChip(selected = profileTab == 2, onClick = { profileTab = 2 }, label = { Text("Grupos ($mSpacesCount)") }) }
                    }
                }
                if (profileTab == 1) {
                    val mFriends = mutuals?.mutualFriends.orEmpty()
                    if (mFriends.isEmpty()) {
                        Text("Nenhum amigo em comum.", color = colors.textTertiary, style = MaterialTheme.typography.bodySmall)
                    } else {
                        mFriends.forEach { mf ->
                            Row(
                                modifier = Modifier.fillMaxWidth().padding(vertical = 3.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                AetherAvatar(
                                    imageUrl = mf.avatarUrl(instanceUrl),
                                    fallbackLabel = mf.label,
                                    size = 28.dp,
                                    status = mf.status,
                                )
                                Text(mf.label, color = colors.textPrimary, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                        }
                    }
                } else if (profileTab == 2) {
                    val mSpaces = mutuals?.mutualSpaces.orEmpty()
                    if (mSpaces.isEmpty()) {
                        Text("Nenhum Grupo em comum.", color = colors.textTertiary, style = MaterialTheme.typography.bodySmall)
                    } else {
                        mSpaces.forEach { ms ->
                            Row(
                                modifier = Modifier.fillMaxWidth().padding(vertical = 3.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                AetherAvatar(
                                    imageUrl = ms.iconUrl(instanceUrl),
                                    fallbackLabel = ms.name,
                                    size = 28.dp,
                                )
                                Text(ms.name, color = colors.textPrimary, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                        }
                    }
                } else {
                if (!customStatus.isNullOrBlank()) {
                    Text(text = customStatus, color = colors.accentMint, style = MaterialTheme.typography.bodySmall)
                }
                if (!bio.isNullOrBlank()) {
                    Text(text = bio, color = colors.textPrimary, style = MaterialTheme.typography.bodyMedium)
                }
                val visibleRoles = member.roles.filter { !it.isEveryone && it.name.isNotBlank() }
                if (visibleRoles.isNotEmpty()) {
                    Text(
                        text = visibleRoles.joinToString(" · ") { it.name },
                        color = colors.accentSky,
                        style = MaterialTheme.typography.labelMedium,
                    )
                }
                if (hasTrack && lfm != null && track != null) {
                    val openUrl = track.trackUrl?.takeIf { it.isNotBlank() }
                        ?: lfm.profileUrl?.takeIf { it.isNotBlank() }
                    Surface(
                        color = colors.bgElevated,
                        shape = RoundedCornerShape(10.dp),
                        border = BorderStroke(1.dp, colors.borderSoft),
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable(enabled = !openUrl.isNullOrBlank()) {
                                openUrl?.let { url ->
                                    runCatching {
                                        val parsed = Uri.parse(url)
                                        if (parsed.scheme.equals("https", ignoreCase = true) || parsed.scheme.equals("http", ignoreCase = true)) {
                                            context.startActivity(Intent(Intent.ACTION_VIEW, parsed))
                                        }
                                    }
                                }
                            },
                    ) {
                        Column(
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                            verticalArrangement = Arrangement.spacedBy(2.dp),
                        ) {
                            Text(
                                text = if (lfm.isPlaying) "🎧 Ouvindo agora" else "🎧 Última faixa",
                                style = MaterialTheme.typography.labelSmall,
                                color = if (lfm.isPlaying) colors.accentMint else colors.accentSky,
                            )
                            if (track.name.isNotBlank()) {
                                Text(
                                    text = track.name,
                                    style = MaterialTheme.typography.bodySmall,
                                    fontWeight = FontWeight.SemiBold,
                                    color = colors.textPrimary,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                            if (track.artist.isNotBlank()) {
                                Text(
                                    text = track.artist,
                                    style = MaterialTheme.typography.labelSmall,
                                    color = colors.textSecondary,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                        }
                    }
                }
                if (socialConnections.isNotEmpty()) {
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(
                            text = "LINKS",
                            style = MaterialTheme.typography.labelSmall,
                            color = colors.textTertiary,
                        )
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            socialConnections.forEach { conn ->
                                val platformName = friendlyPlatformName(conn.platform)
                                val labelText = conn.displayLabel.trim().ifBlank { conn.url.trim() }
                                val chipText = if (labelText.isNotBlank()) "$platformName · $labelText" else platformName
                                Surface(
                                    color = colors.bgElevated,
                                    shape = RoundedCornerShape(999.dp),
                                    border = BorderStroke(1.dp, colors.borderSoft),
                                    modifier = Modifier.clickable {
                                        val rawUrl = conn.url.trim()
                                        if (rawUrl.isNotBlank()) {
                                            val normalized = if (rawUrl.startsWith("http://") || rawUrl.startsWith("https://")) {
                                                rawUrl
                                            } else {
                                                "https://$rawUrl"
                                            }
                                            runCatching {
                                                context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(normalized)))
                                            }
                                        } else if (conn.displayLabel.isNotBlank()) {
                                            clipboard.setText(AnnotatedString(conn.displayLabel))
                                            copiedLinkLabel = "Copiado: ${conn.displayLabel}"
                                        }
                                    },
                                ) {
                                    Text(
                                        text = chipText,
                                        style = MaterialTheme.typography.labelSmall,
                                        color = colors.accentSky,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
                                    )
                                }
                            }
                        }
                        val copiedMsg = copiedLinkLabel
                        if (!copiedMsg.isNullOrBlank()) {
                            Text(
                                text = copiedMsg,
                                style = MaterialTheme.typography.labelSmall,
                                color = colors.accentMint,
                            )
                        }
                    }
                }
                }
                if (!isMe) {
                    Spacer(Modifier.height(4.dp))
                    AetherPrimaryButton(text = sendDmLabel, onClick = onSendDm)
                    OutlinedButton(
                        onClick = onReport,
                        modifier = Modifier.fillMaxWidth(),
                        border = BorderStroke(1.dp, colors.accentAmber.copy(alpha = 0.5f)),
                    ) {
                        Icon(
                            imageVector = Icons.Default.Flag,
                            contentDescription = null,
                            tint = colors.accentAmber,
                            modifier = Modifier.size(16.dp),
                        )
                        Spacer(Modifier.width(6.dp))
                        Text("Denunciar usuário", color = colors.accentAmber)
                    }
                }
                if (canModerate) {
                    OutlinedButton(onClick = onKick, modifier = Modifier.fillMaxWidth()) {
                        Text("Expulsar do Grupo", color = colors.accentAmber)
                    }
                    OutlinedButton(onClick = onBan, modifier = Modifier.fillMaxWidth()) {
                        Text("Banir do Grupo", color = colors.accentPeach)
                    }
                }
                if (isInstanceAdmin && !isMe) {
                    OutlinedButton(
                        onClick = onBanFromInstance,
                        modifier = Modifier.fillMaxWidth(),
                        border = BorderStroke(1.dp, colors.accentPeach.copy(alpha = 0.55f)),
                    ) {
                        Text("Banir da Instância", color = colors.accentPeach)
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) {
                Text("OK", color = colors.textSecondary)
            }
        },
    )
}

private fun friendlyPlatformName(platform: String): String = when (platform.trim().lowercase()) {
    "steam" -> "Steam"
    "discord" -> "Discord"
    "youtube" -> "YouTube"
    "spotify" -> "Spotify"
    "tidal" -> "Tidal"
    "qobuz" -> "Qobuz"
    "instagram" -> "Instagram"
    "facebook" -> "Facebook"
    "epic", "epicgames", "epic_games" -> "Epic"
    "website", "site", "web" -> "Site"
    else -> platform.trim().replaceFirstChar { it.uppercase() }.ifBlank { "Site" }
}

@Composable
private fun AddOrExploreSpaceDialog(
    instanceUrl: String,
    jwtToken: String,
    restClient: BackspaceRestClient,
    wsClient: BackspaceWebSocketClient,
    onSpaceJoined: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val colors = AetherTheme.colors
    val context = LocalContext.current
    val clipboardManager = LocalClipboardManager.current
    val scope = rememberCoroutineScope()
    var tab by remember { mutableIntStateOf(0) } // 0 = Criar, 1 = Convite, 2 = Descobrir
    var newSpaceName by remember { mutableStateOf("") }
    var newSpaceDesc by remember { mutableStateOf("") }
    var inviteInput by remember { mutableStateOf("") }
    var invitePreview by remember { mutableStateOf<InvitePreviewResponse?>(null) }
    var joinRequestMessage by remember { mutableStateOf("") }
    var exploreMode by remember { mutableIntStateOf(0) } // 0 = Nesta Instância, 1 = Diretório Global
    var exploreQuery by remember { mutableStateOf("") }
    var exploreList by remember { mutableStateOf<List<ExploreSpaceItem>>(emptyList()) }
    var pendingRequestSpaceIds by remember { mutableStateOf<Set<String>>(emptySet()) }
    var directoryList by remember { mutableStateOf<List<DirectorySpaceItem>>(emptyList()) }
    var directoryEnabled by remember { mutableStateOf(true) }
    var isBusy by remember { mutableStateOf(false) }
    var statusMsg by remember { mutableStateOf<String?>(null) }
    var isStatusError by remember { mutableStateOf(true) }

    LaunchedEffect(tab, exploreMode, exploreQuery) {
        if (tab == 2) {
            statusMsg = null
            if (exploreMode == 0) {
                runCatching { restClient.exploreSpaces(instanceUrl, jwtToken, exploreQuery) }
                    .onSuccess { exploreList = it }
                    .onFailure {
                        isStatusError = true
                        statusMsg = it.message
                    }
                runCatching { restClient.getMyJoinRequests(instanceUrl, jwtToken) }
                    .onSuccess { reqs ->
                        pendingRequestSpaceIds = reqs.filter { it.status == "pending" }.map { it.spaceId }.toSet()
                    }
            } else {
                runCatching { restClient.browseDirectorySpaces(instanceUrl, jwtToken, exploreQuery) }
                    .onSuccess { resp ->
                        directoryEnabled = resp.enabled
                        directoryList = resp.spaces
                    }
                    .onFailure {
                        isStatusError = true
                        statusMsg = it.message
                    }
            }
        }
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = colors.bgChannel,
        title = {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                FilterChip(selected = tab == 0, onClick = { tab = 0; statusMsg = null }, label = { Text("Criar") })
                FilterChip(selected = tab == 1, onClick = { tab = 1; statusMsg = null }, label = { Text("Convite") })
                FilterChip(selected = tab == 2, onClick = { tab = 2; statusMsg = null }, label = { Text("Descobrir") })
            }
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                val banner = statusMsg
                if (!banner.isNullOrBlank()) {
                    Text(
                        text = banner,
                        color = if (isStatusError) colors.accentPeach else colors.accentMint,
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
                when (tab) {
                    0 -> {
                        OutlinedTextField(
                            value = newSpaceName,
                            onValueChange = { newSpaceName = it },
                            label = { Text("Nome do Grupo") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        OutlinedTextField(
                            value = newSpaceDesc,
                            onValueChange = { newSpaceDesc = it },
                            label = { Text("Descrição") },
                            modifier = Modifier.fillMaxWidth(),
                        )
                        AetherPrimaryButton(
                            text = "Criar Grupo",
                            enabled = newSpaceName.isNotBlank() && !isBusy,
                            onClick = {
                                scope.launch {
                                    isBusy = true
                                    statusMsg = null
                                    runCatching {
                                        val created = restClient.createSpace(instanceUrl, jwtToken, newSpaceName.trim(), newSpaceDesc)
                                        wsClient.refreshSpaceDetail(created.id)
                                        created.id
                                    }.onSuccess(onSpaceJoined)
                                        .onFailure {
                                            isStatusError = true
                                            statusMsg = it.message
                                        }
                                    isBusy = false
                                }
                            },
                        )
                    }

                    1 -> {
                        OutlinedTextField(
                            value = inviteInput,
                            onValueChange = {
                                inviteInput = it
                                invitePreview = null
                            },
                            label = { Text("Link ou código de convite") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        OutlinedButton(
                            enabled = inviteInput.isNotBlank() && !isBusy,
                            modifier = Modifier.fillMaxWidth(),
                            onClick = {
                                scope.launch {
                                    isBusy = true
                                    statusMsg = null
                                    runCatching {
                                        restClient.getInvitePreview(instanceUrl, inviteInput)
                                    }.onSuccess { preview ->
                                        invitePreview = preview
                                    }.onFailure { err ->
                                        isStatusError = true
                                        statusMsg = err.message ?: "Convite inválido."
                                    }
                                    isBusy = false
                                }
                            },
                        ) {
                            Text("Pré-visualizar convite")
                        }
                        val preview = invitePreview
                        if (preview != null) {
                            AetherSurfaceCard {
                                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        AetherAvatar(
                                            imageUrl = preview.iconUrl(instanceUrl),
                                            fallbackLabel = preview.spaceName,
                                            size = 38.dp,
                                        )
                                        Spacer(Modifier.width(10.dp))
                                        Column(modifier = Modifier.weight(1f)) {
                                            Text(preview.spaceName, color = colors.textPrimary, style = MaterialTheme.typography.titleSmall)
                                            val instSuffix = preview.instanceName.takeIf { it.isNotBlank() }?.let { " · $it" }.orEmpty()
                                            Text(
                                                text = "${preview.memberCount} membros$instSuffix",
                                                color = colors.textSecondary,
                                                style = MaterialTheme.typography.labelSmall,
                                            )
                                        }
                                    }
                                    val desc = preview.description?.trim()
                                    if (!desc.isNullOrBlank()) {
                                        Text(desc, color = colors.textSecondary, style = MaterialTheme.typography.bodySmall, maxLines = 3, overflow = TextOverflow.Ellipsis)
                                    }
                                    if (preview.visibility == "request") {
                                        Text(
                                            text = "Este Grupo exige solicitação de entrada.",
                                            color = colors.accentAmber,
                                            style = MaterialTheme.typography.labelSmall,
                                        )
                                        OutlinedTextField(
                                            value = joinRequestMessage,
                                            onValueChange = { joinRequestMessage = it },
                                            label = { Text("Mensagem para os administradores (opcional)") },
                                            maxLines = 2,
                                            modifier = Modifier.fillMaxWidth(),
                                        )
                                    }
                                }
                            }
                        }
                        if (preview?.visibility == "request") {
                            AetherPrimaryButton(
                                text = "Solicitar Entrada",
                                enabled = !isBusy,
                                onClick = {
                                    scope.launch {
                                        isBusy = true
                                        statusMsg = null
                                        runCatching {
                                            restClient.requestJoinSpace(
                                                instanceUrl = instanceUrl,
                                                token = jwtToken,
                                                spaceId = preview.spaceId,
                                                message = joinRequestMessage,
                                            )
                                        }.onSuccess {
                                            isStatusError = false
                                            statusMsg = "Solicitação enviada! Aguarde aprovação."
                                        }.onFailure { err ->
                                            isStatusError = true
                                            statusMsg = err.message ?: "Erro ao solicitar entrada."
                                        }
                                        isBusy = false
                                    }
                                },
                            )
                        } else {
                            AetherPrimaryButton(
                                text = "Entrar no Grupo",
                                enabled = inviteInput.isNotBlank() && !isBusy,
                                onClick = {
                                    scope.launch {
                                        isBusy = true
                                        statusMsg = null
                                        runCatching {
                                            val joined = restClient.joinSpaceByInvite(instanceUrl, jwtToken, inviteInput)
                                            wsClient.refreshSpaceDetail(joined.id)
                                            joined.id
                                        }.onSuccess(onSpaceJoined)
                                            .onFailure {
                                                isStatusError = true
                                                statusMsg = it.message
                                            }
                                        isBusy = false
                                    }
                                },
                            )
                        }
                    }

                    else -> {
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            FilterChip(
                                selected = exploreMode == 0,
                                onClick = { exploreMode = 0 },
                                label = { Text("Nesta Instância") },
                            )
                            FilterChip(
                                selected = exploreMode == 1,
                                onClick = { exploreMode = 1 },
                                label = { Text("Diretório Global") },
                            )
                        }
                        OutlinedTextField(
                            value = exploreQuery,
                            onValueChange = { exploreQuery = it },
                            placeholder = { Text("Buscar Grupos...") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        if (exploreMode == 0) {
                            LazyColumn(
                                modifier = Modifier.heightIn(max = 260.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                items(exploreList, key = { it.id }) { item ->
                                    val isPending = item.id in pendingRequestSpaceIds
                                    AetherSurfaceCard {
                                        Row(
                                            modifier = Modifier.fillMaxWidth(),
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.SpaceBetween,
                                        ) {
                                            Row(
                                                verticalAlignment = Alignment.CenterVertically,
                                                modifier = Modifier.weight(1f),
                                            ) {
                                                AetherAvatar(
                                                    imageUrl = item.iconUrl(instanceUrl),
                                                    fallbackLabel = item.name,
                                                    size = 32.dp,
                                                )
                                                Spacer(Modifier.width(8.dp))
                                                Column {
                                                    Text(item.name, color = colors.textPrimary, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                                    val visLabel = if (item.visibility == "request") " · Solicitação" else ""
                                                    Text("${item.memberCount} membros$visLabel", color = colors.textSecondary, style = MaterialTheme.typography.labelSmall)
                                                }
                                            }
                                            when {
                                                item.isAlreadyMember -> {
                                                    Text("Membro", color = colors.textTertiary, style = MaterialTheme.typography.labelSmall)
                                                }
                                                isPending -> {
                                                    Text("Solicitado", color = colors.accentAmber, style = MaterialTheme.typography.labelSmall)
                                                }
                                                item.visibility == "request" -> {
                                                    TextButton(
                                                        enabled = !isBusy,
                                                        onClick = {
                                                            scope.launch {
                                                                isBusy = true
                                                                runCatching {
                                                                    restClient.requestJoinSpace(instanceUrl, jwtToken, item.id)
                                                                }.onSuccess {
                                                                    pendingRequestSpaceIds = pendingRequestSpaceIds + item.id
                                                                    isStatusError = false
                                                                    statusMsg = "Solicitação enviada para ${item.name}."
                                                                }.onFailure { err ->
                                                                    isStatusError = true
                                                                    statusMsg = err.message
                                                                }
                                                                isBusy = false
                                                            }
                                                        },
                                                    ) {
                                                        Text("Solicitar", color = colors.accentAmber)
                                                    }
                                                }
                                                else -> {
                                                    TextButton(
                                                        enabled = !isBusy,
                                                        onClick = {
                                                            scope.launch {
                                                                isBusy = true
                                                                runCatching {
                                                                    restClient.publicJoinSpace(instanceUrl, jwtToken, item.id)
                                                                    wsClient.refreshSpaceDetail(item.id)
                                                                }.onSuccess { onSpaceJoined(item.id) }
                                                                    .onFailure {
                                                                        isStatusError = true
                                                                        statusMsg = it.message
                                                                    }
                                                                isBusy = false
                                                            }
                                                        },
                                                    ) {
                                                        Text("Entrar", color = colors.accentMint)
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        } else if (!directoryEnabled) {
                            Text(
                                text = "O diretório global (Outer Space) está desativado nesta instância.",
                                color = colors.textSecondary,
                                style = MaterialTheme.typography.bodySmall,
                            )
                        } else {
                            LazyColumn(
                                modifier = Modifier.heightIn(max = 260.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                items(directoryList, key = { "${it.resolvedOrigin}_${it.id}" }) { dirItem ->
                                    AetherSurfaceCard {
                                        Row(
                                            modifier = Modifier.fillMaxWidth(),
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.SpaceBetween,
                                        ) {
                                            Row(
                                                verticalAlignment = Alignment.CenterVertically,
                                                modifier = Modifier.weight(1f),
                                            ) {
                                                AetherAvatar(
                                                    imageUrl = dirItem.iconUrl(instanceUrl),
                                                    fallbackLabel = dirItem.name,
                                                    size = 32.dp,
                                                )
                                                Spacer(Modifier.width(8.dp))
                                                Column {
                                                    Text(dirItem.name, color = colors.textPrimary, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                                    val originLabel = dirItem.instanceName.ifBlank { dirItem.resolvedOrigin }
                                                    Text("${dirItem.memberCount} membros · $originLabel", color = colors.textSecondary, style = MaterialTheme.typography.labelSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                                    val desc = dirItem.description?.trim()
                                                    if (!desc.isNullOrBlank()) {
                                                        Text(desc, color = colors.textTertiary, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                                    }
                                                }
                                            }
                                            val inv = dirItem.inviteCode?.takeIf { it.isNotBlank() }
                                            if (inv != null) {
                                                TextButton(
                                                    enabled = !isBusy,
                                                    onClick = {
                                                        scope.launch {
                                                            isBusy = true
                                                            runCatching {
                                                                val joined = restClient.joinSpaceByInvite(instanceUrl, jwtToken, inv)
                                                                wsClient.refreshSpaceDetail(joined.id)
                                                                joined.id
                                                            }.onSuccess(onSpaceJoined)
                                                                .onFailure {
                                                                    isStatusError = true
                                                                    statusMsg = it.message
                                                                }
                                                            isBusy = false
                                                        }
                                                    },
                                                ) {
                                                    Text("Entrar", color = colors.accentMint)
                                                }
                                            } else if (dirItem.resolvedOrigin.isNotBlank()) {
                                                TextButton(
                                                    onClick = {
                                                        clipboardManager.setText(AnnotatedString(dirItem.resolvedOrigin))
                                                        Toast.makeText(context, "Endereço copiado.", Toast.LENGTH_SHORT).show()
                                                    },
                                                ) {
                                                    Text("Copiar", color = colors.accentSky)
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
        },
        confirmButton = {
            TextButton(onClick = onDismiss) {
                Text("OK", color = colors.textSecondary)
            }
        },
    )
}

@Composable
private fun SpaceAdminDialog(
    instanceUrl: String,
    jwtToken: String,
    restClient: BackspaceRestClient,
    wsClient: BackspaceWebSocketClient,
    space: Space,
    title: String,
    saveLabel: String,
    cancelLabel: String,
    onDismiss: () -> Unit,
    onSave: (UpdateSpaceAdminRequest) -> Unit,
) {
    val colors = AetherTheme.colors
    val scope = rememberCoroutineScope()
    val clipboard = LocalClipboardManager.current
    var tab by remember { mutableIntStateOf(0) } // 0 = Geral, 1 = Canais, 2 = Cargos/Bans, 3 = Opus
    var name by remember { mutableStateOf(space.name) }
    var description by remember { mutableStateOf(space.description.orEmpty()) }
    var newChannelName by remember { mutableStateOf("") }
    var newChannelType by remember { mutableStateOf("text") }
    var newCategoryName by remember { mutableStateOf("") }
    var newRoleName by remember { mutableStateOf("") }
    var newRoleColor by remember { mutableStateOf("#7C6CF6") }
    var bans by remember { mutableStateOf<List<SpaceBanItem>>(emptyList()) }
    var generatedInvite by remember { mutableStateOf<String?>(null) }
    var actionFeedback by remember { mutableStateOf<String?>(null) }
    var bitrate by remember { mutableStateOf((space.audioBitrateKbps ?: 64).toFloat()) }
    var maxBitrate by remember { mutableStateOf((space.maxAudioBitrateKbps ?: 256).toFloat()) }
    var allowMusic by remember { mutableStateOf(space.allowMusicMode ?: true) }
    var allowStereo by remember { mutableStateOf(space.allowStereoAudio ?: true) }

    LaunchedEffect(tab) {
        if (tab == 2) {
            runCatching { restClient.getBans(instanceUrl, jwtToken, space.id) }
                .onSuccess { bans = it }
        }
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = colors.bgChannel,
        title = {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text("$title · ${space.name}", color = colors.textPrimary, style = MaterialTheme.typography.titleMedium)
                LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    item { FilterChip(selected = tab == 0, onClick = { tab = 0 }, label = { Text("Geral") }) }
                    item { FilterChip(selected = tab == 1, onClick = { tab = 1 }, label = { Text("Canais") }) }
                    item { FilterChip(selected = tab == 2, onClick = { tab = 2 }, label = { Text("Cargos/Bans") }) }
                    item { FilterChip(selected = tab == 3, onClick = { tab = 3 }, label = { Text("Opus") }) }
                }
            }
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (!actionFeedback.isNullOrBlank()) {
                    Text(actionFeedback!!, color = colors.accentMint, style = MaterialTheme.typography.bodySmall)
                }
                when (tab) {
                    0 -> {
                        OutlinedTextField(
                            value = name,
                            onValueChange = { name = it },
                            label = { Text("Nome") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        OutlinedTextField(
                            value = description,
                            onValueChange = { description = it },
                            label = { Text("Descrição") },
                            modifier = Modifier.fillMaxWidth(),
                        )
                        OutlinedButton(
                            onClick = {
                                scope.launch {
                                    runCatching { restClient.generateSpaceInvite(instanceUrl, jwtToken, space.id) }
                                        .onSuccess { code ->
                                            val link = "${instanceUrl.trimEnd('/')}/invite/$code"
                                            generatedInvite = link
                                            clipboard.setText(AnnotatedString(link))
                                            actionFeedback = "Link copiado: $link"
                                        }
                                        .onFailure { actionFeedback = it.message }
                                }
                            },
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text("Gerar e copiar link de convite", color = colors.accentSky)
                        }
                        if (!generatedInvite.isNullOrBlank()) {
                            Text(generatedInvite!!, color = colors.textSecondary, style = MaterialTheme.typography.labelSmall)
                        }
                    }

                    1 -> {
                        OutlinedTextField(
                            value = newChannelName,
                            onValueChange = { newChannelName = it },
                            label = { Text("Novo canal") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            FilterChip(
                                selected = newChannelType == "text",
                                onClick = { newChannelType = "text" },
                                label = { Text("# Texto") },
                            )
                            FilterChip(
                                selected = newChannelType == "voice",
                                onClick = { newChannelType = "voice" },
                                label = { Text("🔊 Voz") },
                            )
                        }
                        AetherPrimaryButton(
                            text = "Criar canal",
                            enabled = newChannelName.isNotBlank(),
                            onClick = {
                                scope.launch {
                                    runCatching {
                                        restClient.createChannel(instanceUrl, jwtToken, space.id, newChannelName.trim(), newChannelType)
                                        wsClient.refreshSpaceDetail(space.id)
                                    }.onSuccess {
                                        newChannelName = ""
                                        actionFeedback = "Canal criado!"
                                    }.onFailure { actionFeedback = it.message }
                                }
                            },
                        )
                        Spacer(Modifier.height(4.dp))
                        OutlinedTextField(
                            value = newCategoryName,
                            onValueChange = { newCategoryName = it },
                            label = { Text("Nova categoria") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        OutlinedButton(
                            enabled = newCategoryName.isNotBlank(),
                            onClick = {
                                scope.launch {
                                    runCatching {
                                        restClient.createCategory(instanceUrl, jwtToken, space.id, newCategoryName.trim())
                                        wsClient.refreshSpaceDetail(space.id)
                                    }.onSuccess {
                                        newCategoryName = ""
                                        actionFeedback = "Categoria criada!"
                                    }.onFailure { actionFeedback = it.message }
                                }
                            },
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text("Criar categoria", color = colors.accentPrimary)
                        }
                    }

                    2 -> {
                        OutlinedTextField(
                            value = newRoleName,
                            onValueChange = { newRoleName = it },
                            label = { Text("Novo cargo") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        OutlinedTextField(
                            value = newRoleColor,
                            onValueChange = { newRoleColor = it },
                            label = { Text("Cor (#RRGGBB)") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        AetherPrimaryButton(
                            text = "Criar cargo",
                            enabled = newRoleName.isNotBlank(),
                            onClick = {
                                scope.launch {
                                    runCatching {
                                        restClient.createRole(instanceUrl, jwtToken, space.id, newRoleName.trim(), newRoleColor.trim())
                                        wsClient.refreshSpaceDetail(space.id)
                                    }.onSuccess {
                                        newRoleName = ""
                                        actionFeedback = "Cargo criado!"
                                    }.onFailure { actionFeedback = it.message }
                                }
                            },
                        )
                        Spacer(Modifier.height(6.dp))
                        Text("Banidos (${bans.size})", color = colors.accentPeach, style = MaterialTheme.typography.labelLarge)
                        bans.forEach { ban ->
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween,
                            ) {
                                Text(ban.label, color = colors.textPrimary, style = MaterialTheme.typography.bodySmall)
                                TextButton(
                                    onClick = {
                                        scope.launch {
                                            runCatching {
                                                restClient.unbanMember(instanceUrl, jwtToken, space.id, ban.userId)
                                                bans = bans.filterNot { it.userId == ban.userId }
                                            }
                                        }
                                    },
                                ) {
                                    Text("Desbanir", color = colors.accentMint)
                                }
                            }
                        }
                    }

                    else -> {
                        Text("Opus default: ${bitrate.toInt()} kbps", color = colors.textSecondary, style = MaterialTheme.typography.bodySmall)
                        AetherPurpleSlider(value = bitrate, onValueChange = { bitrate = it }, valueRange = 8f..512f)
                        Text("Opus max: ${maxBitrate.toInt()} kbps", color = colors.textSecondary, style = MaterialTheme.typography.bodySmall)
                        AetherPurpleSlider(value = maxBitrate, onValueChange = { maxBitrate = it }, valueRange = 8f..512f)
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Text("Music mode", color = colors.textPrimary)
                            Switch(checked = allowMusic, onCheckedChange = { allowMusic = it })
                        }
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Text("Stereo audio", color = colors.textPrimary)
                            Switch(checked = allowStereo, onCheckedChange = { allowStereo = it })
                        }
                    }
                }
            }
        },
        confirmButton = {
            TextButton(
                onClick = {
                    onSave(
                        UpdateSpaceAdminRequest(
                            name = name.trim().ifBlank { space.name },
                            description = description.trim(),
                            audioBitrateKbps = bitrate.toInt(),
                            maxAudioBitrateKbps = maxBitrate.toInt().coerceAtLeast(bitrate.toInt()),
                            allowMusicMode = allowMusic,
                            allowStereoAudio = allowStereo,
                        ),
                    )
                },
            ) {
                Text(saveLabel, color = colors.accentPrimary)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text(cancelLabel, color = colors.textSecondary)
            }
        },
    )
}

@Composable
private fun StatusPickerDialog(
    currentStatus: String,
    currentCustomStatus: String,
    title: String,
    onlineLabel: String,
    idleLabel: String,
    dndLabel: String,
    customStatusPlaceholder: String,
    revertTimerLabel: String,
    saveLabel: String,
    cancelLabel: String,
    onDismiss: () -> Unit,
    onSave: (ChosenUserStatus, String, StatusRevertDuration) -> Unit,
) {
    val colors = AetherTheme.colors
    var chosen by remember {
        mutableStateOf(
            when (currentStatus) {
                "idle" -> ChosenUserStatus.IDLE
                "dnd" -> ChosenUserStatus.DND
                else -> ChosenUserStatus.ONLINE
            },
        )
    }
    var customText by remember { mutableStateOf(currentCustomStatus) }
    var revert by remember { mutableStateOf(StatusRevertDuration.NONE) }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = colors.bgChannel,
        title = { Text(title, color = colors.textPrimary) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    listOf(
                        ChosenUserStatus.ONLINE to onlineLabel,
                        ChosenUserStatus.IDLE to idleLabel,
                        ChosenUserStatus.DND to dndLabel,
                    ).forEach { (status, label) ->
                        FilterChip(
                            selected = chosen == status,
                            onClick = { chosen = status },
                            label = { Text(label) },
                        )
                    }
                }

                OutlinedTextField(
                    value = customText,
                    onValueChange = { customText = it },
                    placeholder = { Text(customStatusPlaceholder) },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )

                Text(
                    text = revertTimerLabel,
                    style = MaterialTheme.typography.labelMedium,
                    color = colors.textSecondary,
                )
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    listOf(
                        StatusRevertDuration.NONE to "Off",
                        StatusRevertDuration.FIFTEEN_MIN to "15m",
                        StatusRevertDuration.ONE_HOUR to "1h",
                        StatusRevertDuration.FOUR_HOURS to "4h",
                    ).forEach { (dur, label) ->
                        FilterChip(
                            selected = revert == dur,
                            onClick = { revert = dur },
                            label = { Text(label) },
                        )
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = { onSave(chosen, customText, revert) }) {
                Text(saveLabel, color = colors.accentPrimary)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text(cancelLabel, color = colors.textSecondary)
            }
        },
    )
}

@Composable
private fun SpacesActionSheetRow(
    icon: ImageVector,
    iconTint: Color,
    title: String,
    subtitle: String? = null,
    mentionCount: Int = 0,
    unreadCount: Int = 0,
    onClick: () -> Unit,
) {
    val colors = AetherTheme.colors
    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .clickable(onClick = onClick),
        shape = RoundedCornerShape(12.dp),
        color = colors.bgElevated,
        border = BorderStroke(1.dp, colors.borderSoft),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 14.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Icon(
                imageVector = icon,
                contentDescription = null,
                tint = iconTint,
                modifier = Modifier.size(22.dp),
            )
            Column(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                Text(
                    text = title,
                    style = MaterialTheme.typography.bodyLarge,
                    fontWeight = FontWeight.Medium,
                    color = colors.textPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                if (!subtitle.isNullOrBlank()) {
                    Text(
                        text = subtitle,
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.textSecondary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            if (mentionCount > 0) {
                Badge(containerColor = colors.accentPeach) {
                    Text("$mentionCount")
                }
            } else if (unreadCount > 0) {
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

private data class VoiceJoinSheetTarget(
    val spaceId: String,
    val categoryId: String?,
    val channelId: String,
)

private data class SpaceNotifTarget(
    val title: String,
    val spaceId: String,
    val categoryId: String? = null,
    val channelId: String? = null,
    val currentSetting: NotificationSetting? = null,
)

private sealed interface SpaceBarEntry {
    val stableKey: String

    data class FolderChip(
        val folder: SpaceFolder,
        val members: List<Space>,
        val isExpanded: Boolean,
    ) : SpaceBarEntry {
        override val stableKey: String = "folder_${folder.id}"
    }

    data class SingleSpace(
        val space: Space,
        val inFolderColorHex: String? = null,
        val keyPrefix: String = "root",
    ) : SpaceBarEntry {
        override val stableKey: String = "${keyPrefix}_space_${space.id}"
    }
}
