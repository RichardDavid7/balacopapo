package com.backspace.feature.settings

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.OpenInNew
import androidx.compose.material.icons.filled.AddLink
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.DeleteOutline
import androidx.compose.material.icons.filled.Hub
import androidx.compose.material.icons.filled.Key
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.backspace.core.designsystem.AetherPrimaryButton
import com.backspace.core.designsystem.AetherSurfaceCard
import com.backspace.core.designsystem.AetherThemePresetStore
import com.backspace.core.designsystem.LocalAetherColors
import com.backspace.core.model.FederationCredentialResponse
import com.backspace.core.model.InstanceInfo
import com.backspace.core.model.User
import com.backspace.core.model.UserFederationRegistryEntry
import com.backspace.core.network.BackspaceRestClient
import com.backspace.core.network.BackspaceWebSocketClient
import com.backspace.core.network.WsConnectionState
import com.backspace.core.voice.BackspaceVoiceEngine
import com.backspace.core.voice.VoiceConnectionStatus
import java.net.URI
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlinx.coroutines.launch

private enum class FederationFilter(val label: String) {
    ALL("Todas"),
    CONNECTED("Conectadas"),
    ERROR("Com erro"),
}

private enum class FederationDeleteMode(
    val wireValue: String,
    val title: String,
    val description: String,
) {
    LEAVE(
        wireValue = "leave",
        title = "Apenas sair",
        description = "Remove esta conexão da sua lista local e mantém sua conta intacta na instância remota.",
    ),
    SOFT(
        wireValue = "soft",
        title = "Desativar (exclusão suave)",
        description = "Solicita via federação a desativação da conta remota e revoga a credencial vinculada.",
    ),
    FULL(
        wireValue = "full",
        title = "Apagar tudo (exclusão completa)",
        description = "Solicita via federação a remoção definitiva da sua identidade e dados na instância remota.",
    ),
}

private fun normalizeRemoteOriginInput(raw: String): String? {
    val trimmed = raw.trim()
    if (trimmed.isEmpty()) return null
    val withScheme = if (trimmed.startsWith("http://", ignoreCase = true) ||
        trimmed.startsWith("https://", ignoreCase = true)
    ) {
        trimmed
    } else {
        "https://$trimmed"
    }
    return runCatching {
        val uri = URI(withScheme)
        val scheme = uri.scheme?.lowercase(Locale.US) ?: return null
        if (scheme != "http" && scheme != "https") return null
        val host = uri.host?.lowercase(Locale.US)?.takeIf { it.isNotBlank() } ?: return null
        val portPart = if (uri.port != -1 &&
            !((scheme == "https" && uri.port == 443) || (scheme == "http" && uri.port == 80))
        ) {
            ":${uri.port}"
        } else {
            ""
        }
        "$scheme://$host$portPart"
    }.getOrNull()
}

private fun extractHostDisplay(origin: String): String = runCatching {
    URI(origin).host?.takeIf { it.isNotBlank() } ?: origin
}.getOrDefault(origin)

private fun isFederationEntryError(entry: UserFederationRegistryEntry): Boolean {
    val errText = entry.errorMessage
    return entry.status == "unreachable" ||
        entry.status == "auth_expired" ||
        !errText.isNullOrBlank()
}

private fun formatEpochDateTime(epochMs: Long?): String {
    if (epochMs == null || epochMs <= 0L) return "—"
    return runCatching {
        SimpleDateFormat("dd/MM/yyyy HH:mm", Locale.getDefault()).format(Date(epochMs))
    }.getOrDefault("—")
}

