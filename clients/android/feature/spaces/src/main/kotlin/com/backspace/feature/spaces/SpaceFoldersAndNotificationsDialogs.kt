package com.backspace.feature.spaces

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
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowDownward
import androidx.compose.material.icons.filled.ArrowUpward
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Folder
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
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
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.backspace.core.designsystem.AetherPrimaryButton
import com.backspace.core.designsystem.AetherSurfaceCard
import com.backspace.core.designsystem.AetherTheme
import com.backspace.core.model.NotificationSetting
import com.backspace.core.model.Space
import com.backspace.core.model.SpaceFolder
import com.backspace.core.model.SpaceLayoutFolderInput
import com.backspace.core.model.SpaceLayoutItem
import com.backspace.core.network.BackspaceRestClient
import com.backspace.core.network.BackspaceWebSocketClient
import java.util.UUID
import kotlinx.coroutines.launch

internal val FOLDER_COLOR_PRESETS: List<Pair<String?, String>> = listOf(
    null to "Padrão",
    "#7C6CF6" to "Roxo",
    "#10B981" to "Verde",
    "#3B82F6" to "Azul",
    "#F59E0B" to "Âmbar",
    "#EF4444" to "Vermelho",
    "#EC4899" to "Rosa",
    "#14B8A6" to "Turquesa",
)

