import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import type { MusicTrack } from '@backspace/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AudioCache } from './cache.js';
import { Controller } from './controller.js';
import { DlnaRegistry } from './dlna.js';
import { assertSafeRemoteUrl, parseYtdlpMeta, TrackResolver } from './resolver.js';
import { isLocalHost, startUiServer } from './server.js';
import { buildConfig, DEFAULT_SETTINGS, loadSettings, normalizeSettings, type Settings } from './settings.js';
import { ffmpegAsset, ytdlpAssetName } from './tools.js';
import { UI_HTML } from './ui.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('settings', () => {
  it('normalizes url and keeps existing key when empty or masked', () => {
    const base = { ...DEFAULT_SETTINGS, apiKey: 'bp_old' };
    const s = normalizeSettings({ baseUrl: ' https://x.com/// ', apiKey: '' }, base);
    expect(s.baseUrl).toBe('https://x.com');
    expect(s.apiKey).toBe('bp_old');

    expect(normalizeSettings({ apiKey: '••••••••••••' }, base).apiKey).toBe('bp_old');
    expect(normalizeSettings({ apiKey: '******' }, base).apiKey).toBe('bp_old');
    expect(normalizeSettings({ apiKey: ' bp_new ' }, base).apiKey).toBe('bp_new');
  });

  it('rejects non-http url', () => {
    expect(() => normalizeSettings({ baseUrl: 'ftp://x' })).toThrow();
    expect(() => normalizeSettings({ bridgeBotAvatarUrl: 'javascript:alert(1)' })).toThrow();
  });

  it('normalizes updateChannel, discordBotToken masking, dlnaManualUrls, and bridge volumes', () => {
    const base: Settings = {
      ...DEFAULT_SETTINGS,
      updateChannel: 'stable',
      discordBotToken: 'secret-discord-token',
    };

    const s1 = normalizeSettings(
      {
        updateChannel: 'alpha',
        discordBotToken: '••••••••••••',
        dlnaManualUrls: [
          ' http://192.168.1.25:8200/rootDesc.xml ',
          'http://100.64.10.2:8200/desc.xml',
          'http://nas.local:8200/desc.xml',
          'http://8.8.8.8/desc.xml',
          'http://127.0.0.1:8200/desc.xml',
          'http://169.254.169.254/latest/meta-data/',
          'http://192.168.1.25:8200/rootDesc.xml',
        ],
        discordToBalacopapoVolume: 260,
        balacopapoToDiscordVolume: 0,
        bridgeBotName: '  Ponte da Galera  ',
        bridgeBotAvatarUrl: 'https://cdn.example.com/bridge.png',
        discordGuildId: ' 123456 ',
        discordChannelId: ' 789012 ',
        bridgeBalacopapoChannelId: ' ch-1 ',
      },
      base,
    );

    expect(s1.updateChannel).toBe('alpha');
    expect(s1.discordBotToken).toBe('secret-discord-token');
    expect(s1.dlnaManualUrls).toEqual([
      'http://192.168.1.25:8200/rootDesc.xml',
      'http://100.64.10.2:8200/desc.xml',
      'http://nas.local:8200/desc.xml',
    ]);
    expect(s1.discordToBalacopapoVolume).toBe(200);
    expect(s1.balacopapoToDiscordVolume).toBe(0);
    expect(s1.bridgeBotName).toBe('Ponte da Galera');
    expect(s1.bridgeBotAvatarUrl).toBe('https://cdn.example.com/bridge.png');
    expect(s1.discordGuildId).toBe('123456');
    expect(s1.discordChannelId).toBe('789012');
    expect(s1.bridgeBalacopapoChannelId).toBe('ch-1');

    const s2 = normalizeSettings(
      {
        discordBotToken: '  new-bot-token  ',
        discordToBalacopapoVolume: -15,
        balacopapoToDiscordVolume: Number.NaN,
      },
      s1,
    );
    expect(s2.discordBotToken).toBe('new-bot-token');
    expect(s2.discordToBalacopapoVolume).toBe(0);
    expect(s2.balacopapoToDiscordVolume).toBe(0);
  });
});

describe('tools', () => {
  it('picks assets per platform', () => {
    expect(ytdlpAssetName('win32', 'x64')).toBe('yt-dlp.exe');
    expect(ytdlpAssetName('linux', 'arm64')).toBe('yt-dlp_linux_aarch64');
    expect(ffmpegAsset('linux', 'x64')).toContain('linux64-gpl.tar.xz');
    expect(ffmpegAsset('win32', 'x64')).toContain('win64-gpl.zip');
  });
});

