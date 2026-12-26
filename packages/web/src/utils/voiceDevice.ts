/**
 * Identity of THIS client as a voice session. Several sessions of the same
 * account can sit in one call (PC + phone); the tag tells them apart in the
 * LiveKit identity and in the per-device status the server aggregates.
 */
export type VoiceDeviceKind = 'pc' | 'android' | 'mobile' | 'web' | 'unknown';

export function getVoiceDeviceTag(): string {
  const globalKey = '__balacopapoVoiceDeviceTag';
  const w = globalThis as unknown as Record<string, string | undefined>;
  if (!w[globalKey]) {
    const prefix = typeof window !== 'undefined' && 'backspace' in window
      ? 'pc'
      : typeof navigator !== 'undefined' && /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent)
        ? 'mobile'
        : 'web';
    const suffix = Math.random().toString(36).slice(2, 6);
    w[globalKey] = `${prefix}-${suffix}`;
  }
  return w[globalKey]!;
}

export function voiceDeviceKind(deviceTag: string | undefined | null): VoiceDeviceKind {
  if (!deviceTag) return 'unknown';
  if (deviceTag.startsWith('pc-')) return 'pc';
  if (deviceTag.startsWith('android-')) return 'android';
  if (deviceTag.startsWith('mobile-')) return 'mobile';
  if (deviceTag.startsWith('web-')) return 'web';
  return 'unknown';
}
