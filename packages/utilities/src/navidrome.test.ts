import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { MusicTrack } from '@backspace/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { redactSensitiveUrlParams } from './audio.js';
import { AudioCache } from './cache.js';
import { Controller } from './controller.js';
import {
  buildNavidromeApiUrl,
  buildNavidromeStreamUrl,
  formatNavidromeUri,
  getNavidromePlaylistSongs,
  isNavidromeConfigured,
  listNavidromePlaylists,
  parseNavidromeUri,
  pingNavidrome,
  searchNavidrome,
} from './navidrome.js';
import { assertSafeRemoteUrl, TrackResolver } from './resolver.js';
import { startUiServer } from './server.js';
import { buildConfig, DEFAULT_SETTINGS, loadSettings, normalizeSettings, type Settings } from './settings.js';

const DEMO_PASSWORD = 'test-pass';
const DEMO_LAN_URL = 'http://192.168.1.50:4533';

function makeTrack(overrides: Partial<MusicTrack>): MusicTrack {
  return {
    id: 'track-demo',
    title: 'Faixa Teste',
    source: 'url',
    url: 'https://example.com/audio.mp3',
    requestedByUserId: 'user-demo',
    requestedByName: 'Tester',
    addedAt: 0,
    ...overrides,
  };
}

function makeConfig(overrides: Partial<Settings> = {}) {
  const settings: Settings = {
    ...DEFAULT_SETTINGS,
    baseUrl: 'https://chat.example.com',
    apiKey: 'test-key',
    ...overrides,
  };
  return buildConfig(settings, { ytdlpPath: '/bin/yt-dlp', ffmpegPath: '/bin/ffmpeg' }, path.join(os.tmpdir(), 'bp-nav-test'));
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('navidrome settings normalization & config propagation', () => {
  it('validates http/https and trims trailing slashes', () => {
    const lan = normalizeSettings({ navidromeUrl: ' http://192.168.1.50:4533/// ', navidromeUser: ' alice ', navidromePassword: DEMO_PASSWORD });
    expect(lan.navidromeUrl).toBe(DEMO_LAN_URL);
    expect(lan.navidromeUser).toBe('alice');
    expect(lan.navidromePassword).toBe(DEMO_PASSWORD);

    const subpath = normalizeSettings({ navidromeUrl: 'https://media.example.com/navidrome///' });
    expect(subpath.navidromeUrl).toBe('https://media.example.com/navidrome');

    expect(() => normalizeSettings({ navidromeUrl: 'ftp://192.168.1.50:4533' })).toThrow();
    expect(() => normalizeSettings({ navidromeUrl: 'file:///etc/passwd' })).toThrow();
  });

  it('preserves saved navidromePassword when empty or masked', () => {
    const saved = { ...DEFAULT_SETTINGS, navidromeUrl: DEMO_LAN_URL, navidromeUser: 'alice', navidromePassword: DEMO_PASSWORD };

    expect(normalizeSettings({ navidromePassword: '' }, saved).navidromePassword).toBe(DEMO_PASSWORD);
    expect(normalizeSettings({ navidromePassword: '   ' }, saved).navidromePassword).toBe(DEMO_PASSWORD);
    expect(normalizeSettings({ navidromePassword: '••••••••••••' }, saved).navidromePassword).toBe(DEMO_PASSWORD);
    expect(normalizeSettings({ navidromePassword: '********' }, saved).navidromePassword).toBe(DEMO_PASSWORD);
    expect(normalizeSettings({ navidromeUser: 'bob' }, saved).navidromePassword).toBe(DEMO_PASSWORD);
    expect(normalizeSettings({ navidromePassword: 'new-pass' }, saved).navidromePassword).toBe('new-pass');
  });

  it('propagates navidrome settings into UtilitiesConfig via buildConfig', () => {
    const cfg = makeConfig({
      navidromeUrl: DEMO_LAN_URL,
      navidromeUser: 'alice',
      navidromePassword: DEMO_PASSWORD,
    });
    expect(cfg.navidromeUrl).toBe(DEMO_LAN_URL);
    expect(cfg.navidromeUser).toBe('alice');
    expect(cfg.navidromePassword).toBe(DEMO_PASSWORD);
  });
});

describe('navidrome Subsonic/OpenSubsonic client', () => {
  it('checks configuration completeness', () => {
    expect(isNavidromeConfigured(DEFAULT_SETTINGS)).toBe(false);
    expect(isNavidromeConfigured({ navidromeUrl: DEMO_LAN_URL, navidromeUser: 'alice', navidromePassword: '' })).toBe(false);
    expect(isNavidromeConfigured({ navidromeUrl: 'ftp://host', navidromeUser: 'alice', navidromePassword: DEMO_PASSWORD })).toBe(false);
    expect(isNavidromeConfigured({ navidromeUrl: DEMO_LAN_URL, navidromeUser: 'alice', navidromePassword: DEMO_PASSWORD })).toBe(true);
  });

  it('builds authenticated URLs with random 12-byte salt and md5(password + salt)', () => {
    const cfg = { navidromeUrl: `${DEMO_LAN_URL}/`, navidromeUser: 'alice', navidromePassword: DEMO_PASSWORD };
    const raw1 = buildNavidromeApiUrl(cfg, 'rest/ping.view');
    const raw2 = buildNavidromeApiUrl(cfg, 'rest/ping.view');

    const u1 = new URL(raw1);
    const u2 = new URL(raw2);

    expect(`${u1.origin}${u1.pathname}`).toBe(`${DEMO_LAN_URL}/rest/ping.view`);
    expect(u1.searchParams.get('u')).toBe('alice');
    expect(u1.searchParams.get('v')).toBe('1.16.1');
    expect(u1.searchParams.get('c')).toBe('balacopapo-utilities');
    expect(u1.searchParams.get('f')).toBe('json');

    const salt1 = u1.searchParams.get('s') ?? '';
    const token1 = u1.searchParams.get('t') ?? '';
    const salt2 = u2.searchParams.get('s') ?? '';

    expect(salt1).toMatch(/^[0-9a-f]{24}$/);
    expect(salt2).toMatch(/^[0-9a-f]{24}$/);
    expect(salt1).not.toBe(salt2);

    const expectedToken = crypto.createHash('md5').update(`${DEMO_PASSWORD}${salt1}`, 'utf8').digest('hex');
    expect(token1).toBe(expectedToken);
    expect(raw1).not.toContain(DEMO_PASSWORD);
  });

  it('builds stream URLs, strips query/hash from base URL, and safely parses navidrome:// URIs', () => {
    const cfg = { navidromeUrl: 'https://music.example.com/sub/?ignore=1#frag', navidromeUser: 'alice', navidromePassword: DEMO_PASSWORD };
    const stream = new URL(buildNavidromeStreamUrl(cfg, 'AbC-song'));
    expect(`${stream.origin}${stream.pathname}`).toBe('https://music.example.com/sub/rest/stream.view');
    expect(stream.searchParams.get('id')).toBe('AbC-song');
    expect(stream.searchParams.get('ignore')).toBeNull();
    expect(stream.hash).toBe('');

    expect(formatNavidromeUri('AbC-song')).toBe('navidrome://AbC-song');
    expect(parseNavidromeUri('navidrome://AbC-song')).toBe('AbC-song');
    expect(parseNavidromeUri('navidrome://')).toBeNull();
    expect(parseNavidromeUri('navidrome://song/evil')).toBeNull();
    expect(parseNavidromeUri('navidrome://song?extra=1')).toBeNull();
    expect(parseNavidromeUri('https://example.com/a.mp3')).toBeNull();
  });

  it('redacts sensitive Subsonic query params from ffmpeg stderr logs', () => {
    const line = "http://192.168.1.50:4533/rest/stream.view?id=abc&u=alice&t=deadbeef&s=cafebabe&v=1.16.1: Server returned 401";
    const redacted = redactSensitiveUrlParams(line);
    expect(redacted).not.toContain('deadbeef');
    expect(redacted).not.toContain('cafebabe');
    expect(redacted).toContain('t=[redacted]');
    expect(redacted).toContain('s=[redacted]');
    expect(redacted).toContain('id=abc');
    expect(redacted).toContain('v=1.16.1');
  });

  it('calls ping, search3, getPlaylists, and getPlaylist and parses responses', async () => {
    const cfg = { navidromeUrl: DEMO_LAN_URL, navidromeUser: 'alice', navidromePassword: DEMO_PASSWORD };
    const fetchMock = vi.fn(async (input: string | URL) => {
      const u = new URL(String(input));
      if (u.pathname.endsWith('/rest/ping.view')) {
        return new Response(
          JSON.stringify({
            'subsonic-response': {
              status: 'ok',
              version: '1.16.1',
              type: 'navidrome',
              serverVersion: '0.53.3',
              openSubsonic: true,
            },
          }),
          { status: 200 },
        );
      }
      if (u.pathname.endsWith('/rest/search3.view')) {
        expect(u.searchParams.get('query')).toBe('synth');
        expect(u.searchParams.get('songCount')).toBe('5');
        return new Response(
          JSON.stringify({
            'subsonic-response': {
              status: 'ok',
              searchResult3: {
                song: [
                  { id: 'SongAlpha', title: 'Neon Drive', artist: 'Wave', album: 'Night', duration: 204 },
                ],
              },
            },
          }),
          { status: 200 },
        );
      }
      if (u.pathname.endsWith('/rest/getPlaylists.view')) {
        return new Response(
          JSON.stringify({
            'subsonic-response': {
              status: 'ok',
              playlists: {
                playlist: [
                  { id: 'pl-chill', name: 'Chill Mix', songCount: 3, duration: 600, owner: 'alice' },
                ],
              },
            },
          }),
          { status: 200 },
        );
      }
      if (u.pathname.endsWith('/rest/getPlaylist.view')) {
        expect(u.searchParams.get('id')).toBe('pl-chill');
        return new Response(
          JSON.stringify({
            'subsonic-response': {
              status: 'ok',
              playlist: {
                id: 'pl-chill',
                name: 'Chill Mix',
                entry: [
                  { id: 'SongBeta', title: 'Sunset', artist: 'LoFi', album: 'Tape', duration: 180 },
                ],
              },
            },
          }),
          { status: 200 },
        );
      }
      return new Response('not found', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const ping = await pingNavidrome(cfg);
    expect(ping).toEqual({
      ok: true,
      version: '1.16.1',
      type: 'navidrome',
      serverVersion: '0.53.3',
      openSubsonic: true,
    });

    const songs = await searchNavidrome(cfg, 'synth', 5);
    expect(songs).toEqual([
      { id: 'SongAlpha', title: 'Neon Drive', artist: 'Wave', album: 'Night', durationSec: 204, uri: 'navidrome://SongAlpha' },
    ]);

    const playlists = await listNavidromePlaylists(cfg);
    expect(playlists).toEqual([
      { id: 'pl-chill', name: 'Chill Mix', songCount: 3, durationSec: 600, owner: 'alice' },
    ]);

    const playlistSongs = await getNavidromePlaylistSongs(cfg, 'pl-chill');
    expect(playlistSongs).toEqual([
      { id: 'SongBeta', title: 'Sunset', artist: 'LoFi', album: 'Tape', durationSec: 180, uri: 'navidrome://SongBeta' },
    ]);
  });

  it('surfaces Subsonic errors without leaking auth query params', async () => {
    const cfg = { navidromeUrl: DEMO_LAN_URL, navidromeUser: 'alice', navidromePassword: DEMO_PASSWORD };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            'subsonic-response': {
              status: 'failed',
              error: { code: 40, message: 'Wrong username or password' },
            },
          }),
          { status: 200 },
        ),
      ),
    );

    await expect(pingNavidrome(cfg)).rejects.toThrow(/Wrong username or password/);
  });
});

