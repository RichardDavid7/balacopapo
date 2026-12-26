import type { VoiceDevicePayload } from '@backspace/shared';
import i18n from '../i18n';
import { useUIStore } from '../stores/uiStore';
import { useVoiceStore } from '../stores/voiceStore';
import { broadcastVoiceStatus } from './voice';
import { getVoiceDeviceTag, voiceDeviceKind } from './voiceDevice';

let lastYieldedToTag: string | null = null;
let lastYieldAt = 0;

/**
 * When the same account has 2+ devices in the same voice call and another
 * sibling device unmutes (taking ownership of `micDeviceTag`), automatically
 * mute THIS device so the user never ends up with two hot microphones / echo.
 */
export function yieldMicToSiblingDevice(
  micDeviceTag: string | null | undefined,
  devices: VoiceDevicePayload[] | undefined,
): void {
  if (!micDeviceTag || !devices || devices.length < 2) return;
  const myTag = getVoiceDeviceTag();
  if (micDeviceTag === myTag) {
    lastYieldedToTag = null;
    return;
  }

  const vs = useVoiceStore.getState();
  if (!vs.currentVoiceChannelId && !vs.activeDmCall) return;
  if (vs.isMuted) return;

  // Only yield if THIS device is actually registered among the active devices
  if (!devices.some((d) => d.deviceTag === myTag)) return;

  // Mute locally and broadcast our updated per-device status
  vs.setMuted(true);
  broadcastVoiceStatus();

  const now = Date.now();
  if (lastYieldedToTag !== micDeviceTag || now - lastYieldAt > 4000) {
    lastYieldedToTag = micDeviceTag;
    lastYieldAt = now;
    const kind = voiceDeviceKind(micDeviceTag);
    const deviceLabel = i18n.t(`voice:multiDevice.kind.${kind}`, { defaultValue: kind.toUpperCase() });
    useUIStore.getState().addToast(
      i18n.t('voice:multiDevice.micHandedOff', { device: deviceLabel }),
      'info',
      3500,
    );
  }
}
