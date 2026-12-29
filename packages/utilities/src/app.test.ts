import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import type { MusicTrack } from '@backspace/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BalacopapoApi, ChannelOccupiedError } from './api.js';
import { AudioCache } from './cache.js';
import { Controller } from './controller.js';
import { DlnaRegistry } from './dlna.js';
import { assertSafeRemoteUrl, parseYtdlpMeta, TrackResolver } from './resolver.js';
import { isLocalHost, startUiServer } from './server.js';
import {
  buildConfig,
  DEFAULT_SETTINGS,
  loadSettings,
  loadSettingsStore,
  normalizeSettings,
  saveSettings,
  saveSettingsStore,
  type Settings,
} from './settings.js';
import { ffmpegAsset, ytdlpAssetName } from './tools.js';
import * as toolsModule from './tools.js';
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

  it('migrates v1 settings.json to v2 losslessly, preserves inactive profiles on saveSettings, and never overwrites saved values with env', async () => {
    const tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), 'bp-util-v1v2-'));
    try {
      const { settingsFile } = await import('./paths.js');
      await fs.mkdir(path.dirname(settingsFile(tmpHome)), { recursive: true });
      await fs.writeFile(
        settingsFile(tmpHome),
        JSON.stringify({
          baseUrl: 'https://espaco-antigo.example.com',
          apiKey: 'bp_saved_key',
          channelIds: ['vc-10', 'vc-20'],
          botName: 'Bot Antigo',
          botAvatarUrl: 'https://cdn.example.com/bot.png',
          cacheMaxMb: 4096,
          idleLeaveSec: 600,
          navidromeUrl: 'https://nav.example.com',
          navidromeUser: 'saved-user',
          navidromePassword: 'saved-nav-password',
          updateChannel: 'alpha',
          dlnaManualUrls: ['http://192.168.1.40:8200/rootDesc.xml'],
          discordBotToken: 'discord-saved-token',
          discordGuildId: 'guild-1',
          discordChannelId: 'dch-1',
          bridgeBalacopapoChannelId: 'vc-10',
          discordToBalacopapoVolume: 125,
          balacopapoToDiscordVolume: 75,
          bridgeBotName: 'Ponte Antiga',
          bridgeBotAvatarUrl: 'https://cdn.example.com/bridge.png',
        }),
      );

      const env: NodeJS.ProcessEnv = {
        BALACOPAPO_URL: 'https://env-should-not-overwrite.example.com',
        BALACOPAPO_API_KEY: 'bp_env_key',
        DISCORD_BOT_TOKEN: 'discord-env-token',
        NAVIDROME_URL: 'https://env-nav.example.com',
        NAVIDROME_USER: 'env-user',
        NAVIDROME_PASSWORD: 'env-password',
      };

      const store = await loadSettingsStore(tmpHome, env);
      expect(store.version).toBe(2);
      expect(store.profiles).toHaveLength(1);
      expect(store.activeProfileId).toBe(store.profiles[0]!.id);
      expect(store.profiles[0]).toMatchObject({
        name: 'Bot Antigo',
        baseUrl: 'https://espaco-antigo.example.com',
        apiKey: 'bp_saved_key',
        channelIds: ['vc-10', 'vc-20'],
        botName: 'Bot Antigo',
        botAvatarUrl: 'https://cdn.example.com/bot.png',
        discordBotToken: 'discord-saved-token',
        discordGuildId: 'guild-1',
        discordChannelId: 'dch-1',
        bridgeBalacopapoChannelId: 'vc-10',
        discordToBalacopapoVolume: 125,
        balacopapoToDiscordVolume: 75,
        bridgeBotName: 'Ponte Antiga',
        bridgeBotAvatarUrl: 'https://cdn.example.com/bridge.png',
      });
      expect(store.navidromeUrl).toBe('https://nav.example.com');
      expect(store.navidromeUser).toBe('saved-user');
      expect(store.navidromePassword).toBe('saved-nav-password');
      expect(store.updateChannel).toBe('alpha');
      expect(store.dlnaManualUrls).toEqual(['http://192.168.1.40:8200/rootDesc.xml']);

      // Add second inactive profile and verify saveSettings preserves it intact
      const secondProfile = {
        ...store.profiles[0]!,
        id: 'prof-2',
        name: 'Espaço Secundário',
        baseUrl: 'https://segundo.example.com',
        apiKey: 'bp_second_secret',
        discordBotToken: 'discord-second-secret',
      };
      await saveSettingsStore(
        {
          ...store,
          profiles: [store.profiles[0]!, secondProfile],
        },
        tmpHome,
      );

      const loadedActive = await loadSettings(tmpHome, env);
      await saveSettings({ ...loadedActive, botName: 'Bot Renomeado', cacheMaxMb: 8192 }, tmpHome);

      const afterSave = await loadSettingsStore(tmpHome, {});
      expect(afterSave.profiles).toHaveLength(2);
      expect(afterSave.profiles[0]!.botName).toBe('Bot Renomeado');
      expect(afterSave.cacheMaxMb).toBe(8192);
      expect(afterSave.profiles[1]).toEqual(secondProfile);
    } finally {
      await fs.rm(tmpHome, { recursive: true, force: true }).catch(() => undefined);
    }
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

    // Security (MED-18): untrusted/remote commands cannot enqueue dlna:// URIs
    await expect(resolver.resolve(track)).rejects.toThrow(/localmente/);

    const resolved = await resolver.resolve(track, undefined, { trustedLocal: true });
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

  it('has valid inline JavaScript and AudioWorklet source in UI_HTML', async () => {
    const match = UI_HTML.match(/<script>([\s\S]*?)<\/script>/);
    expect(match?.[1]).toBeTruthy();
    expect(() => new vm.Script(match![1]!)).not.toThrow();
    expect(UI_HTML).toContain('id="btnShuffleQueue"');
    expect(UI_HTML).toContain("sendControl('queue_shuffle')");
    expect(UI_HTML).toContain("sendControl('queue_jump'");
    expect(UI_HTML).toContain("sendControl('queue_play_next'");
    expect(UI_HTML).toContain('id="quickProfileSelect"');
    expect(UI_HTML).toContain('room.engine');
    expect(UI_HTML).not.toContain('window.RTCPeerConnection =');
    expect(UI_HTML).toContain('completedGen');
    expect(UI_HTML).toContain('endingGen');
    expect(UI_HTML).toContain('this.audio.load()');
    expect(UI_HTML).toContain('refreshSeq');
    expect(UI_HTML).toContain('id="updateToast"');
    expect(UI_HTML).toContain('id="btnToastApply"');
    expect(UI_HTML).toContain('id="btnToastLater"');
    expect(UI_HTML).toContain('id="backupPassword"');
    expect(UI_HTML).toContain('id="btnExportConfig"');
    expect(UI_HTML).toContain('id="btnImportConfig"');
    expect(UI_HTML).not.toMatch(/servidor/i);

    // Inno Setup Windows installer must include Maintenance Mode (Update / Repair / Uninstall) & clean upgrade hooks
    const issPath = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../packaging/windows/balacopapo-utilidades.iss');
    const issContent = await fs.readFile(issPath, 'utf8');
    expect(issContent).toContain('Atualizar instalação (Recomendado)');
    expect(issContent).toContain('Reparar instalação (Reinstalar arquivos e atalhos)');
    expect(issContent).toContain('Desinstalar o {#MyAppName}');
    expect(issContent).toContain('[InstallDelete]');
    expect(issContent).toContain('PrepareToInstall');
    expect(issContent).toContain('ShouldAutoLaunchAfterSilentUpdate');

    // Extract and syntax-check BRIDGE_WORKLET_SOURCE as standalone JS too
    const ctx = vm.createContext({});
    const workletMatch = match![1]!.match(/const BRIDGE_WORKLET_SOURCE = (\[[\s\S]*?\]\.join\([^)]*\));/);
    expect(workletMatch?.[1]).toBeTruthy();
    const workletCode = vm.runInContext(workletMatch![1]!, ctx) as string;
    expect(workletCode).toContain('bridge-playback');
    expect(workletCode).toContain('bridge-capture');
    expect(() => new vm.Script(workletCode)).not.toThrow();

    // Extract and execute mungeStereoOpusSdp across multi m=audio, missing fmtp, dedupe, and stereo=false
    const sdpFnMatch = match![1]!.match(
      /function buildOpusFmtpParams[\s\S]*?function mungeStereoOpusSdp[\s\S]*?\n\}/,
    );
    expect(sdpFnMatch?.[0]).toBeTruthy();
    const sdpCtx = vm.createContext({});
    vm.runInContext(sdpFnMatch![0]!, sdpCtx);
    const munge = sdpCtx.mungeStereoOpusSdp as (sdp: string, maxBitrateBps: number, stereo: boolean) => string;

    const multiAudioSdp = [
      'v=0',
      'm=audio 9 UDP/TLS/RTP/SAVPF 111 0',
      'a=rtpmap:111 OPUS/48000/2',
      'a=fmtp:111 minptime=10;useinbandfec=1;stereo=0;stereo=1;usedtx=1',
      'm=audio 9 UDP/TLS/RTP/SAVPF 111',
      'a=rtpmap:111 opus/48000/2',
    ].join('\r\n');

    const stereoResult = munge(multiAudioSdp, 510000, true);
    const stereoSections = stereoResult.split('m=audio').slice(1);
    expect(stereoSections).toHaveLength(2);
    for (const sec of stereoSections) {
      expect(sec).toContain('stereo=1');
      expect(sec).toContain('sprop-stereo=1');
      expect(sec).toContain('usedtx=0');
      expect(sec).toContain('maxaveragebitrate=510000');
      expect(sec.match(/stereo=1/g)).toHaveLength(2); // stereo=1 + sprop-stereo=1 (no duplicate stereo=0)
      expect(sec).not.toContain('stereo=0');
    }

    const monoResult = munge(stereoResult, 128000, false);
    const monoSections = monoResult.split('m=audio').slice(1);
    expect(monoSections).toHaveLength(2);
    for (const sec of monoSections) {
      expect(sec).toContain('stereo=0');
      expect(sec).toContain('usedtx=0');
      expect(sec).toContain('maxaveragebitrate=128000');
      expect(sec).not.toContain('sprop-stereo=1');
      expect(sec).not.toContain('stereo=1');
    }

    // Extract WebVoiceEngine and verify completedGen resets on sessionId change (e.g. after POST /api/start)
    const engineMatch = match![1]!.match(/class WebVoiceEngine \{[\s\S]*?\n\}/);
    expect(engineMatch?.[0]).toBeTruthy();
    const playedUrls: string[] = [];
    const loadCalls: number[] = [];
    const fakeAudio = {
      src: '',
      paused: true,
      ended: false,
      currentTime: 0,
      preload: '',
      listeners: new Map<string, Array<() => void>>(),
      addEventListener(ev: string, fn: () => void) {
        const list = this.listeners.get(ev) ?? [];
        list.push(fn);
        this.listeners.set(ev, list);
      },
      getAttribute(k: string) {
        return k === 'src' ? this.src : null;
      },
      removeAttribute(k: string) {
        if (k === 'src') this.src = '';
      },
      load() {
        loadCalls.push(1);
      },
      async play() {
        this.paused = false;
        playedUrls.push(this.src);
      },
      pause() {
        this.paused = true;
      },
    };
    const engCtx = vm.createContext({
      window: {
        AudioContext: class {
          state = 'running';
          currentTime = 0;
          async resume() {}
          createGain() {
            return {
              gain: { value: 1, setTargetAtTime() {} },
              connect() {},
              channelCount: 2,
              channelCountMode: 'explicit',
              channelInterpretation: 'speakers',
            };
          }
          createMediaStreamDestination() {
            return { stream: { getAudioTracks: () => [{}] }, channelCount: 2, channelCountMode: 'explicit' };
          }
          createMediaElementSource() {
            return { connect() {} };
          }
        },
      },
      document: { createElement: () => fakeAudio },
      fetch: async () => ({ ok: true }),
      authHeaders: (h?: Record<string, string>) => h ?? {},
      api: async () => ({}),
      refresh: async () => {},
      showBox: () => {},
      encodeURIComponent,
      setInterval,
      clearInterval,
    });
    vm.runInContext(`${engineMatch![0]}\nglobalThis.WebVoiceEngine = WebVoiceEngine;`, engCtx);
    const EngineCtor = engCtx.WebVoiceEngine as new (id: string) => {
      sessionId: string | null;
      room: unknown;
      completedGen: number;
      playingGen: number;
      ensureAudioGraph: () => void;
      notifyEnded: (gen: number, failed: boolean) => Promise<void>;
      sync: (p: Record<string, unknown>) => void;
    };
    const eng = new EngineCtor('vc-1');
    eng.ensureAudioGraph();
    eng.room = {};
    eng.sync({ sessionId: 'sess-1', wantConnected: true, hasInput: true, status: 'playing', generation: 3, volume: 80 });
    expect(playedUrls).toEqual(['/api/channels/vc-1/stream?gen=3']);
    await eng.notifyEnded(3, false);
    expect(eng.completedGen).toBe(3);

    // Without sessionId change, gen=1 <= completedGen=3 would be ignored; with new sessionId from POST /api/start, it resets and plays!
    eng.sync({ sessionId: 'sess-2', wantConnected: true, hasInput: true, status: 'playing', generation: 1, volume: 80 });
    expect(eng.sessionId).toBe('sess-2');
    expect(eng.completedGen).toBe(-1);
    expect(eng.playingGen).toBe(1);
    expect(playedUrls).toEqual(['/api/channels/vc-1/stream?gen=3', '/api/channels/vc-1/stream?gen=1']);
    expect(loadCalls.length).toBeGreaterThanOrEqual(2);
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
        headers: { 'Content-Type': 'application/json', 'X-BP-Auth': server.authToken },
        body: JSON.stringify({
          discordBotToken: 'super-secret-discord-token',
          updateChannel: 'alpha',
          discordToBalacopapoVolume: 135,
          balacopapoToDiscordVolume: 85,
        }),
      });
      expect(saveRes.status).toBe(200);

      const getRes = await fetch(`${base}/api/settings`, { headers: { 'X-BP-Auth': server.authToken } });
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
        headers: { 'Content-Type': 'application/json', 'X-BP-Auth': server.authToken },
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

  it('supports profile CRUD, quick switch with Discord bridge isolation, shared globals, and strict secret masking', async () => {
    const tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), 'bp-util-profiles-'));
    const controller = new Controller(tmpHome);
    vi.spyOn(controller.updater, 'checkNow').mockImplementation(async () => controller.updater.getSnapshot());
    vi.spyOn(toolsModule, 'ensureTools').mockResolvedValue({ ytdlpPath: 'yt-dlp', ffmpegPath: 'ffmpeg' });
    const server = await startUiServer(controller, tmpHome, 0);
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    const releasedChannels: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.startsWith(`${base}/`)) {
          const parsed = new URL(url);
          const payload = await new Promise<{ status: number; body: string }>((resolve, reject) => {
            const req = http.request(
              {
                host: '127.0.0.1',
                port,
                path: `${parsed.pathname}${parsed.search}`,
                method: init?.method ?? 'GET',
                headers: init?.headers as Record<string, string> | undefined,
              },
              (res) => {
                let data = '';
                res.on('data', (c) => {
                  data += c;
                });
                res.on('end', () => resolve({ status: res.statusCode ?? 200, body: data }));
              },
            );
            req.on('error', reject);
            if (typeof init?.body === 'string') req.write(init.body);
            req.end();
          });
          return new Response(payload.body, { status: payload.status });
        }
        if (url.endsWith('/api/spaces/bot/info')) {
          const key = (init?.headers as Record<string, string> | undefined)?.['X-Api-Key'];
          return new Response(
            JSON.stringify({
              space: { id: key === 'bp_key_two' ? 'sp-2' : 'sp-1', name: key === 'bp_key_two' ? 'Segundo Espaço' : 'Primeiro Espaço' },
              key: { id: key === 'bp_key_two' ? 'k-2' : 'k-1', name: 'Key', scopes: ['music', 'voice_bridge'] },
              voiceChannels: [{ id: key === 'bp_key_two' ? 'vc-2' : 'vc-1', name: 'Geral' }],
            }),
            { status: 200 },
          );
        }
        if (url.includes('/release')) {
          releasedChannels.push(url);
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        if (url.endsWith('/commands')) {
          return new Response(JSON.stringify({ commands: [] }), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }),
    );

    try {
      // Configure Profile 1 + shared Navidrome globals
      await fetch(`${base}/api/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-BP-Auth': server.authToken },
        body: JSON.stringify({
          profileName: 'Espaço Um',
          baseUrl: 'https://one.example.com',
          apiKey: 'bp_key_one',
          botName: 'Bot Um',
          discordBotToken: 'discord-secret-1',
          discordGuildId: 'guild-1',
          discordChannelId: 'dch-1',
          bridgeBalacopapoChannelId: 'vc-1',
          navidromeUrl: 'https://nav.shared.example.com',
          navidromeUser: 'shared-nav',
          navidromePassword: 'nav-secret-password',
        }),
      });

      // Create Profile 2 with distinct Discord bridge & credentials (activate=false)
      const createRes = await fetch(`${base}/api/profiles`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-BP-Auth': server.authToken },
        body: JSON.stringify({
          name: 'Espaço Dois',
          baseUrl: 'https://two.example.com',
          apiKey: 'bp_key_two',
          botName: 'Bot Dois',
          discordBotToken: 'discord-secret-2',
          discordGuildId: 'guild-2',
          discordChannelId: 'dch-2',
          bridgeBalacopapoChannelId: 'vc-2',
          discordToBalacopapoVolume: 150,
          activate: false,
        }),
      });
      expect(createRes.status).toBe(200);
      const createRaw = await createRes.text();
      expect(createRaw).not.toContain('bp_key_one');
      expect(createRaw).not.toContain('bp_key_two');
      expect(createRaw).not.toContain('discord-secret-1');
      expect(createRaw).not.toContain('discord-secret-2');
      const createdJson = JSON.parse(createRaw) as {
        activeProfileId: string;
        profile: { id: string; hasApiKey: boolean; discordTokenSet: boolean };
        profiles: Array<{ id: string }>;
      };
      expect(createdJson.profiles).toHaveLength(2);
      expect(createdJson.profile.hasApiKey).toBe(true);
      expect(createdJson.profile.discordTokenSet).toBe(true);
      const prof2Id = createdJson.profile.id;

      // Connect Profile 1
      const startRes = await fetch(`${base}/api/start`, { method: 'POST', headers: { 'X-BP-Auth': server.authToken } });
      expect(startRes.status).toBe(200);
      expect(controller.status().space).toBe('Primeiro Espaço');

      // Activate Profile 2 -> stops Profile 1 (releasing lock) and connects Profile 2
      const actRes = await fetch(`${base}/api/profiles/${prof2Id}/activate`, { method: 'POST', headers: { 'X-BP-Auth': server.authToken } });
      expect(actRes.status).toBe(200);
      const actJson = (await actRes.json()) as { activeProfileId: string; status: { space: string } };
      expect(actJson.activeProfileId).toBe(prof2Id);
      expect(actJson.status.space).toBe('Segundo Espaço');
      expect(releasedChannels.some((u) => u.includes('/vc-1/release'))).toBe(true);

      // Verify GET /api/settings reflects Profile 2 bridge + shared Navidrome, with zero secrets
      const settingsRes = await fetch(`${base}/api/settings`, { headers: { 'X-BP-Auth': server.authToken } });
      const settingsRaw = await settingsRes.text();
      expect(settingsRaw).not.toContain('bp_key_two');
      expect(settingsRaw).not.toContain('discord-secret-2');
      expect(settingsRaw).not.toContain('nav-secret-password');
      const settingsJson = JSON.parse(settingsRaw) as Record<string, unknown>;
      expect(settingsJson.activeProfileName).toBe('Espaço Dois');
      expect(settingsJson.discordGuildId).toBe('guild-2');
      expect(settingsJson.discordToBalacopapoVolume).toBe(150);
      expect(settingsJson.navidromeUrl).toBe('https://nav.shared.example.com');
      expect(settingsJson.navidromePasswordSet).toBe(true);

      // PATCH with masked secrets preserves existing secrets
      const patchRes = await fetch(`${base}/api/profiles/${prof2Id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'X-BP-Auth': server.authToken },
        body: JSON.stringify({
          name: 'Espaço Dois Editado',
          apiKey: '••••••••••••',
          discordBotToken: '',
        }),
      });
      expect(patchRes.status).toBe(200);
      const storedAfterPatch = await loadSettingsStore(tmpHome, {});
      const prof2Stored = storedAfterPatch.profiles.find((p) => p.id === prof2Id)!;
      expect(prof2Stored.name).toBe('Espaço Dois Editado');
      expect(prof2Stored.apiKey).toBe('bp_key_two');
      expect(prof2Stored.discordBotToken).toBe('discord-secret-2');

      // Delete active profile falls back to remaining profile, and deleting last profile fails with 400
      const delRes = await fetch(`${base}/api/profiles/${prof2Id}`, { method: 'DELETE', headers: { 'X-BP-Auth': server.authToken } });
      expect(delRes.status).toBe(200);
      const delLastRes = await fetch(`${base}/api/profiles/default`, { method: 'DELETE', headers: { 'X-BP-Auth': server.authToken } });
      expect(delLastRes.status).toBe(400);
    } finally {
      await controller.stop();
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

  it('handles 409 ChannelOccupiedError, releaseBotChannel, stop() cleanup, and updateRuntimeSettings', async () => {
    const tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), 'bp-util-409-'));
    const controller = new Controller(tmpHome);
    const settings: Settings = {
      ...DEFAULT_SETTINGS,
      baseUrl: 'https://chat.example.com',
      apiKey: 'bp_key_1',
      botName: 'Meu Bot',
    };

    const requests: Array<{ url: string; body?: string }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        requests.push({ url, body: typeof init?.body === 'string' ? init.body : undefined });
        if (url.endsWith('/livekit-token')) {
          return new Response(
            JSON.stringify({
              error: 'Channel occupied',
              code: 'bot_channel_occupied',
              details: { botName: 'Outro Bot' },
            }),
            { status: 409 },
          );
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }),
    );

    try {
      const cfg = buildConfig(settings, { ytdlpPath: '', ffmpegPath: '' }, tmpHome);
      const apiClient = new BalacopapoApi(cfg);

      await expect(apiClient.getLivekitCredentials('vc-1')).rejects.toBeInstanceOf(ChannelOccupiedError);
      await expect(apiClient.getBridgeLivekitCredentials('vc-1', 'Ponte')).rejects.toMatchObject({
        status: 409,
        code: 'bot_channel_occupied',
        botName: 'Outro Bot',
      });

      await apiClient.releaseBotChannel('vc-1', 'voice_bridge');
      expect(requests.at(-1)).toEqual({
        url: 'https://chat.example.com/api/spaces/bot/vc-1/release',
        body: JSON.stringify({ role: 'voice_bridge' }),
      });

      // Controller.stop() clears info/error and calls releaseBotChannel best-effort
      (controller as unknown as { info: unknown; error: string | null; currentApi: BalacopapoApi; currentCfg: unknown }).info = {
        space: { id: 'sp-1', name: 'Espaço' },
        key: { id: 'k-1', name: 'K', scopes: ['music'] },
        voiceChannels: [{ id: 'vc-1', name: 'Geral' }],
      };
      (controller as unknown as { error: string | null }).error = 'erro antigo';
      (controller as unknown as { currentApi: BalacopapoApi }).currentApi = apiClient;
      (controller as unknown as { currentCfg: unknown }).currentCfg = cfg;
      (controller as unknown as { players: Map<string, unknown> }).players.set('vc-1', {
        channelId: 'vc-1',
        leave: vi.fn(async () => undefined),
      });

      controller.updateRuntimeSettings({
        ...settings,
        botName: 'Bot Atualizado',
        botAvatarUrl: 'https://cdn.example.com/new.png',
        channelIds: ['vc-2'],
      });
      expect(cfg.botName).toBe('Bot Atualizado');
      expect(cfg.botAvatarUrl).toBe('https://cdn.example.com/new.png');
      expect(cfg.channelIds).toEqual(['vc-2']);

      await controller.stop();
      expect(controller.info).toBeNull();
      expect(controller.error).toBeNull();
      expect(controller.state).toBe('stopped');
      expect(requests.some((r) => r.url.endsWith('/api/spaces/bot/vc-1/release'))).toBe(true);
    } finally {
      controller.updater.stopScheduler();
      await fs.rm(tmpHome, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('serializes start/stop lifecycle and handles 409 per channel in pollLoop without breaking sibling channels', async () => {
    const tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), 'bp-util-poll409-'));
    const controller = new Controller(tmpHome);
    vi.spyOn(toolsModule, 'ensureTools').mockResolvedValue({ ytdlpPath: 'yt-dlp', ffmpegPath: 'ffmpeg' });
    const settings: Settings = {
      ...DEFAULT_SETTINGS,
      baseUrl: 'https://chat.example.com',
      apiKey: 'bp_key_multi',
    };

    try {
      let vc2Polled = 0;
      let resolveInfo!: (res: Response) => void;
      const slowInfoPromise = new Promise<Response>((resolve) => {
        resolveInfo = resolve;
      });
      let infoCallCount = 0;

      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL) => {
          const url = String(input);
          if (url.endsWith('/api/spaces/bot/info')) {
            infoCallCount++;
            if (infoCallCount === 1) return slowInfoPromise;
            return new Response(
              JSON.stringify({
                space: { id: 'sp-1', name: 'Espaço Multi' },
                key: { id: 'k-1', name: 'K1', scopes: ['music'] },
                voiceChannels: [
                  { id: 'vc-1', name: 'Ocupado' },
                  { id: 'vc-2', name: 'Livre' },
                ],
              }),
              { status: 200 },
            );
          }
          if (url.includes('/api/music/bot/vc-1/commands')) {
            return new Response(
              JSON.stringify({
                error: 'Occupied',
                code: 'bot_channel_occupied',
                details: { botName: 'Bot Rival' },
              }),
              { status: 409 },
            );
          }
          if (url.includes('/api/music/bot/vc-2/commands')) {
            vc2Polled++;
            return new Response(JSON.stringify({ commands: [] }), { status: 200 });
          }
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }),
      );

      // Start, wait until /info is in-flight, then stop before /info resolves -> start must abort cleanly
      let markInfoStarted!: () => void;
      const infoStarted = new Promise<void>((r) => {
        markInfoStarted = r;
      });
      const origFetch = globalThis.fetch;
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          if (String(input).endsWith('/api/spaces/bot/info') && infoCallCount === 0) {
            markInfoStarted();
          }
          return origFetch(input, init);
        }),
      );

      const startP = controller.start(settings);
      await infoStarted;
      const stopP = controller.stop();
      resolveInfo(
        new Response(
          JSON.stringify({
            space: { id: 'sp-1', name: 'Espaço Antigo' },
            key: { id: 'k-1', name: 'K1', scopes: ['music'] },
            voiceChannels: [{ id: 'vc-1', name: 'A' }],
          }),
          { status: 200 },
        ),
      );
      await Promise.all([startP, stopP]);
      expect(controller.state).toBe('stopped');
      expect(controller.info).toBeNull();

      // Now start cleanly and let first poll tick execute
      await controller.start(settings);
      await new Promise((r) => setTimeout(r, 80));
      const chs = controller.status().channels;
      const ch1 = chs.find((c) => c.id === 'vc-1');
      const ch2 = chs.find((c) => c.id === 'vc-2');
      expect(ch1?.player?.occupiedBy).toBe('Bot Rival');
      expect(ch1?.player?.wantConnected).toBe(false);
      expect(ch2?.player?.occupiedBy).toBeNull();
      expect(vc2Polled).toBeGreaterThanOrEqual(1);

      await controller.stop();
    } finally {
      controller.updater.stopScheduler();
      await fs.rm(tmpHome, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('prevents lost-update race between concurrent POST /api/profiles { activate: true } and { activate: false } during slow stop', async () => {
    const tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), 'bp-util-race-'));
    const controller = new Controller(tmpHome);
    vi.spyOn(controller.updater, 'checkNow').mockImplementation(async () => controller.updater.getSnapshot());
    vi.spyOn(toolsModule, 'ensureTools').mockResolvedValue({ ytdlpPath: 'yt-dlp', ffmpegPath: 'ffmpeg' });
    const server = await startUiServer(controller, tmpHome, 0);
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    let releaseSlowLeave!: () => void;
    const slowLeavePromise = new Promise<void>((resolve) => {
      releaseSlowLeave = resolve;
    });
    let leaveStarted!: () => void;
    const leaveStartedPromise = new Promise<void>((resolve) => {
      leaveStarted = resolve;
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.startsWith(`${base}/`)) {
          const parsed = new URL(url);
          const payload = await new Promise<{ status: number; body: string }>((resolve, reject) => {
            const req = http.request(
              {
                host: '127.0.0.1',
                port,
                path: `${parsed.pathname}${parsed.search}`,
                method: init?.method ?? 'GET',
                headers: init?.headers as Record<string, string> | undefined,
              },
              (res) => {
                let data = '';
                res.on('data', (c) => {
                  data += c;
                });
                res.on('end', () => resolve({ status: res.statusCode ?? 200, body: data }));
              },
            );
            req.on('error', reject);
            if (typeof init?.body === 'string') req.write(init.body);
            req.end();
          });
          return new Response(payload.body, { status: payload.status });
        }
        if (url.endsWith('/api/spaces/bot/info')) {
          return new Response(
            JSON.stringify({
              space: { id: 'sp-b', name: 'Space B' },
              key: { id: 'k-b', name: 'KB', scopes: ['music'] },
              voiceChannels: [{ id: 'vc-b', name: 'Geral' }],
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ commands: [] }), { status: 200 });
      }),
    );

    try {
      // Simulate an active player whose leave() is slow during stopLocked()
      (controller as unknown as { state: string; currentApi: BalacopapoApi }).state = 'running';
      (controller as unknown as { currentApi: BalacopapoApi }).currentApi = new BalacopapoApi(
        buildConfig({ ...DEFAULT_SETTINGS, baseUrl: 'https://a.example.com', apiKey: 'bp_a' }, { ytdlpPath: '', ffmpegPath: '' }, tmpHome),
      );
      (controller as unknown as { players: Map<string, unknown> }).players.set('vc-a', {
        channelId: 'vc-a',
        leave: vi.fn(async () => {
          leaveStarted();
          await slowLeavePromise;
        }),
      });

      const activateReq = fetch(`${base}/api/profiles`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-BP-Auth': server.authToken },
        body: JSON.stringify({
          name: 'Space B',
          baseUrl: 'https://b.example.com',
          apiKey: 'bp_b',
          activate: true,
        }),
      });

      // Wait until stopLocked() is blocked in slow leave()
      await leaveStartedPromise;

      // Concurrent non-activating profile creation while stopLocked() is in progress
      const createCReq = await fetch(`${base}/api/profiles`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-BP-Auth': server.authToken },
        body: JSON.stringify({
          name: 'Space C',
          baseUrl: 'https://c.example.com',
          apiKey: 'bp_c',
          activate: false,
        }),
      });
      expect(createCReq.status).toBe(200);

      // Unblock slow leave() -> Space B activation commits without wiping Space C!
      releaseSlowLeave();
      const actRes = await activateReq;
      expect(actRes.status).toBe(200);

      const listRes = await fetch(`${base}/api/profiles`, { headers: { 'X-BP-Auth': server.authToken } });
      const listJson = (await listRes.json()) as { activeProfileId: string; profiles: Array<{ id: string; name: string }> };
      const names = listJson.profiles.map((p) => p.name);
      expect(names).toContain('Space B');
      expect(names).toContain('Space C');
      const activeProf = listJson.profiles.find((p) => p.id === listJson.activeProfileId);
      expect(activeProf?.name).toBe('Space B');
    } finally {
      releaseSlowLeave?.();
      await controller.stop();
      controller.updater.stopScheduler();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await fs.rm(tmpHome, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('sends periodic voice_bridge heartbeat in standalone bridge mode and stops bridge on 409 ChannelOccupiedError', async () => {
    const tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), 'bp-util-hb-'));
    const controller = new Controller(tmpHome);
    const settings: Settings = {
      ...DEFAULT_SETTINGS,
      baseUrl: 'https://chat.example.com',
      apiKey: 'bp_bridge_only',
    };

    const heartbeats: Array<{ url: string; body?: string }> = [];
    let heartbeatCount = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/spaces/bot/info')) {
          return new Response(
            JSON.stringify({
              space: { id: 'sp-1', name: 'Espaço Ponte' },
              key: { id: 'k-vb', name: 'Bridge Only', scopes: ['voice_bridge'] },
              voiceChannels: [{ id: 'vc-bridge', name: 'Ponte' }],
            }),
            { status: 200 },
          );
        }
        if (url.includes('/heartbeat')) {
          heartbeatCount++;
          heartbeats.push({ url, body: typeof init?.body === 'string' ? init.body : undefined });
          if (heartbeatCount >= 2) {
            return new Response(
              JSON.stringify({
                error: 'Occupied',
                code: 'bot_channel_occupied',
                details: { botName: 'Outro Bridge' },
              }),
              { status: 409 },
            );
          }
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }),
    );

    try {
      let bridgeActive = true;
      vi.spyOn(controller.discordBridge, 'getStatus').mockImplementation(() => ({
        state: bridgeActive ? 'running' : 'stopped',
        error: null,
        balacopapoChannelId: bridgeActive ? 'vc-bridge' : null,
        guildId: 'g-1',
        guildName: 'Guild',
        discordChannelId: 'd-1',
        discordChannelName: 'Discord',
        discordConnected: bridgeActive,
        balacopapoConnected: bridgeActive,
        activeDiscordSpeakers: [],
        discordToBalacopapoVolume: 100,
        balacopapoToDiscordVolume: 100,
      }));
      const bridgeStopSpy = vi.spyOn(controller.discordBridge, 'stop').mockImplementation(async () => {
        bridgeActive = false;
      });

      await controller.start(settings);
      // Wait for first pollLoop iteration to send initial voice_bridge heartbeat
      await new Promise((r) => setTimeout(r, 60));
      expect(heartbeats).toEqual([
        {
          url: 'https://chat.example.com/api/spaces/bot/vc-bridge/heartbeat',
          body: JSON.stringify({ role: 'voice_bridge' }),
        },
      ]);

      // On 409 from heartbeat, pollLoop stops bridge and surfaces occupied error
      await controller.stop();
      bridgeActive = true;
      await controller.start(settings);
      await new Promise((r) => setTimeout(r, 60));
      expect(bridgeStopSpy).toHaveBeenCalled();
      expect(controller.status().bridge.error).toContain('Outro Bridge');

      await controller.stop();
    } finally {
      controller.updater.stopScheduler();
      await fs.rm(tmpHome, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('BridgePlaybackProcessor pre-buffers 100ms, absorbs Windows 31.25ms burst jitter with zero dropouts, flushes short blips, and handles underruns/overflows smoothly', () => {
    const scriptMatch = UI_HTML.match(/<script>([\s\S]*?)<\/script>/);
    expect(scriptMatch?.[1]).toBeTruthy();
    const workletMatch = scriptMatch![1]!.match(/const BRIDGE_WORKLET_SOURCE = (\[[\s\S]*?\]\.join\([^)]*\));/);
    expect(workletMatch?.[1]).toBeTruthy();
    const workletCode = vm.runInContext(workletMatch![1]!, vm.createContext({})) as string;

    type ProcessorInstance = {
      port: { onmessage: ((ev: { data: unknown }) => void) | null; postMessage: (d: unknown) => void };
      count: number;
      playing: boolean;
      startFrames: number;
      targetBuffered: number;
      maxBuffered: number;
      stallFlushQuanta: number;
      process: (inputs: Float32Array[][], outputs: Float32Array[][]) => boolean;
    };
    const processors = new Map<string, new () => ProcessorInstance>();
    const sandbox = vm.createContext({
      Float32Array,
      Int16Array,
      ArrayBuffer,
      Math,
      Boolean,
      AudioWorkletProcessor: class {
        port = {
          onmessage: null as ((ev: { data: unknown }) => void) | null,
          postMessage() {},
        };
      },
      registerProcessor: (name: string, ctor: new () => ProcessorInstance) => {
        processors.set(name, ctor);
      },
    });
    vm.runInContext(workletCode, sandbox);
    const PlaybackCtor = processors.get('bridge-playback');
    expect(PlaybackCtor).toBeDefined();

    const makeFrameBuf = (value = 16_384, frames = 960): ArrayBuffer => {
      const ab = new ArrayBuffer(frames * 4);
      const view = new Int16Array(ab);
      for (let i = 0; i < frames; i++) {
        view[i * 2] = value;
        view[i * 2 + 1] = -value;
      }
      return ab;
    };

    const runQuantum = (proc: ProcessorInstance) => {
      const outL = new Float32Array(128);
      const outR = new Float32Array(128);
      proc.process([], [[outL, outR]]);
      return { outL, outR };
    };

    // 1. Pre-buffers 100ms (4800 samples = 5 frames) before playing with smooth fade-in
    const proc = new PlaybackCtor!();
    for (let f = 0; f < 4; f++) {
      proc.port.onmessage!({ data: makeFrameBuf(16_384) });
    }
    expect(proc.count).toBe(3840);
    const silentQ = runQuantum(proc);
    expect(proc.playing).toBe(false);
    expect(silentQ.outL.every((v) => v === 0)).toBe(true);

    proc.port.onmessage!({ data: makeFrameBuf(16_384) });
    expect(proc.count).toBe(4800);
    const startQ = runQuantum(proc);
    expect(proc.playing).toBe(true);
    expect(startQ.outL[0]).toBe(0); // fade-in starts at 0 (no click)
    expect(startQ.outL[127]).toBeGreaterThan(0.45);
    expect(startQ.outR[127]).toBeLessThan(-0.45);

    // 2. Simulate 1.5s of Windows 31.25ms timer burst delivery (exact 50Hz average, 1-2 frames every ~31.25ms)
    // AudioWorklet consumes 128 samples every 2.6667ms; verify ZERO dropout samples across 562 quanta!
    let nextDeliveryMs = 31.25;
    let simTimeMs = 128 / 48; // already ran 1 quantum
    let dueFramesAcc = 0;
    let dropoutSamples = 0;
    for (let q = 0; q < 562; q++) {
      simTimeMs += 128 / 48;
      while (simTimeMs >= nextDeliveryMs) {
        dueFramesAcc += 31.25 / 20; // 1.5625 frames per 31.25ms Windows wakeup
        const sendNow = Math.floor(dueFramesAcc);
        dueFramesAcc -= sendNow;
        for (let s = 0; s < sendNow; s++) {
          proc.port.onmessage!({ data: makeFrameBuf(16_384) });
        }
        nextDeliveryMs += 31.25;
      }
      const { outL, outR } = runQuantum(proc);
      for (let i = 0; i < 128; i++) {
        if (outL[i]! < 0.4 || outR[i]! > -0.4) {
          dropoutSamples++;
        }
      }
    }
    expect(dropoutSamples).toBe(0);

    // 3. Underrun smoothly decays without hard vertical cliff and resets playing=false to re-prime cushion
    let prevL = 0.5;
    let maxStep = 0;
    for (let q = 0; q < 100 && (proc.count > 0 || Math.abs(prevL) > 1e-4); q++) {
      const { outL } = runQuantum(proc);
      for (let i = 0; i < 128; i++) {
        maxStep = Math.max(maxStep, Math.abs(outL[i]! - prevL));
        prevL = outL[i]!;
      }
    }
    expect(proc.playing).toBe(false);
    expect(proc.count).toBe(0);
    expect(maxStep).toBeLessThan(0.05);

    // After underrun, feeding 1 frame does NOT immediately play at 0ms margin
    proc.port.onmessage!({ data: makeFrameBuf(16_384) });
    runQuantum(proc);
    expect(proc.playing).toBe(false);

    // 4. Short <100ms utterance (2 frames = 1920 samples) flushes cleanly after stallFlushQuanta (~75ms)
    const shortProc = new PlaybackCtor!();
    shortProc.port.onmessage!({ data: makeFrameBuf(16_384) });
    shortProc.port.onmessage!({ data: makeFrameBuf(16_384) });
    let nonZeroOut = 0;
    for (let q = 0; q < 60; q++) {
      const { outL } = runQuantum(shortProc);
      for (let i = 0; i < 128; i++) {
        if (Math.abs(outL[i]!) > 0.01) nonZeroOut++;
      }
    }
    expect(nonZeroOut).toBeGreaterThanOrEqual(1800);
    expect(shortProc.count).toBe(0);
    expect(shortProc.playing).toBe(false);

    // 5. Overflow > 24000 trims smoothly to targetBuffered (5760) with crossfade on the overflowing frame (26 * 960 = 24960 > 24000)
    const overProc = new PlaybackCtor!();
    for (let f = 0; f < 26; f++) {
      overProc.port.onmessage!({ data: makeFrameBuf(f < 13 ? 8_000 : 16_000) });
    }
    expect(overProc.count).toBe(overProc.targetBuffered);
    const trimmedQ = runQuantum(overProc);
    expect(trimmedQ.outL.every((v) => Number.isFinite(v))).toBe(true);
  });

  it('exports and imports encrypted config backups (AES-256-GCM + scrypt) preserving all profiles, API keys, and tokens', async () => {
    const srcHome = await fs.mkdtemp(path.join(os.tmpdir(), 'bp-util-exp-src-'));
    const dstHome = await fs.mkdtemp(path.join(os.tmpdir(), 'bp-util-exp-dst-'));
    const srcController = new Controller(srcHome);
    const dstController = new Controller(dstHome);
    vi.spyOn(srcController.updater, 'checkNow').mockImplementation(async () => srcController.updater.getSnapshot());
    vi.spyOn(dstController.updater, 'checkNow').mockImplementation(async () => dstController.updater.getSnapshot());
    vi.spyOn(dstController, 'start').mockResolvedValue(undefined);
    const srcServer = await startUiServer(srcController, srcHome, 0);
    const dstServer = await startUiServer(dstController, dstHome, 0);
    const srcBase = `http://127.0.0.1:${(srcServer.address() as AddressInfo).port}`;
    const dstBase = `http://127.0.0.1:${(dstServer.address() as AddressInfo).port}`;

    const apiKeyA = `bp_${'a'.repeat(24)}`;
    const apiKeyB = `bp_${'b'.repeat(24)}`;
    const discTokA = `dc_${'c'.repeat(24)}`;
    const discTokB = `dc_${'d'.repeat(24)}`;
    const navPass = `nv_${'e'.repeat(16)}`;
    const backupPass = 'senha-teste-1234';

    try {
      await saveSettingsStore(
        {
          version: 2,
          activeProfileId: 'prof-b',
          cacheMaxMb: 4096,
          idleLeaveSec: 600,
          navidromeUrl: 'https://nav.example.com',
          navidromeUser: 'dj',
          navidromePassword: navPass,
          updateChannel: 'alpha',
          dlnaManualUrls: ['http://192.168.1.50:8200/rootDesc.xml'],
          profiles: [
            {
              id: 'prof-a',
              name: 'Espaço Alfa',
              baseUrl: 'https://alfa.example.com',
              apiKey: apiKeyA,
              channelIds: ['vc-1'],
              botName: 'Bot Alfa',
              botAvatarUrl: 'https://cdn.example.com/a.png',
              discordBotToken: discTokA,
              discordGuildId: 'g-1',
              discordChannelId: 'dc-1',
              bridgeBalacopapoChannelId: 'vc-1',
              discordToBalacopapoVolume: 120,
              balacopapoToDiscordVolume: 90,
              bridgeBotName: 'Ponte Alfa',
              bridgeBotAvatarUrl: '',
            },
            {
              id: 'prof-b',
              name: 'Espaço Beta',
              baseUrl: 'https://beta.example.com',
              apiKey: apiKeyB,
              channelIds: ['vc-2', 'vc-3'],
              botName: 'Bot Beta',
              botAvatarUrl: '',
              discordBotToken: discTokB,
              discordGuildId: 'g-2',
              discordChannelId: 'dc-2',
              bridgeBalacopapoChannelId: 'vc-2',
              discordToBalacopapoVolume: 140,
              balacopapoToDiscordVolume: 80,
              bridgeBotName: 'Ponte Beta',
              bridgeBotAvatarUrl: '',
            },
          ],
        },
        srcHome,
      );

      // Short password must be rejected
      const shortRes = await fetch(`${srcBase}/api/settings/export`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-BP-Auth': srcServer.authToken },
        body: JSON.stringify({ password: '123' }),
      });
      expect(shortRes.status).toBe(400);

      // Encrypted export must NOT contain any plaintext secrets
      const expRes = await fetch(`${srcBase}/api/settings/export`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-BP-Auth': srcServer.authToken },
        body: JSON.stringify({ password: backupPass }),
      });
      expect(expRes.status).toBe(200);
      const rawExport = await expRes.text();
      expect(rawExport).not.toContain(apiKeyA);
      expect(rawExport).not.toContain(apiKeyB);
      expect(rawExport).not.toContain(discTokA);
      expect(rawExport).not.toContain(discTokB);
      expect(rawExport).not.toContain(navPass);

      const encryptedBackup = JSON.parse(rawExport) as Record<string, unknown>;
      expect(encryptedBackup.format).toBe('balacopapo-utilidades-config-encrypted');
      expect(encryptedBackup.cipher).toBe('aes-256-gcm');
      expect(encryptedBackup.kdf).toBe('scrypt');

      // Wrong password fails cleanly with 400
      const wrongRes = await fetch(`${dstBase}/api/settings/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-BP-Auth': dstServer.authToken },
        body: JSON.stringify({ backup: encryptedBackup, password: 'wrong-password' }),
      });
      expect(wrongRes.status).toBe(400);

      // Tampered ciphertext fails cleanly with 400
      const tampered = { ...encryptedBackup, ciphertext: 'AAAA' };
      const tamperRes = await fetch(`${dstBase}/api/settings/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-BP-Auth': dstServer.authToken },
        body: JSON.stringify({ backup: tampered, password: backupPass }),
      });
      expect(tamperRes.status).toBe(400);

      // Valid import restores all profiles, keys, tokens, and globals without leaking secrets in response
      const impRes = await fetch(`${dstBase}/api/settings/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-BP-Auth': dstServer.authToken },
        body: JSON.stringify({ backup: encryptedBackup, password: backupPass }),
      });
      expect(impRes.status).toBe(200);
      const impText = await impRes.text();
      expect(impText).not.toContain(apiKeyA);
      expect(impText).not.toContain(apiKeyB);
      expect(impText).not.toContain(discTokA);
      expect(impText).not.toContain(discTokB);
      expect(impText).not.toContain(navPass);
      const impJson = JSON.parse(impText) as { ok: boolean; profileCount: number; activeProfileId: string };
      expect(impJson).toMatchObject({ ok: true, profileCount: 2, activeProfileId: 'prof-b' });

      const restored = await loadSettingsStore(dstHome, {});
      expect(restored.activeProfileId).toBe('prof-b');
      expect(restored.cacheMaxMb).toBe(4096);
      expect(restored.navidromePassword).toBe(navPass);
      expect(restored.updateChannel).toBe('alpha');
      expect(restored.dlnaManualUrls).toEqual(['http://192.168.1.50:8200/rootDesc.xml']);
      expect(restored.profiles).toHaveLength(2);
      expect(restored.profiles[0]).toMatchObject({
        id: 'prof-a',
        apiKey: apiKeyA,
        discordBotToken: discTokA,
        discordToBalacopapoVolume: 120,
      });
      expect(restored.profiles[1]).toMatchObject({
        id: 'prof-b',
        apiKey: apiKeyB,
        discordBotToken: discTokB,
        channelIds: ['vc-2', 'vc-3'],
      });
    } finally {
      srcController.updater.stopScheduler();
      dstController.updater.stopScheduler();
      await srcController.stop();
      await dstController.stop();
      await new Promise<void>((resolve) => srcServer.close(() => resolve()));
      await new Promise<void>((resolve) => dstServer.close(() => resolve()));
      await fs.rm(srcHome, { recursive: true, force: true }).catch(() => undefined);
      await fs.rm(dstHome, { recursive: true, force: true }).catch(() => undefined);
    }
  }, 15_000);
});
