package com.backspace.core.network

import com.backspace.core.model.Channel
import com.backspace.core.model.ChannelCategory
import com.backspace.core.model.ChosenUserStatus
import com.backspace.core.model.DmChannel
import com.backspace.core.model.DmMessage
import com.backspace.core.model.IncomingCallEvent
import com.backspace.core.model.InstanceStreamingLimits
import com.backspace.core.model.MemberWithUser
import com.backspace.core.model.MentionFormatter
import com.backspace.core.model.Message
import com.backspace.core.model.MessageEmbed
import com.backspace.core.model.MessageReaction
import com.backspace.core.model.NotificationPolicyHelper
import com.backspace.core.model.NotificationSetting
import com.backspace.core.model.P2PSignalEvent
import com.backspace.core.model.PendingAttachmentPayload
import com.backspace.core.model.PollSummary
import com.backspace.core.model.QueuedOutgoingMessage
import com.backspace.core.model.Space
import com.backspace.core.model.SpaceFolder
import com.backspace.core.model.SpaceLayoutItem
import com.backspace.core.model.SpaceVoiceState
import com.backspace.core.model.StatusRevertDuration
import com.backspace.core.model.StickerTokenParser
import com.backspace.core.model.User
import com.backspace.core.model.VoiceUserState
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener

enum class WsConnectionState {
    DISCONNECTED,
    CONNECTING,
    AUTHENTICATED,
    RECONNECTING,
}

enum class NotificationKind {
    DM_MESSAGE,
    SPACE_MENTION,
    INCOMING_CALL,
}

data class IncomingNotificationEvent(
    val kind: NotificationKind,
    val targetId: String,
    val title: String,
    val body: String,
    val senderName: String? = null,
    val timestampMs: Long = System.currentTimeMillis(),
)

data class NotificationPriorityState(
    val isPrimary: Boolean = true,
    val delayMs: Long = 0L,
    val primaryClient: String? = null,
    val activeSessions: Int = 1,
)

data class VoiceMovedEvent(
    val spaceId: String,
    val channelId: String,
)

data class RealtimeSnapshot(
    val connectionState: WsConnectionState = WsConnectionState.DISCONNECTED,
    val currentUser: User? = null,
    val spaces: List<Space> = emptyList(),
    val dmChannels: List<DmChannel> = emptyList(),
    val streamingLimits: InstanceStreamingLimits = InstanceStreamingLimits(),
    val voiceStates: Map<String, List<String>> = emptyMap(),
    val voiceUserStates: Map<String, VoiceUserState> = emptyMap(),
    val spaceVoiceStates: Map<String, SpaceVoiceState> = emptyMap(),
    val messagesByChannel: Map<String, List<Message>> = emptyMap(),
    val typingByChannel: Map<String, Set<String>> = emptyMap(),
    val unreadDmCounts: Map<String, Int> = emptyMap(),
    val channelMentionCounts: Map<String, Int> = emptyMap(),
    val channelUnreadCounts: Map<String, Int> = emptyMap(),
    val unreadMarkerByChannel: Map<String, String> = emptyMap(),
    val spaceLayout: List<SpaceLayoutItem> = emptyList(),
    val spaceFolders: List<SpaceFolder> = emptyList(),
    val notificationSettings: List<NotificationSetting> = emptyList(),
    val notificationPriority: NotificationPriorityState = NotificationPriorityState(),
    val queuedMessages: List<QueuedOutgoingMessage> = emptyList(),
    val incomingCall: IncomingCallEvent? = null,
    val activeDmCallIds: Set<String> = emptySet(),
    val userStatuses: Map<String, String> = emptyMap(),
    val p2pPeerLastSeenMs: Map<String, Long> = emptyMap(),
    val pollsById: Map<String, PollSummary> = emptyMap(),
    val musicStateByChannel: Map<String, String> = emptyMap(),
    val socialSyncVersion: Long = 0L,
    val lastError: String? = null,
) {
    val totalUnreadDms: Int get() = unreadDmCounts.values.sum()
    val totalSpaceMentions: Int get() = channelMentionCounts.values.sum()

    fun mentionsForSpace(space: Space): Int =
        space.channels.sumOf { ch -> channelMentionCounts[ch.id] ?: 0 }
}

