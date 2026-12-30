package com.backspace.core.network

import android.util.Base64
import com.backspace.core.model.ActiveIpBan
import com.backspace.core.model.AdminInviteItem
import com.backspace.core.model.AdminInviteRedemption
import com.backspace.core.model.AdminInviteRedemptionsResponse
import com.backspace.core.model.AdminInviteWrapperResponse
import com.backspace.core.model.AdminInvitesListResponse
import com.backspace.core.model.AdminIpBanWrapperResponse
import com.backspace.core.model.AdminIpBansResponse
import com.backspace.core.model.AdminLastFmConfigResponse
import com.backspace.core.model.AdminOidcConfigResponse
import com.backspace.core.model.AdminOidcLinkTokenResponse
import com.backspace.core.model.AdminOidcUserItem
import com.backspace.core.model.AdminOidcUsersResponse
import com.backspace.core.model.AdminSpaceRetentionItem
import com.backspace.core.model.AdminSpaceRetentionListResponse
import com.backspace.core.model.AdminTelemetryStatus
import com.backspace.core.model.AdminUserItem
import com.backspace.core.model.AdminUsersPageResponse
import com.backspace.core.model.CategoryLayoutItem
import com.backspace.core.model.ChangePasswordResponse
import com.backspace.core.model.Channel
import com.backspace.core.model.ChannelCategory
import com.backspace.core.model.ChannelLayoutItem
import com.backspace.core.model.DirectorySpacesResponse
import com.backspace.core.model.DiscoverUsersResponse
import com.backspace.core.model.DmChannel
import com.backspace.core.model.DmMessage
import com.backspace.core.model.ExploreSpaceItem
import com.backspace.core.model.ExploreSpacesResponse
import com.backspace.core.model.FederationApprovalActionResponse
import com.backspace.core.model.FederationApprovalItem
import com.backspace.core.model.FederationApprovalsResponse
import com.backspace.core.model.FederationCredentialResponse
import com.backspace.core.model.FederationIdentityDeleteResponse
import com.backspace.core.model.FederationPeerItem
import com.backspace.core.model.FederationPeerRecheckResponse
import com.backspace.core.model.FederationPeerRotateResponse
import com.backspace.core.model.FederationPeersResponse
import com.backspace.core.model.FederationResetEventItem
import com.backspace.core.model.FederationResetEventsResponse
import com.backspace.core.model.FriendItem
import com.backspace.core.model.FriendRequestItem
import com.backspace.core.model.GifItem
import com.backspace.core.model.GifSearchResponse
import com.backspace.core.model.InstanceAdminSettings
import com.backspace.core.model.InstanceInfo
import com.backspace.core.model.InstanceReport
import com.backspace.core.model.InstanceReportsResponse
import com.backspace.core.model.InstanceStreamingLimits
import com.backspace.core.model.InstanceUpdateStatusResponse
import com.backspace.core.model.InviteCodeExtractor
import com.backspace.core.model.InvitePreviewResponse
import com.backspace.core.model.IpBanFeedInfoResponse
import com.backspace.core.model.LastFmNowPlayingResponse
import com.backspace.core.model.LiveKitTokenResponse
import com.backspace.core.model.MemberWithUser
import com.backspace.core.model.Message
import com.backspace.core.model.MessageAttachment
import com.backspace.core.model.MyJoinRequestItem
import com.backspace.core.model.MyJoinRequestsResponse
import com.backspace.core.model.NotificationSetting
import com.backspace.core.model.NotificationSettingsResponse
import com.backspace.core.model.OidcHandoffPollResponse
import com.backspace.core.model.OidcHandoffStartResponse
import com.backspace.core.model.OverridesResponse
import com.backspace.core.model.PermissionOverrideItem
import com.backspace.core.model.PollSummary
import com.backspace.core.model.PutOverrideResponse
import com.backspace.core.model.ReattachAccountResponse
import com.backspace.core.model.ResetPasswordResponse
import com.backspace.core.model.Role
import com.backspace.core.model.SearchDmMessagesResponse
import com.backspace.core.model.SearchMessagesResponse
import com.backspace.core.model.SoundboardListResponse
import com.backspace.core.model.SoundboardSound
import com.backspace.core.model.SoundboardSpaceSettings
import com.backspace.core.model.SoundboardSpaceSettingsResponse
import com.backspace.core.model.Space
import com.backspace.core.model.SpaceAuditLogsResponse
import com.backspace.core.model.SpaceBanItem
import com.backspace.core.model.SpaceInviteResponse
import com.backspace.core.model.SpaceJoinRequestItem
import com.backspace.core.model.SpaceJoinRequestsResponse
import com.backspace.core.model.SpaceLayoutFolderInput
import com.backspace.core.model.SpaceLayoutItem
import com.backspace.core.model.StickerItem
import com.backspace.core.model.StorageCleanupResult
import com.backspace.core.model.SyncOidcAvatarResponse
import com.backspace.core.model.UserOidcStatusResponse
import com.backspace.core.model.StorageStatsResponse
import com.backspace.core.model.UploadUrlResolver
import com.backspace.core.model.User
import com.backspace.core.model.UserFederationRegistryEntry
import com.backspace.core.model.UserFederationRegistryPutResponse
import com.backspace.core.model.UserFederationRegistryResponse
import com.backspace.core.model.UserMutualsResponse
import com.backspace.core.model.UserSocialConnection
import java.net.URLEncoder
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import okhttp3.Dispatcher
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import java.io.IOException
import java.io.InputStream
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit

@Serializable
data class LoginRequest(val username: String, val password: String)

@Serializable
data class RegisterRequest(
    val username: String,
    val password: String,
    val displayName: String? = null,
    val inviteToken: String? = null,
)

@Serializable
data class EditMessageRequest(val content: String)

@Serializable
data class CreateGroupDmUser(val userId: String)

@Serializable
data class CreateGroupDmRequest(val users: List<CreateGroupDmUser>)

@Serializable
data class CreateRoleRequest(val name: String, val color: String = "#7C6CF6")

@Serializable
data class BanMemberRequest(val userId: String, val reason: String? = null)

@Serializable
data class UpdateChannelNameRequest(val name: String)

@Serializable
data class LoginResponse(val token: String, val user: User)

typealias AuthResponse = LoginResponse

@Serializable
data class LiveKitTokenRequest(
    val channelId: String? = null,
    val dmChannelId: String? = null,
    val deviceTag: String? = null,
)

@Serializable
data class CreateDmRequest(val userId: String)

@Serializable
data class CreateSpaceRequest(val name: String, val description: String? = null)

@Serializable
data class JoinSpaceRequest(val inviteCode: String)

@Serializable
data class CreateChannelRequest(val name: String, val type: String = "text")

@Serializable
data class CreateCategoryRequest(val name: String)

@Serializable
data class SendFriendRequestBody(val username: String)

@Serializable
data class RespondFriendRequestBody(val status: String)

@Serializable
data class UpdateSpaceAdminRequest(
    val name: String? = null,
    val description: String? = null,
    val audioBitrateKbps: Int? = null,
    val maxAudioBitrateKbps: Int? = null,
    val allowMusicMode: Boolean? = null,
    val allowStereoAudio: Boolean? = null,
)

@Serializable
data class SendMessageRequest(
    val content: String? = null,
    val attachments: List<String>? = null,
    val replyToId: String? = null,
)

@Serializable
data class UpdateMeRequest(
    val displayName: String? = null,
    val bio: String? = null,
    val avatar: String? = null,
    val status: String? = null,
    val customStatus: String? = null,
)

@Serializable
data class UploadStickerRequest(
    val name: String,
    val image: String,
)

@Serializable
data class ApiErrorResponse(
    val error: String = "Unknown error",
    val code: String? = null,
    val statusCode: Int = 0,
)

@Serializable
data class InstanceBanUserResponse(
    val ok: Boolean = true,
    val bannedIpsCount: Int = 0,
    val deletedAccount: Boolean = false,
)

class BackspaceApiException(
    val statusCode: Int,
    val code: String?,
    override val message: String,
) : IOException(message)

/**
 * Throttles concurrent background GET traffic so critical login/chat/voice
 * reads always get priority, and performs bounded Retry-After backoff on
 * idempotent GET/HEAD 429 responses so transient bursts don't break the UI.
 */
private class RateLimitAndPriorityInterceptor : Interceptor {
    private val backgroundGetSlots = Semaphore(3, true)

    private fun isLowPriorityGet(path: String): Boolean {
        return path.startsWith("/api/settings/") ||
            path.startsWith("/api/gif") ||
            path.startsWith("/api/admin/update-status") ||
            path.startsWith("/api/notification-settings") ||
            path.startsWith("/api/soundboard") ||
            path.startsWith("/api/stickers") ||
            path.startsWith("/api/social/") ||
            path.startsWith("/api/activities") ||
            path.startsWith("/api/games") ||
            path.startsWith("/api/explore") ||
            path.startsWith("/api/directory") ||
            path.startsWith("/api/instance/info") ||
            path.startsWith("/api/audit-logs")
    }

    override fun intercept(chain: Interceptor.Chain): Response {
        val request = chain.request()
        val isIdempotentRead = request.method.equals("GET", ignoreCase = true) ||
            request.method.equals("HEAD", ignoreCase = true)
        val throttleBackground = isIdempotentRead && isLowPriorityGet(request.url.encodedPath)

        if (throttleBackground) {
            try {
                backgroundGetSlots.acquire()
            } catch (e: InterruptedException) {
                Thread.currentThread().interrupt()
                throw IOException("Interrupted while waiting for network slot", e)
            }
        }

        try {
            var attempt = 0
            while (true) {
                val response = chain.proceed(request)
                if (response.code != 429 || !isIdempotentRead || attempt >= 2) {
                    return response
                }
                val retryAfterSec = response.header("Retry-After")
                    ?.trim()
                    ?.toLongOrNull()
                    ?.coerceIn(1L, 8L)
                    ?: (2L * (attempt + 1))
                response.close()
                attempt += 1
                try {
                    Thread.sleep(retryAfterSec * 1_000L)
                } catch (e: InterruptedException) {
                    Thread.currentThread().interrupt()
                    throw IOException("Interrupted during 429 retry backoff", e)
                }
            }
        } finally {
            if (throttleBackground) {
                backgroundGetSlots.release()
            }
        }
    }
}

