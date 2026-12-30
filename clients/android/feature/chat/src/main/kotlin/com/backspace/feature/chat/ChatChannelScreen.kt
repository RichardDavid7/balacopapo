package com.backspace.feature.chat

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import java.io.ByteArrayInputStream
import android.provider.OpenableColumns
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.content.MediaType
import androidx.compose.foundation.content.ReceiveContentListener
import androidx.compose.foundation.content.consume
import androidx.compose.foundation.content.contentReceiver
import androidx.compose.foundation.content.hasMediaType
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.Reply
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.AttachFile
import androidx.compose.material.icons.filled.BarChart
import androidx.compose.material.icons.filled.Block
import androidx.compose.material.icons.filled.Call
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.EmojiEmotions
import androidx.compose.material.icons.filled.Flag
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.OpenInBrowser
import androidx.compose.material.icons.filled.PersonAdd
import androidx.compose.material.icons.filled.PersonRemove
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.filled.SwapHoriz
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil.compose.AsyncImage
import coil.request.ImageRequest
import coil.size.Precision
import coil.size.Size
import com.backspace.core.designsystem.AetherAvatar
import com.backspace.core.designsystem.AetherSurfaceCard
import com.backspace.core.designsystem.AetherTheme
import com.backspace.core.model.FriendItem
import com.backspace.core.model.GifItem
import com.backspace.core.model.LastFmNowPlayingResponse
import com.backspace.core.model.LinkEmbedHelper
import com.backspace.core.model.MentionFormatter
import com.backspace.core.model.Message
import com.backspace.core.model.MessageAttachment
import com.backspace.core.model.PendingAttachmentPayload
import com.backspace.core.model.PermissionBits
import com.backspace.core.model.PollSummary
import com.backspace.core.model.PollTokenParser
import com.backspace.core.model.Role
import com.backspace.core.model.StickerItem
import com.backspace.core.model.StickerTokenParser
import com.backspace.core.model.SystemMessageFormatter
import com.backspace.core.model.UploadUrlResolver
import com.backspace.core.model.User
import com.backspace.core.model.UserMutualsResponse
import com.backspace.core.network.BackspaceApiException
import com.backspace.core.network.BackspaceRestClient
import com.backspace.core.network.BackspaceWebSocketClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.UUID
import kotlin.math.roundToInt

private val QUICK_EMOJIS = listOf("👍", "❤️", "😂", "😮", "😢", "🔥")
private val PICKER_EMOJIS = listOf(
    "😀", "😂", "🤣", "😊", "😍", "🥰", "😎", "🤩",
    "🤔", "😮", "😢", "😭", "😡", "🤯", "🥳", "😴",
    "👍", "👎", "👏", "🙌", "🤝", "🙏", "💪", "✌️",
    "❤️", "🔥", "⭐", "⚡", "🎉", "💯", "🎮", "🎧",
    "🚀", "👀", "💀", "🤡", "🫡", "🫶", "✅", "❌",
)

private data class ReactionEmojiEntry(
    val emoji: String,
    val category: String,
    val keywords: String,
)

private val REACTION_CATEGORIES = listOf(
    "Rostos",
    "Gestos",
    "Corações",
    "Objetos",
    "Símbolos",
    "Figurinhas",
)

private val REACTION_EMOJI_CATALOG: List<ReactionEmojiEntry> = listOf(
    // Rostos (35)
    ReactionEmojiEntry("😀", "Rostos", "feliz sorriso alegre grin happy"),
    ReactionEmojiEntry("😃", "Rostos", "feliz sorriso smile"),
    ReactionEmojiEntry("😄", "Rostos", "riso feliz smile"),
    ReactionEmojiEntry("😁", "Rostos", "dentes sorriso feliz"),
    ReactionEmojiEntry("😆", "Rostos", "rindo gargalhada haha"),
    ReactionEmojiEntry("😂", "Rostos", "chorando rir haha lol kkk"),
    ReactionEmojiEntry("🤣", "Rostos", "rolando rir rofl kkk"),
    ReactionEmojiEntry("😊", "Rostos", "corado feliz fofo blush"),
    ReactionEmojiEntry("😇", "Rostos", "anjo santo inocente angel"),
    ReactionEmojiEntry("🙂", "Rostos", "leve sorriso ok"),
    ReactionEmojiEntry("😉", "Rostos", "piscadinha wink"),
    ReactionEmojiEntry("😍", "Rostos", "apaixonado amor olhos coracao love"),
    ReactionEmojiEntry("🥰", "Rostos", "carinho amor fofo love"),
    ReactionEmojiEntry("😘", "Rostos", "beijo kiss"),
    ReactionEmojiEntry("😋", "Rostos", "delicia gostoso yummy"),
    ReactionEmojiEntry("😜", "Rostos", "lingua brincadeira wink tongue"),
    ReactionEmojiEntry("🤪", "Rostos", "doido louco zany crazy"),
    ReactionEmojiEntry("😎", "Rostos", "oculos descolado cool"),
    ReactionEmojiEntry("🤩", "Rostos", "estrela incrivel wow star"),
    ReactionEmojiEntry("🥳", "Rostos", "festa parabens party"),
    ReactionEmojiEntry("😏", "Rostos", "malicioso smirk"),
    ReactionEmojiEntry("😒", "Rostos", "tedio desconfiado unamused"),
    ReactionEmojiEntry("🙄", "Rostos", "revirando olhos eye roll"),
    ReactionEmojiEntry("🤔", "Rostos", "pensando duvida hmm think"),
    ReactionEmojiEntry("🤨", "Rostos", "sobrancelha suspeito sus"),
    ReactionEmojiEntry("😮", "Rostos", "surpreso uau wow"),
    ReactionEmojiEntry("😲", "Rostos", "chocado espantado"),
    ReactionEmojiEntry("🤯", "Rostos", "mente explodindo mindblown"),
    ReactionEmojiEntry("😳", "Rostos", "vergonha corado flushed"),
    ReactionEmojiEntry("🥺", "Rostos", "pidonho fofo por favor please"),
    ReactionEmojiEntry("😢", "Rostos", "triste chorando sad cry"),
    ReactionEmojiEntry("😭", "Rostos", "chorando muito triste sob"),
    ReactionEmojiEntry("😤", "Rostos", "bravo bufando"),
    ReactionEmojiEntry("😡", "Rostos", "raiva bravo furioso angry"),
    ReactionEmojiEntry("😴", "Rostos", "sono dormindo zzz sleep"),
    ReactionEmojiEntry("🤡", "Rostos", "palhaco clown"),
    ReactionEmojiEntry("💀", "Rostos", "caveira morto skull rip"),
    ReactionEmojiEntry("🫡", "Rostos", "continencia respeito salute"),
    ReactionEmojiEntry("🫣", "Rostos", "espiando vergonha peek"),
    ReactionEmojiEntry("🫠", "Rostos", "derretendo calor melt"),
    // Gestos (25)
    ReactionEmojiEntry("👍", "Gestos", "joinha legal ok sim like thumbs up"),
    ReactionEmojiEntry("👎", "Gestos", "deslike nao ruim thumbs down"),
    ReactionEmojiEntry("👏", "Gestos", "palmas parabens clap"),
    ReactionEmojiEntry("🙌", "Gestos", "comemorar maos cima yay"),
    ReactionEmojiEntry("👐", "Gestos", "maos abertas"),
    ReactionEmojiEntry("🤝", "Gestos", "aperto mao acordo handshake"),
    ReactionEmojiEntry("🙏", "Gestos", "obrigado por favor amem pray"),
    ReactionEmojiEntry("✌️", "Gestos", "paz vitoria peace"),
    ReactionEmojiEntry("🤞", "Gestos", "dedos cruzados sorte luck"),
    ReactionEmojiEntry("🤟", "Gestos", "rock amor"),
    ReactionEmojiEntry("🤘", "Gestos", "rock metal"),
    ReactionEmojiEntry("👌", "Gestos", "ok perfeito top"),
    ReactionEmojiEntry("🤌", "Gestos", "italiano chef kiss"),
    ReactionEmojiEntry("🤏", "Gestos", "pouquinho pequeno"),
    ReactionEmojiEntry("👈", "Gestos", "esquerda apontar"),
    ReactionEmojiEntry("👉", "Gestos", "direita apontar"),
    ReactionEmojiEntry("👆", "Gestos", "cima apontar"),
    ReactionEmojiEntry("👇", "Gestos", "baixo apontar"),
    ReactionEmojiEntry("✋", "Gestos", "pare mao high five"),
    ReactionEmojiEntry("👋", "Gestos", "oi tchau aceno wave"),
    ReactionEmojiEntry("🤙", "Gestos", "de boa shaka call"),
    ReactionEmojiEntry("💪", "Gestos", "forca forte treino muscle"),
    ReactionEmojiEntry("🫶", "Gestos", "coracao maos amor"),
    ReactionEmojiEntry("👀", "Gestos", "olhos olhando curioso eyes"),
    ReactionEmojiEntry("🧠", "Gestos", "cerebro inteligente brain"),
    // Corações (20)
    ReactionEmojiEntry("❤️", "Corações", "coracao vermelho amor love heart"),
    ReactionEmojiEntry("🧡", "Corações", "coracao laranja"),
    ReactionEmojiEntry("💛", "Corações", "coracao amarelo"),
    ReactionEmojiEntry("💚", "Corações", "coracao verde"),
    ReactionEmojiEntry("💙", "Corações", "coracao azul"),
    ReactionEmojiEntry("💜", "Corações", "coracao roxo"),
    ReactionEmojiEntry("🖤", "Corações", "coracao preto"),
    ReactionEmojiEntry("🤍", "Corações", "coracao branco"),
    ReactionEmojiEntry("🤎", "Corações", "coracao marrom"),
    ReactionEmojiEntry("💔", "Corações", "coracao partido triste broken"),
    ReactionEmojiEntry("❤️‍🔥", "Corações", "coracao fogo paixao"),
    ReactionEmojiEntry("💕", "Corações", "dois coracoes amor"),
    ReactionEmojiEntry("💞", "Corações", "coracoes girando"),
    ReactionEmojiEntry("💓", "Corações", "coracao batendo"),
    ReactionEmojiEntry("💗", "Corações", "coracao crescendo"),
    ReactionEmojiEntry("💖", "Corações", "coracao brilhando"),
    ReactionEmojiEntry("💘", "Corações", "coracao flecha cupido"),
    ReactionEmojiEntry("💝", "Corações", "coracao presente"),
    ReactionEmojiEntry("💋", "Corações", "beijo batom kiss"),
    ReactionEmojiEntry("💯", "Corações", "cem perfeito 100"),
    // Objetos (28)
    ReactionEmojiEntry("🔥", "Objetos", "fogo brabo top fire lit"),
    ReactionEmojiEntry("⭐", "Objetos", "estrela favorito star"),
    ReactionEmojiEntry("🌟", "Objetos", "estrela brilho"),
    ReactionEmojiEntry("✨", "Objetos", "brilho magica sparkles"),
    ReactionEmojiEntry("⚡", "Objetos", "raio rapido energia zap"),
    ReactionEmojiEntry("💥", "Objetos", "explosao boom"),
    ReactionEmojiEntry("🎉", "Objetos", "festa confete parabens party"),
    ReactionEmojiEntry("🎊", "Objetos", "confete comemoracao"),
    ReactionEmojiEntry("🎈", "Objetos", "balao festa"),
    ReactionEmojiEntry("🎁", "Objetos", "presente gift"),
    ReactionEmojiEntry("🏆", "Objetos", "trofeu campeao vitoria trophy"),
    ReactionEmojiEntry("🥇", "Objetos", "medalha ouro primeiro"),
    ReactionEmojiEntry("🎮", "Objetos", "game controle jogar videogame"),
    ReactionEmojiEntry("🎧", "Objetos", "fone musica audio"),
    ReactionEmojiEntry("🎵", "Objetos", "nota musica"),
    ReactionEmojiEntry("🎶", "Objetos", "notas musica"),
    ReactionEmojiEntry("🎤", "Objetos", "microfone cantar voz"),
    ReactionEmojiEntry("🎬", "Objetos", "filme cinema"),
    ReactionEmojiEntry("📸", "Objetos", "camera foto"),
    ReactionEmojiEntry("💻", "Objetos", "notebook computador dev codigo"),
    ReactionEmojiEntry("📱", "Objetos", "celular telefone"),
    ReactionEmojiEntry("🚀", "Objetos", "foguete lancamento rocket"),
    ReactionEmojiEntry("☕", "Objetos", "cafe coffee"),
    ReactionEmojiEntry("🍕", "Objetos", "pizza comida"),
    ReactionEmojiEntry("🍔", "Objetos", "hamburguer lanche"),
    ReactionEmojiEntry("🍺", "Objetos", "cerveja brinde"),
    ReactionEmojiEntry("🍿", "Objetos", "pipoca filme"),
    ReactionEmojiEntry("💰", "Objetos", "dinheiro grana money"),
    // Símbolos (22)
    ReactionEmojiEntry("✅", "Símbolos", "ok check feito confirmado"),
    ReactionEmojiEntry("❌", "Símbolos", "erro nao cancelar x"),
    ReactionEmojiEntry("❓", "Símbolos", "pergunta duvida interrogacao"),
    ReactionEmojiEntry("❗", "Símbolos", "atencao exclamacao importante"),
    ReactionEmojiEntry("‼️", "Símbolos", "urgente exclamacao"),
    ReactionEmojiEntry("⚠️", "Símbolos", "aviso alerta cuidado warning"),
    ReactionEmojiEntry("🚫", "Símbolos", "proibido bloqueado"),
    ReactionEmojiEntry("🔴", "Símbolos", "vermelho circulo gravando"),
    ReactionEmojiEntry("🟠", "Símbolos", "laranja circulo"),
    ReactionEmojiEntry("🟡", "Símbolos", "amarelo circulo"),
    ReactionEmojiEntry("🟢", "Símbolos", "verde circulo online"),
    ReactionEmojiEntry("🔵", "Símbolos", "azul circulo"),
    ReactionEmojiEntry("🟣", "Símbolos", "roxo circulo"),
    ReactionEmojiEntry("⭕", "Símbolos", "circulo o"),
    ReactionEmojiEntry("➕", "Símbolos", "mais adicionar"),
    ReactionEmojiEntry("➖", "Símbolos", "menos remover"),
    ReactionEmojiEntry("♾️", "Símbolos", "infinito"),
    ReactionEmojiEntry("🔔", "Símbolos", "sino notificacao"),
    ReactionEmojiEntry("🔕", "Símbolos", "silenciado mudo"),
    ReactionEmojiEntry("📌", "Símbolos", "fixado pin"),
    ReactionEmojiEntry("🔒", "Símbolos", "cadeado fechado privado"),
    ReactionEmojiEntry("🏁", "Símbolos", "bandeira chegada fim"),
)

private data class ChatProfileTarget(
    val user: User,
    val roles: List<Role> = emptyList(),
    val nickname: String? = null,
)

private data class ReportDraft(
    val targetType: String,
    val targetUserId: String?,
    val targetMessageId: String?,
    val targetLabel: String,
    val messageSnapshot: String?,
)

private val REPORT_REASONS = listOf(
    "spam" to "Spam",
    "harassment" to "Assédio",
    "hate_speech" to "Discurso de ódio",
    "nsfw" to "Conteúdo adulto",
    "impersonation" to "Falsidade ideológica",
    "foi_paia" to "Foi paia",
    "trava_zap" to "Trava zap",
    "other" to "Outro",
)

private val POLL_DURATION_OPTIONS = listOf(
    1 to "1h",
    24 to "24h",
    72 to "72h",
    168 to "7d",
)

private fun chatDayKey(timestampMs: Long): Long {
    if (timestampMs <= 0L) return -1L
    val cal = Calendar.getInstance().apply { timeInMillis = timestampMs }
    return (cal.get(Calendar.YEAR) * 1000L) + cal.get(Calendar.DAY_OF_YEAR)
}

private fun formatChatDateDivider(timestampMs: Long): String {
    if (timestampMs <= 0L) return ""
    val now = Calendar.getInstance()
    val todayKey = (now.get(Calendar.YEAR) * 1000L) + now.get(Calendar.DAY_OF_YEAR)
    val yesterday = (now.clone() as Calendar).apply { add(Calendar.DAY_OF_YEAR, -1) }
    val yesterdayKey = (yesterday.get(Calendar.YEAR) * 1000L) + yesterday.get(Calendar.DAY_OF_YEAR)
    return when (chatDayKey(timestampMs)) {
        todayKey -> "Hoje"
        yesterdayKey -> "Ontem"
        else -> SimpleDateFormat("dd/MM/yyyy", Locale.getDefault()).format(Date(timestampMs))
    }
}