describe('TrackResolver navidrome:// and SSRF protection', () => {
  it('resolves navidrome:// URIs to authenticated stream URLs on configured LAN origin', async () => {
    const cfg = makeConfig({
      navidromeUrl: DEMO_LAN_URL,
      navidromeUser: 'alice',
      navidromePassword: DEMO_PASSWORD,
    });
    const resolver = new TrackResolver(cfg, new AudioCache(cfg.cacheDir, cfg.cacheMaxBytes));

    // Security (MED-18): untrusted/remote commands cannot resolve navidrome:// URIs
    await expect(
      resolver.resolve(makeTrack({ source: 'navidrome', url: 'navidrome://TrackCaseMixed' })),
    ).rejects.toThrow(/localmente/);

    const resolved = await resolver.resolve(
      makeTrack({ source: 'navidrome', url: 'navidrome://TrackCaseMixed' }),
      undefined,
      { trustedLocal: true },
    );
    const parsed = new URL(resolved.input);

    expect(parsed.origin).toBe(DEMO_LAN_URL);
    expect(parsed.pathname).toBe('/rest/stream.view');
    expect(parsed.searchParams.get('id')).toBe('TrackCaseMixed');
    expect(parsed.searchParams.get('u')).toBe('alice');
    const salt = parsed.searchParams.get('s') ?? '';
    expect(parsed.searchParams.get('t')).toBe(
      crypto.createHash('md5').update(`${DEMO_PASSWORD}${salt}`, 'utf8').digest('hex'),
    );
  });

  it('allows direct URLs only for the exact configured Navidrome origin and blocks all other LAN/private hosts', async () => {
    const cfg = makeConfig({
      navidromeUrl: DEMO_LAN_URL,
      navidromeUser: 'alice',
      navidromePassword: DEMO_PASSWORD,
    });
    const resolver = new TrackResolver(cfg, new AudioCache(cfg.cacheDir, cfg.cacheMaxBytes));

    // Exact configured LAN origin is permitted for trusted local enqueues, blocked for untrusted remote
    const sameOriginUrl = `${DEMO_LAN_URL}/rest/stream.view?id=demo`;
    await expect(resolver.resolve(makeTrack({ source: 'navidrome', url: sameOriginUrl }))).rejects.toThrow(
      /Host interno bloqueado/,
    );
    const ok = await resolver.resolve(makeTrack({ source: 'navidrome', url: sameOriginUrl }), undefined, {
      trustedLocal: true,
    });
    expect(ok.input).toBe(sameOriginUrl);

    // Other private/LAN hosts, ports, or protocols remain strictly blocked
    const blockedUrls = [
      'http://192.168.1.51:4533/rest/stream.view?id=demo',
      'http://192.168.1.50:8080/secret.mp3',
      'https://192.168.1.50:4533/rest/stream.view?id=demo',
      'http://127.0.0.1:4533/audio.mp3',
      'http://localhost:4533/audio.mp3',
      'http://10.0.0.8/audio.mp3',
      'http://172.16.5.2/audio.mp3',
      'http://169.254.169.254/latest/meta-data/',
      'http://[::1]:4533/audio.mp3',
      'http://nas.local/audio.mp3',
    ];

    for (const blocked of blockedUrls) {
      await expect(resolver.resolve(makeTrack({ source: 'url', url: blocked }))).rejects.toThrow(/Host interno bloqueado/);
    }

    // YouTube source never bypasses SSRF or YouTube domain allowlist even for the configured Navidrome origin
    await expect(
      resolver.resolve(makeTrack({ source: 'youtube', url: `${DEMO_LAN_URL}/watch?v=demo` })),
    ).rejects.toThrow(/URL do YouTube fora dos domínios permitidos|Host interno bloqueado/);
  });

  it('blocks LAN hosts when Navidrome is not configured and rejects navidrome:// URIs', async () => {
    const cfg = makeConfig();
    const resolver = new TrackResolver(cfg, new AudioCache(cfg.cacheDir, cfg.cacheMaxBytes));

    await expect(
      resolver.resolve(makeTrack({ source: 'url', url: `${DEMO_LAN_URL}/audio.mp3` })),
    ).rejects.toThrow(/Host interno bloqueado/);

    await expect(
      resolver.resolve(makeTrack({ source: 'navidrome', url: 'navidrome://song-demo' }), undefined, {
        trustedLocal: true,
      }),
    ).rejects.toThrow(/Navidrome não está configurado/);

    expect(() => assertSafeRemoteUrl('http://192.168.1.50:4533/a.mp3')).toThrow(/Host interno bloqueado/);
  });
});

