import crypto from 'node:crypto';
import fsSync, { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import type http from 'node:http';
import path from 'node:path';
import type { MusicBotCommandType, MusicSourceKind, MusicTrack } from '@backspace/shared';
import { BalacopapoApi, ChannelOccupiedError, RateLimitError, type BotInfo, type LivekitCredentials } from './api.js';
import { AudioCache } from './cache.js';
import {
  DiscordVoiceBridge,
  type DiscordBridgeStartOptions,
  type DiscordBridgeStatus,
} from './discordBridge.js';
import { DlnaRegistry, parseDlnaUri } from './dlna.js';
import { parseNavidromeUri } from './navidrome.js';
import { appDataDir, cacheDir, settingsFile } from './paths.js';
import { ChannelPlayer } from './player.js';
import { TrackResolver } from './resolver.js';
import { buildConfig, isMaskedSecret, type Settings } from './settings.js';
import { ensureTools, updateYtdlp, type ToolPaths, type YtdlpUpdateResult } from './tools.js';
import { AutoUpdater, type UpdateChannel } from './updater.js';

export type RunState = 'stopped' | 'starting' | 'running' | 'error';

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 32 || code === 127) return true;
  }
  return false;
}

function readSavedUpdateChannelSync(home: string): UpdateChannel | undefined {
  try {
    const raw = JSON.parse(fsSync.readFileSync(settingsFile(home), 'utf8')) as { updateChannel?: unknown };
    if (raw.updateChannel === 'alpha' || raw.updateChannel === 'stable') {
      return raw.updateChannel;
    }
  } catch {
    /* sem settings.json ainda */
  }
  return undefined;
}

function inferSource(url: string): MusicSourceKind {
  const trimmed = url.trim();
  if (/^navidrome:\/\//i.test(trimmed)) {
    return 'navidrome';
  }
  if (/^dlna:\/\//i.test(trimmed)) {
    return 'dlna';
  }
  try {
    const parsed = new URL(trimmed);
    const protocol = parsed.protocol.toLowerCase();
    const host = parsed.hostname.toLowerCase();
    if (host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'youtu.be') {
      return 'youtube';
    }
    if (protocol === 'navidrome:' || host === 'navidrome' || host.endsWith('.navidrome') || parsed.pathname.toLowerCase().includes('/rest/stream')) {
      return 'navidrome';
    }
    if (protocol === 'dlna:' || parsed.port === '8200') {
      return 'dlna';
    }
  } catch {
    // Fallback para consultas não-URL
  }
  return 'url';
}

export interface BridgeStartInput {
  token?: string;
  balacopapoChannelId: string;
  guildId: string;
  guildName?: string;
  discordChannelId: string;
  discordChannelName?: string;
  discordToBalacopapoVolume?: number;
  balacopapoToDiscordVolume?: number;
}

/** Ciclo de vida do worker: prepara ferramentas, conecta ao Espaço e mantém o polling dos canais e ponte Discord. */
export class Controller {
  state: RunState = 'stopped';
  error: string | null = null;
  info: BotInfo | null = null;
  tools: ToolPaths | null = null;
  readonly logs: string[] = [];
  readonly dlna = new DlnaRegistry();
  readonly discordBridge: DiscordVoiceBridge;
  readonly updater: AutoUpdater;

