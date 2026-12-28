package com.backspace.feature.dm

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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Call
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Flag
import androidx.compose.material.icons.filled.Group
import androidx.compose.material.icons.filled.GroupAdd
import androidx.compose.material.icons.filled.PersonAdd
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Badge
import androidx.compose.material3.Checkbox
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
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
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.backspace.core.designsystem.AetherAvatar
import com.backspace.core.designsystem.AetherSurfaceCard
import com.backspace.core.designsystem.AetherTheme
import com.backspace.core.model.DiscoverUserItem
import com.backspace.core.model.DmChannel
import com.backspace.core.model.MentionFormatter
import com.backspace.core.model.FriendItem
import com.backspace.core.model.FriendRequestItem
import com.backspace.core.model.LastFmNowPlayingResponse
import com.backspace.core.model.PollTokenParser
import com.backspace.core.model.StickerTokenParser
import com.backspace.core.model.SystemMessageFormatter
import com.backspace.core.model.User
import com.backspace.core.model.UserMutualsResponse
import com.backspace.core.network.BackspaceRestClient
import com.backspace.core.network.BackspaceWebSocketClient
import kotlinx.coroutines.launch

@OptIn(ExperimentalLayoutApi::class, ExperimentalFoundationApi::class)
@Composable
fun DmListScreen(
    instanceUrl: String,
    jwtToken: String,
    restClient: BackspaceRestClient,
    wsClient: BackspaceWebSocketClient,
    title: String,
    conversationsTabLabel: String,
    friendsTabLabel: String,
    addFriendPlaceholder: String,
    pendingRequestsHeader: String,
    emptyText: String,
    groupBadge: String,
    onOpenDm: (DmChannel) -> Unit,
    onJoinDmCall: ((DmChannel) -> Unit)? = null,
    modifier: Modifier = Modifier,
) {
    val colors = AetherTheme.colors
    val context = LocalContext.current
    val clipboard = LocalClipboardManager.current
    val scope = rememberCoroutineScope()
    val snapshot by wsClient.snapshot.collectAsStateWithLifecycle()
    val myUserId = snapshot.currentUser?.id
    val isInstanceAdmin = snapshot.currentUser?.isAdmin == true
    val sortedDms = remember(snapshot.dmChannels, snapshot.messagesByChannel) {
        snapshot.dmChannels.sortedByDescending { dm ->
            val latestLoaded = snapshot.messagesByChannel[dm.id]?.maxOfOrNull { it.createdAt } ?: 0L
            maxOf(
                dm.lastMessage?.createdAt ?: 0L,
                dm.lastMessageAt ?: 0L,
                dm.updatedAt ?: 0L,
                latestLoaded,
                dm.createdAt,
            )
        }
    }

    var selectedTab by remember { mutableIntStateOf(0) } // 0 = Conversas, 1 = Amigos
    var friendsSubTab by remember { mutableIntStateOf(0) } // 0 = Online, 1 = Todos, 2 = Pendentes, 3 = Adicionar, 4 = Atividade
    var conversationQuery by remember { mutableStateOf("") }
    var friends by remember { mutableStateOf<List<FriendItem>>(emptyList()) }
    var requests by remember { mutableStateOf<List<FriendRequestItem>>(emptyList()) }
    var discoverQuery by remember { mutableStateOf("") }
    var discoverUsers by remember { mutableStateOf<List<DiscoverUserItem>>(emptyList()) }
    var isLoadingDiscover by remember { mutableStateOf(false) }
    var addUsername by remember { mutableStateOf("") }
    var socialFeedback by remember { mutableStateOf<String?>(null) }
    var showCreateGroupDialog by remember { mutableStateOf(false) }
    var actionDmForMenu by remember { mutableStateOf<DmChannel?>(null) }
    var managingGroupDmId by remember { mutableStateOf<String?>(null) }
    var expandingDm by remember { mutableStateOf<DmChannel?>(null) }
    var friendPendingRemove by remember { mutableStateOf<FriendItem?>(null) }
    var selectedProfileUser by remember { mutableStateOf<User?>(null) }
    var openingProfileDm by remember { mutableStateOf(false) }
    var reportingUser by remember { mutableStateOf<User?>(null) }
    var reportReason by remember { mutableStateOf("spam") }
    var reportDetails by remember { mutableStateOf("") }
    var isSubmittingReport by remember { mutableStateOf(false) }
    var banningUser by remember { mutableStateOf<User?>(null) }
    var banReason by remember { mutableStateOf("") }
    var banDurationDays by remember { mutableStateOf<Int?>(null) }
    var banDeleteAccount by remember { mutableStateOf(false) }
    var isSubmittingBan by remember { mutableStateOf(false) }

    fun reloadSocial() {
        scope.launch {
            runCatching { restClient.getFriends(instanceUrl, jwtToken) }.onSuccess { friends = it }
            runCatching { restClient.getFriendRequests(instanceUrl, jwtToken) }.onSuccess { requests = it }
        }
    }

    LaunchedEffect(selectedTab) {
        if (selectedTab == 1) reloadSocial()
    }

    LaunchedEffect(selectedTab, friendsSubTab, discoverQuery) {
        if (selectedTab == 1 && friendsSubTab == 3) {
            isLoadingDiscover = true
            runCatching { restClient.discoverUsers(instanceUrl, jwtToken, discoverQuery) }
                .onSuccess { discoverUsers = it.users }
            isLoadingDiscover = false
        }
    }

    val managingGroupDm = managingGroupDmId?.let { id -> snapshot.dmChannels.firstOrNull { it.id == id } }
    if (managingGroupDm != null) {
        GroupDmManageDialog(
            dm = managingGroupDm,
            myUserId = myUserId,
            instanceUrl = instanceUrl,
            jwtToken = jwtToken,
            restClient = restClient,
            wsClient = wsClient,
            onSelectProfile = { u -> selectedProfileUser = u },
            onLeftGroup = {
                managingGroupDmId = null
                Toast.makeText(context, "Você saiu do Grupo Direto.", Toast.LENGTH_SHORT).show()
            },
            onDismiss = { managingGroupDmId = null },
        )
    }

    expandingDm?.let { dmToExpand ->
        ExpandDmToGroupDialog(
            dm = dmToExpand,
            myUserId = myUserId,
            friends = friends,
            instanceUrl = instanceUrl,
            jwtToken = jwtToken,
            restClient = restClient,
            wsClient = wsClient,
            onCreated = { created ->
                expandingDm = null
                onOpenDm(created)
            },
            onDismiss = { expandingDm = null },
        )
    }

    actionDmForMenu?.let { dmAction ->
        AlertDialog(
            onDismissRequest = { actionDmForMenu = null },
            containerColor = colors.bgChannel,
            title = { Text(dmAction.displayTitle(myUserId), color = colors.textPrimary, maxLines = 1, overflow = TextOverflow.Ellipsis) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (dmAction.isGroup) {
                        OutlinedButton(
                            onClick = {
                                actionDmForMenu = null
                                managingGroupDmId = dmAction.id
                            },
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text("Gerenciar Grupo Direto")
                        }
                        OutlinedButton(
                            border = BorderStroke(1.dp, colors.accentPeach.copy(alpha = 0.6f)),
                            onClick = {
                                val targetId = dmAction.id
                                actionDmForMenu = null
                                scope.launch {
                                    runCatching {
                                        restClient.leaveGroupDm(instanceUrl, jwtToken, targetId)
                                        wsClient.removeDmChannelLocal(targetId)
                                    }.onSuccess {
                                        Toast.makeText(context, "Você saiu do Grupo Direto.", Toast.LENGTH_SHORT).show()
                                    }.onFailure { err ->
                                        Toast.makeText(context, err.message ?: "Erro ao sair.", Toast.LENGTH_SHORT).show()
                                    }
                                }
                            },
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text("Sair do Grupo Direto", color = colors.accentPeach)
                        }
                    } else {
                        OutlinedButton(
                            onClick = {
                                actionDmForMenu = null
                                if (friends.isEmpty()) reloadSocial()
                                expandingDm = dmAction
                            },
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text("Expandir para Grupo Direto")
                        }
                        OutlinedButton(
                            border = BorderStroke(1.dp, colors.accentPeach.copy(alpha = 0.6f)),
                            onClick = {
                                val targetId = dmAction.id
                                actionDmForMenu = null
                                scope.launch {
                                    runCatching {
                                        restClient.closeDm(instanceUrl, jwtToken, targetId)
                                        wsClient.removeDmChannelLocal(targetId)
                                    }.onSuccess {
                                        Toast.makeText(context, "Conversa fechada.", Toast.LENGTH_SHORT).show()
                                    }.onFailure { err ->
                                        Toast.makeText(context, err.message ?: "Erro ao fechar conversa.", Toast.LENGTH_SHORT).show()
                                    }
                                }
                            },
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text("Fechar conversa", color = colors.accentPeach)
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { actionDmForMenu = null }) {
                    Text("Cancelar", color = colors.textSecondary)
                }
            },
        )
    }

    if (showCreateGroupDialog) {
        val selectedIds = remember { mutableStateOf(setOf<String>()) }
        var groupNameInput by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { showCreateGroupDialog = false },
            containerColor = colors.bgChannel,
            title = { Text("Criar Grupo Direto", color = colors.textPrimary) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = groupNameInput,
                        onValueChange = { groupNameInput = it },
                        label = { Text("Nome do Grupo Direto (opcional)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    if (friends.isEmpty()) {
                        Text("Adicione amigos primeiro para criar um grupo.", color = colors.textSecondary)
                    } else {
                        Column(
                            modifier = Modifier
                                .height(220.dp)
                                .verticalScroll(rememberScrollState()),
                            verticalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            friends.forEach { fr ->
                                val resolved = fr.resolvedUser
                                val checked = selectedIds.value.contains(fr.targetUserId)
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clickable {
                                            selectedIds.value = if (checked) {
                                                selectedIds.value - fr.targetUserId
                                            } else {
                                                selectedIds.value + fr.targetUserId
                                            }
                                        },
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Checkbox(
                                        checked = checked,
                                        onCheckedChange = { isChecked ->
                                            selectedIds.value = if (isChecked) {
                                                selectedIds.value + fr.targetUserId
                                            } else {
                                                selectedIds.value - fr.targetUserId
                                            }
                                        },
                                    )
                                    Text(resolved.label, color = colors.textPrimary)
                                }
                            }
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(
                    enabled = selectedIds.value.size >= 2,
                    onClick = {
                        val ids = selectedIds.value.toList()
                        val chosenName = groupNameInput
                        showCreateGroupDialog = false
                        scope.launch {
                            runCatching {
                                val dm = restClient.createGroupDm(instanceUrl, jwtToken, ids, name = chosenName)
                                wsClient.addOrUpdateDmChannel(dm)
                                dm
                            }.onSuccess { onOpenDm(it) }
                                .onFailure { socialFeedback = it.message }
                        }
                    },
                ) {
                    Text("Criar", color = colors.accentPrimary)
                }
            },
            dismissButton = {
                TextButton(onClick = { showCreateGroupDialog = false }) {
                    Text("Cancelar", color = colors.textSecondary)
                }
            },
        )
    }

    friendPendingRemove?.let { targetFriend ->
        AlertDialog(
            onDismissRequest = { friendPendingRemove = null },
            containerColor = colors.bgChannel,
            title = { Text("Remover amigo?", color = colors.textPrimary) },
            text = {
                Text(
                    text = "Tem certeza que deseja remover ${targetFriend.label} da sua lista de amigos?",
                    color = colors.textSecondary,
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        val userId = targetFriend.targetUserId
                        friendPendingRemove = null
                        scope.launch {
                            runCatching { restClient.removeFriend(instanceUrl, jwtToken, userId) }
                            reloadSocial()
                        }
                    },
                ) {
                    Text("Remover", color = colors.accentPeach)
                }
            },
            dismissButton = {
                TextButton(onClick = { friendPendingRemove = null }) {
                    Text("Cancelar", color = colors.textSecondary)
                }
            },
        )
    }

    selectedProfileUser?.let { profileUser ->
        val bannerAccentColor = remember(profileUser.accentColor, colors.accentPrimary) {
            profileUser.accentColor
                ?.takeIf { it.isNotBlank() }
                ?.let { hex -> runCatching { Color(android.graphics.Color.parseColor(hex)) }.getOrNull() }
                ?: colors.accentPrimary.copy(alpha = 0.35f)
        }
        var lastFm by remember(profileUser.id) { mutableStateOf<LastFmNowPlayingResponse?>(null) }
        var mutuals by remember(profileUser.id) { mutableStateOf<UserMutualsResponse?>(null) }
        var profileTab by remember(profileUser.id) { mutableIntStateOf(0) } // 0 = Sobre, 1 = Amigos, 2 = Grupos
        var copiedLinkLabel by remember(profileUser.id) { mutableStateOf<String?>(null) }

        LaunchedEffect(profileUser.id, profileUser.lastfmUsername, profileUser.lastfmShowNowPlaying) {
            lastFm = null
            if (!profileUser.lastfmUsername.isNullOrBlank() && profileUser.lastfmShowNowPlaying) {
                runCatching { restClient.getUserLastFm(instanceUrl, jwtToken, profileUser.id) }
                    .onSuccess { lastFm = it }
            }
            if (profileUser.id.isNotBlank() && profileUser.id != myUserId) {
                runCatching { restClient.getUserMutuals(instanceUrl, jwtToken, profileUser.id) }
                    .onSuccess { mutuals = it }
            }
        }

        AlertDialog(
            onDismissRequest = {
                if (!openingProfileDm) selectedProfileUser = null
            },
            containerColor = colors.bgChannel,
            title = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(56.dp)
                            .clip(RoundedCornerShape(12.dp))
                            .background(bannerAccentColor),
                    )
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        AetherAvatar(
                            imageUrl = profileUser.avatarUrl(instanceUrl),
                            fallbackLabel = profileUser.label,
                            size = 56.dp,
                            status = profileUser.status,
                        )
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = profileUser.label,
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.SemiBold,
                                color = colors.textPrimary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            Text(
                                text = "@${profileUser.username}",
                                style = MaterialTheme.typography.bodySmall,
                                color = colors.textSecondary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                }
            },
            text = {
                val customStatus = profileUser.customStatus
                val bio = profileUser.bio
                val lfm = lastFm
                val track = lfm?.track
                val hasTrack = lfm != null && track != null && (track.name.isNotBlank() || track.artist.isNotBlank())
                Column(
                    modifier = Modifier.verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    if (profileUser.id.isNotBlank() && profileUser.id != myUserId) {
                        val mutualFriendsCount = mutuals?.mutualFriends?.size ?: 0
                        val mutualSpacesCount = mutuals?.mutualSpaces?.size ?: 0
                        LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            item {
                                FilterChip(
                                    selected = profileTab == 0,
                                    onClick = { profileTab = 0 },
                                    label = { Text("Sobre") },
                                )
                            }
                            item {
                                FilterChip(
                                    selected = profileTab == 1,
                                    onClick = { profileTab = 1 },
                                    label = { Text("Amigos ($mutualFriendsCount)") },
                                )
                            }
                            item {
                                FilterChip(
                                    selected = profileTab == 2,
                                    onClick = { profileTab = 2 },
                                    label = { Text("Grupos ($mutualSpacesCount)") },
                                )
                            }
                        }
                    }

                    if (profileTab == 1) {
                        val mFriends = mutuals?.mutualFriends.orEmpty()
                        if (mFriends.isEmpty()) {
                            Text("Nenhum amigo em comum.", style = MaterialTheme.typography.bodySmall, color = colors.textTertiary)
                        } else {
                            mFriends.forEach { mf ->
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clickable { selectedProfileUser = mf }
                                        .padding(vertical = 4.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    AetherAvatar(
                                        imageUrl = mf.avatarUrl(instanceUrl),
                                        fallbackLabel = mf.label,
                                        size = 30.dp,
                                        status = mf.status,
                                    )
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(mf.label, color = colors.textPrimary, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                        Text("@${mf.username}", color = colors.textTertiary, style = MaterialTheme.typography.labelSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    }
                                }
                            }
                        }
                    } else if (profileTab == 2) {
                        val mSpaces = mutuals?.mutualSpaces.orEmpty()
                        if (mSpaces.isEmpty()) {
                            Text("Nenhum Grupo em comum.", style = MaterialTheme.typography.bodySmall, color = colors.textTertiary)
                        } else {
                            mSpaces.forEach { ms ->
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(vertical = 4.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    AetherAvatar(
                                        imageUrl = ms.iconUrl(instanceUrl),
                                        fallbackLabel = ms.name,
                                        size = 30.dp,
                                    )
                                    Text(ms.name, color = colors.textPrimary, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                }
                            }
                        }
                    } else {
                    if (!customStatus.isNullOrBlank()) {
                        Surface(
                            color = colors.bgElevated,
                            shape = RoundedCornerShape(8.dp),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text(
                                text = customStatus,
                                style = MaterialTheme.typography.bodySmall,
                                color = colors.textPrimary,
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                            )
                        }
                    }
                    if (!bio.isNullOrBlank()) {
                        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text(
                                text = "SOBRE",
                                style = MaterialTheme.typography.labelSmall,
                                color = colors.textTertiary,
                            )
                            Text(
                                text = bio,
                                style = MaterialTheme.typography.bodySmall,
                                color = colors.textSecondary,
                            )
                        }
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
                    if (profileUser.socialConnections.isNotEmpty()) {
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
                                profileUser.socialConnections.forEach { conn ->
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
                    if (customStatus.isNullOrBlank() && bio.isNullOrBlank() && profileUser.socialConnections.isEmpty() && !hasTrack) {
                        Text(
                            text = "Status: ${profileUser.status}",
                            style = MaterialTheme.typography.bodySmall,
                            color = colors.textTertiary,
                        )
                    }
                    if (profileUser.id.isNotBlank() && profileUser.id != myUserId) {
                        OutlinedButton(
                            enabled = !openingProfileDm,
                            onClick = {
                                selectedProfileUser = null
                                reportReason = "spam"
                                reportDetails = ""
                                reportingUser = profileUser
                            },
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
                        if (isInstanceAdmin) {
                            OutlinedButton(
                                enabled = !openingProfileDm,
                                onClick = {
                                    selectedProfileUser = null
                                    banReason = ""
                                    banDurationDays = null
                                    banDeleteAccount = false
                                    banningUser = profileUser
                                },
                                modifier = Modifier.fillMaxWidth(),
                                border = BorderStroke(1.dp, colors.accentPeach.copy(alpha = 0.55f)),
                            ) {
                                Text("Banir da Instância", color = colors.accentPeach)
                            }
                        }
                    }
                    }
                }
            },
            confirmButton = {
                if (profileUser.id.isNotBlank() && profileUser.id != myUserId) {
                    TextButton(
                        enabled = !openingProfileDm,
                        onClick = {
                            openingProfileDm = true
                            scope.launch {
                                runCatching {
                                    val dm = restClient.createOrOpenDm(instanceUrl, jwtToken, profileUser.id)
                                    wsClient.addOrUpdateDmChannel(dm)
                                    dm
                                }.onSuccess { dm ->
                                    openingProfileDm = false
                                    selectedProfileUser = null
                                    onOpenDm(dm)
                                }.onFailure { err ->
                                    openingProfileDm = false
                                    socialFeedback = err.message
                                }
                            }
                        },
                    ) {
                        Text(
                            text = if (openingProfileDm) "Abrindo..." else "Abrir conversa",
                            color = colors.accentPrimary,
                        )
                    }
                }
            },
            dismissButton = {
                TextButton(
                    enabled = !openingProfileDm,
                    onClick = { selectedProfileUser = null },
                ) {
                    Text("Fechar", color = colors.textSecondary)
                }
            },
        )
    }

    reportingUser?.let { targetUser ->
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
            onDismissRequest = { if (!isSubmittingReport) reportingUser = null },
            containerColor = colors.bgChannel,
            title = { Text("Denunciar ${targetUser.label}", color = colors.textPrimary) },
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
                        isSubmittingReport = true
                        scope.launch {
                            runCatching {
                                restClient.createReport(
                                    instanceUrl = instanceUrl,
                                    token = jwtToken,
                                    targetType = "user",
                                    reason = reportReason,
                                    targetUserId = targetUser.id,
                                    details = reportDetails.trim().ifBlank { null },
                                )
                            }.onSuccess {
                                isSubmittingReport = false
                                reportingUser = null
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
                    onClick = { reportingUser = null },
                ) {
                    Text("Cancelar", color = colors.textSecondary)
                }
            },
        )
    }

    val targetBanUser = banningUser
    if (targetBanUser != null) {
        val banDurationOptions = remember {
            listOf(
                null to "Permanente",
                7 to "7 dias",
                30 to "30 dias",
            )
        }
        AlertDialog(
            onDismissRequest = { if (!isSubmittingBan) banningUser = null },
            containerColor = colors.bgChannel,
            title = { Text("Banir ${targetBanUser.label} da Instância", color = colors.textPrimary) },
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
                        value = banReason,
                        onValueChange = { banReason = it.take(300) },
                        label = { Text("Motivo (opcional)") },
                        minLines = 2,
                        maxLines = 4,
                        enabled = !isSubmittingBan,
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
                                selected = banDurationDays == days,
                                enabled = !isSubmittingBan,
                                onClick = { banDurationDays = days },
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
                            checked = banDeleteAccount,
                            enabled = !isSubmittingBan,
                            onCheckedChange = { banDeleteAccount = it },
                        )
                    }
                }
            },
            confirmButton = {
                TextButton(
                    enabled = !isSubmittingBan,
                    onClick = {
                        val reasonVal = banReason.trim().ifBlank { null }
                        val durationVal = banDurationDays
                        val deleteVal = banDeleteAccount
                        isSubmittingBan = true
                        scope.launch {
                            runCatching {
                                restClient.banAdminUser(
                                    instanceUrl = instanceUrl,
                                    token = jwtToken,
                                    userId = targetBanUser.id,
                                    reason = reasonVal,
                                    durationDays = durationVal,
                                    deleteAccount = deleteVal,
                                )
                            }.onSuccess {
                                isSubmittingBan = false
                                banningUser = null
                                val msg = "${targetBanUser.label} banido da instância."
                                socialFeedback = msg
                                Toast.makeText(context, msg, Toast.LENGTH_SHORT).show()
                            }.onFailure { err ->
                                isSubmittingBan = false
                                val errMsg = err.message ?: "Erro ao banir usuário da instância."
                                socialFeedback = errMsg
                                Toast.makeText(context, errMsg, Toast.LENGTH_SHORT).show()
                            }
                        }
                    },
                ) {
                    Text(
                        text = if (isSubmittingBan) "Banindo..." else "Banir da Instância",
                        color = colors.accentPeach,
                    )
                }
            },
            dismissButton = {
                TextButton(
                    enabled = !isSubmittingBan,
                    onClick = { banningUser = null },
                ) {
                    Text("Cancelar", color = colors.textSecondary)
                }
            },
        )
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
            Text(text = title, style = MaterialTheme.typography.titleLarge, color = colors.textPrimary)
            IconButton(
                onClick = {
                    if (friends.isEmpty()) reloadSocial()
                    showCreateGroupDialog = true
                },
            ) {
                Icon(Icons.Default.GroupAdd, contentDescription = "Create Group DM", tint = colors.accentPrimary)
            }
        }

        Spacer(Modifier.height(8.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            FilterChip(
                selected = selectedTab == 0,
                onClick = { selectedTab = 0 },
                label = { Text(conversationsTabLabel) },
            )
            FilterChip(
                selected = selectedTab == 1,
                onClick = { selectedTab = 1 },
                label = { Text(friendsTabLabel) },
            )
        }

        Spacer(Modifier.height(10.dp))

        if (selectedTab == 0) {
            OutlinedTextField(
                value = conversationQuery,
                onValueChange = { conversationQuery = it },
                placeholder = { Text("Buscar conversas...") },
                leadingIcon = { Icon(Icons.Default.Search, contentDescription = null, tint = colors.textTertiary) },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )
            Spacer(Modifier.height(8.dp))

            val filteredDms = remember(sortedDms, conversationQuery, myUserId) {
                val q = conversationQuery.trim().lowercase()
                if (q.isEmpty()) {
                    sortedDms
                } else {
                    sortedDms.filter { dm ->
                        dm.displayTitle(myUserId).lowercase().contains(q) ||
                            dm.members.any { it.label.lowercase().contains(q) || it.username.lowercase().contains(q) } ||
                            (dm.lastMessage?.content?.lowercase()?.contains(q) == true)
                    }
                }
            }

            if (filteredDms.isEmpty()) {
                AetherSurfaceCard {
                    Text(
                        text = if (conversationQuery.isNotBlank()) "Nenhuma conversa encontrada." else emptyText,
                        color = colors.textSecondary,
                    )
                }
            } else {
                LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    items(filteredDms, key = { it.id }) { dm ->
                        val other = dm.members.firstOrNull { it.id != myUserId }
                        val unreadCount = snapshot.unreadDmCounts[dm.id] ?: 0
                        val hasActiveCall = dm.id in snapshot.activeDmCallIds
                        AetherSurfaceCard(
                            modifier = Modifier.combinedClickable(
                                onClick = { onOpenDm(dm) },
                                onLongClick = { actionDmForMenu = dm },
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
                                    AetherAvatar(
                                        imageUrl = dm.avatarUrl(instanceUrl, myUserId),
                                        fallbackLabel = dm.displayTitle(myUserId),
                                        size = 40.dp,
                                        status = if (dm.isGroup) null else other?.status,
                                        modifier = if (!dm.isGroup && other != null) {
                                            Modifier.clickable { selectedProfileUser = other }
                                        } else {
                                            Modifier
                                        },
                                    )
                                    Spacer(Modifier.width(12.dp))
                                    Column(modifier = Modifier.weight(1f)) {
                                        Row(verticalAlignment = Alignment.CenterVertically) {
                                            if (dm.isGroup) {
                                                Icon(
                                                    imageVector = Icons.Default.Group,
                                                    contentDescription = null,
                                                    tint = colors.accentPrimary,
                                                )
                                                Spacer(Modifier.width(4.dp))
                                            }
                                            Text(
                                                text = dm.displayTitle(myUserId),
                                                style = MaterialTheme.typography.titleMedium,
                                                color = colors.textPrimary,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis,
                                            )
                                        }
                                        val lastMsg = dm.lastMessage
                                        val dmUserNames = remember(dm.members, friends) {
                                            buildMap<String, String> {
                                                dm.members.forEach { u ->
                                                    put(u.id, u.label.ifBlank { u.username })
                                                }
                                                friends.forEach { f ->
                                                    put(f.id, f.label.ifBlank { f.username })
                                                }
                                            }
                                        }
                                        val lastMsgPreview = when {
                                            lastMsg == null -> null
                                            lastMsg.type == "system" -> SystemMessageFormatter.formatSystemText(lastMsg.content, lastMsg.authorLabel)
                                            StickerTokenParser.extractImageUrl(lastMsg.safeContent) != null -> "🖼️ Figurinha"
                                            PollTokenParser.extractPollId(lastMsg.safeContent) != null -> "📊 Enquete"
                                            lastMsg.safeContent.isNotBlank() -> MentionFormatter.resolvePlainText(lastMsg.safeContent, dmUserNames)
                                            lastMsg.attachments.isNotEmpty() -> "📎 Anexo"
                                            else -> null
                                        }
                                        val sub = lastMsgPreview ?: if (dm.isGroup) {
                                            "$groupBadge · ${dm.members.size}"
                                        } else {
                                            other?.customStatus?.takeIf { it.isNotBlank() } ?: "@${other?.username.orEmpty()}"
                                        }
                                        Text(
                                            text = sub,
                                            style = MaterialTheme.typography.bodySmall,
                                            color = colors.textSecondary,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                    }
                                }
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    if (hasActiveCall) {
                                        Surface(
                                            color = colors.accentMint.copy(alpha = 0.2f),
                                            shape = RoundedCornerShape(999.dp),
                                            border = BorderStroke(1.dp, colors.accentMint),
                                            modifier = Modifier
                                                .clip(RoundedCornerShape(999.dp))
                                                .clickable {
                                                    if (onJoinDmCall != null) onJoinDmCall(dm) else onOpenDm(dm)
                                                },
                                        ) {
                                            Row(
                                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                                                verticalAlignment = Alignment.CenterVertically,
                                                horizontalArrangement = Arrangement.spacedBy(4.dp),
                                            ) {
                                                Icon(
                                                    imageVector = Icons.Default.Call,
                                                    contentDescription = "Entrar na chamada",
                                                    tint = colors.accentMint,
                                                    modifier = Modifier.size(14.dp),
                                                )
                                                Text("Entrar", style = MaterialTheme.typography.labelSmall, color = colors.accentMint)
                                            }
                                        }
                                    }
                                    if (unreadCount > 0) {
                                        Badge(containerColor = colors.accentPeach) {
                                            Text("$unreadCount")
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        } else {
            // ── ABA AMIGOS (Online, Todos, Pendentes, Adicionar/Descobrir, Atividade) ──
            val myId = snapshot.currentUser?.id.orEmpty()
            val incomingRequests = requests.filter {
                (it.toId == myId || it.toUserId == myId) ||
                    (it.fromId != myId && it.fromUserId != myId && it.direction == "incoming")
            }
            val outgoingRequests = requests.filter {
                it.fromId == myId || it.fromUserId == myId
            }
            val liveFriends = remember(friends, snapshot.userStatuses) {
                friends.map { f ->
                    val u = f.resolvedUser
                    val liveStatus = snapshot.userStatuses[u.id]
                    if (liveStatus != null && liveStatus != u.status) {
                        f.copy(user = u.copy(status = liveStatus))
                    } else {
                        f
                    }
                }
            }
            val onlineFriends = remember(liveFriends) { liveFriends.filter { it.resolvedUser.status != "offline" } }
            val activeFriends = remember(liveFriends) {
                liveFriends.filter {
                    val u = it.resolvedUser
                    u.status != "offline" && (!u.customStatus.isNullOrBlank() || (!u.lastfmUsername.isNullOrBlank() && u.lastfmShowNowPlaying))
                }
            }
            val pendingTotal = incomingRequests.size + outgoingRequests.size

            LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                item {
                    FilterChip(
                        selected = friendsSubTab == 0,
                        onClick = { friendsSubTab = 0 },
                        label = { Text("Online (${onlineFriends.size})") },
                    )
                }
                item {
                    FilterChip(
                        selected = friendsSubTab == 1,
                        onClick = { friendsSubTab = 1 },
                        label = { Text("Todos (${friends.size})") },
                    )
                }
                item {
                    FilterChip(
                        selected = friendsSubTab == 2,
                        onClick = { friendsSubTab = 2 },
                        label = { Text(if (pendingTotal > 0) "Pendentes ($pendingTotal)" else "Pendentes") },
                    )
                }
                item {
                    FilterChip(
                        selected = friendsSubTab == 3,
                        onClick = { friendsSubTab = 3 },
                        label = { Text("Adicionar") },
                    )
                }
                item {
                    FilterChip(
                        selected = friendsSubTab == 4,
                        onClick = { friendsSubTab = 4 },
                        label = { Text("Atividade (${activeFriends.size})") },
                    )
                }
            }

            val feedbackText = socialFeedback
            if (!feedbackText.isNullOrBlank()) {
                Spacer(Modifier.height(4.dp))
                Text(feedbackText, color = colors.accentMint, style = MaterialTheme.typography.bodySmall)
            }

            Spacer(Modifier.height(8.dp))

            when (friendsSubTab) {
                2 -> {
                    if (incomingRequests.isEmpty() && outgoingRequests.isEmpty()) {
                        AetherSurfaceCard {
                            Text("Nenhum pedido de amizade pendente.", color = colors.textSecondary)
                        }
                    } else {
                        LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            if (incomingRequests.isNotEmpty()) {
                                item(key = "header:incoming") {
                                    Text(
                                        text = "Pedidos recebidos (${incomingRequests.size})",
                                        style = MaterialTheme.typography.labelLarge,
                                        color = colors.accentAmber,
                                    )
                                }
                                items(incomingRequests, key = { "req:in:${it.id}" }) { req ->
                                    val reqUser = req.user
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
                                                    imageUrl = reqUser?.avatarUrl(instanceUrl),
                                                    fallbackLabel = req.label,
                                                    size = 34.dp,
                                                    modifier = if (reqUser != null) {
                                                        Modifier.clickable { selectedProfileUser = reqUser }
                                                    } else {
                                                        Modifier
                                                    },
                                                )
                                                Spacer(Modifier.width(10.dp))
                                                Text(
                                                    text = req.label,
                                                    color = colors.textPrimary,
                                                    maxLines = 1,
                                                    overflow = TextOverflow.Ellipsis,
                                                )
                                            }
                                            Row {
                                                IconButton(
                                                    onClick = {
                                                        scope.launch {
                                                            socialFeedback = null
                                                            runCatching {
                                                                restClient.respondFriendRequest(instanceUrl, jwtToken, req.id, true)
                                                            }.onSuccess {
                                                                reloadSocial()
                                                            }.onFailure { err ->
                                                                socialFeedback = err.message ?: "Erro ao aceitar pedido."
                                                            }
                                                        }
                                                    },
                                                ) {
                                                    Icon(Icons.Default.Check, contentDescription = "Aceitar", tint = colors.accentMint)
                                                }
                                                IconButton(
                                                    onClick = {
                                                        scope.launch {
                                                            socialFeedback = null
                                                            runCatching {
                                                                restClient.respondFriendRequest(instanceUrl, jwtToken, req.id, false)
                                                            }.onSuccess {
                                                                reloadSocial()
                                                            }.onFailure { err ->
                                                                socialFeedback = err.message ?: "Erro ao recusar pedido."
                                                            }
                                                        }
                                                    },
                                                ) {
                                                    Icon(Icons.Default.Close, contentDescription = "Recusar", tint = colors.accentPeach)
                                                }
                                            }
                                        }
                                    }
                                }
                            }

                            if (outgoingRequests.isNotEmpty()) {
                                item(key = "header:outgoing") {
                                    Text(
                                        text = "Pedidos enviados (${outgoingRequests.size})",
                                        style = MaterialTheme.typography.labelLarge,
                                        color = colors.accentSky,
                                    )
                                }
                                items(outgoingRequests, key = { "req:out:${it.id}" }) { req ->
                                    val reqUser = req.user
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
                                                    imageUrl = reqUser?.avatarUrl(instanceUrl),
                                                    fallbackLabel = req.label,
                                                    size = 34.dp,
                                                    modifier = if (reqUser != null) {
                                                        Modifier.clickable { selectedProfileUser = reqUser }
                                                    } else {
                                                        Modifier
                                                    },
                                                )
                                                Spacer(Modifier.width(10.dp))
                                                Text(
                                                    text = req.label,
                                                    color = colors.textPrimary,
                                                    maxLines = 1,
                                                    overflow = TextOverflow.Ellipsis,
                                                )
                                            }
                                            TextButton(
                                                onClick = {
                                                    scope.launch {
                                                        socialFeedback = null
                                                        runCatching {
                                                            restClient.cancelFriendRequest(instanceUrl, jwtToken, req.id)
                                                        }.onSuccess {
                                                            reloadSocial()
                                                        }.onFailure { err ->
                                                            socialFeedback = err.message ?: "Erro ao cancelar pedido."
                                                        }
                                                    }
                                                },
                                            ) {
                                                Text("Cancelar", color = colors.accentPeach)
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                3 -> {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        OutlinedTextField(
                            value = addUsername,
                            onValueChange = { addUsername = it },
                            placeholder = { Text("usuario ou usuario@instancia.com") },
                            singleLine = true,
                            modifier = Modifier.weight(1f),
                        )
                        Spacer(Modifier.width(6.dp))
                        IconButton(
                            enabled = addUsername.isNotBlank(),
                            onClick = {
                                val target = addUsername.trim()
                                scope.launch {
                                    socialFeedback = null
                                    runCatching {
                                        restClient.sendFriendRequest(instanceUrl, jwtToken, target)
                                    }.onSuccess {
                                        addUsername = ""
                                        socialFeedback = "Pedido de amizade enviado para $target!"
                                        reloadSocial()
                                    }.onFailure { err ->
                                        socialFeedback = err.message
                                    }
                                }
                            },
                        ) {
                            Icon(Icons.Default.PersonAdd, contentDescription = "Add friend", tint = colors.accentPrimary)
                        }
                    }
                    Spacer(Modifier.height(10.dp))
                    OutlinedTextField(
                        value = discoverQuery,
                        onValueChange = { discoverQuery = it },
                        placeholder = { Text("Descobrir pessoas na instância...") },
                        leadingIcon = { Icon(Icons.Default.Search, contentDescription = null, tint = colors.textTertiary) },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Spacer(Modifier.height(8.dp))
                    if (isLoadingDiscover && discoverUsers.isEmpty()) {
                        Text("Buscando pessoas...", color = colors.textTertiary, style = MaterialTheme.typography.bodySmall)
                    } else if (discoverUsers.isEmpty()) {
                        AetherSurfaceCard {
                            Text("Nenhuma pessoa descoberta com esse filtro.", color = colors.textSecondary)
                        }
                    } else {
                        LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            items(discoverUsers, key = { "disc:${it.id}" }) { du ->
                                AetherSurfaceCard {
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                    ) {
                                        Row(
                                            verticalAlignment = Alignment.CenterVertically,
                                            modifier = Modifier
                                                .weight(1f)
                                                .clickable { selectedProfileUser = du.toUser() },
                                        ) {
                                            AetherAvatar(
                                                imageUrl = du.avatarUrl(instanceUrl),
                                                fallbackLabel = du.label,
                                                size = 38.dp,
                                                status = du.status,
                                            )
                                            Spacer(Modifier.width(10.dp))
                                            Column(modifier = Modifier.weight(1f)) {
                                                Text(du.label, color = colors.textPrimary, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                                val mutualInfo = buildList {
                                                    if (du.mutualFriendCount > 0) add("${du.mutualFriendCount} amigo(s)")
                                                    if (du.mutualSpaceCount > 0) add("${du.mutualSpaceCount} grupo(s)")
                                                }.joinToString(" · ")
                                                Text(
                                                    text = mutualInfo.ifBlank { "@${du.username}" },
                                                    color = colors.textSecondary,
                                                    style = MaterialTheme.typography.labelSmall,
                                                    maxLines = 1,
                                                    overflow = TextOverflow.Ellipsis,
                                                )
                                            }
                                        }
                                        when (du.relationship) {
                                            "friends" -> Text("Amigo", color = colors.accentMint, style = MaterialTheme.typography.labelSmall)
                                            "outbound_pending" -> Text("Enviado", color = colors.accentAmber, style = MaterialTheme.typography.labelSmall)
                                            "inbound_pending" -> {
                                                val reqId = du.requestId
                                                if (!reqId.isNullOrBlank()) {
                                                    TextButton(
                                                        onClick = {
                                                            scope.launch {
                                                                runCatching { restClient.respondFriendRequest(instanceUrl, jwtToken, reqId, true) }
                                                                    .onSuccess {
                                                                        reloadSocial()
                                                                        discoverUsers = discoverUsers.map {
                                                                            if (it.id == du.id) it.copy(relationship = "friends") else it
                                                                        }
                                                                    }
                                                            }
                                                        },
                                                    ) {
                                                        Text("Aceitar", color = colors.accentMint)
                                                    }
                                                }
                                            }
                                            else -> {
                                                IconButton(
                                                    onClick = {
                                                        scope.launch {
                                                            runCatching { restClient.sendFriendRequest(instanceUrl, jwtToken, du.username) }
                                                                .onSuccess {
                                                                    discoverUsers = discoverUsers.map {
                                                                        if (it.id == du.id) it.copy(relationship = "outbound_pending") else it
                                                                    }
                                                                    reloadSocial()
                                                                }
                                                                .onFailure { err -> socialFeedback = err.message }
                                                        }
                                                    },
                                                ) {
                                                    Icon(Icons.Default.PersonAdd, contentDescription = "Adicionar", tint = colors.accentPrimary)
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                else -> {
                    val displayedFriends = when (friendsSubTab) {
                        0 -> onlineFriends
                        4 -> activeFriends
                        else -> friends
                    }
                    if (displayedFriends.isEmpty()) {
                        AetherSurfaceCard {
                            val emptyMsg = when (friendsSubTab) {
                                0 -> "Nenhum amigo online no momento."
                                4 -> "Nenhum amigo com atividade recente."
                                else -> "Você ainda não tem amigos adicionados."
                            }
                            Text(emptyMsg, color = colors.textSecondary)
                        }
                    } else {
                        LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            items(displayedFriends, key = { "fr:${it.targetUserId}" }) { friend ->
                                val resolved = friend.resolvedUser.let { u ->
                                    val liveStatus = snapshot.userStatuses[u.id]
                                    if (liveStatus != null && liveStatus != u.status) u.copy(status = liveStatus) else u
                                }
                                AetherSurfaceCard(
                                    modifier = Modifier.clickable {
                                        scope.launch {
                                            runCatching {
                                                val dm = restClient.createOrOpenDm(instanceUrl, jwtToken, friend.targetUserId)
                                                wsClient.addOrUpdateDmChannel(dm)
                                                dm
                                            }.onSuccess { onOpenDm(it) }
                                        }
                                    },
                                ) {
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                    ) {
                                        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                                            AetherAvatar(
                                                imageUrl = resolved.avatarUrl(instanceUrl),
                                                fallbackLabel = resolved.label,
                                                size = 38.dp,
                                                status = resolved.status,
                                                modifier = Modifier.clickable {
                                                    selectedProfileUser = resolved
                                                },
                                            )
                                            Spacer(Modifier.width(10.dp))
                                            Column(modifier = Modifier.weight(1f)) {
                                                Text(
                                                    text = resolved.label,
                                                    color = colors.textPrimary,
                                                    style = MaterialTheme.typography.titleSmall,
                                                    maxLines = 1,
                                                    overflow = TextOverflow.Ellipsis,
                                                )
                                                val customStatusText = resolved.customStatus?.takeIf { it.isNotBlank() }
                                                val lfmLabel = if (friendsSubTab == 4 && !resolved.lastfmUsername.isNullOrBlank() && resolved.lastfmShowNowPlaying) {
                                                    "🎧 Last.fm ativo"
                                                } else {
                                                    null
                                                }
                                                Text(
                                                    text = customStatusText ?: lfmLabel ?: "@${resolved.username}",
                                                    color = colors.textSecondary,
                                                    style = MaterialTheme.typography.bodySmall,
                                                    maxLines = 1,
                                                    overflow = TextOverflow.Ellipsis,
                                                )
                                            }
                                        }
                                        IconButton(
                                            onClick = { friendPendingRemove = friend },
                                        ) {
                                            Icon(Icons.Default.Delete, contentDescription = "Remove friend", tint = colors.accentPeach)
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