describe('resolver DLNA, ytsearch1, and allowed origins', () => {
  it('accepts Set of allowed origins while keeping SSRF and credential guards strict', () => {
    const allowed = new Set(['http://192.168.1.25:8200', 'http://100.64.10.2:8200']);
    expect(assertSafeRemoteUrl('http://192.168.1.25:8200/Media/1.flac', allowed)).toBe(
      'http://192.168.1.25:8200/Media/1.flac',
    );
    expect(assertSafeRemoteUrl('http://100.64.10.2:8200/Media/1.flac', allowed)).toBe(
      'http://100.64.10.2:8200/Media/1.flac',
    );
    expect(() => assertSafeRemoteUrl('http://192.168.1.26:8200/Media/1.flac', allowed)).toThrow(
      /Host interno bloqueado/,
    );
    expect(() => assertSafeRemoteUrl('http://127.0.0.1:8200/Media/1.flac', allowed)).toThrow(
      /Host interno bloqueado/,
    );
    // Unallowlisted CGNAT/Tailscale 100.64.0.0/10 hosts must be blocked
    expect(() => assertSafeRemoteUrl('http://100.64.10.3:8200/Media/1.flac', allowed)).toThrow(
      /Host interno bloqueado/,
    );
    expect(() => assertSafeRemoteUrl('http://100.127.255.1/a.mp3')).toThrow(
      /Host interno bloqueado/,
    );
    // Adjacent public IPs outside 100.64.0.0/10 remain permitted
    expect(assertSafeRemoteUrl('https://100.63.1.1/a.mp3')).toBe('https://100.63.1.1/a.mp3');
    expect(assertSafeRemoteUrl('https://100.128.0.1/a.mp3')).toBe('https://100.128.0.1/a.mp3');

    // Embedded credentials and '@' in authority are rejected unconditionally
    expect(() => assertSafeRemoteUrl('https://user:pass@example.com/a.mp3')).toThrow(
      /Credenciais embutidas/,
    );
    expect(() => assertSafeRemoteUrl('http://@example.com/a.mp3')).toThrow(
      /Credenciais embutidas/,
    );
    expect(() => assertSafeRemoteUrl('http://user:pass@192.168.1.25:8200/Media/1.flac', allowed)).toThrow(
      /Credenciais embutidas/,
    );
    expect(() => assertSafeRemoteUrl('http://user:pass@100.64.10.2:8200/Media/1.flac', allowed)).toThrow(
      /Credenciais embutidas/,
    );
  });

  it('resolves dlna:// URIs through DlnaRegistry and validates ytsearch1 queries', async () => {
    const cfg = buildConfig(
      { ...DEFAULT_SETTINGS, baseUrl: 'https://chat.example.com', apiKey: 'bp_key' },
      { ytdlpPath: '/bin/yt-dlp', ffmpegPath: '/bin/ffmpeg' },
      path.join(os.tmpdir(), 'bp-app-test'),
    );
    const dlna = new DlnaRegistry();
    vi.spyOn(dlna, 'get').mockReturnValue({
      id: 'srv1',
      name: 'MiniDLNA',
      manufacturer: null,
      locationUrl: 'http://192.168.1.25:8200/rootDesc.xml',
      controlUrl: 'http://192.168.1.25:8200/ctl/ContentDir',
      origin: 'http://192.168.1.25:8200',
    });
    vi.spyOn(dlna, 'allowedOrigins').mockReturnValue(new Set(['http://192.168.1.25:8200']));
    vi.spyOn(dlna, 'resolveUri').mockResolvedValue({
      id: 'item1',
      parentId: '0',
      title: 'Faixa FLAC',
      artist: 'Banda',
      album: 'Album',
      durationSec: 215,
      thumbnailUrl: 'http://192.168.1.25:8200/art/1.jpg',
      streamUrl: 'http://192.168.1.25:8200/MediaItems/1.flac',
      uri: 'dlna://srv1/item1',
    });

    const resolver = new TrackResolver(cfg, new AudioCache(cfg.cacheDir, cfg.cacheMaxBytes), dlna);
    const track: MusicTrack = {
      id: 't1',
      title: 'Faixa FLAC',
      source: 'dlna',
      url: 'dlna://srv1/item1',
      requestedByUserId: 'u1',
      requestedByName: 'User',
      addedAt: 0,
    };

    const resolved = await resolver.resolve(track);
    expect(resolved.input).toBe('http://192.168.1.25:8200/MediaItems/1.flac');
    expect(resolved.meta).toEqual({
      title: 'Faixa FLAC',
      artist: 'Banda',
      durationSec: 215,
      thumbnailUrl: 'http://192.168.1.25:8200/art/1.jpg',
    });

    // Rejects invalid ytsearch1 queries (empty, too long, control chars)
    await expect(
      resolver.resolve({ ...track, source: 'youtube', url: 'ytsearch1:   ' }),
    ).rejects.toThrow(/Consulta de busca/);
    await expect(
      resolver.resolve({ ...track, source: 'youtube', url: `ytsearch1:${'a'.repeat(200)}` }),
    ).rejects.toThrow(/Consulta de busca/);
    await expect(
      resolver.resolve({ ...track, source: 'youtube', url: 'ytsearch1:hello\nworld' }),
    ).rejects.toThrow(/Consulta de busca/);

    // Parses yt-dlp playlist wrapper returned for ytsearch1:
    expect(
      parseYtdlpMeta(
        JSON.stringify({
          _type: 'playlist',
          title: 'search query',
          entries: [{ title: 'Matched Song', uploader: 'Artist', duration: 184.7, thumbnail: 'https://img/1.jpg' }],
        }),
      ),
    ).toEqual({
      title: 'Matched Song',
      artist: 'Artist',
      durationSec: 185,
      thumbnailUrl: 'https://img/1.jpg',
    });
  });
});