private fun translateDeleteError(code: String?): String = when (code) {
    "no_active_peer" -> "A instância remota não está com pareamento federado ativo."
    "owns_spaces" -> "Você ainda é proprietário de Grupos nesta instância remota."
    "timeout" -> "Tempo limite esgotado ao contatar a instância remota."
    "unreachable" -> "Instância remota inacessível no momento."
    null, "" -> "Falha ao remover identidade remota."
    else -> code
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun FederatedConnectionsSubScreen(
    instanceUrl: String,
    token: String,
    currentUser: User?,
    restClient: BackspaceRestClient,
) {
    val colors = LocalAetherColors.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    val homeInstanceRaw = currentUser?.homeInstance
    val homeInstance = if (!homeInstanceRaw.isNullOrBlank()) homeInstanceRaw else instanceUrl
    val currentUsername = currentUser?.username.orEmpty()
    val isHomeOrphaned = currentUser?.federationHomeOrphaned == true
    val detachedHome = currentUser?.detachedHomeInstance

    var entries by remember { mutableStateOf<List<UserFederationRegistryEntry>>(emptyList()) }
    var registryUpdatedAt by remember { mutableLongStateOf(0L) }
    var isLoading by remember { mutableStateOf(true) }
    var isSubmitting by remember { mutableStateOf(false) }
    var selectedFilter by remember { mutableStateOf(FederationFilter.ALL) }
    var feedback by remember { mutableStateOf<Pair<String, Boolean>?>(null) }

    var newOriginInput by remember { mutableStateOf("") }
    var newLabelInput by remember { mutableStateOf("") }

    var credentialModal by remember { mutableStateOf<FederationCredentialResponse?>(null) }
    var revealSecret by remember { mutableStateOf(false) }

    var deleteTarget by remember { mutableStateOf<UserFederationRegistryEntry?>(null) }
    var selectedDeleteMode by remember { mutableStateOf(FederationDeleteMode.LEAVE) }

    fun loadRegistry() {
        scope.launch {
            isLoading = true
            runCatching {
                restClient.getMyFederationRegistry(instanceUrl = instanceUrl, token = token)
            }.onSuccess { response ->
                entries = response.registry.sortedByDescending { it.addedAt }
                registryUpdatedAt = response.updatedAt
            }.onFailure { err ->
                feedback = (err.message ?: "Não foi possível carregar conexões federadas.") to false
            }
            isLoading = false
        }
    }

    LaunchedEffect(instanceUrl, token) {
        loadRegistry()
    }

    val connectedCount = remember(entries) { entries.count { it.status == "connected" } }
    val errorCount = remember(entries) { entries.count { isFederationEntryError(it) } }
    val filteredEntries = remember(entries, selectedFilter) {
        when (selectedFilter) {
            FederationFilter.ALL -> entries
            FederationFilter.CONNECTED -> entries.filter { it.status == "connected" }
            FederationFilter.ERROR -> entries.filter { isFederationEntryError(it) }
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.bgBase)
            .verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        // ── Card 1: Instância Home Atual ──
        AetherSurfaceCard {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = "Instância Home Atual",
                        style = MaterialTheme.typography.titleMedium,
                        color = colors.textPrimary,
                    )
                    Spacer(Modifier.height(4.dp))
                    Text(
                        text = homeInstance,
                        style = MaterialTheme.typography.bodyMedium,
                        color = colors.accentSky,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    if (currentUsername.isNotBlank()) {
                        Spacer(Modifier.height(2.dp))
                        Text(
                            text = "Identidade principal: @$currentUsername",
                            style = MaterialTheme.typography.bodySmall,
                            color = colors.textSecondary,
                        )
                    }
                }
                IconButton(
                    enabled = !isLoading && !isSubmitting,
                    onClick = { loadRegistry() },
                ) {
                    Icon(
                        imageVector = Icons.Default.Refresh,
                        contentDescription = "Atualizar conexões federadas",
                        tint = colors.accentSky,
                    )
                }
            }

            if (isHomeOrphaned) {
                Spacer(Modifier.height(8.dp))
                Text(
                    text = "Atenção: sua instância de origem (${detachedHome ?: "desconhecida"}) está desconectada. Use a seção Conta para reconectar com um token.",
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.accentAmber,
                )
            }
        }

        // ── Card 2: Adicionar Instância Remota + Credencial ──
        AetherSurfaceCard {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Icon(
                    imageVector = Icons.Default.AddLink,
                    contentDescription = null,
                    tint = colors.accentPrimary,
                    modifier = Modifier.size(20.dp),
                )
                Text(
                    text = "Adicionar Instância Remota",
                    style = MaterialTheme.typography.titleMedium,
                    color = colors.textPrimary,
                )
            }
            Spacer(Modifier.height(4.dp))
            Text(
                text = "Informe a URL de outra instância Balacopapo para gerar sua credencial federada e registrar a conexão.",
                style = MaterialTheme.typography.bodySmall,
                color = colors.textSecondary,
            )
            Spacer(Modifier.height(10.dp))

            OutlinedTextField(
                value = newOriginInput,
                onValueChange = { newOriginInput = it },
                label = { Text("URL da instância remota") },
                placeholder = { Text("https://instancia.exemplo.com") },
                singleLine = true,
                enabled = !isSubmitting,
                modifier = Modifier.fillMaxWidth(),
            )
            Spacer(Modifier.height(8.dp))
            OutlinedTextField(
                value = newLabelInput,
                onValueChange = { newLabelInput = it },
                label = { Text("Nome / apelido (opcional)") },
                placeholder = { Text("Ex.: Comunidade Amigos") },
                singleLine = true,
                enabled = !isSubmitting,
                modifier = Modifier.fillMaxWidth(),
            )
            Spacer(Modifier.height(10.dp))

            AetherPrimaryButton(
                text = if (isSubmitting) "Processando..." else "Adicionar e Gerar Credencial",
                enabled = !isSubmitting && newOriginInput.isNotBlank(),
                onClick = {
                    val normalizedOrigin = normalizeRemoteOriginInput(newOriginInput)
                    if (normalizedOrigin == null) {
                        feedback = "Informe uma URL válida (ex.: https://instancia.exemplo.com)." to false
                        return@AetherPrimaryButton
                    }
                    val normalizedLocal = normalizeRemoteOriginInput(instanceUrl)
                    if (normalizedLocal != null && normalizedOrigin.equals(normalizedLocal, ignoreCase = true)) {
                        feedback = "Você não pode gerar credencial federada para a própria instância atual." to false
                        return@AetherPrimaryButton
                    }

                    scope.launch {
                        isSubmitting = true
                        feedback = null
                        runCatching {
                            val cred = restClient.requestFederationCredential(
                                instanceUrl = instanceUrl,
                                token = token,
                                origin = normalizedOrigin,
                                markProvisioned = false,
                            )
                            val targetOrigin = cred.origin.ifBlank { normalizedOrigin }
                            val now = System.currentTimeMillis()
                            val label = newLabelInput.trim().ifBlank { extractHostDisplay(targetOrigin) }
                            val existing = entries.firstOrNull { it.origin.equals(targetOrigin, ignoreCase = true) }
                            val nextEntry = if (existing != null) {
                                existing.copy(
                                    label = if (newLabelInput.isNotBlank()) label else existing.label.ifBlank { label },
                                    status = if (cred.provisioned) "connected" else existing.status,
                                    lastConnectedAt = if (cred.provisioned) now else existing.lastConnectedAt,
                                    errorMessage = null,
                                )
                            } else {
                                UserFederationRegistryEntry(
                                    origin = targetOrigin,
                                    label = label,
                                    username = currentUsername,
                                    remoteUserId = "",
                                    status = if (cred.provisioned) "connected" else "disconnected",
                                    addedAt = now,
                                    lastConnectedAt = if (cred.provisioned) now else null,
                                    disconnectedAt = null,
                                    errorMessage = null,
                                )
                            }
                            val nextList = entries.filterNot { it.origin.equals(targetOrigin, ignoreCase = true) } + nextEntry
                            val nextUpdatedAt = maxOf(now, registryUpdatedAt + 1L)
                            val putResp = restClient.putMyFederationRegistry(
                                instanceUrl = instanceUrl,
                                token = token,
                                registry = nextList,
                                updatedAt = nextUpdatedAt,
                            )
                            Triple(cred, nextList.sortedByDescending { it.addedAt }, putResp.updatedAt)
                        }.onSuccess { (cred, updatedList, updatedTs) ->
                            entries = updatedList
                            registryUpdatedAt = updatedTs
                            newOriginInput = ""
                            newLabelInput = ""
                            revealSecret = false
                            credentialModal = cred
                            feedback = "Instância adicionada e credencial federada pronta." to true
                        }.onFailure { err ->
                            feedback = (err.message ?: "Erro ao adicionar instância remota.") to false
                        }
                        isSubmitting = false
                    }
                },
            )
        }

        // ── Feedback Banner ──
        val currentFeedback = feedback
        if (currentFeedback != null) {
            Surface(
                shape = RoundedCornerShape(12.dp),
                color = if (currentFeedback.second) {
                    colors.accentMint.copy(alpha = 0.12f)
                } else {
                    colors.accentPeach.copy(alpha = 0.14f)
                },
                border = BorderStroke(
                    1.dp,
                    if (currentFeedback.second) colors.accentMint.copy(alpha = 0.4f) else colors.accentPeach.copy(alpha = 0.45f),
                ),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text(
                    text = currentFeedback.first,
                    style = MaterialTheme.typography.bodySmall,
                    color = if (currentFeedback.second) colors.accentMint else colors.accentPeach,
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                )
            }
        }

        // ── Card 3: Lista de Conexões Federadas + Filtros ──
        AetherSurfaceCard {
            Text(
                text = "Conexões Federadas (${entries.size})",
                style = MaterialTheme.typography.titleMedium,
                color = colors.textPrimary,
            )
            Spacer(Modifier.height(4.dp))
            Text(
                text = "$connectedCount conectadas · $errorCount com erro",
                style = MaterialTheme.typography.bodySmall,
                color = colors.textSecondary,
            )
            Spacer(Modifier.height(10.dp))

            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                FederationFilter.entries.forEach { filter ->
                    val countSuffix = when (filter) {
                        FederationFilter.ALL -> entries.size
                        FederationFilter.CONNECTED -> connectedCount
                        FederationFilter.ERROR -> errorCount
                    }
                    FilterChip(
                        selected = selectedFilter == filter,
                        onClick = { selectedFilter = filter },
                        label = { Text("${filter.label} ($countSuffix)") },
                    )
                }
            }

            Spacer(Modifier.height(12.dp))

            if (isLoading) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(vertical = 24.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    CircularProgressIndicator(
                        color = colors.accentPrimary,
                        modifier = Modifier.size(28.dp),
                    )
                }
            } else if (filteredEntries.isEmpty()) {
                Text(
                    text = if (entries.isEmpty()) {
                        "Nenhuma conexão federada registrada ainda. Adicione uma instância remota acima para começar."
                    } else {
                        "Nenhuma conexão encontrada para o filtro \"${selectedFilter.label}\"."
                    },
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.textTertiary,
                    modifier = Modifier.padding(vertical = 8.dp),
                )
            } else {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    filteredEntries.forEach { entry ->
                        FederatedEntryCard(
                            entry = entry,
                            busy = isSubmitting,
                            onReconnect = {
                                scope.launch {
                                    isSubmitting = true
                                    feedback = null
                                    runCatching {
                                        val cred = restClient.requestFederationCredential(
                                            instanceUrl = instanceUrl,
                                            token = token,
                                            origin = entry.origin,
                                            markProvisioned = true,
                                        )
                                        val now = System.currentTimeMillis()
                                        val updatedList = entries.map { item ->
                                            if (item.origin.equals(entry.origin, ignoreCase = true)) {
                                                item.copy(
                                                    status = "connected",
                                                    lastConnectedAt = now,
                                                    disconnectedAt = null,
                                                    errorMessage = null,
                                                )
                                            } else {
                                                item
                                            }
                                        }
                                        val nextUpdatedAt = maxOf(now, registryUpdatedAt + 1L)
                                        val putResp = restClient.putMyFederationRegistry(
                                            instanceUrl = instanceUrl,
                                            token = token,
                                            registry = updatedList,
                                            updatedAt = nextUpdatedAt,
                                        )
                                        Triple(cred, updatedList, putResp.updatedAt)
                                    }.onSuccess { (cred, updatedList, updatedTs) ->
                                        entries = updatedList
                                        registryUpdatedAt = updatedTs
                                        revealSecret = false
                                        credentialModal = cred
                                        feedback = "Conexão com ${entry.label.ifBlank { entry.origin }} reautenticada." to true
                                    }.onFailure { err ->
                                        feedback = (err.message ?: "Erro ao reconectar instância remota.") to false
                                    }
                                    isSubmitting = false
                                }
                            },
                            onViewCredential = {
                                scope.launch {
                                    isSubmitting = true
                                    feedback = null
                                    runCatching {
                                        restClient.requestFederationCredential(
                                            instanceUrl = instanceUrl,
                                            token = token,
                                            origin = entry.origin,
                                            markProvisioned = false,
                                        )
                                    }.onSuccess { cred ->
                                        revealSecret = false
                                        credentialModal = cred
                                    }.onFailure { err ->
                                        feedback = (err.message ?: "Erro ao obter credencial federada.") to false
                                    }
                                    isSubmitting = false
                                }
                            },
                            onRequestDelete = {
                                selectedDeleteMode = FederationDeleteMode.LEAVE
                                deleteTarget = entry
                            },
                        )
                    }
                }
            }
        }

        Spacer(Modifier.height(16.dp))
    }

    // ── Modal: Credencial Federada Gerada ──
    val activeCred = credentialModal
    if (activeCred != null) {
        AlertDialog(
            onDismissRequest = { credentialModal = null },
            containerColor = colors.bgChannel,
            title = {
                Text(
                    text = "Credencial Federada",
                    color = colors.textPrimary,
                )
            },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        text = "Instância: ${activeCred.origin}",
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.accentSky,
                    )
                    Text(
                        text = if (activeCred.provisioned) {
                            "Status da credencial: Provisionada"
                        } else {
                            "Status da credencial: Pronta para provisionamento"
                        },
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.textSecondary,
                    )
                    Surface(
                        shape = RoundedCornerShape(10.dp),
                        color = colors.bgBase,
                        border = BorderStroke(1.dp, colors.borderSoft),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 10.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                text = if (revealSecret) activeCred.secret else "••••••••••••••••••••••••••••",
                                style = MaterialTheme.typography.bodySmall,
                                fontFamily = FontFamily.Monospace,
                                color = colors.textPrimary,
                                modifier = Modifier.weight(1f),
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis,
                            )
                            IconButton(onClick = { revealSecret = !revealSecret }) {
                                Icon(
                                    imageVector = if (revealSecret) Icons.Default.VisibilityOff else Icons.Default.Visibility,
                                    contentDescription = if (revealSecret) "Ocultar segredo" else "Mostrar segredo",
                                    tint = colors.textSecondary,
                                )
                            }
                            IconButton(
                                onClick = {
                                    runCatching {
                                        val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                                        clipboard?.setPrimaryClip(
                                            ClipData.newPlainText("Balacopapo Federation Secret", activeCred.secret),
                                        )
                                    }
                                    feedback = "Credencial copiada para a área de transferência." to true
                                },
                            ) {
                                Icon(
                                    imageVector = Icons.Default.ContentCopy,
                                    contentDescription = "Copiar credencial",
                                    tint = colors.accentMint,
                                )
                            }
                        }
                    }
                    Text(
                        text = "Esta credencial é exclusiva do par (sua conta, esta instância remota). Não compartilhe com terceiros.",
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.textTertiary,
                    )
                }
            },
            confirmButton = {
                TextButton(onClick = { credentialModal = null }) {
                    Text("Fechar", color = colors.accentPrimary)
                }
            },
        )
    }

    // ── Modal: Excluir Identidade Remota (leave / soft / full) ──
    val targetToDelete = deleteTarget
    if (targetToDelete != null) {
        AlertDialog(
            onDismissRequest = { if (!isSubmitting) deleteTarget = null },
            containerColor = colors.bgChannel,
            title = {
                Text(
                    text = "Remover conexão federada",
                    color = colors.textPrimary,
                )
            },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        text = targetToDelete.label.ifBlank { targetToDelete.origin },
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = colors.accentSky,
                    )
                    Text(
                        text = "Escolha como deseja encerrar sua identidade nesta instância remota:",
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.textSecondary,
                    )

                    FederationDeleteMode.entries.forEach { mode ->
                        val isSelected = selectedDeleteMode == mode
                        Surface(
                            shape = RoundedCornerShape(10.dp),
                            color = if (isSelected) colors.bgElevated else colors.bgBase,
                            border = BorderStroke(
                                1.dp,
                                if (isSelected) {
                                    if (mode == FederationDeleteMode.FULL) colors.accentPeach else colors.accentPrimary
                                } else {
                                    colors.borderSoft
                                },
                            ),
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(10.dp))
                                .clickable { selectedDeleteMode = mode },
                        ) {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 8.dp, vertical = 8.dp),
                                verticalAlignment = Alignment.Top,
                            ) {
                                RadioButton(
                                    selected = isSelected,
                                    onClick = { selectedDeleteMode = mode },
                                    colors = RadioButtonDefaults.colors(
                                        selectedColor = if (mode == FederationDeleteMode.FULL) colors.accentPeach else colors.accentPrimary,
                                    ),
                                )
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        text = mode.title,
                                        style = MaterialTheme.typography.bodyMedium,
                                        fontWeight = FontWeight.Medium,
                                        color = if (mode == FederationDeleteMode.FULL) colors.accentPeach else colors.textPrimary,
                                    )
                                    Text(
                                        text = mode.description,
                                        style = MaterialTheme.typography.bodySmall,
                                        color = colors.textSecondary,
                                    )
                                }
                            }
                        }
                    }
                }
            },
            confirmButton = {
                Button(
                    enabled = !isSubmitting,
                    shape = RoundedCornerShape(10.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = if (selectedDeleteMode == FederationDeleteMode.LEAVE) {
                            colors.accentPrimary
                        } else {
                            colors.accentPeach
                        },
                        contentColor = if (selectedDeleteMode == FederationDeleteMode.LEAVE) {
                            colors.textPrimary
                        } else {
                            colors.bgBase
                        },
                    ),
                    onClick = {
                        val origin = targetToDelete.origin
                        val mode = selectedDeleteMode
                        scope.launch {
                            isSubmitting = true
                            feedback = null
                            runCatching {
                                restClient.deleteRemoteFederationIdentities(
                                    instanceUrl = instanceUrl,
                                    token = token,
                                    origins = listOf(origin),
                                    mode = mode.wireValue,
                                )
                            }.onSuccess { response ->
                                val itemResult = response.results[origin]
                                if (itemResult?.success == true) {
                                    deleteTarget = null
                                    feedback = when (mode) {
                                        FederationDeleteMode.LEAVE -> "Conexão removida da sua lista."
                                        FederationDeleteMode.SOFT -> "Identidade remota desativada e conexão removida."
                                        FederationDeleteMode.FULL -> "Identidade remota apagada definitivamente."
                                    } to true
                                    loadRegistry()
                                } else {
                                    val owned = itemResult?.ownedSpaces.orEmpty()
                                    val baseMsg = translateDeleteError(itemResult?.error)
                                    val detail = if (owned.isNotEmpty()) {
                                        " Grupos sob sua posse: ${owned.joinToString(", ") { it.name.ifBlank { it.id } }}."
                                    } else {
                                        ""
                                    }
                                    feedback = "$baseMsg$detail" to false
                                }
                            }.onFailure { err ->
                                feedback = (err.message ?: "Erro ao excluir identidade remota.") to false
                            }
                            isSubmitting = false
                        }
                    },
                ) {
                    Text(if (isSubmitting) "Executando..." else "Confirmar")
                }
            },
            dismissButton = {
                TextButton(
                    enabled = !isSubmitting,
                    onClick = { deleteTarget = null },
                ) {
                    Text("Cancelar", color = colors.textSecondary)
                }
            },
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun FederatedEntryCard(
    entry: UserFederationRegistryEntry,
    busy: Boolean,
    onReconnect: () -> Unit,
    onViewCredential: () -> Unit,
    onRequestDelete: () -> Unit,
) {
    val colors = LocalAetherColors.current
    val (statusLabel, statusColor) = when (entry.status) {
        "connected" -> "Conectada" to colors.accentMint
        "auth_expired" -> "Sessão expirada" to colors.accentAmber
        "unreachable" -> "Inacessível" to colors.accentPeach
        else -> "Desconectada" to colors.textSecondary
    }
    val entryError = entry.errorMessage
    val lastConnected = entry.lastConnectedAt

    Surface(
        shape = RoundedCornerShape(12.dp),
        color = colors.bgChat,
        border = BorderStroke(1.dp, colors.borderSoft),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = entry.label.ifBlank { extractHostDisplay(entry.origin) },
                        style = MaterialTheme.typography.bodyLarge,
                        fontWeight = FontWeight.SemiBold,
                        color = colors.textPrimary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        text = entry.origin,
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.accentSky,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                Spacer(Modifier.width(8.dp))
                Surface(
                    shape = RoundedCornerShape(999.dp),
                    color = statusColor.copy(alpha = 0.16f),
                    border = BorderStroke(1.dp, statusColor.copy(alpha = 0.4f)),
                ) {
                    Text(
                        text = statusLabel,
                        style = MaterialTheme.typography.labelSmall,
                        color = statusColor,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                    )
                }
            }

            if (entry.username.isNotBlank()) {
                Text(
                    text = "Usuário remoto: @${entry.username}",
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.textSecondary,
                )
            }

            Text(
                text = "Adicionada: ${formatEpochDateTime(entry.addedAt)} · Última conexão: ${formatEpochDateTime(lastConnected)}",
                style = MaterialTheme.typography.labelSmall,
                color = colors.textTertiary,
            )

            if (!entryError.isNullOrBlank()) {
                Text(
                    text = "Erro: $entryError",
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.accentPeach,
                )
            }

            Spacer(Modifier.height(2.dp))
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                OutlinedButton(
                    enabled = !busy,
                    onClick = onReconnect,
                ) {
                    Icon(
                        imageVector = Icons.Default.Refresh,
                        contentDescription = null,
                        tint = colors.accentMint,
                        modifier = Modifier.size(16.dp),
                    )
                    Spacer(Modifier.width(6.dp))
                    Text("Reconectar", color = colors.accentMint)
                }
                OutlinedButton(
                    enabled = !busy,
                    onClick = onViewCredential,
                ) {
                    Icon(
                        imageVector = Icons.Default.Key,
                        contentDescription = null,
                        tint = colors.accentSky,
                        modifier = Modifier.size(16.dp),
                    )
                    Spacer(Modifier.width(6.dp))
                    Text("Credencial", color = colors.accentSky)
                }
                OutlinedButton(
                    enabled = !busy,
                    onClick = onRequestDelete,
                ) {
                    Icon(
                        imageVector = Icons.Default.DeleteOutline,
                        contentDescription = null,
                        tint = colors.accentPeach,
                        modifier = Modifier.size(16.dp),
                    )
                    Spacer(Modifier.width(6.dp))
                    Text("Excluir", color = colors.accentPeach)
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ProjectHubSubScreen(
    instanceUrl: String,
    appVersion: String,
    repoSlug: String,
    currentUser: User?,
    restClient: BackspaceRestClient,
    wsClient: BackspaceWebSocketClient,
    voiceEngine: BackspaceVoiceEngine,
) {
    val colors = LocalAetherColors.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    val snapshot by wsClient.snapshot.collectAsStateWithLifecycle()
    val voiceState by voiceEngine.state.collectAsStateWithLifecycle()
    val activePreset by AetherThemePresetStore.currentPreset.collectAsStateWithLifecycle()

    var instanceInfo by remember { mutableStateOf<InstanceInfo?>(null) }
    var httpLatencyMs by remember { mutableStateOf<Long?>(null) }
    var diagnosticsError by remember { mutableStateOf<String?>(null) }
    var isProbing by remember { mutableStateOf(false) }

    val resolvedSlug = repoSlug.ifBlank { "RichardDavid7/balacopapo" }
    val repoUrl = "https://github.com/$resolvedSlug"
    val releasesUrl = "$repoUrl/releases"
    val issuesUrl = "$repoUrl/issues"
    val licenseUrl = "$repoUrl/blob/main/LICENSE"
    val upstreamUrl = "https://github.com/TheZwiss/backspace"

    fun openExternalUrl(url: String) {
        if (!url.startsWith("https://", ignoreCase = true)) return
        runCatching {
            context.startActivity(
                Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                },
            )
        }
    }

    fun probeInstanceDiagnostics() {
        scope.launch {
            isProbing = true
            diagnosticsError = null
            val start = System.currentTimeMillis()
            runCatching {
                restClient.getInstanceInfo(instanceUrl)
            }.onSuccess { info ->
                instanceInfo = info
                httpLatencyMs = (System.currentTimeMillis() - start).coerceAtLeast(1L)
            }.onFailure { err ->
                diagnosticsError = err.message ?: "Falha ao consultar /api/instance/info."
            }
            isProbing = false
        }
    }

    LaunchedEffect(instanceUrl) {
        probeInstanceDiagnostics()
    }

    val wsStatusLabel = when (snapshot.connectionState) {
        WsConnectionState.AUTHENTICATED -> "Autenticado em tempo real"
        WsConnectionState.CONNECTING -> "Conectando..."
        WsConnectionState.RECONNECTING -> "Reconectando..."
        WsConnectionState.DISCONNECTED -> "Desconectado"
    }
    val wsStatusColor = when (snapshot.connectionState) {
        WsConnectionState.AUTHENTICATED -> colors.accentMint
        WsConnectionState.CONNECTING, WsConnectionState.RECONNECTING -> colors.accentAmber
        WsConnectionState.DISCONNECTED -> colors.accentPeach
    }

    val voiceStatusLabel = when (voiceState.status) {
        VoiceConnectionStatus.CONNECTED -> "Conectado (${voiceState.channelName.ifBlank { "Chamada ativa" }})"
        VoiceConnectionStatus.CONNECTING -> "Conectando à chamada..."
        VoiceConnectionStatus.RECONNECTING -> "Reconectando voz..."
        VoiceConnectionStatus.ERROR -> "Erro na chamada"
        VoiceConnectionStatus.IDLE -> "Inativo (fora de chamada)"
    }

    val info = instanceInfo
    val instanceVersionText = info?.version?.takeIf { it.isNotBlank() } ?: "—"
    val instanceCommitText = info?.commit?.takeIf { it.isNotBlank() }
    val instanceNameText = info?.name?.takeIf { it.isNotBlank() } ?: extractHostDisplay(instanceUrl)

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.bgBase)
            .verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        // ── Card 1: Identidade do Projeto (/backspace) ──
        AetherSurfaceCard {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(
                    modifier = Modifier
                        .size(48.dp)
                        .clip(RoundedCornerShape(14.dp))
                        .background(colors.accentPrimary),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        imageVector = Icons.Default.Hub,
                        contentDescription = null,
                        tint = colors.textPrimary,
                        modifier = Modifier.size(26.dp),
                    )
                }
                Spacer(Modifier.width(12.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Text(
                            text = "Balacopapo",
                            style = MaterialTheme.typography.titleLarge,
                            fontWeight = FontWeight.Bold,
                            color = colors.textPrimary,
                        )
                        Surface(
                            shape = RoundedCornerShape(999.dp),
                            color = colors.accentPrimary.copy(alpha = 0.18f),
                        ) {
                            Text(
                                text = "/backspace",
                                style = MaterialTheme.typography.labelSmall,
                                color = colors.accentSky,
                                fontFamily = FontFamily.Monospace,
                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                            )
                        }
                    }
                    Spacer(Modifier.height(2.dp))
                    Text(
                        text = "Comunicação open-source auto-hospedada de voz, vídeo e chat com federação.",
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.textSecondary,
                    )
                }
            }

            Spacer(Modifier.height(12.dp))
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                HubTagPill(label = "App Android v$appVersion", tint = colors.accentMint)
                HubTagPill(
                    label = if (instanceCommitText != null) {
                        "Instância $instanceVersionText (${instanceCommitText.take(7)})"
                    } else {
                        "Instância $instanceVersionText"
                    },
                    tint = colors.accentSky,
                )
                HubTagPill(label = "Tema: ${activePreset.displayName}", tint = colors.accentPrimary)
            }
        }

        // ── Card 2: Arquitetura ──
        AetherSurfaceCard {
            Text(
                text = "Arquitetura e Tecnologias",
                style = MaterialTheme.typography.titleMedium,
                color = colors.textPrimary,
            )
            Spacer(Modifier.height(8.dp))
            HubInfoRow(
                title = "Cliente Android Nativo",
                value = "Kotlin + Jetpack Compose + Material 3 (Aether Design System)",
            )
            HorizontalDivider(color = colors.borderSoft, modifier = Modifier.padding(vertical = 8.dp))
            HubInfoRow(
                title = "Voz e Vídeo em Tempo Real",
                value = "LiveKit WebRTC + Codec Opus (Voz/Música, VAD, PTT, Estéreo, P2P Híbrido)",
            )
            HorizontalDivider(color = colors.borderSoft, modifier = Modifier.padding(vertical = 8.dp))
            HubInfoRow(
                title = "Sincronização e Mensagens",
                value = "API REST + WebSocket em tempo real com fila offline e reconexão automática",
            )
            HorizontalDivider(color = colors.borderSoft, modifier = Modifier.padding(vertical = 8.dp))
            HubInfoRow(
                title = "Federação Descentralizada",
                value = "Instâncias independentes interligadas via S2S com identidades federadas",
            )
        }

        // ── Card 3: Créditos e Origem ──
        AetherSurfaceCard {
            Text(
                text = "Créditos e Origem",
                style = MaterialTheme.typography.titleMedium,
                color = colors.textPrimary,
            )
            Spacer(Modifier.height(6.dp))
            Text(
                text = "O Balacopapo nasce como um fork comunitário em português do Brasil do projeto open-source Backspace, expandido com cliente Android nativo, melhorias de áudio/soundboard e temas visuais.",
                style = MaterialTheme.typography.bodySmall,
                color = colors.textSecondary,
            )
            Spacer(Modifier.height(10.dp))
            HubInfoRow(
                title = "Projeto Upstream",
                value = "TheZwiss/backspace — arquitetura original e protocolo aberto",
            )
            HorizontalDivider(color = colors.borderSoft, modifier = Modifier.padding(vertical = 8.dp))
            HubInfoRow(
                title = "Fork e Aplicativo Android",
                value = "Balacopapo ($resolvedSlug) — distribuição livre sob GNU AGPL-3.0",
            )
        }

        // ── Card 4: Diagnóstico Rápido da Sessão ──
        AetherSurfaceCard {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text(
                    text = "Diagnóstico Rápido da Sessão",
                    style = MaterialTheme.typography.titleMedium,
                    color = colors.textPrimary,
                )
                IconButton(
                    enabled = !isProbing,
                    onClick = { probeInstanceDiagnostics() },
                ) {
                    Icon(
                        imageVector = Icons.Default.Refresh,
                        contentDescription = "Atualizar diagnóstico",
                        tint = colors.accentSky,
                    )
                }
            }
            Spacer(Modifier.height(6.dp))

            HubDiagnosticLine(label = "Instância", value = "$instanceNameText ($instanceUrl)")
            HubDiagnosticLine(
                label = "Usuário",
                value = buildString {
                    append(if (currentUser != null) "@${currentUser.username}" else "Não autenticado")
                    if (currentUser?.isAdmin == true) append(" · Admin")
                },
            )
            HubDiagnosticLine(label = "WebSocket", value = wsStatusLabel, valueColor = wsStatusColor)
            HubDiagnosticLine(
                label = "Dados sincronizados",
                value = "${snapshot.spaces.size} Grupos · ${snapshot.dmChannels.size} DMs",
            )
            HubDiagnosticLine(label = "Motor de Voz", value = voiceStatusLabel)
            val latencyMs = httpLatencyMs
            HubDiagnosticLine(
                label = "Latência HTTP (/api/instance/info)",
                value = when {
                    isProbing -> "Testando..."
                    latencyMs != null -> "$latencyMs ms"
                    else -> "Indisponível"
                },
                valueColor = if (latencyMs != null) colors.accentMint else colors.textSecondary,
            )
            HubDiagnosticLine(
                label = "Dispositivo",
                value = "Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT}) · ${Build.MANUFACTURER} ${Build.MODEL}",
            )

            val diagError = diagnosticsError
            if (!diagError.isNullOrBlank()) {
                Spacer(Modifier.height(6.dp))
                Text(
                    text = diagError,
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.accentPeach,
                )
            }
        }

        // ── Card 5: Links do Projeto ──
        AetherSurfaceCard {
            Text(
                text = "Links do Projeto",
                style = MaterialTheme.typography.titleMedium,
                color = colors.textPrimary,
            )
            Spacer(Modifier.height(8.dp))

            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                HubLinkButton(
                    label = "Repositório Balacopapo ($resolvedSlug)",
                    accentColor = colors.accentSky,
                    onClick = { openExternalUrl(repoUrl) },
                )
                HubLinkButton(
                    label = "Projeto Upstream (TheZwiss/backspace)",
                    accentColor = colors.accentMint,
                    onClick = { openExternalUrl(upstreamUrl) },
                )
                HubLinkButton(
                    label = "Versões e Notas de Lançamento (Releases)",
                    accentColor = colors.accentPrimary,
                    onClick = { openExternalUrl(releasesUrl) },
                )
                HubLinkButton(
                    label = "Reportar Problema ou Sugestão (Issues)",
                    accentColor = colors.accentAmber,
                    onClick = { openExternalUrl(issuesUrl) },
                )
                HubLinkButton(
                    label = "Licença GNU AGPL-3.0",
                    accentColor = colors.textSecondary,
                    onClick = { openExternalUrl(licenseUrl) },
                )
            }
        }

        Spacer(Modifier.height(16.dp))
    }
}