describe('UI HTTP server Navidrome routes & password masking', () => {
  it('masks navidromePassword in GET /api/settings, preserves it on POST, and exposes Navidrome routes', async () => {
    const tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), 'bp-util-nav-'));
    const controller = new Controller(tmpHome);
    const server = await startUiServer(controller, tmpHome, 0);
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;
    const auth = { 'X-BP-Auth': server.authToken };

    try {
      // Unauthenticated request must be rejected (HIGH-U2)
      const unauthRes = await fetch(`${base}/api/settings`);
      expect(unauthRes.status).toBe(401);

      // Save initial Navidrome credentials
      const saveRes = await fetch(`${base}/api/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...auth },
        body: JSON.stringify({
          navidromeUrl: `${DEMO_LAN_URL}/`,
          navidromeUser: 'alice',
          navidromePassword: DEMO_PASSWORD,
        }),
      });
      expect(saveRes.status).toBe(200);

      // GET /api/settings must NEVER leak plaintext password
      const getRes = await fetch(`${base}/api/settings`, { headers: auth });
      expect(getRes.status).toBe(200);
      const rawText = await getRes.text();
      expect(rawText).not.toContain(DEMO_PASSWORD);
      const settingsJson = JSON.parse(rawText) as Record<string, unknown>;
      expect(settingsJson.navidromeUrl).toBe(DEMO_LAN_URL);
      expect(settingsJson.navidromeUser).toBe('alice');
      expect(settingsJson.navidromePasswordSet).toBe(true);
      expect(settingsJson).not.toHaveProperty('navidromePassword');

      // POST /api/settings with empty or masked password keeps the stored password
      await fetch(`${base}/api/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...auth },
        body: JSON.stringify({ navidromeUser: 'alice', navidromePassword: '••••••••' }),
      });
      const storedAfterMask = await loadSettings(tmpHome);
      expect(storedAfterMask.navidromePassword).toBe(DEMO_PASSWORD);

      await fetch(`${base}/api/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...auth },
        body: JSON.stringify({ navidromeUser: 'alice', navidromePassword: '' }),
      });
      const storedAfterEmpty = await loadSettings(tmpHome);
      expect(storedAfterEmpty.navidromePassword).toBe(DEMO_PASSWORD);

      // Mock upstream Navidrome calls while forwarding local UI server requests
      const realFetch = globalThis.fetch;
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
          const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
          if (urlStr.startsWith(base)) {
            return realFetch(input, init);
          }
          const u = new URL(urlStr);
          if (u.pathname.endsWith('/rest/ping.view')) {
            return new Response(
              JSON.stringify({ 'subsonic-response': { status: 'ok', version: '1.16.1', type: 'navidrome', serverVersion: '0.53.3' } }),
              { status: 200 },
            );
          }
          if (u.pathname.endsWith('/rest/search3.view')) {
            return new Response(
              JSON.stringify({
                'subsonic-response': {
                  status: 'ok',
                  searchResult3: { song: [{ id: 'track-x', title: 'Echoes', artist: 'Band', duration: 150 }] },
                },
              }),
              { status: 200 },
            );
          }
          if (u.pathname.endsWith('/rest/getPlaylists.view')) {
            return new Response(
              JSON.stringify({
                'subsonic-response': {
                  status: 'ok',
                  playlists: { playlist: [{ id: 'pl-fav', name: 'Favorites', songCount: 2, duration: 300 }] },
                },
              }),
              { status: 200 },
            );
          }
          return new Response('not found', { status: 404 });
        }),
      );

      const testRes = await fetch(`${base}/api/navidrome/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...auth },
        body: JSON.stringify({}),
      });
      expect(testRes.status).toBe(200);
      expect(await testRes.json()).toMatchObject({ ok: true, version: '1.16.1', type: 'navidrome' });

      const searchRes = await fetch(`${base}/api/navidrome/search?q=echo`, { headers: auth });
      expect(searchRes.status).toBe(200);
      expect(await searchRes.json()).toEqual({
        songs: [{ id: 'track-x', title: 'Echoes', artist: 'Band', album: null, durationSec: 150, uri: 'navidrome://track-x' }],
      });

      const playlistsRes = await fetch(`${base}/api/navidrome/playlists`, { headers: auth });
      expect(playlistsRes.status).toBe(200);
      expect(await playlistsRes.json()).toEqual({
        playlists: [{ id: 'pl-fav', name: 'Favorites', songCount: 2, durationSec: 300, owner: null }],
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await fs.rm(tmpHome, { recursive: true, force: true }).catch(() => undefined);
    }
  });
});
