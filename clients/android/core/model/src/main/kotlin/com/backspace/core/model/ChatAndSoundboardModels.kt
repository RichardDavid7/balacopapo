package com.backspace.core.model

import java.net.URI
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

@Serializable
data class MessageAttachment(
    val id: String = "",
    val messageId: String = "",
    val filename: String = "",
    val originalName: String = "",
    val mimetype: String = "",
    val size: Long = 0L,
    val url: String? = null,
    val thumbnailFilename: String? = null,
    val thumbnailUrl: String? = null,
    val width: Int? = null,
    val height: Int? = null,
    val duration: Double? = null,
    val createdAt: Long = 0L,
) {
    val displayName: String get() = originalName.ifBlank { filename }
    val isImage: Boolean
        get() = mimetype.startsWith("image/", ignoreCase = true) ||
            displayName.lowercase().let { n ->
                n.endsWith(".png") || n.endsWith(".jpg") || n.endsWith(".jpeg") ||
                    n.endsWith(".webp") || n.endsWith(".gif") || n.endsWith(".avif")
            }

    val isVideo: Boolean
        get() = mimetype.startsWith("video/", ignoreCase = true) ||
            displayName.lowercase().let { n ->
                n.endsWith(".mp4") || n.endsWith(".webm") || n.endsWith(".mov") ||
                    n.endsWith(".mkv") || n.endsWith(".m4v")
            }

    val isAudio: Boolean
        get() = mimetype.startsWith("audio/", ignoreCase = true) ||
            displayName.lowercase().let { n ->
                n.endsWith(".mp3") || n.endsWith(".ogg") || n.endsWith(".wav") ||
                    n.endsWith(".m4a") || n.endsWith(".flac") || n.endsWith(".opus") ||
                    n.endsWith(".aac")
            }

    fun resolvedFileUrl(instanceUrl: String): String =
        UploadUrlResolver.resolve(instanceUrl, url?.takeIf { it.isNotBlank() } ?: filename).orEmpty()

    fun resolvedThumbnailUrl(instanceUrl: String): String =
        UploadUrlResolver.resolve(instanceUrl, thumbnailUrl?.takeIf { it.isNotBlank() } ?: thumbnailFilename) ?: resolvedFileUrl(instanceUrl)

    fun downloadPath(): String = "/api/uploads/$filename"
}

@Serializable
data class MessageReaction(
    val id: String = "",
    val messageId: String = "",
    val userId: String = "",
    val emoji: String = "",
    val createdAt: Long = 0L,
    val user: User? = null,
)

@Serializable
data class MessageEmbed(
    val id: String = "",
    val messageId: String? = null,
    val dmMessageId: String? = null,
    val url: String = "",
    val embedType: String = "",
    val type: String = "generic",
    val provider: String? = null,
    val siteName: String? = null,
    val title: String? = null,
    val description: String? = null,
    val image: String? = null,
    val imageUrl: String? = null,
    val thumbnailUrl: String? = null,
    val embedUrl: String? = null,
    val width: Int? = null,
    val height: Int? = null,
    val color: String? = null,
    val createdAt: Long = 0L,
) {
    val effectiveType: String
        get() = embedType.ifBlank { type.ifBlank { "generic" } }.lowercase()
    val effectiveProvider: String?
        get() = provider?.takeIf { it.isNotBlank() } ?: siteName?.takeIf { it.isNotBlank() }
    val effectiveImage: String?
        get() = image?.takeIf { it.isNotBlank() }
            ?: imageUrl?.takeIf { it.isNotBlank() }
            ?: thumbnailUrl?.takeIf { it.isNotBlank() }
}

object LinkEmbedHelper {
    private val httpUrlRegex = Regex("""https?://[^\s<>"]+""", RegexOption.IGNORE_CASE)
    private val youtubeIdRegex = Regex("""^[A-Za-z0-9_-]{11}$""")
    private val allowedIframeHosts = setOf(
        "www.youtube-nocookie.com",
        "www.youtube.com",
        "youtube.com",
        "player.vimeo.com",
        "open.spotify.com",
    )
    private val imageExtensions = listOf(".png", ".jpg", ".jpeg", ".gif", ".webp")
    private val videoExtensions = listOf(".mp4", ".webm", ".mov", ".m4v")
    private val audioExtensions = listOf(".mp3", ".ogg", ".wav", ".m4a", ".opus")

