import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createHash } from 'node:crypto';
import {
  buildLastFmProfileUrl,
  clearLastFmCache,
  getLastFmNowPlaying,
  maskLastFmApiKey,
  normalizeLastFmUsername,
  parseLastFmRecentTracksPayload,
  resolveEffectiveLastFmCredentials,
  signLastFmParams,
} from './lastfm.js';
import { encryptSecret } from '../utils/secretCrypto.js';

describe('Last.fm service helpers', () => {
  beforeEach(() => {
    clearLastFmCache();
  });

  it('normalizes usernames and full Last.fm profile URLs', () => {
    expect(normalizeLastFmUsername('  richard_07  ')).toBe('richard_07');
    expect(normalizeLastFmUsername('https://www.last.fm/user/Cool-Listener/')).toBe('Cool-Listener');
    expect(normalizeLastFmUsername('https://www.last.fm/pt/user/Richard_07')).toBe('Richard_07');
    expect(normalizeLastFmUsername('https://www.last.fm/pt/user/Richard_07/library')).toBe('Richard_07');
    expect(normalizeLastFmUsername('http://last.fm/user/abc')).toBe('abc');
    expect(normalizeLastFmUsername('a')).toBeNull();
    expect(normalizeLastFmUsername('bad user name!')).toBeNull();
    expect(normalizeLastFmUsername('')).toBeNull();
  });

  it('builds profile URLs and masks API keys safely', () => {
    expect(buildLastFmProfileUrl('test_user')).toBe('https://www.last.fm/user/test_user');
    expect(maskLastFmApiKey('1234567890abcdef')).toBe('1234••••cdef');
    expect(maskLastFmApiKey('short')).toBe('••••••••');
    expect(maskLastFmApiKey(null)).toBeNull();
  });

  it('computes Last.fm api_sig excluding format and callback', () => {
    const sig = signLastFmParams(
      {
        method: 'user.getInfo',
        api_key: '11112222333344445555666677778888',
        format: 'json',
        callback: 'cb',
        user: 'alice',
      },
      'my_shared_secret_1234',
    );
    const expected = createHash('md5')
      .update('api_key11112222333344445555666677778888methoduser.getInfouseralicemy_shared_secret_1234', 'utf8')
      .digest('hex');
    expect(sig).toBe(expected);
  });

  it('preserves exact UTF-8 byte encoding in signLastFmParams for multi-byte characters', () => {
    const mockKey = `a1${'0'.repeat(28)}1a`;
    const mockSecret = `${'s'.repeat(16)}_café_🎵`;
    const sig = signLastFmParams(
      {
        artist: 'Björk — 日本語',
        method: 'track.updateNowPlaying',
        api_key: mockKey,
        track: 'Café 🎵',
        format: 'json',
      },
      mockSecret,
    );
    const expectedBase =
      `api_key${mockKey}`
      + 'artistBjörk — 日本語'
      + 'methodtrack.updateNowPlaying'
      + 'trackCafé 🎵'
      + mockSecret;
    const expected = createHash('md5').update(expectedBase, 'utf8').digest('hex');
    expect(sig).toBe(expected);
  });

  it('parses an active now-playing track and ignores generic placeholder cover', () => {
    const parsed = parseLastFmRecentTracksPayload({
      recenttracks: {
        track: [
          {
            name: 'Bohemian Rhapsody',
            artist: { '#text': 'Queen' },
            album: { '#text': 'A Night at the Opera' },
            url: 'https://www.last.fm/music/Queen/_/Bohemian+Rhapsody',
            image: [
              { size: 'medium', '#text': 'https://lastfm.freetls.fastly.net/i/u/64s/2a96cbd8b46e442fc41c2b86b821562f.png' },
              { size: 'large', '#text': 'https://lastfm.freetls.fastly.net/i/u/174s/realcover.jpg' },
            ],
            '@attr': { nowplaying: 'true' },
          },
        ],
      },
    }, 1_000);

    expect(parsed.isPlaying).toBe(true);
    expect(parsed.privateProfile).toBe(false);
    expect(parsed.track).toEqual({
      name: 'Bohemian Rhapsody',
      artist: 'Queen',
      album: 'A Night at the Opera',
      coverUrl: 'https://lastfm.freetls.fastly.net/i/u/174s/realcover.jpg',
      trackUrl: 'https://www.last.fm/music/Queen/_/Bohemian+Rhapsody',
    });
  });

  it('returns isPlaying=false when the latest track is not currently playing', () => {
    const parsed = parseLastFmRecentTracksPayload({
      recenttracks: {
        track: [
          {
            name: 'Old Song',
            artist: { '#text': 'Some Band' },
          },
        ],
      },
    }, 1_000);

    expect(parsed.isPlaying).toBe(false);
    expect(parsed.privateProfile).toBe(false);
    expect(parsed.track).toBeNull();
  });

  it('handles Last.fm error 17 (private listening history) gracefully', () => {
    const parsed = parseLastFmRecentTracksPayload({
      error: 17,
      message: 'Login: User required to be logged in',
    }, 1_000);

    expect(parsed.isPlaying).toBe(false);
    expect(parsed.privateProfile).toBe(true);
    expect(parsed.track).toBeNull();
  });

  it('resolves encrypted per-user credentials before instance fallback', () => {
    const userKey = 'aaaa1111bbbb2222cccc3333dddd4444';
    const userSecret = 'shared-secret-value-12345';
    const resolved = resolveEffectiveLastFmCredentials(
      encryptSecret(userKey),
      encryptSecret(userSecret),
    );
    expect(resolved).toEqual({
      key: userKey,
      secret: userSecret,
      source: 'user',
      usingUserKey: true,
    });
  });

  it('isolates concurrent multi-user requests and Error 10 cache by userId and key fingerprint', async () => {
    const badKey = '00000000000000000000000000000000';
    const goodKey = '11111111111111111111111111111111';

    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
      expect(url.searchParams.has('api_sig')).toBe(false);
      const key = url.searchParams.get('api_key');
      if (key === badKey) {
        return new Response(JSON.stringify({ error: 10, message: 'Invalid API key' }), { status: 403 });
      }
      return new Response(
        JSON.stringify({
          recenttracks: {
            track: [
              {
                name: 'Track One',
                artist: { '#text': 'Artist One' },
                '@attr': { nowplaying: 'true' },
              },
            ],
          },
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    // Both users query the exact same Last.fm username concurrently with different keys
    const [resA, resB] = await Promise.all([
      getLastFmNowPlaying('shared_listener', true, {
        userId: 'user-a',
        userApiKey: encryptSecret(badKey),
        fetchImpl: fetchMock,
      }),
      getLastFmNowPlaying('shared_listener', true, {
        userId: 'user-b',
        userApiKey: encryptSecret(goodKey),
        fetchImpl: fetchMock,
      }),
    ]);

    expect(resA.errorCode).toBe(10);
    expect(resA.isPlaying).toBe(false);
    expect(resA.usingUserKey).toBe(true);

    expect(resB.errorCode).toBeNull();
    expect(resB.isPlaying).toBe(true);
    expect(resB.usingUserKey).toBe(true);
    expect(resB.track?.name).toBe('Track One');
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Clearing user-a cache does not evict user-b cache
    clearLastFmCache('user-a');
    const cachedB = await getLastFmNowPlaying('shared_listener', true, {
      userId: 'user-b',
      userApiKey: encryptSecret(goodKey),
      fetchImpl: fetchMock,
    });
    expect(cachedB.isPlaying).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // User A retries with updated valid key -> succeeds immediately without poisoning
    const retriedA = await getLastFmNowPlaying('shared_listener', true, {
      userId: 'user-a',
      userApiKey: encryptSecret(goodKey),
      fetchImpl: fetchMock,
    });
    expect(retriedA.isPlaying).toBe(true);
    expect(retriedA.errorCode).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('produces distinct scrypt fingerprints per API key and keeps memoization stable across calls', async () => {
    const firstKey = `k1${'0'.repeat(28)}aa`;
    const secondKey = `k2${'0'.repeat(28)}bb`;

    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
      const paramKey = url.searchParams.get('api_key');
      return new Response(
        JSON.stringify({
          recenttracks: {
            track: [
              {
                name: paramKey === firstKey ? 'Track From First' : 'Track From Second',
                artist: { '#text': 'Artist' },
                '@attr': { nowplaying: 'true' },
              },
            ],
          },
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const firstRes = await getLastFmNowPlaying('same_listener', true, {
      userId: 'same-user',
      userApiKey: encryptSecret(firstKey),
      fetchImpl: fetchMock,
    });
    expect(firstRes.track?.name).toBe('Track From First');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Distinct key for the same userId + username must not collide with firstKey's cache entry
    const secondRes = await getLastFmNowPlaying('same_listener', true, {
      userId: 'same-user',
      userApiKey: encryptSecret(secondKey),
      fetchImpl: fetchMock,
    });
    expect(secondRes.track?.name).toBe('Track From Second');
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Repeating calls with the same keys hits the exact memoized fingerprint cache entries
    const firstRepeat = await getLastFmNowPlaying('same_listener', true, {
      userId: 'same-user',
      userApiKey: encryptSecret(firstKey),
      fetchImpl: fetchMock,
    });
    const secondRepeat = await getLastFmNowPlaying('same_listener', true, {
      userId: 'same-user',
      userApiKey: encryptSecret(secondKey),
      fetchImpl: fetchMock,
    });
    expect(firstRepeat.track?.name).toBe('Track From First');
    expect(secondRepeat.track?.name).toBe('Track From Second');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
