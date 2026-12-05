package com.backspace.core.model

import kotlinx.serialization.Serializable

@Serializable
data class SpaceLayoutItem(
    val t: String = "s", // "s" (space) | "f" (folder)
    val id: String = "",
)

@Serializable
data class SpaceFolder(
    val id: String = "",
    val userId: String = "",
    val name: String? = null,
    val color: String? = null,
    val position: Int = 0,
    val spaceIds: List<String> = emptyList(),
)

@Serializable
data class SpaceLayoutFolderInput(
    val name: String? = null,
    val color: String? = null,
    val spaceIds: List<String> = emptyList(),
)

@Serializable
data class NotificationSetting(
    val spaceId: String = "",
    val channelId: String? = null,
    val categoryId: String? = null,
    val level: String? = null, // "all" | "mentions" | "nothing" | null (herdar)
    val muted: Boolean = false,
    val mutedUntil: Long? = null,
    val suppressEveryone: Boolean = false,
    val suppressRoles: Boolean = false,
    val suppressDirect: Boolean = false,
    val updatedAt: Long = 0L,
) {
    fun isCurrentlyMuted(nowMs: Long = System.currentTimeMillis()): Boolean =
        muted && (mutedUntil == null || mutedUntil > nowMs)
}

@Serializable
data class NotificationSettingsResponse(
    val settings: List<NotificationSetting> = emptyList(),
)

object NotificationPolicyHelper {
    fun findForSpace(settings: List<NotificationSetting>, spaceId: String): NotificationSetting? =
        settings.firstOrNull { it.spaceId == spaceId && it.channelId == null && it.categoryId == null }

    fun findForCategory(settings: List<NotificationSetting>, categoryId: String): NotificationSetting? =
        settings.firstOrNull { it.categoryId == categoryId && it.channelId == null }

    fun findForChannel(settings: List<NotificationSetting>, channelId: String): NotificationSetting? =
        settings.firstOrNull { it.channelId == channelId }

    fun effectiveLevel(
        settings: List<NotificationSetting>,
        spaceId: String,
        categoryId: String?,
        channelId: String,
    ): String {
        val chLevel = findForChannel(settings, channelId)?.level
        if (!chLevel.isNullOrBlank()) return chLevel

        val catLevel = categoryId?.let { findForCategory(settings, it)?.level }
        if (!catLevel.isNullOrBlank()) return catLevel

        val spaceLevel = findForSpace(settings, spaceId)?.level
        if (!spaceLevel.isNullOrBlank()) return spaceLevel

        return "mentions"
    }

    fun isMuted(
        settings: List<NotificationSetting>,
        spaceId: String,
        categoryId: String?,
        channelId: String?,
        nowMs: Long = System.currentTimeMillis(),
    ): Boolean {
        if (channelId != null && findForChannel(settings, channelId)?.isCurrentlyMuted(nowMs) == true) {
            return true
        }
        if (categoryId != null && findForCategory(settings, categoryId)?.isCurrentlyMuted(nowMs) == true) {
            return true
        }
        if (findForSpace(settings, spaceId)?.isCurrentlyMuted(nowMs) == true) {
            return true
        }
        return false
    }

    fun shouldNotifyMessage(
        settings: List<NotificationSetting>,
        spaceId: String,
        categoryId: String?,
        channelId: String,
        isDirectMention: Boolean,
        isEveryoneOrHere: Boolean,
        isRoleMention: Boolean,
        nowMs: Long = System.currentTimeMillis(),
    ): Boolean {
        if (isMuted(settings, spaceId, categoryId, channelId, nowMs)) return false

        val level = effectiveLevel(settings, spaceId, categoryId, channelId)
        if (level == "nothing") return false

        val spaceSetting = findForSpace(settings, spaceId)
        val catSetting = categoryId?.let { findForCategory(settings, it) }
        val chSetting = findForChannel(settings, channelId)

        val suppressEveryone = (chSetting?.suppressEveryone ?: false) ||
            (catSetting?.suppressEveryone ?: false) ||
            (spaceSetting?.suppressEveryone ?: false)
        val suppressRoles = (chSetting?.suppressRoles ?: false) ||
            (catSetting?.suppressRoles ?: false) ||
            (spaceSetting?.suppressRoles ?: false)
        val suppressDirect = (chSetting?.suppressDirect ?: false) ||
            (catSetting?.suppressDirect ?: false) ||
            (spaceSetting?.suppressDirect ?: false)

        if (level == "all") return true

        // Nível "mentions"
        if (isDirectMention && !suppressDirect) return true
        if (isEveryoneOrHere && !suppressEveryone) return true
        if (isRoleMention && !suppressRoles) return true
        return false
    }
}

@Serializable
data class InvitePreviewResponse(
    val spaceId: String = "",
    val spaceName: String = "",
    val description: String? = null,
    val icon: String? = null,
    val avatarColor: String? = null,
    val memberCount: Int = 0,
    val instanceName: String = "",
    val visibility: String? = null,
) {
    fun iconUrl(instanceUrl: String): String? = UploadUrlResolver.resolve(instanceUrl, icon)
}

@Serializable
data class DirectorySpaceItem(
    val id: String = "",
    val name: String = "",
    val description: String? = null,
    val icon: String? = null,
    val avatarColor: String? = null,
    val memberCount: Int = 0,
    val origin: String = "",
    val instanceOrigin: String = "",
    val instanceName: String = "",
    val visibility: String = "public",
    val inviteCode: String? = null,
) {
    val resolvedOrigin: String
        get() = origin.ifBlank { instanceOrigin }

    fun iconUrl(fallbackInstanceUrl: String): String? {
        val base = resolvedOrigin.ifBlank { fallbackInstanceUrl }
        return UploadUrlResolver.resolve(base, icon)
    }
}

@Serializable
data class DirectorySpacesResponse(
    val spaces: List<DirectorySpaceItem> = emptyList(),
    val total: Int = 0,
    val enabled: Boolean = true,
)

@Serializable
data class MyJoinRequestItem(
    val id: String = "",
    val spaceId: String = "",
    val status: String = "pending",
    val message: String? = null,
    val createdAt: Long = 0L,
)

@Serializable
data class MyJoinRequestsResponse(
    val requests: List<MyJoinRequestItem> = emptyList(),
)
