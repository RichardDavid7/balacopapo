package com.backspace.android

import android.Manifest
import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.content.ContextCompat
import com.backspace.core.network.IncomingNotificationEvent
import com.backspace.core.network.NotificationKind
import java.util.concurrent.ConcurrentHashMap

class BalacopapoNotificationManager(
    private val context: Context,
) {
    private data class MessageLine(
        val sender: String,
        val text: String,
        val timestampMs: Long,
    )

    private data class ConversationBucket(
        val kind: NotificationKind,
        val targetId: String,
        val title: String,
        val messages: List<MessageLine>,
    )

    private val brandLargeIcon: Bitmap? by lazy {
        runCatching {
            val drawable = ContextCompat.getDrawable(context, R.mipmap.ic_launcher_round) ?: return@runCatching null
            val sizePx = (48f * context.resources.displayMetrics.density).toInt().coerceIn(64, 192)
            val bitmap = Bitmap.createBitmap(sizePx, sizePx, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(bitmap)
            drawable.setBounds(0, 0, sizePx, sizePx)
            drawable.draw(canvas)
            bitmap
        }.getOrNull()
    }

    init {
        ensureChannels()
    }

    fun ensureChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return

        val dmChannel = NotificationChannel(
            CHANNEL_DM_MESSAGES,
            "Mensagens Diretas",
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = "Notificações de mensagens diretas e Grupos Diretos"
        }

        val mentionsChannel = NotificationChannel(
            CHANNEL_MENTIONS,
            "Menções em Grupos",
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = "Notificações quando você é mencionado em um Grupo"
        }

        val callsChannel = NotificationChannel(
            CHANNEL_INCOMING_CALLS,
            "Chamadas Recebidas",
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = "Alertas de chamadas de voz recebidas"
        }

        manager.createNotificationChannels(listOf(dmChannel, mentionsChannel, callsChannel))
    }

    @SuppressLint("MissingPermission")
    fun showNotification(event: IncomingNotificationEvent) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS,
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) return
        }

        ensureChannels()

        if (event.kind == NotificationKind.INCOMING_CALL) {
            showIncomingCallNotification(event)
            return
        }

        val channelId = when (event.kind) {
            NotificationKind.DM_MESSAGE -> CHANNEL_DM_MESSAGES
            NotificationKind.SPACE_MENTION -> CHANNEL_MENTIONS
            NotificationKind.INCOMING_CALL -> CHANNEL_INCOMING_CALLS
        }
        val deepLinkUri = when (event.kind) {
            NotificationKind.DM_MESSAGE ->
                "balacopapo://open/dm/${Uri.encode(event.targetId)}/${Uri.encode(event.title)}"
            NotificationKind.SPACE_MENTION ->
                "balacopapo://open/channel/${Uri.encode(event.targetId)}/${Uri.encode(event.title)}"
            NotificationKind.INCOMING_CALL -> "balacopapo://open/call"
        }

        val bucketKey = "${event.kind.name}:${event.targetId}"
        val now = event.timestampMs.takeIf { it > 0L } ?: System.currentTimeMillis()
        val senderLabel = event.senderName?.takeIf { it.isNotBlank() } ?: event.title
        val newLine = MessageLine(
            sender = senderLabel,
            text = event.body,
            timestampMs = now,
        )

        val bucket = conversationBuckets.compute(bucketKey) { _, existing ->
            val cutoff = now - HISTORY_TTL_MS
            val kept = existing?.messages
                .orEmpty()
                .filter { it.timestampMs >= cutoff }
            ConversationBucket(
                kind = event.kind,
                targetId = event.targetId,
                title = event.title,
                messages = (kept + newLine).takeLast(MAX_HISTORY_PER_CONVERSATION),
            )
        } ?: return

        val notificationId = conversationNotificationId(event.kind, event.targetId)
        val intent = Intent(context, MainActivity::class.java).apply {
            action = Intent.ACTION_VIEW
            data = Uri.parse(deepLinkUri)
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }

        val pendingIntent = PendingIntent.getActivity(
            context,
            notificationId,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val selfPerson = Person.Builder().setName("Você").build()
        val messagingStyle = NotificationCompat.MessagingStyle(selfPerson)
            .setConversationTitle(bucket.title)
            .setGroupConversation(event.kind == NotificationKind.SPACE_MENTION || bucket.title.contains(","))

        for (line in bucket.messages) {
            val senderPerson = Person.Builder().setName(line.sender).build()
            messagingStyle.addMessage(line.text, line.timestampMs, senderPerson)
        }

        val largeIcon = brandLargeIcon
        val builder = NotificationCompat.Builder(context, channelId)
            .setSmallIcon(R.drawable.ic_stat_balacopapo)
            .setColor(0xFF6366F1.toInt())
            .apply {
                if (largeIcon != null) {
                    setLargeIcon(largeIcon)
                }
            }
            .setContentTitle(bucket.title)
            .setContentText(event.body)
            .setStyle(messagingStyle)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setGroup(GROUP_KEY_MESSAGES)
            .setAutoCancel(true)
            .setWhen(now)
            .setShowWhen(true)
            .setNumber(bucket.messages.size)
            .setContentIntent(pendingIntent)

        val nm = NotificationManagerCompat.from(context)
        runCatching {
            nm.notify(notificationId, builder.build())
            updateGroupSummary(nm, channelId)
        }
    }

    @SuppressLint("MissingPermission")
    private fun showIncomingCallNotification(event: IncomingNotificationEvent) {
        val intent = Intent(context, MainActivity::class.java).apply {
            action = Intent.ACTION_VIEW
            data = Uri.parse("balacopapo://open/call")
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pendingIntent = PendingIntent.getActivity(
            context,
            INCOMING_CALL_NOTIFICATION_ID,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val largeIcon = brandLargeIcon
        val notification = NotificationCompat.Builder(context, CHANNEL_INCOMING_CALLS)
            .setSmallIcon(R.drawable.ic_stat_balacopapo)
            .setColor(0xFF6366F1.toInt())
            .apply { if (largeIcon != null) setLargeIcon(largeIcon) }
            .setContentTitle(event.title)
            .setContentText(event.body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(event.body))
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setFullScreenIntent(pendingIntent, true)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)
            .build()

        runCatching {
            NotificationManagerCompat.from(context).notify(INCOMING_CALL_NOTIFICATION_ID, notification)
        }
    }

    @SuppressLint("MissingPermission")
    private fun updateGroupSummary(nm: NotificationManagerCompat, channelId: String) {
        val activeBuckets = conversationBuckets.values.toList()
        if (activeBuckets.size < 2) return

        val totalMessages = activeBuckets.sumOf { it.messages.size }
        val inbox = NotificationCompat.InboxStyle()
            .setBigContentTitle("$totalMessages novas mensagens em ${activeBuckets.size} conversas")
        for (b in activeBuckets.take(5)) {
            val last = b.messages.lastOrNull() ?: continue
            inbox.addLine("${b.title}: ${last.text}")
        }

        val openAppIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val summaryPending = PendingIntent.getActivity(
            context,
            SUMMARY_NOTIFICATION_ID,
            openAppIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val summary = NotificationCompat.Builder(context, channelId)
            .setSmallIcon(R.drawable.ic_stat_balacopapo)
            .setColor(0xFF6366F1.toInt())
            .setContentTitle("Balacopapo")
            .setContentText("$totalMessages novas mensagens em ${activeBuckets.size} conversas")
            .setStyle(inbox)
            .setGroup(GROUP_KEY_MESSAGES)
            .setGroupSummary(true)
            .setAutoCancel(true)
            .setSilent(true)
            .setContentIntent(summaryPending)
            .build()

        runCatching {
            nm.notify(SUMMARY_NOTIFICATION_ID, summary)
        }
    }

    fun clearConversation(targetId: String) {
        val nm = NotificationManagerCompat.from(context)
        for (kind in listOf(NotificationKind.DM_MESSAGE, NotificationKind.SPACE_MENTION)) {
            val key = "${kind.name}:$targetId"
            if (conversationBuckets.remove(key) != null) {
                runCatching { nm.cancel(conversationNotificationId(kind, targetId)) }
            }
        }
        if (conversationBuckets.size < 2) {
            runCatching { nm.cancel(SUMMARY_NOTIFICATION_ID) }
        }
    }

    fun cancelIncomingCallNotification() {
        runCatching {
            NotificationManagerCompat.from(context).cancel(INCOMING_CALL_NOTIFICATION_ID)
        }
    }

    companion object {
        const val CHANNEL_DM_MESSAGES = "balacopapo_dm_messages"
        const val CHANNEL_MENTIONS = "balacopapo_mentions"
        const val CHANNEL_INCOMING_CALLS = "balacopapo_incoming_calls"
        private const val GROUP_KEY_MESSAGES = "com.balacopapo.android.GROUP_MESSAGES"
        private const val SUMMARY_NOTIFICATION_ID = 9000
        private const val INCOMING_CALL_NOTIFICATION_ID = 9001
        private const val MAX_HISTORY_PER_CONVERSATION = 12
        private const val HISTORY_TTL_MS = 24L * 60L * 60L * 1000L

        private val conversationBuckets = ConcurrentHashMap<String, ConversationBucket>()

        private fun conversationNotificationId(kind: NotificationKind, targetId: String): Int {
            val hash = ("${kind.name}:$targetId".hashCode() and 0x7FFFFFFF) % 7000
            return 1000 + hash
        }
    }
}