  private players = new Map<string, ChannelPlayer>();
  private currentCfg: ReturnType<typeof buildConfig> | null = null;
  private currentApi: BalacopapoApi | null = null;
  private cache: AudioCache;
  private loopToken = 0;
  private lifecycleToken = 0;
  private lifecycleChain: Promise<void> = Promise.resolve();
  private bridgeOccupiedError: string | null = null;
  private ytdlpTimer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly home = appDataDir(), initialUpdateChannel?: UpdateChannel) {
    this.cache = new AudioCache(cacheDir(home), 2048 * 1024 * 1024);
    this.discordBridge = new DiscordVoiceBridge(this.log);
    const channel = initialUpdateChannel ?? readSavedUpdateChannelSync(home);
    this.updater = new AutoUpdater(home, channel, this.log);
  }

  private enqueueLifecycle<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.lifecycleChain.then(fn, fn);
    this.lifecycleChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  log = (msg: string): void => {
    const line = `${new Date().toLocaleTimeString()} ${msg}`;
    this.logs.push(line);
    if (this.logs.length > 200) this.logs.shift();
    console.log(line);
  };

  status() {
    const bridgeStatus = this.discordBridge.getStatus();
    return {
      state: this.state,
      error: this.error,
      space: this.info?.space.name ?? null,
      scopes: this.info?.key.scopes ?? [],
      tools: this.tools,
      channels: (this.info?.voiceChannels ?? []).map((c) => ({
        ...c,
        active: this.players.has(c.id),
        player: this.players.get(c.id)?.snapshot() ?? null,
      })),
      bridge: {
        ...bridgeStatus,
        error: bridgeStatus.error ?? this.bridgeOccupiedError,
      },
      dlnaCount: this.dlna.list().length,
      update: this.updater.getSnapshot(),
      logs: this.logs.slice(-60),
    };
  }

  clearLogs(): void {
    this.logs.length = 0;
  }

  cacheStats(): Promise<{ files: number; bytes: number }> {
    return this.cache.stats();
  }

  async clearCache(): Promise<number> {
    const n = await this.cache.clear();
    this.log(`Cache limpo (${n} arquivo(s) removido(s))`);
    return n;
  }

  async updateYtdlpNow(force = true): Promise<YtdlpUpdateResult> {
    const res = await updateYtdlp(this.home, this.log, {
      force,
      respectCooldown: !force,
    });
    if (res.currentVersion) {
      if (this.tools) {
        this.tools = { ...this.tools, ytdlpPath: res.ytdlpPath, ytdlpVersion: res.currentVersion };
      }
      if (this.currentCfg) {
        this.currentCfg.ytdlpPath = res.ytdlpPath;
      }
    }
    return res;
  }

  /** Testa URL + chave sem iniciar o worker. Requer escopo "music" ou "voice_bridge". */
  async test(settings: Settings): Promise<BotInfo> {
    const cfg = buildConfig(settings, { ytdlpPath: '', ffmpegPath: '' }, this.home);
    const info = await new BalacopapoApi(cfg).getInfo();
    const scopes = info.key.scopes ?? [];
    if (!scopes.includes('music') && !scopes.includes('voice_bridge')) {
      throw new Error('A chave de API precisa do escopo "music" ou "voice_bridge"');
    }
    return info;
  }

  async start(settings: Settings): Promise<void> {
    const token = ++this.lifecycleToken;
    await this.enqueueLifecycle(() => this.startLocked(settings, token));
  }

  private async startLocked(settings: Settings, token: number): Promise<void> {
    if (token !== this.lifecycleToken) return;
    if (this.state === 'starting' || this.state === 'running') return;
    this.state = 'starting';
    this.error = null;
    try {
      const info = await this.test(settings);
      if (token !== this.lifecycleToken) {
        this.state = 'stopped';
        this.info = null;
        return;
      }
      this.info = info;
      const scopes = this.info.key.scopes ?? [];
      const hasMusic = scopes.includes('music');

      let tools: ToolPaths = { ytdlpPath: '', ffmpegPath: '' };
      if (hasMusic) {
        const ensured = await ensureTools(this.home, this.log);
        if (token !== this.lifecycleToken) {
          this.state = 'stopped';
          this.info = null;
          return;
        }
        this.tools = ensured;
        tools = ensured;
      }

      const cfg = buildConfig(settings, tools, this.home);
      this.currentCfg = cfg;
      const api = new BalacopapoApi(cfg);
      this.currentApi = api;

      this.discordBridge.setVolumes(settings.discordToBalacopapoVolume, settings.balacopapoToDiscordVolume);

      if (settings.dlnaManualUrls.length > 0) {
        void Promise.allSettled(
          settings.dlnaManualUrls.map((url) => this.dlna.addManual(url)),
        );
      }

      if (hasMusic) {
        this.cache = new AudioCache(cfg.cacheDir, cfg.cacheMaxBytes);
        await this.cache.init();
        await this.cache.prune();
        if (token !== this.lifecycleToken) {
          this.currentCfg = null;
          this.currentApi = null;
          this.info = null;
          this.state = 'stopped';
          return;
        }
        const resolver = new TrackResolver(cfg, this.cache, this.dlna, async () => {
          const res = await this.updateYtdlpNow(false);
          return res.updated ? res.ytdlpPath : null;
        });

        if (this.ytdlpTimer) clearInterval(this.ytdlpTimer);
        this.ytdlpTimer = setInterval(() => {
          void this.updateYtdlpNow(false).catch(() => undefined);
        }, 12 * 60 * 60 * 1000);
        this.ytdlpTimer.unref?.();

        const channels = this.info.voiceChannels.filter(
          (c) => cfg.channelIds.length === 0 || cfg.channelIds.includes(c.id),
        );
        this.players = new Map(
          channels.map((c) => [c.id, new ChannelPlayer(c.id, cfg, api, resolver, this.log)]),
        );
        this.log(
          `Conectado ao Espaço "${this.info.space.name}" — ${channels.length} canal(is) de voz (escopos: ${scopes.join(', ')})`,
        );
        this.state = 'running';

        const loopTok = ++this.loopToken;
        void this.pollLoop(loopTok, api);
      } else {
        this.players = new Map();
        this.log(
          `Conectado ao Espaço "${this.info.space.name}" — modo ponte de voz (escopos: ${scopes.join(', ')})`,
        );
        this.state = 'running';

        const loopTok = ++this.loopToken;
        void this.pollLoop(loopTok, api);
      }
    } catch (err) {
      if (token !== this.lifecycleToken) {
        this.currentCfg = null;
        this.currentApi = null;
        this.info = null;
        this.error = null;
        this.state = 'stopped';
        return;
      }
      this.state = 'error';
      this.error = (err as Error).message;
      this.log(`Erro ao iniciar: ${this.error}`);
    }
  }

  async stop(): Promise<void> {
    this.lifecycleToken++;
    await this.enqueueLifecycle(() => this.stopLocked());
  }

  private async stopLocked(): Promise<void> {
    this.loopToken++;
    if (this.ytdlpTimer) {
      clearInterval(this.ytdlpTimer);
      this.ytdlpTimer = null;
    }
    const api = this.currentApi;
    const players = [...this.players.values()];
    const bridgeChId = this.discordBridge.getStatus().balacopapoChannelId;
    this.currentCfg = null;
    this.currentApi = null;
    this.players = new Map();
    this.info = null;
    this.error = null;
    this.bridgeOccupiedError = null;

    await Promise.allSettled([
      ...players.map(async (p) => {
        await p.leave();
        await api?.releaseBotChannel(p.channelId).catch(() => undefined);
      }),
      (async () => {
        await this.discordBridge.stop();
        if (api && bridgeChId) {
          await api.releaseBotChannel(bridgeChId, 'voice_bridge').catch(() => undefined);
        }
      })(),
    ]);
    this.state = 'stopped';
  }

  async switchProfile(applyStore: () => Promise<Settings>): Promise<void> {
    const token = ++this.lifecycleToken;
    await this.enqueueLifecycle(async () => {
      await this.stopLocked();
      const nextSettings = await applyStore();
      this.discordBridge.setVolumes(
        nextSettings.discordToBalacopapoVolume,
        nextSettings.balacopapoToDiscordVolume,
      );
      this.updater.setChannel(nextSettings.updateChannel);
      if (token !== this.lifecycleToken) return;
      if (nextSettings.baseUrl && nextSettings.apiKey) {
        await this.startLocked(nextSettings, token);
      }
    });
  }

  updateNavidromeSettings(s: Pick<Settings, 'navidromeUrl' | 'navidromeUser' | 'navidromePassword'>): void {
    if (!this.currentCfg) return;
    this.currentCfg.navidromeUrl = s.navidromeUrl;
    this.currentCfg.navidromeUser = s.navidromeUser;
    this.currentCfg.navidromePassword = s.navidromePassword;
  }

  updateRuntimeSettings(s: Settings): void {
    this.discordBridge.setVolumes(s.discordToBalacopapoVolume, s.balacopapoToDiscordVolume);
    if (!this.currentCfg) return;
    this.currentCfg.botName = s.botName;
    this.currentCfg.botAvatarUrl = s.botAvatarUrl;
    this.currentCfg.channelIds = [...s.channelIds];
    this.currentCfg.navidromeUrl = s.navidromeUrl;
    this.currentCfg.navidromeUser = s.navidromeUser;
    this.currentCfg.navidromePassword = s.navidromePassword;
    this.currentCfg.updateChannel = s.updateChannel;
    this.currentCfg.dlnaManualUrls = s.dlnaManualUrls;
    this.currentCfg.discordBotToken = s.discordBotToken;
    this.currentCfg.discordGuildId = s.discordGuildId;
    this.currentCfg.discordChannelId = s.discordChannelId;
    this.currentCfg.bridgeBalacopapoChannelId = s.bridgeBalacopapoChannelId;
    this.currentCfg.discordToBalacopapoVolume = s.discordToBalacopapoVolume;
    this.currentCfg.balacopapoToDiscordVolume = s.balacopapoToDiscordVolume;
    this.currentCfg.bridgeBotName = s.bridgeBotName;
    this.currentCfg.bridgeBotAvatarUrl = s.bridgeBotAvatarUrl;
  }

  defaultActiveChannelId(): string | null {
    const first = this.players.keys().next();
    return first.done ? null : first.value;
  }

  // ─── Ponte de Voz Balacopapo ↔ Discord ───────────────────────────────────

  async startBridge(opts: BridgeStartInput, settings?: Settings): Promise<DiscordBridgeStatus> {
    if (this.state !== 'running' || !this.info || !this.currentCfg) {
      throw new Error('Conecte o aplicativo a um Espaço antes de iniciar a ponte de voz');
    }
    if (!this.info.key.scopes.includes('voice_bridge')) {
      throw new Error('A chave de API não possui o escopo "voice_bridge"');
    }
    const balacopapoChannelId = opts.balacopapoChannelId.trim();
    if (!balacopapoChannelId) {
      throw new Error('Selecione um canal de voz do Balacopapo');
    }
    if (!this.info.voiceChannels.some((c) => c.id === balacopapoChannelId)) {
      throw new Error('Canal de voz do Balacopapo não encontrado neste Espaço');
    }
    const rawToken =
      typeof opts.token === 'string' && !isMaskedSecret(opts.token)
        ? opts.token.trim()
        : (settings?.discordBotToken || this.currentCfg.discordBotToken);
    if (!rawToken) {
      throw new Error('Informe e salve o token do bot do Discord antes de iniciar a ponte');
    }

    const startOptions: DiscordBridgeStartOptions = {
      token: rawToken,
      balacopapoChannelId,
      guildId: opts.guildId,
      guildName: opts.guildName,
      discordChannelId: opts.discordChannelId,
      discordChannelName: opts.discordChannelName,
      discordToBalacopapoVolume:
        opts.discordToBalacopapoVolume ??
        settings?.discordToBalacopapoVolume ??
        this.currentCfg.discordToBalacopapoVolume,
      balacopapoToDiscordVolume:
        opts.balacopapoToDiscordVolume ??
        settings?.balacopapoToDiscordVolume ??
        this.currentCfg.balacopapoToDiscordVolume,
    };

    this.bridgeOccupiedError = null;
    await this.discordBridge.start(startOptions);
    return this.discordBridge.getStatus();
  }

  async stopBridge(): Promise<void> {
    this.bridgeOccupiedError = null;
    const chId = this.discordBridge.getStatus().balacopapoChannelId;
    const api = this.currentApi;
    await this.discordBridge.stop();
    if (api && chId) {
      await api.releaseBotChannel(chId, 'voice_bridge').catch(() => undefined);
    }
  }

  async getBridgeLivekitCredentials(
    channelId: string,
    botName?: string,
    botAvatarUrl?: string,
  ): Promise<LivekitCredentials & { scopes?: string[] }> {
    if (!this.currentApi || !this.currentCfg || !this.info) {
      throw new Error('Aplicativo não conectado a um Espaço');
    }
    if (!this.info.key.scopes.includes('voice_bridge')) {
      throw new Error('A chave de API não possui o escopo "voice_bridge"');
    }
    const resolvedName = (botName?.trim() || this.currentCfg.bridgeBotName || 'Ponte Discord').slice(0, 48);
    const resolvedAvatar = (botAvatarUrl?.trim() || this.currentCfg.bridgeBotAvatarUrl || '').trim() || undefined;
    return this.currentApi.getBridgeLivekitCredentials(channelId, resolvedName, resolvedAvatar);
  }

  setBridgeBalacopapoState(connected: boolean, info?: string): void {
    this.discordBridge.setBalacopapoConnected(connected, info);
  }

  setBridgeVolumes(d2b: number, b2d: number): void {
    this.discordBridge.setVolumes(d2b, b2d);
    if (this.currentCfg) {
      const st = this.discordBridge.getStatus();
      this.currentCfg.discordToBalacopapoVolume = st.discordToBalacopapoVolume;
      this.currentCfg.balacopapoToDiscordVolume = st.balacopapoToDiscordVolume;
    }
  }

  // ─── Fila e Reprodução de Música ─────────────────────────────────────────

  /** Adiciona uma faixa (URL, busca YouTube, navidrome://, dlna:// ou caminho de arquivo local) pela interface. */
  async enqueue(
    channelId: string,
    rawUrl: string,
    title?: string,
    meta?: {
      artist?: string | null;
      durationSec?: number | null;
      source?: MusicSourceKind;
      thumbnailUrl?: string | null;
      playNext?: boolean;
    },
  ): Promise<void> {
    const player = this.players.get(channelId);
    if (!player) throw new Error('Canal não está ativo no bot');
    const input = rawUrl.trim().replace(/^"(.*)"$/, '$1');
    if (!input) throw new Error('Informe uma URL, nome da música ou caminho de arquivo');

    const isHttp = /^https?:\/\//i.test(input);
    const isNavidrome = /^navidrome:\/\//i.test(input);
    const isDlna = /^dlna:\/\//i.test(input);
    let resolvedTitle = title?.trim();
    let trackUrl = input;
    let isLocalFile = false;
    let isYtSearch = false;

    if (isNavidrome) {
      if (!parseNavidromeUri(input)) throw new Error('URI navidrome:// inválida');
    } else if (isDlna) {
      if (!parseDlnaUri(input)) throw new Error('URI dlna:// inválida');
    } else if (!isHttp) {
      const st = await fs.stat(input).catch(() => null);
      if (st?.isFile()) {
        isLocalFile = true;
        resolvedTitle ||= path.basename(input, path.extname(input));
      } else if (
        !/^[a-zA-Z]:[\\/]/.test(input)
        && !input.startsWith('/')
        && !input.startsWith('\\\\')
      ) {
        if (hasControlChars(input)) {
          throw new Error('Consulta de busca inválida');
        }
        const query = input.slice(0, 185).trim();
        if (!query) throw new Error('Informe uma URL, nome da música ou caminho de arquivo');
        isYtSearch = true;
        trackUrl = `ytsearch1:${query}`;
        resolvedTitle ||= query;
      } else {
        throw new Error('URL inválida ou arquivo local não encontrado');
      }
    }

    const source: MusicSourceKind = isNavidrome
      ? 'navidrome'
      : isDlna
        ? 'dlna'
        : isYtSearch
          ? 'youtube'
          : isHttp
            ? (meta?.source ?? inferSource(input))
            : 'url';

    const track: MusicTrack = {
      id: crypto.randomBytes(8).toString('hex'),
      title: (resolvedTitle || input).slice(0, 140),
      artist: meta?.artist ?? (isLocalFile ? 'Arquivo local' : null),
      source,
      url: trackUrl,
      durationSec: meta?.durationSec ?? null,
      thumbnailUrl: meta?.thumbnailUrl ?? null,
      requestedByUserId: 'local-app',
      requestedByName: 'Balacopapo Utilidades',
      addedAt: Date.now(),
    };

    await player.handleCommand({
      id: crypto.randomBytes(6).toString('hex'),
      channelId,
      type: 'play',
      payload: meta?.playNext ? { track, playNext: true } : { track },
      issuedByUserId: 'local-app',
      createdAt: Date.now(),
    });
  }

  /** Faz streaming direto para disco de um arquivo enviado pela UI local sem alocar 250 MB em RAM. */
  async enqueueLocalStream(
    channelId: string,
    filename: string,
    req: http.IncomingMessage,
    maxBytes: number,
  ): Promise<void> {
    const ext = path.extname(filename).toLowerCase().replace(/[^.a-z0-9]/g, '') || '.audio';
    const id = crypto.randomBytes(8).toString('hex');
    await this.cache.init();
    const dest = path.join(this.cache.dir, `local-${id}${ext}`);
    const out = createWriteStream(dest);
    let total = 0;
    try {
      for await (const chunk of req) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        total += buf.length;
        if (total > maxBytes) {
          throw new Error('Arquivo muito grande (máx. 250 MB)');
        }
        if (!out.write(buf)) {
          await new Promise<void>((resolve, reject) => {
            out.once('drain', resolve);
            out.once('error', reject);
          });
        }
      }
      await new Promise<void>((resolve, reject) => {
        out.end((err?: Error | null) => (err ? reject(err) : resolve()));
      });
    } catch (err) {
      out.destroy();
      await fs.unlink(dest).catch(() => undefined);
      throw err;
    }
    void this.cache.prune();
    const cleanTitle = path.basename(filename, path.extname(filename)) || filename;
    await this.enqueue(channelId, dest, cleanTitle);
  }

  /** Executa um controle (pause/resume/skip/stop/volume/loop/seek/queue_remove/queue_move/queue_play_next/queue_jump/queue_shuffle/queue_clear) pela UI local. */
  async control(channelId: string, action: MusicBotCommandType, value?: number | string): Promise<void> {
    const player = this.players.get(channelId);
    if (!player) throw new Error('Canal não está ativo no bot');

    const payload: Record<string, unknown> = {};
    if (action === 'volume' && typeof value === 'number') payload.volume = value;
    if (action === 'loop' && typeof value === 'string') payload.loopMode = value;
    if (action === 'seek' && typeof value === 'number') payload.positionSec = value;
    if (action === 'queue_remove' && typeof value === 'string') payload.trackId = value;
    if (action === 'queue_play_next' && typeof value === 'string') payload.trackId = value;
    if (action === 'queue_jump' && typeof value === 'string') {
      payload.trackId = value;
      payload.nextTrackId = value;
    }
    if (action === 'queue_move' && typeof value === 'string') {
      const sep = value.lastIndexOf(':');
      if (sep > 0) {
        const trackId = value.slice(0, sep);
        const toIndex = Number(value.slice(sep + 1));
        if (trackId && Number.isInteger(toIndex) && toIndex >= 0) {
          payload.trackId = trackId;
          payload.toIndex = toIndex;
        }
      }
    }
    // `queue_shuffle` embaralha a fila localmente via CSPRNG sem exigir payload adicional.

    await player.handleCommand({
      id: crypto.randomBytes(6).toString('hex'),
      channelId,
      type: action,
      payload,
      issuedByUserId: 'local-app',
      createdAt: Date.now(),
    });
  }

  async joinChannel(channelId: string): Promise<void> {
    const player = this.players.get(channelId);
    if (!player) throw new Error('Canal não está ativo no bot');
    await player.join();
  }

  async leaveChannel(channelId: string): Promise<void> {
    const player = this.players.get(channelId);
    if (!player) throw new Error('Canal não está ativo no bot');
    await player.leave();
  }

  getCredentials(channelId: string): Promise<LivekitCredentials> {
    const player = this.players.get(channelId);
    if (!player) throw new Error('Canal não está ativo no bot');
    return player.getCredentials();
  }

  setVoiceState(channelId: string, connected: boolean, info?: string): Promise<void> {
    const player = this.players.get(channelId);
    if (!player) return Promise.resolve();
    return player.onVoiceState(connected, info);
  }

  onTrackEnded(channelId: string, gen: number, failed?: boolean): Promise<void> {
    const player = this.players.get(channelId);
    if (!player) return Promise.resolve();
    return player.onTrackEnded(gen, failed);
  }

  onPosition(channelId: string, gen: number, sec: number): void {
    this.players.get(channelId)?.onPosition(gen, sec);
  }

  streamAudio(channelId: string, gen: number, res: http.ServerResponse): void {
    const player = this.players.get(channelId);
    if (!player) {
      res.writeHead(404);
      res.end();
      return;
    }
    player.streamAudio(gen, res);
  }

  private async pollLoop(token: number, api: BalacopapoApi): Promise<void> {
    const occupiedRetryAt = new Map<string, number>();
    let lastBridgeHeartbeatAt = 0;

    while (token === this.loopToken) {
      const list = [...this.players.values()];
      let backoffMs = 0;

      for (const player of list) {
        if (token !== this.loopToken) return;
        const retryAt = occupiedRetryAt.get(player.channelId);
        if (retryAt && Date.now() < retryAt) {
          continue;
        }
        try {
          const cmds = await api.fetchCommands(player.channelId);
          occupiedRetryAt.delete(player.channelId);
          player.clearOccupied();
          for (const cmd of cmds) await player.handleCommand(cmd, { trustedLocal: false });
          if (player.lastError?.includes('429')) player.lastError = null;
        } catch (err) {
          if (err instanceof RateLimitError) {
            backoffMs = Math.max(backoffMs, (err.retryAfterSec + 1) * 1000);
            this.log(err.message);
            break;
          }
          if (err instanceof ChannelOccupiedError) {
            if (!occupiedRetryAt.has(player.channelId)) {
              this.log(`[${player.channelId}] ${err.message}`);
            }
            occupiedRetryAt.set(player.channelId, Date.now() + 15_000);
            player.setOccupied(err.botName, err.message);
            continue;
          }
          player.lastError = (err as Error).message;
        }
      }

      if (token !== this.loopToken) return;
      const bridgeStatus = this.discordBridge.getStatus();
      if ((bridgeStatus.state === 'running' || bridgeStatus.balacopapoConnected) && bridgeStatus.balacopapoChannelId) {
        if (Date.now() - lastBridgeHeartbeatAt >= 15_000) {
          lastBridgeHeartbeatAt = Date.now();
          try {
            await api.heartbeatBotChannel(bridgeStatus.balacopapoChannelId, 'voice_bridge');
            this.bridgeOccupiedError = null;
          } catch (err) {
            if (err instanceof ChannelOccupiedError) {
              this.bridgeOccupiedError = err.message;
              this.log(`[${bridgeStatus.balacopapoChannelId}] Ponte interrompida: ${err.message}`);
              this.discordBridge.setBalacopapoConnected(false, err.message);
              await this.discordBridge.stop().catch(() => undefined);
            } else if (err instanceof RateLimitError) {
              backoffMs = Math.max(backoffMs, (err.retryAfterSec + 1) * 1000);
            }
          }
        }
      } else {
        lastBridgeHeartbeatAt = 0;
      }

      if (backoffMs > 0) {
        await new Promise((r) => setTimeout(r, backoffMs));
        continue;
      }

      // Ritmo seguro para não estourar o limite de 200 req/min do IP (compartilhado com o cliente web)
      const anyActive = list.some((p) => p.snapshot().connected);
      const baseMs = list.length === 0 ? 5000 : anyActive ? 2500 : 4500;
      const waitMs = Math.max(baseMs, list.length * 1500);
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
}
