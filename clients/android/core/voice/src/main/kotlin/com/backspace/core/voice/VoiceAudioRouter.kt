package com.backspace.core.voice

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import com.backspace.core.model.AudioOutputRoute

/**
 * Roteador nativo de áudio Android (estilo Mumble/Mumla) em MODE_IN_COMMUNICATION.
 * Suporta Bluetooth (SCO/LE), Fone com fio (P2/USB), Viva-voz e Auricular (API 26–35),
 * além de AudioFocus dedicado para evitar congelamento/suspensão em segundo plano.
 */
class VoiceAudioRouter(context: Context) {
    private val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private var audioFocusRequest: AudioFocusRequest? = null

    private val focusChangeListener = AudioManager.OnAudioFocusChangeListener { focusChange ->
        if (focusChange == AudioManager.AUDIOFOCUS_GAIN) {
            runCatching {
                if (audioManager.mode != AudioManager.MODE_IN_COMMUNICATION) {
                    audioManager.mode = AudioManager.MODE_IN_COMMUNICATION
                }
                if (audioManager.isMicrophoneMute) {
                    audioManager.isMicrophoneMute = false
                }
            }
        }
    }

    fun enterVoiceMode() {
        runCatching {
            val attrs = AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                .build()
            val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                .setAudioAttributes(attrs)
                .setAcceptsDelayedFocusGain(true)
                .setOnAudioFocusChangeListener(focusChangeListener)
                .build()
            audioFocusRequest = req
            audioManager.requestAudioFocus(req)
        }
        audioManager.mode = AudioManager.MODE_IN_COMMUNICATION
        ensureHardwareMicUnmuted()
    }

    fun exitVoiceMode() {
        runCatching {
            audioFocusRequest?.let { audioManager.abandonAudioFocusRequest(it) }
            audioFocusRequest = null
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            runCatching { audioManager.clearCommunicationDevice() }
        } else {
            @Suppress("DEPRECATION")
            runCatching { audioManager.stopBluetoothSco() }
            @Suppress("DEPRECATION")
            runCatching { audioManager.isBluetoothScoOn = false }
            @Suppress("DEPRECATION")
            runCatching { audioManager.isSpeakerphoneOn = false }
        }
        audioManager.mode = AudioManager.MODE_NORMAL
    }

    fun isWiredHeadsetDevice(device: AudioDeviceInfo): Boolean =
        device.type == AudioDeviceInfo.TYPE_WIRED_HEADSET ||
            device.type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES ||
            device.type == AudioDeviceInfo.TYPE_USB_HEADSET

    fun isBluetoothDevice(device: AudioDeviceInfo): Boolean =
        device.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO ||
            (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && device.type == AudioDeviceInfo.TYPE_BLE_HEADSET)

    fun hasWiredHeadset(): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val commHasWired = runCatching {
                audioManager.availableCommunicationDevices.any(::isWiredHeadsetDevice)
            }.getOrDefault(false)
            if (commHasWired) return true
        }
        return runCatching {
            audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS).any(::isWiredHeadsetDevice)
        }.getOrDefault(false)
    }

    fun hasBluetoothHeadset(): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val commHasBt = runCatching {
                audioManager.availableCommunicationDevices.any(::isBluetoothDevice)
            }.getOrDefault(false)
            if (commHasBt) return true
        }
        return runCatching {
            audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS).any { dev ->
                isBluetoothDevice(dev) || dev.type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP
            }
        }.getOrDefault(false)
    }

    fun availableRoutes(): Set<AudioOutputRoute> = buildSet {
        if (hasBluetoothHeadset()) add(AudioOutputRoute.BLUETOOTH)
        if (hasWiredHeadset()) add(AudioOutputRoute.WIRED_HEADSET)
        add(AudioOutputRoute.SPEAKER)
        add(AudioOutputRoute.EARPIECE)
    }

    fun setOutputRoute(route: AudioOutputRoute) {
        if (audioManager.mode != AudioManager.MODE_IN_COMMUNICATION) {
            runCatching { audioManager.mode = AudioManager.MODE_IN_COMMUNICATION }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val devices = runCatching { audioManager.availableCommunicationDevices }.getOrDefault(emptyList())
            val target = when (route) {
                AudioOutputRoute.BLUETOOTH -> devices.firstOrNull(::isBluetoothDevice)
                AudioOutputRoute.WIRED_HEADSET -> devices.firstOrNull {
                    it.type == AudioDeviceInfo.TYPE_WIRED_HEADSET
                } ?: devices.firstOrNull {
                    it.type == AudioDeviceInfo.TYPE_USB_HEADSET
                } ?: devices.firstOrNull {
                    it.type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES
                }
                AudioOutputRoute.SPEAKER -> devices.firstOrNull {
                    it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER
                }
                AudioOutputRoute.EARPIECE -> devices.firstOrNull {
                    it.type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE
                }
            }
            if (target != null) {
                runCatching { audioManager.setCommunicationDevice(target) }
            } else if (route == AudioOutputRoute.WIRED_HEADSET && hasWiredHeadset()) {
                // Alguns dispositivos expõem TYPE_WIRED_HEADPHONES apenas fora de availableCommunicationDevices;
                // limpar o dispositivo forçado devolve o roteamento nativo ao fone P2/USB conectado.
                runCatching { audioManager.clearCommunicationDevice() }
            }
        } else {
            @Suppress("DEPRECATION")
            when (route) {
                AudioOutputRoute.BLUETOOTH -> {
                    audioManager.isSpeakerphoneOn = false
                    runCatching { audioManager.startBluetoothSco() }
                    audioManager.isBluetoothScoOn = true
                }
                AudioOutputRoute.SPEAKER -> {
                    runCatching { audioManager.stopBluetoothSco() }
                    audioManager.isBluetoothScoOn = false
                    audioManager.isSpeakerphoneOn = true
                }
                AudioOutputRoute.WIRED_HEADSET, AudioOutputRoute.EARPIECE -> {
                    runCatching { audioManager.stopBluetoothSco() }
                    audioManager.isBluetoothScoOn = false
                    audioManager.isSpeakerphoneOn = false
                }
            }
        }
    }

    fun ensureHardwareMicUnmuted() {
        runCatching {
            if (audioManager.isMicrophoneMute) {
                audioManager.isMicrophoneMute = false
            }
        }
    }

    fun detectPreferredRoute(): AudioOutputRoute = when {
        hasBluetoothHeadset() -> AudioOutputRoute.BLUETOOTH
        hasWiredHeadset() -> AudioOutputRoute.WIRED_HEADSET
        else -> AudioOutputRoute.SPEAKER
    }
}
