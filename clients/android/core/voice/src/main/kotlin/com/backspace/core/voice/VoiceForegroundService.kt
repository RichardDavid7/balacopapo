package com.backspace.core.voice

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.net.Uri
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

object VoiceServiceActions {
    const val ACTION_START = "com.backspace.voice.ACTION_START"
    const val ACTION_UPDATE = "com.backspace.voice.ACTION_UPDATE"
    const val ACTION_TOGGLE_MUTE = "com.backspace.voice.ACTION_TOGGLE_MUTE"
    const val ACTION_TOGGLE_DEAFEN = "com.backspace.voice.ACTION_TOGGLE_DEAFEN"
    const val ACTION_DISCONNECT = "com.backspace.voice.ACTION_DISCONNECT"

    const val EXTRA_CHANNEL_NAME = "extra_channel_name"
    const val EXTRA_SPACE_NAME = "extra_space_name"
    const val EXTRA_IS_MUTED = "extra_is_muted"
    const val EXTRA_IS_DEAFENED = "extra_is_deafened"
    const val EXTRA_IS_SCREEN_SHARING = "extra_is_screen_sharing"
    const val EXTRA_BITRATE_KBPS = "extra_bitrate_kbps"
}

/**
 * Callback bridge para permitir que os botões da notificação controlem o BackspaceVoiceEngine
 * sem criar acoplamento circular com `:app`.
 */
object VoiceServiceControllerBridge {
    @Volatile var onToggleMute: (() -> Unit)? = null
    @Volatile var onToggleDeafen: (() -> Unit)? = null
    @Volatile var onDisconnect: (() -> Unit)? = null
}

/**
 * ForegroundService estilo Mumble/Mumla: mantém o áudio LiveKit ativo em background
 * (tela apagada ou jogos) com ações rápidas na notificação.
 */
class VoiceForegroundService : Service() {

    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null

    override fun onCreate() {
        super.onCreate()
        ensureNotificationChannel()
    }

