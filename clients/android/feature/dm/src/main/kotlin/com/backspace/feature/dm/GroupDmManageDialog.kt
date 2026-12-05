package com.backspace.feature.dm

import android.net.Uri
import android.provider.OpenableColumns
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Image
import androidx.compose.material.icons.filled.PersonAdd
import androidx.compose.material.icons.filled.PersonRemove
import androidx.compose.material.icons.filled.SwapHoriz
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.backspace.core.designsystem.AetherAvatar
import com.backspace.core.designsystem.AetherPrimaryButton
import com.backspace.core.designsystem.AetherTheme
import com.backspace.core.model.DmChannel
import com.backspace.core.model.FriendItem
import com.backspace.core.model.User
import com.backspace.core.network.BackspaceRestClient
import com.backspace.core.network.BackspaceWebSocketClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
fun GroupDmManageDialog(
    dm: DmChannel,
    myUserId: String?,
    instanceUrl: String,
    jwtToken: String,
    restClient: BackspaceRestClient,
    wsClient: BackspaceWebSocketClient,
    onSelectProfile: (User) -> Unit,
    onLeftGroup: () -> Unit,
    onDismiss: () -> Unit,
) {
    val colors = AetherTheme.colors
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val isOwner = !myUserId.isNullOrBlank() && dm.ownerId == myUserId

    var groupName by remember(dm.id, dm.name) { mutableStateOf(dm.name.orEmpty()) }
    var friends by remember(dm.id) { mutableStateOf<List<FriendItem>>(emptyList()) }
    var isBusy by remember { mutableStateOf(false) }
    var statusMsg by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(dm.id) {
        runCatching { restClient.getFriends(instanceUrl, jwtToken) }
            .onSuccess { friends = it }
    }

    val iconPicker = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.GetContent(),
    ) { uri: Uri? ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            isBusy = true
            statusMsg = null
            runCatching {
                val (fileName, mimeType, sizeBytes) = withContext(Dispatchers.IO) {
                    val resolver = context.contentResolver
                    var name = "group_icon.png"
                    var size = -1L
                    resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
                        if (c.moveToFirst()) {
                            val nIdx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                            if (nIdx >= 0) name = c.getString(nIdx) ?: name
                            val sIdx = c.getColumnIndex(OpenableColumns.SIZE)
                            if (sIdx >= 0 && !c.isNull(sIdx)) size = c.getLong(sIdx)
                        }
                    }
                    if (size < 0L) {
                        size = resolver.openAssetFileDescriptor(uri, "r")?.use { it.length } ?: 0L
                    }
                    Triple(name, resolver.getType(uri) ?: "image/png", size)
                }
                val uploaded = restClient.uploadFileTusFromStream(
                    instanceUrl = instanceUrl,
                    token = jwtToken,
                    originalName = fileName,
                    mimeType = mimeType,
                    totalSize = sizeBytes,
                    openStream = {
                        context.contentResolver.openInputStream(uri)
                            ?: throw IllegalStateException("Não foi possível abrir imagem")
                    },
                )
                val updated = restClient.updateGroupDm(
                    instanceUrl = instanceUrl,
                    token = jwtToken,
                    dmId = dm.id,
                    icon = uploaded.filename,
                    includeIcon = true,
                )
                wsClient.addOrUpdateDmChannel(updated)
            }.onSuccess {
                Toast.makeText(context, "Ícone do Grupo Direto atualizado!", Toast.LENGTH_SHORT).show()
            }.onFailure { err ->
                statusMsg = err.message ?: "Erro ao atualizar ícone."
            }
            isBusy = false
        }
    }

    val memberIds = remember(dm.members) { dm.members.map { it.id }.toSet() }
    val addableFriends = remember(friends, memberIds) {
        friends.filter { it.targetUserId !in memberIds }
    }

    AlertDialog(
        onDismissRequest = { if (!isBusy) onDismiss() },
        containerColor = colors.bgChannel,
        title = {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                AetherAvatar(
                    imageUrl = dm.avatarUrl(instanceUrl, myUserId),
                    fallbackLabel = dm.displayTitle(myUserId),
                    size = 38.dp,
                )
                Column(modifier = Modifier.weight(1f)) {
                    Text("Gerenciar Grupo Direto", color = colors.textPrimary, style = MaterialTheme.typography.titleMedium)
                    Text("${dm.members.size} participantes", color = colors.textSecondary, style = MaterialTheme.typography.labelSmall)
                }
            }
        },
        text = {
            Column(
                modifier = Modifier
                    .heightIn(max = 430.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                val errText = statusMsg
                if (!errText.isNullOrBlank()) {
                    Text(errText, color = colors.accentPeach, style = MaterialTheme.typography.bodySmall)
                }

                OutlinedTextField(
                    value = groupName,
                    onValueChange = { groupName = it },
                    label = { Text("Nome do Grupo Direto") },
                    singleLine = true,
                    enabled = !isBusy,
                    modifier = Modifier.fillMaxWidth(),
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    OutlinedButton(
                        enabled = !isBusy,
                        onClick = {
                            scope.launch {
                                isBusy = true
                                statusMsg = null
                                runCatching {
                                    val updated = restClient.updateGroupDm(
                                        instanceUrl = instanceUrl,
                                        token = jwtToken,
                                        dmId = dm.id,
                                        name = groupName.trim().ifBlank { null },
                                        includeName = true,
                                    )
                                    wsClient.addOrUpdateDmChannel(updated)
                                }.onSuccess {
                                    Toast.makeText(context, "Nome atualizado!", Toast.LENGTH_SHORT).show()
                                }.onFailure { err ->
                                    statusMsg = err.message ?: "Erro ao renomear."
                                }
                                isBusy = false
                            }
                        },
                        modifier = Modifier.weight(1f),
                    ) {
                        Text("Salvar nome", maxLines = 1)
                    }
                    OutlinedButton(
                        enabled = !isBusy,
                        onClick = { iconPicker.launch("image/*") },
                        modifier = Modifier.weight(1f),
                    ) {
                        Icon(Icons.Default.Image, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(4.dp))
                        Text("Ícone", maxLines = 1)
                    }
                }

                HorizontalDivider(color = colors.borderSoft)
                Text("PARTICIPANTES (${dm.members.size})", style = MaterialTheme.typography.labelSmall, color = colors.textTertiary)

                dm.members.forEach { member ->
                    val memberIsOwner = member.id == dm.ownerId
                    Surface(
                        color = colors.bgElevated,
                        shape = RoundedCornerShape(10.dp),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable { onSelectProfile(member) }
                                .padding(horizontal = 10.dp, vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                modifier = Modifier.weight(1f),
                            ) {
                                AetherAvatar(
                                    imageUrl = member.avatarUrl(instanceUrl),
                                    fallbackLabel = member.label,
                                    size = 32.dp,
                                    status = member.status,
                                )
                                Spacer(Modifier.width(8.dp))
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = if (memberIsOwner) "${member.label} ★" else member.label,
                                        color = colors.textPrimary,
                                        style = MaterialTheme.typography.bodyMedium,
                                        fontWeight = if (memberIsOwner) FontWeight.SemiBold else FontWeight.Normal,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                    Text(
                                        text = if (memberIsOwner) "Dono · @${member.username}" else "@${member.username}",
                                        color = colors.textTertiary,
                                        style = MaterialTheme.typography.labelSmall,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }
                            }
                            if (isOwner && member.id != myUserId) {
                                Row {
                                    IconButton(
                                        enabled = !isBusy,
                                        onClick = {
                                            scope.launch {
                                                isBusy = true
                                                statusMsg = null
                                                runCatching {
                                                    restClient.transferGroupDmOwner(instanceUrl, jwtToken, dm.id, member.id)
                                                    wsClient.addOrUpdateDmChannel(dm.copy(ownerId = member.id))
                                                }.onSuccess {
                                                    Toast.makeText(context, "Posse transferida para ${member.label}.", Toast.LENGTH_SHORT).show()
                                                }.onFailure { err ->
                                                    statusMsg = err.message ?: "Erro ao transferir posse."
                                                }
                                                isBusy = false
                                            }
                                        },
                                    ) {
                                        Icon(
                                            imageVector = Icons.Default.SwapHoriz,
                                            contentDescription = "Transferir posse",
                                            tint = colors.accentAmber,
                                            modifier = Modifier.size(18.dp),
                                        )
                                    }
                                    IconButton(
                                        enabled = !isBusy,
                                        onClick = {
                                            scope.launch {
                                                isBusy = true
                                                statusMsg = null
                                                runCatching {
                                                    restClient.kickGroupDmMember(instanceUrl, jwtToken, dm.id, member.id)
                                                    wsClient.addOrUpdateDmChannel(
                                                        dm.copy(members = dm.members.filterNot { it.id == member.id }),
                                                    )
                                                }.onSuccess {
                                                    Toast.makeText(context, "${member.label} removido do Grupo Direto.", Toast.LENGTH_SHORT).show()
                                                }.onFailure { err ->
                                                    statusMsg = err.message ?: "Erro ao expulsar membro."
                                                }
                                                isBusy = false
                                            }
                                        },
                                    ) {
                                        Icon(
                                            imageVector = Icons.Default.PersonRemove,
                                            contentDescription = "Expulsar",
                                            tint = colors.accentPeach,
                                            modifier = Modifier.size(18.dp),
                                        )
                                    }
                                }
                            }
                        }
                    }
                }

                if (addableFriends.isNotEmpty() && dm.members.size < 10) {
                    HorizontalDivider(color = colors.borderSoft)
                    Text("ADICIONAR AMIGOS", style = MaterialTheme.typography.labelSmall, color = colors.textTertiary)
                    addableFriends.take(8).forEach { fr ->
                        val resolved = fr.resolvedUser
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(vertical = 2.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                                AetherAvatar(
                                    imageUrl = resolved.avatarUrl(instanceUrl),
                                    fallbackLabel = resolved.label,
                                    size = 28.dp,
                                    status = resolved.status,
                                )
                                Spacer(Modifier.width(8.dp))
                                Text(
                                    text = resolved.label,
                                    color = colors.textPrimary,
                                    style = MaterialTheme.typography.bodySmall,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                            IconButton(
                                enabled = !isBusy,
                                onClick = {
                                    scope.launch {
                                        isBusy = true
                                        statusMsg = null
                                        runCatching {
                                            val updated = restClient.addGroupDmMember(instanceUrl, jwtToken, dm.id, fr.targetUserId)
                                            wsClient.addOrUpdateDmChannel(updated)
                                        }.onSuccess {
                                            Toast.makeText(context, "${resolved.label} adicionado!", Toast.LENGTH_SHORT).show()
                                        }.onFailure { err ->
                                            statusMsg = err.message ?: "Erro ao adicionar membro."
                                        }
                                        isBusy = false
                                    }
                                },
                            ) {
                                Icon(Icons.Default.PersonAdd, contentDescription = "Adicionar", tint = colors.accentMint, modifier = Modifier.size(18.dp))
                            }
                        }
                    }
                }

                HorizontalDivider(color = colors.borderSoft)
                OutlinedButton(
                    enabled = !isBusy,
                    border = BorderStroke(1.dp, colors.accentPeach.copy(alpha = 0.6f)),
                    modifier = Modifier.fillMaxWidth(),
                    onClick = {
                        scope.launch {
                            isBusy = true
                            statusMsg = null
                            runCatching {
                                restClient.leaveGroupDm(instanceUrl, jwtToken, dm.id)
                                wsClient.removeDmChannelLocal(dm.id)
                            }.onSuccess {
                                onLeftGroup()
                            }.onFailure { err ->
                                statusMsg = err.message ?: "Erro ao sair do Grupo Direto."
                            }
                            isBusy = false
                        }
                    },
                ) {
                    Text("Sair do Grupo Direto", color = colors.accentPeach)
                }
            }
        },
        confirmButton = {
            TextButton(enabled = !isBusy, onClick = onDismiss) {
                Text("Fechar", color = colors.textSecondary)
            }
        },
    )
}

