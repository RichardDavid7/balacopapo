import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useVoiceStore } from '../stores/voiceStore';
import { stageScreenCapture } from './screenShare';

const source = vi.hoisted(() => ({ acquireAppExcludedSystemAudio: vi.fn() }));
vi.mock('./systemAudioSource', () => source);
vi.mock('./hwOverdrive', () => ({ activate: vi.fn(), deactivate: vi.fn() }));
vi.mock('../audio/AudioManager', () => ({
  AudioManager: { getInstance: () => ({ setInputVolume: vi.fn() }) },
}));
vi.mock('./livekitInternals', () => ({ getPublisherPC: vi.fn(), getMediaStreamTrack: vi.fn() }));

/**
 * #358: where the desktop app can build the system audio without Backspace's
 * own playback, that track replaces the loopback one in the staged capture.
 */

function fakeStream(initialAudio: unknown[] = []) {
  const video = { kind: 'video', readyState: 'live', contentHint: '', stop: vi.fn() };
  const audio: unknown[] = [...initialAudio];
  const stream = {
    getVideoTracks: () => [video],
    getAudioTracks: () => [...audio],
    getTracks: () => [video, ...audio],
    addTrack: vi.fn((t: unknown) => audio.push(t)),
    removeTrack: vi.fn((t: unknown) => {
      const idx = audio.indexOf(t);
      if (idx >= 0) audio.splice(idx, 1);
    }),
  };
  return { stream: stream as unknown as MediaStream, video, added: audio, addTrack: stream.addTrack, removeTrack: stream.removeTrack };
}

function stubDisplayMedia(impl: () => Promise<MediaStream>) {
  const getDisplayMedia = vi.fn(impl);
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getDisplayMedia } });
  return getDisplayMedia;
}

beforeEach(() => {
  source.acquireAppExcludedSystemAudio.mockReset().mockResolvedValue(null);
  useVoiceStore.setState({ screenShareConfig: { ...useVoiceStore.getState().screenShareConfig, shareAudio: true } });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('stageScreenCapture with an app-excluded system-audio source', () => {
  it('acquires display media first and replaces any loopback audio track with the app-excluded track', async () => {
    const loopback = { kind: 'audio', readyState: 'live', stop: vi.fn() } as unknown as MediaStreamTrack;
    const { stream, added, addTrack, removeTrack } = fakeStream([loopback]);
    const track = { kind: 'audio', readyState: 'live', stop: vi.fn() } as unknown as MediaStreamTrack;
    source.acquireAppExcludedSystemAudio.mockResolvedValue(track);
    const getDisplayMedia = stubDisplayMedia(async () => stream);

    expect(await stageScreenCapture()).toBe(stream);
    expect(getDisplayMedia).toHaveBeenCalledTimes(1);
    expect(removeTrack).toHaveBeenCalledWith(loopback);
    expect(loopback.stop).toHaveBeenCalledTimes(1);
    expect(addTrack).toHaveBeenCalledWith(track);
    expect(added).toEqual([track]);
  });

  it('never starts app-excluded system audio when screen capture is refused', async () => {
    const track = { kind: 'audio', readyState: 'live', stop: vi.fn() } as unknown as MediaStreamTrack;
    source.acquireAppExcludedSystemAudio.mockResolvedValue(track);
    stubDisplayMedia(async () => {
      throw new DOMException('Permission denied', 'NotAllowedError');
    });
    await expect(stageScreenCapture()).rejects.toThrow('Permission denied');
    expect(source.acquireAppExcludedSystemAudio).not.toHaveBeenCalled();
  });

  it('keeps the loopback capture, with its own-audio request, when there is no such source', async () => {
    const { stream, addTrack } = fakeStream();
    const getDisplayMedia = stubDisplayMedia(async () => stream);
    await stageScreenCapture();
    expect(getDisplayMedia).toHaveBeenCalledWith(
      expect.objectContaining({ audio: expect.objectContaining({ restrictOwnAudio: true }) }),
    );
    expect(addTrack).not.toHaveBeenCalled();
  });

  it('does not touch the source when System Audio is off', async () => {
    useVoiceStore.setState({ screenShareConfig: { ...useVoiceStore.getState().screenShareConfig, shareAudio: false } });
    const { stream } = fakeStream();
    const getDisplayMedia = stubDisplayMedia(async () => stream);
    await stageScreenCapture();
    expect(source.acquireAppExcludedSystemAudio).not.toHaveBeenCalled();
    expect(getDisplayMedia).toHaveBeenCalledWith(expect.objectContaining({ audio: false }));
  });
});