@OptIn(ExperimentalFoundationApi::class, ExperimentalLayoutApi::class, ExperimentalMaterial3Api::class)
@Composable
fun ChatChannelScreen(
    instanceUrl: String,
    jwtToken: String,
    channelId: String,
    channelName: String,
    restClient: BackspaceRestClient,
    wsClient: BackspaceWebSocketClient,
    messagePlaceholder: String,
    emptyChatText: String,
    queuedLabel: String,
    replyingToPrefix: String,
    replyActionLabel: String,
    deleteActionLabel: String,
    isDm: Boolean = false,
    callConfirmTitle: String = "",
    callConfirmAction: String = "Call",
    cancelLabel: String = "Cancel",
    onStartCall: (() -> Unit)? = null,
    onOpenDm: ((dmId: String, dmTitle: String) -> Unit)? = null,
    onBack: () -> Unit,
) {
    val colors = AetherTheme.colors
    val context = LocalContext.current
    val clipboard = LocalClipboardManager.current
    val haptic = LocalHapticFeedback.current
    val density = LocalDensity.current
    val maxSwipePx = remember(density) { with(density) { 72.dp.toPx() } }
    val swipeThresholdPx = remember(density) { with(density) { 48.dp.toPx() } }
    val scope = rememberCoroutineScope()
    val snapshot by wsClient.snapshot.collectAsStateWithLifecycle()
    val allMessages = snapshot.messagesByChannel[channelId].orEmpty()
    val typingUsers = snapshot.typingByChannel[channelId].orEmpty()
    val queuedForChannel = remember(snapshot.queuedMessages, channelId) {
        snapshot.queuedMessages.filter { it.channelId == channelId }
    }
    val myUserId = snapshot.currentUser?.id
    val isInstanceAdmin = snapshot.currentUser?.isAdmin == true

    // Mapeia cores dos cargos e membros do Grupo deste canal (para cores + autocomplete @)
    val currentSpace = remember(snapshot.spaces, channelId) {
        snapshot.spaces.firstOrNull { s -> s.channels.any { it.id == channelId } }
    }
    val isSpaceAdmin = currentSpace != null && (
        PermissionBits.hasPermission(currentSpace.myPermissions, PermissionBits.ADMINISTRATOR) ||
            currentSpace.ownerId == myUserId
        )
    val canToggleMessageRetention = !isDm &&
        currentSpace != null &&
        currentSpace.allowFileRetention &&
        (
            isSpaceAdmin ||
                PermissionBits.hasPermission(currentSpace.myPermissions, PermissionBits.MANAGE_MESSAGES)
            )
    val roleColorByUserId = remember(currentSpace) {
        currentSpace?.members.orEmpty().mapNotNull { member ->
            val hex = member.highestRoleColorHex ?: return@mapNotNull null
            val parsed = runCatching { Color(android.graphics.Color.parseColor(hex)) }.getOrNull()
                ?: return@mapNotNull null
            member.userId to parsed
        }.toMap()
    }
    val roleNamesById = remember(currentSpace) {
        currentSpace?.roles.orEmpty().associate { r ->
            val parsed = r.color.takeIf { it.isNotBlank() && it != "transparent" && it != "#000000" }?.let { hex ->
                runCatching { Color(android.graphics.Color.parseColor(hex)) }.getOrNull()
            }
            r.id to (r.name to parsed)
        }
    }
    val rolePlainNamesById = remember(roleNamesById) {
        roleNamesById.mapValues { it.value.first }
    }
    val channelMessages = snapshot.messagesByChannel[channelId].orEmpty()
    val userNamesById = remember(currentSpace, snapshot.dmChannels, snapshot.currentUser, channelMessages) {
        buildMap<String, String> {
            snapshot.currentUser?.let { u ->
                put(u.id, u.displayName?.takeIf { it.isNotBlank() } ?: u.username)
            }
            snapshot.dmChannels.forEach { dm ->
                dm.members.forEach { u ->
                    put(u.id, u.displayName?.takeIf { it.isNotBlank() } ?: u.username)
                }
            }
            currentSpace?.members?.forEach { m ->
                put(m.userId, m.label)
            }
            channelMessages.forEach { msg ->
                val lbl = msg.authorLabel
                if (lbl.isNotBlank()) put(msg.userId, lbl)
            }
        }
    }
    val currentSpaceChannel = remember(currentSpace, channelId, isDm) {
        if (isDm) null else currentSpace?.channels?.firstOrNull { it.id == channelId }
    }

    val listState = rememberLazyListState()
    val timeFormatter = remember { SimpleDateFormat("dd/MM HH:mm", Locale.getDefault()) }
    val draftPrefs = remember(context) {
        context.getSharedPreferences("balacopapo_chat_drafts", Context.MODE_PRIVATE)
    }

    var draft by remember(channelId) {
        mutableStateOf(draftPrefs.getString(channelId, "") ?: "")
    }
    var replyingTo by remember { mutableStateOf<Message?>(null) }
    var editingMessage by remember { mutableStateOf<Message?>(null) }
    var selectedMessageForActions by remember { mutableStateOf<Message?>(null) }
    var reactionPickerMessage by remember { mutableStateOf<Message?>(null) }
    var messagePendingDelete by remember { mutableStateOf<Message?>(null) }
    var selectedProfileTarget by remember { mutableStateOf<ChatProfileTarget?>(null) }
    var openingProfileDm by remember { mutableStateOf(false) }
    var fullscreenImageUrl by remember { mutableStateOf<String?>(null) }
    var fullscreenVideoAttachment by remember { mutableStateOf<MessageAttachment?>(null) }
    var showCallConfirmDialog by remember { mutableStateOf(false) }
    var showMediaPicker by remember { mutableStateOf(false) }
    var showCreatePollDialog by remember { mutableStateOf(false) }
    var showComposerMenu by remember { mutableStateOf(false) }
    var expandChannelTopic by remember { mutableStateOf(false) }
    var reportTarget by remember { mutableStateOf<ReportDraft?>(null) }
    var instanceBanTarget by remember { mutableStateOf<User?>(null) }
    var showSearchDialog by remember { mutableStateOf(false) }
    var lastTypingSentMs by remember { mutableStateOf(0L) }
    var errorText by remember { mutableStateOf<String?>(null) }
    var highlightedMessageId by remember { mutableStateOf<String?>(null) }
    var pendingJumpHighlightId by remember(channelId) { mutableStateOf<String?>(null) }
    var pendingOlderAnchorId by remember(channelId) { mutableStateOf<String?>(null) }
    var isLoadingOlder by remember(channelId) { mutableStateOf(false) }
    var lastOlderLoadAtMs by remember(channelId) { mutableStateOf(0L) }
    var rateLimitedUntilMs by remember(channelId) { mutableStateOf(0L) }
    var rateLimitActive by remember(channelId) { mutableStateOf(false) }
    LaunchedEffect(rateLimitedUntilMs) {
        val remaining = rateLimitedUntilMs - System.currentTimeMillis()
        if (remaining <= 0L) {
            rateLimitActive = false
        } else {
            rateLimitActive = true
            delay(remaining)
            rateLimitActive = false
        }
    }
    var isViewingHistoricalWindow by remember(channelId) { mutableStateOf(false) }
    var suppressAutoAck by remember(channelId) { mutableStateOf(false) }
    var isUploadingAttachments by remember { mutableStateOf(false) }
    var uploadProgressText by remember { mutableStateOf<String?>(null) }
    var uploadProgressFraction by remember { mutableStateOf<Float?>(null) }
    val pendingAttachments = remember { mutableStateListOf<PendingAttachmentPayload>() }

    LaunchedEffect(channelId, draft, editingMessage) {
        if (editingMessage == null) {
            val ed = draftPrefs.edit()
            if (draft.isBlank()) ed.remove(channelId) else ed.putString(channelId, draft)
            ed.apply()
        }
    }

    val messages = remember(allMessages) {
        allMessages.sortedBy { it.createdAt }
    }
    val hasLoadOlderItem = allMessages.size >= 50 && !isViewingHistoricalWindow
    val isNearBottom by remember {
        derivedStateOf {
            val info = listState.layoutInfo
            val total = info.totalItemsCount
            if (total == 0) return@derivedStateOf true
            val lastVisible = info.visibleItemsInfo.lastOrNull()?.index ?: 0
            lastVisible >= total - 3
        }
    }

    fun jumpToMessage(targetMessageId: String) {
        val localIdx = messages.indexOfFirst { it.id == targetMessageId }
        if (localIdx >= 0) {
            val targetListIndex = localIdx + if (hasLoadOlderItem) 1 else 0
            highlightedMessageId = targetMessageId
            scope.launch {
                listState.animateScrollToItem(
                    index = targetListIndex,
                    scrollOffset = -160,
                )
            }
            return
        }
        scope.launch {
            runCatching {
                if (isDm) {
                    restClient.getDmMessagesAround(instanceUrl, jwtToken, channelId, targetMessageId)
                        .map { it.toChannelMessage() }
                } else {
                    restClient.getMessagesAround(instanceUrl, jwtToken, channelId, targetMessageId)
                }
            }.onSuccess { aroundList ->
                if (aroundList.isEmpty()) {
                    Toast.makeText(context, "Mensagem não encontrada.", Toast.LENGTH_SHORT).show()
                } else {
                    isViewingHistoricalWindow = true
                    wsClient.replaceChannelWindow(channelId, aroundList)
                    pendingJumpHighlightId = targetMessageId
                }
            }.onFailure { err ->
                errorText = err.message ?: "Erro ao localizar mensagem."
            }
        }
    }

    LaunchedEffect(highlightedMessageId) {
        if (highlightedMessageId != null) {
            delay(1_600L)
            highlightedMessageId = null
        }
    }

    LaunchedEffect(messages, pendingJumpHighlightId) {
        val targetId = pendingJumpHighlightId ?: return@LaunchedEffect
        val idx = messages.indexOfFirst { it.id == targetId }
        if (idx >= 0) {
            val targetIndex = idx + if (hasLoadOlderItem) 1 else 0
            listState.scrollToItem(
                index = targetIndex,
                scrollOffset = -160,
            )
            highlightedMessageId = targetId
            pendingJumpHighlightId = null
        }
    }

    LaunchedEffect(messages, pendingOlderAnchorId) {
        val anchorId = pendingOlderAnchorId ?: return@LaunchedEffect
        val anchorIndex = messages.indexOfFirst { it.id == anchorId }
        if (anchorIndex > 0) {
            val targetIndex = anchorIndex + if (hasLoadOlderItem) 1 else 0
            listState.scrollToItem(targetIndex)
            pendingOlderAnchorId = null
        }
    }

    fun attachUris(uris: List<Uri>) {
        if (uris.isEmpty()) return
        scope.launch {
            uris.forEach { uri ->
                runCatching { readUriMetadata(context, uri) }
                    .onSuccess { (fileName, mimeType, sizeBytes) ->
                        pendingAttachments.add(
                            PendingAttachmentPayload(
                                id = UUID.randomUUID().toString(),
                                fileName = fileName,
                                mimeType = mimeType,
                                bytes = ByteArray(0),
                                localUri = uri.toString(),
                                sizeBytes = sizeBytes,
                            ),
                        )
                    }
                    .onFailure { err -> errorText = err.message }
            }
        }
    }

    val filePickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.GetMultipleContents(),
    ) { uris -> attachUris(uris) }

    // Permite colar imagens/prints direto do teclado Android (Gboard, Samsung Keyboard, etc.)
    val receiveContentListener = remember {
        ReceiveContentListener { transferableContent ->
            if (!transferableContent.hasMediaType(MediaType.Image)) {
                return@ReceiveContentListener transferableContent
            }
            val uris = mutableListOf<Uri>()
            val remaining = transferableContent.consume { item ->
                val uri = item.uri
                if (uri != null) {
                    uris.add(uri)
                    true
                } else {
                    false
                }
            }
            attachUris(uris)
            remaining
        }
    }

    DisposableEffect(channelId) {
        wsClient.setActiveOpenChannel(channelId)
        onDispose { wsClient.setActiveOpenChannel(null) }
    }

    LaunchedEffect(channelId, isDm) {
        runCatching {
            if (isDm) {
                val history = restClient.getDmMessages(instanceUrl, jwtToken, channelId)
                wsClient.mergeChannelHistory(channelId, history.map { it.toChannelMessage() })
            } else {
                val history = restClient.getChannelMessages(instanceUrl, jwtToken, channelId)
                wsClient.mergeChannelHistory(channelId, history)
            }
        }.onFailure { err ->
            errorText = err.message
        }
    }

    val lastMessageId = messages.lastOrNull()?.id
    val lastQueuedId = queuedForChannel.lastOrNull()?.localId
    var previousLastKey by remember(channelId) { mutableStateOf<String?>(null) }

    LaunchedEffect(channelId, lastMessageId, suppressAutoAck, isViewingHistoricalWindow) {
        if (lastMessageId != null && !suppressAutoAck && !isViewingHistoricalWindow) {
            wsClient.sendChannelAck(channelId, lastMessageId)
        }
    }

    LaunchedEffect(channelId, lastMessageId, lastQueuedId) {
        val currentLastKey = lastQueuedId ?: lastMessageId
        val total = messages.size + queuedForChannel.size
        if (total > 0 && currentLastKey != null && currentLastKey != previousLastKey) {
            val isInitialLoad = previousLastKey == null
            previousLastKey = currentLastKey
            val shouldScrollToBottom = (isInitialLoad || isNearBottom || lastQueuedId != null) &&
                pendingOlderAnchorId == null &&
                pendingJumpHighlightId == null &&
                !isViewingHistoricalWindow
            if (shouldScrollToBottom) {
                val targetIndex = (total - 1) + if (hasLoadOlderItem) 1 else 0
                listState.animateScrollToItem(targetIndex)
            }
        }
    }

    // Visualizador de imagem em tela cheia (Dialog fullscreen: mantém o scroll do chat intacto e trata o Voltar)
    if (fullscreenImageUrl != null) {
        val imgUrl = fullscreenImageUrl!!
        var zoomScale by remember(imgUrl) { mutableStateOf(1f) }
        var zoomOffset by remember(imgUrl) { mutableStateOf(Offset.Zero) }
        Dialog(
            onDismissRequest = { fullscreenImageUrl = null },
            properties = DialogProperties(
                usePlatformDefaultWidth = false,
                decorFitsSystemWindows = false,
            ),
        ) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(Color.Black)
                    .statusBarsPadding()
                    .navigationBarsPadding()
                    .pointerInput(imgUrl) {
                        detectTapGestures(
                            onDoubleTap = {
                                if (zoomScale > 1.1f) {
                                    zoomScale = 1f
                                    zoomOffset = Offset.Zero
                                } else {
                                    zoomScale = 2.5f
                                }
                            },
                        )
                    }
                    .pointerInput(imgUrl) {
                        detectTransformGestures { _, pan, zoom, _ ->
                            val nextScale = (zoomScale * zoom).coerceIn(1f, 5f)
                            zoomScale = nextScale
                            zoomOffset = if (nextScale > 1f) {
                                Offset(
                                    x = (zoomOffset.x + pan.x).coerceIn(-1200f, 1200f),
                                    y = (zoomOffset.y + pan.y).coerceIn(-1200f, 1200f),
                                )
                            } else {
                                Offset.Zero
                            }
                        }
                    },
            ) {
                AsyncImage(
                    model = ImageRequest.Builder(context)
                        .data(imgUrl)
                        .size(Size.ORIGINAL)
                        .precision(Precision.EXACT)
                        .bitmapConfig(Bitmap.Config.ARGB_8888)
                        .allowHardware(false)
                        .apply {
                            if (jwtToken.isNotBlank() && UploadUrlResolver.isSameOriginAsInstance(imgUrl, instanceUrl)) {
                                addHeader("Authorization", "Bearer $jwtToken")
                            }
                        }
                        .crossfade(true)
                        .build(),
                    contentDescription = null,
                    contentScale = ContentScale.Fit,
                    modifier = Modifier
                        .fillMaxSize()
                        .graphicsLayer(
                            scaleX = zoomScale,
                            scaleY = zoomScale,
                            translationX = zoomOffset.x,
                            translationY = zoomOffset.y,
                        ),
                )
                Row(
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(16.dp),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    IconButton(
                        onClick = {
                            val inferredName = Uri.parse(imgUrl).lastPathSegment?.takeIf { it.isNotBlank() }
                                ?: "imagem_${System.currentTimeMillis()}.png"
                            saveMediaToDownloads(context, imgUrl, instanceUrl, jwtToken, inferredName, "image/*")
                        },
                        modifier = Modifier
                            .clip(CircleShape)
                            .background(Color.Black.copy(alpha = 0.65f)),
                    ) {
                        Icon(Icons.Default.Download, contentDescription = "Salvar imagem", tint = Color.White)
                    }
                    IconButton(
                        onClick = {
                            runCatching {
                                val parsed = Uri.parse(imgUrl)
                                val scheme = parsed.scheme?.lowercase()
                                if (scheme == "https" || scheme == "http") {
                                    context.startActivity(Intent(Intent.ACTION_VIEW, parsed))
                                }
                            }
                        },
                        modifier = Modifier
                            .clip(CircleShape)
                            .background(Color.Black.copy(alpha = 0.65f)),
                    ) {
                        Icon(Icons.Default.OpenInBrowser, contentDescription = "Open", tint = Color.White)
                    }
                    IconButton(
                        onClick = { fullscreenImageUrl = null },
                        modifier = Modifier
                            .clip(CircleShape)
                            .background(Color.Black.copy(alpha = 0.65f)),
                    ) {
                        Icon(Icons.Default.Close, contentDescription = "Close", tint = Color.White)
                    }
                }
            }
        }
    }

    val videoAtt = fullscreenVideoAttachment
    if (videoAtt != null) {
        val videoUrl = videoAtt.resolvedFileUrl(instanceUrl)
        if (videoUrl.isNotBlank()) {
            FullscreenVideoDialog(
                url = videoUrl,
                instanceUrl = instanceUrl,
                jwtToken = jwtToken,
                fileName = videoAtt.displayName,
                onDownload = {
                    saveMediaToDownloads(context, videoUrl, instanceUrl, jwtToken, videoAtt.displayName, videoAtt.mimetype)
                },
                onDismiss = { fullscreenVideoAttachment = null },
            )
        } else {
            fullscreenVideoAttachment = null
        }
    }

    if (showSearchDialog) {
        ChatServerSearchDialog(
            instanceUrl = instanceUrl,
            jwtToken = jwtToken,
            channelId = channelId,
            isDm = isDm,
            restClient = restClient,
            onJumpToMessage = { targetId -> jumpToMessage(targetId) },
            onDismiss = { showSearchDialog = false },
        )
    }

    if (showMediaPicker) {
        MediaPickerDialog(
            instanceUrl = instanceUrl,
            jwtToken = jwtToken,
            restClient = restClient,
            onInsertEmoji = { emoji ->
                draft += emoji
                showMediaPicker = false
            },
            onSendUrl = { mediaUrl ->
                showMediaPicker = false
                wsClient.enqueueOrSendMessage(
                    channelId = channelId,
                    content = mediaUrl,
                    replyToId = replyingTo?.id,
                    isDm = isDm,
                )
                replyingTo = null
            },
            onDismiss = { showMediaPicker = false },
        )
    }

    if (showCallConfirmDialog && onStartCall != null) {
        AlertDialog(
            onDismissRequest = { showCallConfirmDialog = false },
            containerColor = colors.bgChannel,
            title = { Text(callConfirmTitle.ifBlank { channelName }, color = colors.textPrimary) },
            text = { Text(channelName, color = colors.textSecondary) },
            confirmButton = {
                TextButton(
                    onClick = {
                        showCallConfirmDialog = false
                        onStartCall()
                    },
                ) {
                    Text(callConfirmAction, color = colors.accentMint)
                }
            },
            dismissButton = {
                TextButton(onClick = { showCallConfirmDialog = false }) {
                    Text(cancelLabel, color = colors.textSecondary)
                }
            },
        )
    }

    val currentDm = remember(snapshot.dmChannels, channelId, isDm) {
        if (isDm) snapshot.dmChannels.firstOrNull { it.id == channelId } else null
    }
    val isGroupDm = currentDm != null && (currentDm.isGroup || currentDm.members.size > 2)
    val otherDmUser = remember(currentDm, isGroupDm, myUserId) {
        if (currentDm != null && !isGroupDm) {
            currentDm.members.firstOrNull { it.id != myUserId } ?: currentDm.members.firstOrNull()
        } else {
            null
        }
    }
    var showGroupDmMembersDialog by remember { mutableStateOf(false) }

    if (showGroupDmMembersDialog && isGroupDm && currentDm != null) {
        val groupMembers = currentDm.members
        val isDmOwner = !myUserId.isNullOrBlank() && currentDm.ownerId == myUserId
        var editGroupName by remember(currentDm.id, currentDm.name) { mutableStateOf(currentDm.name.orEmpty()) }
        var friendsForGroup by remember(currentDm.id) { mutableStateOf<List<FriendItem>>(emptyList()) }
        var groupBusy by remember { mutableStateOf(false) }

        LaunchedEffect(currentDm.id) {
            runCatching { restClient.getFriends(instanceUrl, jwtToken) }
                .onSuccess { friendsForGroup = it }
        }
        val memberIdSet = remember(groupMembers) { groupMembers.map { it.id }.toSet() }
        val addableFriends = remember(friendsForGroup, memberIdSet) {
            friendsForGroup.filter { it.targetUserId !in memberIdSet }
        }

        AlertDialog(
            onDismissRequest = { if (!groupBusy) showGroupDmMembersDialog = false },
            containerColor = colors.bgChannel,
            title = {
                Text(
                    text = "Grupo Direto (${groupMembers.size})",
                    color = colors.textPrimary,
                    style = MaterialTheme.typography.titleMedium,
                )
            },
            text = {
                Column(
                    modifier = Modifier
                        .heightIn(max = 400.dp)
                        .verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        OutlinedTextField(
                            value = editGroupName,
                            onValueChange = { editGroupName = it },
                            label = { Text("Nome do Grupo Direto") },
                            singleLine = true,
                            enabled = !groupBusy,
                            modifier = Modifier.weight(1f),
                        )
                        TextButton(
                            enabled = !groupBusy,
                            onClick = {
                                scope.launch {
                                    groupBusy = true
                                    runCatching {
                                        val updated = restClient.updateGroupDm(
                                            instanceUrl = instanceUrl,
                                            token = jwtToken,
                                            dmId = currentDm.id,
                                            name = editGroupName.trim().ifBlank { null },
                                            includeName = true,
                                        )
                                        wsClient.addOrUpdateDmChannel(updated)
                                    }.onSuccess {
                                        Toast.makeText(context, "Nome atualizado!", Toast.LENGTH_SHORT).show()
                                    }.onFailure { err -> errorText = err.message }
                                    groupBusy = false
                                }
                            },
                        ) {
                            Text("Salvar", color = colors.accentPrimary)
                        }
                    }

                    HorizontalDivider(color = colors.borderSoft)
                    groupMembers.forEach { member ->
                        val memberIsOwner = member.id == currentDm.ownerId
                        Surface(
                            color = colors.bgElevated,
                            shape = RoundedCornerShape(10.dp),
                            border = BorderStroke(1.dp, colors.borderSoft),
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable {
                                    showGroupDmMembersDialog = false
                                    selectedProfileTarget = ChatProfileTarget(user = member)
                                },
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween,
                            ) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                                    modifier = Modifier.weight(1f),
                                ) {
                                    AetherAvatar(
                                        imageUrl = member.avatarUrl(instanceUrl),
                                        fallbackLabel = member.label,
                                        size = 34.dp,
                                        status = member.status,
                                    )
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(
                                            text = if (memberIsOwner) "${member.label} ★" else member.label,
                                            style = MaterialTheme.typography.titleSmall,
                                            color = colors.textPrimary,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                        Text(
                                            text = if (memberIsOwner) "Dono · @${member.username}" else "@${member.username}",
                                            style = MaterialTheme.typography.bodySmall,
                                            color = colors.textSecondary,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                    }
                                }
                                if (isDmOwner && member.id != myUserId) {
                                    Row {
                                        IconButton(
                                            enabled = !groupBusy,
                                            onClick = {
                                                scope.launch {
                                                    groupBusy = true
                                                    runCatching {
                                                        restClient.transferGroupDmOwner(instanceUrl, jwtToken, currentDm.id, member.id)
                                                        wsClient.addOrUpdateDmChannel(currentDm.copy(ownerId = member.id))
                                                    }.onSuccess {
                                                        Toast.makeText(context, "Posse transferida para ${member.label}.", Toast.LENGTH_SHORT).show()
                                                    }.onFailure { err -> errorText = err.message }
                                                    groupBusy = false
                                                }
                                            },
                                        ) {
                                            Icon(Icons.Default.SwapHoriz, contentDescription = "Transferir posse", tint = colors.accentAmber, modifier = Modifier.size(18.dp))
                                        }
                                        IconButton(
                                            enabled = !groupBusy,
                                            onClick = {
                                                scope.launch {
                                                    groupBusy = true
                                                    runCatching {
                                                        restClient.kickGroupDmMember(instanceUrl, jwtToken, currentDm.id, member.id)
                                                        wsClient.addOrUpdateDmChannel(
                                                            currentDm.copy(members = currentDm.members.filterNot { it.id == member.id }),
                                                        )
                                                    }.onSuccess {
                                                        Toast.makeText(context, "${member.label} removido.", Toast.LENGTH_SHORT).show()
                                                    }.onFailure { err -> errorText = err.message }
                                                    groupBusy = false
                                                }
                                            },
                                        ) {
                                            Icon(Icons.Default.PersonRemove, contentDescription = "Expulsar", tint = colors.accentPeach, modifier = Modifier.size(18.dp))
                                        }
                                    }
                                }
                            }
                        }
                    }

                    if (addableFriends.isNotEmpty() && groupMembers.size < 10) {
                        HorizontalDivider(color = colors.borderSoft)
                        Text("ADICIONAR AMIGOS", style = MaterialTheme.typography.labelSmall, color = colors.textTertiary)
                        addableFriends.take(6).forEach { fr ->
                            val u = fr.resolvedUser
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween,
                            ) {
                                Text(u.label, color = colors.textPrimary, style = MaterialTheme.typography.bodySmall, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
                                IconButton(
                                    enabled = !groupBusy,
                                    onClick = {
                                        scope.launch {
                                            groupBusy = true
                                            runCatching {
                                                val updated = restClient.addGroupDmMember(instanceUrl, jwtToken, currentDm.id, fr.targetUserId)
                                                wsClient.addOrUpdateDmChannel(updated)
                                            }.onSuccess {
                                                Toast.makeText(context, "${u.label} adicionado!", Toast.LENGTH_SHORT).show()
                                            }.onFailure { err -> errorText = err.message }
                                            groupBusy = false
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
                        enabled = !groupBusy,
                        border = BorderStroke(1.dp, colors.accentPeach.copy(alpha = 0.6f)),
                        modifier = Modifier.fillMaxWidth(),
                        onClick = {
                            scope.launch {
                                groupBusy = true
                                runCatching {
                                    restClient.leaveGroupDm(instanceUrl, jwtToken, currentDm.id)
                                    wsClient.removeDmChannelLocal(currentDm.id)
                                }.onSuccess {
                                    showGroupDmMembersDialog = false
                                    onBack()
                                }.onFailure { err -> errorText = err.message }
                                groupBusy = false
                            }
                        },
                    ) {
                        Text("Sair do Grupo Direto", color = colors.accentPeach)
                    }
                }
            },
            confirmButton = {
                TextButton(enabled = !groupBusy, onClick = { showGroupDmMembersDialog = false }) {
                    Text("Fechar", color = colors.textSecondary)
                }
            },
        )
    }

    fun resolveProfileTarget(msg: Message): ChatProfileTarget? {
        val uid = msg.user?.id?.takeIf { it.isNotBlank() }
            ?: msg.userId.takeIf { it.isNotBlank() }
            ?: return null
        val spaceMember = currentSpace?.members?.firstOrNull { it.userId == uid || it.user?.id == uid }
            ?: snapshot.spaces.asSequence()
                .flatMap { it.members.asSequence() }
                .firstOrNull { it.userId == uid || it.user?.id == uid }
        val dmMember = currentDm?.members?.firstOrNull { it.id == uid }
            ?: snapshot.dmChannels.asSequence()
                .flatMap { it.members.asSequence() }
                .firstOrNull { it.id == uid }
        val resolvedUser = spaceMember?.user
            ?: dmMember
            ?: (if (uid == myUserId) snapshot.currentUser else null)
            ?: msg.user
            ?: User(
                id = uid,
                username = msg.authorLabel,
                displayName = msg.authorLabel,
            )
        val memberRoles = if (currentSpace != null && spaceMember != null && currentSpace.members.any { it.userId == spaceMember.userId }) {
            spaceMember.roles.filter { !it.isEveryone }.sortedByDescending { it.position }
        } else {
            emptyList()
        }
        return ChatProfileTarget(
            user = resolvedUser,
            roles = memberRoles,
            nickname = if (currentSpace != null) spaceMember?.nickname else null,
        )
    }

    // Diálogo de Perfil do Usuário (ao tocar no avatar ou nome do autor)
    selectedProfileTarget?.let { target ->
        val profileUser = target.user
        val displayTitle = target.nickname?.takeIf { it.isNotBlank() } ?: profileUser.label
        val bannerUrl = profileUser.bannerUrl(instanceUrl)
        val bannerAccentColor = remember(profileUser.accentColor, colors.accentPrimary) {
            profileUser.accentColor
                ?.takeIf { it.isNotBlank() }
                ?.let { hex -> runCatching { Color(android.graphics.Color.parseColor(hex)) }.getOrNull() }
                ?: colors.accentPrimary.copy(alpha = 0.35f)
        }
        val isCurrentOneToOneDm = isDm &&
            currentDm != null &&
            !currentDm.isGroup &&
            currentDm.members.any { it.id == profileUser.id }
        val canSendDm = onOpenDm != null &&
            profileUser.id.isNotBlank() &&
            profileUser.id != myUserId &&
            !isCurrentOneToOneDm

        var lastFm by remember(profileUser.id) { mutableStateOf<LastFmNowPlayingResponse?>(null) }
        var mutuals by remember(profileUser.id) { mutableStateOf<UserMutualsResponse?>(null) }
        var profileTab by remember(profileUser.id) { mutableIntStateOf(0) }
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
                if (!openingProfileDm) selectedProfileTarget = null
            },
            containerColor = colors.bgChannel,
            title = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(64.dp)
                            .clip(RoundedCornerShape(12.dp))
                            .background(bannerAccentColor),
                    ) {
                        if (!bannerUrl.isNullOrBlank()) {
                            AsyncImage(
                                model = ImageRequest.Builder(context)
                                    .data(bannerUrl)
                                    .apply {
                                        if (jwtToken.isNotBlank() && UploadUrlResolver.isSameOriginAsInstance(bannerUrl, instanceUrl)) {
                                            addHeader("Authorization", "Bearer $jwtToken")
                                        }
                                    }
                                    .crossfade(true)
                                    .build(),
                                contentDescription = null,
                                contentScale = ContentScale.Crop,
                                modifier = Modifier.fillMaxSize(),
                            )
                        }
                    }
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        AetherAvatar(
                            imageUrl = profileUser.avatarUrl(instanceUrl),
                            fallbackLabel = displayTitle,
                            size = 56.dp,
                            status = profileUser.status,
                        )
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = displayTitle,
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
                            Text("Nenhum amigo em comum.", style = MaterialTheme.typography.bodySmall, color = colors.textTertiary)
                        } else {
                            mFriends.forEach { mf ->
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clickable { selectedProfileTarget = ChatProfileTarget(user = mf) }
                                        .padding(vertical = 3.dp),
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
                            Text("Nenhum Grupo em comum.", style = MaterialTheme.typography.bodySmall, color = colors.textTertiary)
                        } else {
                            mSpaces.forEach { ms ->
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(vertical = 3.dp),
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
                    if (target.roles.isNotEmpty()) {
                        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            Text(
                                text = "CARGOS",
                                style = MaterialTheme.typography.labelSmall,
                                color = colors.textTertiary,
                            )
                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                target.roles.forEach { role ->
                                    val roleColor = role.color
                                        .takeIf { it.isNotBlank() && it != "#000000" && it != "transparent" }
                                        ?.let { hex -> runCatching { Color(android.graphics.Color.parseColor(hex)) }.getOrNull() }
                                        ?: colors.accentPrimary
                                    Surface(
                                        color = roleColor.copy(alpha = 0.16f),
                                        shape = RoundedCornerShape(999.dp),
                                        border = BorderStroke(1.dp, roleColor.copy(alpha = 0.45f)),
                                    ) {
                                        Row(
                                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(5.dp),
                                        ) {
                                            Box(
                                                modifier = Modifier
                                                    .size(7.dp)
                                                    .clip(CircleShape)
                                                    .background(roleColor),
                                            )
                                            Text(
                                                text = role.name,
                                                style = MaterialTheme.typography.labelSmall,
                                                color = colors.textPrimary,
                                            )
                                        }
                                    }
                                }
                            }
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
                                            val scheme = parsed.scheme?.lowercase()
                                            if (scheme == "https" || scheme == "http") {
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
                    if (customStatus.isNullOrBlank() && bio.isNullOrBlank() && target.roles.isEmpty() && profileUser.socialConnections.isEmpty() && !hasTrack) {
                        Text(
                            text = "Status: ${profileUser.status}",
                            style = MaterialTheme.typography.bodySmall,
                            color = colors.textTertiary,
                        )
                    }
                    }
                    if (!isDm && profileUser.id.isNotBlank() && profileUser.id != myUserId) {
                        Surface(
                            color = colors.accentSky.copy(alpha = 0.12f),
                            shape = RoundedCornerShape(10.dp),
                            border = BorderStroke(1.dp, colors.accentSky.copy(alpha = 0.35f)),
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(10.dp))
                                .clickable {
                                    wsClient.sendChannelPoke(channelId, profileUser.id)
                                    selectedProfileTarget = null
                                    Toast.makeText(context, "Você cutucou ${profileUser.label}!", Toast.LENGTH_SHORT).show()
                                },
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 12.dp, vertical = 9.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                Icon(
                                    imageVector = Icons.Default.Notifications,
                                    contentDescription = null,
                                    tint = colors.accentSky,
                                    modifier = Modifier.size(18.dp),
                                )
                                Text(
                                    text = "Cutucar no canal",
                                    style = MaterialTheme.typography.labelLarge,
                                    color = colors.accentSky,
                                )
                            }
                        }
                    }
                    if (profileUser.id.isNotBlank() && profileUser.id != myUserId) {
                        HorizontalDivider(color = colors.borderSoft)
                        Surface(
                            color = colors.accentAmber.copy(alpha = 0.12f),
                            shape = RoundedCornerShape(10.dp),
                            border = BorderStroke(1.dp, colors.accentAmber.copy(alpha = 0.35f)),
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(10.dp))
                                .clickable {
                                    selectedProfileTarget = null
                                    reportTarget = ReportDraft(
                                        targetType = "user",
                                        targetUserId = profileUser.id,
                                        targetMessageId = null,
                                        targetLabel = profileUser.label,
                                        messageSnapshot = null,
                                    )
                                },
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 12.dp, vertical = 9.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                Icon(
                                    imageVector = Icons.Default.Flag,
                                    contentDescription = null,
                                    tint = colors.accentAmber,
                                    modifier = Modifier.size(18.dp),
                                )
                                Text(
                                    text = "Denunciar usuário",
                                    style = MaterialTheme.typography.labelLarge,
                                    color = colors.accentAmber,
                                )
                            }
                        }
                        if (isInstanceAdmin) {
                            Surface(
                                color = colors.accentPeach.copy(alpha = 0.12f),
                                shape = RoundedCornerShape(10.dp),
                                border = BorderStroke(1.dp, colors.accentPeach.copy(alpha = 0.45f)),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(10.dp))
                                    .clickable {
                                        selectedProfileTarget = null
                                        instanceBanTarget = profileUser
                                    },
                            ) {
                                Row(
                                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 9.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    Icon(
                                        imageVector = Icons.Default.Block,
                                        contentDescription = null,
                                        tint = colors.accentPeach,
                                        modifier = Modifier.size(18.dp),
                                    )
                                    Text(
                                        text = "Banir da Instância",
                                        style = MaterialTheme.typography.labelLarge,
                                        color = colors.accentPeach,
                                    )
                                }
                            }
                        }
                    }
                }
            },
            confirmButton = {
                if (canSendDm) {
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
                                    selectedProfileTarget = null
                                    onOpenDm?.invoke(dm.id, dm.displayTitle(myUserId))
                                }.onFailure { err ->
                                    openingProfileDm = false
                                    errorText = err.message
                                }
                            }
                        },
                    ) {
                        Text(
                            text = if (openingProfileDm) "Abrindo..." else "Enviar mensagem (DM)",
                            color = colors.accentPrimary,
                        )
                    }
                }
            },
            dismissButton = {
                TextButton(
                    enabled = !openingProfileDm,
                    onClick = { selectedProfileTarget = null },
                ) {
                    Text("Fechar", color = colors.textSecondary)
                }
            },
        )
    }

    // Menu de interações da mensagem (ModalBottomSheet com reações rápidas + ações)
    selectedMessageForActions?.let { targetMsg ->
        val isAuthor = targetMsg.userId == myUserId
        val canDeleteTarget = isAuthor ||
            isSpaceAdmin ||
            PermissionBits.hasPermission(currentSpace?.myPermissions, PermissionBits.MANAGE_MESSAGES)
        val previewBody = when {
            StickerTokenParser.extractImageUrl(targetMsg.safeContent) != null -> "🖼️ Figurinha"
            PollTokenParser.extractPollId(targetMsg.safeContent) != null -> "📊 Enquete"
            targetMsg.safeContent.isNotBlank() -> targetMsg.safeContent
            targetMsg.attachments.isNotEmpty() -> "📎 Anexo (${targetMsg.attachments.size})"
            else -> ""
        }
        val actionSheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

        ModalBottomSheet(
            onDismissRequest = { selectedMessageForActions = null },
            sheetState = actionSheetState,
            containerColor = colors.bgChannel,
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .navigationBarsPadding()
                    .padding(horizontal = 20.dp)
                    .padding(bottom = 16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                // Prévia da mensagem no topo
                Surface(
                    color = colors.bgElevated,
                    shape = RoundedCornerShape(12.dp),
                    border = BorderStroke(1.dp, colors.borderSoft),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                        verticalArrangement = Arrangement.spacedBy(2.dp),
                    ) {
                        Text(
                            text = targetMsg.authorLabel,
                            style = MaterialTheme.typography.titleSmall,
                            fontWeight = FontWeight.SemiBold,
                            color = colors.textPrimary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        if (previewBody.isNotBlank()) {
                            Text(
                                text = previewBody,
                                style = MaterialTheme.typography.bodySmall,
                                color = colors.textSecondary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                }

                // Faixa de reações rápidas em círculos + botão ➕ para seletor completo
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    QUICK_EMOJIS.forEach { emoji ->
                        val alreadyReacted = targetMsg.reactions.any {
                            it.userId == myUserId && it.emoji == emoji
                        }
                        Surface(
                            color = if (alreadyReacted) {
                                colors.accentPrimary.copy(alpha = 0.28f)
                            } else {
                                colors.bgElevated
                            },
                            shape = CircleShape,
                            border = BorderStroke(
                                width = 1.dp,
                                color = if (alreadyReacted) colors.accentPrimary else colors.borderSoft,
                            ),
                            modifier = Modifier
                                .size(40.dp)
                                .clip(CircleShape)
                                .clickable {
                                    if (alreadyReacted) {
                                        wsClient.sendReactionRemove(targetMsg.id, emoji)
                                    } else {
                                        wsClient.sendReactionAdd(targetMsg.id, emoji)
                                    }
                                    selectedMessageForActions = null
                                },
                        ) {
                            Box(contentAlignment = Alignment.Center) {
                                Text(
                                    text = emoji,
                                    style = MaterialTheme.typography.titleMedium,
                                )
                            }
                        }
                    }

                    Surface(
                        color = colors.bgElevated,
                        shape = CircleShape,
                        border = BorderStroke(1.dp, colors.borderSoft),
                        modifier = Modifier
                            .size(40.dp)
                            .clip(CircleShape)
                            .clickable {
                                selectedMessageForActions = null
                                reactionPickerMessage = targetMsg
                            },
                    ) {
                        Box(contentAlignment = Alignment.Center) {
                            Icon(
                                imageVector = Icons.Default.Add,
                                contentDescription = "Mais reações",
                                tint = colors.textPrimary,
                                modifier = Modifier.size(20.dp),
                            )
                        }
                    }
                }

                HorizontalDivider(color = colors.borderSoft)

                // Lista estilizada de ações
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(10.dp))
                            .clickable {
                                replyingTo = targetMsg
                                editingMessage = null
                                selectedMessageForActions = null
                            }
                            .padding(horizontal = 8.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(
                            imageVector = Icons.AutoMirrored.Filled.Reply,
                            contentDescription = null,
                            tint = colors.accentSky,
                            modifier = Modifier.size(22.dp),
                        )
                        Spacer(Modifier.width(14.dp))
                        Text(
                            text = "Responder",
                            style = MaterialTheme.typography.bodyLarge,
                            color = colors.textPrimary,
                        )
                    }

                    if (targetMsg.safeContent.isNotBlank()) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(10.dp))
                                .clickable {
                                    clipboard.setText(AnnotatedString(targetMsg.safeContent))
                                    selectedMessageForActions = null
                                }
                                .padding(horizontal = 8.dp, vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Icon(
                                imageVector = Icons.Default.ContentCopy,
                                contentDescription = null,
                                tint = colors.textSecondary,
                                modifier = Modifier.size(22.dp),
                            )
                            Spacer(Modifier.width(14.dp))
                            Text(
                                text = "Copiar texto",
                                style = MaterialTheme.typography.bodyLarge,
                                color = colors.textPrimary,
                            )
                        }
                    }

                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(10.dp))
                            .clickable {
                                suppressAutoAck = true
                                wsClient.sendMarkUnread(channelId, targetMsg.id)
                                selectedMessageForActions = null
                                Toast.makeText(context, "Marcada como não lida.", Toast.LENGTH_SHORT).show()
                            }
                            .padding(horizontal = 8.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(
                            imageVector = Icons.Default.Schedule,
                            contentDescription = null,
                            tint = colors.accentSky,
                            modifier = Modifier.size(22.dp),
                        )
                        Spacer(Modifier.width(14.dp))
                        Text(
                            text = "Marcar como não lida",
                            style = MaterialTheme.typography.bodyLarge,
                            color = colors.textPrimary,
                        )
                    }

                    val collectibleStickerId = StickerTokenParser.extractStickerId(targetMsg.safeContent)
                    if (collectibleStickerId != null) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(10.dp))
                                .clickable {
                                    val tokenToCollect = targetMsg.safeContent.trim()
                                    selectedMessageForActions = null
                                    scope.launch {
                                        runCatching {
                                            restClient.collectSticker(
                                                instanceUrl = instanceUrl,
                                                token = jwtToken,
                                                stickerId = collectibleStickerId,
                                                stickerToken = tokenToCollect,
                                                name = "Figurinha ${collectibleStickerId.take(6)}",
                                            )
                                        }.onSuccess {
                                            Toast.makeText(context, "Figurinha salva na sua coleção!", Toast.LENGTH_SHORT).show()
                                        }.onFailure { err ->
                                            Toast.makeText(context, err.message ?: "Não foi possível salvar figurinha.", Toast.LENGTH_SHORT).show()
                                        }
                                    }
                                }
                                .padding(horizontal = 8.dp, vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Icon(
                                imageVector = Icons.Default.Star,
                                contentDescription = null,
                                tint = colors.accentAmber,
                                modifier = Modifier.size(22.dp),
                            )
                            Spacer(Modifier.width(14.dp))
                            Text(
                                text = "Coletar figurinha",
                                style = MaterialTheme.typography.bodyLarge,
                                color = colors.textPrimary,
                            )
                        }
                    }

                    if (isAuthor) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(10.dp))
                                .clickable {
                                    editingMessage = targetMsg
                                    replyingTo = null
                                    draft = targetMsg.safeContent
                                    selectedMessageForActions = null
                                }
                                .padding(horizontal = 8.dp, vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Icon(
                                imageVector = Icons.Default.Edit,
                                contentDescription = null,
                                tint = colors.accentAmber,
                                modifier = Modifier.size(22.dp),
                            )
                            Spacer(Modifier.width(14.dp))
                            Text(
                                text = "Editar mensagem",
                                style = MaterialTheme.typography.bodyLarge,
                                color = colors.textPrimary,
                            )
                        }
                    }

                    if (canToggleMessageRetention) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(10.dp))
                                .clickable {
                                    val targetId = targetMsg.id
                                    val nextRetain = !targetMsg.retainFiles
                                    selectedMessageForActions = null
                                    scope.launch {
                                        runCatching {
                                            val updated = restClient.setMessageRetainFiles(
                                                instanceUrl = instanceUrl,
                                                token = jwtToken,
                                                messageId = targetId,
                                                retainFiles = nextRetain,
                                            )
                                            wsClient.updateLocalMessage(channelId, updated)
                                        }.onFailure { err -> errorText = err.message }
                                    }
                                }
                                .padding(horizontal = 8.dp, vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Icon(
                                imageVector = Icons.Default.Lock,
                                contentDescription = null,
                                tint = colors.accentMint,
                                modifier = Modifier.size(22.dp),
                            )
                            Spacer(Modifier.width(14.dp))
                            Text(
                                text = if (targetMsg.retainFiles) {
                                    "Remover proteção de arquivos"
                                } else {
                                    "Proteger arquivos (Retenção)"
                                },
                                style = MaterialTheme.typography.bodyLarge,
                                color = colors.textPrimary,
                            )
                        }
                    }

                    if (!isAuthor) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(10.dp))
                                .clickable {
                                    selectedMessageForActions = null
                                    reportTarget = ReportDraft(
                                        targetType = "message",
                                        targetUserId = targetMsg.userId.ifBlank { null },
                                        targetMessageId = targetMsg.id,
                                        targetLabel = targetMsg.authorLabel,
                                        messageSnapshot = targetMsg.safeContent.take(300),
                                    )
                                }
                                .padding(horizontal = 8.dp, vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Icon(
                                imageVector = Icons.Default.Flag,
                                contentDescription = null,
                                tint = colors.accentAmber,
                                modifier = Modifier.size(22.dp),
                            )
                            Spacer(Modifier.width(14.dp))
                            Text(
                                text = "Denunciar mensagem",
                                style = MaterialTheme.typography.bodyLarge,
                                color = colors.accentAmber,
                            )
                        }
                    }

                    if (canDeleteTarget) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(10.dp))
                                .clickable {
                                    selectedMessageForActions = null
                                    messagePendingDelete = targetMsg
                                }
                                .padding(horizontal = 8.dp, vertical = 12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Icon(
                                imageVector = Icons.Default.Delete,
                                contentDescription = null,
                                tint = colors.accentPeach,
                                modifier = Modifier.size(22.dp),
                            )
                            Spacer(Modifier.width(14.dp))
                            Text(
                                text = "Apagar mensagem",
                                style = MaterialTheme.typography.bodyLarge,
                                color = colors.accentPeach,
                            )
                        }
                    }
                }
            }
        }
    }

    // Seletor completo de emojis e figurinhas para reação
    reactionPickerMessage?.let { targetMsg ->
        ReactionEmojiPickerSheet(
            instanceUrl = instanceUrl,
            jwtToken = jwtToken,
            restClient = restClient,
            onSelectReaction = { emoji ->
                wsClient.sendReactionAdd(targetMsg.id, emoji)
                reactionPickerMessage = null
            },
            onDismiss = { reactionPickerMessage = null },
        )
    }

    messagePendingDelete?.let { msgToDelete ->
        AlertDialog(
            onDismissRequest = { messagePendingDelete = null },
            containerColor = colors.bgChannel,
            title = { Text("Apagar mensagem?", color = colors.textPrimary) },
            text = {
                Text(
                    text = "Tem certeza que deseja apagar esta mensagem? Esta ação não pode ser desfeita.",
                    color = colors.textSecondary,
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        val msgId = msgToDelete.id
                        messagePendingDelete = null
                        scope.launch {
                            runCatching {
                                if (isDm) {
                                    restClient.deleteDmMessage(instanceUrl, jwtToken, msgId)
                                } else {
                                    restClient.deleteMessage(instanceUrl, jwtToken, msgId)
                                }
                                wsClient.removeLocalMessage(channelId, msgId)
                            }.onFailure { err -> errorText = err.message }
                        }
                    },
                ) {
                    Text(deleteActionLabel, color = colors.accentPeach)
                }
            },
            dismissButton = {
                TextButton(onClick = { messagePendingDelete = null }) {
                    Text(cancelLabel, color = colors.textSecondary)
                }
            },
        )
    }

    reportTarget?.let { draftReport ->
        var selectedReason by remember(draftReport) { mutableStateOf(REPORT_REASONS.first().first) }
        var reportDetails by remember(draftReport) { mutableStateOf("") }
        var submittingReport by remember(draftReport) { mutableStateOf(false) }

        AlertDialog(
            onDismissRequest = { if (!submittingReport) reportTarget = null },
            containerColor = colors.bgChannel,
            title = {
                Text(
                    text = "Denunciar",
                    color = colors.textPrimary,
                    style = MaterialTheme.typography.titleMedium,
                )
            },
            text = {
                Column(
                    modifier = Modifier.verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Text(
                        text = if (draftReport.targetType == "message") {
                            "Mensagem de ${draftReport.targetLabel}"
                        } else {
                            "Usuário: ${draftReport.targetLabel}"
                        },
                        style = MaterialTheme.typography.labelLarge,
                        color = colors.accentAmber,
                    )
                    val snapshotPreview = draftReport.messageSnapshot
                    if (!snapshotPreview.isNullOrBlank()) {
                        Surface(
                            color = colors.bgElevated,
                            shape = RoundedCornerShape(8.dp),
                            border = BorderStroke(1.dp, colors.borderSoft),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text(
                                text = snapshotPreview,
                                style = MaterialTheme.typography.bodySmall,
                                color = colors.textSecondary,
                                maxLines = 3,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                            )
                        }
                    }
                    Text(
                        text = "Motivo",
                        style = MaterialTheme.typography.labelMedium,
                        color = colors.textSecondary,
                    )
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        REPORT_REASONS.forEach { (key, label) ->
                            FilterChip(
                                selected = selectedReason == key,
                                onClick = { if (!submittingReport) selectedReason = key },
                                label = { Text(label) },
                            )
                        }
                    }
                    OutlinedTextField(
                        value = reportDetails,
                        onValueChange = { reportDetails = it },
                        placeholder = { Text("Detalhes adicionais (opcional)") },
                        enabled = !submittingReport,
                        minLines = 2,
                        maxLines = 4,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            },
            confirmButton = {
                TextButton(
                    enabled = !submittingReport,
                    onClick = {
                        submittingReport = true
                        scope.launch {
                            runCatching {
                                restClient.createReport(
                                    instanceUrl = instanceUrl,
                                    token = jwtToken,
                                    targetType = draftReport.targetType,
                                    reason = selectedReason,
                                    targetUserId = draftReport.targetUserId,
                                    targetMessageId = draftReport.targetMessageId,
                                    channelId = channelId,
                                    spaceId = currentSpace?.id,
                                    details = reportDetails.trim().ifBlank { null },
                                    messageSnapshot = draftReport.messageSnapshot,
                                )
                            }.onSuccess {
                                submittingReport = false
                                reportTarget = null
                                Toast.makeText(
                                    context,
                                    "Denúncia enviada com sucesso",
                                    Toast.LENGTH_SHORT,
                                ).show()
                            }.onFailure { err ->
                                submittingReport = false
                                Toast.makeText(
                                    context,
                                    err.message ?: "Erro ao enviar denúncia",
                                    Toast.LENGTH_SHORT,
                                ).show()
                            }
                        }
                    },
                ) {
                    Text(
                        text = if (submittingReport) "Enviando..." else "Enviar denúncia",
                        color = colors.accentAmber,
                    )
                }
            },
            dismissButton = {
                TextButton(
                    enabled = !submittingReport,
                    onClick = { reportTarget = null },
                ) {
                    Text(cancelLabel, color = colors.textSecondary)
                }
            },
        )
    }

    val banUser = instanceBanTarget
    if (banUser != null) {
        var banReason by remember(banUser.id) { mutableStateOf("") }
        var banDurationDays by remember(banUser.id) { mutableStateOf<Int?>(null) }
        var deleteAccount by remember(banUser.id) { mutableStateOf(false) }
        var submittingBan by remember(banUser.id) { mutableStateOf(false) }

        AlertDialog(
            onDismissRequest = { if (!submittingBan) instanceBanTarget = null },
            containerColor = colors.bgChannel,
            title = {
                Text(
                    text = "Banir da Instância",
                    color = colors.accentPeach,
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold,
                )
            },
            text = {
                Column(
                    modifier = Modifier.verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Text(
                        text = "Usuário: ${banUser.label} (@${banUser.username})",
                        style = MaterialTheme.typography.labelLarge,
                        color = colors.textPrimary,
                    )
                    Text(
                        text = "Desconecta imediatamente o usuário e bloqueia o acesso à instância.",
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.textSecondary,
                    )
                    OutlinedTextField(
                        value = banReason,
                        onValueChange = { banReason = it.take(300) },
                        label = { Text("Motivo (opcional)") },
                        enabled = !submittingBan,
                        minLines = 2,
                        maxLines = 4,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Text(
                        text = "Duração",
                        style = MaterialTheme.typography.labelMedium,
                        color = colors.textSecondary,
                    )
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        val banDurations = listOf<Pair<Int?, String>>(
                            null to "Permanente",
                            7 to "7 dias",
                            30 to "30 dias",
                        )
                        banDurations.forEach { (days, label) ->
                            FilterChip(
                                selected = banDurationDays == days,
                                onClick = { if (!submittingBan) banDurationDays = days },
                                label = { Text(label) },
                            )
                        }
                    }
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text(
                            text = "Excluir conta permanentemente",
                            style = MaterialTheme.typography.bodySmall,
                            color = colors.textPrimary,
                            modifier = Modifier.weight(1f),
                        )
                        Switch(
                            checked = deleteAccount,
                            onCheckedChange = { deleteAccount = it },
                            enabled = !submittingBan,
                        )
                    }
                }
            },
            confirmButton = {
                TextButton(
                    enabled = !submittingBan,
                    onClick = {
                        submittingBan = true
                        val targetId = banUser.id
                        val targetLabel = banUser.label
                        val reasonPayload = banReason.trim().ifBlank { null }
                        val durationPayload = banDurationDays
                        val deletePayload = deleteAccount
                        val activeSpaceId = currentSpace?.id
                        scope.launch {
                            runCatching {
                                restClient.banAdminUser(
                                    instanceUrl = instanceUrl,
                                    token = jwtToken,
                                    userId = targetId,
                                    reason = reasonPayload,
                                    durationDays = durationPayload,
                                    deleteAccount = deletePayload,
                                )
                            }.onSuccess { res ->
                                submittingBan = false
                                instanceBanTarget = null
                                if (!isDm && activeSpaceId != null) {
                                    runCatching { wsClient.refreshSpaceDetail(activeSpaceId) }
                                }
                                val suffix = if (res.deletedAccount) " (conta excluída)" else ""
                                Toast.makeText(
                                    context,
                                    "$targetLabel banido da instância$suffix.",
                                    Toast.LENGTH_SHORT,
                                ).show()
                            }.onFailure { err ->
                                submittingBan = false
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
                        text = if (submittingBan) "Banindo..." else "Banir",
                        color = colors.accentPeach,
                    )
                }
            },
            dismissButton = {
                TextButton(
                    enabled = !submittingBan,
                    onClick = { instanceBanTarget = null },
                ) {
                    Text(cancelLabel, color = colors.textSecondary)
                }
            },
        )
    }

    if (showCreatePollDialog) {
        CreatePollDialog(
            instanceUrl = instanceUrl,
            jwtToken = jwtToken,
            channelId = channelId,
            restClient = restClient,
            onCreated = { created ->
                wsClient.upsertPollLocal(created)
                val replyId = replyingTo?.id
                replyingTo = null
                showCreatePollDialog = false
                wsClient.enqueueOrSendMessage(
                    channelId = channelId,
                    content = PollTokenParser.buildToken(created.id),
                    replyToId = replyId,
                    isDm = isDm,
                )
            },
            onDismiss = { showCreatePollDialog = false },
        )
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.bgBase)
            .systemBarsPadding()
            .imePadding()
            .padding(12.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                IconButton(onClick = onBack) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                        contentDescription = "Back",
                        tint = colors.textPrimary,
                    )
                }
                if (isDm) {
                    val headerUser = otherDmUser
                    val dmSubtitle = when {
                        isGroupDm && currentDm != null -> "${currentDm.members.size} participantes"
                        headerUser != null -> "Toque para ver perfil"
                        else -> null
                    }
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(10.dp))
                            .clickable(enabled = currentDm != null && (isGroupDm || headerUser != null)) {
                                if (isGroupDm) {
                                    showGroupDmMembersDialog = true
                                } else if (headerUser != null) {
                                    selectedProfileTarget = ChatProfileTarget(user = headerUser)
                                }
                            }
                            .padding(horizontal = 4.dp, vertical = 2.dp),
                    ) {
                        if (!isGroupDm && headerUser != null) {
                            AetherAvatar(
                                imageUrl = headerUser.avatarUrl(instanceUrl),
                                fallbackLabel = headerUser.label,
                                size = 34.dp,
                                status = headerUser.status,
                            )
                            Spacer(Modifier.width(8.dp))
                        }
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = channelName,
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.SemiBold,
                                color = colors.textPrimary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            if (dmSubtitle != null) {
                                Text(
                                    text = dmSubtitle,
                                    style = MaterialTheme.typography.labelSmall,
                                    color = colors.textTertiary,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                        }
                    }
                } else {
                    val channelTopic = currentSpaceChannel?.topic?.trim()?.takeIf { it.isNotBlank() }
                    Column(
                        modifier = Modifier
                            .weight(1f)
                            .clickable(enabled = channelTopic != null) {
                                expandChannelTopic = !expandChannelTopic
                            },
                    ) {
                        Text(
                            text = "# $channelName",
                            style = MaterialTheme.typography.titleLarge,
                            color = colors.textPrimary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        if (channelTopic != null) {
                            Text(
                                text = channelTopic,
                                style = MaterialTheme.typography.labelSmall,
                                color = colors.textSecondary,
                                maxLines = if (expandChannelTopic) 4 else 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                }
            }
            Row {
                IconButton(
                    onClick = { showSearchDialog = true },
                ) {
                    Icon(
                        imageVector = Icons.Default.Search,
                        contentDescription = "Search",
                        tint = if (showSearchDialog) colors.accentPrimary else colors.textSecondary,
                    )
                }
                if (isDm && onStartCall != null) {
                    IconButton(onClick = { showCallConfirmDialog = true }) {
                        Icon(
                            imageVector = Icons.Default.Call,
                            contentDescription = "Call",
                            tint = colors.accentMint,
                        )
                    }
                }
            }
        }

        if (isDm && onStartCall != null && channelId in snapshot.activeDmCallIds) {
            Surface(
                color = colors.accentMint.copy(alpha = 0.16f),
                shape = RoundedCornerShape(10.dp),
                border = BorderStroke(1.dp, colors.accentMint.copy(alpha = 0.5f)),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(bottom = 6.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .clickable { onStartCall() },
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Icon(
                            imageVector = Icons.Default.Call,
                            contentDescription = null,
                            tint = colors.accentMint,
                            modifier = Modifier.size(18.dp),
                        )
                        Text(
                            text = "Chamada ativa nesta conversa",
                            style = MaterialTheme.typography.labelLarge,
                            color = colors.accentMint,
                        )
                    }
                    Text(
                        text = "Entrar",
                        style = MaterialTheme.typography.labelLarge,
                        fontWeight = FontWeight.Bold,
                        color = colors.accentMint,
                    )
                }
            }
        }

        if (!errorText.isNullOrBlank()) {
            Text(
                text = errorText!!,
                color = colors.accentPeach,
                style = MaterialTheme.typography.bodySmall,
                modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
            )
        }

        if (messages.isEmpty() && queuedForChannel.isEmpty()) {
            Column(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth(),
                verticalArrangement = Arrangement.Center,
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Text(text = emptyChatText, color = colors.textTertiary)
            }
        } else {
            val unreadMarkerId = snapshot.unreadMarkerByChannel[channelId]
            Box(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth(),
            ) {
                LazyColumn(
                    state = listState,
                    modifier = Modifier.fillMaxSize(),
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    if (hasLoadOlderItem) {
                        item(key = "load_older") {
                            TextButton(
                                enabled = !isLoadingOlder && !rateLimitActive,
                                onClick = {
                                    val nowMs = System.currentTimeMillis()
                                    if (nowMs - lastOlderLoadAtMs < 500L || nowMs < rateLimitedUntilMs) {
                                        return@TextButton
                                    }
                                    val anchorId = messages.firstOrNull()?.id
                                        ?: allMessages.minByOrNull { it.createdAt }?.id
                                        ?: return@TextButton
                                    isLoadingOlder = true
                                    pendingOlderAnchorId = anchorId
                                    scope.launch {
                                        runCatching {
                                            val older = if (isDm) {
                                                restClient.getDmMessages(
                                                    instanceUrl = instanceUrl,
                                                    token = jwtToken,
                                                    dmChannelId = channelId,
                                                    before = anchorId,
                                                ).map { it.toChannelMessage() }
                                            } else {
                                                restClient.getChannelMessages(
                                                    instanceUrl = instanceUrl,
                                                    token = jwtToken,
                                                    channelId = channelId,
                                                    before = anchorId,
                                                )
                                            }
                                            if (older.isEmpty()) {
                                                pendingOlderAnchorId = null
                                            } else {
                                                wsClient.mergeChannelHistory(channelId, older)
                                            }
                                        }.onFailure { err ->
                                            pendingOlderAnchorId = null
                                            if (err is BackspaceApiException && err.statusCode == 429) {
                                                rateLimitedUntilMs = System.currentTimeMillis() + 5_000L
                                            }
                                        }
                                        lastOlderLoadAtMs = System.currentTimeMillis()
                                        isLoadingOlder = false
                                    }
                                },
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Text(
                                    text = when {
                                        rateLimitActive -> "Muitas solicitações — aguarde um instante..."
                                        isLoadingOlder -> "Aguarde, carregando mensagens..."
                                        else -> "Carregar mensagens anteriores"
                                    },
                                    color = colors.accentSky,
                                )
                            }
                        }
                    }
                    itemsIndexed(messages, key = { _, m -> m.id }) { index, msg ->
                        val prevMsg = if (index > 0) messages[index - 1] else null
                        val showDateDivider = msg.createdAt > 0L && chatDayKey(msg.createdAt) != chatDayKey(prevMsg?.createdAt ?: -1L)
                        val showUnreadDivider = unreadMarkerId != null && msg.id == unreadMarkerId
                        val isGroupedWithPrev = prevMsg != null &&
                            !showDateDivider &&
                            !showUnreadDivider &&
                            msg.type != "system" &&
                            prevMsg.type != "system" &&
                            msg.replyToId == null &&
                            msg.userId == prevMsg.userId &&
                            (msg.createdAt - prevMsg.createdAt) in 0L..300_000L

                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(top = if (isGroupedWithPrev) 1.dp else 7.dp),
                        ) {
                            if (showDateDivider) {
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(vertical = 8.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    HorizontalDivider(modifier = Modifier.weight(1f), color = colors.borderSoft)
                                    Text(
                                        text = formatChatDateDivider(msg.createdAt),
                                        style = MaterialTheme.typography.labelSmall,
                                        color = colors.textTertiary,
                                    )
                                    HorizontalDivider(modifier = Modifier.weight(1f), color = colors.borderSoft)
                                }
                            }
                            if (showUnreadDivider) {
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(vertical = 6.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    HorizontalDivider(modifier = Modifier.weight(1f), color = colors.accentPeach)
                                    Text(
                                        text = "Novas mensagens",
                                        style = MaterialTheme.typography.labelSmall,
                                        fontWeight = FontWeight.SemiBold,
                                        color = colors.accentPeach,
                                    )
                                    HorizontalDivider(modifier = Modifier.weight(1f), color = colors.accentPeach)
                                }
                            }

                            if (msg.type == "system") {
                                val spaceInvite = SystemMessageFormatter.parseSpaceInvite(msg.safeContent)
                                if (spaceInvite != null) {
                                    Surface(
                                        color = colors.bgElevated,
                                        shape = RoundedCornerShape(12.dp),
                                        border = BorderStroke(1.dp, colors.borderSoft),
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .padding(horizontal = 8.dp, vertical = 4.dp),
                                    ) {
                                        Row(
                                            modifier = Modifier.padding(12.dp),
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.SpaceBetween,
                                        ) {
                                            Column(modifier = Modifier.weight(1f)) {
                                                Text(
                                                    text = "Convite para ${spaceInvite.spaceName}",
                                                    style = MaterialTheme.typography.titleSmall,
                                                    color = colors.accentPrimary,
                                                )
                                                val instLabel = spaceInvite.instanceName.takeIf { it.isNotBlank() }?.let { " · $it" }.orEmpty()
                                                Text(
                                                    text = "${spaceInvite.memberCount} membros$instLabel",
                                                    style = MaterialTheme.typography.labelSmall,
                                                    color = colors.textSecondary,
                                                )
                                                val inviteDesc = spaceInvite.description
                                                if (!inviteDesc.isNullOrBlank()) {
                                                    Text(
                                                        text = inviteDesc,
                                                        style = MaterialTheme.typography.bodySmall,
                                                        color = colors.textTertiary,
                                                        maxLines = 2,
                                                        overflow = TextOverflow.Ellipsis,
                                                    )
                                                }
                                            }
                                            TextButton(
                                                onClick = {
                                                    scope.launch {
                                                        runCatching {
                                                            val joined = restClient.joinSpaceByInvite(instanceUrl, jwtToken, spaceInvite.inviteCode)
                                                            wsClient.refreshSpaceDetail(joined.id)
                                                        }.onFailure { err -> errorText = err.message }
                                                    }
                                                },
                                            ) {
                                                Text("Entrar", color = colors.accentMint)
                                            }
                                        }
                                    }
                                } else {
                                    Box(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .padding(vertical = 4.dp, horizontal = 12.dp),
                                        contentAlignment = Alignment.Center,
                                    ) {
                                        Text(
                                            text = SystemMessageFormatter.formatSystemText(msg.safeContent, msg.authorLabel),
                                            style = MaterialTheme.typography.labelSmall,
                                            color = colors.textTertiary,
                                        )
                                    }
                                }
                            } else {
                                val isMine = msg.userId == myUserId
                                val hasSideAvatar = !isMine && (!isDm || isGroupDm)
                                val showSenderHeader = hasSideAvatar && !isGroupedWithPrev
                                val authorColor = roleColorByUserId[msg.userId]
                                    ?: if (isMine) colors.accentMint else colors.accentSky
                                val formattedTime = if (msg.createdAt > 0L) {
                                    timeFormatter.format(Date(msg.createdAt))
                                } else {
                                    ""
                                }
                                val bubbleShape = if (isMine) {
                                    RoundedCornerShape(topStart = 16.dp, topEnd = 16.dp, bottomStart = 16.dp, bottomEnd = 4.dp)
                                } else {
                                    RoundedCornerShape(topStart = 16.dp, topEnd = 16.dp, bottomStart = 4.dp, bottomEnd = 16.dp)
                                }
                                val baseBubbleColor = if (isMine) {
                                    colors.accentPrimary.copy(alpha = 0.24f)
                                } else {
                                    colors.bgChannel
                                }
                                val baseBorderColor = if (isMine) {
                                    colors.accentPrimary.copy(alpha = 0.42f)
                                } else {
                                    colors.borderSoft
                                }
                                val isHighlighted = msg.id == highlightedMessageId
                                val isReplyingTarget = msg.id == replyingTo?.id && !isHighlighted
                                val bubbleColor by animateColorAsState(
                                    targetValue = when {
                                        isHighlighted -> colors.accentPrimary.copy(alpha = 0.38f)
                                        isReplyingTarget -> colors.accentSky.copy(alpha = 0.16f)
                                        else -> baseBubbleColor
                                    },
                                    label = "bubbleBg",
                                )
                                val animatedBorderColor by animateColorAsState(
                                    targetValue = when {
                                        isHighlighted -> colors.accentPrimary
                                        isReplyingTarget -> colors.accentSky.copy(alpha = 0.75f)
                                        else -> baseBorderColor
                                    },
                                    label = "bubbleBorder",
                                )
                                val bubbleBorder = BorderStroke(
                                    width = when {
                                        isHighlighted -> 2.dp
                                        isReplyingTarget -> 1.5.dp
                                        else -> 1.dp
                                    },
                                    color = animatedBorderColor,
                                )
                                val bubbleMaxWidth = if (hasSideAvatar) 285.dp else 310.dp

                                // Swipe-to-Reply para a direita estilo WhatsApp/Telegram
                                var dragOffsetPx by remember(msg.id) { mutableFloatStateOf(0f) }
                                var hapticTriggered by remember(msg.id) { mutableStateOf(false) }
                                val animatedOffsetPx by animateFloatAsState(
                                    targetValue = dragOffsetPx,
                                    label = "swipeReplyOffset",
                                )
                                val swipeProgress = (animatedOffsetPx / swipeThresholdPx).coerceIn(0f, 1f)

                                Box(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .pointerInput(msg.id) {
                                            detectHorizontalDragGestures(
                                                onDragStart = {
                                                    hapticTriggered = false
                                                },
                                                onDragEnd = {
                                                    if (dragOffsetPx >= swipeThresholdPx) {
                                                        replyingTo = msg
                                                        editingMessage = null
                                                    }
                                                    dragOffsetPx = 0f
                                                    hapticTriggered = false
                                                },
                                                onDragCancel = {
                                                    dragOffsetPx = 0f
                                                    hapticTriggered = false
                                                },
                                                onHorizontalDrag = { _, dragAmount ->
                                                    val next = (dragOffsetPx + dragAmount).coerceIn(0f, maxSwipePx)
                                                    dragOffsetPx = next
                                                    if (next >= swipeThresholdPx && !hapticTriggered) {
                                                        hapticTriggered = true
                                                        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                                                    }
                                                },
                                            )
                                        },
                                ) {
                                    if (swipeProgress > 0.05f) {
                                        Box(
                                            modifier = Modifier
                                                .align(Alignment.CenterStart)
                                                .padding(start = 8.dp)
                                                .alpha(swipeProgress)
                                                .size(32.dp)
                                                .clip(CircleShape)
                                                .background(
                                                    if (swipeProgress >= 1f) {
                                                        colors.accentPrimary.copy(alpha = 0.25f)
                                                    } else {
                                                        colors.bgElevated
                                                    },
                                                ),
                                            contentAlignment = Alignment.Center,
                                        ) {
                                            Icon(
                                                imageVector = Icons.AutoMirrored.Filled.Reply,
                                                contentDescription = null,
                                                tint = if (swipeProgress >= 1f) colors.accentPrimary else colors.textSecondary,
                                                modifier = Modifier.size(18.dp),
                                            )
                                        }
                                    }

                                    Row(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .offset { IntOffset(animatedOffsetPx.roundToInt(), 0) },
                                        horizontalArrangement = if (isMine) Arrangement.End else Arrangement.Start,
                                        verticalAlignment = Alignment.Bottom,
                                    ) {
                                        if (hasSideAvatar) {
                                            if (!isGroupedWithPrev) {
                                                AetherAvatar(
                                                    imageUrl = msg.user?.avatarUrl(instanceUrl),
                                                    fallbackLabel = msg.authorLabel,
                                                    size = 32.dp,
                                                    modifier = Modifier.clickable { selectedProfileTarget = resolveProfileTarget(msg) },
                                                )
                                                Spacer(Modifier.width(6.dp))
                                            } else {
                                                Spacer(Modifier.width(38.dp))
                                            }
                                        }

                                        Surface(
                                            color = bubbleColor,
                                            shape = bubbleShape,
                                            border = bubbleBorder,
                                            modifier = Modifier
                                                .widthIn(max = bubbleMaxWidth)
                                                .combinedClickable(
                                                    onClick = {},
                                                    onLongClick = {
                                                        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                                                        selectedMessageForActions = msg
                                                    },
                                                ),
                                        ) {
                                            Column(
                                                modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                                            ) {
                                                if (showSenderHeader) {
                                                    Text(
                                                        text = msg.authorLabel,
                                                        style = MaterialTheme.typography.labelLarge,
                                                        fontWeight = FontWeight.SemiBold,
                                                        color = authorColor,
                                                        maxLines = 1,
                                                        overflow = TextOverflow.Ellipsis,
                                                        modifier = Modifier
                                                            .clip(RoundedCornerShape(6.dp))
                                                            .clickable { selectedProfileTarget = resolveProfileTarget(msg) }
                                                            .padding(bottom = 3.dp),
                                                    )
                                                }

                                                // Preview da mensagem respondida (salto local ou via /messages/around)
                                                msg.replyTo?.let { reply ->
                                                    Surface(
                                                        color = colors.bgBase.copy(alpha = 0.55f),
                                                        shape = RoundedCornerShape(8.dp),
                                                        modifier = Modifier
                                                            .padding(bottom = 6.dp)
                                                            .clip(RoundedCornerShape(8.dp))
                                                            .clickable { jumpToMessage(reply.id) },
                                                    ) {
                                                        val quotedPreview = when {
                                                            StickerTokenParser.extractImageUrl(reply.safeContent) != null -> "🖼️ Figurinha"
                                                            PollTokenParser.extractPollId(reply.safeContent) != null -> "📊 Enquete"
                                                            reply.safeContent.isNotBlank() -> MentionFormatter.resolvePlainText(
                                                                reply.safeContent,
                                                                userNamesById,
                                                                rolePlainNamesById,
                                                            )
                                                            reply.attachments.isNotEmpty() -> "📎 Anexo (${reply.attachments.size})"
                                                            else -> "Mensagem"
                                                        }
                                                        Text(
                                                            text = "↩ ${reply.authorLabel}: $quotedPreview",
                                                            style = MaterialTheme.typography.bodySmall,
                                                            color = colors.textSecondary,
                                                            maxLines = 1,
                                                            overflow = TextOverflow.Ellipsis,
                                                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                                                        )
                                                    }
                                                }

                                                val pollId = PollTokenParser.extractPollId(msg.safeContent)
                                                val stickerImgUrl = if (pollId == null) {
                                                    StickerTokenParser.extractImageUrl(msg.safeContent)
                                                } else {
                                                    null
                                                }
                                                if (pollId != null) {
                                                    val poll = snapshot.pollsById[pollId]
                                                    if (poll == null) {
                                                        LaunchedEffect(pollId) {
                                                            runCatching { restClient.getPoll(instanceUrl, jwtToken, pollId) }
                                                                .onSuccess { wsClient.upsertPollLocal(it) }
                                                        }
                                                        Text(
                                                            text = "Carregando enquete...",
                                                            style = MaterialTheme.typography.bodySmall,
                                                            color = colors.textSecondary,
                                                        )
                                                    } else {
                                                        PollMessageCard(
                                                            poll = poll,
                                                            myUserId = myUserId,
                                                            isSpaceAdmin = isSpaceAdmin,
                                                            instanceUrl = instanceUrl,
                                                            jwtToken = jwtToken,
                                                            restClient = restClient,
                                                            wsClient = wsClient,
                                                            onError = { msgErr -> errorText = msgErr },
                                                        )
                                                    }
                                                } else if (stickerImgUrl != null) {
                                                    AsyncImage(
                                                        model = ImageRequest.Builder(context)
                                                            .data(stickerImgUrl)
                                                            .apply {
                                                                if (jwtToken.isNotBlank() && UploadUrlResolver.isSameOriginAsInstance(stickerImgUrl, instanceUrl)) {
                                                                    addHeader("Authorization", "Bearer $jwtToken")
                                                                }
                                                            }
                                                            .crossfade(true)
                                                            .build(),
                                                        contentDescription = "Sticker",
                                                        contentScale = ContentScale.Fit,
                                                        modifier = Modifier
                                                            .size(140.dp)
                                                            .clip(RoundedCornerShape(10.dp))
                                                            .clickable { fullscreenImageUrl = stickerImgUrl },
                                                    )
                                                } else if (msg.safeContent.isNotBlank()) {
                                                    MarkdownMessageText(
                                                        text = msg.safeContent,
                                                        edited = msg.editedAt != null,
                                                        roleNamesById = roleNamesById,
                                                        userNamesById = userNamesById,
                                                        onLongClick = {
                                                            haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                                                            selectedMessageForActions = msg
                                                        },
                                                    )

                                                    val inviteMatch = Regex("""https?://[^\s]+/invite/([a-zA-Z0-9_-]+)""").find(msg.safeContent)
                                                    if (inviteMatch != null) {
                                                        val inviteCode = inviteMatch.groupValues[1]
                                                        Spacer(Modifier.height(6.dp))
                                                        Surface(
                                                            color = colors.bgElevated,
                                                            shape = RoundedCornerShape(10.dp),
                                                            modifier = Modifier.fillMaxWidth(),
                                                        ) {
                                                            Row(
                                                                modifier = Modifier.padding(10.dp),
                                                                verticalAlignment = Alignment.CenterVertically,
                                                                horizontalArrangement = Arrangement.SpaceBetween,
                                                            ) {
                                                                Column(modifier = Modifier.weight(1f)) {
                                                                    Text("Convite de Grupo", style = MaterialTheme.typography.labelLarge, color = colors.accentPrimary)
                                                                    Text(inviteCode, style = MaterialTheme.typography.bodySmall, color = colors.textSecondary)
                                                                }
                                                                TextButton(
                                                                    onClick = {
                                                                        scope.launch {
                                                                            runCatching {
                                                                                val joined = restClient.joinSpaceByInvite(instanceUrl, jwtToken, inviteCode)
                                                                                wsClient.refreshSpaceDetail(joined.id)
                                                                            }.onFailure { err -> errorText = err.message }
                                                                        }
                                                                    },
                                                                ) {
                                                                    Text("Entrar", color = colors.accentMint)
                                                                }
                                                            }
                                                        }
                                                    }
                                                }

                                                val resolvedEmbeds = remember(msg.safeContent, msg.embeds, pollId, stickerImgUrl) {
                                                    val contentForEmbeds = if (pollId == null && stickerImgUrl == null) msg.safeContent else null
                                                    LinkEmbedHelper.resolveEmbedsForMessage(contentForEmbeds, msg.embeds)
                                                }
                                                val unembeddedLinks = remember(msg.safeContent, resolvedEmbeds, pollId, stickerImgUrl) {
                                                    if (pollId != null || stickerImgUrl != null || msg.safeContent.isBlank()) {
                                                        emptyList()
                                                    } else {
                                                        val embeddedUrls = resolvedEmbeds.mapNotNull {
                                                            LinkEmbedHelper.sanitizeHttpUrl(it.url)?.lowercase()
                                                        }.toSet()
                                                        val embeddedYtIds = resolvedEmbeds.mapNotNull {
                                                            LinkEmbedHelper.extractYouTubeVideoId(it.url)
                                                        }.toSet()
                                                        LinkEmbedHelper.extractHttpUrls(msg.safeContent)
                                                            .mapNotNull { LinkEmbedHelper.sanitizeHttpUrl(it) }
                                                            .filter { url ->
                                                                val lower = url.lowercase()
                                                                val ytId = LinkEmbedHelper.extractYouTubeVideoId(url)
                                                                !lower.contains("/invite/") &&
                                                                    lower !in embeddedUrls &&
                                                                    (ytId == null || ytId !in embeddedYtIds)
                                                            }
                                                    }
                                                }
                                                if (resolvedEmbeds.isNotEmpty()) {
                                                    Spacer(Modifier.height(6.dp))
                                                    ChatLinkEmbedsList(
                                                        embeds = resolvedEmbeds,
                                                        onOpenFullscreenImage = { imgUrl -> fullscreenImageUrl = imgUrl },
                                                    )
                                                }
                                                if (unembeddedLinks.isNotEmpty()) {
                                                    Spacer(Modifier.height(6.dp))
                                                    UnembeddedLinkChipsRow(urls = unembeddedLinks)
                                                }

                                                // Anexos: imagem, vídeo inline/fullscreen, áudio inline ou arquivo com download
                                                if (msg.attachments.isNotEmpty()) {
                                                    Spacer(Modifier.height(6.dp))
                                                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                                        msg.attachments.forEach { att ->
                                                            val fullUrl = att.resolvedFileUrl(instanceUrl)
                                                            when {
                                                                att.isImage && fullUrl.isNotBlank() -> {
                                                                    var activeUrl by remember(att.id) {
                                                                        mutableStateOf(att.resolvedThumbnailUrl(instanceUrl))
                                                                    }
                                                                    val req = remember(activeUrl, instanceUrl) {
                                                                        ImageRequest.Builder(context)
                                                                            .data(activeUrl)
                                                                            .apply {
                                                                                if (jwtToken.isNotBlank() && UploadUrlResolver.isSameOriginAsInstance(activeUrl, instanceUrl)) {
                                                                                    addHeader("Authorization", "Bearer $jwtToken")
                                                                                }
                                                                            }
                                                                            .crossfade(true)
                                                                            .build()
                                                                    }
                                                                    AsyncImage(
                                                                        model = req,
                                                                        contentDescription = att.displayName,
                                                                        contentScale = ContentScale.Crop,
                                                                        onError = {
                                                                            if (activeUrl != fullUrl) {
                                                                                activeUrl = fullUrl
                                                                            }
                                                                        },
                                                                        modifier = Modifier
                                                                            .widthIn(min = 180.dp, max = 240.dp)
                                                                            .height(170.dp)
                                                                            .clip(RoundedCornerShape(10.dp))
                                                                            .background(colors.bgBase)
                                                                            .clickable { fullscreenImageUrl = fullUrl },
                                                                    )
                                                                }
                                                                att.isVideo && fullUrl.isNotBlank() -> {
                                                                    InlineVideoPlayerCard(
                                                                        thumbnailUrl = att.resolvedThumbnailUrl(instanceUrl).takeIf { it != fullUrl },
                                                                        instanceUrl = instanceUrl,
                                                                        jwtToken = jwtToken,
                                                                        fileName = att.displayName,
                                                                        durationSec = att.duration,
                                                                        onPlayFullscreen = { fullscreenVideoAttachment = att },
                                                                        onDownload = {
                                                                            saveMediaToDownloads(context, fullUrl, instanceUrl, jwtToken, att.displayName, att.mimetype)
                                                                        },
                                                                    )
                                                                }
                                                                att.isAudio && fullUrl.isNotBlank() -> {
                                                                    InlineAudioPlayerCard(
                                                                        url = fullUrl,
                                                                        instanceUrl = instanceUrl,
                                                                        jwtToken = jwtToken,
                                                                        fileName = att.displayName,
                                                                        durationSec = att.duration,
                                                                        onDownload = {
                                                                            saveMediaToDownloads(context, fullUrl, instanceUrl, jwtToken, att.displayName, att.mimetype)
                                                                        },
                                                                    )
                                                                }
                                                                else -> {
                                                                    Surface(
                                                                        color = colors.bgElevated,
                                                                        shape = RoundedCornerShape(10.dp),
                                                                        modifier = Modifier
                                                                            .fillMaxWidth()
                                                                            .clickable(enabled = fullUrl.isNotBlank()) {
                                                                                runCatching {
                                                                                    val parsed = Uri.parse(fullUrl)
                                                                                    val scheme = parsed.scheme?.lowercase()
                                                                                    if (scheme == "https" || scheme == "http") {
                                                                                        context.startActivity(
                                                                                            Intent(Intent.ACTION_VIEW, parsed),
                                                                                        )
                                                                                    }
                                                                                }
                                                                            },
                                                                    ) {
                                                                        Row(
                                                                            modifier = Modifier.padding(10.dp),
                                                                            verticalAlignment = Alignment.CenterVertically,
                                                                        ) {
                                                                            Icon(
                                                                                imageVector = Icons.Default.Description,
                                                                                contentDescription = null,
                                                                                tint = colors.accentPrimary,
                                                                            )
                                                                            Spacer(Modifier.width(8.dp))
                                                                            Column(modifier = Modifier.weight(1f)) {
                                                                                Text(
                                                                                    text = att.displayName,
                                                                                    style = MaterialTheme.typography.bodySmall,
                                                                                    color = colors.textPrimary,
                                                                                    maxLines = 1,
                                                                                    overflow = TextOverflow.Ellipsis,
                                                                                )
                                                                                if (att.size > 0) {
                                                                                    Text(
                                                                                        text = formatFileSize(att.size),
                                                                                        style = MaterialTheme.typography.labelSmall,
                                                                                        color = colors.textTertiary,
                                                                                    )
                                                                                }
                                                                            }
                                                                            if (fullUrl.isNotBlank()) {
                                                                                IconButton(
                                                                                    onClick = {
                                                                                        saveMediaToDownloads(context, fullUrl, instanceUrl, jwtToken, att.displayName, att.mimetype)
                                                                                    },
                                                                                    modifier = Modifier.size(32.dp),
                                                                                ) {
                                                                                    Icon(
                                                                                        imageVector = Icons.Default.Download,
                                                                                        contentDescription = "Baixar arquivo",
                                                                                        tint = colors.textSecondary,
                                                                                        modifier = Modifier.size(18.dp),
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

                                                if (msg.reactions.isNotEmpty()) {
                                                    Spacer(Modifier.height(6.dp))
                                                    val grouped = msg.reactions.groupBy { it.emoji }
                                                    FlowRow(
                                                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                                                        verticalArrangement = Arrangement.spacedBy(6.dp),
                                                    ) {
                                                        grouped.forEach { (emoji, list) ->
                                                            val iReacted = list.any { it.userId == myUserId }
                                                            val stickerReactionUrl = StickerTokenParser.extractImageUrl(emoji)
                                                            Surface(
                                                                color = if (iReacted) colors.accentPrimary.copy(alpha = 0.28f) else colors.bgElevated,
                                                                shape = RoundedCornerShape(12.dp),
                                                                modifier = Modifier.clickable {
                                                                    if (iReacted) {
                                                                        wsClient.sendReactionRemove(msg.id, emoji)
                                                                    } else {
                                                                        wsClient.sendReactionAdd(msg.id, emoji)
                                                                    }
                                                                },
                                                            ) {
                                                                if (stickerReactionUrl != null) {
                                                                    Row(
                                                                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                                                                        verticalAlignment = Alignment.CenterVertically,
                                                                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                                                                    ) {
                                                                        AsyncImage(
                                                                            model = ImageRequest.Builder(context)
                                                                                .data(stickerReactionUrl)
                                                                                .apply {
                                                                                    if (jwtToken.isNotBlank() && UploadUrlResolver.isSameOriginAsInstance(stickerReactionUrl, instanceUrl)) {
                                                                                        addHeader("Authorization", "Bearer $jwtToken")
                                                                                    }
                                                                                }
                                                                                .crossfade(true)
                                                                                .build(),
                                                                            contentDescription = "Figurinha",
                                                                            contentScale = ContentScale.Fit,
                                                                            modifier = Modifier
                                                                                .size(18.dp)
                                                                                .clip(RoundedCornerShape(4.dp)),
                                                                        )
                                                                        Text(
                                                                            text = "${list.size}",
                                                                            style = MaterialTheme.typography.labelMedium,
                                                                            color = colors.textPrimary,
                                                                        )
                                                                    }
                                                                } else {
                                                                    Text(
                                                                        text = "$emoji ${list.size}",
                                                                        style = MaterialTheme.typography.labelMedium,
                                                                        color = colors.textPrimary,
                                                                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                                                                    )
                                                                }
                                                            }
                                                        }
                                                    }
                                                }

                                                if (msg.retainFiles || formattedTime.isNotBlank()) {
                                                    Spacer(Modifier.height(4.dp))
                                                    Row(
                                                        modifier = Modifier.align(Alignment.End),
                                                        verticalAlignment = Alignment.CenterVertically,
                                                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                                                    ) {
                                                        if (msg.retainFiles) {
                                                            Text(
                                                                text = "🔒 Retido",
                                                                style = MaterialTheme.typography.labelSmall,
                                                                color = colors.accentMint,
                                                            )
                                                        }
                                                        if (formattedTime.isNotBlank()) {
                                                            Text(
                                                                text = formattedTime,
                                                                style = MaterialTheme.typography.labelSmall,
                                                                color = colors.textTertiary,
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

                    // Mensagens na fila offline
                    items(queuedForChannel, key = { it.localId }) { q ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(top = 6.dp),
                            horizontalArrangement = Arrangement.End,
                        ) {
                            Surface(
                                color = colors.accentPrimary.copy(alpha = 0.16f),
                                shape = RoundedCornerShape(topStart = 16.dp, topEnd = 16.dp, bottomStart = 16.dp, bottomEnd = 4.dp),
                                border = BorderStroke(1.dp, colors.accentAmber.copy(alpha = 0.45f)),
                                modifier = Modifier.widthIn(max = 310.dp),
                            ) {
                                Column(modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp)) {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    ) {
                                        Icon(
                                            imageVector = Icons.Default.Schedule,
                                            contentDescription = null,
                                            tint = colors.accentAmber,
                                            modifier = Modifier.size(16.dp),
                                        )
                                        Text(
                                            text = queuedLabel,
                                            style = MaterialTheme.typography.labelSmall,
                                            color = colors.accentAmber,
                                        )
                                    }
                                    val queuedContent = q.content
                                    if (!queuedContent.isNullOrBlank()) {
                                        Spacer(Modifier.height(4.dp))
                                        Text(text = queuedContent, color = colors.textSecondary)
                                    }
                                    if (q.attachments.isNotEmpty()) {
                                        Spacer(Modifier.height(4.dp))
                                        Text(
                                            text = q.attachments.joinToString(", ") { "📎 ${it.fileName}" },
                                            style = MaterialTheme.typography.bodySmall,
                                            color = colors.textTertiary,
                                        )
                                    }
                                }
                            }
                        }
                    }
                }

                if (isLoadingOlder || rateLimitActive) {
                    Surface(
                        color = colors.bgElevated,
                        shape = RoundedCornerShape(999.dp),
                        border = BorderStroke(1.dp, colors.borderSoft),
                        shadowElevation = 4.dp,
                        modifier = Modifier
                            .align(Alignment.TopCenter)
                            .padding(top = 10.dp),
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(14.dp),
                                strokeWidth = 2.dp,
                                color = colors.accentPrimary,
                            )
                            Text(
                                text = if (rateLimitActive) {
                                    "Muitas solicitações — aguarde um instante..."
                                } else {
                                    "Aguarde, carregando mensagens..."
                                },
                                style = MaterialTheme.typography.labelMedium,
                                color = colors.textPrimary,
                            )
                        }
                    }
                }

                if (!isNearBottom || isViewingHistoricalWindow) {
                    Surface(
                        color = colors.accentPrimary,
                        shape = RoundedCornerShape(999.dp),
                        shadowElevation = 4.dp,
                        modifier = Modifier
                            .align(Alignment.BottomEnd)
                            .padding(12.dp)
                            .clip(RoundedCornerShape(999.dp))
                            .clickable {
                                suppressAutoAck = false
                                scope.launch {
                                    if (isViewingHistoricalWindow) {
                                        runCatching {
                                            val latest = if (isDm) {
                                                restClient.getDmMessages(instanceUrl, jwtToken, channelId).map { it.toChannelMessage() }
                                            } else {
                                                restClient.getChannelMessages(instanceUrl, jwtToken, channelId)
                                            }
                                            wsClient.replaceChannelWindow(channelId, latest)
                                        }
                                        isViewingHistoricalWindow = false
                                    }
                                    val total = messages.size + queuedForChannel.size
                                    if (total > 0) {
                                        val lastIdx = (total - 1) + if (hasLoadOlderItem) 1 else 0
                                        listState.animateScrollToItem(lastIdx)
                                    }
                                }
                            },
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            Icon(
                                imageVector = Icons.Default.KeyboardArrowDown,
                                contentDescription = "Ir para o presente",
                                tint = Color.White,
                                modifier = Modifier.size(18.dp),
                            )
                            Text(
                                text = "Ir para o presente",
                                style = MaterialTheme.typography.labelMedium,
                                color = Color.White,
                            )
                        }
                    }
                }
            }
        }

        // Indicador de quem está digitando em tempo real
        if (typingUsers.isNotEmpty()) {
            Spacer(Modifier.height(4.dp))
            Text(
                text = "${typingUsers.joinToString(", ")} digitando...",
                style = MaterialTheme.typography.labelSmall,
                color = colors.accentSky,
            )
        }

        // Barra "Editando mensagem..."
        editingMessage?.let { editing ->
            Spacer(Modifier.height(6.dp))
            Surface(
                color = colors.bgChannel,
                shape = RoundedCornerShape(10.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text(
                        text = "Editando mensagem",
                        style = MaterialTheme.typography.labelMedium,
                        color = colors.accentAmber,
                        modifier = Modifier.weight(1f),
                    )
                    IconButton(
                        onClick = {
                            editingMessage = null
                            draft = ""
                        },
                        modifier = Modifier.size(24.dp),
                    ) {
                        Icon(Icons.Default.Close, contentDescription = "Cancel edit", tint = colors.textSecondary)
                    }
                }
            }
        }

        // Barra "Respondendo a..."
        replyingTo?.let { reply ->
            val replyPreview = when {
                StickerTokenParser.extractImageUrl(reply.safeContent) != null -> "🖼️ Figurinha"
                PollTokenParser.extractPollId(reply.safeContent) != null -> "📊 Enquete"
                reply.safeContent.isNotBlank() -> reply.safeContent
                reply.attachments.isNotEmpty() -> "📎 Anexo (${reply.attachments.size})"
                else -> "Mensagem"
            }
            Spacer(Modifier.height(6.dp))
            Surface(
                color = colors.bgChannel,
                shape = RoundedCornerShape(10.dp),
                border = BorderStroke(1.dp, colors.borderSoft),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(IntrinsicSize.Min),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(
                        modifier = Modifier
                            .width(3.dp)
                            .fillMaxHeight()
                            .background(colors.accentPrimary),
                    )
                    Column(
                        modifier = Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(10.dp))
                            .clickable { jumpToMessage(reply.id) }
                            .padding(horizontal = 10.dp, vertical = 6.dp),
                        verticalArrangement = Arrangement.spacedBy(2.dp),
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            Icon(
                                imageVector = Icons.AutoMirrored.Filled.Reply,
                                contentDescription = "Ir para mensagem original",
                                tint = colors.accentPrimary,
                                modifier = Modifier.size(14.dp),
                            )
                            Text(
                                text = "$replyingToPrefix ${reply.authorLabel}",
                                style = MaterialTheme.typography.labelMedium,
                                fontWeight = FontWeight.SemiBold,
                                color = colors.accentPrimary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                        Text(
                            text = replyPreview,
                            style = MaterialTheme.typography.bodySmall,
                            color = colors.textSecondary,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    IconButton(
                        onClick = { replyingTo = null },
                        modifier = Modifier
                            .padding(end = 6.dp)
                            .size(28.dp),
                    ) {
                        Icon(
                            imageVector = Icons.Default.Close,
                            contentDescription = "Cancel reply",
                            tint = colors.textSecondary,
                            modifier = Modifier.size(18.dp),
                        )
                    }
                }
            }
        }

        // Autocomplete de @menções quando o usuário digita @ no Grupo (membros, cargos e @everyone/@here)
        val mentionToken = remember(draft, isDm) {
            if (isDm) null else Regex("""(?:^|\s)@([a-zA-Z0-9_.-]*)$""").find(draft)?.groupValues?.get(1)
        }
        if (mentionToken != null && currentSpace != null) {
            val suggestions = remember(mentionToken, currentSpace) {
                val q = mentionToken.lowercase()
                val base = buildList<Triple<String, String, String>> {
                    currentSpace.members.forEach { m ->
                        val uname = m.user?.username ?: return@forEach
                        if (q.isEmpty() || uname.lowercase().contains(q) || m.label.lowercase().contains(q)) {
                            add(Triple("user:${m.userId}", "@${m.label}", "<@${m.userId}> "))
                        }
                    }
                    currentSpace.roles
                        .filter { it.id != currentSpace.id }
                        .sortedByDescending { it.position }
                        .forEach { role ->
                            val cleanName = role.name.removePrefix("@")
                            if (q.isEmpty() || cleanName.lowercase().contains(q)) {
                                add(Triple("role:${role.id}", "@$cleanName · Cargo", "<@&${role.id}> "))
                            }
                        }
                    if (q.isEmpty() || "everyone".contains(q) || "todos".contains(q)) {
                        add(Triple("mass:everyone", "@everyone · Todos no canal", "@everyone "))
                    }
                    if (q.isEmpty() || "here".contains(q) || "aqui".contains(q)) {
                        add(Triple("mass:here", "@here · Online agora", "@here "))
                    }
                }
                base.take(8)
            }
            if (suggestions.isNotEmpty()) {
                Spacer(Modifier.height(4.dp))
                LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    items(suggestions, key = { it.first }) { (_, label, insertion) ->
                        FilterChip(
                            selected = false,
                            onClick = {
                                draft = draft.replace(Regex("""@([a-zA-Z0-9_.-]*)$"""), insertion)
                            },
                            label = { Text(label) },
                        )
                    }
                }
            }
        }

        // Bandeja de prévia de anexos pendentes (com miniatura de imagem ou ícone + nome + remover)
        if (pendingAttachments.isNotEmpty()) {
            Spacer(Modifier.height(6.dp))
            LazyRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                items(pendingAttachments, key = { it.id }) { att ->
                    PendingAttachmentChip(
                        attachment = att,
                        onRemove = { pendingAttachments.remove(att) },
                    )
                }
            }
        }

        val upText = uploadProgressText
        if (isUploadingAttachments && !upText.isNullOrBlank()) {
            Spacer(Modifier.height(6.dp))
            Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(
                    text = upText,
                    style = MaterialTheme.typography.labelSmall,
                    color = colors.accentSky,
                )
                LinearProgressIndicator(
                    progress = { (uploadProgressFraction ?: 0f).coerceIn(0f, 1f) },
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(4.dp)
                        .clip(RoundedCornerShape(2.dp)),
                    color = colors.accentPrimary,
                    trackColor = colors.bgChannel,
                )
            }
        }

        Spacer(Modifier.height(8.dp))
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box {
                IconButton(
                    onClick = { showComposerMenu = true },
                    modifier = Modifier.size(40.dp),
                ) {
                    Icon(
                        imageVector = Icons.Default.AttachFile,
                        contentDescription = "Anexar, mídia ou enquete",
                        tint = if (showComposerMenu) colors.accentPrimary else colors.textSecondary,
                    )
                }
                DropdownMenu(
                    expanded = showComposerMenu,
                    onDismissRequest = { showComposerMenu = false },
                    modifier = Modifier.background(colors.bgElevated),
                ) {
                    DropdownMenuItem(
                        leadingIcon = {
                            Icon(
                                imageVector = Icons.Default.AttachFile,
                                contentDescription = null,
                                tint = colors.accentSky,
                            )
                        },
                        text = { Text("Anexo (arquivo / foto)", color = colors.textPrimary) },
                        onClick = {
                            showComposerMenu = false
                            filePickerLauncher.launch("*/*")
                        },
                    )
                    DropdownMenuItem(
                        leadingIcon = {
                            Icon(
                                imageVector = Icons.Default.EmojiEmotions,
                                contentDescription = null,
                                tint = colors.accentAmber,
                            )
                        },
                        text = { Text("Emoji, GIF e Figurinha", color = colors.textPrimary) },
                        onClick = {
                            showComposerMenu = false
                            showMediaPicker = true
                        },
                    )
                    DropdownMenuItem(
                        leadingIcon = {
                            Icon(
                                imageVector = Icons.Default.BarChart,
                                contentDescription = null,
                                tint = colors.accentMint,
                            )
                        },
                        text = { Text("Criar Enquete", color = colors.textPrimary) },
                        onClick = {
                            showComposerMenu = false
                            showCreatePollDialog = true
                        },
                    )
                }
            }
            Spacer(Modifier.width(4.dp))
            OutlinedTextField(
                value = draft,
                onValueChange = { nextText ->
                    draft = nextText
                    val now = System.currentTimeMillis()
                    if (nextText.isNotBlank() && now - lastTypingSentMs > 3_000L) {
                        lastTypingSentMs = now
                        wsClient.sendTypingStart(channelId)
                    }
                },
                placeholder = { Text(messagePlaceholder) },
                modifier = Modifier
                    .weight(1f)
                    .contentReceiver(receiveContentListener),
                maxLines = 4,
            )
            Spacer(Modifier.width(6.dp))
            val canSend = !isUploadingAttachments && (draft.isNotBlank() || pendingAttachments.isNotEmpty())
            IconButton(
                enabled = canSend,
                onClick = {
                    suppressAutoAck = false
                    val editing = editingMessage
                    if (editing != null) {
                        val updatedText = draft.trim()
                        if (updatedText.isBlank()) return@IconButton
                        editingMessage = null
                        draft = ""
                        scope.launch {
                            runCatching {
                                val updatedMsg = if (isDm) {
                                    restClient.editDmMessage(instanceUrl, jwtToken, editing.id, updatedText).toChannelMessage()
                                } else {
                                    restClient.editMessage(instanceUrl, jwtToken, editing.id, updatedText)
                                }
                                wsClient.updateLocalMessage(channelId, updatedMsg)
                            }.onFailure { err -> errorText = err.message }
                        }
                        return@IconButton
                    }
                    val contentToSend = draft.trim().ifBlank { null }
                    val attsToSend = pendingAttachments.toList()
                    val replyId = replyingTo?.id
                    draft = ""
                    draftPrefs.edit().remove(channelId).apply()
                    pendingAttachments.clear()
                    replyingTo = null
                    errorText = null
                    if (attsToSend.isEmpty()) {
                        wsClient.enqueueOrSendMessage(
                            channelId = channelId,
                            content = contentToSend,
                            replyToId = replyId,
                            attachments = emptyList(),
                            isDm = isDm,
                        )
                    } else {
                        scope.launch {
                            isUploadingAttachments = true
                            val uploadedIds = mutableListOf<String>()
                            val uploadRes = runCatching {
                                attsToSend.forEachIndexed { idx, att ->
                                    uploadProgressText = "Enviando ${att.fileName} (${idx + 1}/${attsToSend.size})..."
                                    uploadProgressFraction = 0f
                                    val localUriStr = att.localUri
                                    val uploaded = if (!localUriStr.isNullOrBlank() && att.bytes.isEmpty()) {
                                        val parsedUri = Uri.parse(localUriStr)
                                        restClient.uploadFileTusFromStream(
                                            instanceUrl = instanceUrl,
                                            token = jwtToken,
                                            originalName = att.fileName,
                                            mimeType = att.mimeType,
                                            totalSize = att.sizeBytes,
                                            openStream = {
                                                context.contentResolver.openInputStream(parsedUri)
                                                    ?: throw IllegalStateException("Não foi possível abrir o arquivo selecionado")
                                            },
                                            onProgress = { p -> uploadProgressFraction = p },
                                        )
                                    } else {
                                        restClient.uploadFileTus(
                                            instanceUrl = instanceUrl,
                                            token = jwtToken,
                                            originalName = att.fileName,
                                            mimeType = att.mimeType,
                                            bytes = att.bytes,
                                            onProgress = { p -> uploadProgressFraction = p },
                                        )
                                    }
                                    uploadedIds.add(uploaded.id)
                                }
                                val sentMsg = if (isDm) {
                                    restClient.sendDmMessage(
                                        instanceUrl = instanceUrl,
                                        token = jwtToken,
                                        dmChannelId = channelId,
                                        content = contentToSend,
                                        attachmentIds = uploadedIds,
                                        replyToId = replyId,
                                    ).toChannelMessage()
                                } else {
                                    restClient.sendMessage(
                                        instanceUrl = instanceUrl,
                                        token = jwtToken,
                                        channelId = channelId,
                                        content = contentToSend,
                                        attachmentIds = uploadedIds,
                                        replyToId = replyId,
                                    )
                                }
                                wsClient.appendLocalMessage(channelId, sentMsg)
                            }
                            isUploadingAttachments = false
                            uploadProgressText = null
                            uploadProgressFraction = null
                            uploadRes.onFailure { err ->
                                if (err is BackspaceApiException && err.statusCode in 400..499) {
                                    errorText = err.message
                                } else {
                                    wsClient.enqueueOrSendMessage(
                                        channelId = channelId,
                                        content = contentToSend,
                                        replyToId = replyId,
                                        attachments = attsToSend,
                                        isDm = isDm,
                                    )
                                }
                            }
                        }
                    }
                },
            ) {
                Icon(
                    imageVector = Icons.AutoMirrored.Filled.Send,
                    contentDescription = "Send",
                    tint = if (canSend) colors.accentPrimary else colors.textTertiary,
                )
            }
        }
    }
}

@Composable
private fun PollMessageCard(
    poll: PollSummary,
    myUserId: String?,
    isSpaceAdmin: Boolean,
    instanceUrl: String,
    jwtToken: String,
    restClient: BackspaceRestClient,
    wsClient: BackspaceWebSocketClient,
    onError: (String?) -> Unit,
) {
    val colors = AetherTheme.colors
    val scope = rememberCoroutineScope()
    var isBusy by remember(poll.id) { mutableStateOf(false) }
    val sortedOptions = remember(poll.options) { poll.options.sortedBy { it.position } }
    val totalVotesSafe = poll.totalVotes.coerceAtLeast(1)
    val canClose = !poll.isClosed && (poll.creatorId == myUserId || isSpaceAdmin)

    Column(
        modifier = Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text(
            text = poll.question,
            style = MaterialTheme.typography.titleSmall,
            fontWeight = FontWeight.SemiBold,
            color = colors.textPrimary,
        )
        if (poll.maxSelections != 1) {
            Text(
                text = if (poll.maxSelections <= 0) {
                    "Múltipla escolha"
                } else {
                    "Escolha até ${poll.maxSelections}"
                },
                style = MaterialTheme.typography.labelSmall,
                color = colors.textTertiary,
            )
        }

        sortedOptions.forEach { opt ->
            val isSelected = opt.id in poll.myOptionIds
            val fraction = if (poll.totalVotes > 0) {
                (opt.voteCount.toFloat() / totalVotesSafe.toFloat()).coerceIn(0f, 1f)
            } else {
                0f
            }
            val pct = if (poll.totalVotes > 0) {
                ((opt.voteCount * 100f) / poll.totalVotes.toFloat()).roundToInt()
            } else {
                0
            }

            Surface(
                color = colors.bgElevated,
                shape = RoundedCornerShape(10.dp),
                border = BorderStroke(
                    width = 1.dp,
                    color = if (isSelected) colors.accentPrimary else colors.borderSoft,
                ),
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .clickable(enabled = !poll.isClosed && !isBusy) {
                        val nextOptionIds = if (poll.maxSelections == 1) {
                            if (isSelected) emptyList() else listOf(opt.id)
                        } else {
                            val current = poll.myOptionIds.toMutableList()
                            if (isSelected) {
                                current.remove(opt.id)
                            } else if (poll.maxSelections <= 0 || current.size < poll.maxSelections) {
                                current.add(opt.id)
                            }
                            current
                        }
                        isBusy = true
                        scope.launch {
                            runCatching {
                                restClient.votePoll(
                                    instanceUrl = instanceUrl,
                                    token = jwtToken,
                                    pollId = poll.id,
                                    optionIds = nextOptionIds,
                                )
                            }.onSuccess { updated ->
                                wsClient.upsertPollLocal(updated)
                            }.onFailure { err ->
                                onError(err.message)
                            }
                            isBusy = false
                        }
                    },
            ) {
                Box(modifier = Modifier.fillMaxWidth()) {
                    if (fraction > 0f) {
                        Box(modifier = Modifier.matchParentSize()) {
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth(fraction)
                                    .fillMaxHeight()
                                    .background(
                                        if (isSelected) {
                                            colors.accentPrimary.copy(alpha = 0.28f)
                                        } else {
                                            colors.accentSky.copy(alpha = 0.16f)
                                        },
                                    ),
                            )
                        }
                    }
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 10.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        if (isSelected) {
                            Icon(
                                imageVector = Icons.Default.Check,
                                contentDescription = null,
                                tint = colors.accentPrimary,
                                modifier = Modifier.size(16.dp),
                            )
                            Spacer(Modifier.width(6.dp))
                        }
                        Text(
                            text = opt.label,
                            style = MaterialTheme.typography.bodySmall,
                            fontWeight = if (isSelected) FontWeight.SemiBold else FontWeight.Normal,
                            color = colors.textPrimary,
                            modifier = Modifier.weight(1f),
                        )
                        Spacer(Modifier.width(8.dp))
                        Text(
                            text = "${opt.voteCount} ($pct%)",
                            style = MaterialTheme.typography.labelSmall,
                            color = if (isSelected) colors.accentPrimary else colors.textSecondary,
                        )
                    }
                }
            }
        }

        val footerText = buildString {
            append("${poll.totalVoters} votantes")
            if (poll.isAnonymous) append(" · Anônima")
            if (poll.isClosed) append(" · Encerrada")
        }
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Text(
                text = footerText,
                style = MaterialTheme.typography.labelSmall,
                color = colors.textTertiary,
                modifier = Modifier.weight(1f),
            )
            if (canClose) {
                TextButton(
                    enabled = !isBusy,
                    onClick = {
                        isBusy = true
                        scope.launch {
                            runCatching {
                                restClient.closePoll(
                                    instanceUrl = instanceUrl,
                                    token = jwtToken,
                                    pollId = poll.id,
                                )
                            }.onSuccess { closed ->
                                wsClient.upsertPollLocal(closed)
                            }.onFailure { err ->
                                onError(err.message)
                            }
                            isBusy = false
                        }
                    },
                ) {
                    Text(
                        text = "Encerrar",
                        style = MaterialTheme.typography.labelSmall,
                        color = colors.accentPeach,
                    )
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun CreatePollDialog(
    instanceUrl: String,
    jwtToken: String,
    channelId: String,
    restClient: BackspaceRestClient,
    onCreated: (PollSummary) -> Unit,
    onDismiss: () -> Unit,
) {
    val colors = AetherTheme.colors
    val scope = rememberCoroutineScope()
    var question by remember { mutableStateOf("") }
    val options = remember { mutableStateListOf("", "") }
    var allowMultiple by remember { mutableStateOf(false) }
    var isAnonymous by remember { mutableStateOf(false) }
    var durationHours by remember { mutableStateOf(24) }
    var creating by remember { mutableStateOf(false) }
    var localError by remember { mutableStateOf<String?>(null) }

    val validOptions = options.map { it.trim() }.filter { it.isNotEmpty() }
    val canSubmit = question.trim().isNotEmpty() && validOptions.size >= 2 && !creating

    AlertDialog(
        onDismissRequest = { if (!creating) onDismiss() },
        containerColor = colors.bgChannel,
        title = {
            Text(
                text = "Nova Enquete",
                color = colors.textPrimary,
                style = MaterialTheme.typography.titleMedium,
            )
        },
        text = {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                val errMsg = localError
                if (!errMsg.isNullOrBlank()) {
                    Text(
                        text = errMsg,
                        color = colors.accentPeach,
                        style = MaterialTheme.typography.bodySmall,
                    )
                }

                OutlinedTextField(
                    value = question,
                    onValueChange = { question = it },
                    label = { Text("Pergunta") },
                    enabled = !creating,
                    maxLines = 2,
                    modifier = Modifier.fillMaxWidth(),
                )

                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(
                        text = "Opções",
                        style = MaterialTheme.typography.labelMedium,
                        color = colors.textSecondary,
                    )
                    options.forEachIndexed { index, value ->
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            OutlinedTextField(
                                value = value,
                                onValueChange = { options[index] = it },
                                placeholder = { Text("Opção ${index + 1}") },
                                singleLine = true,
                                enabled = !creating,
                                modifier = Modifier.weight(1f),
                            )
                            if (options.size > 2) {
                                IconButton(
                                    enabled = !creating,
                                    onClick = { options.removeAt(index) },
                                    modifier = Modifier.size(32.dp),
                                ) {
                                    Icon(
                                        imageVector = Icons.Default.Close,
                                        contentDescription = "Remover opção",
                                        tint = colors.textSecondary,
                                        modifier = Modifier.size(18.dp),
                                    )
                                }
                            }
                        }
                    }
                    if (options.size < 6) {
                        TextButton(
                            enabled = !creating,
                            onClick = { options.add("") },
                        ) {
                            Text("+ Opção", color = colors.accentPrimary)
                        }
                    }
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text(
                        text = "Múltipla escolha",
                        style = MaterialTheme.typography.bodyMedium,
                        color = colors.textPrimary,
                    )
                    Switch(
                        checked = allowMultiple,
                        onCheckedChange = { allowMultiple = it },
                        enabled = !creating,
                    )
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text(
                        text = "Anônima",
                        style = MaterialTheme.typography.bodyMedium,
                        color = colors.textPrimary,
                    )
                    Switch(
                        checked = isAnonymous,
                        onCheckedChange = { isAnonymous = it },
                        enabled = !creating,
                    )
                }

                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(
                        text = "Duração",
                        style = MaterialTheme.typography.labelMedium,
                        color = colors.textSecondary,
                    )
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        POLL_DURATION_OPTIONS.forEach { (hours, label) ->
                            FilterChip(
                                selected = durationHours == hours,
                                onClick = { if (!creating) durationHours = hours },
                                label = { Text(label) },
                            )
                        }
                    }
                }
            }
        },
        confirmButton = {
            TextButton(
                enabled = canSubmit,
                onClick = {
                    creating = true
                    localError = null
                    scope.launch {
                        runCatching {
                            restClient.createPoll(
                                instanceUrl = instanceUrl,
                                token = jwtToken,
                                channelId = channelId,
                                question = question.trim(),
                                options = validOptions,
                                isAnonymous = isAnonymous,
                                maxSelections = if (allowMultiple) validOptions.size else 1,
                                durationHours = durationHours,
                            )
                        }.onSuccess { created ->
                            creating = false
                            onCreated(created)
                        }.onFailure { err ->
                            creating = false
                            localError = err.message ?: "Erro ao criar enquete"
                        }
                    }
                },
            ) {
                Text(
                    text = if (creating) "Criando..." else "Criar enquete",
                    color = if (canSubmit) colors.accentPrimary else colors.textTertiary,
                )
            }
        },
        dismissButton = {
            TextButton(
                enabled = !creating,
                onClick = onDismiss,
            ) {
                Text("Cancelar", color = colors.textSecondary)
            }
        },
    )
}

@Composable
private fun PendingAttachmentChip(
    attachment: PendingAttachmentPayload,
    onRemove: () -> Unit,
) {
    val colors = AetherTheme.colors
    val context = LocalContext.current
    var previewBitmap by remember(attachment.id) { mutableStateOf<ImageBitmap?>(null) }

    LaunchedEffect(attachment.id, attachment.localUri, attachment.bytes.size) {
        if (!attachment.isImage) {
            previewBitmap = null
            return@LaunchedEffect
        }
        previewBitmap = withContext(Dispatchers.Default) {
            decodeThumbnailBitmap(context, attachment, maxDimPx = 144)
        }
    }

    Surface(
        color = colors.bgChannel,
        shape = RoundedCornerShape(12.dp),
    ) {
        Box(modifier = Modifier.padding(8.dp)) {
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                modifier = Modifier.width(84.dp),
            ) {
                val currentPreviewBitmap = previewBitmap
                if (currentPreviewBitmap != null) {
                    Image(
                        bitmap = currentPreviewBitmap,
                        contentDescription = attachment.fileName,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier
                            .size(56.dp)
                            .clip(RoundedCornerShape(8.dp)),
                    )
                } else {
                    Box(
                        modifier = Modifier
                            .size(56.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .background(colors.bgElevated),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            imageVector = Icons.Default.Description,
                            contentDescription = null,
                            tint = colors.accentPrimary,
                        )
                    }
                }
                Spacer(Modifier.height(4.dp))
                Text(
                    text = attachment.fileName,
                    style = MaterialTheme.typography.labelSmall,
                    color = colors.textPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            IconButton(
                onClick = onRemove,
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .size(22.dp)
                    .clip(CircleShape)
                    .background(Color.Black.copy(alpha = 0.7f)),
            ) {
                Icon(
                    imageVector = Icons.Default.Close,
                    contentDescription = "Remove",
                    tint = Color.White,
                    modifier = Modifier.size(14.dp),
                )
            }
        }
    }
}

private fun formatFileSize(bytes: Long): String = when {
    bytes >= 1_048_576L -> String.format(Locale.getDefault(), "%.1f MB", bytes / 1_048_576.0)
    bytes >= 1_024L -> String.format(Locale.getDefault(), "%.1f KB", bytes / 1_024.0)
    else -> "$bytes B"
}

@OptIn(ExperimentalLayoutApi::class, ExperimentalFoundationApi::class)
@Composable
private fun MediaPickerDialog(
    instanceUrl: String,
    jwtToken: String,
    restClient: BackspaceRestClient,
    onInsertEmoji: (String) -> Unit,
    onSendUrl: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val colors = AetherTheme.colors
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var tab by remember { mutableStateOf(0) } // 0 = Emoji, 1 = GIF, 2 = Stickers
    var gifQuery by remember { mutableStateOf("") }
    var gifs by remember { mutableStateOf<List<GifItem>>(emptyList()) }
    var stickers by remember { mutableStateOf<List<StickerItem>>(emptyList()) }
    var stickerPendingDelete by remember { mutableStateOf<StickerItem?>(null) }
    var statusText by remember { mutableStateOf<String?>(null) }

    val stickerUploadLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.GetContent(),
    ) { uri: Uri? ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            statusText = null
            runCatching {
                val (fileName, mimeType, bytes) = readUriPayload(context, uri)
                val cleanName = fileName.substringBeforeLast('.').take(40).ifBlank { "sticker" }
                val uploaded = restClient.uploadSticker(instanceUrl, jwtToken, cleanName, mimeType, bytes)
                stickers = listOf(uploaded) + stickers
            }.onFailure { statusText = it.message }
        }
    }

    LaunchedEffect(tab, gifQuery) {
        statusText = null
        if (tab == 1) {
            runCatching {
                if (gifQuery.isBlank()) {
                    restClient.getTrendingGifs(instanceUrl, jwtToken)
                } else {
                    restClient.searchGifs(instanceUrl, jwtToken, gifQuery)
                }
            }.onSuccess { gifs = it }.onFailure { statusText = it.message }
        } else if (tab == 2 && stickers.isEmpty()) {
            runCatching { restClient.getStickers(instanceUrl, jwtToken) }
                .onSuccess { stickers = it }
                .onFailure { statusText = it.message }
        }
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = colors.bgChannel,
        title = {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                FilterChip(selected = tab == 0, onClick = { tab = 0 }, label = { Text("Emoji") })
                FilterChip(selected = tab == 1, onClick = { tab = 1 }, label = { Text("GIF") })
                FilterChip(selected = tab == 2, onClick = { tab = 2 }, label = { Text("Stickers") })
            }
        },
        text = {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 340.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                if (!statusText.isNullOrBlank()) {
                    Text(statusText!!, color = colors.accentPeach, style = MaterialTheme.typography.bodySmall)
                }
                when (tab) {
                    0 -> {
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            PICKER_EMOJIS.forEach { emoji ->
                                Text(
                                    text = emoji,
                                    style = MaterialTheme.typography.headlineSmall,
                                    modifier = Modifier
                                        .clickable { onInsertEmoji(emoji) }
                                        .padding(4.dp),
                                )
                            }
                        }
                    }

                    1 -> {
                        OutlinedTextField(
                            value = gifQuery,
                            onValueChange = { gifQuery = it },
                            placeholder = { Text("GIF...") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        LazyColumn(
                            modifier = Modifier.heightIn(max = 240.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            items(gifs.chunked(2)) { pair ->
                                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    pair.forEach { gif ->
                                        AsyncImage(
                                            model = ImageRequest.Builder(context)
                                                .data(gif.bestPreview)
                                                .crossfade(true)
                                                .build(),
                                            contentDescription = gif.title,
                                            contentScale = ContentScale.Crop,
                                            modifier = Modifier
                                                .weight(1f)
                                                .height(92.dp)
                                                .clip(RoundedCornerShape(8.dp))
                                                .background(colors.bgBase)
                                                .clickable { if (gif.url.isNotBlank()) onSendUrl(gif.url) },
                                        )
                                    }
                                    if (pair.size == 1) Spacer(Modifier.weight(1f))
                                }
                            }
                        }
                    }

                    else -> {
                        TextButton(
                            onClick = { stickerUploadLauncher.launch("image/*") },
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text("+ Enviar nova figurinha", color = colors.accentPrimary)
                        }
                        if (stickers.isEmpty()) {
                            Text("Nenhuma figurinha ainda.", color = colors.textSecondary)
                        } else {
                            LazyColumn(
                                modifier = Modifier.heightIn(max = 230.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                items(stickers.chunked(3)) { row ->
                                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                        row.forEach { st ->
                                            val stUrl = st.assetUrl(instanceUrl)
                                            val stToken = st.sendToken(instanceUrl)
                                            AsyncImage(
                                                model = ImageRequest.Builder(context)
                                                    .data(stUrl)
                                                    .apply {
                                                        if (jwtToken.isNotBlank() && UploadUrlResolver.isSameOriginAsInstance(stUrl, instanceUrl)) {
                                                            addHeader("Authorization", "Bearer $jwtToken")
                                                        }
                                                    }
                                                    .crossfade(true)
                                                    .build(),
                                                contentDescription = st.name,
                                                contentScale = ContentScale.Fit,
                                                modifier = Modifier
                                                    .weight(1f)
                                                    .height(76.dp)
                                                    .clip(RoundedCornerShape(8.dp))
                                                    .background(colors.bgBase)
                                                    .combinedClickable(
                                                        onClick = { onSendUrl(stToken) },
                                                        onLongClick = { stickerPendingDelete = st },
                                                    ),
                                            )
                                        }
                                        repeat(3 - row.size) { Spacer(Modifier.weight(1f)) }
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

    stickerPendingDelete?.let { stToDelete ->
        AlertDialog(
            onDismissRequest = { stickerPendingDelete = null },
            containerColor = colors.bgChannel,
            title = { Text("Excluir figurinha?", color = colors.textPrimary) },
            text = {
                val stickerLabel = stToDelete.name.ifBlank { "esta figurinha" }
                Text(
                    text = "Deseja excluir \"$stickerLabel\"? Esta ação não pode ser desfeita.",
                    color = colors.textSecondary,
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        val targetId = stToDelete.id
                        stickerPendingDelete = null
                        scope.launch {
                            runCatching {
                                restClient.deleteSticker(instanceUrl, jwtToken, targetId)
                                stickers = stickers.filterNot { it.id == targetId }
                            }.onFailure { statusText = it.message }
                        }
                    },
                ) {
                    Text("Excluir", color = colors.accentPeach)
                }
            },
            dismissButton = {
                TextButton(onClick = { stickerPendingDelete = null }) {
                    Text("Cancelar", color = colors.textSecondary)
                }
            },
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ReactionEmojiPickerSheet(
    instanceUrl: String,
    jwtToken: String,
    restClient: BackspaceRestClient,
    onSelectReaction: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val colors = AetherTheme.colors
    val context = LocalContext.current
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    var searchQuery by remember { mutableStateOf("") }
    var selectedCategory by remember { mutableStateOf(REACTION_CATEGORIES.first()) }
    var stickers by remember { mutableStateOf<List<StickerItem>>(emptyList()) }
    var stickersLoaded by remember { mutableStateOf(false) }
    var stickerError by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(selectedCategory) {
        if (selectedCategory == "Figurinhas" && !stickersLoaded) {
            stickerError = null
            runCatching { restClient.getStickers(instanceUrl, jwtToken) }
                .onSuccess {
                    stickers = it
                    stickersLoaded = true
                }
                .onFailure { stickerError = it.message }
        }
    }

    val filteredEmojis = remember(searchQuery, selectedCategory) {
        val q = searchQuery.trim().lowercase()
        if (q.isNotBlank()) {
            REACTION_EMOJI_CATALOG.filter { entry ->
                entry.emoji.contains(q) ||
                    entry.category.lowercase().contains(q) ||
                    entry.keywords.lowercase().contains(q)
            }
        } else {
            REACTION_EMOJI_CATALOG.filter { it.category == selectedCategory }
        }
    }

    val filteredStickers = remember(stickers, searchQuery) {
        val q = searchQuery.trim().lowercase()
        if (q.isBlank()) {
            stickers
        } else {
            stickers.filter { it.name.lowercase().contains(q) }
        }
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = colors.bgChannel,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(horizontal = 16.dp)
                .padding(bottom = 16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Text(
                text = "Reagir com emoji ou figurinha",
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold,
                color = colors.textPrimary,
            )

            OutlinedTextField(
                value = searchQuery,
                onValueChange = { searchQuery = it },
                placeholder = { Text("Buscar emoji, categoria ou figurinha...") },
                leadingIcon = {
                    Icon(
                        imageVector = Icons.Default.Search,
                        contentDescription = null,
                        tint = colors.textSecondary,
                    )
                },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )

            LazyRow(
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                items(REACTION_CATEGORIES, key = { it }) { category ->
                    FilterChip(
                        selected = selectedCategory == category,
                        onClick = { selectedCategory = category },
                        label = { Text(category) },
                    )
                }
            }

            if (selectedCategory == "Figurinhas") {
                val errMsg = stickerError
                if (!errMsg.isNullOrBlank()) {
                    Text(
                        text = errMsg,
                        color = colors.accentPeach,
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
                if (!stickersLoaded && errMsg == null) {
                    Text(
                        text = "Carregando figurinhas...",
                        color = colors.textSecondary,
                        style = MaterialTheme.typography.bodySmall,
                        modifier = Modifier.padding(vertical = 12.dp),
                    )
                } else if (filteredStickers.isEmpty()) {
                    Text(
                        text = "Nenhuma figurinha encontrada.",
                        color = colors.textSecondary,
                        style = MaterialTheme.typography.bodySmall,
                        modifier = Modifier.padding(vertical = 12.dp),
                    )
                } else {
                    LazyColumn(
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(max = 280.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        items(filteredStickers.chunked(4)) { row ->
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                row.forEach { st ->
                                    val stUrl = st.assetUrl(instanceUrl)
                                    val stToken = st.sendToken(instanceUrl)
                                    Surface(
                                        color = colors.bgElevated,
                                        shape = RoundedCornerShape(10.dp),
                                        border = BorderStroke(1.dp, colors.borderSoft),
                                        modifier = Modifier
                                            .weight(1f)
                                            .height(70.dp)
                                            .clip(RoundedCornerShape(10.dp))
                                            .clickable { onSelectReaction(stToken) },
                                    ) {
                                        AsyncImage(
                                            model = ImageRequest.Builder(context)
                                                .data(stUrl)
                                                .apply {
                                                    if (jwtToken.isNotBlank() && UploadUrlResolver.isSameOriginAsInstance(stUrl, instanceUrl)) {
                                                        addHeader("Authorization", "Bearer $jwtToken")
                                                    }
                                                }
                                                .crossfade(true)
                                                .build(),
                                            contentDescription = st.name,
                                            contentScale = ContentScale.Fit,
                                            modifier = Modifier
                                                .fillMaxSize()
                                                .padding(6.dp),
                                        )
                                    }
                                }
                                repeat(4 - row.size) { Spacer(Modifier.weight(1f)) }
                            }
                        }
                    }
                }
            } else {
                if (filteredEmojis.isEmpty()) {
                    Text(
                        text = "Nenhum emoji encontrado.",
                        color = colors.textSecondary,
                        style = MaterialTheme.typography.bodySmall,
                        modifier = Modifier.padding(vertical = 12.dp),
                    )
                } else {
                    LazyColumn(
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(max = 280.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        items(filteredEmojis.chunked(7)) { row ->
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(4.dp),
                            ) {
                                row.forEach { entry ->
                                    Box(
                                        contentAlignment = Alignment.Center,
                                        modifier = Modifier
                                            .weight(1f)
                                            .height(42.dp)
                                            .clip(RoundedCornerShape(10.dp))
                                            .clickable { onSelectReaction(entry.emoji) },
                                    ) {
                                        Text(
                                            text = entry.emoji,
                                            style = MaterialTheme.typography.headlineSmall,
                                        )
                                    }
                                }
                                repeat(7 - row.size) { Spacer(Modifier.weight(1f)) }
                            }
                        }
                    }
                }
            }
        }
    }
}

private suspend fun readUriMetadata(
    context: Context,
    uri: Uri,
): Triple<String, String, Long> = withContext(Dispatchers.IO) {
    val resolver = context.contentResolver
    var fileName = "attachment"
    var sizeBytes = -1L
    resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { cursor ->
        if (cursor.moveToFirst()) {
            val nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
            if (nameIdx >= 0) fileName = cursor.getString(nameIdx) ?: fileName
            val sizeIdx = cursor.getColumnIndex(OpenableColumns.SIZE)
            if (sizeIdx >= 0 && !cursor.isNull(sizeIdx)) sizeBytes = cursor.getLong(sizeIdx)
        }
    }
    if (sizeBytes < 0L) {
        sizeBytes = runCatching {
            resolver.openAssetFileDescriptor(uri, "r")?.use { it.length } ?: -1L
        }.getOrDefault(-1L)
    }
    if (sizeBytes < 0L) {
        // Fallback: conta bytes em streaming sem reter na memória
        var counted = 0L
        val buf = ByteArray(16 * 1024)
        resolver.openInputStream(uri)?.use { input ->
            while (true) {
                val n = input.read(buf)
                if (n <= 0) break
                counted += n
            }
        } ?: throw IllegalStateException("Cannot read selected file")
        sizeBytes = counted
    }
    val mimeType = resolver.getType(uri) ?: "application/octet-stream"
    Triple(fileName, mimeType, sizeBytes)
}

private fun decodeThumbnailBitmap(
    context: Context,
    attachment: PendingAttachmentPayload,
    maxDimPx: Int,
): ImageBitmap? = runCatching {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    val uriStr = attachment.localUri
    if (!uriStr.isNullOrBlank() && attachment.bytes.isEmpty()) {
        val uri = Uri.parse(uriStr)
        val orientation = runCatching {
            context.contentResolver.openInputStream(uri)?.use {
                ExifInterface(it).getAttributeInt(
                    ExifInterface.TAG_ORIENTATION,
                    ExifInterface.ORIENTATION_NORMAL,
                )
            }
        }.getOrDefault(ExifInterface.ORIENTATION_NORMAL) ?: ExifInterface.ORIENTATION_NORMAL
        context.contentResolver.openInputStream(uri)?.use {
            BitmapFactory.decodeStream(it, null, bounds)
        }
        val sample = computeInSampleSize(bounds.outWidth, bounds.outHeight, maxDimPx)
        val opts = BitmapFactory.Options().apply { inSampleSize = sample }
        context.contentResolver.openInputStream(uri)?.use {
            BitmapFactory.decodeStream(it, null, opts)?.let { bmp ->
                applyExifOrientation(bmp, orientation).asImageBitmap()
            }
        }
    } else if (attachment.bytes.isNotEmpty()) {
        val orientation = runCatching {
            ByteArrayInputStream(attachment.bytes).use {
                ExifInterface(it).getAttributeInt(
                    ExifInterface.TAG_ORIENTATION,
                    ExifInterface.ORIENTATION_NORMAL,
                )
            }
        }.getOrDefault(ExifInterface.ORIENTATION_NORMAL)
        BitmapFactory.decodeByteArray(attachment.bytes, 0, attachment.bytes.size, bounds)
        val sample = computeInSampleSize(bounds.outWidth, bounds.outHeight, maxDimPx)
        val opts = BitmapFactory.Options().apply { inSampleSize = sample }
        BitmapFactory.decodeByteArray(attachment.bytes, 0, attachment.bytes.size, opts)?.let { bmp ->
            applyExifOrientation(bmp, orientation).asImageBitmap()
        }
    } else {
        null
    }
}.getOrNull()

private fun applyExifOrientation(bitmap: Bitmap, orientation: Int): Bitmap {
    val matrix = Matrix()
    when (orientation) {
        ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.setScale(-1f, 1f)
        ExifInterface.ORIENTATION_ROTATE_180 -> matrix.setRotate(180f)
        ExifInterface.ORIENTATION_FLIP_VERTICAL -> {
            matrix.setRotate(180f)
            matrix.postScale(-1f, 1f)
        }
        ExifInterface.ORIENTATION_TRANSPOSE -> {
            matrix.setRotate(90f)
            matrix.postScale(-1f, 1f)
        }
        ExifInterface.ORIENTATION_ROTATE_90 -> matrix.setRotate(90f)
        ExifInterface.ORIENTATION_TRANSVERSE -> {
            matrix.setRotate(-90f)
            matrix.postScale(-1f, 1f)
        }
        ExifInterface.ORIENTATION_ROTATE_270 -> matrix.setRotate(-90f)
        else -> return bitmap
    }
    return runCatching {
        val rotated = Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
        if (rotated !== bitmap) bitmap.recycle()
        rotated
    }.getOrDefault(bitmap)
}

private fun computeInSampleSize(width: Int, height: Int, maxDimPx: Int): Int {
    if (width <= 0 || height <= 0) return 1
    var inSample = 1
    while ((width / inSample) > maxDimPx * 2 || (height / inSample) > maxDimPx * 2) {
        inSample *= 2
    }
    return inSample
}

private suspend fun readUriPayload(
    context: Context,
    uri: Uri,
): Triple<String, String, ByteArray> = withContext(Dispatchers.IO) {
    val resolver = context.contentResolver
    var fileName = "attachment"
    resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
        if (cursor.moveToFirst()) {
            val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
            if (idx >= 0) fileName = cursor.getString(idx) ?: fileName
        }
    }
    val mimeType = resolver.getType(uri) ?: "application/octet-stream"
    val bytes = resolver.openInputStream(uri)?.use { it.readBytes() }
        ?: throw IllegalStateException("Cannot read selected file")
    Triple(fileName, mimeType, bytes)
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