class BackspaceRestClient(
    val okHttpClient: OkHttpClient = OkHttpClient.Builder()
        .dispatcher(
            Dispatcher().apply {
                maxRequests = 24
                maxRequestsPerHost = 6
            },
        )
        .addInterceptor(RateLimitAndPriorityInterceptor())
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .writeTimeout(20, TimeUnit.SECONDS)
        .pingInterval(30, TimeUnit.SECONDS)
        .build(),
    val json: Json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
        isLenient = true
    },
) {
    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()

    suspend fun getInstanceInfo(instanceUrl: String): InstanceInfo {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executeGet("$base/api/instance/info", token = null)
    }

    suspend fun login(instanceUrl: String, username: String, password: String): LoginResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executePost(
            url = "$base/api/auth/login",
            body = json.encodeToString(LoginRequest.serializer(), LoginRequest(username, password)),
            token = null,
        )
    }

    suspend fun register(
        instanceUrl: String,
        username: String,
        password: String,
        displayName: String? = null,
        inviteToken: String? = null,
    ): LoginResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executePost(
            url = "$base/api/auth/register",
            body = json.encodeToString(
                RegisterRequest.serializer(),
                RegisterRequest(
                    username = username,
                    password = password,
                    displayName = displayName?.ifBlank { null },
                    inviteToken = inviteToken?.ifBlank { null },
                ),
            ),
            token = null,
        )
    }

    suspend fun getStreamingLimits(instanceUrl: String, token: String): InstanceStreamingLimits {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executeGet("$base/api/settings/streaming", token = token)
    }

    private val androidVoiceDeviceTag: String =
        "android-${java.util.UUID.randomUUID().toString().replace("-", "").take(6)}"

    suspend fun requestLiveKitToken(
        instanceUrl: String,
        token: String,
        channelId: String,
    ): LiveKitTokenResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executePost(
            url = "$base/api/livekit/token",
            body = json.encodeToString(
                LiveKitTokenRequest.serializer(),
                LiveKitTokenRequest(channelId = channelId, deviceTag = androidVoiceDeviceTag),
            ),
            token = token,
        )
    }

    suspend fun requestLiveKitDmToken(
        instanceUrl: String,
        token: String,
        dmChannelId: String,
    ): LiveKitTokenResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executePost(
            url = "$base/api/livekit/token",
            body = json.encodeToString(
                LiveKitTokenRequest.serializer(),
                LiveKitTokenRequest(dmChannelId = dmChannelId, deviceTag = androidVoiceDeviceTag),
            ),
            token = token,
        )
    }

    suspend fun getDmChannels(instanceUrl: String, token: String): List<DmChannel> {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executeGet("$base/api/dm", token = token)
    }

    suspend fun createOrOpenDm(instanceUrl: String, token: String, targetUserId: String): DmChannel {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executePost(
            url = "$base/api/dm",
            body = json.encodeToString(CreateDmRequest.serializer(), CreateDmRequest(targetUserId)),
            token = token,
        )
    }

    /**
     * Security (HIGH-A2): construct REST URLs using OkHttp `HttpUrl.Builder.addPathSegment()`
     * so untrusted path parameters (`channelId`, `dmChannelId`, `messageId`, `targetId`) can
     * never traverse or inject query/fragment components into the request path.
     */
    private fun buildApiUrl(
        base: String,
        vararg segments: String,
        query: Map<String, String?> = emptyMap(),
    ): String {
        val builder = base.toHttpUrl().newBuilder()
        for (segment in segments) {
            builder.addPathSegment(segment)
        }
        for ((k, v) in query) {
            if (v != null) builder.addQueryParameter(k, v)
        }
        return builder.build().toString()
    }

    suspend fun getDmMessages(
        instanceUrl: String,
        token: String,
        dmChannelId: String,
        limit: Int = 50,
        before: String? = null,
    ): List<DmMessage> {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val url = buildApiUrl(
            base, "api", "dm", dmChannelId, "messages",
            query = mapOf(
                "limit" to limit.toString(),
                "before" to before?.trim()?.takeIf { it.isNotEmpty() },
            ),
        )
        return executeGet(url, token = token)
    }

    suspend fun searchChannelMessages(
        instanceUrl: String,
        token: String,
        channelId: String,
        q: String? = null,
        from: String? = null,
        has: String? = null,
        before: String? = null,
        after: String? = null,
        offset: Int = 0,
        limit: Int = 25,
    ): SearchMessagesResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val params = buildSearchQueryString(q, from, has, before, after, offset, limit)
        val pathUrl = buildApiUrl(base, "api", "channels", channelId, "search")
        return executeGet("$pathUrl?$params", token = token)
    }

    suspend fun searchDmMessages(
        instanceUrl: String,
        token: String,
        dmChannelId: String,
        q: String? = null,
        from: String? = null,
        has: String? = null,
        before: String? = null,
        after: String? = null,
        offset: Int = 0,
        limit: Int = 25,
    ): SearchDmMessagesResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val params = buildSearchQueryString(q, from, has, before, after, offset, limit)
        val pathUrl = buildApiUrl(base, "api", "dm", dmChannelId, "search")
        return executeGet("$pathUrl?$params", token = token)
    }

    private fun buildSearchQueryString(
        q: String?,
        from: String?,
        has: String?,
        before: String?,
        after: String?,
        offset: Int,
        limit: Int,
    ): String {
        val parts = mutableListOf("limit=${limit.coerceIn(1, 50)}", "offset=${offset.coerceAtLeast(0)}")
        q?.trim()?.takeIf { it.isNotEmpty() }?.let { parts.add("q=${URLEncoder.encode(it, "UTF-8")}") }
        from?.trim()?.takeIf { it.isNotEmpty() }?.let { parts.add("from=${URLEncoder.encode(it, "UTF-8")}") }
        has?.trim()?.takeIf { it.isNotEmpty() }?.let { parts.add("has=${URLEncoder.encode(it, "UTF-8")}") }
        before?.trim()?.takeIf { it.isNotEmpty() }?.let { parts.add("before=${URLEncoder.encode(it, "UTF-8")}") }
        after?.trim()?.takeIf { it.isNotEmpty() }?.let { parts.add("after=${URLEncoder.encode(it, "UTF-8")}") }
        return parts.joinToString("&")
    }

    suspend fun getMessagesAround(
        instanceUrl: String,
        token: String,
        channelId: String,
        messageId: String,
        limit: Int = 50,
    ): List<Message> {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val url = buildApiUrl(
            base, "api", "channels", channelId, "messages", "around",
            query = mapOf("messageId" to messageId, "limit" to limit.toString()),
        )
        return executeGet(url, token = token)
    }

    suspend fun getDmMessagesAround(
        instanceUrl: String,
        token: String,
        dmChannelId: String,
        messageId: String,
        limit: Int = 50,
    ): List<DmMessage> {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val url = buildApiUrl(
            base, "api", "dm", dmChannelId, "messages", "around",
            query = mapOf("messageId" to messageId, "limit" to limit.toString()),
        )
        return executeGet(url, token = token)
    }

    suspend fun sendDmMessage(
        instanceUrl: String,
        token: String,
        dmChannelId: String,
        content: String?,
        attachmentIds: List<String>? = null,
        replyToId: String? = null,
    ): DmMessage {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executePost(
            url = buildApiUrl(base, "api", "dm", dmChannelId, "messages"),
            body = json.encodeToString(
                SendMessageRequest.serializer(),
                SendMessageRequest(
                    content = content?.takeIf { it.isNotBlank() },
                    attachments = attachmentIds?.takeIf { it.isNotEmpty() },
                    replyToId = replyToId,
                ),
            ),
            token = token,
        )
    }

    suspend fun deleteDmMessage(
        instanceUrl: String,
        token: String,
        messageId: String,
    ) = withContext(Dispatchers.IO) {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val req = Request.Builder()
            .url(buildApiUrl(base, "api", "dm", "messages", messageId))
            .header("Authorization", "Bearer $token")
            .delete()
            .build()
        okHttpClient.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) {
                throw BackspaceApiException(resp.code, null, "Delete DM failed (HTTP ${resp.code})")
            }
        }
    }

    suspend fun updateSpaceSettings(
        instanceUrl: String,
        token: String,
        spaceId: String,
        request: UpdateSpaceAdminRequest,
    ): Space {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executePatch(
            url = "$base/api/spaces/$spaceId",
            body = json.encodeToString(UpdateSpaceAdminRequest.serializer(), request),
            token = token,
        )
    }

    suspend fun getInstanceAdminSettings(
        instanceUrl: String,
        token: String,
    ): InstanceAdminSettings {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executeGet("$base/api/settings/instance", token = token)
    }

    suspend fun updateInstanceAdminSettings(
        instanceUrl: String,
        token: String,
        settings: InstanceAdminSettings,
    ): InstanceAdminSettings {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            put("instanceName", JsonPrimitive(settings.instanceName))
            put("registrationOpen", JsonPrimitive(settings.registrationOpen))
            put("federatedRegistrationOpen", JsonPrimitive(settings.federatedRegistrationOpen))
            put("discoveryEnabled", JsonPrimitive(settings.discoveryEnabled))
            put("maxUploadSizeMb", JsonPrimitive(settings.maxUploadSizeMb))
            put("federationRelayEnabled", JsonPrimitive(settings.federationRelayEnabled))
            put("federationRelayTtlDays", JsonPrimitive(settings.federationRelayTtlDays))
            put("defaultAutoRotateIntervalDays", JsonPrimitive(settings.defaultAutoRotateIntervalDays))
            put("autoAcceptPeering", JsonPrimitive(settings.autoAcceptPeering))
            put("directoryEnabled", JsonPrimitive(settings.directoryEnabled))
            put("directoryBrowseEnabled", JsonPrimitive(settings.directoryBrowseEnabled))
            put("supportCardEnabled", JsonPrimitive(settings.supportCardEnabled))
            if (settings.gifApiKey != null) {
                put("gifApiKey", JsonPrimitive(settings.gifApiKey))
            }
        }.toString()
        return executePatch(
            url = "$base/api/settings/instance",
            body = payload,
            token = token,
        )
    }

    suspend fun updateStreamingLimits(
        instanceUrl: String,
        token: String,
        limits: InstanceStreamingLimits,
    ): InstanceStreamingLimits {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            put("maxBitrateKbps", JsonPrimitive(limits.maxBitrateKbps))
            put("minBitrateKbps", JsonPrimitive(limits.minBitrateKbps))
            put("bitrateStepKbps", JsonPrimitive(limits.bitrateStepKbps))
            put("maxResolution", JsonPrimitive(limits.maxResolution))
            put("maxFramerate", JsonPrimitive(limits.maxFramerate))
            put("allowCustomBitrate", JsonPrimitive(limits.allowCustomBitrate))
            put("soundboardEnabled", JsonPrimitive(limits.soundboardEnabled))
            put("maxSoundboardSoundsPerScope", JsonPrimitive(limits.maxSoundboardSoundsPerScope))
            put("maxConcurrentSoundboardSounds", JsonPrimitive(limits.maxConcurrentSoundboardSounds))
            val budgetKbps = limits.streamBandwidthBudgetKbps
            if (budgetKbps == null || budgetKbps <= 0) {
                put("streamBandwidthBudgetKbps", JsonNull)
            } else {
                put("streamBandwidthBudgetKbps", JsonPrimitive(budgetKbps))
            }
            if (limits.allowedResolutions.isNotEmpty()) {
                put(
                    "allowedResolutions",
                    buildJsonArray {
                        limits.allowedResolutions.forEach { res ->
                            val trimmed = res.trim()
                            if (trimmed.equals("native", ignoreCase = true)) {
                                add(JsonPrimitive("native"))
                            } else {
                                trimmed.toIntOrNull()?.let { add(JsonPrimitive(it)) }
                            }
                        }
                    },
                )
            }
            if (limits.allowedFramerates.isNotEmpty()) {
                put(
                    "allowedFramerates",
                    buildJsonArray {
                        limits.allowedFramerates.forEach { add(JsonPrimitive(it)) }
                    },
                )
            }
        }.toString()
        return executePatch(
            url = "$base/api/settings/streaming",
            body = payload,
            token = token,
        )
    }

    // ── GIFs & Stickers ──
    suspend fun getTrendingGifs(instanceUrl: String, token: String, limit: Int = 24): List<GifItem> {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executeGet<GifSearchResponse>("$base/api/gif/trending?limit=$limit", token = token).results
    }

    suspend fun searchGifs(instanceUrl: String, token: String, query: String, limit: Int = 24): List<GifItem> {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val q = URLEncoder.encode(query.trim(), "UTF-8")
        return executeGet<GifSearchResponse>("$base/api/gif/search?q=$q&limit=$limit", token = token).results
    }

    suspend fun getStickers(instanceUrl: String, token: String): List<StickerItem> {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executeGet("$base/api/stickers", token = token)
    }

    suspend fun uploadSticker(
        instanceUrl: String,
        token: String,
        name: String,
        @Suppress("UNUSED_PARAMETER") mimeType: String,
        bytes: ByteArray,
    ): StickerItem {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val b64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
        return executePost(
            url = "$base/api/stickers",
            body = json.encodeToString(UploadStickerRequest.serializer(), UploadStickerRequest(name, b64)),
            token = token,
        )
    }

    suspend fun collectSticker(
        instanceUrl: String,
        token: String,
        stickerId: String,
        stickerToken: String,
        name: String,
    ): StickerItem {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            put("token", JsonPrimitive(stickerToken))
            put("name", JsonPrimitive(name.trim()))
        }.toString()
        return executePost(
            url = "$base/api/stickers/$stickerId/collect",
            body = payload,
            token = token,
        )
    }

    suspend fun deleteSticker(instanceUrl: String, token: String, stickerId: String) =
        withContext(Dispatchers.IO) {
            val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
            val req = Request.Builder()
                .url("$base/api/stickers/$stickerId")
                .header("Authorization", "Bearer $token")
                .delete()
                .build()
            okHttpClient.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) throw BackspaceApiException(resp.code, null, "HTTP ${resp.code}")
            }
        }

    // ── Espaços: Criar, Entrar por Convite, Descobrir, Gerar Convite, Canais/Categorias ──
    suspend fun createSpace(instanceUrl: String, token: String, name: String, description: String?): Space {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executePost(
            url = "$base/api/spaces",
            body = json.encodeToString(
                CreateSpaceRequest.serializer(),
                CreateSpaceRequest(name = name, description = description?.ifBlank { null }),
            ),
            token = token,
        )
    }

    suspend fun joinSpaceByInvite(instanceUrl: String, token: String, rawInvite: String): Space {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val code = InviteCodeExtractor.extract(rawInvite)
        return executePost(
            url = "$base/api/spaces/join",
            body = json.encodeToString(JoinSpaceRequest.serializer(), JoinSpaceRequest(inviteCode = code)),
            token = token,
        )
    }

    suspend fun generateSpaceInvite(instanceUrl: String, token: String, spaceId: String): String {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executePost<SpaceInviteResponse>(
            url = "$base/api/spaces/$spaceId/invite",
            body = "{}",
            token = token,
        ).inviteCode
    }

    suspend fun exploreSpaces(instanceUrl: String, token: String, query: String = ""): List<ExploreSpaceItem> {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val q = URLEncoder.encode(query.trim(), "UTF-8")
        return executeGet<ExploreSpacesResponse>("$base/api/spaces/explore?q=$q&limit=30", token = token).spaces
    }

    suspend fun publicJoinSpace(instanceUrl: String, token: String, spaceId: String) {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        withContext(Dispatchers.IO) {
            val req = Request.Builder()
                .url("$base/api/spaces/$spaceId/public-join")
                .header("Authorization", "Bearer $token")
                .post("{}".toRequestBody(jsonMediaType))
                .build()
            okHttpClient.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) {
                    throw BackspaceApiException(resp.code, null, "Join failed (HTTP ${resp.code})")
                }
            }
        }
    }

    suspend fun createChannel(
        instanceUrl: String,
        token: String,
        spaceId: String,
        name: String,
        type: String,
    ): Channel {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executePost(
            url = "$base/api/spaces/$spaceId/channels",
            body = json.encodeToString(CreateChannelRequest.serializer(), CreateChannelRequest(name, type)),
            token = token,
        )
    }

    suspend fun createCategory(
        instanceUrl: String,
        token: String,
        spaceId: String,
        name: String,
    ): ChannelCategory {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executePost(
            url = "$base/api/spaces/$spaceId/categories",
            body = json.encodeToString(CreateCategoryRequest.serializer(), CreateCategoryRequest(name)),
            token = token,
        )
    }

    suspend fun getSpaces(instanceUrl: String, token: String): List<Space> {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executeGet("$base/api/spaces", token = token)
    }

    suspend fun getSpaceDetail(instanceUrl: String, token: String, spaceId: String): Space {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executeGet("$base/api/spaces/$spaceId", token = token)
    }

    // ── Amigos (Social) ──
    suspend fun getFriends(instanceUrl: String, token: String): List<FriendItem> {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executeGet("$base/api/social/friends", token = token)
    }

    suspend fun getFriendRequests(instanceUrl: String, token: String): List<FriendRequestItem> {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executeGet("$base/api/social/requests", token = token)
    }

    suspend fun sendFriendRequest(instanceUrl: String, token: String, username: String) {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        withContext(Dispatchers.IO) {
            val req = Request.Builder()
                .url("$base/api/social/requests")
                .header("Authorization", "Bearer $token")
                .post(
                    json.encodeToString(
                        SendFriendRequestBody.serializer(),
                        SendFriendRequestBody(username.trim()),
                    ).toRequestBody(jsonMediaType),
                )
                .build()
            okHttpClient.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) {
                    val raw = resp.body?.string().orEmpty()
                    val parsed = runCatching { json.decodeFromString<ApiErrorResponse>(raw) }.getOrNull()
                    throw BackspaceApiException(resp.code, parsed?.code, parsed?.error ?: "HTTP ${resp.code}")
                }
            }
        }
    }

    suspend fun respondFriendRequest(instanceUrl: String, token: String, requestId: String, accept: Boolean) {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        withContext(Dispatchers.IO) {
            val req = Request.Builder()
                .url("$base/api/social/requests/$requestId")
                .header("Authorization", "Bearer $token")
                .patch(
                    json.encodeToString(
                        RespondFriendRequestBody.serializer(),
                        RespondFriendRequestBody(if (accept) "accepted" else "declined"),
                    ).toRequestBody(jsonMediaType),
                )
                .build()
            okHttpClient.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) {
                    throw BackspaceApiException(resp.code, null, "HTTP ${resp.code}")
                }
            }
        }
    }

    suspend fun cancelFriendRequest(instanceUrl: String, token: String, requestId: String) {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        withContext(Dispatchers.IO) {
            val req = Request.Builder()
                .url("$base/api/social/requests/$requestId")
                .header("Authorization", "Bearer $token")
                .delete()
                .build()
            okHttpClient.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) {
                    throw BackspaceApiException(resp.code, null, "HTTP ${resp.code}")
                }
            }
        }
    }

    suspend fun getChannelMessages(
        instanceUrl: String,
        token: String,
        channelId: String,
        before: String? = null,
        limit: Int = 50,
    ): List<Message> {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val url = buildApiUrl(
            base, "api", "channels", channelId, "messages",
            query = mapOf(
                "limit" to limit.toString(),
                "before" to before?.takeIf { it.isNotBlank() },
            ),
        )
        return executeGet(url, token = token)
    }

    suspend fun sendMessage(
        instanceUrl: String,
        token: String,
        channelId: String,
        content: String?,
        attachmentIds: List<String>? = null,
        replyToId: String? = null,
    ): Message {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executePost(
            url = buildApiUrl(base, "api", "channels", channelId, "messages"),
            body = json.encodeToString(
                SendMessageRequest.serializer(),
                SendMessageRequest(
                    content = content?.takeIf { it.isNotBlank() },
                    attachments = attachmentIds?.takeIf { it.isNotEmpty() },
                    replyToId = replyToId,
                ),
            ),
            token = token,
        )
    }

    suspend fun deleteMessage(
        instanceUrl: String,
        token: String,
        messageId: String,
    ) = withContext(Dispatchers.IO) {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val req = Request.Builder()
            .url("$base/api/messages/$messageId")
            .header("Authorization", "Bearer $token")
            .delete()
            .build()
        okHttpClient.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) {
                throw BackspaceApiException(resp.code, null, "Delete failed (HTTP ${resp.code})")
            }
        }
    }

    suspend fun editMessage(
        instanceUrl: String,
        token: String,
        messageId: String,
        content: String,
    ): Message {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executePatch(
            url = "$base/api/messages/$messageId",
            body = json.encodeToString(EditMessageRequest.serializer(), EditMessageRequest(content)),
            token = token,
        )
    }

    suspend fun editDmMessage(
        instanceUrl: String,
        token: String,
        messageId: String,
        content: String,
    ): DmMessage {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executePatch(
            url = buildApiUrl(base, "api", "dm", "messages", messageId),
            body = json.encodeToString(EditMessageRequest.serializer(), EditMessageRequest(content)),
            token = token,
        )
    }

    suspend fun createGroupDm(
        instanceUrl: String,
        token: String,
        userIds: List<String>,
        name: String? = null,
        fromDmChannelId: String? = null,
    ): DmChannel {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            put(
                "users",
                buildJsonArray {
                    userIds.forEach { uid ->
                        add(buildJsonObject { put("id", JsonPrimitive(uid)) })
                    }
                },
            )
            if (!fromDmChannelId.isNullOrBlank()) {
                put("fromDmChannelId", JsonPrimitive(fromDmChannelId))
            }
        }.toString()
        val created: DmChannel = executePost(
            url = "$base/api/dm/group",
            body = payload,
            token = token,
        )
        val trimmedName = name?.trim()?.takeIf { it.isNotBlank() }
        return if (trimmedName != null) {
            runCatching {
                updateGroupDm(
                    instanceUrl = instanceUrl,
                    token = token,
                    dmId = created.id,
                    name = trimmedName,
                    includeName = true,
                )
            }.getOrDefault(created)
        } else {
            created
        }
    }

    suspend fun updateGroupDm(
        instanceUrl: String,
        token: String,
        dmId: String,
        name: String? = null,
        includeName: Boolean = false,
        icon: String? = null,
        includeIcon: Boolean = false,
    ): DmChannel {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            if (includeName) {
                if (name != null) put("name", JsonPrimitive(name)) else put("name", JsonNull)
            }
            if (includeIcon) {
                if (icon != null) put("icon", JsonPrimitive(icon)) else put("icon", JsonNull)
            }
        }.toString()
        return executePatch(
            url = "$base/api/dm/$dmId",
            body = payload,
            token = token,
        )
    }

    suspend fun closeDm(instanceUrl: String, token: String, dmId: String) =
        withContext(Dispatchers.IO) {
            val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
            val req = Request.Builder()
                .url("$base/api/dm/$dmId")
                .header("Authorization", "Bearer $token")
                .delete()
                .build()
            okHttpClient.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) throw BackspaceApiException(resp.code, null, "HTTP ${resp.code}")
            }
        }

    suspend fun addGroupDmMember(
        instanceUrl: String,
        token: String,
        dmId: String,
        userId: String,
    ): DmChannel {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            put("userId", JsonPrimitive(userId))
        }.toString()
        return executePost(
            url = "$base/api/dm/$dmId/members",
            body = payload,
            token = token,
        )
    }

    suspend fun leaveGroupDm(instanceUrl: String, token: String, dmId: String) =
        withContext(Dispatchers.IO) {
            val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
            val req = Request.Builder()
                .url("$base/api/dm/$dmId/members")
                .header("Authorization", "Bearer $token")
                .delete()
                .build()
            okHttpClient.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) throw BackspaceApiException(resp.code, null, "HTTP ${resp.code}")
            }
        }

    suspend fun kickGroupDmMember(instanceUrl: String, token: String, dmId: String, targetUserId: String) =
        withContext(Dispatchers.IO) {
            val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
            val req = Request.Builder()
                .url("$base/api/dm/$dmId/members/$targetUserId")
                .header("Authorization", "Bearer $token")
                .delete()
                .build()
            okHttpClient.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) throw BackspaceApiException(resp.code, null, "HTTP ${resp.code}")
            }
        }

    suspend fun transferGroupDmOwner(instanceUrl: String, token: String, dmId: String, newOwnerId: String) {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            put("newOwnerId", JsonPrimitive(newOwnerId))
        }.toString()
        executePostVoid(
            url = "$base/api/dm/$dmId/transfer",
            body = payload,
            token = token,
        )
    }

    suspend fun discoverUsers(
        instanceUrl: String,
        token: String,
        query: String = "",
        limit: Int = 24,
        offset: Int = 0,
    ): DiscoverUsersResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val qParam = query.trim().takeIf { it.isNotEmpty() }?.let {
            "&q=${URLEncoder.encode(it, "UTF-8")}"
        }.orEmpty()
        return executeGet("$base/api/social/discover?limit=$limit&offset=$offset$qParam", token = token)
    }

    suspend fun searchUsersToAdd(
        instanceUrl: String,
        token: String,
        query: String,
    ): List<User> {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val q = URLEncoder.encode(query.trim(), "UTF-8")
        return executeGet("$base/api/social/search?q=$q", token = token)
    }

    suspend fun removeFriend(instanceUrl: String, token: String, friendUserId: String) =
        withContext(Dispatchers.IO) {
            val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
            val req = Request.Builder()
                .url("$base/api/social/friends/$friendUserId")
                .header("Authorization", "Bearer $token")
                .delete()
                .build()
            okHttpClient.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) throw BackspaceApiException(resp.code, null, "HTTP ${resp.code}")
            }
        }

    suspend fun renameChannel(instanceUrl: String, token: String, channelId: String, newName: String): Channel {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executePatch(
            url = buildApiUrl(base, "api", "channels", channelId),
            body = json.encodeToString(UpdateChannelNameRequest.serializer(), UpdateChannelNameRequest(newName)),
            token = token,
        )
    }

    suspend fun deleteChannel(instanceUrl: String, token: String, channelId: String) =
        withContext(Dispatchers.IO) {
            val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
            val req = Request.Builder()
                .url(buildApiUrl(base, "api", "channels", channelId))
                .header("Authorization", "Bearer $token")
                .delete()
                .build()
            okHttpClient.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) throw BackspaceApiException(resp.code, null, "HTTP ${resp.code}")
            }
        }

    suspend fun createRole(instanceUrl: String, token: String, spaceId: String, name: String, color: String): Role {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executePost(
            url = "$base/api/spaces/$spaceId/roles",
            body = json.encodeToString(CreateRoleRequest.serializer(), CreateRoleRequest(name, color)),
            token = token,
        )
    }

    suspend fun deleteRole(instanceUrl: String, token: String, spaceId: String, roleId: String) =
        withContext(Dispatchers.IO) {
            val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
            val req = Request.Builder()
                .url("$base/api/spaces/$spaceId/roles/$roleId")
                .header("Authorization", "Bearer $token")
                .delete()
                .build()
            okHttpClient.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) throw BackspaceApiException(resp.code, null, "HTTP ${resp.code}")
            }
        }

    suspend fun kickMember(instanceUrl: String, token: String, spaceId: String, userId: String) =
        withContext(Dispatchers.IO) {
            val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
            val req = Request.Builder()
                .url("$base/api/spaces/$spaceId/members/$userId")
                .header("Authorization", "Bearer $token")
                .delete()
                .build()
            okHttpClient.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) throw BackspaceApiException(resp.code, null, "HTTP ${resp.code}")
            }
        }

    suspend fun getBans(instanceUrl: String, token: String, spaceId: String): List<SpaceBanItem> {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executeGet("$base/api/spaces/$spaceId/bans", token = token)
    }

    suspend fun banMember(instanceUrl: String, token: String, spaceId: String, userId: String, reason: String? = null) =
        withContext(Dispatchers.IO) {
            val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
            val req = Request.Builder()
                .url("$base/api/spaces/$spaceId/bans")
                .header("Authorization", "Bearer $token")
                .post(
                    json.encodeToString(
                        BanMemberRequest.serializer(),
                        BanMemberRequest(userId = userId, reason = reason?.ifBlank { null }),
                    ).toRequestBody(jsonMediaType),
                )
                .build()
            okHttpClient.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) throw BackspaceApiException(resp.code, null, "HTTP ${resp.code}")
            }
        }

    suspend fun unbanMember(instanceUrl: String, token: String, spaceId: String, userId: String) =
        withContext(Dispatchers.IO) {
            val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
            val req = Request.Builder()
                .url("$base/api/spaces/$spaceId/bans/$userId")
                .header("Authorization", "Bearer $token")
                .delete()
                .build()
            okHttpClient.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) throw BackspaceApiException(resp.code, null, "HTTP ${resp.code}")
            }
        }

    /**
     * Faz upload de anexo em chunks via protocolo tus (`/api/files`) usado pelo servidor Backspace,
     * com reporte de progresso e retomada via HEAD em falha transitória de rede.
     */
    suspend fun uploadFileTus(
        instanceUrl: String,
        token: String,
        originalName: String,
        mimeType: String,
        bytes: ByteArray,
        onProgress: (Float) -> Unit = {},
    ): MessageAttachment = withContext(Dispatchers.IO) {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val b64Name = Base64.encodeToString(originalName.toByteArray(Charsets.UTF_8), Base64.NO_WRAP)
        val b64Type = Base64.encodeToString(mimeType.toByteArray(Charsets.UTF_8), Base64.NO_WRAP)

        // 1. Criar sessão tus
        val createReq = Request.Builder()
            .url("$base/api/files")
            .header("Authorization", "Bearer $token")
            .header("Tus-Resumable", "1.0.0")
            .header("Upload-Length", bytes.size.toString())
            .header("Upload-Metadata", "filename $b64Name,filetype $b64Type")
            .post(ByteArray(0).toRequestBody(null))
            .build()

        val uploadLocation = okHttpClient.newCall(createReq).execute().use { resp ->
            if (!resp.isSuccessful) {
                throw BackspaceApiException(resp.code, null, "Upload init failed (HTTP ${resp.code})")
            }
            resp.header("Location")
                ?: throw BackspaceApiException(500, null, "Missing tus Location header")
        }

        val patchUrl = if (uploadLocation.startsWith("http://") || uploadLocation.startsWith("https://")) {
            uploadLocation
        } else {
            "$base/${uploadLocation.trimStart('/')}"
        }
        if (!UploadUrlResolver.isSameOriginAsInstance(patchUrl, base)) {
            throw BackspaceApiException(400, null, "Upload redirect to untrusted origin")
        }

        // 2. Enviar chunks de até 512 KB via PATCH com retomada via HEAD
        val offsetMediaType = "application/offset+octet-stream".toMediaType()
        val total = bytes.size
        val chunkSize = 512 * 1024
        var offset = 0
        var resumedOnce = false
        var finalAttachment: MessageAttachment? = null

        onProgress(0f)
        while (true) {
            val end = if (total == 0) 0 else minOf(offset + chunkSize, total)
            val chunk = if (total == 0) ByteArray(0) else bytes.copyOfRange(offset, end)
            val patchReq = Request.Builder()
                .url(patchUrl)
                .header("Authorization", "Bearer $token")
                .header("Tus-Resumable", "1.0.0")
                .header("Upload-Offset", offset.toString())
                .patch(chunk.toRequestBody(offsetMediaType))
                .build()

            try {
                okHttpClient.newCall(patchReq).execute().use { resp ->
                    val raw = resp.body?.string().orEmpty()
                    if (!resp.isSuccessful) {
                        throw BackspaceApiException(resp.code, null, "Upload failed (HTTP ${resp.code})")
                    }
                    val serverOffset = resp.header("Upload-Offset")?.toIntOrNull()
                    offset = serverOffset ?: end
                    onProgress(if (total <= 0) 1f else (offset.toFloat() / total.toFloat()).coerceIn(0f, 1f))
                    if (offset >= total) {
                        finalAttachment = json.decodeFromString(MessageAttachment.serializer(), raw)
                    }
                }
                if (finalAttachment != null) break
            } catch (ioe: IOException) {
                if (resumedOnce) throw ioe
                resumedOnce = true
                val headReq = Request.Builder()
                    .url(patchUrl)
                    .header("Authorization", "Bearer $token")
                    .header("Tus-Resumable", "1.0.0")
                    .head()
                    .build()
                okHttpClient.newCall(headReq).execute().use { headResp ->
                    if (!headResp.isSuccessful) throw ioe
                    offset = headResp.header("Upload-Offset")?.toIntOrNull() ?: offset
                }
            }
        }
        finalAttachment ?: throw BackspaceApiException(500, null, "Incomplete tus upload")
    }

    /**
     * Faz upload de anexo via protocolo tus (`/api/files`) em streaming por chunks de 512 KB
     * diretamente de um `InputStream` (evitando carregar arquivos grandes inteiros em RAM).
     */
    suspend fun uploadFileTusFromStream(
        instanceUrl: String,
        token: String,
        originalName: String,
        mimeType: String,
        totalSize: Long,
        openStream: () -> InputStream,
        onProgress: (Float) -> Unit = {},
    ): MessageAttachment = withContext(Dispatchers.IO) {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val b64Name = Base64.encodeToString(originalName.toByteArray(Charsets.UTF_8), Base64.NO_WRAP)
        val b64Type = Base64.encodeToString(mimeType.toByteArray(Charsets.UTF_8), Base64.NO_WRAP)

        val createReq = Request.Builder()
            .url("$base/api/files")
            .header("Authorization", "Bearer $token")
            .header("Tus-Resumable", "1.0.0")
            .header("Upload-Length", totalSize.coerceAtLeast(0L).toString())
            .header("Upload-Metadata", "filename $b64Name,filetype $b64Type")
            .post(ByteArray(0).toRequestBody(null))
            .build()

        val uploadLocation = okHttpClient.newCall(createReq).execute().use { resp ->
            if (!resp.isSuccessful) {
                throw BackspaceApiException(resp.code, null, "Upload init failed (HTTP ${resp.code})")
            }
            resp.header("Location")
                ?: throw BackspaceApiException(500, null, "Missing tus Location header")
        }

        val patchUrl = if (uploadLocation.startsWith("http://") || uploadLocation.startsWith("https://")) {
            uploadLocation
        } else {
            "$base/${uploadLocation.trimStart('/')}"
        }
        if (!UploadUrlResolver.isSameOriginAsInstance(patchUrl, base)) {
            throw BackspaceApiException(400, null, "Upload redirect to untrusted origin")
        }

        val offsetMediaType = "application/offset+octet-stream".toMediaType()
        val chunkSize = 512 * 1024
        val buffer = ByteArray(chunkSize)
        var offset = 0L
        var resumedOnce = false
        var finalAttachment: MessageAttachment? = null

        onProgress(0f)
        if (totalSize <= 0L) {
            val patchReq = Request.Builder()
                .url(patchUrl)
                .header("Authorization", "Bearer $token")
                .header("Tus-Resumable", "1.0.0")
                .header("Upload-Offset", "0")
                .patch(ByteArray(0).toRequestBody(offsetMediaType))
                .build()
            okHttpClient.newCall(patchReq).execute().use { resp ->
                val raw = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    throw BackspaceApiException(resp.code, null, "Upload failed (HTTP ${resp.code})")
                }
                onProgress(1f)
                finalAttachment = json.decodeFromString(MessageAttachment.serializer(), raw)
            }
            return@withContext finalAttachment ?: throw BackspaceApiException(500, null, "Incomplete tus upload")
        }

        while (offset < totalSize && finalAttachment == null) {
            try {
                openStream().use { stream ->
                    var toSkip = offset
                    while (toSkip > 0L) {
                        val skipped = stream.skip(toSkip)
                        if (skipped <= 0L) {
                            if (stream.read() < 0) break
                            toSkip -= 1L
                        } else {
                            toSkip -= skipped
                        }
                    }
                    while (offset < totalSize) {
                        val maxToRead = minOf(chunkSize.toLong(), totalSize - offset).toInt()
                        var filled = 0
                        while (filled < maxToRead) {
                            val r = stream.read(buffer, filled, maxToRead - filled)
                            if (r <= 0) break
                            filled += r
                        }
                        if (filled <= 0) break
                        val chunk = if (filled == buffer.size) buffer else buffer.copyOf(filled)
                        val patchReq = Request.Builder()
                            .url(patchUrl)
                            .header("Authorization", "Bearer $token")
                            .header("Tus-Resumable", "1.0.0")
                            .header("Upload-Offset", offset.toString())
                            .patch(chunk.toRequestBody(offsetMediaType))
                            .build()
                        okHttpClient.newCall(patchReq).execute().use { resp ->
                            val raw = resp.body?.string().orEmpty()
                            if (!resp.isSuccessful) {
                                throw BackspaceApiException(resp.code, null, "Upload failed (HTTP ${resp.code})")
                            }
                            val serverOffset = resp.header("Upload-Offset")?.toLongOrNull()
                            offset = serverOffset ?: (offset + filled)
                            onProgress((offset.toFloat() / totalSize.toFloat()).coerceIn(0f, 1f))
                            if (offset >= totalSize) {
                                finalAttachment = json.decodeFromString(MessageAttachment.serializer(), raw)
                            }
                        }
                    }
                }
            } catch (ioe: IOException) {
                if (resumedOnce) throw ioe
                resumedOnce = true
                val headReq = Request.Builder()
                    .url(patchUrl)
                    .header("Authorization", "Bearer $token")
                    .header("Tus-Resumable", "1.0.0")
                    .head()
                    .build()
                okHttpClient.newCall(headReq).execute().use { headResp ->
                    if (!headResp.isSuccessful) throw ioe
                    offset = headResp.header("Upload-Offset")?.toLongOrNull() ?: offset
                }
            }
        }
        finalAttachment ?: throw BackspaceApiException(500, null, "Incomplete tus upload")
    }

    suspend fun updateInstanceStreamingLimits(
        instanceUrl: String,
        token: String,
        limits: InstanceStreamingLimits,
    ): InstanceStreamingLimits = updateStreamingLimits(instanceUrl, token, limits)

    suspend fun updateMyStatus(
        instanceUrl: String,
        token: String,
        displayName: String? = null,
        bio: String? = null,
        avatar: String? = null,
        status: String? = null,
        customStatus: String? = null,
        avatarColor: String? = null,
        banner: String? = null,
        accentColor: String? = null,
        bannerColor: String? = null,
        discoverable: Boolean? = null,
        showActivity: Boolean? = null,
        username: String? = null,
        socialConnections: List<UserSocialConnection>? = null,
        lastfmUsername: String? = null,
        clearLastfmUsername: Boolean = false,
        lastfmShowNowPlaying: Boolean? = null,
        oidcAvatarSyncEnabled: Boolean? = null,
        notificationPriorityDelaySeconds: Int? = null,
    ): User {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val effectiveAccent = accentColor ?: bannerColor
        val payload = buildJsonObject {
            if (username != null) put("username", JsonPrimitive(username))
            if (displayName != null) put("displayName", JsonPrimitive(displayName))
            if (bio != null) put("bio", JsonPrimitive(bio))
            if (avatar != null) put("avatar", JsonPrimitive(avatar))
            if (status != null) put("status", JsonPrimitive(status))
            if (customStatus != null) put("customStatus", JsonPrimitive(customStatus))
            if (avatarColor != null) put("avatarColor", JsonPrimitive(avatarColor))
            if (banner != null) put("banner", JsonPrimitive(banner))
            if (effectiveAccent != null) put("accentColor", JsonPrimitive(effectiveAccent))
            if (discoverable != null) put("discoverable", JsonPrimitive(discoverable))
            if (showActivity != null) put("showActivity", JsonPrimitive(showActivity))
            if (socialConnections != null) {
                put(
                    "socialConnections",
                    buildJsonArray {
                        socialConnections.forEach { conn ->
                            add(
                                buildJsonObject {
                                    put("id", JsonPrimitive(conn.id))
                                    put("platform", JsonPrimitive(conn.platform))
                                    put("url", JsonPrimitive(conn.url))
                                    put("displayLabel", JsonPrimitive(conn.displayLabel))
                                },
                            )
                        }
                    },
                )
            }
            if (clearLastfmUsername) {
                put("lastfmUsername", JsonNull)
            } else if (lastfmUsername != null) {
                put("lastfmUsername", JsonPrimitive(lastfmUsername))
            }
            if (lastfmShowNowPlaying != null) {
                put("lastfmShowNowPlaying", JsonPrimitive(lastfmShowNowPlaying))
            }
            if (oidcAvatarSyncEnabled != null) {
                put("oidcAvatarSyncEnabled", JsonPrimitive(oidcAvatarSyncEnabled))
            }
            if (notificationPriorityDelaySeconds != null) {
                put("notificationPriorityDelaySeconds", JsonPrimitive(notificationPriorityDelaySeconds))
            }
        }.toString()
        return executePatch(
            url = "$base/api/users/@me",
            body = payload,
            token = token,
        )
    }

    suspend fun updateProfile(
        instanceUrl: String,
        token: String,
        displayName: String? = null,
        bio: String? = null,
        avatar: String? = null,
        status: String? = null,
        customStatus: String? = null,
        avatarColor: String? = null,
        banner: String? = null,
        accentColor: String? = null,
        bannerColor: String? = null,
        discoverable: Boolean? = null,
        showActivity: Boolean? = null,
        username: String? = null,
        socialConnections: List<UserSocialConnection>? = null,
        lastfmUsername: String? = null,
        clearLastfmUsername: Boolean = false,
        lastfmShowNowPlaying: Boolean? = null,
        oidcAvatarSyncEnabled: Boolean? = null,
        notificationPriorityDelaySeconds: Int? = null,
    ): User = updateMyStatus(
        instanceUrl = instanceUrl,
        token = token,
        displayName = displayName,
        bio = bio,
        avatar = avatar,
        status = status,
        customStatus = customStatus,
        avatarColor = avatarColor,
        banner = banner,
        accentColor = accentColor,
        bannerColor = bannerColor,
        discoverable = discoverable,
        showActivity = showActivity,
        username = username,
        socialConnections = socialConnections,
        lastfmUsername = lastfmUsername,
        clearLastfmUsername = clearLastfmUsername,
        lastfmShowNowPlaying = lastfmShowNowPlaying,
        oidcAvatarSyncEnabled = oidcAvatarSyncEnabled,
        notificationPriorityDelaySeconds = notificationPriorityDelaySeconds,
    )

    // ── Conta (@me) ──

    suspend fun getCurrentUser(
        instanceUrl: String,
        token: String,
    ): User {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executeGet("$base/api/users/@me", token = token)
    }

    suspend fun getMyOidcStatus(
        instanceUrl: String,
        token: String,
    ): UserOidcStatusResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executeGet("$base/api/users/@me/oidc", token = token)
    }

    suspend fun syncMyOidcAvatar(
        instanceUrl: String,
        token: String,
    ): SyncOidcAvatarResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executePost(
            url = "$base/api/users/@me/oidc/sync-avatar",
            body = "{}",
            token = token,
        )
    }

    suspend fun changePassword(
        instanceUrl: String,
        token: String,
        currentPassword: String,
        newPassword: String,
    ): ChangePasswordResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            put("currentPassword", JsonPrimitive(currentPassword))
            put("newPassword", JsonPrimitive(newPassword))
        }.toString()
        return executePost(
            url = "$base/api/users/@me/change-password",
            body = payload,
            token = token,
        )
    }

    suspend fun deleteAccount(
        instanceUrl: String,
        token: String,
        password: String,
        username: String,
    ) {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            put("password", JsonPrimitive(password))
            put("username", JsonPrimitive(username))
        }.toString()
        executeDeleteVoid(
            url = "$base/api/users/@me",
            token = token,
            body = payload,
        )
    }

    suspend fun reattachAccount(
        instanceUrl: String,
        token: String,
        attachToken: String,
    ): ReattachAccountResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            put("token", JsonPrimitive(attachToken.trim()))
        }.toString()
        return executePost(
            url = "$base/api/users/@me/reattach",
            body = payload,
            token = token,
        )
    }

    // ── Convites da Instância (Admin) ──

    suspend fun getAdminInvites(
        instanceUrl: String,
        token: String,
        status: String? = null,
    ): List<AdminInviteItem> {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val query = if (!status.isNullOrBlank()) "?status=${URLEncoder.encode(status, "UTF-8")}" else ""
        return executeGet<AdminInvitesListResponse>("$base/api/admin/invites$query", token = token).invites
    }

    suspend fun createAdminInvite(
        instanceUrl: String,
        token: String,
        name: String,
        maxUses: Int? = null,
        expiresInHours: Int? = null,
    ): AdminInviteItem {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val expiresAt = expiresInHours?.takeIf { it > 0 }?.let {
            System.currentTimeMillis() + it.toLong() * 3_600_000L
        }
        val payload = buildJsonObject {
            put("name", JsonPrimitive(name.trim()))
            if (maxUses != null && maxUses > 0) {
                put("maxUses", JsonPrimitive(maxUses))
            } else {
                put("maxUses", JsonNull)
            }
            if (expiresAt != null) {
                put("expiresAt", JsonPrimitive(expiresAt))
            } else {
                put("expiresAt", JsonNull)
            }
        }.toString()
        return executePost(
            url = "$base/api/admin/invites",
            body = payload,
            token = token,
        )
    }

    suspend fun revokeAdminInvite(
        instanceUrl: String,
        token: String,
        id: String,
    ): AdminInviteItem {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val resp = executePost<AdminInviteWrapperResponse>(
            url = "$base/api/admin/invites/$id/revoke",
            body = "{}",
            token = token,
        )
        return resp.invite ?: AdminInviteItem(id = id, status = "revoked")
    }

    suspend fun reinstateAdminInvite(
        instanceUrl: String,
        token: String,
        id: String,
        maxUses: Int? = null,
        expiresInHours: Int? = null,
    ): AdminInviteItem {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            if (maxUses != null && maxUses > 0) {
                put("maxUses", JsonPrimitive(maxUses))
            }
            if (expiresInHours != null && expiresInHours > 0) {
                put("expiresAt", JsonPrimitive(System.currentTimeMillis() + expiresInHours.toLong() * 3_600_000L))
            }
        }.toString()
        val resp = executePost<AdminInviteWrapperResponse>(
            url = "$base/api/admin/invites/$id/reinstate",
            body = payload,
            token = token,
        )
        return resp.invite ?: AdminInviteItem(id = id, status = "active")
    }

    suspend fun deleteAdminInvite(
        instanceUrl: String,
        token: String,
        id: String,
    ) {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        executeDeleteVoid("$base/api/admin/invites/$id", token = token)
    }

    suspend fun getAdminInviteRedemptions(
        instanceUrl: String,
        token: String,
        id: String,
    ): List<AdminInviteRedemption> {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executeGet<AdminInviteRedemptionsResponse>(
            "$base/api/admin/invites/$id/redemptions",
            token = token,
        ).redemptions
    }

    // ── Federação (Admin) ──

    suspend fun getFederationPeers(
        instanceUrl: String,
        token: String,
    ): List<FederationPeerItem> {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executeGet<FederationPeersResponse>("$base/api/federation/peers", token = token).peers
    }

    suspend fun recheckFederationPeer(
        instanceUrl: String,
        token: String,
        id: String,
    ): FederationPeerRecheckResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executePost(
            url = "$base/api/federation/peers/$id/recheck",
            body = "{}",
            token = token,
        )
    }

    suspend fun rotateFederationPeer(
        instanceUrl: String,
        token: String,
        id: String,
    ): FederationPeerRotateResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executePost(
            url = "$base/api/federation/peers/$id/rotate",
            body = "{}",
            token = token,
        )
    }

    suspend fun revokeFederationPeer(
        instanceUrl: String,
        token: String,
        id: String,
    ) {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        executeDeleteVoid("$base/api/federation/peers/$id", token = token)
    }

    suspend fun resetFederationPeer(
        instanceUrl: String,
        token: String,
        id: String,
    ) {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        executePostVoid("$base/api/federation/peers/$id/reset", body = "{}", token = token)
    }

    suspend fun deleteFederationPeerPermanent(
        instanceUrl: String,
        token: String,
        id: String,
    ) {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        executeDeleteVoid("$base/api/federation/peers/$id/permanent", token = token)
    }

    suspend fun getFederationApprovals(
        instanceUrl: String,
        token: String,
    ): List<FederationApprovalItem> {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executeGet<FederationApprovalsResponse>(
            "$base/api/federation/approval-requests",
            token = token,
        ).requests
    }

    suspend fun approveFederationRequest(
        instanceUrl: String,
        token: String,
        id: String,
    ): FederationApprovalActionResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executePost(
            url = "$base/api/federation/approval-requests/$id/approve",
            body = "{}",
            token = token,
        )
    }

    suspend fun denyFederationRequest(
        instanceUrl: String,
        token: String,
        id: String,
    ) {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        executePostVoid(
            url = "$base/api/federation/approval-requests/$id/deny",
            body = "{}",
            token = token,
        )
    }

    suspend fun getFederationResetEvents(
        instanceUrl: String,
        token: String,
    ): List<FederationResetEventItem> {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executeGet<FederationResetEventsResponse>(
            "$base/api/federation/reset-events",
            token = token,
        ).events
    }

    suspend fun acknowledgeFederationReset(
        instanceUrl: String,
        token: String,
        origin: String,
    ) {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            put("origin", JsonPrimitive(origin))
        }.toString()
        executePostVoid(
            url = "$base/api/federation/reset-events/acknowledge",
            body = payload,
            token = token,
        )
    }

    // ── Armazenamento (Admin) ──

    suspend fun getAdminStorageStats(
        instanceUrl: String,
        token: String,
    ): StorageStatsResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executeGet("$base/api/admin/storage/stats", token = token)
    }

    suspend fun cleanupAdminStorage(
        instanceUrl: String,
        token: String,
        dryRun: Boolean = false,
    ): StorageCleanupResult {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            put("dryRun", JsonPrimitive(dryRun))
        }.toString()
        return executePost(
            url = "$base/api/admin/storage/cleanup",
            body = payload,
            token = token,
        )
    }

    suspend fun cleanupAdminMedia(
        instanceUrl: String,
        token: String,
        olderThanDays: Int,
        dryRun: Boolean = false,
    ): StorageCleanupResult {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            put("maxAgeDays", JsonPrimitive(olderThanDays))
            put("dryRun", JsonPrimitive(dryRun))
        }.toString()
        return executePost(
            url = "$base/api/admin/storage/cleanup-media",
            body = payload,
            token = token,
        )
    }

    suspend fun cleanupAdminTus(
        instanceUrl: String,
        token: String,
        olderThanHours: Int,
        dryRun: Boolean = false,
    ): StorageCleanupResult {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            put("maxAgeHours", JsonPrimitive(olderThanHours))
            put("dryRun", JsonPrimitive(dryRun))
        }.toString()
        return executePost(
            url = "$base/api/admin/storage/cleanup-tus",
            body = payload,
            token = token,
        )
    }

    // ── Usuários (Admin) ──

    suspend fun getAdminUsers(
        instanceUrl: String,
        token: String,
        q: String? = null,
        role: String? = null,
        showDeleted: Boolean = false,
        page: Int = 1,
    ): AdminUsersPageResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val params = mutableListOf<String>()
        params.add("page=${page.coerceAtLeast(1)}")
        params.add("showDeleted=$showDeleted")
        if (!q.isNullOrBlank()) {
            params.add("q=${URLEncoder.encode(q.trim(), "UTF-8")}")
        }
        if (!role.isNullOrBlank() && role != "all") {
            params.add("role=${URLEncoder.encode(role, "UTF-8")}")
        }
        return executeGet("$base/api/admin/users?${params.joinToString("&")}", token = token)
    }

    suspend fun updateAdminUserRole(
        instanceUrl: String,
        token: String,
        userId: String,
        isAdmin: Boolean,
    ): AdminUserItem {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            put("isAdmin", JsonPrimitive(isAdmin))
        }.toString()
        return executePatch(
            url = "$base/api/admin/users/$userId/role",
            body = payload,
            token = token,
        )
    }

    suspend fun resetAdminUserPassword(
        instanceUrl: String,
        token: String,
        userId: String,
    ): ResetPasswordResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executePost(
            url = "$base/api/admin/users/$userId/reset-password",
            body = "{}",
            token = token,
        )
    }

    suspend fun deleteAdminUser(
        instanceUrl: String,
        token: String,
        userId: String,
    ) {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        executeDeleteVoid("$base/api/admin/users/$userId", token = token)
    }

    suspend fun banAdminUser(
        instanceUrl: String,
        token: String,
        userId: String,
        reason: String? = null,
        durationDays: Int? = null,
        deleteAccount: Boolean = false,
    ): InstanceBanUserResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            val trimmedReason = reason?.trim()?.ifBlank { null }
            if (trimmedReason != null) {
                put("reason", JsonPrimitive(trimmedReason))
            } else {
                put("reason", JsonNull)
            }
            if (durationDays != null && durationDays > 0) {
                put("durationDays", JsonPrimitive(durationDays))
            } else {
                put("durationDays", JsonNull)
            }
            put("deleteAccount", JsonPrimitive(deleteAccount))
        }.toString()
        return try {
            executePost<InstanceBanUserResponse>(
                url = "$base/api/admin/users/$userId/ban",
                body = payload,
                token = token,
            )
        } catch (err: BackspaceApiException) {
            if (err.statusCode == 404) {
                deleteAdminUser(instanceUrl, token, userId)
                InstanceBanUserResponse(
                    ok = true,
                    bannedIpsCount = 0,
                    deletedAccount = true,
                )
            } else {
                throw err
            }
        }
    }

    suspend fun unbanAdminUser(
        instanceUrl: String,
        token: String,
        userId: String,
    ) {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        executeDeleteVoid("$base/api/admin/users/$userId/ban", token = token)
    }

    // ── Atualizações & Telemetria (Admin) ──

    suspend fun getAdminUpdateStatus(
        instanceUrl: String,
        token: String,
        refresh: Boolean = false,
    ): InstanceUpdateStatusResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val query = if (refresh) "?refresh=true" else ""
        return executeGet("$base/api/admin/instance/update-status$query", token = token)
    }

    suspend fun getAdminTelemetry(
        instanceUrl: String,
        token: String,
    ): AdminTelemetryStatus {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executeGet("$base/api/admin/telemetry", token = token)
    }

    suspend fun updateAdminTelemetry(
        instanceUrl: String,
        token: String,
        enabled: Boolean,
    ): AdminTelemetryStatus {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            put("enabled", JsonPrimitive(enabled))
        }.toString()
        return executePut(
            url = "$base/api/admin/telemetry",
            body = payload,
            token = token,
        )
    }

    suspend fun getAdminTelemetryPreview(
        instanceUrl: String,
        token: String,
    ): String {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executeGetRaw("$base/api/admin/telemetry/preview", token = token)
    }

    suspend fun getSoundboard(
        instanceUrl: String,
        token: String,
        spaceId: String,
    ): SoundboardListResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executeGet("$base/api/soundboard?spaceId=$spaceId", token = token)
    }

    suspend fun uploadSoundboardSound(
        instanceUrl: String,
        token: String,
        spaceId: String,
        name: String,
        emoji: String,
        folder: String?,
        fileName: String,
        mimeType: String,
        bytes: ByteArray,
    ): SoundboardSound = withContext(Dispatchers.IO) {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val body = okhttp3.MultipartBody.Builder()
            .setType(okhttp3.MultipartBody.FORM)
            .addFormDataPart("name", name)
            .addFormDataPart("emoji", emoji.ifBlank { "🔊" })
            .addFormDataPart("scopeType", "space")
            .addFormDataPart("scopeId", spaceId)
            .apply {
                if (!folder.isNullOrBlank()) addFormDataPart("folder", folder.trim())
            }
            .addFormDataPart(
                "file",
                fileName,
                bytes.toRequestBody(mimeType.toMediaType()),
            )
            .build()
        val req = Request.Builder()
            .url("$base/api/soundboard")
            .header("Authorization", "Bearer $token")
            .post(body)
            .build()
        executeAndDecode(req)
    }

    suspend fun updateSoundboardSound(
        instanceUrl: String,
        token: String,
        soundId: String,
        name: String,
        emoji: String,
        folder: String?,
    ): SoundboardSound {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = kotlinx.serialization.json.buildJsonObject {
            put("name", kotlinx.serialization.json.JsonPrimitive(name))
            put("emoji", kotlinx.serialization.json.JsonPrimitive(emoji.ifBlank { "🔊" }))
            if (folder.isNullOrBlank()) {
                put("folder", kotlinx.serialization.json.JsonNull)
            } else {
                put("folder", kotlinx.serialization.json.JsonPrimitive(folder.trim()))
            }
        }.toString()
        return executePatch("$base/api/soundboard/$soundId", payload, token = token)
    }

    suspend fun deleteSoundboardSound(
        instanceUrl: String,
        token: String,
        soundId: String,
    ) = withContext(Dispatchers.IO) {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val req = Request.Builder()
            .url("$base/api/soundboard/$soundId")
            .header("Authorization", "Bearer $token")
            .delete()
            .build()
        okHttpClient.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) {
                throw BackspaceApiException(resp.code, null, "HTTP ${resp.code}")
            }
        }
    }

    // ── Administração de Espaço (Fase 2) ──

    suspend fun updateSpaceFull(
        instanceUrl: String,
        token: String,
        spaceId: String,
        name: String? = null,
        description: String? = null,
        icon: String? = null,
        banner: String? = null,
        visibility: String? = null,
        directoryListed: Boolean? = null,
        defaultAudioBitrateKbps: Int? = null,
        maxAudioBitrateKbps: Int? = null,
        allowMusicMode: Boolean? = null,
        allowStereoAudio: Boolean? = null,
        fileRetentionEnabled: Boolean? = null,
    ): Space {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            if (name != null) put("name", JsonPrimitive(name))
            if (description != null) put("description", JsonPrimitive(description))
            if (icon != null) put("icon", JsonPrimitive(icon))
            if (banner != null) put("banner", JsonPrimitive(banner))
            if (visibility != null) put("visibility", JsonPrimitive(visibility))
            if (directoryListed != null) put("directoryListed", JsonPrimitive(directoryListed))
            if (defaultAudioBitrateKbps != null) put("audioBitrateKbps", JsonPrimitive(defaultAudioBitrateKbps))
            if (maxAudioBitrateKbps != null) put("maxAudioBitrateKbps", JsonPrimitive(maxAudioBitrateKbps))
            if (allowMusicMode != null) put("allowMusicMode", JsonPrimitive(allowMusicMode))
            if (allowStereoAudio != null) put("allowStereoAudio", JsonPrimitive(allowStereoAudio))
            if (fileRetentionEnabled != null) put("fileRetentionEnabled", JsonPrimitive(fileRetentionEnabled))
        }.toString()
        return executePatch(
            url = "$base/api/spaces/$spaceId",
            body = payload,
            token = token,
        )
    }

    suspend fun deleteSpace(
        instanceUrl: String,
        token: String,
        spaceId: String,
    ) {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        executeDeleteVoid("$base/api/spaces/$spaceId", token = token)
    }

    suspend fun leaveSpace(
        instanceUrl: String,
        token: String,
        spaceId: String,
        myUserId: String,
    ) {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        executeDeleteVoid("$base/api/spaces/$spaceId/members/$myUserId", token = token)
    }

    suspend fun transferSpaceOwnership(
        instanceUrl: String,
        token: String,
        spaceId: String,
        newOwnerId: String,
    ): Space {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            put("newOwnerId", JsonPrimitive(newOwnerId))
        }.toString()
        return executePatch(
            url = "$base/api/spaces/$spaceId/transfer-ownership",
            body = payload,
            token = token,
        )
    }

    suspend fun getSpaceJoinRequests(
        instanceUrl: String,
        token: String,
        spaceId: String,
    ): List<SpaceJoinRequestItem> {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executeGet<SpaceJoinRequestsResponse>(
            "$base/api/spaces/$spaceId/join-requests",
            token = token,
        ).requests
    }

    suspend fun handleSpaceJoinRequest(
        instanceUrl: String,
        token: String,
        spaceId: String,
        requestId: String,
        action: String,
    ): SpaceJoinRequestItem {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            put("action", JsonPrimitive(action))
        }.toString()
        return executePatch(
            url = "$base/api/spaces/$spaceId/join-requests/$requestId",
            body = payload,
            token = token,
        )
    }

    // ── Membros & Cargos (Fase 2) ──

    suspend fun updateMemberNickname(
        instanceUrl: String,
        token: String,
        spaceId: String,
        userId: String,
        nickname: String?,
    ): MemberWithUser {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            val trimmed = nickname?.trim()
            if (trimmed.isNullOrEmpty()) {
                put("nickname", JsonNull)
            } else {
                put("nickname", JsonPrimitive(trimmed))
            }
        }.toString()
        return executePatch(
            url = "$base/api/spaces/$spaceId/members/$userId",
            body = payload,
            token = token,
        )
    }

    suspend fun assignMemberRole(
        instanceUrl: String,
        token: String,
        spaceId: String,
        userId: String,
        roleId: String,
    ) {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            put("roleId", JsonPrimitive(roleId))
        }.toString()
        executePostVoid(
            url = "$base/api/spaces/$spaceId/members/$userId/roles",
            body = payload,
            token = token,
        )
    }

    suspend fun removeMemberRole(
        instanceUrl: String,
        token: String,
        spaceId: String,
        userId: String,
        roleId: String,
    ) {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        executeDeleteVoid(
            url = "$base/api/spaces/$spaceId/members/$userId/roles/$roleId",
            token = token,
        )
    }

    suspend fun updateRole(
        instanceUrl: String,
        token: String,
        spaceId: String,
        roleId: String,
        name: String? = null,
        color: String? = null,
        permissions: String? = null,
        position: Int? = null,
        permissionsVersion: String? = null,
    ): Role {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            if (name != null) put("name", JsonPrimitive(name))
            if (color != null) put("color", JsonPrimitive(color))
            if (permissions != null) put("permissions", JsonPrimitive(permissions))
            if (position != null) put("position", JsonPrimitive(position))
            if (permissionsVersion != null) put("permissionsVersion", JsonPrimitive(permissionsVersion))
        }.toString()
        return executePatch(
            url = "$base/api/spaces/$spaceId/roles/$roleId",
            body = payload,
            token = token,
        )
    }

    // ── Canais, Categorias, Overrides & Layout (Fase 2) ──

    suspend fun createChannelInCategory(
        instanceUrl: String,
        token: String,
        spaceId: String,
        name: String,
        type: String,
        topic: String? = null,
        categoryId: String? = null,
    ): Channel {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            put("name", JsonPrimitive(name))
            put("type", JsonPrimitive(type))
            if (!topic.isNullOrBlank()) put("topic", JsonPrimitive(topic.trim()))
            if (!categoryId.isNullOrBlank()) put("categoryId", JsonPrimitive(categoryId))
        }.toString()
        return executePost(
            url = "$base/api/spaces/$spaceId/channels",
            body = payload,
            token = token,
        )
    }

    suspend fun updateChannelFull(
        instanceUrl: String,
        token: String,
        channelId: String,
        name: String? = null,
        topic: String? = null,
        categoryId: String? = null,
        defaultAudioBitrateKbps: Int? = null,
        maxAudioBitrateKbps: Int? = null,
        allowMusicMode: Boolean? = null,
        allowStereoAudio: Boolean? = null,
        retainFiles: Boolean? = null,
    ): Channel {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            if (name != null) put("name", JsonPrimitive(name))
            if (topic != null) put("topic", JsonPrimitive(topic))
            if (categoryId != null) {
                if (categoryId.isBlank()) {
                    put("categoryId", JsonNull)
                } else {
                    put("categoryId", JsonPrimitive(categoryId))
                }
            }
            if (defaultAudioBitrateKbps != null) put("audioBitrateKbps", JsonPrimitive(defaultAudioBitrateKbps))
            if (maxAudioBitrateKbps != null) put("maxAudioBitrateKbps", JsonPrimitive(maxAudioBitrateKbps))
            if (allowMusicMode != null) put("allowMusicMode", JsonPrimitive(allowMusicMode))
            if (allowStereoAudio != null) put("allowStereoAudio", JsonPrimitive(allowStereoAudio))
            if (retainFiles != null) put("retainFiles", JsonPrimitive(retainFiles))
        }.toString()
        return executePatch(
            url = buildApiUrl(base, "api", "channels", channelId),
            body = payload,
            token = token,
        )
    }

    suspend fun getChannelOverrides(
        instanceUrl: String,
        token: String,
        channelId: String,
    ): OverridesResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val raw = executeGetRaw("$base/api/channels/$channelId/overrides", token = token)
        return decodeOverridesResponse(raw)
    }

    suspend fun putChannelOverride(
        instanceUrl: String,
        token: String,
        channelId: String,
        targetType: String,
        targetId: String,
        allow: String,
        deny: String,
        overrideVersion: String? = null,
    ): OverridesResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            put("targetType", JsonPrimitive(targetType))
            put("targetId", JsonPrimitive(targetId))
            put("allow", JsonPrimitive(allow))
            put("deny", JsonPrimitive(deny))
            if (!overrideVersion.isNullOrBlank()) put("version", JsonPrimitive(overrideVersion))
        }.toString()
        val resp = executePut<PutOverrideResponse>(
            url = "$base/api/channels/$channelId/overrides",
            body = payload,
            token = token,
        )
        return OverridesResponse(
            overrides = listOf(
                PermissionOverrideItem(
                    targetType = targetType,
                    targetId = targetId,
                    allow = allow,
                    deny = deny,
                    version = resp.version,
                ),
            ),
            overrideVersion = resp.version,
        )
    }

    suspend fun deleteChannelOverride(
        instanceUrl: String,
        token: String,
        channelId: String,
        targetType: String,
        targetId: String,
        overrideVersion: String? = null,
    ) {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val query = if (!overrideVersion.isNullOrBlank()) {
            "?version=${URLEncoder.encode(overrideVersion, "UTF-8")}"
        } else {
            ""
        }
        val pathUrl = buildApiUrl(base, "api", "channels", channelId, "overrides", targetType, targetId)
        executeDeleteVoid(
            url = "$pathUrl$query",
            token = token,
        )
    }

    suspend fun updateCategory(
        instanceUrl: String,
        token: String,
        categoryId: String,
        name: String? = null,
        defaultAudioBitrateKbps: Int? = null,
        maxAudioBitrateKbps: Int? = null,
        allowMusicMode: Boolean? = null,
        allowStereoAudio: Boolean? = null,
    ): ChannelCategory {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            if (name != null) put("name", JsonPrimitive(name))
            if (defaultAudioBitrateKbps != null) put("audioBitrateKbps", JsonPrimitive(defaultAudioBitrateKbps))
            if (maxAudioBitrateKbps != null) put("maxAudioBitrateKbps", JsonPrimitive(maxAudioBitrateKbps))
            if (allowMusicMode != null) put("allowMusicMode", JsonPrimitive(allowMusicMode))
            if (allowStereoAudio != null) put("allowStereoAudio", JsonPrimitive(allowStereoAudio))
        }.toString()
        return executePatch(
            url = "$base/api/categories/$categoryId",
            body = payload,
            token = token,
        )
    }

    suspend fun deleteCategory(
        instanceUrl: String,
        token: String,
        categoryId: String,
    ) {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        executeDeleteVoid("$base/api/categories/$categoryId", token = token)
    }

    suspend fun getCategoryOverrides(
        instanceUrl: String,
        token: String,
        categoryId: String,
    ): OverridesResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val raw = executeGetRaw("$base/api/categories/$categoryId/overrides", token = token)
        return decodeOverridesResponse(raw)
    }

    suspend fun putCategoryOverride(
        instanceUrl: String,
        token: String,
        categoryId: String,
        targetType: String,
        targetId: String,
        allow: String,
        deny: String,
        overrideVersion: String? = null,
    ): OverridesResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            put("targetType", JsonPrimitive(targetType))
            put("targetId", JsonPrimitive(targetId))
            put("allow", JsonPrimitive(allow))
            put("deny", JsonPrimitive(deny))
            if (!overrideVersion.isNullOrBlank()) put("version", JsonPrimitive(overrideVersion))
        }.toString()
        val resp = executePut<PutOverrideResponse>(
            url = "$base/api/categories/$categoryId/overrides",
            body = payload,
            token = token,
        )
        return OverridesResponse(
            overrides = listOf(
                PermissionOverrideItem(
                    targetType = targetType,
                    targetId = targetId,
                    allow = allow,
                    deny = deny,
                    version = resp.version,
                ),
            ),
            overrideVersion = resp.version,
        )
    }

    suspend fun deleteCategoryOverride(
        instanceUrl: String,
        token: String,
        categoryId: String,
        targetType: String,
        targetId: String,
        overrideVersion: String? = null,
    ) {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val query = if (!overrideVersion.isNullOrBlank()) {
            "?version=${URLEncoder.encode(overrideVersion, "UTF-8")}"
        } else {
            ""
        }
        executeDeleteVoid(
            url = "$base/api/categories/$categoryId/overrides/$targetType/$targetId$query",
            token = token,
        )
    }

    suspend fun updateChannelLayout(
        instanceUrl: String,
        token: String,
        spaceId: String,
        channels: List<ChannelLayoutItem>,
        categories: List<CategoryLayoutItem>,
    ) {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            put(
                "channels",
                buildJsonArray {
                    channels.forEach { ch ->
                        add(
                            buildJsonObject {
                                put("id", JsonPrimitive(ch.id))
                                put("position", JsonPrimitive(ch.position))
                                if (ch.categoryId == null) {
                                    put("categoryId", JsonNull)
                                } else {
                                    put("categoryId", JsonPrimitive(ch.categoryId))
                                }
                            },
                        )
                    }
                },
            )
            put(
                "categories",
                buildJsonArray {
                    categories.forEach { cat ->
                        add(
                            buildJsonObject {
                                put("id", JsonPrimitive(cat.id))
                                put("position", JsonPrimitive(cat.position))
                                if (cat.parentId != null) {
                                    put("parentId", JsonPrimitive(cat.parentId))
                                }
                            },
                        )
                    }
                },
            )
        }.toString()
        executePatchVoid(
            url = "$base/api/spaces/$spaceId/channel-layout",
            body = payload,
            token = token,
        )
    }

    // ── Convite por DM, Soundboard do Espaço e Perfil de Usuário (Fase 2) ──

    suspend fun sendSpaceInviteDm(
        instanceUrl: String,
        token: String,
        targetUserId: String,
        spaceId: String,
        inviteCode: String,
    ) {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            put("spaceId", JsonPrimitive(spaceId))
            put("inviteCode", JsonPrimitive(inviteCode))
            put(
                "target",
                buildJsonObject {
                    put("userId", JsonPrimitive(targetUserId))
                },
            )
        }.toString()
        executePostVoid(
            url = "$base/api/dm/space-invite",
            body = payload,
            token = token,
        )
    }

    suspend fun updateSoundboardSpaceSettings(
        instanceUrl: String,
        token: String,
        spaceId: String,
        enabled: Boolean,
        allowInstanceSounds: Boolean,
        maxConcurrent: Int? = null,
    ): SoundboardSpaceSettings {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            put("spaceId", JsonPrimitive(spaceId))
            put("soundboardEnabled", JsonPrimitive(enabled))
            put("allowInstanceSounds", JsonPrimitive(allowInstanceSounds))
            if (maxConcurrent != null) {
                put("maxConcurrentSounds", JsonPrimitive(maxConcurrent))
            } else {
                put("maxConcurrentSounds", JsonNull)
            }
        }.toString()
        return executePut<SoundboardSpaceSettingsResponse>(
            url = "$base/api/soundboard/space-settings",
            body = payload,
            token = token,
        ).spaceSettings
    }

    suspend fun getUserProfile(
        instanceUrl: String,
        token: String,
        userId: String,
    ): User {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executeGet("$base/api/users/$userId", token = token)
    }

    suspend fun getUserMutuals(
        instanceUrl: String,
        token: String,
        userId: String,
    ): UserMutualsResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executeGet("$base/api/users/$userId/mutuals", token = token)
    }

    // ── OIDC Auth ──

    suspend fun startOidcHandoff(instanceUrl: String): OidcHandoffStartResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executePost(
            url = "$base/api/auth/oidc/handoff",
            body = "{}",
            token = null,
        )
    }

    suspend fun pollOidcHandoff(
        instanceUrl: String,
        handoffId: String,
        pollToken: String,
    ): OidcHandoffPollResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val encodedId = URLEncoder.encode(handoffId, "UTF-8")
        val encodedToken = URLEncoder.encode(pollToken, "UTF-8")
        return try {
            executeGet("$base/api/auth/oidc/handoff/$encodedId?token=$encodedToken", token = null)
        } catch (err: BackspaceApiException) {
            if (err.statusCode == 404) {
                OidcHandoffPollResponse(status = "expired")
            } else {
                throw err
            }
        }
    }

    suspend fun exchangeOidcTicket(
        instanceUrl: String,
        ticket: String,
    ): AuthResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            put("ticket", JsonPrimitive(ticket))
        }.toString()
        return executePost(
            url = "$base/api/auth/oidc/exchange",
            body = payload,
            token = null,
        )
    }

    // ── Admin OIDC ──

    suspend fun getAdminOidcConfig(
        instanceUrl: String,
        token: String,
    ): AdminOidcConfigResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executeGet("$base/api/admin/oidc/config", token = token)
    }

    suspend fun getAdminOidcUsers(
        instanceUrl: String,
        token: String,
        q: String? = null,
    ): List<AdminOidcUserItem> {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val query = if (!q.isNullOrBlank()) "?q=${URLEncoder.encode(q.trim(), "UTF-8")}" else ""
        return executeGet<AdminOidcUsersResponse>("$base/api/admin/oidc/users$query", token = token).users
    }

    suspend fun createAdminOidcLink(
        instanceUrl: String,
        token: String,
        userId: String,
        subject: String,
        email: String? = null,
        preferredUsername: String? = null,
    ) {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            put("userId", JsonPrimitive(userId))
            put("subject", JsonPrimitive(subject.trim()))
            if (!email.isNullOrBlank()) put("email", JsonPrimitive(email.trim()))
            if (!preferredUsername.isNullOrBlank()) put("preferredUsername", JsonPrimitive(preferredUsername.trim()))
        }.toString()
        executePostVoid(
            url = "$base/api/admin/oidc/links",
            body = payload,
            token = token,
        )
    }

    suspend fun createAdminOidcLinkToken(
        instanceUrl: String,
        token: String,
        userId: String,
    ): AdminOidcLinkTokenResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            put("userId", JsonPrimitive(userId))
        }.toString()
        return executePost(
            url = "$base/api/admin/oidc/link-token",
            body = payload,
            token = token,
        )
    }

    suspend fun deleteAdminOidcLink(
        instanceUrl: String,
        token: String,
        userId: String,
    ) {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        executeDeleteVoid("$base/api/admin/oidc/links/$userId", token = token)
    }

    // ── Admin Ban IP ──

    suspend fun getAdminIpBans(
        instanceUrl: String,
        token: String,
    ): List<ActiveIpBan> {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executeGet<AdminIpBansResponse>("$base/api/admin/ip-bans", token = token).bans
    }

    suspend fun createAdminIpBan(
        instanceUrl: String,
        token: String,
        ip: String,
        reason: String? = null,
        durationDays: Int? = null,
    ): ActiveIpBan {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            put("ip", JsonPrimitive(ip.trim()))
            val trimmedReason = reason?.trim()?.ifBlank { null }
            if (trimmedReason != null) {
                put("reason", JsonPrimitive(trimmedReason))
            } else {
                put("reason", JsonNull)
            }
            if (durationDays != null && durationDays > 0) {
                put("durationDays", JsonPrimitive(durationDays))
            } else {
                put("durationDays", JsonNull)
            }
        }.toString()
        val resp = executePost<AdminIpBanWrapperResponse>(
            url = "$base/api/admin/ip-bans",
            body = payload,
            token = token,
        )
        return resp.ban ?: ActiveIpBan(
            ip = ip.trim(),
            reason = reason?.trim()?.ifBlank { null },
            durationDays = durationDays,
        )
    }

    suspend fun deleteAdminIpBan(
        instanceUrl: String,
        token: String,
        id: String,
    ) {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        executeDeleteVoid("$base/api/admin/ip-bans/$id", token = token)
    }

    suspend fun getAdminIpBanFeedInfo(
        instanceUrl: String,
        token: String,
    ): IpBanFeedInfoResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executeGet("$base/api/admin/ip-bans/feed-info", token = token)
    }

    // ── Admin Retenção de Arquivos & Grupos ──

    suspend fun getAdminSpacesRetention(
        instanceUrl: String,
        token: String,
    ): List<AdminSpaceRetentionItem> {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executeGet<AdminSpaceRetentionListResponse>(
            "$base/api/admin/spaces/retention",
            token = token,
        ).spaces
    }

    suspend fun updateAdminSpaceRetention(
        instanceUrl: String,
        token: String,
        spaceId: String,
        allowFileRetention: Boolean,
    ) {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            put("allowFileRetention", JsonPrimitive(allowFileRetention))
        }.toString()
        executePatchVoid(
            url = "$base/api/admin/spaces/$spaceId/retention",
            body = payload,
            token = token,
        )
    }

    suspend fun deleteAdminSpace(
        instanceUrl: String,
        token: String,
        spaceId: String,
    ) {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        executeDeleteVoid("$base/api/admin/spaces/$spaceId", token = token)
    }

    // ── Retenção de Arquivos em Mensagem ──

    suspend fun setMessageRetainFiles(
        instanceUrl: String,
        token: String,
        messageId: String,
        retainFiles: Boolean,
    ): Message {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            put("retainFiles", JsonPrimitive(retainFiles))
        }.toString()
        return executePatch(
            url = "$base/api/messages/$messageId/retain",
            body = payload,
            token = token,
        )
    }

    // ── Last.fm & Health RTT ──

    suspend fun getUserLastFm(
        instanceUrl: String,
        token: String,
        userId: String,
    ): LastFmNowPlayingResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executeGet("$base/api/users/$userId/lastfm", token = token)
    }

    suspend fun getAdminLastFm(
        instanceUrl: String,
        token: String,
    ): AdminLastFmConfigResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executeGet("$base/api/admin/lastfm", token = token)
    }

    suspend fun updateAdminLastFm(
        instanceUrl: String,
        token: String,
        apiKey: String?,
    ): AdminLastFmConfigResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            if (apiKey == null) {
                put("apiKey", JsonNull)
            } else {
                put("apiKey", JsonPrimitive(apiKey))
            }
        }.toString()
        return executePatch(
            url = "$base/api/admin/lastfm",
            body = payload,
            token = token,
        )
    }

    suspend fun measureInstanceHealthRttMs(instanceUrl: String): Int? = withContext(Dispatchers.IO) {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val req = Request.Builder()
            .url("$base/api/health")
            .get()
            .build()
        runCatching {
            val startNs = System.nanoTime()
            okHttpClient.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return@use null
                ((System.nanoTime() - startNs) / 1_000_000L).toInt().coerceAtLeast(1)
            }
        }.getOrNull()
    }

    // ── Denúncias (Reports) ──

    suspend fun createReport(
        instanceUrl: String,
        token: String,
        targetType: String,
        reason: String,
        targetUserId: String? = null,
        targetMessageId: String? = null,
        channelId: String? = null,
        spaceId: String? = null,
        details: String? = null,
        messageSnapshot: String? = null,
    ): InstanceReport {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            put("targetType", JsonPrimitive(targetType))
            put("reason", JsonPrimitive(reason))
            val trimmedTargetUserId = targetUserId?.trim()?.ifBlank { null }
            if (trimmedTargetUserId != null) {
                put("targetUserId", JsonPrimitive(trimmedTargetUserId))
            }
            val trimmedTargetMessageId = targetMessageId?.trim()?.ifBlank { null }
            if (trimmedTargetMessageId != null) {
                put("targetMessageId", JsonPrimitive(trimmedTargetMessageId))
            }
            val trimmedChannelId = channelId?.trim()?.ifBlank { null }
            if (trimmedChannelId != null) {
                put("channelId", JsonPrimitive(trimmedChannelId))
            }
            val trimmedSpaceId = spaceId?.trim()?.ifBlank { null }
            if (trimmedSpaceId != null) {
                put("spaceId", JsonPrimitive(trimmedSpaceId))
            }
            val trimmedDetails = details?.trim()?.ifBlank { null }
            if (trimmedDetails != null) {
                put("details", JsonPrimitive(trimmedDetails))
            }
            val trimmedSnapshot = messageSnapshot?.trim()?.ifBlank { null }
            if (trimmedSnapshot != null) {
                put("messageSnapshot", JsonPrimitive(trimmedSnapshot))
            }
        }.toString()
        return executePost(
            url = "$base/api/reports",
            body = payload,
            token = token,
        )
    }

    suspend fun getAdminReports(
        instanceUrl: String,
        token: String,
        status: String? = null,
    ): InstanceReportsResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val trimmedStatus = status?.trim()?.ifBlank { null }
        val url = if (trimmedStatus != null) {
            "$base/api/admin/reports?status=${URLEncoder.encode(trimmedStatus, "UTF-8")}"
        } else {
            "$base/api/admin/reports"
        }
        return executeGet(url, token = token)
    }

    suspend fun updateAdminReport(
        instanceUrl: String,
        token: String,
        reportId: String,
        status: String,
        resolutionNote: String? = null,
    ): InstanceReport {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            put("status", JsonPrimitive(status))
            if (resolutionNote != null) {
                val trimmedNote = resolutionNote.trim().ifBlank { null }
                if (trimmedNote != null) {
                    put("resolutionNote", JsonPrimitive(trimmedNote))
                } else {
                    put("resolutionNote", JsonNull)
                }
            }
        }.toString()
        return executePatch(
            url = "$base/api/admin/reports/$reportId",
            body = payload,
            token = token,
        )
    }

    suspend fun deleteAdminReport(
        instanceUrl: String,
        token: String,
        reportId: String,
    ) {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        executeDeleteVoid("$base/api/admin/reports/$reportId", token = token)
    }

    // ── Audit Logs (Registro de Auditoria) ──

    suspend fun getSpaceAuditLogs(
        instanceUrl: String,
        token: String,
        spaceId: String,
        category: String? = null,
        search: String? = null,
        limit: Int = 50,
        before: Long? = null,
    ): SpaceAuditLogsResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val query = buildString {
            append("limit=$limit")
            val trimmedCategory = category?.trim()?.ifBlank { null }
            if (trimmedCategory != null) {
                append("&category=${URLEncoder.encode(trimmedCategory, "UTF-8")}")
            }
            val trimmedSearch = search?.trim()?.ifBlank { null }
            if (trimmedSearch != null) {
                append("&search=${URLEncoder.encode(trimmedSearch, "UTF-8")}")
            }
            if (before != null) {
                append("&before=$before")
            }
        }
        return executeGet("$base/api/spaces/$spaceId/audit-logs?$query", token = token)
    }

    // ── Enquetes (Polls) ──

    suspend fun createPoll(
        instanceUrl: String,
        token: String,
        channelId: String,
        question: String,
        options: List<String>,
        isAnonymous: Boolean = false,
        maxSelections: Int = 1,
        durationHours: Int? = 24,
    ): PollSummary {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            put("channelId", JsonPrimitive(channelId))
            put("question", JsonPrimitive(question.trim()))
            put(
                "options",
                buildJsonArray {
                    options.forEach { opt ->
                        val trimmed = opt.trim()
                        if (trimmed.isNotEmpty()) {
                            add(JsonPrimitive(trimmed))
                        }
                    }
                },
            )
            put("isAnonymous", JsonPrimitive(isAnonymous))
            put("maxSelections", JsonPrimitive(maxSelections))
            if (durationHours != null && durationHours > 0) {
                put("durationHours", JsonPrimitive(durationHours))
            } else {
                put("durationHours", JsonNull)
            }
        }.toString()
        return executePost(
            url = "$base/api/polls",
            body = payload,
            token = token,
        )
    }

    suspend fun getPoll(
        instanceUrl: String,
        token: String,
        pollId: String,
    ): PollSummary {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executeGet("$base/api/polls/$pollId", token = token)
    }

    suspend fun votePoll(
        instanceUrl: String,
        token: String,
        pollId: String,
        optionIds: List<String>,
    ): PollSummary {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            put(
                "optionIds",
                buildJsonArray {
                    optionIds.forEach { add(JsonPrimitive(it)) }
                },
            )
        }.toString()
        return executePost(
            url = "$base/api/polls/$pollId/vote",
            body = payload,
            token = token,
        )
    }

    suspend fun closePoll(
        instanceUrl: String,
        token: String,
        pollId: String,
    ): PollSummary {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executePost(
            url = "$base/api/polls/$pollId/close",
            body = "{}",
            token = token,
        )
    }

    // ── Status da Call (Canal de Voz) ──

    suspend fun updateVoiceChannelStatus(
        instanceUrl: String,
        token: String,
        channelId: String,
        topic: String?,
    ): Channel {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val trimmedTopic = topic?.trim()?.ifBlank { null }
        val payload = buildJsonObject {
            if (trimmedTopic != null) {
                put("topic", JsonPrimitive(trimmedTopic))
            } else {
                put("topic", JsonNull)
            }
        }.toString()
        return executePatch(
            url = buildApiUrl(base, "api", "channels", channelId, "voice-status"),
            body = payload,
            token = token,
        )
    }

    // ── Fase 3: Pastas de Grupos, Notificações & Explorar Completo ──

    suspend fun saveSpaceLayout(
        instanceUrl: String,
        token: String,
        items: List<SpaceLayoutItem>,
        folders: Map<String, SpaceLayoutFolderInput>,
        updatedAt: Long = System.currentTimeMillis(),
    ) {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            put(
                "items",
                buildJsonArray {
                    items.forEach { item ->
                        add(
                            buildJsonObject {
                                put("t", JsonPrimitive(item.t))
                                put("id", JsonPrimitive(item.id))
                            },
                        )
                    }
                },
            )
            put(
                "folders",
                buildJsonObject {
                    folders.forEach { (folderId, folder) ->
                        put(
                            folderId,
                            buildJsonObject {
                                val fName = folder.name?.trim()?.ifBlank { null }
                                if (fName != null) put("name", JsonPrimitive(fName)) else put("name", JsonNull)
                                val fColor = folder.color?.trim()?.ifBlank { null }
                                if (fColor != null) put("color", JsonPrimitive(fColor)) else put("color", JsonNull)
                                put(
                                    "spaceIds",
                                    buildJsonArray {
                                        folder.spaceIds.forEach { sid -> add(JsonPrimitive(sid)) }
                                    },
                                )
                            },
                        )
                    }
                },
            )
            put("updatedAt", JsonPrimitive(updatedAt))
        }.toString()
        executePutVoid(
            url = "$base/api/users/@me/space-layout",
            body = payload,
            token = token,
        )
    }

    suspend fun getNotificationSettings(
        instanceUrl: String,
        token: String,
    ): List<NotificationSetting> {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executeGet<NotificationSettingsResponse>(
            url = "$base/api/users/@me/notification-settings",
            token = token,
        ).settings
    }

    suspend fun updateSpaceNotificationSettings(
        instanceUrl: String,
        token: String,
        spaceId: String,
        level: String? = null,
        includeLevel: Boolean = false,
        mute: String? = null,
        includeMute: Boolean = false,
        suppressEveryone: Boolean? = null,
        suppressRoles: Boolean? = null,
        suppressDirect: Boolean? = null,
    ): NotificationSetting {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildNotificationSettingPatchBody(
            level = level,
            includeLevel = includeLevel,
            mute = mute,
            includeMute = includeMute,
            suppressEveryone = suppressEveryone,
            suppressRoles = suppressRoles,
            suppressDirect = suppressDirect,
        )
        return executePatch(
            url = "$base/api/spaces/$spaceId/notification-settings",
            body = payload,
            token = token,
        )
    }

    suspend fun updateCategoryNotificationSettings(
        instanceUrl: String,
        token: String,
        categoryId: String,
        level: String? = null,
        includeLevel: Boolean = false,
        mute: String? = null,
        includeMute: Boolean = false,
        suppressEveryone: Boolean? = null,
        suppressRoles: Boolean? = null,
        suppressDirect: Boolean? = null,
    ): NotificationSetting {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildNotificationSettingPatchBody(
            level = level,
            includeLevel = includeLevel,
            mute = mute,
            includeMute = includeMute,
            suppressEveryone = suppressEveryone,
            suppressRoles = suppressRoles,
            suppressDirect = suppressDirect,
        )
        return executePatch(
            url = "$base/api/categories/$categoryId/notification-settings",
            body = payload,
            token = token,
        )
    }

    suspend fun updateChannelNotificationSettings(
        instanceUrl: String,
        token: String,
        channelId: String,
        level: String? = null,
        includeLevel: Boolean = false,
        mute: String? = null,
        includeMute: Boolean = false,
        suppressEveryone: Boolean? = null,
        suppressRoles: Boolean? = null,
        suppressDirect: Boolean? = null,
    ): NotificationSetting {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildNotificationSettingPatchBody(
            level = level,
            includeLevel = includeLevel,
            mute = mute,
            includeMute = includeMute,
            suppressEveryone = suppressEveryone,
            suppressRoles = suppressRoles,
            suppressDirect = suppressDirect,
        )
        return executePatch(
            url = buildApiUrl(base, "api", "channels", channelId, "notification-settings"),
            body = payload,
            token = token,
        )
    }

    private fun buildNotificationSettingPatchBody(
        level: String?,
        includeLevel: Boolean,
        mute: String?,
        includeMute: Boolean,
        suppressEveryone: Boolean?,
        suppressRoles: Boolean?,
        suppressDirect: Boolean?,
    ): String = buildJsonObject {
        if (includeLevel) {
            if (level != null) put("level", JsonPrimitive(level)) else put("level", JsonNull)
        }
        if (includeMute) {
            if (mute != null) put("mute", JsonPrimitive(mute)) else put("mute", JsonNull)
        }
        if (suppressEveryone != null) put("suppressEveryone", JsonPrimitive(suppressEveryone))
        if (suppressRoles != null) put("suppressRoles", JsonPrimitive(suppressRoles))
        if (suppressDirect != null) put("suppressDirect", JsonPrimitive(suppressDirect))
    }.toString()

    suspend fun getInvitePreview(
        instanceUrl: String,
        code: String,
    ): InvitePreviewResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val cleanCode = InviteCodeExtractor.extract(code)
        val encoded = URLEncoder.encode(cleanCode, "UTF-8")
        return executeGet(
            url = "$base/api/spaces/invite/$encoded/preview",
            token = null,
        )
    }

    suspend fun requestJoinSpace(
        instanceUrl: String,
        token: String,
        spaceId: String,
        message: String? = null,
    ) {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val trimmedMsg = message?.trim()?.ifBlank { null }
        val payload = buildJsonObject {
            if (trimmedMsg != null) put("message", JsonPrimitive(trimmedMsg))
        }.toString()
        executePostVoid(
            url = "$base/api/spaces/$spaceId/request-join",
            body = payload,
            token = token,
        )
    }

    suspend fun getMyJoinRequests(
        instanceUrl: String,
        token: String,
    ): List<MyJoinRequestItem> {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val raw = executeGetRaw("$base/api/users/@me/join-requests", token = token).trimStart()
        return if (raw.startsWith("[")) {
            json.decodeFromString<List<MyJoinRequestItem>>(raw)
        } else {
            json.decodeFromString<MyJoinRequestsResponse>(raw).requests
        }
    }

    suspend fun browseDirectorySpaces(
        instanceUrl: String,
        token: String,
        query: String? = null,
        limit: Int = 30,
    ): DirectorySpacesResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val qParam = query?.trim()?.takeIf { it.isNotEmpty() }?.let {
            "&q=${URLEncoder.encode(it, "UTF-8")}"
        }.orEmpty()
        return try {
            executeGet<DirectorySpacesResponse>(
                url = "$base/api/directory?limit=$limit$qParam",
                token = token,
            )
        } catch (err: BackspaceApiException) {
            if (err.statusCode == 403 || err.statusCode == 404) {
                DirectorySpacesResponse(enabled = false)
            } else {
                throw err
            }
        }
    }

    // ── Federação do Usuário (@me) ──

    suspend fun getMyFederationRegistry(
        instanceUrl: String,
        token: String,
    ): UserFederationRegistryResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        return executeGet("$base/api/users/@me/federation-registry", token = token)
    }

    suspend fun putMyFederationRegistry(
        instanceUrl: String,
        token: String,
        registry: List<UserFederationRegistryEntry>,
        updatedAt: Long = System.currentTimeMillis(),
    ): UserFederationRegistryPutResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            put(
                "registry",
                buildJsonArray {
                    registry.forEach { entry ->
                        add(
                            buildJsonObject {
                                put("origin", JsonPrimitive(entry.origin.trim()))
                                put("label", JsonPrimitive(entry.label))
                                put("username", JsonPrimitive(entry.username))
                                put("remoteUserId", JsonPrimitive(entry.remoteUserId))
                                put("status", JsonPrimitive(entry.status))
                                put("addedAt", JsonPrimitive(entry.addedAt))
                                val lastConn = entry.lastConnectedAt
                                if (lastConn != null) {
                                    put("lastConnectedAt", JsonPrimitive(lastConn))
                                } else {
                                    put("lastConnectedAt", JsonNull)
                                }
                                val discAt = entry.disconnectedAt
                                if (discAt != null) {
                                    put("disconnectedAt", JsonPrimitive(discAt))
                                } else {
                                    put("disconnectedAt", JsonNull)
                                }
                                val errMsg = entry.errorMessage
                                if (errMsg != null) {
                                    put("errorMessage", JsonPrimitive(errMsg))
                                } else {
                                    put("errorMessage", JsonNull)
                                }
                            },
                        )
                    }
                },
            )
            put("updatedAt", JsonPrimitive(updatedAt))
        }.toString()
        return executePut(
            url = "$base/api/users/@me/federation-registry",
            body = payload,
            token = token,
        )
    }

    suspend fun requestFederationCredential(
        instanceUrl: String,
        token: String,
        origin: String,
        markProvisioned: Boolean = false,
    ): FederationCredentialResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            put("origin", JsonPrimitive(origin.trim()))
            put("markProvisioned", JsonPrimitive(markProvisioned))
        }.toString()
        return executePost(
            url = "$base/api/users/@me/federation-credential",
            body = payload,
            token = token,
        )
    }

    suspend fun deleteRemoteFederationIdentities(
        instanceUrl: String,
        token: String,
        origins: List<String>,
        mode: String,
    ): FederationIdentityDeleteResponse {
        val base = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        val payload = buildJsonObject {
            put(
                "origins",
                buildJsonArray {
                    origins.forEach { rawOrigin ->
                        val trimmed = rawOrigin.trim()
                        if (trimmed.isNotEmpty()) {
                            add(JsonPrimitive(trimmed))
                        }
                    }
                },
            )
            put("mode", JsonPrimitive(mode))
        }.toString()
        return executePost(
            url = "$base/api/users/@me/federation-identity/delete",
            body = payload,
            token = token,
        )
    }

    private fun decodeOverridesResponse(raw: String): OverridesResponse {
        val trimmed = raw.trimStart()
        return if (trimmed.startsWith("[")) {
            val list = json.decodeFromString<List<PermissionOverrideItem>>(trimmed)
            OverridesResponse(
                overrides = list,
                overrideVersion = list.firstOrNull()?.version,
            )
        } else {
            json.decodeFromString<OverridesResponse>(trimmed)
        }
    }

    private suspend fun executePatchVoid(url: String, body: String, token: String?) =
        withContext(Dispatchers.IO) {
            val reqBuilder = Request.Builder()
                .url(url)
                .patch(body.toRequestBody(jsonMediaType))
            if (!token.isNullOrBlank()) {
                reqBuilder.header("Authorization", "Bearer $token")
            }
            executeVoid(reqBuilder.build())
        }

    private suspend inline fun <reified T> executePatch(url: String, body: String, token: String?): T =
        withContext(Dispatchers.IO) {
            val reqBuilder = Request.Builder()
                .url(url)
                .patch(body.toRequestBody(jsonMediaType))
            if (!token.isNullOrBlank()) {
                reqBuilder.header("Authorization", "Bearer $token")
            }
            executeAndDecode(reqBuilder.build())
        }

    private suspend inline fun <reified T> executeGet(url: String, token: String?): T =
        withContext(Dispatchers.IO) {
            val reqBuilder = Request.Builder().url(url).get()
            if (!token.isNullOrBlank()) {
                reqBuilder.header("Authorization", "Bearer $token")
            }
            executeAndDecode(reqBuilder.build())
        }

    private suspend inline fun <reified T> executePost(url: String, body: String, token: String?): T =
        withContext(Dispatchers.IO) {
            val reqBuilder = Request.Builder()
                .url(url)
                .post(body.toRequestBody(jsonMediaType))
            if (!token.isNullOrBlank()) {
                reqBuilder.header("Authorization", "Bearer $token")
            }
            executeAndDecode(reqBuilder.build())
        }

    private suspend inline fun <reified T> executePut(url: String, body: String, token: String?): T =
        withContext(Dispatchers.IO) {
            val reqBuilder = Request.Builder()
                .url(url)
                .put(body.toRequestBody(jsonMediaType))
            if (!token.isNullOrBlank()) {
                reqBuilder.header("Authorization", "Bearer $token")
            }
            executeAndDecode(reqBuilder.build())
        }

    private suspend fun executePostVoid(url: String, body: String, token: String?) =
        withContext(Dispatchers.IO) {
            val reqBuilder = Request.Builder()
                .url(url)
                .post(body.toRequestBody(jsonMediaType))
            if (!token.isNullOrBlank()) {
                reqBuilder.header("Authorization", "Bearer $token")
            }
            executeVoid(reqBuilder.build())
        }

    private suspend fun executePutVoid(url: String, body: String, token: String?) =
        withContext(Dispatchers.IO) {
            val reqBuilder = Request.Builder()
                .url(url)
                .put(body.toRequestBody(jsonMediaType))
            if (!token.isNullOrBlank()) {
                reqBuilder.header("Authorization", "Bearer $token")
            }
            executeVoid(reqBuilder.build())
        }

    private suspend fun executeDeleteVoid(url: String, token: String?, body: String? = null) =
        withContext(Dispatchers.IO) {
            val reqBuilder = Request.Builder().url(url)
            if (body != null) {
                reqBuilder.delete(body.toRequestBody(jsonMediaType))
            } else {
                reqBuilder.delete()
            }
            if (!token.isNullOrBlank()) {
                reqBuilder.header("Authorization", "Bearer $token")
            }
            executeVoid(reqBuilder.build())
        }

    private suspend fun executeGetRaw(url: String, token: String?): String =
        withContext(Dispatchers.IO) {
            val reqBuilder = Request.Builder().url(url).get()
            if (!token.isNullOrBlank()) {
                reqBuilder.header("Authorization", "Bearer $token")
            }
            okHttpClient.newCall(reqBuilder.build()).execute().use { response ->
                val raw = response.body?.string().orEmpty()
                if (!response.isSuccessful) {
                    val parsed = runCatching { json.decodeFromString<ApiErrorResponse>(raw) }.getOrNull()
                    throw BackspaceApiException(
                        statusCode = response.code,
                        code = parsed?.code,
                        message = parsed?.error ?: "HTTP ${response.code}",
                    )
                }
                raw
            }
        }

    private fun executeVoid(request: Request) {
        okHttpClient.newCall(request).execute().use { response ->
            val raw = response.body?.string().orEmpty()
            if (!response.isSuccessful) {
                val parsed = runCatching { json.decodeFromString<ApiErrorResponse>(raw) }.getOrNull()
                throw BackspaceApiException(
                    statusCode = response.code,
                    code = parsed?.code,
                    message = parsed?.error ?: "HTTP ${response.code}",
                )
            }
        }
    }

    private inline fun <reified T> executeAndDecode(request: Request): T {
        okHttpClient.newCall(request).execute().use { response ->
            val raw = response.body?.string().orEmpty()
            if (!response.isSuccessful) {
                val parsed = runCatching { json.decodeFromString<ApiErrorResponse>(raw) }.getOrNull()
                throw BackspaceApiException(
                    statusCode = response.code,
                    code = parsed?.code,
                    message = parsed?.error ?: "HTTP ${response.code}",
                )
            }
            return json.decodeFromString(raw)
        }
    }
}