internal fun parseFolderColor(hex: String?, fallback: Color): Color {
    val clean = hex?.trim()?.takeIf { it.isNotBlank() } ?: return fallback
    return runCatching { Color(android.graphics.Color.parseColor(clean)) }.getOrDefault(fallback)
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun SpaceFoldersManagerDialog(
    instanceUrl: String,
    token: String,
    spaces: List<Space>,
    layout: List<SpaceLayoutItem>,
    folders: List<SpaceFolder>,
    restClient: BackspaceRestClient,
    wsClient: BackspaceWebSocketClient,
    onDismiss: () -> Unit,
) {
    val colors = AetherTheme.colors
    val scope = rememberCoroutineScope()
    val spaceById = remember(spaces) { spaces.associateBy { it.id } }

    // Constrói lista editável inicial preservando layout existente + grupos novos fora dele
    val itemsState = remember(spaces, layout, folders) {
        val list = mutableStateListOf<SpaceLayoutItem>()
        val validSpaceIds = spaces.map { it.id }.toSet()
        val validFolderIds = folders.map { it.id }.toSet()
        val coveredSpaces = mutableSetOf<String>()
        val coveredFolders = mutableSetOf<String>()

        layout.forEach { item ->
            if (item.t == "f" && item.id in validFolderIds && coveredFolders.add(item.id)) {
                val f = folders.firstOrNull { it.id == item.id }
                val memberIds = f?.spaceIds.orEmpty().filter { it in validSpaceIds }
                if (memberIds.isNotEmpty()) {
                    list.add(item)
                    coveredSpaces.addAll(memberIds)
                }
            } else if (item.t == "s" && item.id in validSpaceIds && coveredSpaces.add(item.id)) {
                list.add(item)
            }
        }
        folders.sortedBy { it.position }.forEach { folder ->
            if (folder.id !in coveredFolders) {
                val memberIds = folder.spaceIds.filter { it in validSpaceIds }
                if (memberIds.isNotEmpty()) {
                    list.add(SpaceLayoutItem(t = "f", id = folder.id))
                    coveredFolders.add(folder.id)
                    coveredSpaces.addAll(memberIds)
                }
            }
        }
        spaces.forEach { sp ->
            if (sp.id !in coveredSpaces) {
                list.add(SpaceLayoutItem(t = "s", id = sp.id))
            }
        }
        list
    }

    val folderMap = remember(folders, spaces) {
        val validSpaceIds = spaces.map { it.id }.toSet()
        val map = mutableStateMapOf<String, SpaceFolder>()
        folders.forEach { f ->
            map[f.id] = f.copy(spaceIds = f.spaceIds.filter { it in validSpaceIds })
        }
        map
    }

    var editingFolderId by remember { mutableStateOf<String?>(null) }
    var showCreateFolder by remember { mutableStateOf(false) }
    var newFolderName by remember { mutableStateOf("") }
    var newFolderColor by remember { mutableStateOf<String?>(null) }
    val newFolderSpaceIds = remember { mutableStateMapOf<String, Boolean>() }

    var isSaving by remember { mutableStateOf(false) }
    var feedbackError by remember { mutableStateOf<String?>(null) }

    fun saveAll() {
        scope.launch {
            isSaving = true
            feedbackError = null
            val folderInputs = mutableMapOf<String, SpaceLayoutFolderInput>()
            val cleanedItems = itemsState.filter { item ->
                if (item.t == "f") {
                    val folder = folderMap[item.id]
                    folder != null && folder.spaceIds.isNotEmpty()
                } else {
                    spaceById.containsKey(item.id)
                }
            }
            cleanedItems.forEach { item ->
                if (item.t == "f") {
                    val f = folderMap[item.id]
                    if (f != null && f.spaceIds.isNotEmpty()) {
                        folderInputs[item.id] = SpaceLayoutFolderInput(
                            name = f.name?.trim()?.ifBlank { null },
                            color = f.color,
                            spaceIds = f.spaceIds,
                        )
                    }
                }
            }
            val nowTs = System.currentTimeMillis()
            runCatching {
                restClient.saveSpaceLayout(
                    instanceUrl = instanceUrl,
                    token = token,
                    items = cleanedItems,
                    folders = folderInputs,
                    updatedAt = nowTs,
                )
            }.onSuccess {
                val updatedFolders = cleanedItems
                    .filter { it.t == "f" }
                    .mapIndexedNotNull { idx, item ->
                        folderMap[item.id]?.copy(position = idx)
                    }
                wsClient.updateSpaceLayoutLocal(cleanedItems, updatedFolders)
                onDismiss()
            }.onFailure { err ->
                feedbackError = err.message ?: "Não foi possível salvar a organização."
            }
            isSaving = false
        }
    }

    val activeEditingFolder = editingFolderId?.let { folderMap[it] }
    if (activeEditingFolder != null) {
        var fName by remember(activeEditingFolder.id) { mutableStateOf(activeEditingFolder.name.orEmpty()) }
        var fColor by remember(activeEditingFolder.id) { mutableStateOf(activeEditingFolder.color) }
        val selectedMap = remember(activeEditingFolder.id) {
            mutableStateMapOf<String, Boolean>().apply {
                activeEditingFolder.spaceIds.forEach { put(it, true) }
            }
        }
        AlertDialog(
            onDismissRequest = { editingFolderId = null },
            containerColor = colors.bgChannel,
            title = { Text("Editar pasta", color = colors.textPrimary) },
            text = {
                Column(
                    modifier = Modifier.verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    OutlinedTextField(
                        value = fName,
                        onValueChange = { fName = it },
                        label = { Text("Nome da pasta") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Text("Cor da pasta", style = MaterialTheme.typography.labelMedium, color = colors.textSecondary)
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        FOLDER_COLOR_PRESETS.forEach { (hex, _) ->
                            val swatch = parseFolderColor(hex, colors.accentPrimary)
                            val selected = fColor == hex
                            Box(
                                modifier = Modifier
                                    .size(30.dp)
                                    .clip(CircleShape)
                                    .background(swatch)
                                    .clickable { fColor = hex },
                                contentAlignment = Alignment.Center,
                            ) {
                                if (selected) {
                                    Icon(
                                        imageVector = Icons.Default.Check,
                                        contentDescription = null,
                                        tint = Color.White,
                                        modifier = Modifier.size(16.dp),
                                    )
                                }
                            }
                        }
                    }
                    Text("Grupos na pasta", style = MaterialTheme.typography.labelMedium, color = colors.textSecondary)
                    spaces.forEach { sp ->
                        val checked = selectedMap[sp.id] == true
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable { selectedMap[sp.id] = !checked },
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Checkbox(
                                checked = checked,
                                onCheckedChange = { selectedMap[sp.id] = it },
                            )
                            Text(
                                text = sp.name,
                                color = colors.textPrimary,
                                style = MaterialTheme.typography.bodyMedium,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        val chosenIds = spaces.map { it.id }.filter { selectedMap[it] == true }
                        val prevIds = activeEditingFolder.spaceIds
                        // Remove grupos escolhidos de outras pastas ou da raiz
                        chosenIds.forEach { sid ->
                            itemsState.removeAll { it.t == "s" && it.id == sid }
                            folderMap.keys.toList().forEach { fid ->
                                if (fid != activeEditingFolder.id) {
                                    val other = folderMap[fid]
                                    if (other != null && sid in other.spaceIds) {
                                        val rem = other.spaceIds.filterNot { it == sid }
                                        if (rem.isEmpty()) {
                                            folderMap.remove(fid)
                                            itemsState.removeAll { it.t == "f" && it.id == fid }
                                        } else {
                                            folderMap[fid] = other.copy(spaceIds = rem)
                                        }
                                    }
                                }
                            }
                        }
                        // Grupos removidos desta pasta voltam para a raiz
                        prevIds.filter { it !in chosenIds }.forEach { removedId ->
                            if (itemsState.none { it.t == "s" && it.id == removedId }) {
                                itemsState.add(SpaceLayoutItem(t = "s", id = removedId))
                            }
                        }
                        if (chosenIds.isEmpty()) {
                            folderMap.remove(activeEditingFolder.id)
                            itemsState.removeAll { it.t == "f" && it.id == activeEditingFolder.id }
                        } else {
                            folderMap[activeEditingFolder.id] = activeEditingFolder.copy(
                                name = fName.trim().ifBlank { null },
                                color = fColor,
                                spaceIds = chosenIds,
                            )
                        }
                        editingFolderId = null
                    },
                ) {
                    Text("Aplicar", color = colors.accentPrimary)
                }
            },
            dismissButton = {
                TextButton(onClick = { editingFolderId = null }) {
                    Text("Cancelar", color = colors.textSecondary)
                }
            },
        )
    }

    if (showCreateFolder) {
        AlertDialog(
            onDismissRequest = { showCreateFolder = false },
            containerColor = colors.bgChannel,
            title = { Text("Nova pasta de Grupos", color = colors.textPrimary) },
            text = {
                Column(
                    modifier = Modifier.verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    OutlinedTextField(
                        value = newFolderName,
                        onValueChange = { newFolderName = it },
                        label = { Text("Nome da pasta") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Text("Cor", style = MaterialTheme.typography.labelMedium, color = colors.textSecondary)
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        FOLDER_COLOR_PRESETS.forEach { (hex, _) ->
                            val swatch = parseFolderColor(hex, colors.accentPrimary)
                            val selected = newFolderColor == hex
                            Box(
                                modifier = Modifier
                                    .size(30.dp)
                                    .clip(CircleShape)
                                    .background(swatch)
                                    .clickable { newFolderColor = hex },
                                contentAlignment = Alignment.Center,
                            ) {
                                if (selected) {
                                    Icon(
                                        imageVector = Icons.Default.Check,
                                        contentDescription = null,
                                        tint = Color.White,
                                        modifier = Modifier.size(16.dp),
                                    )
                                }
                            }
                        }
                    }
                    Text("Escolha os Grupos:", style = MaterialTheme.typography.labelMedium, color = colors.textSecondary)
                    spaces.forEach { sp ->
                        val checked = newFolderSpaceIds[sp.id] == true
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable { newFolderSpaceIds[sp.id] = !checked },
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Checkbox(
                                checked = checked,
                                onCheckedChange = { newFolderSpaceIds[sp.id] = it },
                            )
                            Text(
                                text = sp.name,
                                color = colors.textPrimary,
                                style = MaterialTheme.typography.bodyMedium,
                            )
                        }
                    }
                }
            },
            confirmButton = {
                val chosen = spaces.map { it.id }.filter { newFolderSpaceIds[it] == true }
                TextButton(
                    enabled = chosen.isNotEmpty(),
                    onClick = {
                        val newId = UUID.randomUUID().toString()
                        chosen.forEach { sid ->
                            itemsState.removeAll { it.t == "s" && it.id == sid }
                            folderMap.keys.toList().forEach { fid ->
                                val other = folderMap[fid]
                                if (other != null && sid in other.spaceIds) {
                                    val rem = other.spaceIds.filterNot { it == sid }
                                    if (rem.isEmpty()) {
                                        folderMap.remove(fid)
                                        itemsState.removeAll { it.t == "f" && it.id == fid }
                                    } else {
                                        folderMap[fid] = other.copy(spaceIds = rem)
                                    }
                                }
                            }
                        }
                        folderMap[newId] = SpaceFolder(
                            id = newId,
                            name = newFolderName.trim().ifBlank { null },
                            color = newFolderColor,
                            position = 0,
                            spaceIds = chosen,
                        )
                        itemsState.add(0, SpaceLayoutItem(t = "f", id = newId))
                        newFolderName = ""
                        newFolderColor = null
                        newFolderSpaceIds.clear()
                        showCreateFolder = false
                    },
                ) {
                    Text("Criar pasta", color = colors.accentPrimary)
                }
            },
            dismissButton = {
                TextButton(onClick = { showCreateFolder = false }) {
                    Text("Cancelar", color = colors.textSecondary)
                }
            },
        )
    }

    AlertDialog(
        onDismissRequest = { if (!isSaving) onDismiss() },
        containerColor = colors.bgChannel,
        title = { Text("Pastas e Ordem dos Grupos", color = colors.textPrimary) },
        text = {
            Column(
                modifier = Modifier
                    .heightIn(max = 430.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                if (!feedbackError.isNullOrBlank()) {
                    Text(
                        text = feedbackError!!,
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.accentPeach,
                    )
                }
                OutlinedButton(
                    enabled = !isSaving && spaces.isNotEmpty(),
                    onClick = { showCreateFolder = true },
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text("+ Nova pasta", color = colors.accentPrimary)
                }

                itemsState.forEachIndexed { idx, item ->
                    if (item.t == "f") {
                        val folder = folderMap[item.id]
                        if (folder != null) {
                            val fColor = parseFolderColor(folder.color, colors.accentPrimary)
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
                                            .clickable { editingFolderId = folder.id },
                                    ) {
                                        Icon(
                                            imageVector = Icons.Default.Folder,
                                            contentDescription = null,
                                            tint = fColor,
                                            modifier = Modifier.size(20.dp),
                                        )
                                        Spacer(Modifier.width(8.dp))
                                        Column {
                                            Text(
                                                text = folder.name?.takeIf { it.isNotBlank() } ?: "Pasta",
                                                color = colors.textPrimary,
                                                style = MaterialTheme.typography.titleSmall,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis,
                                            )
                                            val names = folder.spaceIds.mapNotNull { spaceById[it]?.name }
                                            Text(
                                                text = names.joinToString(", ").ifBlank { "${folder.spaceIds.size} grupos" },
                                                color = colors.textSecondary,
                                                style = MaterialTheme.typography.labelSmall,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis,
                                            )
                                        }
                                    }
                                    Row {
                                        IconButton(
                                            enabled = idx > 0 && !isSaving,
                                            onClick = {
                                                val moved = itemsState.removeAt(idx)
                                                itemsState.add(idx - 1, moved)
                                            },
                                        ) {
                                            Icon(Icons.Default.ArrowUpward, contentDescription = "Subir", tint = colors.textSecondary, modifier = Modifier.size(18.dp))
                                        }
                                        IconButton(
                                            enabled = idx < itemsState.lastIndex && !isSaving,
                                            onClick = {
                                                val moved = itemsState.removeAt(idx)
                                                itemsState.add(idx + 1, moved)
                                            },
                                        ) {
                                            Icon(Icons.Default.ArrowDownward, contentDescription = "Descer", tint = colors.textSecondary, modifier = Modifier.size(18.dp))
                                        }
                                        IconButton(
                                            enabled = !isSaving,
                                            onClick = {
                                                // Desagrupar: devolve grupos da pasta na mesma posição
                                                val memberItems = folder.spaceIds.map { SpaceLayoutItem(t = "s", id = it) }
                                                folderMap.remove(folder.id)
                                                itemsState.removeAt(idx)
                                                itemsState.addAll(idx, memberItems)
                                            },
                                        ) {
                                            Icon(Icons.Default.Delete, contentDescription = "Desagrupar", tint = colors.accentPeach, modifier = Modifier.size(18.dp))
                                        }
                                    }
                                }
                            }
                        }
                    } else {
                        val sp = spaceById[item.id]
                        if (sp != null) {
                            AetherSurfaceCard {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                ) {
                                    Text(
                                        text = sp.name,
                                        color = colors.textPrimary,
                                        style = MaterialTheme.typography.bodyMedium,
                                        modifier = Modifier.weight(1f),
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                    Row {
                                        IconButton(
                                            enabled = idx > 0 && !isSaving,
                                            onClick = {
                                                val moved = itemsState.removeAt(idx)
                                                itemsState.add(idx - 1, moved)
                                            },
                                        ) {
                                            Icon(Icons.Default.ArrowUpward, contentDescription = "Subir", tint = colors.textSecondary, modifier = Modifier.size(18.dp))
                                        }
                                        IconButton(
                                            enabled = idx < itemsState.lastIndex && !isSaving,
                                            onClick = {
                                                val moved = itemsState.removeAt(idx)
                                                itemsState.add(idx + 1, moved)
                                            },
                                        ) {
                                            Icon(Icons.Default.ArrowDownward, contentDescription = "Descer", tint = colors.textSecondary, modifier = Modifier.size(18.dp))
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
            TextButton(
                enabled = !isSaving,
                onClick = { saveAll() },
            ) {
                Text(if (isSaving) "Salvando..." else "Salvar", color = colors.accentPrimary)
            }
        },
        dismissButton = {
            TextButton(
                enabled = !isSaving,
                onClick = onDismiss,
            ) {
                Text("Cancelar", color = colors.textSecondary)
            }
        },
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun NotificationSettingsDialog(
    instanceUrl: String,
    token: String,
    title: String,
    spaceId: String,
    categoryId: String? = null,
    channelId: String? = null,
    currentSetting: NotificationSetting?,
    restClient: BackspaceRestClient,
    wsClient: BackspaceWebSocketClient,
    onDismiss: () -> Unit,
) {
    val colors = AetherTheme.colors
    val scope = rememberCoroutineScope()
    val isSpaceLevel = categoryId == null && channelId == null

    var chosenLevel by remember(currentSetting) { mutableStateOf(currentSetting?.level) }
    var chosenMute by remember(currentSetting) {
        mutableStateOf(
            when {
                currentSetting?.isCurrentlyMuted() != true -> "active"
                currentSetting.mutedUntil == null -> "indefinite"
                else -> "keep"
            },
        )
    }
    var suppressEveryone by remember(currentSetting) { mutableStateOf(currentSetting?.suppressEveryone ?: false) }
    var suppressRoles by remember(currentSetting) { mutableStateOf(currentSetting?.suppressRoles ?: false) }
    var suppressDirect by remember(currentSetting) { mutableStateOf(currentSetting?.suppressDirect ?: false) }

    var isSaving by remember { mutableStateOf(false) }
    var errorMsg by remember { mutableStateOf<String?>(null) }

    val levelOptions = remember(isSpaceLevel) {
        buildList {
            if (!isSpaceLevel) add(null to "Herdar")
            add("all" to "Todas")
            add("mentions" to "Apenas menções")
            add("nothing" to "Nenhuma")
        }
    }

    val muteOptions = listOf(
        "active" to "Ativo",
        "1h" to "1 hora",
        "8h" to "8 horas",
        "24h" to "24 horas",
        "indefinite" to "Indefinido",
    )

    AlertDialog(
        onDismissRequest = { if (!isSaving) onDismiss() },
        containerColor = colors.bgChannel,
        title = {
            Text(
                text = "Notificações · $title",
                color = colors.textPrimary,
                style = MaterialTheme.typography.titleMedium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        },
        text = {
            Column(
                modifier = Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                val errTxt = errorMsg
                if (!errTxt.isNullOrBlank()) {
                    Text(errTxt, color = colors.accentPeach, style = MaterialTheme.typography.bodySmall)
                }

                Text(
                    text = "Nível de notificação",
                    style = MaterialTheme.typography.labelLarge,
                    color = colors.textPrimary,
                )
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    levelOptions.forEach { (lvl, label) ->
                        FilterChip(
                            selected = chosenLevel == lvl,
                            onClick = { chosenLevel = lvl },
                            label = { Text(label) },
                        )
                    }
                }

                HorizontalDivider(color = colors.borderSoft)

                Text(
                    text = "Silenciar alertas",
                    style = MaterialTheme.typography.labelLarge,
                    color = colors.textPrimary,
                )
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    muteOptions.forEach { (key, label) ->
                        FilterChip(
                            selected = chosenMute == key,
                            onClick = { chosenMute = key },
                            label = { Text(label) },
                        )
                    }
                }

                if (isSpaceLevel) {
                    HorizontalDivider(color = colors.borderSoft)
                    Text(
                        text = "Supressão de menções",
                        style = MaterialTheme.typography.labelLarge,
                        color = colors.textPrimary,
                    )
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text("Suprimir @everyone / @here", color = colors.textSecondary, style = MaterialTheme.typography.bodySmall)
                        Switch(checked = suppressEveryone, onCheckedChange = { suppressEveryone = it })
                    }
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text("Suprimir menções de cargos", color = colors.textSecondary, style = MaterialTheme.typography.bodySmall)
                        Switch(checked = suppressRoles, onCheckedChange = { suppressRoles = it })
                    }
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text("Suprimir menções diretas (@você)", color = colors.textSecondary, style = MaterialTheme.typography.bodySmall)
                        Switch(checked = suppressDirect, onCheckedChange = { suppressDirect = it })
                    }
                }
            }
        },
        confirmButton = {
            TextButton(
                enabled = !isSaving,
                onClick = {
                    scope.launch {
                        isSaving = true
                        errorMsg = null
                        val includeMute = chosenMute != "keep"
                        val muteParam = if (chosenMute == "active") null else chosenMute
                        runCatching {
                            when {
                                channelId != null -> restClient.updateChannelNotificationSettings(
                                    instanceUrl = instanceUrl,
                                    token = token,
                                    channelId = channelId,
                                    level = chosenLevel,
                                    includeLevel = true,
                                    mute = muteParam,
                                    includeMute = includeMute,
                                )
                                categoryId != null -> restClient.updateCategoryNotificationSettings(
                                    instanceUrl = instanceUrl,
                                    token = token,
                                    categoryId = categoryId,
                                    level = chosenLevel,
                                    includeLevel = true,
                                    mute = muteParam,
                                    includeMute = includeMute,
                                )
                                else -> restClient.updateSpaceNotificationSettings(
                                    instanceUrl = instanceUrl,
                                    token = token,
                                    spaceId = spaceId,
                                    level = chosenLevel,
                                    includeLevel = true,
                                    mute = muteParam,
                                    includeMute = includeMute,
                                    suppressEveryone = suppressEveryone,
                                    suppressRoles = suppressRoles,
                                    suppressDirect = suppressDirect,
                                )
                            }
                        }.onSuccess { updated ->
                            wsClient.upsertNotificationSettingLocal(updated)
                            onDismiss()
                        }.onFailure { err ->
                            errorMsg = err.message ?: "Erro ao salvar preferências."
                        }
                        isSaving = false
                    }
                },
            ) {
                Text(if (isSaving) "Salvando..." else "Salvar", color = colors.accentPrimary)
            }
        },
        dismissButton = {
            TextButton(
                enabled = !isSaving,
                onClick = onDismiss,
            ) {
                Text("Cancelar", color = colors.textSecondary)
            }
        },
    )
}
