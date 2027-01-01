package com.backspace.feature.auth

import android.content.Intent
import android.net.Uri
import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.OpenInBrowser
import androidx.compose.material.icons.filled.Visibility
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.backspace.core.designsystem.AetherPrimaryButton
import com.backspace.core.designsystem.AetherSurfaceCard
import com.backspace.core.designsystem.BalacopapoBrandBadge
import com.backspace.core.designsystem.LocalAetherColors
import com.backspace.core.model.InstanceInfo
import com.backspace.core.network.BackspaceRestClient
import com.backspace.core.network.SecureSessionStorage
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

data class ActiveOidcHandoff(
    val instanceUrl: String,
    val handoffId: String,
    val pollToken: String,
    val userCode: String,
    val authUrl: String,
    val expiresAtMs: Long,
)

/**
 * Security (HIGH-A1): Tracks an active user-initiated OIDC sign-in flow in memory
 * (5-minute TTL) so unsolicited deep-links (`balacopapo://auth/callback?oidc_ticket=...`)
 * cannot hijack a logged-out Android app via Login CSRF, AND preserves the userCode
 * + polling credentials across background/foreground transitions when switching to
 * the external browser.
 */
object OidcPendingFlowRegistry {
    private const val FLOW_TTL_MS = 5L * 60L * 1000L

    @Volatile
    private var expiresAtMs: Long = 0L

    @Volatile
    private var currentHandoff: ActiveOidcHandoff? = null

    fun markInitiated() {
        expiresAtMs = System.currentTimeMillis() + FLOW_TTL_MS
    }

    fun setActiveHandoff(handoff: ActiveOidcHandoff) {
        currentHandoff = handoff
        expiresAtMs = handoff.expiresAtMs.coerceAtLeast(System.currentTimeMillis() + 30_000L)
    }

    fun activeHandoff(): ActiveOidcHandoff? {
        val h = currentHandoff ?: return null
        if (h.expiresAtMs <= System.currentTimeMillis()) {
            currentHandoff = null
            expiresAtMs = 0L
            return null
        }
        return h
    }

    fun clear() {
        currentHandoff = null
        expiresAtMs = 0L
    }

    fun consumePendingIfActive(): Boolean {
        val exp = expiresAtMs
        expiresAtMs = 0L
        return exp > System.currentTimeMillis()
    }
}