class BackspaceWebSocketClient(
    private val restClient: BackspaceRestClient,
    private val okHttpClient: OkHttpClient = restClient.okHttpClient,
    private val json: Json = restClient.json,
) {
    private val scope = CoroutineScope(
        SupervisorJob() + Dispatchers.IO + CoroutineExceptionHandler { _, _ -> },
    )
    private val _snapshot = MutableStateFlow(RealtimeSnapshot())
    val snapshot: StateFlow<RealtimeSnapshot> = _snapshot.asStateFlow()

    private val _p2pSignals = MutableSharedFlow<P2PSignalEvent>(extraBufferCapacity = 64)
    val p2pSignals: SharedFlow<P2PSignalEvent> = _p2pSignals.asSharedFlow()
    private val _notifications = MutableSharedFlow<IncomingNotificationEvent>(extraBufferCapacity = 64)
    val notifications: SharedFlow<IncomingNotificationEvent> = _notifications.asSharedFlow()
    private val _clearedNotificationChannels = MutableSharedFlow<String>(extraBufferCapacity = 32)
    val clearedNotificationChannels: SharedFlow<String> = _clearedNotificationChannels.asSharedFlow()
    private val _voiceMovedEvents = MutableSharedFlow<VoiceMovedEvent>(extraBufferCapacity = 16)
    val voiceMovedEvents: SharedFlow<VoiceMovedEvent> = _voiceMovedEvents.asSharedFlow()
    private val _voiceModerationEvents = MutableSharedFlow<String>(extraBufferCapacity = 32)
    val voiceModerationEvents: SharedFlow<String> = _voiceModerationEvents.asSharedFlow()
    private val _sessionExpired = MutableSharedFlow<String>(extraBufferCapacity = 4)
    val sessionExpired: SharedFlow<String> = _sessionExpired.asSharedFlow()
    private val p2pHelloReplyLastMs = ConcurrentHashMap<String, Long>()
    private val dmTypingLabelByKey = ConcurrentHashMap<String, String>()
    private val numericIdRegex = Regex("^\\d+$")

    @Volatile private var webSocket: WebSocket? = null
    @Volatile private var activeInstanceUrl: String? = null
    @Volatile private var activeToken: String? = null
    @Volatile private var activeOpenChannelId: String? = null
    @Volatile private var appInForeground: Boolean = false
    @Volatile private var shouldReconnect: Boolean = false
    private data class DeferredNotificationEntry(
        val channelId: String,
        val messageId: String,
        val events: List<IncomingNotificationEvent>,
        val job: Job,
    )
    private val deferredNotifications = ConcurrentHashMap<String, DeferredNotificationEntry>()
    private var heartbeatJob: Job? = null
    private var reconnectJob: Job? = null
    private var statusRevertJob: Job? = null
    private var reconnectAttempt = 0

    fun connect(instanceUrl: String, token: String) {
        val normalized = SecureSessionStorage.normalizeInstanceUrl(instanceUrl)
        activeInstanceUrl = normalized
        activeToken = token
        shouldReconnect = true
        reconnectAttempt = 0
        openSocket(normalized, token)

        // Carrega limites Opus/Soundboard da instância em paralelo
        scope.launch {
            runCatching { restClient.getStreamingLimits(normalized, token) }
                .onSuccess { limits ->
                    _snapshot.update { it.copy(streamingLimits = limits) }
                }
        }
    }

    fun disconnect() {
        shouldReconnect = false
        heartbeatJob?.cancel()
        reconnectJob?.cancel()
        clearAllDeferredNotifications()
        p2pHelloReplyLastMs.clear()
        dmTypingLabelByKey.clear()
        webSocket?.close(1000, "client_disconnect")
        webSocket = null
        _snapshot.value = RealtimeSnapshot(connectionState = WsConnectionState.DISCONNECTED)
    }

    fun setAppForegroundState(inForeground: Boolean) {
        val changed = appInForeground != inForeground
        appInForeground = inForeground
        if (inForeground) {
            activeOpenChannelId?.let { cancelDeferredNotification(it, null) }
        }
        if (changed && _snapshot.value.connectionState == WsConnectionState.AUTHENTICATED) {
            sendClientActivity()
        }
    }

    private fun sendClientActivity() {
        val inFg = appInForeground
        val openCh = if (inFg) activeOpenChannelId else null
        sendJson(
            buildJsonObject {
                put("type", "client_activity")
                put("focused", inFg)
                put("active", inFg)
                if (inFg) put("idleSeconds", 0)
                if (openCh != null) put("activeChannelId", openCh)
            },
        )
    }

    private fun isMessageIdAtLeast(candidateId: String?, targetId: String): Boolean {
        if (candidateId.isNullOrBlank()) return false
        if (candidateId == targetId) return true
        val cNum = candidateId.toBigIntegerOrNull()
        val tNum = targetId.toBigIntegerOrNull()
        return cNum != null && tNum != null && cNum >= tNum
    }

    private fun emitOrDeferNotification(
        channelId: String,
        messageId: String,
        event: IncomingNotificationEvent,
    ) {
        val priority = _snapshot.value.notificationPriority
        if (priority.isPrimary || priority.delayMs <= 0L) {
            cancelDeferredNotification(channelId, null)
            _notifications.tryEmit(event)
            return
        }

        val existing = deferredNotifications[channelId]
        if (existing != null) {
            // Keep original delay countdown running while accumulating ALL messages so none are dropped
            val newestId = if (isMessageIdAtLeast(messageId, existing.messageId)) messageId else existing.messageId
            val updatedEvents = (existing.events + event).takeLast(12)
            deferredNotifications[channelId] = existing.copy(messageId = newestId, events = updatedEvents)
            return
        }

        val delayMs = priority.delayMs
        val job = scope.launch {
            delay(delayMs)
            val entry = deferredNotifications.remove(channelId) ?: return@launch
            val snap = _snapshot.value
            val me = snap.currentUser ?: return@launch
            if (me.status == "dnd") return@launch
            if (appInForeground && activeOpenChannelId == channelId) return@launch
            for (ev in entry.events) {
                _notifications.tryEmit(ev)
            }
        }
        deferredNotifications[channelId] = DeferredNotificationEntry(
            channelId = channelId,
            messageId = messageId,
            events = listOf(event),
            job = job,
        )
    }

    private fun cancelDeferredNotification(channelId: String, upToMessageId: String?) {
        val entry = deferredNotifications[channelId] ?: return
        if (upToMessageId != null && !isMessageIdAtLeast(upToMessageId, entry.messageId)) {
            return
        }
        if (deferredNotifications.remove(channelId, entry)) {
            entry.job.cancel()
        }
    }

    private fun cancelDeferredNotificationIfMessage(channelId: String, messageId: String) {
        val entry = deferredNotifications[channelId] ?: return
        if (entry.messageId != messageId) return
        if (deferredNotifications.remove(channelId, entry)) {
            entry.job.cancel()
        }
    }

    private fun flushDeferredNotifications() {
        val keys = deferredNotifications.keys.toList()
        val me = _snapshot.value.currentUser
        for (channelId in keys) {
            val entry = deferredNotifications.remove(channelId) ?: continue
            entry.job.cancel()
            if (me != null && me.status != "dnd" && !(appInForeground && activeOpenChannelId == channelId)) {
                for (ev in entry.events) {
                    _notifications.tryEmit(ev)
                }
            }
        }
    }

    private fun clearAllDeferredNotifications() {
        val keys = deferredNotifications.keys.toList()
        for (channelId in keys) {
            deferredNotifications.remove(channelId)?.job?.cancel()
        }
    }

    fun sendP2PSignal(
        targetUserId: String,
        roomKey: String,
        kind: String,
        payload: String? = null,
    ) {
        sendJson(
            buildJsonObject {
                put("type", "p2p_signal")
                put("targetUserId", targetUserId)
                put("roomKey", roomKey)
                put("kind", kind)
                if (payload != null) {
                    put("payload", payload)
                }
            },
        )
    }

    fun sendVoiceJoin(channelId: String) {
        sendJson(
            buildJsonObject {
                put("type", "voice_join")
                put("channelId", channelId)
            },
        )
    }

    fun sendVoiceLeave() {
        sendJson(buildJsonObject { put("type", "voice_leave") })
    }

    fun sendVoiceStatus(
        isMuted: Boolean,
        isDeafened: Boolean,
        isCameraOn: Boolean = false,
        isScreenSharing: Boolean = false,
    ) {
        sendJson(
            buildJsonObject {
                put("type", "voice_status")
                put("deviceTag", restClient.androidVoiceDeviceTag)
                put("isMuted", isMuted)
                put("isDeafened", isDeafened)
                put("isCameraOn", isCameraOn)
                put("isScreenSharing", isScreenSharing)
            },
        )
    }

    fun sendPresenceUpdate(status: String) {
        sendJson(
            buildJsonObject {
                put("type", "presence_update")
                put("status", status)
            },
        )
    }

    fun sendVoiceSpaceMute(userId: String, muted: Boolean) {
        sendJson(
            buildJsonObject {
                put("type", "voice_space_mute")
                put("userId", userId)
                put("muted", muted)
            },
        )
    }

    @Deprecated(
        message = "Use sendVoiceSpaceMute(userId, muted)",
        replaceWith = ReplaceWith("sendVoiceSpaceMute(targetUserId, muted)"),
    )
    fun sendVoiceSpaceMute(
        @Suppress("UNUSED_PARAMETER") spaceId: String,
        targetUserId: String,
        muted: Boolean,
    ) {
        sendVoiceSpaceMute(userId = targetUserId, muted = muted)
    }

    fun sendVoiceSpaceDeafen(userId: String, deafened: Boolean) {
        sendJson(
            buildJsonObject {
                put("type", "voice_space_deafen")
                put("userId", userId)
                put("deafened", deafened)
            },
        )
    }

    @Deprecated(
        message = "Use sendVoiceSpaceDeafen(userId, deafened)",
        replaceWith = ReplaceWith("sendVoiceSpaceDeafen(targetUserId, deafened)"),
    )
    fun sendVoiceSpaceDeafen(
        @Suppress("UNUSED_PARAMETER") spaceId: String,
        targetUserId: String,
        deafened: Boolean,
    ) {
        sendVoiceSpaceDeafen(userId = targetUserId, deafened = deafened)
    }

    fun sendVoiceMove(userId: String, targetChannelId: String) {
        sendJson(
            buildJsonObject {
                put("type", "voice_move")
                put("userId", userId)
                put("targetChannelId", targetChannelId)
            },
        )
    }

    fun sendVoiceDisconnect(userId: String) {
        sendJson(
            buildJsonObject {
                put("type", "voice_disconnect")
                put("userId", userId)
            },
        )
    }

    @Deprecated(
        message = "Use sendVoiceDisconnect(userId)",
        replaceWith = ReplaceWith("sendVoiceDisconnect(targetUserId)"),
    )
    fun sendVoiceDisconnect(
        @Suppress("UNUSED_PARAMETER") spaceId: String,
        targetUserId: String,
    ) {
        sendVoiceDisconnect(userId = targetUserId)
    }

    /**
     * Atualiza status e opcionalmente agenda reversão automática para o status anterior.
     */
    fun setStatusWithOptionalRevert(
        status: ChosenUserStatus,
        customStatus: String?,
        revertDuration: StatusRevertDuration,
    ) {
        val url = activeInstanceUrl ?: return
        val token = activeToken ?: return
        val previousStatus = _snapshot.value.currentUser?.status ?: ChosenUserStatus.ONLINE.wireValue

        statusRevertJob?.cancel()
        sendPresenceUpdate(status.wireValue)

        scope.launch {
            runCatching {
                restClient.updateMyStatus(
                    instanceUrl = url,
                    token = token,
                    status = status.wireValue,
                    customStatus = customStatus,
                )
            }.onSuccess { updatedUser ->
                _snapshot.update { it.copy(currentUser = updatedUser) }
            }
        }

        val minutes = revertDuration.minutes
        if (minutes != null && minutes > 0) {
            statusRevertJob = scope.launch {
                delay(minutes * 60_000L)
                sendPresenceUpdate(previousStatus)
                runCatching {
                    restClient.updateMyStatus(
                        instanceUrl = url,
                        token = token,
                        status = previousStatus,
                    )
                }.onSuccess { reverted ->
                    _snapshot.update { it.copy(currentUser = reverted) }
                }
            }
        }
    }

    private fun trimMessagesCache(map: Map<String, List<Message>>): Map<String, List<Message>> {
        val activeId = activeOpenChannelId
        val maxChannels = 30
        val cappedChannels = if (map.size <= maxChannels) {
            map
        } else {
            val keepKeys = LinkedHashSet<String>()
            if (activeId != null && map.containsKey(activeId)) {
                keepKeys.add(activeId)
            }
            val orderedKeys = map.keys.toList().asReversed()
            for (k in orderedKeys) {
                if (keepKeys.size >= maxChannels) break
                keepKeys.add(k)
            }
            map.filterKeys { it in keepKeys }
        }
        return cappedChannels.mapValues { (cid, list) ->
            val limit = if (cid == activeId) 400 else 200
            if (list.size > limit) list.takeLast(limit) else list
        }
    }

    private fun trimPollsCache(map: Map<String, PollSummary>): Map<String, PollSummary> {
        val maxPolls = 150
        if (map.size <= maxPolls) return map
        val keepKeys = map.keys.toList().takeLast(maxPolls).toSet()
        return map.filterKeys { it in keepKeys }
    }

    fun mergeChannelHistory(channelId: String, history: List<Message>) {
        _snapshot.update { current ->
            val existing = current.messagesByChannel[channelId].orEmpty()
            val merged = (history + existing)
                .distinctBy { it.id }
                .sortedBy { it.createdAt }
            current.copy(messagesByChannel = trimMessagesCache(current.messagesByChannel + (channelId to merged)))
        }
    }

    fun replaceChannelWindow(channelId: String, messages: List<Message>) {
        _snapshot.update { current ->
            val sorted = messages.distinctBy { it.id }.sortedBy { it.createdAt }
            current.copy(messagesByChannel = trimMessagesCache(current.messagesByChannel + (channelId to sorted)))
        }
    }

    fun appendLocalMessage(channelId: String, message: Message) {
        _snapshot.update { current ->
            val existing = current.messagesByChannel[channelId].orEmpty()
            val nextMessages = if (existing.any { it.id == message.id }) {
                current.messagesByChannel
            } else {
                trimMessagesCache(current.messagesByChannel + (channelId to (existing + message)))
            }
            val dmTs = if (message.createdAt > 0L) message.createdAt else System.currentTimeMillis()
            val hasDm = current.dmChannels.any { it.id == channelId }
            val nextDms = if (hasDm) {
                current.dmChannels.map { dm ->
                    if (dm.id == channelId) {
                        val prevTs = dm.lastMessageAt ?: 0L
                        dm.copy(
                            lastMessageAt = maxOf(prevTs, dmTs),
                            lastMessage = DmMessage(
                                id = message.id,
                                dmChannelId = channelId,
                                userId = message.userId,
                                content = message.content,
                                createdAt = dmTs,
                                user = message.user,
                            ),
                        )
                    } else {
                        dm
                    }
                }
            } else {
                current.dmChannels
            }
            current.copy(
                messagesByChannel = nextMessages,
                dmChannels = nextDms,
            )
        }
    }

    fun setActiveOpenChannel(channelId: String?) {
        activeOpenChannelId = channelId
        if (channelId != null) {
            cancelDeferredNotification(channelId, null)
            _clearedNotificationChannels.tryEmit(channelId)
            _snapshot.update { cur ->
                cur.copy(
                    unreadDmCounts = cur.unreadDmCounts - channelId,
                    channelMentionCounts = cur.channelMentionCounts - channelId,
                    channelUnreadCounts = cur.channelUnreadCounts - channelId,
                )
            }
        }
        if (appInForeground && _snapshot.value.connectionState == WsConnectionState.AUTHENTICATED) {
            sendClientActivity()
        }
    }

    fun sendChannelAck(channelId: String, messageId: String? = null) {
        val snap = _snapshot.value
        val resolvedMsgId = messageId?.trim()?.takeIf { numericIdRegex.matches(it) }
            ?: snap.messagesByChannel[channelId]
                .orEmpty()
                .lastOrNull { numericIdRegex.matches(it.id) }
                ?.id
            ?: snap.dmChannels
                .firstOrNull { it.id == channelId }
                ?.lastMessage
                ?.id
                ?.takeIf { numericIdRegex.matches(it) }

        if (resolvedMsgId != null) {
            cancelDeferredNotification(channelId, resolvedMsgId)
            sendJson(
                buildJsonObject {
                    put("type", "channel_ack")
                    put("channelId", channelId)
                    put("messageId", resolvedMsgId)
                },
            )
        }

        _snapshot.update { cur ->
            cur.copy(
                unreadDmCounts = cur.unreadDmCounts - channelId,
                channelMentionCounts = cur.channelMentionCounts - channelId,
                channelUnreadCounts = cur.channelUnreadCounts - channelId,
                unreadMarkerByChannel = cur.unreadMarkerByChannel - channelId,
            )
        }
    }

    fun sendMarkUnread(channelId: String, messageId: String) {
        sendJson(
            buildJsonObject {
                put("type", "mark_unread")
                put("channelId", channelId)
                put("messageId", messageId)
            },
        )
        _snapshot.update { cur ->
            cur.copy(unreadMarkerByChannel = cur.unreadMarkerByChannel + (channelId to messageId))
        }
    }

    fun sendChannelPoke(channelId: String, targetUserId: String) {
        sendJson(
            buildJsonObject {
                put("type", "channel_poke")
                put("channelId", channelId)
                put("targetUserId", targetUserId)
            },
        )
    }

    fun sendTypingStart(channelId: String) {
        sendJson(
            buildJsonObject {
                put("type", "typing_start")
                put("channelId", channelId)
            },
        )
    }

    fun updateLocalMessage(channelId: String, updated: Message) {
        _snapshot.update { current ->
            val list = current.messagesByChannel[channelId] ?: return@update current
            current.copy(
                messagesByChannel = current.messagesByChannel + (
                    channelId to list.map { if (it.id == updated.id) updated else it }
                ),
            )
        }
    }

    fun sendReactionAdd(messageId: String, emoji: String) {
        sendJson(
            buildJsonObject {
                put("type", "reaction_add")
                put("messageId", messageId)
                put("emoji", emoji)
            },
        )
    }

    fun sendReactionRemove(messageId: String, emoji: String) {
        sendJson(
            buildJsonObject {
                put("type", "reaction_remove")
                put("messageId", messageId)
                put("emoji", emoji)
            },
        )
    }

    fun removeLocalMessage(channelId: String, messageId: String) {
        _snapshot.update { current ->
            val list = current.messagesByChannel[channelId] ?: return@update current
            current.copy(
                messagesByChannel = current.messagesByChannel + (
                    channelId to list.filterNot { it.id == messageId }
                ),
            )
        }
    }

    /**
     * Envia mensagem (com eventuais anexos) imediatamente se online, ou coloca na fila offline
     * e envia automaticamente assim que reconectar.
     */
    fun updateCurrentUserLocal(user: User) {
        _snapshot.update { it.copy(currentUser = user) }
    }

    fun enqueueOrSendMessage(
        channelId: String,
        content: String?,
        replyToId: String? = null,
        attachments: List<PendingAttachmentPayload> = emptyList(),
        isDm: Boolean = false,
    ) {
        val queued = QueuedOutgoingMessage(
            localId = UUID.randomUUID().toString(),
            channelId = channelId,
            isDm = isDm,
            content = content?.trim()?.ifBlank { null },
            replyToId = replyToId,
            attachments = attachments,
        )
        if (queued.content == null && queued.attachments.isEmpty()) return

        _snapshot.update { it.copy(queuedMessages = it.queuedMessages + queued) }
        if (_snapshot.value.connectionState == WsConnectionState.AUTHENTICATED) {
            flushMessageQueue()
        }
    }

    fun flushMessageQueue() {
        val url = activeInstanceUrl ?: return
        val token = activeToken ?: return
        scope.launch {
            while (true) {
                val next = _snapshot.value.queuedMessages.firstOrNull() ?: break
                val result = runCatching {
                    val uploadedIds = next.attachments.map { att ->
                        restClient.uploadFileTus(
                            instanceUrl = url,
                            token = token,
                            originalName = att.fileName,
                            mimeType = att.mimeType,
                            bytes = att.bytes,
                        ).id
                    }
                    if (next.isDm) {
                        restClient.sendDmMessage(
                            instanceUrl = url,
                            token = token,
                            dmChannelId = next.channelId,
                            content = next.content,
                            attachmentIds = uploadedIds,
                            replyToId = next.replyToId,
                        ).toChannelMessage()
                    } else {
                        restClient.sendMessage(
                            instanceUrl = url,
                            token = token,
                            channelId = next.channelId,
                            content = next.content,
                            attachmentIds = uploadedIds,
                            replyToId = next.replyToId,
                        )
                    }
                }
                val sent = result.getOrNull()
                if (sent != null) {
                    appendLocalMessage(next.channelId, sent)
                    _snapshot.update { cur ->
                        cur.copy(queuedMessages = cur.queuedMessages.filterNot { it.localId == next.localId })
                    }
                } else {
                    val err = result.exceptionOrNull()
                    // Erro HTTP 4xx (ex.: permissão) remove da fila; erro de rede mantém na fila para retry
                    if (err is BackspaceApiException && err.statusCode in 400..499) {
                        _snapshot.update { cur ->
                            cur.copy(
                                queuedMessages = cur.queuedMessages.filterNot { it.localId == next.localId },
                                lastError = err.message,
                            )
                        }
                    } else {
                        _snapshot.update { it.copy(lastError = err?.message) }
                        break
                    }
                }
            }
        }
    }

    private fun openSocket(instanceUrl: String, token: String) {
        webSocket?.cancel()
        heartbeatJob?.cancel()

        val wsUrl = instanceUrl
            .replaceFirst("https://", "wss://")
            .replaceFirst("http://", "ws://") + "/ws"

        _snapshot.update {
            it.copy(
                connectionState = if (reconnectAttempt == 0) {
                    WsConnectionState.CONNECTING
                } else {
                    WsConnectionState.RECONNECTING
                },
                lastError = null,
            )
        }

        val request = Request.Builder().url(wsUrl).build()
        webSocket = okHttpClient.newWebSocket(
            request,
            object : WebSocketListener() {
                override fun onOpen(ws: WebSocket, response: Response) {
                    // Handshake obrigatório em até 10s
                    val authFrame = buildJsonObject {
                        put("type", "auth")
                        put("token", token)
                        put("client", "mobile")
                    }
                    ws.send(authFrame.toString())
                    startHeartbeat()
                }

                override fun onMessage(ws: WebSocket, text: String) {
                    handleIncomingMessage(text)
                }

                override fun onFailure(ws: WebSocket, t: Throwable, response: Response?) {
                    heartbeatJob?.cancel()
                    val httpCode = response?.code
                    if (httpCode == 401 || httpCode == 403) {
                        handleAuthRejected("Sessão expirada (HTTP $httpCode)")
                        return
                    }
                    _snapshot.update {
                        it.copy(
                            connectionState = WsConnectionState.RECONNECTING,
                            lastError = t.message,
                        )
                    }
                    scheduleReconnect()
                }

                override fun onClosed(ws: WebSocket, code: Int, reason: String) {
                    heartbeatJob?.cancel()
                    if (code in setOf(4001, 4003, 4401, 4403) || isPermanentAuthError(reason)) {
                        handleAuthRejected(reason.ifBlank { "Sessão expirada" })
                        return
                    }
                    if (shouldReconnect && code != 1000) {
                        scheduleReconnect()
                    } else {
                        _snapshot.update { it.copy(connectionState = WsConnectionState.DISCONNECTED) }
                    }
                }
            },
        )
    }

    private fun startHeartbeat() {
        heartbeatJob?.cancel()
        heartbeatJob = scope.launch {
            while (isActive) {
                delay(15_000L)
                sendJson(buildJsonObject { put("type", "ping") })
            }
        }
    }

    private fun scheduleReconnect() {
        if (!shouldReconnect) return
        val url = activeInstanceUrl ?: return
        val token = activeToken ?: return
        reconnectJob?.cancel()
        reconnectJob = scope.launch {
            val backoffMs = (1_000L shl reconnectAttempt.coerceAtMost(4)).coerceAtMost(15_000L)
            reconnectAttempt++
            delay(backoffMs)
            if (shouldReconnect) {
                openSocket(url, token)
            }
        }
    }

    private fun sendJson(payload: JsonObject) {
        webSocket?.send(payload.toString())
    }

    private fun isPermanentAuthError(raw: String?): Boolean {
        val msg = raw?.trim()?.lowercase().orEmpty()
        if (msg.isEmpty()) return false
        return msg.contains("invalid token") ||
            msg.contains("token expired") ||
            msg.contains("session expired") ||
            msg.contains("invalid session") ||
            msg.contains("unauthorized") ||
            msg.contains("account deleted") ||
            msg.contains("account banned") ||
            msg.contains("user not found") ||
            msg.contains("authentication failed")
    }

    private fun handleAuthRejected(reason: String) {
        val wasActive = shouldReconnect || activeToken != null
        shouldReconnect = false
        heartbeatJob?.cancel()
        reconnectJob?.cancel()
        clearAllDeferredNotifications()
        activeToken = null
        webSocket?.close(1000, "auth_rejected")
        webSocket = null
        _snapshot.value = RealtimeSnapshot(
            connectionState = WsConnectionState.DISCONNECTED,
            lastError = reason,
        )
        if (wasActive) {
            _sessionExpired.tryEmit(reason)
        }
    }

    private fun handleIncomingMessage(raw: String) {
        val obj = runCatching { json.parseToJsonElement(raw).jsonObject }.getOrNull() ?: return
        val type = obj["type"]?.jsonPrimitive?.contentOrNull ?: return

        when (type) {
            "ready" -> handleReady(obj)
            "pong" -> Unit
            "error" -> {
                val message = obj["message"]?.jsonPrimitive?.contentOrNull ?: "WebSocket error"
                if (isPermanentAuthError(message)) {
                    handleAuthRejected(message)
                } else {
                    _snapshot.update { it.copy(lastError = message) }
                }
            }
            "voice_state_update" -> handleVoiceStateUpdate(obj)
            "voice_status_update" -> handleVoiceStatusUpdate(obj)
            "space_voice_state" -> handleSpaceVoiceState(obj)
            "voice_moved" -> handleVoiceMoved(obj)
            "voice_disconnected" -> handleVoiceDisconnected(obj)
            "voice_space_muted" -> handleVoiceSpaceMuted(obj)
            "voice_space_deafened" -> handleVoiceSpaceDeafened(obj)
            "voice_permission_muted" -> handleVoicePermissionMuted(obj)
            "space_updated" -> handleSpaceUpdated(obj)
            "space_access_changed" -> handleSpaceAccessChanged(obj)
            "category_created" -> handleCategoryCreated(obj)
            "category_updated" -> handleCategoryUpdated(obj)
            "category_deleted" -> handleCategoryDeleted(obj)
            "channel_created" -> handleChannelCreated(obj)
            "channel_updated" -> handleChannelUpdated(obj)
            "channel_deleted" -> handleChannelDeleted(obj)
            "channel_layout_updated" -> handleChannelLayoutUpdated(obj)
            "member_joined" -> handleMemberJoined(obj)
            "member_updated" -> handleMemberUpdated(obj)
            "member_left" -> handleMemberLeft(obj)
            "member_banned" -> handleMemberBanned(obj)
            "presence_update" -> handlePresenceUpdate(obj)
            "message_create", "message_created" -> handleMessageCreate(obj)
            "message_edit", "message_updated" -> handleMessageEdit(obj)
            "message_delete", "message_deleted" -> handleMessageDelete(obj)
            "embeds_resolved", "dm_embeds_resolved" -> handleEmbedsResolved(obj)
            "dm_message_created" -> handleDmMessageCreated(obj)
            "dm_message_updated" -> handleDmMessageUpdated(obj)
            "dm_message_deleted" -> handleDmMessageDeleted(obj)
            "typing", "typing_start" -> handleTypingStart(obj)
            "dm_typing" -> handleDmTyping(obj)
            "dm_typing_stop" -> handleDmTypingStop(obj)
            "reaction_added" -> handleReactionAdded(obj)
            "reaction_removed" -> handleReactionRemoved(obj)
            "poll_updated" -> handlePollUpdated(obj)
            "music_state_updated" -> handleMusicStateUpdated(obj)
            "user_updated" -> handleUserUpdated(obj)
            "dm_call_incoming" -> handleDmCallIncoming(obj)
            "dm_call_accepted" -> {
                val cid = (obj["dmChannelId"] as? JsonPrimitive)?.contentOrNull
                _snapshot.update { cur ->
                    cur.copy(
                        incomingCall = null,
                        activeDmCallIds = if (!cid.isNullOrBlank()) cur.activeDmCallIds + cid else cur.activeDmCallIds,
                    )
                }
            }
            "dm_call_rejected", "dm_call_ended" -> {
                val cid = (obj["dmChannelId"] as? JsonPrimitive)?.contentOrNull
                _snapshot.update { cur ->
                    cur.copy(
                        incomingCall = null,
                        activeDmCallIds = if (!cid.isNullOrBlank()) cur.activeDmCallIds - cid else cur.activeDmCallIds,
                    )
                }
            }
            "dm_call_undeliverable" -> handleDmCallUndeliverable(obj)
            "dm_channel_created" -> handleDmChannelCreated(obj)
            "dm_channel_updated" -> handleDmChannelUpdated(obj)
            "dm_channel_closed" -> {
                val cid = (obj["dmChannelId"] as? JsonPrimitive)?.contentOrNull
                if (!cid.isNullOrBlank()) removeDmChannelLocal(cid)
            }
            "dm_member_added" -> handleDmMemberAdded(obj)
            "dm_member_removed" -> handleDmMemberRemoved(obj)
            "dm_owner_updated" -> handleDmOwnerUpdated(obj)
            "friend_removed",
            "friend_request_accepted",
            "friend_request_cancelled",
            "friend_request_declined",
            "friend_request_received",
            "friend_request_sent",
            "join_request_declined",
            "join_request_received",
            -> bumpSocialSyncVersion()
            "join_request_accepted" -> handleJoinRequestAccepted(obj)
            "channel_ack" -> handleChannelAck(obj)
            "mark_unread" -> handleMarkUnread(obj)
            "channel_unread_count" -> handleChannelUnreadCount(obj)
            "channel_poke" -> handleChannelPoke(obj)
            "space_layout_updated" -> handleSpaceLayoutUpdated(obj)
            "notification_settings_updated" -> handleNotificationSettingsUpdated(obj)
            "notification_priority" -> handleNotificationPriority(obj)
            "p2p_signal" -> handleP2PSignal(obj)
        }
    }

    private fun handleChannelAck(obj: JsonObject) {
        val channelId = (obj["channelId"] as? JsonPrimitive)?.contentOrNull ?: return
        val messageId = (obj["messageId"] as? JsonPrimitive)?.contentOrNull
        cancelDeferredNotification(channelId, messageId)
        _snapshot.update { cur ->
            cur.copy(
                unreadDmCounts = cur.unreadDmCounts - channelId,
                channelMentionCounts = cur.channelMentionCounts - channelId,
                channelUnreadCounts = cur.channelUnreadCounts - channelId,
                unreadMarkerByChannel = cur.unreadMarkerByChannel - channelId,
            )
        }
    }

    private fun handleMarkUnread(obj: JsonObject) {
        val channelId = (obj["channelId"] as? JsonPrimitive)?.contentOrNull ?: return
        val messageId = (obj["messageId"] as? JsonPrimitive)?.contentOrNull ?: return
        _snapshot.update { cur ->
            val nextMarkers = if (messageId == "0") {
                cur.unreadMarkerByChannel - channelId
            } else {
                cur.unreadMarkerByChannel + (channelId to messageId)
            }
            cur.copy(unreadMarkerByChannel = nextMarkers)
        }
    }

    private fun handleChannelUnreadCount(obj: JsonObject) {
        val counts = obj["counts"]?.let {
            runCatching { json.decodeFromJsonElement<Map<String, Int>>(it) }.getOrNull()
        } ?: return
        _snapshot.update { cur ->
            cur.copy(channelUnreadCounts = (cur.channelUnreadCounts + counts).filterValues { it > 0 })
        }
    }

    private fun handleChannelPoke(obj: JsonObject) {
        val msgElem = obj["message"] ?: return
        val msg = runCatching { json.decodeFromJsonElement<Message>(msgElem) }.getOrNull() ?: return
        _snapshot.update { cur ->
            val existing = cur.messagesByChannel[msg.channelId].orEmpty()
            if (existing.any { it.id == msg.id }) {
                cur
            } else {
                cur.copy(messagesByChannel = trimMessagesCache(cur.messagesByChannel + (msg.channelId to (existing + msg))))
            }
        }
    }

    private fun handleSpaceLayoutUpdated(obj: JsonObject) {
        val layout = obj["layout"]?.let {
            runCatching { json.decodeFromJsonElement<List<SpaceLayoutItem>>(it) }.getOrNull()
        } ?: emptyList()
        val folders = obj["folders"]?.let {
            runCatching { json.decodeFromJsonElement<List<SpaceFolder>>(it) }.getOrNull()
        } ?: emptyList()
        updateSpaceLayoutLocal(layout, folders)
    }

    private fun handleNotificationSettingsUpdated(obj: JsonObject) {
        val settingElem = obj["setting"] ?: return
        val setting = runCatching { json.decodeFromJsonElement<NotificationSetting>(settingElem) }.getOrNull() ?: return
        upsertNotificationSettingLocal(setting)
    }

    fun updateSpaceLayoutLocal(items: List<SpaceLayoutItem>, folders: List<SpaceFolder>) {
        _snapshot.update { cur ->
            cur.copy(
                spaceLayout = items,
                spaceFolders = folders,
            )
        }
    }

    fun upsertNotificationSettingLocal(setting: NotificationSetting) {
        _snapshot.update { cur ->
            val filtered = cur.notificationSettings.filterNot { existing ->
                existing.spaceId == setting.spaceId &&
                    existing.channelId == setting.channelId &&
                    existing.categoryId == setting.categoryId
            }
            val isCleared = setting.level == null &&
                !setting.muted &&
                !setting.suppressEveryone &&
                !setting.suppressRoles &&
                !setting.suppressDirect
            cur.copy(
                notificationSettings = if (isCleared) filtered else filtered + setting,
            )
        }
    }

    private fun handleP2PSignal(obj: JsonObject) {
        val fromUserId = obj["fromUserId"]?.jsonPrimitive?.contentOrNull ?: return
        val roomKey = obj["roomKey"]?.jsonPrimitive?.contentOrNull.orEmpty()
        val kind = obj["kind"]?.jsonPrimitive?.contentOrNull.orEmpty()
        val payload = obj["payload"]?.let { elem ->
            if (elem is JsonPrimitive) elem.contentOrNull else elem.toString()
        }
        val now = System.currentTimeMillis()
        val event = P2PSignalEvent(
            fromUserId = fromUserId,
            roomKey = roomKey,
            kind = kind,
            payload = payload,
            receivedAtMs = now,
        )
        _p2pSignals.tryEmit(event)
        _snapshot.update { cur ->
            cur.copy(p2pPeerLastSeenMs = cur.p2pPeerLastSeenMs + (fromUserId to now))
        }
        if (kind == "hello" && roomKey.isNotBlank()) {
            val replyKey = "$fromUserId:$roomKey"
            val lastReply = p2pHelloReplyLastMs[replyKey] ?: 0L
            if (now - lastReply >= 5_000L) {
                p2pHelloReplyLastMs[replyKey] = now
                sendP2PSignal(
                    targetUserId = fromUserId,
                    roomKey = roomKey,
                    kind = "hello",
                )
            }
        }
    }

    fun sendDmCallStart(dmChannelId: String) {
        sendJson(
            buildJsonObject {
                put("type", "dm_call_start")
                put("dmChannelId", dmChannelId)
            },
        )
        _snapshot.update { it.copy(activeDmCallIds = it.activeDmCallIds + dmChannelId) }
    }

    fun sendDmCallEnd(dmChannelId: String) {
        sendJson(
            buildJsonObject {
                put("type", "dm_call_end")
                put("dmChannelId", dmChannelId)
            },
        )
        _snapshot.update { it.copy(activeDmCallIds = it.activeDmCallIds - dmChannelId) }
    }

    fun sendDmCallAccept(dmChannelId: String?, federatedCallId: String? = null) {
        sendJson(
            buildJsonObject {
                put("type", "dm_call_accept")
                if (dmChannelId != null) put("dmChannelId", dmChannelId)
                if (federatedCallId != null) put("federatedCallId", federatedCallId)
            },
        )
        _snapshot.update { it.copy(incomingCall = null) }
    }

    fun sendDmCallReject(dmChannelId: String?, federatedCallId: String? = null) {
        sendJson(
            buildJsonObject {
                put("type", "dm_call_reject")
                if (dmChannelId != null) put("dmChannelId", dmChannelId)
                if (federatedCallId != null) put("federatedCallId", federatedCallId)
            },
        )
        _snapshot.update { it.copy(incomingCall = null) }
    }

    fun clearIncomingCall() {
        _snapshot.update { it.copy(incomingCall = null) }
    }

    private fun handleDmCallIncoming(obj: JsonObject) {
        val callerId = obj["callerId"]?.jsonPrimitive?.contentOrNull ?: return
        val callerName = obj["callerName"]?.jsonPrimitive?.contentOrNull ?: "Chamada"
        val dmChannelId = obj["dmChannelId"]?.jsonPrimitive?.contentOrNull
        val federatedCallId = obj["federatedCallId"]?.jsonPrimitive?.contentOrNull
        _snapshot.update {
            it.copy(
                incomingCall = IncomingCallEvent(
                    dmChannelId = dmChannelId,
                    federatedCallId = federatedCallId,
                    callerId = callerId,
                    callerName = callerName,
                ),
                activeDmCallIds = if (!dmChannelId.isNullOrBlank()) it.activeDmCallIds + dmChannelId else it.activeDmCallIds,
            )
        }
        _notifications.tryEmit(
            IncomingNotificationEvent(
                kind = NotificationKind.INCOMING_CALL,
                targetId = dmChannelId.orEmpty(),
                title = callerName,
                body = "Chamada de voz recebida",
            ),
        )
    }

    private fun handleReady(obj: JsonObject) {
        reconnectAttempt = 0
        val user = obj["user"]?.let { runCatching { json.decodeFromJsonElement<User>(it) }.getOrNull() }
        val spaces = obj["spaces"]?.let { runCatching { json.decodeFromJsonElement<List<Space>>(it) }.getOrNull() }
            ?: emptyList()
        val dmChannels = obj["dmChannels"]?.let {
            runCatching { json.decodeFromJsonElement<List<DmChannel>>(it) }.getOrNull()
        } ?: emptyList()
        val voiceStates = obj["voiceStates"]?.let {
            runCatching { json.decodeFromJsonElement<Map<String, List<String>>>(it) }.getOrNull()
        } ?: emptyMap()
        val voiceUserStates = obj["voiceUserStates"]?.let {
            runCatching { json.decodeFromJsonElement<Map<String, VoiceUserState>>(it) }.getOrNull()
        } ?: emptyMap()
        val spaceVoiceStates = obj["spaceVoiceStates"]?.let {
            runCatching { json.decodeFromJsonElement<Map<String, SpaceVoiceState>>(it) }.getOrNull()
        } ?: emptyMap()
        val rawUnread = obj["unreadCounts"]?.let {
            runCatching { json.decodeFromJsonElement<Map<String, Int>>(it) }.getOrNull()
        } ?: emptyMap()
        val dmIdSet = dmChannels.map { it.id }.toSet()
        val initialDmUnread = rawUnread.filterKeys { it in dmIdSet }.filterValues { it > 0 }
        val initialChannelUnread = rawUnread.filterKeys { it !in dmIdSet }.filterValues { it > 0 }
        val spaceLayout = (obj["spaceLayout"] ?: obj["layout"])?.let {
            runCatching { json.decodeFromJsonElement<List<SpaceLayoutItem>>(it) }.getOrNull()
        } ?: emptyList()
        val spaceFolders = obj["folders"]?.let {
            runCatching { json.decodeFromJsonElement<List<SpaceFolder>>(it) }.getOrNull()
        } ?: emptyList()

        val initialStatuses = buildMap<String, String> {
            user?.let { put(it.id, it.status) }
            spaces.forEach { sp ->
                sp.members.forEach { m ->
                    m.user?.let { put(it.id, it.status) }
                }
            }
            dmChannels.forEach { dm ->
                dm.members.forEach { m ->
                    put(m.id, m.status)
                }
            }
        }

        _snapshot.update {
            it.copy(
                connectionState = WsConnectionState.AUTHENTICATED,
                currentUser = user,
                spaces = spaces,
                dmChannels = dmChannels,
                userStatuses = it.userStatuses + initialStatuses,
                spaceLayout = spaceLayout,
                spaceFolders = spaceFolders,
                voiceStates = voiceStates,
                voiceUserStates = voiceUserStates,
                spaceVoiceStates = spaceVoiceStates,
                unreadDmCounts = initialDmUnread,
                channelUnreadCounts = initialChannelUnread,
                lastError = null,
            )
        }
        val instUrl = activeInstanceUrl
        val jwt = activeToken
        if (!instUrl.isNullOrBlank() && !jwt.isNullOrBlank()) {
            scope.launch {
                runCatching { restClient.getNotificationSettings(instUrl, jwt) }
                    .onSuccess { list ->
                        _snapshot.update { it.copy(notificationSettings = list) }
                    }
            }
            scope.launch {
                runCatching { restClient.getCurrentUser(instUrl, jwt) }
                    .onSuccess { me ->
                        _snapshot.update { it.copy(currentUser = me) }
                    }
            }
        }
        if (_snapshot.value.queuedMessages.isNotEmpty()) {
            flushMessageQueue()
        }
        sendClientActivity()
    }

    private fun handleNotificationPriority(obj: JsonObject) {
        val isPrimary = (obj["isPrimary"] as? JsonPrimitive)?.booleanOrNull ?: true
        val delayMs = (obj["delayMs"] as? JsonPrimitive)?.longOrNull ?: 0L
        val primaryClient = (obj["primaryClient"] as? JsonPrimitive)?.contentOrNull
        val activeSessions = (obj["activeSessions"] as? JsonPrimitive)?.intOrNull ?: 1
        val prev = _snapshot.value.notificationPriority
        val next = NotificationPriorityState(
            isPrimary = isPrimary,
            delayMs = delayMs.coerceAtLeast(0L),
            primaryClient = primaryClient,
            activeSessions = activeSessions.coerceAtLeast(1),
        )
        _snapshot.update { it.copy(notificationPriority = next) }
        val becameImmediate = (!prev.isPrimary && prev.delayMs > 0L) && (next.isPrimary || next.delayMs <= 0L)
        if (becameImmediate) {
            flushDeferredNotifications()
        }
    }

    private fun handleVoiceStateUpdate(obj: JsonObject) {
        val channelId = obj["channelId"]?.jsonPrimitive?.contentOrNull ?: return
        val userId = obj["userId"]?.jsonPrimitive?.contentOrNull ?: return
        val action = obj["action"]?.jsonPrimitive?.contentOrNull ?: return

        _snapshot.update { current ->
            val updated = current.voiceStates.toMutableMap()
            val list = updated[channelId].orEmpty().toMutableList()
            when (action) {
                "join" -> if (!list.contains(userId)) list.add(userId)
                "leave" -> list.remove(userId)
            }
            if (list.isEmpty()) updated.remove(channelId) else updated[channelId] = list
            current.copy(voiceStates = updated)
        }
    }

    private fun handleVoiceStatusUpdate(obj: JsonObject) {
        val userId = obj["userId"]?.jsonPrimitive?.contentOrNull ?: return
        val state = VoiceUserState(
            isMuted = obj["isMuted"]?.jsonPrimitive?.booleanOrNull ?: false,
            isDeafened = obj["isDeafened"]?.jsonPrimitive?.booleanOrNull ?: false,
            isCameraOn = obj["isCameraOn"]?.jsonPrimitive?.booleanOrNull ?: false,
            isScreenSharing = obj["isScreenSharing"]?.jsonPrimitive?.booleanOrNull ?: false,
        )
        _snapshot.update { current ->
            current.copy(voiceUserStates = current.voiceUserStates + (userId to state))
        }
    }

    private fun handleSpaceVoiceState(obj: JsonObject) {
        val voiceStates = obj["voiceStates"]?.let {
            runCatching { json.decodeFromJsonElement<Map<String, List<String>>>(it) }.getOrNull()
        } ?: emptyMap()
        val voiceUserStates = obj["voiceUserStates"]?.let {
            runCatching { json.decodeFromJsonElement<Map<String, VoiceUserState>>(it) }.getOrNull()
        } ?: emptyMap()
        val spaceVoiceStates = obj["spaceVoiceStates"]?.let {
            runCatching { json.decodeFromJsonElement<Map<String, SpaceVoiceState>>(it) }.getOrNull()
        } ?: emptyMap()

        _snapshot.update { current ->
            current.copy(
                voiceStates = current.voiceStates + voiceStates,
                voiceUserStates = current.voiceUserStates + voiceUserStates,
                spaceVoiceStates = current.spaceVoiceStates + spaceVoiceStates,
            )
        }
    }

    private fun updateSpaceVoiceState(
        spaceId: String,
        userId: String,
        transform: (SpaceVoiceState) -> SpaceVoiceState,
    ) {
        if (spaceId.isBlank() || userId.isBlank()) return
        val key = "$spaceId:$userId"
        _snapshot.update { cur ->
            val existing = cur.spaceVoiceStates[key] ?: SpaceVoiceState()
            val updated = transform(existing)
            val nextMap = if (!updated.spaceMuted && !updated.spaceDeafened && !updated.permissionMuted) {
                cur.spaceVoiceStates - key
            } else {
                cur.spaceVoiceStates + (key to updated)
            }
            cur.copy(spaceVoiceStates = nextMap)
        }
    }

    private fun handleVoiceSpaceMuted(obj: JsonObject) {
        val userId = (obj["userId"] as? JsonPrimitive)?.contentOrNull ?: return
        val spaceId = (obj["spaceId"] as? JsonPrimitive)?.contentOrNull.orEmpty()
        val muted = (obj["muted"] as? JsonPrimitive)?.booleanOrNull ?: false
        updateSpaceVoiceState(spaceId, userId) { it.copy(spaceMuted = muted) }
        val myId = _snapshot.value.currentUser?.id
        if (myId != null && userId == myId) {
            _voiceModerationEvents.tryEmit("voice_space_muted")
        }
    }

    private fun handleVoiceSpaceDeafened(obj: JsonObject) {
        val userId = (obj["userId"] as? JsonPrimitive)?.contentOrNull ?: return
        val spaceId = (obj["spaceId"] as? JsonPrimitive)?.contentOrNull.orEmpty()
        val deafened = (obj["deafened"] as? JsonPrimitive)?.booleanOrNull ?: false
        updateSpaceVoiceState(spaceId, userId) { it.copy(spaceDeafened = deafened) }
        val myId = _snapshot.value.currentUser?.id
        if (myId != null && userId == myId) {
            _voiceModerationEvents.tryEmit("voice_space_deafened")
        }
    }

    private fun handleVoicePermissionMuted(obj: JsonObject) {
        val userId = (obj["userId"] as? JsonPrimitive)?.contentOrNull ?: return
        val spaceId = (obj["spaceId"] as? JsonPrimitive)?.contentOrNull.orEmpty()
        val muted = (obj["muted"] as? JsonPrimitive)?.booleanOrNull ?: false
        updateSpaceVoiceState(spaceId, userId) { it.copy(permissionMuted = muted) }
        val myId = _snapshot.value.currentUser?.id
        if (myId != null && userId == myId) {
            _voiceModerationEvents.tryEmit("voice_permission_muted")
        }
    }

    private fun handleVoiceDisconnected(obj: JsonObject) {
        val userId = (obj["userId"] as? JsonPrimitive)?.contentOrNull
        val channelId = (obj["channelId"] as? JsonPrimitive)?.contentOrNull
        val myId = _snapshot.value.currentUser?.id
        val effectiveUserId = userId ?: myId

        if (!effectiveUserId.isNullOrBlank()) {
            _snapshot.update { current ->
                val updatedVoiceStates = current.voiceStates.toMutableMap()
                if (!channelId.isNullOrBlank()) {
                    val list = updatedVoiceStates[channelId].orEmpty().filterNot { it == effectiveUserId }
                    if (list.isEmpty()) {
                        updatedVoiceStates.remove(channelId)
                    } else {
                        updatedVoiceStates[channelId] = list
                    }
                } else {
                    val keys = updatedVoiceStates.keys.toList()
                    for (k in keys) {
                        val list = updatedVoiceStates[k].orEmpty().filterNot { it == effectiveUserId }
                        if (list.isEmpty()) updatedVoiceStates.remove(k) else updatedVoiceStates[k] = list
                    }
                }
                current.copy(
                    voiceStates = updatedVoiceStates,
                    voiceUserStates = current.voiceUserStates - effectiveUserId,
                )
            }
        }
        if (userId == null || myId == null || userId == myId) {
            _voiceModerationEvents.tryEmit("voice_disconnected")
        }
    }

    private fun handleVoiceMoved(obj: JsonObject) {
        val userId = (obj["userId"] as? JsonPrimitive)?.contentOrNull
        val oldChannelId = (obj["oldChannelId"] as? JsonPrimitive)?.contentOrNull
        val newChannelId = (obj["newChannelId"] as? JsonPrimitive)?.contentOrNull
            ?: (obj["channelId"] as? JsonPrimitive)?.contentOrNull
            ?: return
        val myId = _snapshot.value.currentUser?.id
        val effectiveUserId = userId ?: myId

        if (!effectiveUserId.isNullOrBlank()) {
            _snapshot.update { current ->
                val updated = current.voiceStates.toMutableMap()
                if (!oldChannelId.isNullOrBlank()) {
                    val oldList = updated[oldChannelId].orEmpty().filterNot { it == effectiveUserId }
                    if (oldList.isEmpty()) updated.remove(oldChannelId) else updated[oldChannelId] = oldList
                }
                val newList = updated[newChannelId].orEmpty().toMutableList()
                if (!newList.contains(effectiveUserId)) newList.add(effectiveUserId)
                updated[newChannelId] = newList
                current.copy(voiceStates = updated)
            }
        }

        val explicitSpaceId = (obj["spaceId"] as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotBlank() }
        val resolvedSpaceId = explicitSpaceId ?: _snapshot.value.spaces.firstOrNull { sp ->
            sp.channels.any { ch ->
                ch.id == newChannelId || (!oldChannelId.isNullOrBlank() && ch.id == oldChannelId)
            }
        }?.id.orEmpty()

        if (userId == null || myId == null || userId == myId) {
            _voiceMovedEvents.tryEmit(VoiceMovedEvent(spaceId = resolvedSpaceId, channelId = newChannelId))
        }
    }

    private fun handleSpaceUpdated(obj: JsonObject) {
        val spaceElem = obj["space"] ?: return
        val updatedSpace = runCatching { json.decodeFromJsonElement<Space>(spaceElem) }.getOrNull() ?: return
        _snapshot.update { current ->
            current.copy(
                spaces = current.spaces.map { existing ->
                    if (existing.id == updatedSpace.id) {
                        existing.copy(
                            name = updatedSpace.name,
                            icon = updatedSpace.icon,
                            description = updatedSpace.description,
                            audioBitrateKbps = updatedSpace.audioBitrateKbps,
                            maxAudioBitrateKbps = updatedSpace.maxAudioBitrateKbps,
                            allowMusicMode = updatedSpace.allowMusicMode,
                            allowStereoAudio = updatedSpace.allowStereoAudio,
                        )
                    } else {
                        existing
                    }
                },
            )
        }
    }

    private fun handleSpaceAccessChanged(obj: JsonObject) {
        val spaceId = (obj["spaceId"] as? JsonPrimitive)?.contentOrNull ?: return
        refreshSpaceDetail(spaceId)
    }

    private fun handleCategoryCreated(obj: JsonObject) {
        val catElem = obj["category"] ?: return
        val created = runCatching { json.decodeFromJsonElement<ChannelCategory>(catElem) }.getOrNull() ?: return
        val spaceId = (obj["spaceId"] as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotBlank() }
            ?: created.spaceId
        if (spaceId.isBlank()) return
        _snapshot.update { current ->
            current.copy(
                spaces = current.spaces.map { space ->
                    if (space.id == spaceId) {
                        val exists = space.categories.any { it.id == created.id }
                        val nextCats = if (exists) {
                            space.categories.map { if (it.id == created.id) created else it }
                        } else {
                            space.categories + created
                        }.sortedBy { it.position }
                        space.copy(categories = nextCats)
                    } else {
                        space
                    }
                },
            )
        }
    }

    private fun handleCategoryUpdated(obj: JsonObject) {
        val catElem = obj["category"] ?: return
        val updatedCat = runCatching { json.decodeFromJsonElement<ChannelCategory>(catElem) }.getOrNull() ?: return
        _snapshot.update { current ->
            current.copy(
                spaces = current.spaces.map { space ->
                    if (space.categories.any { it.id == updatedCat.id }) {
                        space.copy(
                            categories = space.categories
                                .map { if (it.id == updatedCat.id) updatedCat else it }
                                .sortedBy { it.position },
                        )
                    } else {
                        space
                    }
                },
            )
        }
    }

    private fun handleCategoryDeleted(obj: JsonObject) {
        val categoryId = (obj["categoryId"] as? JsonPrimitive)?.contentOrNull ?: return
        val spaceId = (obj["spaceId"] as? JsonPrimitive)?.contentOrNull
        _snapshot.update { current ->
            current.copy(
                spaces = current.spaces.map { space ->
                    if (spaceId == null || space.id == spaceId) {
                        space.copy(
                            categories = space.categories.filterNot { it.id == categoryId },
                            channels = space.channels.map { ch ->
                                if (ch.categoryId == categoryId) ch.copy(categoryId = null) else ch
                            },
                        )
                    } else {
                        space
                    }
                },
            )
        }
    }

    private fun handleChannelCreated(obj: JsonObject) {
        val chElem = obj["channel"] ?: return
        val created = runCatching { json.decodeFromJsonElement<Channel>(chElem) }.getOrNull() ?: return
        val spaceId = (obj["spaceId"] as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotBlank() }
            ?: created.spaceId
        if (spaceId.isBlank()) return
        _snapshot.update { current ->
            current.copy(
                spaces = current.spaces.map { space ->
                    if (space.id == spaceId) {
                        val exists = space.channels.any { it.id == created.id }
                        val nextChannels = if (exists) {
                            space.channels.map { if (it.id == created.id) created else it }
                        } else {
                            space.channels + created
                        }.sortedBy { it.position }
                        space.copy(channels = nextChannels)
                    } else {
                        space
                    }
                },
            )
        }
    }

    private fun handleChannelUpdated(obj: JsonObject) {
        val chElem = obj["channel"] ?: return
        val updatedCh = runCatching { json.decodeFromJsonElement<Channel>(chElem) }.getOrNull() ?: return
        _snapshot.update { current ->
            current.copy(
                spaces = current.spaces.map { space ->
                    if (space.channels.any { it.id == updatedCh.id }) {
                        space.copy(
                            channels = space.channels
                                .map { if (it.id == updatedCh.id) updatedCh else it }
                                .sortedBy { it.position },
                        )
                    } else {
                        space
                    }
                },
            )
        }
    }

    private fun handleChannelDeleted(obj: JsonObject) {
        val channelId = (obj["channelId"] as? JsonPrimitive)?.contentOrNull ?: return
        val spaceId = (obj["spaceId"] as? JsonPrimitive)?.contentOrNull
        _snapshot.update { current ->
            current.copy(
                spaces = current.spaces.map { space ->
                    if (spaceId == null || space.id == spaceId) {
                        space.copy(channels = space.channels.filterNot { it.id == channelId })
                    } else {
                        space
                    }
                },
                voiceStates = current.voiceStates - channelId,
                messagesByChannel = current.messagesByChannel - channelId,
                typingByChannel = current.typingByChannel - channelId,
                channelUnreadCounts = current.channelUnreadCounts - channelId,
                channelMentionCounts = current.channelMentionCounts - channelId,
                unreadMarkerByChannel = current.unreadMarkerByChannel - channelId,
                musicStateByChannel = current.musicStateByChannel - channelId,
            )
        }
    }

    private fun handleChannelLayoutUpdated(obj: JsonObject) {
        val spaceId = (obj["spaceId"] as? JsonPrimitive)?.contentOrNull ?: return
        val channels = obj["channels"]?.let {
            runCatching { json.decodeFromJsonElement<List<Channel>>(it) }.getOrNull()
        }
        val categories = obj["categories"]?.let {
            runCatching { json.decodeFromJsonElement<List<ChannelCategory>>(it) }.getOrNull()
        }
        if (channels == null && categories == null) return
        _snapshot.update { current ->
            current.copy(
                spaces = current.spaces.map { space ->
                    if (space.id == spaceId) {
                        space.copy(
                            channels = channels?.sortedBy { it.position } ?: space.channels,
                            categories = categories?.sortedBy { it.position } ?: space.categories,
                        )
                    } else {
                        space
                    }
                },
            )
        }
    }

    private fun removeSpaceLocal(spaceId: String, errorNotice: String? = null) {
        _snapshot.update { current ->
            val targetSpace = current.spaces.firstOrNull { it.id == spaceId }
            val channelIds = targetSpace?.channels?.map { it.id }?.toSet().orEmpty()
            val prefix = "$spaceId:"
            current.copy(
                spaces = current.spaces.filterNot { it.id == spaceId },
                voiceStates = current.voiceStates - channelIds,
                messagesByChannel = current.messagesByChannel - channelIds,
                typingByChannel = current.typingByChannel - channelIds,
                channelUnreadCounts = current.channelUnreadCounts - channelIds,
                channelMentionCounts = current.channelMentionCounts - channelIds,
                unreadMarkerByChannel = current.unreadMarkerByChannel - channelIds,
                musicStateByChannel = current.musicStateByChannel - channelIds,
                spaceVoiceStates = current.spaceVoiceStates.filterKeys { !it.startsWith(prefix) },
                lastError = errorNotice ?: current.lastError,
            )
        }
    }

    private fun handleMemberJoined(obj: JsonObject) {
        val spaceId = (obj["spaceId"] as? JsonPrimitive)?.contentOrNull ?: return
        val memberElem = obj["member"] ?: return
        val joined = runCatching { json.decodeFromJsonElement<MemberWithUser>(memberElem) }.getOrNull() ?: return
        _snapshot.update { current ->
            current.copy(
                spaces = current.spaces.map { space ->
                    if (space.id == spaceId) {
                        val exists = space.members.any { it.userId == joined.userId }
                        val nextMembers = if (exists) {
                            space.members.map { if (it.userId == joined.userId) joined else it }
                        } else {
                            space.members + joined
                        }
                        space.copy(members = nextMembers)
                    } else {
                        space
                    }
                },
            )
        }
    }

    private fun handleMemberUpdated(obj: JsonObject) {
        val spaceId = (obj["spaceId"] as? JsonPrimitive)?.contentOrNull ?: return
        val memberElem = obj["member"] ?: return
        val updated = runCatching { json.decodeFromJsonElement<MemberWithUser>(memberElem) }.getOrNull() ?: return
        _snapshot.update { current ->
            current.copy(
                spaces = current.spaces.map { space ->
                    if (space.id == spaceId) {
                        val exists = space.members.any { it.userId == updated.userId }
                        val nextMembers = if (exists) {
                            space.members.map { if (it.userId == updated.userId) updated else it }
                        } else {
                            space.members + updated
                        }
                        space.copy(members = nextMembers)
                    } else {
                        space
                    }
                },
            )
        }
    }

    private fun handleMemberLeft(obj: JsonObject) {
        val spaceId = (obj["spaceId"] as? JsonPrimitive)?.contentOrNull ?: return
        val userId = (obj["userId"] as? JsonPrimitive)?.contentOrNull ?: return
        val myId = _snapshot.value.currentUser?.id
        if (myId != null && userId == myId) {
            removeSpaceLocal(spaceId)
            return
        }
        val voiceKey = "$spaceId:$userId"
        _snapshot.update { current ->
            val spaceChannelIds = current.spaces
                .firstOrNull { it.id == spaceId }
                ?.channels
                ?.map { it.id }
                ?.toSet()
                .orEmpty()
            val updatedVoiceStates = current.voiceStates.toMutableMap()
            for (cid in spaceChannelIds) {
                val list = updatedVoiceStates[cid]?.filterNot { it == userId } ?: continue
                if (list.isEmpty()) updatedVoiceStates.remove(cid) else updatedVoiceStates[cid] = list
            }
            current.copy(
                spaces = current.spaces.map { space ->
                    if (space.id == spaceId) {
                        space.copy(members = space.members.filterNot { it.userId == userId })
                    } else {
                        space
                    }
                },
                voiceStates = updatedVoiceStates,
                spaceVoiceStates = current.spaceVoiceStates - voiceKey,
            )
        }
    }

    private fun handleMemberBanned(obj: JsonObject) {
        val spaceId = (obj["spaceId"] as? JsonPrimitive)?.contentOrNull ?: return
        val targetUserId = (obj["userId"] as? JsonPrimitive)?.contentOrNull
        val reason = (obj["reason"] as? JsonPrimitive)?.contentOrNull?.trim()?.ifBlank { null }
        val myId = _snapshot.value.currentUser?.id

        if (targetUserId != null && myId != null && targetUserId != myId) {
            _snapshot.update { current ->
                current.copy(
                    spaces = current.spaces.map { space ->
                        if (space.id == spaceId) {
                            space.copy(members = space.members.filterNot { it.userId == targetUserId })
                        } else {
                            space
                        }
                    },
                )
            }
            return
        }

        val notice = if (reason != null) {
            "Você foi banido deste Grupo ($reason)"
        } else {
            "Você foi banido deste Grupo"
        }
        removeSpaceLocal(spaceId, errorNotice = notice)
    }

    private fun handlePresenceUpdate(obj: JsonObject) {
        val userId = obj["userId"]?.jsonPrimitive?.contentOrNull ?: return
        val status = obj["status"]?.jsonPrimitive?.contentOrNull ?: return
        _snapshot.update { current ->
            val updatedMe = current.currentUser?.let { me ->
                if (me.id == userId) me.copy(status = status) else me
            }
            val updatedSpaces = current.spaces.map { space ->
                space.copy(
                    members = space.members.map { member ->
                        val memberUser = member.user
                        if (member.userId == userId && memberUser != null) {
                            member.copy(user = memberUser.copy(status = status))
                        } else {
                            member
                        }
                    },
                )
            }
            val updatedDms = current.dmChannels.map { dm ->
                if (dm.members.any { it.id == userId }) {
                    dm.copy(
                        members = dm.members.map { m ->
                            if (m.id == userId) m.copy(status = status) else m
                        },
                    )
                } else {
                    dm
                }
            }
            current.copy(
                currentUser = updatedMe,
                spaces = updatedSpaces,
                dmChannels = updatedDms,
                userStatuses = current.userStatuses + (userId to status),
            )
        }
    }

    private fun handleMessageCreate(obj: JsonObject) {
        val msgElem = obj["message"] ?: return
        val msg = runCatching { json.decodeFromJsonElement<Message>(msgElem) }.getOrNull() ?: return
        appendLocalMessage(msg.channelId, msg)

        val snapshotNow = _snapshot.value
        val me = snapshotNow.currentUser
        if (me != null && msg.userId != me.id && !(appInForeground && activeOpenChannelId == msg.channelId)) {
            val content = msg.safeContent
            val parentSpace = snapshotNow.spaces.firstOrNull { sp -> sp.channels.any { it.id == msg.channelId } }
            val parentChannel = parentSpace?.channels?.firstOrNull { it.id == msg.channelId }

            val isDirectMention = content.contains("<@${me.id}>") ||
                content.contains("@${me.username}", ignoreCase = true)
            val isEveryoneOrHere = msg.mentionEveryone ||
                content.contains("@everyone", ignoreCase = true) ||
                content.contains("@here", ignoreCase = true)
            val myRoleIds = parentSpace?.members?.firstOrNull { it.userId == me.id }?.roles?.map { it.id }?.toSet().orEmpty()
            val roleTagsInText = Regex("<@&([^>]+)>").findAll(content).map { it.groupValues[1] }.toSet()
            val isRoleMention = msg.mentionRoleIds.any { it in myRoleIds } ||
                roleTagsInText.any { it in myRoleIds }
            val isMentioned = isDirectMention || isEveryoneOrHere || isRoleMention

            _snapshot.update { cur ->
                val prevUnread = cur.channelUnreadCounts[msg.channelId] ?: 0
                val nextUnread = cur.channelUnreadCounts + (msg.channelId to (prevUnread + 1))
                val nextMentions = if (isMentioned) {
                    val prevM = cur.channelMentionCounts[msg.channelId] ?: 0
                    cur.channelMentionCounts + (msg.channelId to (prevM + 1))
                } else {
                    cur.channelMentionCounts
                }
                cur.copy(
                    channelUnreadCounts = nextUnread,
                    channelMentionCounts = nextMentions,
                )
            }

            val allowedByPolicy = if (parentSpace != null) {
                NotificationPolicyHelper.shouldNotifyMessage(
                    settings = snapshotNow.notificationSettings,
                    spaceId = parentSpace.id,
                    categoryId = parentChannel?.categoryId,
                    channelId = msg.channelId,
                    isDirectMention = isDirectMention,
                    isEveryoneOrHere = isEveryoneOrHere,
                    isRoleMention = isRoleMention,
                )
            } else {
                isMentioned
            }

            if (allowedByPolicy && me.status != "dnd") {
                val channelName = parentChannel?.name?.takeIf { it.isNotBlank() } ?: "canal"
                val authorName = msg.authorLabel.ifBlank { "Alguém" }
                emitOrDeferNotification(
                    channelId = msg.channelId,
                    messageId = msg.id,
                    event = IncomingNotificationEvent(
                        kind = NotificationKind.SPACE_MENTION,
                        targetId = msg.channelId,
                        title = "#$channelName",
                        body = buildMessageNotificationPreview(
                            content = msg.content,
                            hasAttachments = msg.attachments.isNotEmpty(),
                            snapshot = snapshotNow,
                            spaceId = parentSpace?.id,
                        ),
                        senderName = authorName,
                    ),
                )
            }
        }
    }

    private fun handleMessageEdit(obj: JsonObject) {
        val msgElem = obj["message"] ?: return
        val updated = runCatching { json.decodeFromJsonElement<Message>(msgElem) }.getOrNull() ?: return
        _snapshot.update { current ->
            val list = current.messagesByChannel[updated.channelId] ?: return@update current
            current.copy(
                messagesByChannel = current.messagesByChannel + (
                    updated.channelId to list.map { if (it.id == updated.id) updated else it }
                ),
            )
        }
    }

    private fun handleMessageDelete(obj: JsonObject) {
        val channelId = obj["channelId"]?.jsonPrimitive?.contentOrNull ?: return
        val messageId = obj["messageId"]?.jsonPrimitive?.contentOrNull ?: return
        cancelDeferredNotificationIfMessage(channelId, messageId)
        removeLocalMessage(channelId, messageId)
    }

    private fun handleEmbedsResolved(obj: JsonObject) {
        val channelId = (obj["channelId"] as? JsonPrimitive)?.contentOrNull
            ?: (obj["dmChannelId"] as? JsonPrimitive)?.contentOrNull
            ?: return
        val messageId = (obj["messageId"] as? JsonPrimitive)?.contentOrNull
            ?: (obj["dmMessageId"] as? JsonPrimitive)?.contentOrNull
            ?: return
        val embedsElem = obj["embeds"] ?: return
        val embeds = runCatching { json.decodeFromJsonElement<List<MessageEmbed>>(embedsElem) }.getOrNull() ?: return
        _snapshot.update { current ->
            val list = current.messagesByChannel[channelId] ?: return@update current
            current.copy(
                messagesByChannel = current.messagesByChannel + (
                    channelId to list.map { msg ->
                        if (msg.id == messageId) msg.copy(embeds = embeds) else msg
                    }
                ),
            )
        }
    }

    private fun handleReactionAdded(obj: JsonObject) {
        val explicitChannelId = (obj["channelId"] as? JsonPrimitive)?.contentOrNull
        val messageId = (obj["messageId"] as? JsonPrimitive)?.contentOrNull ?: return
        val reactionElem = obj["reaction"]
        val reaction = if (reactionElem != null) {
            runCatching { json.decodeFromJsonElement<MessageReaction>(reactionElem) }.getOrNull()
        } else {
            val userId = (obj["userId"] as? JsonPrimitive)?.contentOrNull ?: return
            val emoji = (obj["emoji"] as? JsonPrimitive)?.contentOrNull ?: return
            MessageReaction(id = "$messageId:$userId:$emoji", messageId = messageId, userId = userId, emoji = emoji)
        } ?: return

        _snapshot.update { current ->
            val channelId = explicitChannelId
                ?: current.messagesByChannel.entries.firstOrNull { (_, msgs) -> msgs.any { it.id == messageId } }?.key
                ?: return@update current
            val list = current.messagesByChannel[channelId] ?: return@update current
            current.copy(
                messagesByChannel = current.messagesByChannel + (
                    channelId to list.map { msg ->
                        if (msg.id == messageId && msg.reactions.none { it.userId == reaction.userId && it.emoji == reaction.emoji }) {
                            msg.copy(reactions = msg.reactions + reaction)
                        } else {
                            msg
                        }
                    }
                ),
            )
        }
    }

    private fun handleReactionRemoved(obj: JsonObject) {
        val explicitChannelId = (obj["channelId"] as? JsonPrimitive)?.contentOrNull
        val messageId = (obj["messageId"] as? JsonPrimitive)?.contentOrNull ?: return
        val userId = (obj["userId"] as? JsonPrimitive)?.contentOrNull ?: return
        val emoji = (obj["emoji"] as? JsonPrimitive)?.contentOrNull ?: return

        _snapshot.update { current ->
            val channelId = explicitChannelId
                ?: current.messagesByChannel.entries.firstOrNull { (_, msgs) -> msgs.any { it.id == messageId } }?.key
                ?: return@update current
            val list = current.messagesByChannel[channelId] ?: return@update current
            current.copy(
                messagesByChannel = current.messagesByChannel + (
                    channelId to list.map { msg ->
                        if (msg.id == messageId) {
                            msg.copy(reactions = msg.reactions.filterNot { it.userId == userId && it.emoji == emoji })
                        } else {
                            msg
                        }
                    }
                ),
            )
        }
    }

    fun addOrUpdateDmChannel(dm: DmChannel) {
        _snapshot.update { cur ->
            val exists = cur.dmChannels.any { it.id == dm.id }
            val updated = if (exists) {
                cur.dmChannels.map { if (it.id == dm.id) dm else it }
            } else {
                listOf(dm) + cur.dmChannels
            }
            cur.copy(dmChannels = updated)
        }
    }

    fun removeDmChannelLocal(dmId: String) {
        _snapshot.update { cur ->
            cur.copy(
                dmChannels = cur.dmChannels.filterNot { it.id == dmId },
                unreadDmCounts = cur.unreadDmCounts - dmId,
                activeDmCallIds = cur.activeDmCallIds - dmId,
            )
        }
    }

    fun updateStreamingLimitsLocal(limits: InstanceStreamingLimits) {
        _snapshot.update { it.copy(streamingLimits = limits) }
    }

    fun upsertPollLocal(poll: PollSummary) {
        if (poll.id.isBlank()) return
        _snapshot.update { current ->
            val existing = current.pollsById[poll.id]
            val merged = if (poll.myOptionIds.isEmpty() && existing != null && existing.myOptionIds.isNotEmpty()) {
                poll.copy(myOptionIds = existing.myOptionIds)
            } else {
                poll
            }
            current.copy(pollsById = trimPollsCache(current.pollsById + (merged.id to merged)))
        }
    }

    private fun handlePollUpdated(obj: JsonObject) {
        val pollElem = obj["poll"] ?: return
        val poll = runCatching { json.decodeFromJsonElement<PollSummary>(pollElem) }.getOrNull() ?: return
        upsertPollLocal(poll)
    }

    private fun handleMusicStateUpdated(obj: JsonObject) {
        val stateObj = runCatching { obj["state"]?.jsonObject }.getOrNull() ?: return
        val channelId = (stateObj["channelId"] as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotBlank() } ?: return
        _snapshot.update { current ->
            current.copy(musicStateByChannel = current.musicStateByChannel + (channelId to stateObj.toString()))
        }
    }

    private fun bumpSocialSyncVersion() {
        _snapshot.update { cur ->
            cur.copy(socialSyncVersion = cur.socialSyncVersion + 1L)
        }
    }

    private fun handleJoinRequestAccepted(obj: JsonObject) {
        val spaceElem = obj["space"]
        val joinedSpace = spaceElem?.let {
            runCatching { json.decodeFromJsonElement<Space>(it) }.getOrNull()
        }
        val reqSpaceId = runCatching {
            (obj["request"]?.jsonObject?.get("spaceId") as? JsonPrimitive)?.contentOrNull
        }.getOrNull()

        _snapshot.update { cur ->
            val nextSpaces = if (joinedSpace != null) {
                val exists = cur.spaces.any { it.id == joinedSpace.id }
                if (exists) {
                    cur.spaces.map { if (it.id == joinedSpace.id) joinedSpace else it }
                } else {
                    cur.spaces + joinedSpace
                }
            } else {
                cur.spaces
            }
            cur.copy(
                spaces = nextSpaces,
                socialSyncVersion = cur.socialSyncVersion + 1L,
            )
        }
        if (joinedSpace == null && !reqSpaceId.isNullOrBlank()) {
            refreshSpaceDetail(reqSpaceId)
        }
    }

    fun refreshSpaceDetail(spaceId: String) {
        val url = activeInstanceUrl ?: return
        val token = activeToken ?: return
        scope.launch {
            runCatching { restClient.getSpaceDetail(url, token, spaceId) }
                .onSuccess { detailed ->
                    _snapshot.update { cur ->
                        val exists = cur.spaces.any { it.id == detailed.id }
                        val updated = if (exists) {
                            cur.spaces.map { if (it.id == detailed.id) detailed else it }
                        } else {
                            cur.spaces + detailed
                        }
                        cur.copy(spaces = updated)
                    }
                }
                .onFailure { err ->
                    if (err is BackspaceApiException && (err.statusCode == 403 || err.statusCode == 404)) {
                        removeSpaceLocal(spaceId)
                    }
                }
        }
    }

    private fun handleDmMessageCreated(obj: JsonObject) {
        val msgElem = obj["message"] ?: return
        val dmMsg = runCatching { json.decodeFromJsonElement<DmMessage>(msgElem) }.getOrNull() ?: return
        appendLocalMessage(dmMsg.dmChannelId, dmMsg.toChannelMessage())

        val snapshotNow = _snapshot.value
        val me = snapshotNow.currentUser
        val myId = me?.id
        if (myId != null && dmMsg.userId != myId && !(appInForeground && activeOpenChannelId == dmMsg.dmChannelId)) {
            _snapshot.update { cur ->
                val prev = cur.unreadDmCounts[dmMsg.dmChannelId] ?: 0
                cur.copy(unreadDmCounts = cur.unreadDmCounts + (dmMsg.dmChannelId to (prev + 1)))
            }
            if (me.status != "dnd") {
                val dmChannel = snapshotNow.dmChannels.firstOrNull { it.id == dmMsg.dmChannelId }
                val authorName = dmMsg.authorLabel.ifBlank { "Alguém" }
                val title = dmChannel?.displayTitle(myId)?.takeIf { it.isNotBlank() }
                    ?: authorName
                emitOrDeferNotification(
                    channelId = dmMsg.dmChannelId,
                    messageId = dmMsg.id,
                    event = IncomingNotificationEvent(
                        kind = NotificationKind.DM_MESSAGE,
                        targetId = dmMsg.dmChannelId,
                        title = title,
                        body = buildMessageNotificationPreview(
                            content = dmMsg.content,
                            hasAttachments = dmMsg.attachments.isNotEmpty(),
                            snapshot = snapshotNow,
                            spaceId = null,
                        ),
                        senderName = authorName,
                    ),
                )
            }
        }
    }

    private fun buildMessageNotificationPreview(
        content: String?,
        hasAttachments: Boolean,
        snapshot: RealtimeSnapshot,
        spaceId: String?,
    ): String {
        val trimmed = content?.trim().orEmpty()
        if (StickerTokenParser.extractImageUrl(trimmed) != null) {
            return "🖼️ Figurinha"
        }
        if (trimmed.isNotBlank()) {
            val userNames = buildMap<String, String> {
                snapshot.currentUser?.let { u ->
                    put(u.id, u.displayName?.takeIf { it.isNotBlank() } ?: u.username)
                }
                snapshot.dmChannels.forEach { dm ->
                    dm.members.forEach { u ->
                        put(u.id, u.displayName?.takeIf { it.isNotBlank() } ?: u.username)
                    }
                }
                snapshot.spaces.forEach { sp ->
                    sp.members.forEach { m ->
                        put(m.userId, m.label)
                    }
                }
                snapshot.messagesByChannel.values.forEach { list ->
                    list.forEach { m ->
                        val lbl = m.authorLabel
                        if (lbl.isNotBlank() && !containsKey(m.userId)) put(m.userId, lbl)
                    }
                }
            }
            val roleNames = buildMap<String, String> {
                val targetSpaces = if (spaceId != null) {
                    snapshot.spaces.filter { it.id == spaceId } + snapshot.spaces.filter { it.id != spaceId }
                } else {
                    snapshot.spaces
                }
                targetSpaces.forEach { sp ->
                    sp.roles.forEach { r ->
                        if (!containsKey(r.id)) put(r.id, r.name)
                    }
                }
            }
            val resolved = MentionFormatter.resolvePlainText(trimmed, userNames, roleNames)
            return if (resolved.length > 140) resolved.take(137) + "..." else resolved
        }
        if (hasAttachments) {
            return "📎 Anexo"
        }
        return "Nova mensagem"
    }

    private fun handleDmMessageUpdated(obj: JsonObject) {
        val msgElem = obj["message"] ?: return
        val dmMsg = runCatching { json.decodeFromJsonElement<DmMessage>(msgElem) }.getOrNull() ?: return
        updateLocalMessage(dmMsg.dmChannelId, dmMsg.toChannelMessage())
        _snapshot.update { cur ->
            cur.copy(
                dmChannels = cur.dmChannels.map { dm ->
                    val lastMsg = dm.lastMessage
                    if (dm.id == dmMsg.dmChannelId && lastMsg != null && lastMsg.id == dmMsg.id) {
                        dm.copy(lastMessage = dmMsg)
                    } else {
                        dm
                    }
                },
            )
        }
    }

    private fun handleDmMessageDeleted(obj: JsonObject) {
        val dmId = (obj["dmChannelId"] as? JsonPrimitive)?.contentOrNull ?: return
        val msgId = (obj["messageId"] as? JsonPrimitive)?.contentOrNull ?: return
        cancelDeferredNotificationIfMessage(dmId, msgId)
        removeLocalMessage(dmId, msgId)
    }

    private fun handleDmChannelCreated(obj: JsonObject) {
        val dmElem = obj["dmChannel"] ?: obj["channel"] ?: return
        val dm = runCatching { json.decodeFromJsonElement<DmChannel>(dmElem) }.getOrNull() ?: return
        addOrUpdateDmChannel(dm)
    }

    private fun handleDmChannelUpdated(obj: JsonObject) {
        val dmElem = obj["dmChannel"] ?: obj["channel"]
        if (dmElem != null) {
            val dm = runCatching { json.decodeFromJsonElement<DmChannel>(dmElem) }.getOrNull()
            if (dm != null) {
                addOrUpdateDmChannel(dm)
                return
            }
        }
        val dmChannelId = (obj["dmChannelId"] as? JsonPrimitive)?.contentOrNull ?: return
        val hasName = obj.containsKey("name")
        val hasIcon = obj.containsKey("icon")
        val nextName = (obj["name"] as? JsonPrimitive)?.contentOrNull
        val nextIcon = (obj["icon"] as? JsonPrimitive)?.contentOrNull
        _snapshot.update { cur ->
            cur.copy(
                dmChannels = cur.dmChannels.map { dm ->
                    if (dm.id == dmChannelId) {
                        dm.copy(
                            name = if (hasName) nextName else dm.name,
                            icon = if (hasIcon) nextIcon else dm.icon,
                        )
                    } else {
                        dm
                    }
                },
            )
        }
    }

    private fun handleDmMemberAdded(obj: JsonObject) {
        val dmChannelId = (obj["dmChannelId"] as? JsonPrimitive)?.contentOrNull ?: return
        val userElem = obj["user"] ?: return
        val addedUser = runCatching { json.decodeFromJsonElement<User>(userElem) }.getOrNull() ?: return
        _snapshot.update { cur ->
            cur.copy(
                dmChannels = cur.dmChannels.map { dm ->
                    if (dm.id == dmChannelId) {
                        val exists = dm.members.any { it.id == addedUser.id }
                        val nextMembers = if (exists) {
                            dm.members.map { if (it.id == addedUser.id) addedUser else it }
                        } else {
                            dm.members + addedUser
                        }
                        dm.copy(members = nextMembers)
                    } else {
                        dm
                    }
                },
            )
        }
    }

    private fun handleDmMemberRemoved(obj: JsonObject) {
        val dmChannelId = (obj["dmChannelId"] as? JsonPrimitive)?.contentOrNull ?: return
        val userId = (obj["userId"] as? JsonPrimitive)?.contentOrNull ?: return
        val myId = _snapshot.value.currentUser?.id
        if (myId != null && userId == myId) {
            removeDmChannelLocal(dmChannelId)
            return
        }
        _snapshot.update { cur ->
            cur.copy(
                dmChannels = cur.dmChannels.map { dm ->
                    if (dm.id == dmChannelId) {
                        dm.copy(members = dm.members.filterNot { it.id == userId })
                    } else {
                        dm
                    }
                },
            )
        }
    }

    private fun handleDmOwnerUpdated(obj: JsonObject) {
        val dmChannelId = (obj["dmChannelId"] as? JsonPrimitive)?.contentOrNull ?: return
        val newOwnerId = (obj["newOwnerId"] as? JsonPrimitive)?.contentOrNull ?: return
        _snapshot.update { cur ->
            cur.copy(
                dmChannels = cur.dmChannels.map { dm ->
                    if (dm.id == dmChannelId) dm.copy(ownerId = newOwnerId) else dm
                },
            )
        }
    }

    private fun handleDmCallUndeliverable(obj: JsonObject) {
        val dmChannelId = (obj["dmChannelId"] as? JsonPrimitive)?.contentOrNull
        val terminal = (obj["terminal"] as? JsonPrimitive)?.booleanOrNull ?: false
        val firstReason = runCatching {
            obj["failures"]?.jsonArray?.firstOrNull()?.jsonObject?.get("reason")?.jsonPrimitive?.contentOrNull
        }.getOrNull()
        val errorText = if (!firstReason.isNullOrBlank()) {
            "Chamada não entregue ($firstReason)"
        } else {
            "Chamada não entregue"
        }
        _snapshot.update { cur ->
            val currentIncoming = cur.incomingCall
            val nextIncoming = if (
                terminal &&
                currentIncoming != null &&
                (dmChannelId == null || currentIncoming.dmChannelId == dmChannelId)
            ) {
                null
            } else {
                currentIncoming
            }
            cur.copy(
                incomingCall = nextIncoming,
                activeDmCallIds = if (terminal && !dmChannelId.isNullOrBlank()) {
                    cur.activeDmCallIds - dmChannelId
                } else {
                    cur.activeDmCallIds
                },
                lastError = errorText,
            )
        }
    }

    private fun handleTypingStart(obj: JsonObject) {
        val channelId = (obj["channelId"] as? JsonPrimitive)?.contentOrNull ?: return
        val username = (obj["username"] as? JsonPrimitive)?.contentOrNull
            ?: (obj["userId"] as? JsonPrimitive)?.contentOrNull
            ?: return
        val myId = _snapshot.value.currentUser?.id
        val myName = _snapshot.value.currentUser?.username
        if (username == myId || username == myName) return

        _snapshot.update { cur ->
            val currentSet = cur.typingByChannel[channelId].orEmpty()
            cur.copy(typingByChannel = cur.typingByChannel + (channelId to (currentSet + username)))
        }
        scope.launch {
            delay(5_000L)
            _snapshot.update { cur ->
                val currentSet = cur.typingByChannel[channelId].orEmpty() - username
                cur.copy(typingByChannel = cur.typingByChannel + (channelId to currentSet))
            }
        }
    }

    private fun handleDmTyping(obj: JsonObject) {
        val dmChannelId = (obj["dmChannelId"] as? JsonPrimitive)?.contentOrNull ?: return
        val userId = (obj["userId"] as? JsonPrimitive)?.contentOrNull
        val label = (obj["username"] as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotBlank() }
            ?: userId
            ?: return
        val myId = _snapshot.value.currentUser?.id
        val myName = _snapshot.value.currentUser?.username
        if ((userId != null && userId == myId) || label == myId || label == myName) return

        if (!userId.isNullOrBlank()) {
            dmTypingLabelByKey["$dmChannelId:$userId"] = label
        }

        _snapshot.update { cur ->
            val currentSet = cur.typingByChannel[dmChannelId].orEmpty()
            cur.copy(typingByChannel = cur.typingByChannel + (dmChannelId to (currentSet + label)))
        }
        scope.launch {
            delay(5_000L)
            _snapshot.update { cur ->
                val currentSet = cur.typingByChannel[dmChannelId].orEmpty() - label
                val nextMap = if (currentSet.isEmpty()) {
                    cur.typingByChannel - dmChannelId
                } else {
                    cur.typingByChannel + (dmChannelId to currentSet)
                }
                cur.copy(typingByChannel = nextMap)
            }
        }
    }

    private fun handleDmTypingStop(obj: JsonObject) {
        val dmChannelId = (obj["dmChannelId"] as? JsonPrimitive)?.contentOrNull ?: return
        val userId = (obj["userId"] as? JsonPrimitive)?.contentOrNull ?: return
        val cachedLabel = dmTypingLabelByKey.remove("$dmChannelId:$userId")
        val member = _snapshot.value.dmChannels
            .firstOrNull { it.id == dmChannelId }
            ?.members
            ?.firstOrNull { it.id == userId }
        val toRemove = buildSet {
            add(userId)
            if (!cachedLabel.isNullOrBlank()) add(cachedLabel)
            if (member != null) {
                add(member.username)
                add(member.label)
            }
        }
        _snapshot.update { cur ->
            val currentSet = cur.typingByChannel[dmChannelId].orEmpty() - toRemove
            val nextMap = if (currentSet.isEmpty()) {
                cur.typingByChannel - dmChannelId
            } else {
                cur.typingByChannel + (dmChannelId to currentSet)
            }
            cur.copy(typingByChannel = nextMap)
        }
    }

    private fun handleUserUpdated(obj: JsonObject) {
        val userElem = obj["user"] ?: return
        val updatedUser = runCatching { json.decodeFromJsonElement<User>(userElem) }.getOrNull() ?: return
        _snapshot.update { current ->
            val currentMe = current.currentUser
            val updatedMe = if (currentMe != null && currentMe.id == updatedUser.id) updatedUser else currentMe
            val updatedSpaces = current.spaces.map { space ->
                if (space.members.any { it.userId == updatedUser.id }) {
                    space.copy(
                        members = space.members.map { member ->
                            if (member.userId == updatedUser.id) member.copy(user = updatedUser) else member
                        },
                    )
                } else {
                    space
                }
            }
            val updatedDms = current.dmChannels.map { dm ->
                if (dm.members.any { it.id == updatedUser.id }) {
                    dm.copy(
                        members = dm.members.map { member ->
                            if (member.id == updatedUser.id) updatedUser else member
                        },
                    )
                } else {
                    dm
                }
            }
            current.copy(
                currentUser = updatedMe,
                spaces = updatedSpaces,
                dmChannels = updatedDms,
            )
        }
    }
}
