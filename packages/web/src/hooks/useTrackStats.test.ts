import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { Track } from 'livekit-client';

const mocks = vi.hoisted(() => ({
  getActiveRoom: vi.fn(),
  discoverPeerConnections: vi.fn(),
}));

vi.mock('./useLiveKit', () => ({
  getActiveRoom: mocks.getActiveRoom,
}));

vi.mock('../utils/livekitInternals', () => ({
  discoverPeerConnections: mocks.discoverPeerConnections,
}));

import { useTrackStats, resolvePublicationAudioHints } from './useTrackStats';

function makeStatsReport(entries: Array<Record<string, unknown>>): RTCStatsReport {
  const map = new Map<string, unknown>();
  for (const entry of entries) {
    map.set(entry.id as string, entry);
  }
  return map as unknown as RTCStatsReport;
}

interface RemoteAudioTestCase {
  sdpFmtpLine?: string;
  trackInfo?: { stereo?: boolean; disableDtx?: boolean; audioFeatures?: number[] };
  metadata?: string;
}

async function sampleRemoteAudioTrack(cfg: RemoteAudioTestCase) {
  let bytesReceived = 1000;
  let packetsReceived = 50;

  const trackId = 'mst-remote-audio-1';
  const pub = {
    source: Track.Source.Microphone,
    trackInfo: cfg.trackInfo,
    track: { mediaStreamTrack: { id: trackId } },
  };
  const remoteParticipant = {
    identity: 'bot-music-key1-ch1:DJ Bot',
    metadata: cfg.metadata,
    trackPublications: new Map([['pub-1', pub]]),
  };
  const room = {
    localParticipant: {
      metadata: undefined,
      trackPublications: new Map(),
    },
    remoteParticipants: new Map([[remoteParticipant.identity, remoteParticipant]]),
  };

  const receiver = {
    track: { id: trackId },
    getStats: vi.fn(async () => {
      bytesReceived += 32_000;
      packetsReceived += 100;
      return makeStatsReport([
        {
          id: 'codec-opus',
          type: 'codec',
          mimeType: 'audio/opus',
          sdpFmtpLine: cfg.sdpFmtpLine,
        },
        {
          id: 'inbound-audio-1',
          type: 'inbound-rtp',
          kind: 'audio',
          ssrc: 12345,
          codecId: 'codec-opus',
          bytesReceived,
          packetsReceived,
          packetsLost: 0,
          jitter: 0.004,
        },
      ]);
    }),
  };

  const pc = {
    getStats: vi.fn(async () =>
      makeStatsReport([
        {
          id: 'codec-opus',
          type: 'codec',
          mimeType: 'audio/opus',
          sdpFmtpLine: cfg.sdpFmtpLine,
        },
      ]),
    ),
    getSenders: () => [],
    getReceivers: () => [receiver],
  };

  mocks.getActiveRoom.mockReturnValue(room);
  mocks.discoverPeerConnections.mockReturnValue([pc]);

  const { result, unmount } = renderHook(() => useTrackStats(true));

  // First poll captures baseline sample (bitrate = 0)
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

  // Second poll after 2000ms computes delta bitrate > 0 and emits AudioTrackStat
  await act(async () => {
    vi.advanceTimersByTime(2000);
    await Promise.resolve();
    await Promise.resolve();
  });

  const snapshot = result.current;
  unmount();
  return snapshot?.audioTracks[0] ?? null;
}

describe('useTrackStats stereo and Opus mode detection', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps pure SDP stereo=1 without sprop-stereo=1 as mono when trackInfo and metadata do not confirm stereo', async () => {
    const stat = await sampleRemoteAudioTrack({
      sdpFmtpLine: 'minptime=10;useinbandfec=1;stereo=1',
    });
    expect(stat).not.toBeNull();
    expect(stat?.channels).toBe('mono');
    expect(stat?.opusMode).toBeNull();
  });

  it('detects stereo when sprop-stereo=1 is present in SDP fmtp', async () => {
    const stat = await sampleRemoteAudioTrack({
      sdpFmtpLine: 'minptime=10;useinbandfec=1;stereo=1;sprop-stereo=1;usedtx=0',
    });
    expect(stat).not.toBeNull();
    expect(stat?.channels).toBe('stereo');
    expect(stat?.opusMode).toBe('music');
  });

  it('detects stereo from pub.trackInfo.stereo === true even when SDP only has stereo=1', async () => {
    const stat = await sampleRemoteAudioTrack({
      sdpFmtpLine: 'minptime=10;useinbandfec=1;stereo=1',
      trackInfo: { stereo: true, disableDtx: true },
    });
    expect(stat).not.toBeNull();
    expect(stat?.channels).toBe('stereo');
    expect(stat?.opusMode).toBe('music');
  });

  it('detects stereo and music mode from numeric TF_STEREO (0) and TF_NO_DTX (1) in pub.trackInfo.audioFeatures', async () => {
    const stat = await sampleRemoteAudioTrack({
      sdpFmtpLine: 'minptime=10;useinbandfec=1;stereo=1',
      trackInfo: { audioFeatures: [0, 1] },
    });
    expect(stat).not.toBeNull();
    expect(stat?.channels).toBe('stereo');
    expect(stat?.opusMode).toBe('music');
  });

  it('falls back to participant.metadata.stereo when trackInfo does not provide stereo or audioFeatures', async () => {
    const stat = await sampleRemoteAudioTrack({
      sdpFmtpLine: 'minptime=10;useinbandfec=1;stereo=1',
      metadata: JSON.stringify({ bot: true, displayName: 'DJ Bot', stereo: true }),
    });
    expect(stat).not.toBeNull();
    expect(stat?.channels).toBe('stereo');
  });

  it('never lets participant.metadata.stereo override an explicit pub.trackInfo.stereo === false', async () => {
    const stat = await sampleRemoteAudioTrack({
      sdpFmtpLine: 'minptime=10;useinbandfec=1;stereo=1',
      trackInfo: { stereo: false },
      metadata: JSON.stringify({ bot: true, displayName: 'DJ Bot', stereo: true }),
    });
    expect(stat).not.toBeNull();
    expect(stat?.channels).toBe('mono');
  });

  it('does not fall back to metadata.stereo when trackInfo provides non-empty audioFeatures without TF_STEREO', () => {
    expect(resolvePublicationAudioHints({ audioFeatures: [1] }, true)).toEqual({
      trackStereo: null,
      trackDisableDtx: true,
    });
    expect(resolvePublicationAudioHints({ stereo: false }, true)).toEqual({
      trackStereo: false,
      trackDisableDtx: null,
    });
    expect(resolvePublicationAudioHints(undefined, true)).toEqual({
      trackStereo: true,
      trackDisableDtx: null,
    });
  });
});