@Composable
fun AuthScreen(
    restClient: BackspaceRestClient,
    sessionStorage: SecureSessionStorage,
    title: String,
    subtitle: String,
    instanceUrlLabel: String,
    usernameLabel: String,
    passwordLabel: String,
    connectButtonText: String,
    pendingOidcTicket: String? = null,
    onOidcTicketConsumed: () -> Unit = {},
    onAuthenticated: (instanceUrl: String, token: String) -> Unit,
) {
    val colors = LocalAetherColors.current
    val context = LocalContext.current
    val clipboard = LocalClipboardManager.current
    val scope = rememberCoroutineScope()

    val restoredHandoff = remember { OidcPendingFlowRegistry.activeHandoff() }
    var isRegisterMode by remember { mutableStateOf(false) }
    var instanceUrl by remember {
        mutableStateOf(
            restoredHandoff?.instanceUrl
                ?: sessionStorage.loadLastInstanceUrl()
                ?: "https://",
        )
    }
    var username by remember { mutableStateOf("") }
    var displayName by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var passwordVisible by remember { mutableStateOf(false) }
    var inviteToken by remember { mutableStateOf("") }
    var instanceInfo by remember { mutableStateOf<InstanceInfo?>(null) }
    var isLoading by remember { mutableStateOf(false) }
    var errorMessage by remember { mutableStateOf<String?>(null) }
    var activeHandoff by remember { mutableStateOf(restoredHandoff) }
    var codeCopied by remember { mutableStateOf(false) }
    var oidcHandoffJob by remember { mutableStateOf<Job?>(null) }

    fun startPollingHandoff(handoff: ActiveOidcHandoff) {
        oidcHandoffJob?.cancel()
        oidcHandoffJob = scope.launch {
            try {
                while (isActive && System.currentTimeMillis() < handoff.expiresAtMs) {
                    delay(1500L)
                    val poll = try {
                        restClient.pollOidcHandoff(
                            instanceUrl = handoff.instanceUrl,
                            handoffId = handoff.handoffId,
                            pollToken = handoff.pollToken,
                        )
                    } catch (ce: CancellationException) {
                        throw ce
                    } catch (_: Throwable) {
                        // Transient network failure (e.g. Android paused sockets while app
                        // was in background in the external browser): keep code visible and
                        // retry until deadline.
                        delay(1000L)
                        continue
                    }

                    when (poll.status) {
                        "ready" -> {
                            val ticket = poll.ticket
                            if (ticket.isNullOrBlank()) {
                                OidcPendingFlowRegistry.clear()
                                activeHandoff = null
                                errorMessage = "Ticket OIDC ausente na resposta"
                                return@launch
                            }
                            runCatching {
                                val resp = restClient.exchangeOidcTicket(handoff.instanceUrl, ticket)
                                sessionStorage.save(handoff.instanceUrl, resp.token)
                                resp
                            }.onSuccess { resp ->
                                OidcPendingFlowRegistry.clear()
                                activeHandoff = null
                                onAuthenticated(handoff.instanceUrl, resp.token)
                            }.onFailure { err ->
                                OidcPendingFlowRegistry.clear()
                                activeHandoff = null
                                errorMessage = err.message ?: "Falha ao concluir login OIDC"
                            }
                            return@launch
                        }
                        "error" -> {
                            OidcPendingFlowRegistry.clear()
                            activeHandoff = null
                            errorMessage = poll.error?.takeIf { it.isNotBlank() }
                                ?: "Falha no login OIDC"
                            return@launch
                        }
                        "expired" -> {
                            OidcPendingFlowRegistry.clear()
                            activeHandoff = null
                            errorMessage = "Login OIDC expirado. Tente novamente."
                            return@launch
                        }
                    }
                }
                if (isActive) {
                    OidcPendingFlowRegistry.clear()
                    activeHandoff = null
                    errorMessage = "Tempo esgotado aguardando login no navegador."
                }
            } catch (_: CancellationException) {
                // Composable left composition (e.g. config change) or user cancelled;
                // OidcPendingFlowRegistry is intentionally preserved unless explicitly cleared.
            }
        }
    }

    LaunchedEffect(Unit) {
        val existing = OidcPendingFlowRegistry.activeHandoff()
        if (existing != null) {
            activeHandoff = existing
            startPollingHandoff(existing)
        }
    }

    DisposableEffect(Unit) {
        onDispose {
            oidcHandoffJob?.cancel()
            oidcHandoffJob = null
        }
    }

    LaunchedEffect(instanceUrl) {
        val trimmed = instanceUrl.trim()
        val hostPart = trimmed.removePrefix("https://").removePrefix("http://")
        if (hostPart.length < 3 || !hostPart.contains('.')) {
            instanceInfo = null
            return@LaunchedEffect
        }
        delay(450)
        runCatching {
            val normalized = SecureSessionStorage.normalizeInstanceUrl(trimmed)
            restClient.getInstanceInfo(normalized)
        }.onSuccess { info ->
            instanceInfo = info
        }.onFailure {
            instanceInfo = null
        }
    }

    LaunchedEffect(pendingOidcTicket, instanceUrl) {
        val ticket = pendingOidcTicket?.trim()
        if (ticket.isNullOrBlank()) return@LaunchedEffect
        val targetUrl = OidcPendingFlowRegistry.activeHandoff()?.instanceUrl
            ?: instanceUrl.trim()
        val hostPart = targetUrl.removePrefix("https://").removePrefix("http://")
        if (hostPart.length < 3 || !hostPart.contains('.')) return@LaunchedEffect

        oidcHandoffJob?.cancel()
        oidcHandoffJob = null
        activeHandoff = null
        OidcPendingFlowRegistry.clear()

        isLoading = true
        errorMessage = null
        runCatching {
            val normalized = SecureSessionStorage.normalizeInstanceUrl(targetUrl)
            val resp = restClient.exchangeOidcTicket(normalized, ticket)
            sessionStorage.save(normalized, resp.token)
            normalized to resp.token
        }.onSuccess { (url, token) ->
            onOidcTicketConsumed()
            onAuthenticated(url, token)
        }.onFailure { err ->
            errorMessage = err.message ?: "Falha ao autenticar via OIDC"
            onOidcTicketConsumed()
        }
        isLoading = false
    }

    val currentInstanceInfo = instanceInfo
    val oidcInfo = currentInstanceInfo?.oidc
    val oidcEnabled = oidcInfo?.enabled == true
    val oidcDisplayName = oidcInfo?.displayName?.takeIf { it.isNotBlank() } ?: "SSO"
    val passwordLoginDisabled = oidcEnabled && oidcInfo?.passwordLoginDisabled == true

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.bgBase)
            .systemBarsPadding()
            .imePadding()
            .verticalScroll(rememberScrollState())
            .padding(24.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        BalacopapoBrandBadge(size = 76.dp)
        Spacer(Modifier.height(16.dp))
        Text(
            text = title,
            style = MaterialTheme.typography.headlineMedium,
            color = colors.textPrimary,
        )
        Spacer(Modifier.height(6.dp))
        Text(
            text = subtitle,
            style = MaterialTheme.typography.bodyMedium,
            color = colors.textSecondary,
        )
        Spacer(Modifier.height(24.dp))

        AetherSurfaceCard {
            if (!passwordLoginDisabled) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(
                        selected = !isRegisterMode,
                        onClick = { isRegisterMode = false },
                        label = { Text(connectButtonText) },
                    )
                    FilterChip(
                        selected = isRegisterMode,
                        onClick = { isRegisterMode = true },
                        label = { Text("Criar Conta") },
                    )
                }
                Spacer(Modifier.height(12.dp))
            }

            OutlinedTextField(
                value = instanceUrl,
                onValueChange = { instanceUrl = it },
                label = { Text(instanceUrlLabel) },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )

            if (oidcEnabled || activeHandoff != null) {
                Spacer(Modifier.height(12.dp))
                val handoffNow = activeHandoff
                if (handoffNow != null) {
                    Surface(
                        color = colors.accentPrimary.copy(alpha = 0.14f),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Column(
                            modifier = Modifier.padding(14.dp),
                            verticalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                CircularProgressIndicator(
                                    color = colors.accentPrimary,
                                    strokeWidth = 2.dp,
                                    modifier = Modifier.size(18.dp),
                                )
                                Spacer(Modifier.width(10.dp))
                                Text(
                                    text = "Aguardando login no navegador...",
                                    color = colors.textPrimary,
                                    style = MaterialTheme.typography.bodyMedium,
                                )
                            }
                            if (handoffNow.userCode.isNotBlank()) {
                                Column(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalAlignment = Alignment.CenterHorizontally,
                                    verticalArrangement = Arrangement.spacedBy(6.dp),
                                ) {
                                    Text(
                                        text = if (codeCopied) {
                                            "Código copiado! Cole no navegador para confirmar:"
                                        } else {
                                            "Cole ou digite este código no navegador para confirmar:"
                                        },
                                        color = colors.textSecondary,
                                        style = MaterialTheme.typography.labelSmall,
                                    )
                                    Surface(
                                        color = colors.bgBase.copy(alpha = 0.7f),
                                        shape = RoundedCornerShape(10.dp),
                                    ) {
                                        SelectionContainer {
                                            Text(
                                                text = handoffNow.userCode,
                                                color = colors.textPrimary,
                                                style = MaterialTheme.typography.headlineSmall,
                                                fontWeight = FontWeight.Bold,
                                                fontFamily = FontFamily.Monospace,
                                                letterSpacing = 3.sp,
                                                modifier = Modifier.padding(horizontal = 18.dp, vertical = 10.dp),
                                            )
                                        }
                                    }
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                                    ) {
                                        FilledTonalButton(
                                            onClick = {
                                                clipboard.setText(AnnotatedString(handoffNow.userCode))
                                                codeCopied = true
                                                Toast.makeText(
                                                    context,
                                                    "Código ${handoffNow.userCode} copiado!",
                                                    Toast.LENGTH_SHORT,
                                                ).show()
                                            },
                                            colors = ButtonDefaults.filledTonalButtonColors(
                                                containerColor = colors.accentPrimary.copy(alpha = 0.22f),
                                                contentColor = colors.textPrimary,
                                            ),
                                            modifier = Modifier.weight(1f),
                                        ) {
                                            Icon(
                                                imageVector = Icons.Filled.ContentCopy,
                                                contentDescription = null,
                                                modifier = Modifier.size(16.dp),
                                            )
                                            Spacer(Modifier.width(6.dp))
                                            Text(if (codeCopied) "Copiado!" else "Copiar código")
                                        }
                                        OutlinedButton(
                                            onClick = {
                                                runCatching {
                                                    context.startActivity(
                                                        Intent(Intent.ACTION_VIEW, Uri.parse(handoffNow.authUrl)),
                                                    )
                                                }.onFailure { err ->
                                                    errorMessage = err.message ?: "Não foi possível abrir o navegador"
                                                }
                                            },
                                            modifier = Modifier.weight(1f),
                                        ) {
                                            Icon(
                                                imageVector = Icons.Filled.OpenInBrowser,
                                                contentDescription = null,
                                                modifier = Modifier.size(16.dp),
                                                tint = colors.textPrimary,
                                            )
                                            Spacer(Modifier.width(6.dp))
                                            Text("Navegador", color = colors.textPrimary)
                                        }
                                    }
                                }
                            }
                            OutlinedButton(
                                onClick = {
                                    oidcHandoffJob?.cancel()
                                    oidcHandoffJob = null
                                    activeHandoff = null
                                    codeCopied = false
                                    OidcPendingFlowRegistry.clear()
                                },
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Text("Cancelar", color = colors.textPrimary)
                            }
                        }
                    }
                } else {
                    AetherPrimaryButton(
                        text = "Entrar com $oidcDisplayName (no navegador)",
                        enabled = !isLoading && instanceUrl.isNotBlank(),
                        onClick = {
                            oidcHandoffJob?.cancel()
                            scope.launch {
                                isLoading = true
                                errorMessage = null
                                val startResult = runCatching {
                                    val normalized = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
                                    val handoff = restClient.startOidcHandoff(normalized)
                                    normalized to handoff
                                }
                                isLoading = false

                                val pair = startResult.getOrElse { err ->
                                    errorMessage = err.message ?: "Falha ao iniciar login OIDC"
                                    return@launch
                                }
                                val normalized = pair.first
                                val handoff = pair.second
                                if (handoff.handoffId.isBlank() || handoff.pollToken.isBlank()) {
                                    errorMessage = "Resposta inválida do servidor OIDC"
                                    return@launch
                                }

                                val encodedHandoff = Uri.encode(handoff.handoffId)
                                val authUrl = "$normalized/api/auth/oidc/start?client=mobile&handoff=$encodedHandoff"
                                val code = handoff.userCode.trim()
                                val deadline = System.currentTimeMillis() + handoff.expiresInMs.coerceAtLeast(30_000L)
                                val active = ActiveOidcHandoff(
                                    instanceUrl = normalized,
                                    handoffId = handoff.handoffId,
                                    pollToken = handoff.pollToken,
                                    userCode = code,
                                    authUrl = authUrl,
                                    expiresAtMs = deadline,
                                )
                                OidcPendingFlowRegistry.setActiveHandoff(active)
                                activeHandoff = active

                                if (code.isNotBlank()) {
                                    clipboard.setText(AnnotatedString(code))
                                    codeCopied = true
                                    Toast.makeText(
                                        context,
                                        "Código $code copiado! Cole no navegador após entrar.",
                                        Toast.LENGTH_LONG,
                                    ).show()
                                }

                                startPollingHandoff(active)

                                val opened = runCatching {
                                    context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(authUrl)))
                                }
                                if (opened.isFailure) {
                                    errorMessage = opened.exceptionOrNull()?.message
                                        ?: "Não foi possível abrir o navegador"
                                }
                            }
                        },
                    )
                }

                if (passwordLoginDisabled) {
                    Spacer(Modifier.height(10.dp))
                    Surface(
                        color = colors.accentSky.copy(alpha = 0.14f),
                        shape = RoundedCornerShape(10.dp),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text(
                            text = "O login nesta instância é exclusivo via $oidcDisplayName. O acesso com usuário e senha está desativado.",
                            color = colors.accentSky,
                            style = MaterialTheme.typography.bodySmall,
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                        )
                    }
                } else {
                    Spacer(Modifier.height(12.dp))
                    Text(
                        text = "ou entre com usuário e senha",
                        style = MaterialTheme.typography.labelSmall,
                        color = colors.textSecondary,
                        modifier = Modifier.align(Alignment.CenterHorizontally),
                    )
                }
            }

            if (!passwordLoginDisabled) {
                Spacer(Modifier.height(10.dp))
                OutlinedTextField(
                    value = username,
                    onValueChange = { username = it },
                    label = { Text(usernameLabel) },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
                if (isRegisterMode) {
                    Spacer(Modifier.height(10.dp))
                    OutlinedTextField(
                        value = displayName,
                        onValueChange = { displayName = it },
                        label = { Text("Nome de exibição (opcional)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
                Spacer(Modifier.height(10.dp))
                OutlinedTextField(
                    value = password,
                    onValueChange = { password = it },
                    label = { Text(passwordLabel) },
                    singleLine = true,
                    visualTransformation = if (passwordVisible) {
                        VisualTransformation.None
                    } else {
                        PasswordVisualTransformation()
                    },
                    trailingIcon = {
                        IconButton(onClick = { passwordVisible = !passwordVisible }) {
                            Icon(
                                imageVector = if (passwordVisible) {
                                    Icons.Default.VisibilityOff
                                } else {
                                    Icons.Default.Visibility
                                },
                                contentDescription = if (passwordVisible) "Ocultar senha" else "Mostrar senha",
                                tint = colors.textSecondary,
                            )
                        }
                    },
                    modifier = Modifier.fillMaxWidth(),
                )
                if (isRegisterMode) {
                    if (currentInstanceInfo?.registrationOpen == false) {
                        Spacer(Modifier.height(10.dp))
                        Surface(
                            color = colors.accentAmber.copy(alpha = 0.14f),
                            shape = RoundedCornerShape(10.dp),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text(
                                text = "O registro público está fechado nesta instância. É necessário informar um código de convite para criar sua conta.",
                                color = colors.accentAmber,
                                style = MaterialTheme.typography.bodySmall,
                                modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                            )
                        }
                    }
                    Spacer(Modifier.height(10.dp))
                    OutlinedTextField(
                        value = inviteToken,
                        onValueChange = { inviteToken = it },
                        label = { Text("Código de convite (se exigido)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }

            if (!errorMessage.isNullOrBlank()) {
                Spacer(Modifier.height(12.dp))
                Text(
                    text = errorMessage!!,
                    color = colors.accentPeach,
                    style = MaterialTheme.typography.bodySmall,
                )
            }

            if (!passwordLoginDisabled) {
                Spacer(Modifier.height(18.dp))
                if (isLoading) {
                    CircularProgressIndicator(
                        color = colors.accentPrimary,
                        modifier = Modifier.align(Alignment.CenterHorizontally),
                    )
                } else {
                    AetherPrimaryButton(
                        text = if (isRegisterMode) "Criar Conta" else connectButtonText,
                        enabled = instanceUrl.isNotBlank() && username.isNotBlank() && password.isNotBlank(),
                        onClick = {
                            scope.launch {
                                isLoading = true
                                errorMessage = null
                                runCatching {
                                    val normalized = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
                                    instanceInfo = restClient.getInstanceInfo(normalized)
                                    val auth = if (isRegisterMode) {
                                        restClient.register(
                                            instanceUrl = normalized,
                                            username = username.trim(),
                                            password = password,
                                            displayName = displayName.trim().ifBlank { null },
                                            inviteToken = inviteToken.trim().ifBlank { null },
                                        )
                                    } else {
                                        restClient.login(normalized, username.trim(), password)
                                    }
                                    sessionStorage.save(normalized, auth.token)
                                    normalized to auth.token
                                }.onSuccess { (url, token) ->
                                    onAuthenticated(url, token)
                                }.onFailure { err ->
                                    errorMessage = err.message ?: "Authentication failed"
                                }
                                isLoading = false
                            }
                        },
                    )
                }
            } else if (isLoading) {
                Spacer(Modifier.height(18.dp))
                CircularProgressIndicator(
                    color = colors.accentPrimary,
                    modifier = Modifier.align(Alignment.CenterHorizontally),
                )
            }
        }
    }
}
