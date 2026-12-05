package com.backspace.core.model

import kotlinx.serialization.Serializable

@Serializable
data class GifItem(
    val id: String = "",
    val title: String = "",
    val url: String = "",
    val previewUrl: String = "",
) {
    val bestPreview: String get() = previewUrl.ifBlank { url }
}

@Serializable
data class GifSearchResponse(
    val results: List<GifItem> = emptyList(),
)

@Serializable
data class StickerItem(
    val id: String,
    val name: String = "",
    val token: String = "",
    val filename: String = "",
) {
    fun assetUrl(instanceUrl: String): String {
        if (token.startsWith("sticker:")) return token.removePrefix("sticker:")
        return "${instanceUrl.trimEnd('/')}/api/stickers/assets/$filename"
    }

    fun sendToken(instanceUrl: String): String =
        token.ifBlank { "sticker:${assetUrl(instanceUrl)}" }
}

object StickerTokenParser {
    private const val PREFIX = "sticker:"
    private val stickerAssetIdRegex = Regex("""/api/stickers/assets/([0-9a-fA-F]{16,128})\.webp""")

    fun extractImageUrl(content: String?): String? {
        val trimmed = content?.trim().orEmpty()
        if (!trimmed.startsWith(PREFIX)) return null
        val url = trimmed.removePrefix(PREFIX)
        return if (url.startsWith("http://") || url.startsWith("https://")) url else null
    }

    fun extractStickerId(content: String?): String? {
        val url = extractImageUrl(content) ?: return null
        return stickerAssetIdRegex.find(url)?.groupValues?.getOrNull(1)
    }
}

@Serializable
data class ExploreSpaceItem(
    val id: String,
    val name: String,
    val description: String? = null,
    val icon: String? = null,
    val visibility: String = "public",
    val memberCount: Int = 0,
    val isMember: Boolean = false,
    val joined: Boolean = false,
) {
    val isAlreadyMember: Boolean get() = isMember || joined
    fun iconUrl(instanceUrl: String): String? = UploadUrlResolver.resolve(instanceUrl, icon)
}

@Serializable
data class ExploreSpacesResponse(
    val spaces: List<ExploreSpaceItem> = emptyList(),
)

@Serializable
data class SpaceInviteResponse(
    val inviteCode: String = "",
)

@Serializable
data class FriendItem(
    val id: String = "",
    val userId: String = "",
    val user: User? = null,
    val username: String = "",
    val displayName: String? = null,
    val avatar: String? = null,
    val banner: String? = null,
    val accentColor: String? = null,
    val avatarColor: String? = null,
    val bio: String? = null,
    val status: String = "offline",
    val customStatus: String? = null,
    val lastfmUsername: String? = null,
    val lastfmShowNowPlaying: Boolean = true,
    val socialConnections: List<UserSocialConnection> = emptyList(),
    val addedAt: Long = 0L,
) {
    val targetUserId: String get() = user?.id ?: userId.ifBlank { id }

    val resolvedUser: User
        get() = user ?: User(
            id = targetUserId,
            username = username.ifBlank { targetUserId },
            displayName = displayName,
            avatar = avatar,
            banner = banner,
            accentColor = accentColor,
            avatarColor = avatarColor,
            bio = bio,
            status = status,
            customStatus = customStatus,
            lastfmUsername = lastfmUsername,
            lastfmShowNowPlaying = lastfmShowNowPlaying,
            socialConnections = socialConnections,
        )

    val label: String get() = resolvedUser.label
}

@Serializable
data class FriendRequestItem(
    val id: String,
    val fromId: String = "",
    val toId: String = "",
    val fromUserId: String = "",
    val toUserId: String = "",
    val status: String = "pending",
    val direction: String = "incoming", // "incoming" | "outgoing"
    val user: User? = null,
) {
    val label: String get() = user?.label ?: fromId.ifBlank { fromUserId }.ifBlank { toId }.ifBlank { toUserId }
}

@Serializable
data class SpaceBanItem(
    val userId: String = "",
    val reason: String? = null,
    val user: User? = null,
) {
    val label: String get() = user?.label ?: userId
}

object InviteCodeExtractor {
    fun extract(raw: String): String {
        val trimmed = raw.trim().trimEnd('/')
        val idx = trimmed.lastIndexOf('/')
        return if (idx >= 0 && idx < trimmed.lastIndex) trimmed.substring(idx + 1) else trimmed
    }
}

@Serializable
data class DiscoverUserItem(
    val id: String = "",
    val username: String = "",
    val displayName: String? = null,
    val avatar: String? = null,
    val banner: String? = null,
    val avatarColor: String? = null,
    val bio: String? = null,
    val status: String = "offline",
    val customStatus: String? = null,
    val homeInstance: String? = null,
    val homeUserId: String? = null,
    val mutualFriendCount: Int = 0,
    val mutualSpaceCount: Int = 0,
    val relationship: String = "none", // "none" | "friends" | "outbound_pending" | "inbound_pending"
    val requestId: String? = null,
) {
    val label: String get() = displayName?.takeIf { it.isNotBlank() } ?: username.ifBlank { id }

    fun avatarUrl(instanceUrl: String): String? = UploadUrlResolver.resolve(instanceUrl, avatar)

    fun toUser(): User = User(
        id = id,
        username = username,
        displayName = displayName,
        avatar = avatar,
        banner = banner,
        avatarColor = avatarColor,
        bio = bio,
        status = status,
        customStatus = customStatus,
    )
}

@Serializable
data class DiscoverUsersResponse(
    val users: List<DiscoverUserItem> = emptyList(),
    val total: Int = 0,
)
