package com.backspace.feature.chat

import android.content.Intent
import android.net.Uri
import android.widget.Toast
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import com.backspace.core.designsystem.AetherTheme

private val CODE_BLOCK_REGEX = Regex("""```([a-zA-Z0-9_+-]*)\r?\n([\s\S]*?)```""")
private val INLINE_TOKEN_REGEX = Regex(
    """(https?://[^\s<>]+)|(\*\*[^*\n]+\*\*)|(\*[^*\n]+\*)|(`[^`\n]+`)|(~~[^~\n]+~~)|(\|\|[^|\n]+\|\|)|(<@&([^>\s]+)>)|(<@!?([^>&\s]+)>)|(@[a-zA-Z0-9_.-]+)|(:[a-zA-Z0-9_+-]{2,32}:)""",
)
private val ORDERED_LIST_REGEX = Regex("""^(\d+)\.\s+(.*)$""")

private val EMOJI_SHORTCODES = mapOf(
    ":smile:" to "😄",
    ":grinning:" to "😀",
    ":joy:" to "😂",
    ":rofl:" to "🤣",
    ":wink:" to "😉",
    ":blush:" to "😊",
    ":heart_eyes:" to "😍",
    ":kissing_heart:" to "😘",
    ":thinking:" to "🤔",
    ":neutral_face:" to "😐",
    ":expressionless:" to "😑",
    ":unamused:" to "😒",
    ":pensive:" to "😔",
    ":cry:" to "😢",
    ":sob:" to "😭",
    ":angry:" to "😠",
    ":rage:" to "😡",
    ":scream:" to "😱",
    ":sunglasses:" to "😎",
    ":partying_face:" to "🥳",
    ":pleading_face:" to "🥺",
    ":skull:" to "💀",
    ":ghost:" to "👻",
    ":clown:" to "🤡",
    ":poop:" to "💩",
    ":thumbsup:" to "👍",
    ":+1:" to "👍",
    ":thumbsdown:" to "👎",
    ":-1:" to "👎",
    ":clap:" to "👏",
    ":wave:" to "👋",
    ":pray:" to "🙏",
    ":muscle:" to "💪",
    ":eyes:" to "👀",
    ":heart:" to "❤️",
    ":broken_heart:" to "💔",
    ":fire:" to "🔥",
    ":sparkles:" to "✨",
    ":star:" to "⭐",
    ":100:" to "💯",
    ":check:" to "✅",
    ":white_check_mark:" to "✅",
    ":x:" to "❌",
    ":warning:" to "⚠️",
    ":tada:" to "🎉",
    ":rocket:" to "🚀",
    ":bulb:" to "💡",
    ":bell:" to "🔔",
    ":microphone:" to "🎤",
    ":headphones:" to "🎧",
    ":video_game:" to "🎮",
)

private sealed interface MdSegment {
    data class TextBlock(val text: String) : MdSegment
    data class CodeBlock(val lang: String, val code: String) : MdSegment
}