describe('ui server', () => {
  it('only accepts local hosts', () => {
    expect(isLocalHost('127.0.0.1:47821', 47821)).toBe(true);
    expect(isLocalHost('evil.com:47821', 47821)).toBe(false);
  });

  it('has valid inline JavaScript and AudioWorklet source in UI_HTML', () => {
    const match = UI_HTML.match(/<script>([\s\S]*?)<\/script>/);
    expect(match?.[1]).toBeTruthy();
    expect(() => new vm.Script(match![1]!)).not.toThrow();
    expect(UI_HTML).toContain('id="btnShuffleQueue"');
    expect(UI_HTML).toContain("sendControl('queue_shuffle')");
    expect(UI_HTML).toContain("sendControl('queue_jump'");
    expect(UI_HTML).toContain("sendControl('queue_play_next'");

    // Extract and syntax-check BRIDGE_WORKLET_SOURCE as standalone JS too
    const ctx = vm.createContext({});
    const workletMatch = match![1]!.match(/const BRIDGE_WORKLET_SOURCE = (\[[\s\S]*?\]\.join\([^)]*\));/);
    expect(workletMatch?.[1]).toBeTruthy();
    const workletCode = vm.runInContext(workletMatch![1]!, ctx) as string;
    expect(workletCode).toContain('bridge-playback');
    expect(workletCode).toContain('bridge-capture');
    expect(() => new vm.Script(workletCode)).not.toThrow();
  });

  it('serves blob-capable CSP, masks discordBotToken in GET /api/settings, and protects /ws/bridge', async () => {
    const tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), 'bp-util-app-'));
    const controller = new Controller(tmpHome);
    vi.spyOn(controller.updater, 'checkNow').mockImplementation(async () => controller.updater.getSnapshot());
    const server = await startUiServer(controller, tmpHome, 0);
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    try {
      const htmlRes = await fetch(`${base}/`);
      expect(htmlRes.status).toBe(200);
      const csp = htmlRes.headers.get('content-security-policy') ?? '';
      expect(csp).toContain("script-src 'self' 'unsafe-inline' blob:");
      expect(csp).toContain("worker-src 'self' blob:");

      const saveRes = await fetch(`${base}/api/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          discordBotToken: 'super-secret-discord-token',
          updateChannel: 'alpha',
          discordToBalacopapoVolume: 135,
          balacopapoToDiscordVolume: 85,
        }),
      });
      expect(saveRes.status).toBe(200);

      const getRes = await fetch(`${base}/api/settings`);
      expect(getRes.status).toBe(200);
      const raw = await getRes.text();
      expect(raw).not.toContain('super-secret-discord-token');
      const json = JSON.parse(raw) as Record<string, unknown>;
      expect(json.discordTokenSet).toBe(true);
      expect(json.updateChannel).toBe('alpha');
      expect(json.discordToBalacopapoVolume).toBe(135);
      expect(json.balacopapoToDiscordVolume).toBe(85);
      expect(json).not.toHaveProperty('discordBotToken');

      const stored = await loadSettings(tmpHome);
      expect(stored.discordBotToken).toBe('super-secret-discord-token');

      // Update channel route persists & returns snapshot
      const chRes = await fetch(`${base}/api/update/channel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel: 'stable' }),
      });
      expect(chRes.status).toBe(200);
      const snap = (await chRes.json()) as { channel: string };
      expect(snap.channel).toBe('stable');

      // WebSocket upgrade with evil Origin must be rejected (403)
      const wsStatus = await new Promise<number>((resolve, reject) => {
        const req = http.request({
          host: '127.0.0.1',
          port,
          path: '/ws/bridge',
          headers: {
            Host: `127.0.0.1:${port}`,
            Origin: 'https://evil.example',
            Upgrade: 'websocket',
            Connection: 'Upgrade',
            'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
            'Sec-WebSocket-Version': '13',
          },
        });
        req.on('response', (res) => resolve(res.statusCode ?? 0));
        req.on('upgrade', (_res, sock) => {
          sock.destroy();
          resolve(101);
        });
        req.on('error', reject);
        req.end();
      });
      expect(wsStatus).toBe(403);
    } finally {
      controller.updater.stopScheduler();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await fs.rm(tmpHome, { recursive: true, force: true }).catch(() => undefined);
    }
  });
});