    fun extractHttpUrls(text: String): List<String> {
        if (text.isBlank()) return emptyList()
        val results = mutableListOf<String>()
        val seen = LinkedHashSet<String>()
        for (match in httpUrlRegex.findAll(text)) {
            val cleaned = stripTrailingPunctuation(match.value)
            val sanitized = sanitizeHttpUrl(cleaned)
            if (sanitized != null && seen.add(sanitized)) {
                results.add(sanitized)
            }
        }
        return results
    }

    fun extractYouTubeVideoId(url: String): String? {
        val safe = sanitizeHttpUrl(url) ?: return null
        val uri = runCatching { URI(safe) }.getOrNull() ?: return null
        val host = uri.host?.lowercase()?.removePrefix("www.") ?: return null
        val segments = uri.path
            .orEmpty()
            .split('/')
            .filter { it.isNotEmpty() }

        val candidate: String? = when (host) {
            "youtu.be" -> segments.firstOrNull()
            "youtube.com", "m.youtube.com", "music.youtube.com" -> {
                when (segments.firstOrNull()?.lowercase()) {
                    "watch" -> extractQueryParam(uri.rawQuery, "v")
                    "shorts", "live", "embed" -> segments.getOrNull(1)
                    else -> null
                }
            }
            "youtube-nocookie.com" -> {
                if (segments.firstOrNull()?.equals("embed", ignoreCase = true) == true) {
                    segments.getOrNull(1)
                } else {
                    null
                }
            }
            else -> null
        }
        return candidate?.takeIf { youtubeIdRegex.matches(it) }
    }

    fun sanitizeHttpUrl(raw: String?): String? {
        val trimmed = raw?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        val uri = runCatching { URI(trimmed) }.getOrNull() ?: return null
        val scheme = uri.scheme?.lowercase() ?: return null
        if (scheme != "http" && scheme != "https") return null
        val host = uri.host?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        if (host.any { it.isWhitespace() }) return null
        return trimmed
    }

    fun sanitizeIframeEmbedUrl(raw: String?): String? {
        val trimmed = raw?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        val uri = runCatching { URI(trimmed) }.getOrNull() ?: return null
        if (!uri.scheme.equals("https", ignoreCase = true)) return null
        if (uri.userInfo != null) return null
        val host = uri.host?.lowercase() ?: return null
        if (host !in allowedIframeHosts) return null
        return trimmed
    }

    fun resolveEmbedsForMessage(content: String?, serverEmbeds: List<MessageEmbed>): List<MessageEmbed> {
        val normalized = mutableListOf<MessageEmbed>()
        val coveredUrls = HashSet<String>()
        val coveredYouTubeIds = HashSet<String>()

        for (embed in serverEmbeds) {
            val ytId = extractYouTubeVideoId(embed.url)
                ?: embed.embedUrl?.let { extractYouTubeVideoId(it) }
            val processed = if (ytId != null) {
                embed.copy(
                    embedType = "video",
                    type = "video",
                    provider = "youtube",
                    embedUrl = embed.embedUrl?.takeIf { it.isNotBlank() }
                        ?: "https://www.youtube-nocookie.com/embed/$ytId",
                    image = embed.effectiveImage
                        ?: "https://i.ytimg.com/vi/$ytId/hqdefault.jpg",
                )
            } else {
                embed
            }
            normalized.add(processed)
            if (processed.url.isNotBlank()) {
                coveredUrls.add(normalizeUrlForCompare(processed.url))
            }
            if (ytId != null) {
                coveredYouTubeIds.add(ytId)
            }
        }

        val urls = extractHttpUrls(content.orEmpty())
        for (url in urls) {
            if (url.contains("/invite/", ignoreCase = true)) {
                continue
            }
            val normKey = normalizeUrlForCompare(url)
            val ytId = extractYouTubeVideoId(url)
            if (normKey in coveredUrls || (ytId != null && ytId in coveredYouTubeIds)) {
                continue
            }

            if (ytId != null) {
                normalized.add(
                    MessageEmbed(
                        id = "yt:$ytId",
                        url = url,
                        embedType = "video",
                        type = "video",
                        provider = "youtube",
                        title = "YouTube",
                        image = "https://i.ytimg.com/vi/$ytId/hqdefault.jpg",
                        embedUrl = "https://www.youtube-nocookie.com/embed/$ytId",
                    ),
                )
                coveredUrls.add(normKey)
                coveredYouTubeIds.add(ytId)
            } else {
                val pathLower = runCatching { URI(url).path }
                    .getOrNull()
                    .orEmpty()
                    .substringBefore('?')
                    .substringBefore('#')
                    .lowercase()
                when {
                    imageExtensions.any { pathLower.endsWith(it) } -> {
                        normalized.add(
                            MessageEmbed(
                                id = "img:$url",
                                url = url,
                                embedType = "image",
                                type = "image",
                                image = url,
                            ),
                        )
                        coveredUrls.add(normKey)
                    }
                    videoExtensions.any { pathLower.endsWith(it) } -> {
                        normalized.add(
                            MessageEmbed(
                                id = "vid:$url",
                                url = url,
                                embedType = "video",
                                type = "video",
                            ),
                        )
                        coveredUrls.add(normKey)
                    }
                    audioExtensions.any { pathLower.endsWith(it) } -> {
                        val audioTitle = url
                            .substringBefore('#')
                            .substringBefore('?')
                            .substringAfterLast('/')
                            .ifBlank { "Áudio" }
                        normalized.add(
                            MessageEmbed(
                                id = "aud:$url",
                                url = url,
                                embedType = "audio",
                                type = "audio",
                                title = audioTitle,
                            ),
                        )
                        coveredUrls.add(normKey)
                    }
                }
            }
        }

        return normalized
    }