@Composable
fun MarkdownMessageText(
    text: String,
    edited: Boolean,
    modifier: Modifier = Modifier,
    roleNamesById: Map<String, Pair<String, Color?>> = emptyMap(),
    userNamesById: Map<String, String> = emptyMap(),
    onLongClick: (() -> Unit)? = null,
) {
    val colors = AetherTheme.colors
    val context = LocalContext.current
    val clipboard = LocalClipboardManager.current

    val segments = remember(text) {
        val out = mutableListOf<MdSegment>()
        var cursor = 0
        for (match in CODE_BLOCK_REGEX.findAll(text)) {
            if (match.range.first > cursor) {
                val before = text.substring(cursor, match.range.first).trimEnd('\r', '\n')
                if (before.isNotEmpty()) out.add(MdSegment.TextBlock(before))
            }
            val lang = match.groupValues[1].trim()
            val code = match.groupValues[2].trimEnd('\r', '\n')
            out.add(MdSegment.CodeBlock(lang = lang, code = code))
            cursor = match.range.last + 1
        }
        if (cursor < text.length) {
            val tail = text.substring(cursor).trimStart('\r', '\n')
            if (tail.isNotEmpty()) out.add(MdSegment.TextBlock(tail))
        }
        if (out.isEmpty()) {
            out.add(MdSegment.TextBlock(text))
        }
        out.toList()
    }

    Column(
        modifier = modifier,
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        segments.forEachIndexed { segIndex, segment ->
            val isLastSegment = segIndex == segments.lastIndex
            when (segment) {
                is MdSegment.CodeBlock -> {
                    Surface(
                        color = colors.bgBase,
                        shape = RoundedCornerShape(8.dp),
                        border = BorderStroke(1.dp, colors.borderSoft),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Column {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .background(colors.bgElevated)
                                    .padding(horizontal = 10.dp, vertical = 5.dp),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    text = segment.lang.ifBlank { "código" },
                                    style = MaterialTheme.typography.labelSmall,
                                    color = colors.textTertiary,
                                )
                                Row(
                                    modifier = Modifier
                                        .clickable {
                                            clipboard.setText(AnnotatedString(segment.code))
                                            Toast.makeText(context, "Código copiado.", Toast.LENGTH_SHORT).show()
                                        }
                                        .padding(horizontal = 4.dp, vertical = 2.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                                ) {
                                    Icon(
                                        imageVector = Icons.Default.ContentCopy,
                                        contentDescription = "Copiar código",
                                        tint = colors.textSecondary,
                                        modifier = Modifier.size(14.dp),
                                    )
                                    Text(
                                        text = "Copiar",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = colors.textSecondary,
                                    )
                                }
                            }
                            Text(
                                text = segment.code,
                                style = MaterialTheme.typography.bodySmall.copy(
                                    fontFamily = FontFamily.Monospace,
                                    color = colors.accentMint,
                                ),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .horizontalScroll(rememberScrollState())
                                    .padding(10.dp),
                            )
                        }
                    }
                    if (isLastSegment && edited) {
                        Text(
                            text = "(editado)",
                            style = MaterialTheme.typography.labelSmall,
                            color = colors.textTertiary,
                        )
                    }
                }

                is MdSegment.TextBlock -> {
                    val lines = remember(segment.text) { segment.text.split("\n") }
                    Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                        lines.forEachIndexed { lineIdx, rawLine ->
                            val isLastLine = isLastSegment && lineIdx == lines.lastIndex
                            val line = rawLine.trimEnd('\r')
                            when {
                                line.startsWith("> ") || line == ">" -> {
                                    val quoteBody = if (line.length > 2) line.substring(2) else ""
                                    Row(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .height(IntrinsicSize.Min)
                                            .padding(vertical = 2.dp),
                                    ) {
                                        Box(
                                            modifier = Modifier
                                                .width(3.dp)
                                                .fillMaxHeight()
                                                .background(colors.accentPrimary, RoundedCornerShape(2.dp)),
                                        )
                                        Spacer(Modifier.width(8.dp))
                                        InlineMarkdownText(
                                            text = quoteBody,
                                            edited = isLastLine && edited,
                                            baseStyle = MaterialTheme.typography.bodyMedium.copy(
                                                color = colors.textSecondary,
                                                fontStyle = FontStyle.Italic,
                                            ),
                                            roleNamesById = roleNamesById,
                                            userNamesById = userNamesById,
                                            onLongClick = onLongClick,
                                            modifier = Modifier.weight(1f),
                                        )
                                    }
                                }

                                line.startsWith("### ") -> {
                                    InlineMarkdownText(
                                        text = line.removePrefix("### "),
                                        edited = isLastLine && edited,
                                        baseStyle = MaterialTheme.typography.titleSmall.copy(
                                            color = colors.textPrimary,
                                            fontWeight = FontWeight.Bold,
                                        ),
                                        roleNamesById = roleNamesById,
                                        userNamesById = userNamesById,
                                        onLongClick = onLongClick,
                                    )
                                }

                                line.startsWith("## ") -> {
                                    InlineMarkdownText(
                                        text = line.removePrefix("## "),
                                        edited = isLastLine && edited,
                                        baseStyle = MaterialTheme.typography.titleMedium.copy(
                                            color = colors.textPrimary,
                                            fontWeight = FontWeight.Bold,
                                        ),
                                        roleNamesById = roleNamesById,
                                        userNamesById = userNamesById,
                                        onLongClick = onLongClick,
                                    )
                                }

                                line.startsWith("# ") -> {
                                    InlineMarkdownText(
                                        text = line.removePrefix("# "),
                                        edited = isLastLine && edited,
                                        baseStyle = MaterialTheme.typography.titleLarge.copy(
                                            color = colors.textPrimary,
                                            fontWeight = FontWeight.Bold,
                                        ),
                                        roleNamesById = roleNamesById,
                                        userNamesById = userNamesById,
                                        onLongClick = onLongClick,
                                    )
                                }

                                line.startsWith("- ") || line.startsWith("* ") -> {
                                    Row(modifier = Modifier.padding(start = 6.dp)) {
                                        Text(
                                            text = "• ",
                                            style = MaterialTheme.typography.bodyMedium,
                                            color = colors.accentPrimary,
                                        )
                                        InlineMarkdownText(
                                            text = line.substring(2),
                                            edited = isLastLine && edited,
                                            baseStyle = MaterialTheme.typography.bodyMedium.copy(color = colors.textPrimary),
                                            roleNamesById = roleNamesById,
                                            userNamesById = userNamesById,
                                            onLongClick = onLongClick,
                                        )
                                    }
                                }

                                ORDERED_LIST_REGEX.matches(line) -> {
                                    val m = ORDERED_LIST_REGEX.matchEntire(line)!!
                                    Row(modifier = Modifier.padding(start = 6.dp)) {
                                        Text(
                                            text = "${m.groupValues[1]}. ",
                                            style = MaterialTheme.typography.bodyMedium,
                                            fontWeight = FontWeight.SemiBold,
                                            color = colors.accentPrimary,
                                        )
                                        InlineMarkdownText(
                                            text = m.groupValues[2],
                                            edited = isLastLine && edited,
                                            baseStyle = MaterialTheme.typography.bodyMedium.copy(color = colors.textPrimary),
                                            roleNamesById = roleNamesById,
                                            userNamesById = userNamesById,
                                            onLongClick = onLongClick,
                                        )
                                    }
                                }

                                else -> {
                                    InlineMarkdownText(
                                        text = line,
                                        edited = isLastLine && edited,
                                        baseStyle = MaterialTheme.typography.bodyMedium.copy(color = colors.textPrimary),
                                        roleNamesById = roleNamesById,
                                        userNamesById = userNamesById,
                                        onLongClick = onLongClick,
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
private fun InlineMarkdownText(
    text: String,
    edited: Boolean,
    baseStyle: TextStyle,
    roleNamesById: Map<String, Pair<String, Color?>>,
    userNamesById: Map<String, String>,
    onLongClick: (() -> Unit)? = null,
    modifier: Modifier = Modifier,
) {
    val colors = AetherTheme.colors
    val context = LocalContext.current
    var spoilersRevealed by remember(text) { mutableStateOf(false) }

    val annotated = remember(text, edited, spoilersRevealed, roleNamesById, userNamesById) {
        buildAnnotatedString {
            var cursor = 0
            for (match in INLINE_TOKEN_REGEX.findAll(text)) {
                val start = match.range.first
                if (start > cursor) {
                    append(text.substring(cursor, start))
                }
                val raw = match.value
                when {
                    match.groups[1] != null -> { // URL
                        val s = length
                        append(raw)
                        addStyle(
                            SpanStyle(
                                color = colors.accentSky,
                                textDecoration = TextDecoration.Underline,
                            ),
                            s,
                            length,
                        )
                        addStringAnnotation("URL", raw, s, length)
                    }
                    match.groups[2] != null -> { // **bold**
                        val inner = raw.removeSurrounding("**")
                        val s = length
                        append(inner)
                        addStyle(SpanStyle(fontWeight = FontWeight.Bold), s, length)
                    }
                    match.groups[3] != null -> { // *italic*
                        val inner = raw.removeSurrounding("*")
                        val s = length
                        append(inner)
                        addStyle(SpanStyle(fontStyle = FontStyle.Italic), s, length)
                    }
                    match.groups[4] != null -> { // `code`
                        val inner = raw.removeSurrounding("`")
                        val s = length
                        append(inner)
                        addStyle(
                            SpanStyle(
                                fontFamily = FontFamily.Monospace,
                                background = colors.bgBase,
                                color = colors.accentMint,
                            ),
                            s,
                            length,
                        )
                    }
                    match.groups[5] != null -> { // ~~strike~~
                        val inner = raw.removeSurrounding("~~")
                        val s = length
                        append(inner)
                        addStyle(SpanStyle(textDecoration = TextDecoration.LineThrough), s, length)
                    }
                    match.groups[6] != null -> { // ||spoiler||
                        val inner = raw.removeSurrounding("||")
                        val s = length
                        append(if (spoilersRevealed) inner else "████████")
                        addStyle(
                            SpanStyle(
                                background = colors.bgElevated,
                                color = if (spoilersRevealed) colors.textPrimary else colors.textTertiary,
                            ),
                            s,
                            length,
                        )
                        addStringAnnotation("SPOILER", "1", s, length)
                    }
                    match.groups[7] != null -> { // <@&roleId>
                        val roleId = match.groupValues[8]
                        val info = roleNamesById[roleId]
                        val roleLabel = info?.first?.takeIf { it.isNotBlank() } ?: "cargo"
                        val roleColor = info?.second ?: colors.accentAmber
                        val s = length
                        append("@$roleLabel")
                        addStyle(
                            SpanStyle(
                                color = roleColor,
                                background = roleColor.copy(alpha = 0.2f),
                                fontWeight = FontWeight.SemiBold,
                            ),
                            s,
                            length,
                        )
                    }
                    match.groups[9] != null -> { // <@userId>
                        val uid = match.groupValues[10]
                        val userLabel = userNamesById[uid]?.takeIf { it.isNotBlank() }?.removePrefix("@") ?: "usuário"
                        val s = length
                        append("@$userLabel")
                        addStyle(
                            SpanStyle(
                                color = colors.accentPrimary,
                                background = colors.accentPrimary.copy(alpha = 0.18f),
                                fontWeight = FontWeight.SemiBold,
                            ),
                            s,
                            length,
                        )
                    }
                    match.groups[11] != null -> { // @mention
                        val s = length
                        append(raw)
                        addStyle(
                            SpanStyle(
                                color = colors.accentPrimary,
                                background = colors.accentPrimary.copy(alpha = 0.18f),
                                fontWeight = FontWeight.SemiBold,
                            ),
                            s,
                            length,
                        )
                    }
                    match.groups[12] != null -> { // :shortcode:
                        val emoji = EMOJI_SHORTCODES[raw.lowercase()]
                        append(emoji ?: raw)
                    }
                    else -> append(raw)
                }
                cursor = match.range.last + 1
            }
            if (cursor < text.length) {
                append(text.substring(cursor))
            }
            if (edited) {
                val s = length
                append(" (editado)")
                addStyle(SpanStyle(color = colors.textTertiary), s, length)
            }
        }
    }

    var textLayoutResult by remember { mutableStateOf<TextLayoutResult?>(null) }

    Text(
        text = annotated,
        style = baseStyle,
        onTextLayout = { textLayoutResult = it },
        modifier = modifier.pointerInput(annotated, onLongClick) {
            detectTapGestures(
                onTap = { tapOffset ->
                    val layout = textLayoutResult ?: return@detectTapGestures
                    val offset = layout.getOffsetForPosition(tapOffset)
                    val urlAnn = annotated.getStringAnnotations("URL", offset, offset).firstOrNull()
                    if (urlAnn != null) {
                        runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(urlAnn.item))) }
                        return@detectTapGestures
                    }
                    val spoilerAnn = annotated.getStringAnnotations("SPOILER", offset, offset).firstOrNull()
                    if (spoilerAnn != null) {
                        spoilersRevealed = !spoilersRevealed
                    }
                },
                onLongPress = {
                    onLongClick?.invoke()
                },
            )
        },
    )
}
