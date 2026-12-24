package com.backspace.android

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import com.backspace.core.network.WsConnectionState
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

class BalacopapoBackgroundService : Service() {
    private val serviceScope = CoroutineScope(
        SupervisorJob() + Dispatchers.IO + CoroutineExceptionHandler { _, _ -> },
    )
    private lateinit var notificationManager: BalacopapoNotificationManager
    private var notificationsJob: Job? = null
    private var clearNotificationsJob: Job? = null

    override fun onCreate() {
        super.onCreate()
        ensureNotificationChannel()
        notificationManager = BalacopapoNotificationManager(applicationContext)

        val container = (application as BackspaceApplication).container
        runCatching { ensureWebSocketConnected(container) }

        notificationsJob?.cancel()
        notificationsJob = serviceScope.launch {
            container.wsClient.notifications.collect { event ->
                runCatching { notificationManager.showNotification(event) }
            }
        }
        clearNotificationsJob?.cancel()
        clearNotificationsJob = serviceScope.launch {
            container.wsClient.clearedNotificationChannels.collect { channelId ->
                runCatching { notificationManager.clearConversation(channelId) }
            }
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // Se o sistema reiniciou o serviço em segundo plano sem Intent explícito, encerra limpo
        // em vez de tentar startForeground() em background (evita loop de ForegroundServiceStartNotAllowedException).
        if (intent == null) {
            stopSelf(startId)
            return START_NOT_STICKY
        }

        ensureNotificationChannel()
        val notification = buildSilentNotification()
        val startedForeground = runCatching {
            when {
                // Android 14/15+: remoteMessaging não tem o timeout fatal de 6h do dataSync
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE -> {
                    startForeground(
                        NOTIFICATION_ID,
                        notification,
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING,
                    )
                }
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q -> {
                    startForeground(
                        NOTIFICATION_ID,
                        notification,
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC,
                    )
                }
                else -> {
                    startForeground(NOTIFICATION_ID, notification)
                }
            }
            true
        }.getOrDefault(false)

        if (!startedForeground) {
            stopSelf(startId)
            return START_NOT_STICKY
        }

        val container = (application as BackspaceApplication).container
        runCatching { ensureWebSocketConnected(container) }

        return START_NOT_STICKY
    }

    override fun onTimeout(startId: Int) {
        runCatching { stopForeground(STOP_FOREGROUND_REMOVE) }
        stopSelf(startId)
    }

    override fun onTimeout(startId: Int, fgsType: Int) {
        runCatching { stopForeground(STOP_FOREGROUND_REMOVE) }
        stopSelf(startId)
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        notificationsJob?.cancel()
        notificationsJob = null
        clearNotificationsJob?.cancel()
        clearNotificationsJob = null
        serviceScope.cancel()
        super.onDestroy()
    }

    private fun ensureWebSocketConnected(container: AppContainer) {
        val session = container.sessionStorage.load() ?: return
        val connState = container.wsClient.snapshot.value.connectionState
        if (connState == WsConnectionState.DISCONNECTED) {
            container.wsClient.connect(session.instanceUrl, session.token)
        }
    }

    private fun ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        if (manager.getNotificationChannel(NOTIFICATION_CHANNEL_ID) != null) return

        val channel = NotificationChannel(
            NOTIFICATION_CHANNEL_ID,
            "Balacopapo em Segundo Plano",
            NotificationManager.IMPORTANCE_MIN,
        ).apply {
            description = "Mantém a conexão ativa para mensagens e chamadas"
            setShowBadge(false)
            enableLights(false)
            enableVibration(false)
            setSound(null, null)
        }
        manager.createNotificationChannel(channel)
    }

    private fun buildSilentNotification(): Notification {
        val openAppIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val contentPendingIntent = PendingIntent.getActivity(
            this,
            NOTIFICATION_ID,
            openAppIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        return NotificationCompat.Builder(this, NOTIFICATION_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_balacopapo)
            .setColor(0xFF2DD4BF.toInt())
            .setContentTitle("Balacopapo")
            .setContentText("Conectado para mensagens e chamadas")
            .setOngoing(true)
            .setSilent(true)
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setContentIntent(contentPendingIntent)
            .build()
    }

    companion object {
        const val NOTIFICATION_CHANNEL_ID = "balacopapo_bg_sync"
        const val NOTIFICATION_ID = 4202

        fun start(context: Context) {
            val intent = Intent(context, BalacopapoBackgroundService::class.java)
            runCatching {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(intent)
                } else {
                    context.startService(intent)
                }
            }
        }

        fun stop(context: Context) {
            runCatching {
                context.stopService(Intent(context, BalacopapoBackgroundService::class.java))
            }
        }
    }
}