    private fun stripTrailingPunctuation(raw: String): String {
        var s = raw
        var stripping = true
        while (s.isNotEmpty() && stripping) {
            val last = s.last()
            val shouldStrip = when (last) {
                '.', ',', ';', '>', '!', '?' -> true
                ')' -> s.count { it == ')' } > s.count { it == '(' }
                ']' -> s.count { it == ']' } > s.count { it == '[' }
                else -> false
            }
            if (shouldStrip) {
                s = s.dropLast(1)
            } else {
                stripping = false
            }
        }
        return s
    }

    private fun extractQueryParam(rawQuery: String?, key: String): String? {
        if (rawQuery.isNullOrBlank()) return null
        for (pair in rawQuery.split('&')) {
            val eqIdx = pair.indexOf('=')
            if (eqIdx > 0 && pair.substring(0, eqIdx) == key) {
                return pair.substring(eqIdx + 1)
            }
        }
        return null
    }

    private fun normalizeUrlForCompare(url: String): String =
        url.trim().substringBefore('#').trimEnd('/').lowercase()
}

@Serializable
data class Message(
    val id: String,
    val channelId: String,
    val userId: String = "",
    val content: String? = null,
    val type: String = "user",
    val createdAt: Long = 0L,
    val editedAt: Long? = null,
    val replyToId: String? = null,
    val replyTo: Message? = null,
    val user: User? = null,
    val attachments: List<MessageAttachment> = emptyList(),
    val embeds: List<MessageEmbed> = emptyList(),
    val reactions: List<MessageReaction> = emptyList(),
    val mentionEveryone: Boolean = false,
    val mentionRoleIds: List<String> = emptyList(),
    val retainFiles: Boolean = false,
) {
    val authorLabel: String get() = user?.label ?: userId
    val safeContent: String get() = content.orEmpty()
}

data class PendingAttachmentPayload(
    val id: String,
    val fileName: String,
    val mimeType: String,
    val bytes: ByteArray = ByteArray(0),
    val localUri: String? = null,
    val sizeBytes: Long = bytes.size.toLong(),
) {
    val isImage: Boolean get() = mimeType.startsWith("image/", ignoreCase = true)
}

data class QueuedOutgoingMessage(
    val localId: String,
    val channelId: String,
    val isDm: Boolean = false,
    val content: String?,
    val replyToId: String? = null,
    val attachments: List<PendingAttachmentPayload> = emptyList(),
    val createdAt: Long = System.currentTimeMillis(),
)

@Serializable
data class DmChannel(
    val id: String,
    val name: String? = null,
    val icon: String? = null,
    val ownerId: String? = null,
    val createdAt: Long = 0L,
    val lastMessageAt: Long? = null,
    val updatedAt: Long? = null,
    val members: List<User> = emptyList(),
    val lastMessage: DmMessage? = null,
) {
    val isGroup: Boolean get() = members.size > 2 || !name.isNullOrBlank()

    fun displayTitle(myUserId: String?): String {
        if (!name.isNullOrBlank()) return name
        val others = members.filter { it.id != myUserId }
        return if (others.isEmpty()) {
            members.firstOrNull()?.label ?: "DM"
        } else {
            others.joinToString(", ") { it.label }
        }
    }

    fun avatarUrl(instanceUrl: String, myUserId: String?): String? {
        if (!icon.isNullOrBlank()) return "$instanceUrl/api/uploads/$icon"
        val other = members.firstOrNull { it.id != myUserId } ?: members.firstOrNull()
        return other?.avatarUrl(instanceUrl)
    }
}