describe('controller scopes, queue_move, and enqueue', () => {
  it('accepts voice_bridge scope on test() and rejects keys without music or voice_bridge', async () => {
    const tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), 'bp-util-ctrl-'));
    const controller = new Controller(tmpHome);
    const settings: Settings = { ...DEFAULT_SETTINGS, baseUrl: 'https://chat.example.com', apiKey: 'bp_test' };

    try {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () =>
          new Response(
            JSON.stringify({
              space: { id: 'sp-1', name: 'Espaço Demo' },
              key: { id: 'k-1', name: 'Bridge Only', scopes: ['voice_bridge'] },
              voiceChannels: [{ id: 'vc-1', name: 'Geral' }],
            }),
            { status: 200 },
          ),
        ),
      );
      const info = await controller.test(settings);
      expect(info.key.scopes).toEqual(['voice_bridge']);

      vi.stubGlobal(
        'fetch',
        vi.fn(async () =>
          new Response(
            JSON.stringify({
              space: { id: 'sp-1', name: 'Espaço Demo' },
              key: { id: 'k-2', name: 'Empty', scopes: [] },
              voiceChannels: [],
            }),
            { status: 200 },
          ),
        ),
      );
      await expect(controller.test(settings)).rejects.toThrow(/music.*voice_bridge/);
    } finally {
      controller.updater.stopScheduler();
      await fs.rm(tmpHome, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('parses queue_move payloads and turns plain text into ytsearch1: on enqueue', async () => {
    const tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), 'bp-util-qmove-'));
    const controller = new Controller(tmpHome);
    const received: Array<{ type: string; payload?: Record<string, unknown> }> = [];
    const fakePlayer = {
      handleCommand: vi.fn(async (cmd: { type: string; payload?: Record<string, unknown> }) => {
        received.push(cmd);
      }),
    };
    (controller as unknown as { players: Map<string, unknown> }).players.set('vc-1', fakePlayer);

    try {
      await controller.control('vc-1', 'queue_move', 'track:with:colons:2');
      expect(received[0]).toMatchObject({
        type: 'queue_move',
        payload: { trackId: 'track:with:colons', toIndex: 2 },
      });

      await controller.control('vc-1', 'queue_play_next', 'trk-9');
      expect(received[1]).toMatchObject({
        type: 'queue_play_next',
        payload: { trackId: 'trk-9' },
      });

      await controller.control('vc-1', 'queue_jump', 'trk-7');
      expect(received[2]).toMatchObject({
        type: 'queue_jump',
        payload: { trackId: 'trk-7', nextTrackId: 'trk-7' },
      });

      await controller.control('vc-1', 'queue_shuffle');
      expect(received[3]).toMatchObject({
        type: 'queue_shuffle',
        payload: {},
      });

      await controller.enqueue('vc-1', 'daft punk around the world');
      expect(received[4]).toMatchObject({
        type: 'play',
        payload: {
          track: {
            source: 'youtube',
            url: 'ytsearch1:daft punk around the world',
            title: 'daft punk around the world',
          },
        },
      });

      await controller.enqueue('vc-1', 'dlna://srv1/track42', 'Minha Faixa', {
        artist: 'Artista',
        durationSec: 180,
        playNext: true,
      });
      expect(received[5]).toMatchObject({
        type: 'play',
        payload: {
          playNext: true,
          track: {
            source: 'dlna',
            url: 'dlna://srv1/track42',
            title: 'Minha Faixa',
            artist: 'Artista',
            durationSec: 180,
          },
        },
      });

      await expect(controller.enqueue('vc-1', 'C:\\nao-existe\\faixa.mp3')).rejects.toThrow(/não encontrado/);
      await expect(controller.enqueue('vc-1', '/nao-existe/faixa.mp3')).rejects.toThrow(/não encontrado/);
    } finally {
      controller.updater.stopScheduler();
      await fs.rm(tmpHome, { recursive: true, force: true }).catch(() => undefined);
    }
  });
});