@Composable
fun ExpandDmToGroupDialog(
    dm: DmChannel,
    myUserId: String?,
    friends: List<FriendItem>,
    instanceUrl: String,
    jwtToken: String,
    restClient: BackspaceRestClient,
    wsClient: BackspaceWebSocketClient,
    onCreated: (DmChannel) -> Unit,
    onDismiss: () -> Unit,
) {
    val colors = AetherTheme.colors
    val scope = rememberCoroutineScope()
    val otherMember = dm.members.firstOrNull { it.id != myUserId }
    val candidates = remember(friends, otherMember) {
        friends.filter { it.targetUserId != otherMember?.id && it.targetUserId != myUserId }
    }
    var groupName by remember { mutableStateOf("") }
    var selectedIds by remember { mutableStateOf(setOf<String>()) }
    var isBusy by remember { mutableStateOf(false) }
    var errorMsg by remember { mutableStateOf<String?>(null) }

    AlertDialog(
        onDismissRequest = { if (!isBusy) onDismiss() },
        containerColor = colors.bgChannel,
        title = { Text("Expandir para Grupo Direto", color = colors.textPrimary) },
        text = {
            Column(
                modifier = Modifier
                    .heightIn(max = 360.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    text = "Escolha amigos para adicionar junto com ${otherMember?.label ?: "esta conversa"}:",
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.textSecondary,
                )
                OutlinedTextField(
                    value = groupName,
                    onValueChange = { groupName = it },
                    label = { Text("Nome do Grupo Direto (opcional)") },
                    singleLine = true,
                    enabled = !isBusy,
                    modifier = Modifier.fillMaxWidth(),
                )
                val err = errorMsg
                if (!err.isNullOrBlank()) {
                    Text(err, color = colors.accentPeach, style = MaterialTheme.typography.bodySmall)
                }
                if (candidates.isEmpty()) {
                    Text("Nenhum outro amigo disponível para adicionar.", color = colors.textTertiary, style = MaterialTheme.typography.bodySmall)
                } else {
                    candidates.forEach { fr ->
                        val resolved = fr.resolvedUser
                        val checked = fr.targetUserId in selectedIds
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable(enabled = !isBusy) {
                                    selectedIds = if (checked) selectedIds - fr.targetUserId else selectedIds + fr.targetUserId
                                },
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Checkbox(
                                checked = checked,
                                enabled = !isBusy,
                                onCheckedChange = { c ->
                                    selectedIds = if (c) selectedIds + fr.targetUserId else selectedIds - fr.targetUserId
                                },
                            )
                            Text(resolved.label, color = colors.textPrimary)
                        }
                    }
                }
                AetherPrimaryButton(
                    text = if (isBusy) "Criando..." else "Criar Grupo Direto",
                    enabled = !isBusy && otherMember != null && selectedIds.isNotEmpty(),
                    onClick = {
                        val otherId = otherMember?.id ?: return@AetherPrimaryButton
                        scope.launch {
                            isBusy = true
                            errorMsg = null
                            runCatching {
                                val created = restClient.createGroupDm(
                                    instanceUrl = instanceUrl,
                                    token = jwtToken,
                                    userIds = listOf(otherId) + selectedIds.toList(),
                                    name = groupName,
                                    fromDmChannelId = dm.id,
                                )
                                wsClient.addOrUpdateDmChannel(created)
                                created
                            }.onSuccess { created ->
                                onCreated(created)
                            }.onFailure { e ->
                                errorMsg = e.message ?: "Erro ao expandir conversa."
                            }
                            isBusy = false
                        }
                    },
                )
            }
        },
        confirmButton = {
            TextButton(enabled = !isBusy, onClick = onDismiss) {
                Text("Cancelar", color = colors.textSecondary)
            }
        },
    )
}