@Serializable
data class DmMessage(
    val id: String,
    val dmChannelId: String = "",
    val userId: String = "",
    val content: String? = null,
    val type: String = "user",
    val createdAt: Long = 0L,
    val editedAt: Long? = null,
    val replyToId: String? = null,
    val replyTo: DmMessage? = null,
    val user: User? = null,
    val attachments: List<MessageAttachment> = emptyList(),
    val embeds: List<MessageEmbed> = emptyList(),
    val reactions: List<MessageReaction> = emptyList(),
    val mentionEveryone: Boolean = false,
    val mentionRoleIds: List<String> = emptyList(),
) {
    val authorLabel: String get() = user?.label ?: userId
    val safeContent: String get() = content.orEmpty()

    fun toChannelMessage(): Message = Message(
        id = id,
        channelId = dmChannelId,
        userId = userId,
        content = content,
        type = type,
        createdAt = createdAt,
        editedAt = editedAt,
        replyToId = replyToId,
        replyTo = replyTo?.toChannelMessage(),
        user = user,
        attachments = attachments,
        embeds = embeds,
        reactions = reactions,
    )
}

@Serializable
data class SoundboardSound(
    val id: String,
    val name: String,
    val emoji: String = "🔊",
    val folder: String? = null,
    val scopeType: String = "space", // "instance" | "space"
    val scopeId: String = "",
    val fileName: String = "",
    val fileUrl: String = "",
    val durationMs: Int = 0,
    val volume: Double = 1.0,
    val hidden: Boolean = false,
) {
    val resolvedFileUrl: String
        get() = fileUrl.ifBlank {
            if (fileName.isNotBlank()) "/api/soundboard/files/$fileName" else ""
        }
}

@Serializable
data class SoundboardSpaceSettings(
    val soundboardEnabled: Boolean = true,
    val allowInstanceSounds: Boolean = true,
    val maxConcurrentSounds: Int? = null,
)

@Serializable
data class SoundboardListResponse(
    val instanceSounds: List<SoundboardSound> = emptyList(),
    val scopedSounds: List<SoundboardSound> = emptyList(),
    val canManageInstance: Boolean = false,
    val canManageScope: Boolean = false,
    val soundboardEnabled: Boolean = true,
    val maxSoundsPerScope: Int = 50,
    val maxConcurrentSounds: Int = 3,
    val instanceMaxConcurrentSounds: Int = 3,
    val spaceSettings: SoundboardSpaceSettings? = null,
)

@Serializable
data class SoundboardPlayPayload(
    val type: String = "soundboard_play",
    val soundId: String,
    val fileUrl: String,
    val name: String,
    val emoji: String = "🔊",
    val senderUserId: String,
    val durationMs: Int = 0,
    val volumeScale: Double = 1.0,
)

enum class ChosenUserStatus(val wireValue: String) {
    ONLINE("online"),
    IDLE("idle"),
    DND("dnd"),
}

enum class StatusRevertDuration(val minutes: Int?) {
    NONE(null),
    FIFTEEN_MIN(15),
    ONE_HOUR(60),
    FOUR_HOURS(240),
}

object SoundboardUrlValidator {
    private val safePathRegex = Regex("""^/api/soundboard/files/[a-zA-Z0-9._-]+$""")

    fun isSafeFileUrl(fileUrl: String): Boolean =
        safePathRegex.matches(fileUrl) && !fileUrl.contains("..")
}

@Serializable
data class SearchMessagesResponse(
    val results: List<Message> = emptyList(),
    val totalCount: Int = 0,
)

@Serializable
data class SearchDmMessagesResponse(
    val results: List<DmMessage> = emptyList(),
    val totalCount: Int = 0,
)

data class ParsedSearchQuery(
    val text: String,
    val from: String? = null,
    val has: String? = null,
    val before: String? = null,
    val after: String? = null,
)

object SearchQueryParser {
    private val filterRegex = Regex("""(?i)^(from|has|before|after):(.*)$""")

