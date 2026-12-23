import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../audio/AudioManager', () => ({
  AudioManager: {
    getInstance: () => ({
      setInputVolume: vi.fn(),
    }),
  },
}));

import { useVoiceStore } from './voiceStore';

describe('voiceStore microphone persistence & multi-clip soundboard icon', () => {
  const originalMediaDevices = navigator.mediaDevices;

  beforeEach(() => {
    vi.useFakeTimers();
    useVoiceStore.getState().reset();
  });

  afterEach(() => {
    Object.defineProperty(navigator, 'mediaDevices', {
      value: originalMediaDevices,
      configurable: true,
    });
    vi.useRealTimers();
  });

  it('does not wipe saved inputDeviceId when enumerateDevices only exposes pre-permission pseudo-devices', async () => {
    useVoiceStore.getState().setInputDevice('usb-mic-123', 'HyperX QuadCast');

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        enumerateDevices: vi.fn().mockResolvedValue([
          { kind: 'audioinput', deviceId: 'default', groupId: '', label: '' },
          { kind: 'audioinput', deviceId: 'communications', groupId: '', label: '' },
        ]),
      },
    });

    await useVoiceStore.getState().pruneStaleDevices();
    expect(useVoiceStore.getState().inputDeviceId).toBe('usb-mic-123');
    expect(useVoiceStore.getState().inputDeviceLabel).toBe('HyperX QuadCast');
  });

  it('re-matches saved microphone by label when Chromium rotates concrete deviceId on hot-plug', async () => {
    useVoiceStore.getState().setInputDevice('old-hash-id', 'HyperX QuadCast');

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        enumerateDevices: vi.fn().mockResolvedValue([
          { kind: 'audioinput', deviceId: 'default', groupId: 'g0', label: 'Default - New Controller Mic' },
          { kind: 'audioinput', deviceId: 'new-controller-id', groupId: 'g0', label: 'New Controller Mic' },
          { kind: 'audioinput', deviceId: 'rotated-hash-id', groupId: 'g1', label: 'HyperX QuadCast' },
        ]),
      },
    });

    await useVoiceStore.getState().pruneStaleDevices();
    expect(useVoiceStore.getState().inputDeviceId).toBe('rotated-hash-id');
    expect(useVoiceStore.getState().inputDeviceLabel).toBe('HyperX QuadCast');
  });

  it('keeps activeSoundboardUsers icon visible until ALL concurrent clips finish', () => {
    const store = useVoiceStore.getState();

    // Long clip (8s) starts at t=0
    const longId = store.markUserPlayingSoundboard('user-1', '🎺', 'Long Horn', 8_000, 'clip-long');
    expect(useVoiceStore.getState().activeSoundboardUsers.has('user-1')).toBe(true);

    // Short clip (1.5s) starts at t=1s
    vi.advanceTimersByTime(1_000);
    const shortId = store.markUserPlayingSoundboard('user-1', '💥', 'Boom', 1_500, 'clip-short');

    // Short clip finishes at t=2.5s -> icon MUST remain because long clip is still playing
    vi.advanceTimersByTime(1_500);
    useVoiceStore.getState().unmarkUserPlayingSoundboard('user-1', shortId);
    expect(useVoiceStore.getState().activeSoundboardUsers.has('user-1')).toBe(true);
    expect(useVoiceStore.getState().activeSoundboardUsers.get('user-1')?.emoji).toBe('🎺');

    // Even after short clip's fallback timer would have fired (t=3s), icon MUST still be present
    vi.advanceTimersByTime(1_000);
    expect(useVoiceStore.getState().activeSoundboardUsers.has('user-1')).toBe(true);

    // Long clip finishes -> now the icon clears cleanly
    useVoiceStore.getState().unmarkUserPlayingSoundboard('user-1', longId);
    expect(useVoiceStore.getState().activeSoundboardUsers.has('user-1')).toBe(false);
  });
});
