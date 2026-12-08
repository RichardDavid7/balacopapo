import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LastFmNowPlayingResponse } from '@backspace/shared';

const getNowPlayingMocks = vi.hoisted(() => ({
  home: vi.fn<(userId: string) => Promise<LastFmNowPlayingResponse>>(),
  remote: vi.fn<(userId: string) => Promise<LastFmNowPlayingResponse>>(),
}));

vi.mock('./crossStoreResolvers', () => ({
  getApiForOrigin: (origin: string) => ({
    lastfm: {
      getNowPlaying: origin === 'https://remote.example'
        ? getNowPlayingMocks.remote
        : getNowPlayingMocks.home,
    },
  }),
}));

import {
  clearLastFmClientCacheForTest,
  DEFAULT_LASTFM_CACHE_TTL_MS,
  fetchLastFmNowPlayingCached,
  invalidateLastFmClientCache,
} from './lastfmClientCache';

function makeResponse(trackName: string | null): LastFmNowPlayingResponse {
  return {
    configured: true,
    isPlaying: trackName !== null,
    profileUrl: 'https://www.last.fm/user/alice',
    track: trackName
      ? {
          name: trackName,
          artist: 'Artist',
          album: 'Album',
          coverUrl: null,
          trackUrl: null,
        }
      : null,
  };
}

describe('lastfmClientCache', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-08T00:00:00Z'));
    clearLastFmClientCacheForTest();
    getNowPlayingMocks.home.mockReset();
    getNowPlayingMocks.remote.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('deduplicates concurrent in-flight requests for the same (origin, userId)', async () => {
    let resolveReq!: (value: LastFmNowPlayingResponse) => void;
    getNowPlayingMocks.home.mockImplementation(
      () => new Promise((resolve) => {
        resolveReq = resolve;
      }),
    );

    const p1 = fetchLastFmNowPlayingCached('', 'u1');
    const p2 = fetchLastFmNowPlayingCached('', 'u1');
    expect(getNowPlayingMocks.home).toHaveBeenCalledTimes(1);

    const payload = makeResponse('Track A');
    resolveReq(payload);

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toEqual(payload);
    expect(r2).toEqual(payload);
  });

  it('serves cached data within TTL and refetches once TTL expires', async () => {
    getNowPlayingMocks.home
      .mockResolvedValueOnce(makeResponse('Track 1'))
      .mockResolvedValueOnce(makeResponse('Track 2'));

    const first = await fetchLastFmNowPlayingCached('', 'u1');
    expect(first.track?.name).toBe('Track 1');
    expect(getNowPlayingMocks.home).toHaveBeenCalledTimes(1);

    // Within 20s TTL -> cached
    vi.advanceTimersByTime(DEFAULT_LASTFM_CACHE_TTL_MS - 1_000);
    const second = await fetchLastFmNowPlayingCached('', 'u1');
    expect(second.track?.name).toBe('Track 1');
    expect(getNowPlayingMocks.home).toHaveBeenCalledTimes(1);

    // Past TTL -> fresh fetch
    vi.advanceTimersByTime(1_500);
    const third = await fetchLastFmNowPlayingCached('', 'u1');
    expect(third.track?.name).toBe('Track 2');
    expect(getNowPlayingMocks.home).toHaveBeenCalledTimes(2);
  });

  it('bypasses cache when force=true and isolates keys by origin and userId', async () => {
    getNowPlayingMocks.home
      .mockResolvedValueOnce(makeResponse('Home 1'))
      .mockResolvedValueOnce(makeResponse('Home Forced'));
    getNowPlayingMocks.remote.mockResolvedValueOnce(makeResponse('Remote 1'));

    const h1 = await fetchLastFmNowPlayingCached('', 'u1');
    const r1 = await fetchLastFmNowPlayingCached('https://remote.example', 'u1');
    expect(h1.track?.name).toBe('Home 1');
    expect(r1.track?.name).toBe('Remote 1');

    const forced = await fetchLastFmNowPlayingCached('', 'u1', { force: true });
    expect(forced.track?.name).toBe('Home Forced');
    expect(getNowPlayingMocks.home).toHaveBeenCalledTimes(2);
    expect(getNowPlayingMocks.remote).toHaveBeenCalledTimes(1);
  });

  it('invalidates by exact key, origin, userId, or all entries', async () => {
    getNowPlayingMocks.home
      .mockResolvedValueOnce(makeResponse('H-u1-a'))
      .mockResolvedValueOnce(makeResponse('H-u2-a'))
      .mockResolvedValueOnce(makeResponse('H-u1-b'))
      .mockResolvedValueOnce(makeResponse('H-u2-b'));
    getNowPlayingMocks.remote
      .mockResolvedValueOnce(makeResponse('R-u1-a'))
      .mockResolvedValueOnce(makeResponse('R-u1-b'));

    await fetchLastFmNowPlayingCached('', 'u1');
    await fetchLastFmNowPlayingCached('', 'u2');
    await fetchLastFmNowPlayingCached('https://remote.example', 'u1');

    // Invalidate exact ('', 'u1') only
    invalidateLastFmClientCache('', 'u1');
    expect((await fetchLastFmNowPlayingCached('', 'u1')).track?.name).toBe('H-u1-b');
    expect((await fetchLastFmNowPlayingCached('', 'u2')).track?.name).toBe('H-u2-a');
    expect((await fetchLastFmNowPlayingCached('https://remote.example', 'u1')).track?.name).toBe('R-u1-a');

    // Invalidate by origin
    invalidateLastFmClientCache('https://remote.example');
    expect((await fetchLastFmNowPlayingCached('https://remote.example', 'u1')).track?.name).toBe('R-u1-b');

    // Invalidate all
    invalidateLastFmClientCache();
    expect((await fetchLastFmNowPlayingCached('', 'u2')).track?.name).toBe('H-u2-b');
  });

  it('clears in-flight entry on error so subsequent calls retry cleanly', async () => {
    getNowPlayingMocks.home
      .mockRejectedValueOnce(new Error('network blip'))
      .mockResolvedValueOnce(makeResponse('Recovered'));

    await expect(fetchLastFmNowPlayingCached('', 'u1')).rejects.toThrow('network blip');
    const recovered = await fetchLastFmNowPlayingCached('', 'u1');
    expect(recovered.track?.name).toBe('Recovered');
    expect(getNowPlayingMocks.home).toHaveBeenCalledTimes(2);
  });
});