    private fun acquireCallLocks() {
        runCatching {
            if (wakeLock?.isHeld != true) {
                val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
                wakeLock = pm?.newWakeLock(
                    PowerManager.PARTIAL_WAKE_LOCK,
                    "balacopapo:voice-call-wakelock",
                )?.apply {
                    setReferenceCounted(false)
                    // 12h safety timeout; released explicitly on disconnect/destroy
                    acquire(12L * 60L * 60L * 1000L)
                }
            }
        }
        runCatching {
            if (wifiLock?.isHeld != true) {
                val wm = applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
                val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                } else {
                    @Suppress("DEPRECATION")
                    WifiManager.WIFI_MODE_FULL_HIGH_PERF
                }
                wifiLock = wm?.createWifiLock(mode, "balacopapo:voice-call-wifilock")?.apply {
                    setReferenceCounted(false)
                    acquire()
                }
            }
        }
    }

    private fun releaseCallLocks() {
        runCatching {
            if (wakeLock?.isHeld == true) wakeLock?.release()
        }
        wakeLock = null
        runCatching {
            if (wifiLock?.isHeld == true) wifiLock?.release()
        }
        wifiLock = null
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent == null) {
            stopSelf(startId)
            return START_NOT_STICKY
        }

        when (intent.action) {
            VoiceServiceActions.ACTION_TOGGLE_MUTE -> {
                runCatching { VoiceServiceControllerBridge.onToggleMute?.invoke() }
                return START_NOT_STICKY
            }
            VoiceServiceActions.ACTION_TOGGLE_DEAFEN -> {
                runCatching { VoiceServiceControllerBridge.onToggleDeafen?.invoke() }
                return START_NOT_STICKY
            }
            VoiceServiceActions.ACTION_DISCONNECT -> {
                releaseCallLocks()
                runCatching { VoiceServiceControllerBridge.onDisconnect?.invoke() }
                stopSelf(startId)
                return START_NOT_STICKY
            }
        }

        val channelName = intent.getStringExtra(VoiceServiceActions.EXTRA_CHANNEL_NAME) ?: "Voz"
        val spaceName = intent.getStringExtra(VoiceServiceActions.EXTRA_SPACE_NAME) ?: "Balacopapo"
        val isMuted = intent.getBooleanExtra(VoiceServiceActions.EXTRA_IS_MUTED, false)
        val isDeafened = intent.getBooleanExtra(VoiceServiceActions.EXTRA_IS_DEAFENED, false)
        val isScreenSharing = intent.getBooleanExtra(VoiceServiceActions.EXTRA_IS_SCREEN_SHARING, false)
        val bitrateKbps = intent.getIntExtra(VoiceServiceActions.EXTRA_BITRATE_KBPS, 64)

        val notification = buildNotification(
            spaceName = spaceName,
            channelName = channelName,
            isMuted = isMuted,
            isDeafened = isDeafened,
            bitrateKbps = bitrateKbps,
        )

        val startedForeground = runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val hasMicPerm = ContextCompat.checkSelfPermission(
                    this,
                    Manifest.permission.RECORD_AUDIO,
                ) == PackageManager.PERMISSION_GRANTED
                var serviceTypes = ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                if (hasMicPerm) {
                    serviceTypes = serviceTypes or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
                }
                if (isScreenSharing && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    serviceTypes = serviceTypes or ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
                }
                startForeground(NOTIFICATION_ID, notification, serviceTypes)
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
            true
        }.getOrDefault(false)

        if (!startedForeground) {
            releaseCallLocks()
            stopSelf(startId)
            return START_NOT_STICKY
        }

        acquireCallLocks()
        return START_NOT_STICKY
    }

    override fun onTimeout(startId: Int) {
        releaseCallLocks()
        runCatching { stopForeground(STOP_FOREGROUND_REMOVE) }
        stopSelf(startId)
    }

    override fun onTimeout(startId: Int, fgsType: Int) {
        releaseCallLocks()
        runCatching { stopForeground(STOP_FOREGROUND_REMOVE) }
        stopSelf(startId)
    }

    override fun onDestroy() {
        releaseCallLocks()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onTaskRemoved(rootIntent: Intent?) {
        super.onTaskRemoved(rootIntent)
        // Se o usuário deslizar o app para fechar, encerra a call limpa e notifica o servidor
        VoiceServiceControllerBridge.onDisconnect?.invoke()
        stopSelf()
    }

    private fun ensureNotificationChannel() {
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val existing = manager.getNotificationChannel(NOTIFICATION_CHANNEL_ID)
        if (existing == null) {
            val channel = NotificationChannel(
                NOTIFICATION_CHANNEL_ID,
                "Balacopapo Voz",
                NotificationManager.IMPORTANCE_LOW,
            ).apply {
                description = "Conexão ativa de canal de voz"
                setShowBadge(false)
            }
            manager.createNotificationChannel(channel)
        }
    }

    private fun buildNotification(
        spaceName: String,
        channelName: String,
        isMuted: Boolean,
        isDeafened: Boolean,
        bitrateKbps: Int,
    ): Notification {
        val muteIntent = servicePendingIntent(VoiceServiceActions.ACTION_TOGGLE_MUTE, 101)
        val deafenIntent = servicePendingIntent(VoiceServiceActions.ACTION_TOGGLE_DEAFEN, 102)
        val leaveIntent = servicePendingIntent(VoiceServiceActions.ACTION_DISCONNECT, 103)
        val openCallIntent = packageManager.getLaunchIntentForPackage(packageName)?.apply {
            action = Intent.ACTION_VIEW
            data = Uri.parse("balacopapo://open/voice")
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val contentPendingIntent = openCallIntent?.let {
            PendingIntent.getActivity(
                this,
                100,
                it,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
        }

        val statusSummary = buildString {
            append("$spaceName · Opus ${bitrateKbps} kbps")
            if (isDeafened) append(" · Ensurdecido")
            else if (isMuted) append(" · Mudo")
        }

        val builder = NotificationCompat.Builder(this, NOTIFICATION_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_voice_wave)
            .setColor(0xFF2DD4BF.toInt())
            .setContentTitle(channelName)
            .setContentText(statusSummary)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .addAction(
                0,
                if (isMuted) "Ativar mic" else "Mudo",
                muteIntent,
            )
            .addAction(
                0,
                if (isDeafened) "Ouvir" else "Ensurdecer",
                deafenIntent,
            )
            .addAction(
                0,
                "Sair",
                leaveIntent,
            )
        if (contentPendingIntent != null) {
            builder.setContentIntent(contentPendingIntent)
        }
        return builder.build()
    }

    private fun servicePendingIntent(action: String, requestCode: Int): PendingIntent {
        val intent = Intent(this, VoiceForegroundService::class.java).apply {
            this.action = action
        }
        return PendingIntent.getService(
            this,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    companion object {
        const val NOTIFICATION_CHANNEL_ID = "balacopapo_voice_active"
        const val NOTIFICATION_ID = 4201

        fun startOrUpdate(
            context: Context,
            spaceName: String,
            channelName: String,
            isMuted: Boolean,
            isDeafened: Boolean,
            bitrateKbps: Int,
            isScreenSharing: Boolean = false,
        ) {
            val intent = Intent(context, VoiceForegroundService::class.java).apply {
                action = VoiceServiceActions.ACTION_UPDATE
                putExtra(VoiceServiceActions.EXTRA_SPACE_NAME, spaceName)
                putExtra(VoiceServiceActions.EXTRA_CHANNEL_NAME, channelName)
                putExtra(VoiceServiceActions.EXTRA_IS_MUTED, isMuted)
                putExtra(VoiceServiceActions.EXTRA_IS_DEAFENED, isDeafened)
                putExtra(VoiceServiceActions.EXTRA_IS_SCREEN_SHARING, isScreenSharing)
                putExtra(VoiceServiceActions.EXTRA_BITRATE_KBPS, bitrateKbps)
            }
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
                context.stopService(Intent(context, VoiceForegroundService::class.java))
            }
        }
    }
}