@Composable
private fun HubTagPill(
    label: String,
    tint: Color,
) {
    Surface(
        shape = RoundedCornerShape(999.dp),
        color = tint.copy(alpha = 0.15f),
        border = BorderStroke(1.dp, tint.copy(alpha = 0.35f)),
    ) {
        Text(
            text = label,
            style = MaterialTheme.typography.labelSmall,
            color = tint,
            fontWeight = FontWeight.Medium,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
        )
    }
}

@Composable
private fun HubInfoRow(
    title: String,
    value: String,
) {
    val colors = LocalAetherColors.current
    Column(modifier = Modifier.fillMaxWidth()) {
        Text(
            text = title,
            style = MaterialTheme.typography.bodyMedium,
            fontWeight = FontWeight.SemiBold,
            color = colors.textPrimary,
        )
        Spacer(Modifier.height(2.dp))
        Text(
            text = value,
            style = MaterialTheme.typography.bodySmall,
            color = colors.textSecondary,
        )
    }
}

@Composable
private fun HubDiagnosticLine(
    label: String,
    value: String,
    valueColor: Color? = null,
) {
    val colors = LocalAetherColors.current
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 3.dp),
    ) {
        Text(
            text = label,
            style = MaterialTheme.typography.labelSmall,
            color = colors.textTertiary,
        )
        Text(
            text = value,
            style = MaterialTheme.typography.bodySmall,
            color = valueColor ?: colors.textPrimary,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
private fun HubLinkButton(
    label: String,
    accentColor: Color,
    onClick: () -> Unit,
) {
    OutlinedButton(
        onClick = onClick,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Text(
            text = label,
            color = accentColor,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        Spacer(Modifier.width(8.dp))
        Icon(
            imageVector = Icons.AutoMirrored.Filled.OpenInNew,
            contentDescription = null,
            tint = accentColor,
            modifier = Modifier.size(16.dp),
        )
    }
}