    fun parse(raw: String): ParsedSearchQuery {
        var from: String? = null
        var has: String? = null
        var before: String? = null
        var after: String? = null
        val textParts = mutableListOf<String>()

        raw.trim().split(Regex("""\s+""")).forEach { token ->
            if (token.isBlank()) return@forEach
            val m = filterRegex.matchEntire(token)
            if (m != null) {
                val key = m.groupValues[1].lowercase()
                val value = m.groupValues[2].trim().trim('"')
                if (value.isNotEmpty()) {
                    when (key) {
                        "from" -> from = value.removePrefix("@")
                        "has" -> has = value.lowercase()
                        "before" -> before = value
                        "after" -> after = value
                    }
                    return@forEach
                }
            }
            textParts.add(token)
        }
        return ParsedSearchQuery(
            text = textParts.joinToString(" "),
            from = from,
            has = has,
            before = before,
            after = after,
        )
    }
}

data class SpaceInviteCardPayload(
    val spaceId: String,
    val inviteCode: String,
    val spaceName: String,
    val instanceName: String,
    val memberCount: Int,
    val description: String?,
    val icon: String?,
)

object SystemMessageFormatter {
    private val lenientJson = Json { ignoreUnknownKeys = true }

    private fun parseJsonObject(content: String?): JsonObject? {
        val raw = content?.trim()?.takeIf { it.startsWith("{") } ?: return null
        return runCatching { lenientJson.parseToJsonElement(raw).jsonObject }.getOrNull()
    }

    private fun strField(obj: JsonObject, key: String): String? =
        (obj[key] as? JsonPrimitive)?.contentOrNull

    fun parseSpaceInvite(content: String?): SpaceInviteCardPayload? {
        val obj = parseJsonObject(content) ?: return null
        if (strField(obj, "event") != "space_invite") return null
        val spaceId = strField(obj, "spaceId")?.takeIf { it.isNotBlank() } ?: return null
        val inviteCode = strField(obj, "inviteCode")?.takeIf { it.isNotBlank() } ?: return null
        val snap = obj["snapshot"] as? JsonObject ?: return null
        val spaceName = strField(snap, "spaceName")?.takeIf { it.isNotBlank() } ?: return null
        val instanceName = strField(snap, "instanceName").orEmpty()
        val memberCount = (snap["memberCount"] as? JsonPrimitive)?.intOrNull ?: 0
        val description = strField(snap, "description")?.takeIf { it.isNotBlank() }
        val icon = strField(snap, "icon")?.takeIf { it.isNotBlank() }
        return SpaceInviteCardPayload(
            spaceId = spaceId,
            inviteCode = inviteCode,
            spaceName = spaceName,
            instanceName = instanceName,
            memberCount = memberCount,
            description = description,
            icon = icon,
        )
    }

    fun formatSystemText(content: String?, actorName: String): String {
        val obj = parseJsonObject(content)
        val actor = actorName.ifBlank { "Alguém" }
        val ev = obj?.let { strField(it, "event") } ?: return content?.takeIf { it.isNotBlank() } ?: "Evento do sistema"
        return when (ev) {
            "channel_poke" -> {
                val target = strField(obj, "targetDisplayName")?.takeIf { it.isNotBlank() } ?: "alguém"
                "$actor cutucou $target"
            }
            "member_added" -> {
                val target = strField(obj, "targetDisplayName")?.takeIf { it.isNotBlank() } ?: "alguém"
                "$actor adicionou $target ao Grupo Direto"
            }
            "member_removed" -> {
                val target = strField(obj, "targetDisplayName")?.takeIf { it.isNotBlank() } ?: "alguém"
                val reason = strField(obj, "reason")
                if (reason == "kick") {
                    "$actor removeu $target do Grupo Direto"
                } else {
                    "$target saiu do Grupo Direto"
                }
            }
            "owner_changed" -> {
                val newOwner = strField(obj, "newOwnerDisplayName")?.takeIf { it.isNotBlank() } ?: "alguém"
                "$actor transferiu a posse para $newOwner"
            }
            "name_changed" -> {
                val newName = strField(obj, "newName")?.takeIf { it.isNotBlank() }
                if (newName != null) {
                    "$actor alterou o nome do Grupo Direto para \"$newName\""
                } else {
                    "$actor removeu o nome do Grupo Direto"
                }
            }
            "icon_changed" -> "$actor alterou o ícone do Grupo Direto"
            else -> "Evento do sistema"
        }
    }
}
