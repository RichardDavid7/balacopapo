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
import androidx.core.content.ContextCompat
import com.backspace.core.network.IncomingNotificationEvent
import com.backspace.core.network.NotificationKind
import java.util.concurrent.atomic.AtomicInteger

class BalacopapoNotificationManager(
    private val context: Context,
) {
    private val nextNotificationId = AtomicInteger(1000)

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

        val channelId: String
        val deepLinkUri: String
        val category: String
        val notificationId: Int

        when (event.kind) {
            NotificationKind.DM_MESSAGE -> {
                channelId = CHANNEL_DM_MESSAGES
                deepLinkUri = "balacopapo://open/dm/${Uri.encode(event.targetId)}/${Uri.encode(event.title)}"
                category = NotificationCompat.CATEGORY_MESSAGE
                notificationId = nextNotificationId.incrementAndGet()
            }
            NotificationKind.SPACE_MENTION -> {
                channelId = CHANNEL_MENTIONS
                deepLinkUri = "balacopapo://open/channel/${Uri.encode(event.targetId)}/${Uri.encode(event.title)}"
                category = NotificationCompat.CATEGORY_MESSAGE
                notificationId = nextNotificationId.incrementAndGet()
            }
            NotificationKind.INCOMING_CALL -> {
                channelId = CHANNEL_INCOMING_CALLS
                deepLinkUri = "balacopapo://open/call"
                category = NotificationCompat.CATEGORY_CALL
                notificationId = INCOMING_CALL_NOTIFICATION_ID
            }
        }

        val intent = Intent(context, MainActivity::class.java).apply {
            action = Intent.ACTION_VIEW
            data = Uri.parse(deepLinkUri)
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }

        val requestCode = "${event.kind.name}:${event.targetId}".hashCode()
        val pendingIntent = PendingIntent.getActivity(
            context,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val largeIcon = brandLargeIcon

        val builder = NotificationCompat.Builder(context, channelId)
            .setSmallIcon(R.drawable.ic_stat_balacopapo)
            .setColor(0xFF6366F1.toInt())
            .apply {
                if (largeIcon != null) {
                    setLargeIcon(largeIcon)
                }
            }
            .setContentTitle(event.title)
            .setContentText(event.body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(event.body))
            .setCategory(category)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)

        if (event.kind == NotificationKind.INCOMING_CALL) {
            builder
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setFullScreenIntent(pendingIntent, true)
        }

        val notification = builder.build()

        runCatching {
            NotificationManagerCompat.from(context).notify(notificationId, notification)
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
        private const val INCOMING_CALL_NOTIFICATION_ID = 9001
    }
}
