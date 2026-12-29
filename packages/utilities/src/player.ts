import crypto from 'node:crypto';
import type http from 'node:http';
import type { MusicBotCommand, MusicLoopMode, MusicPlaybackStatus, MusicTrack } from '@backspace/shared';
import { ChannelOccupiedError, type BalacopapoApi, type LivekitCredentials } from './api.js';
import { CHANNELS, SAMPLE_RATE, streamWav, type StreamWavCompletion } from './audio.js';
import type { UtilitiesConfig } from './config.js';
import { TrackQueue } from './queue.js';
import type { TrackResolver } from './resolver.js';

const WATCHDOG_SAFETY_MARGIN_MS = 5000;

/**
 * Um player por canal de voz: gerencia fila, resolve áudio (yt-dlp/local/URL),
 * entrega o stream WAV estéreo para a WebView (que publica via livekit-client com forceStereo)
 * e reporta o estado ao servidor Balacopapo.
 */
export class ChannelPlayer {
  readonly sessionId = crypto.randomUUID();
  readonly queue = new TrackQueue();
  private status: MusicPlaybackStatus = 'idle';
  private volume = 80;
  private positionSec = 0;
  private startSec = 0;
  private generation = 0;
  private resolvedInput: string | null = null;
  private wantConnected = false;
  private connected = false;
  private idleTimer: NodeJS.Timeout | null = null;
  private reportTimer: NodeJS.Timeout | null = null;
  private watchdogTimer: NodeJS.Timeout | null = null;
  private resolveAbort: AbortController | null = null;
  private activeStreamCleanup: (() => void) | null = null;
  private streamStartSec = 0;
  private streamStartedAtMs = 0;
  private pausedAtMs: number | null = null;
  private accumulatedPausedMs = 0;
  private lastPositionSec = 0;
  private decodedDurationSec: number | null = null;
  occupiedBy: string | null = null;
  lastError: string | null = null;
  private readonly trustedLocalTrackIds = new Set<string>();

  constructor(
    readonly channelId: string,
    private readonly cfg: UtilitiesConfig,
    private readonly api: BalacopapoApi,
    private readonly resolver: TrackResolver,
    private readonly log: (msg: string) => void = console.log,
  ) {}

  snapshot() {
    return {
      sessionId: this.sessionId,
      channelId: this.channelId,
      wantConnected: this.wantConnected,
      connected: this.connected,
      status: this.status,
      generation: this.generation,
      hasInput: this.resolvedInput !== null,
      startSec: this.startSec,
      currentTrack: this.queue.current,
      title: this.queue.current?.title ?? null,
      artist: this.queue.current?.artist ?? null,
      thumbnailUrl: this.queue.current?.thumbnailUrl ?? null,
      positionSec: Math.floor(this.positionSec),
      durationSec: this.queue.current?.durationSec ?? null,
      queueLength: this.queue.queue.length,
      queue: this.queue.queue,
      history: this.queue.history,
      volume: this.volume,
      loopMode: this.queue.loopMode,
      occupiedBy: this.occupiedBy,
      lastError: this.lastError,
    };
  }

  setOccupied(botName?: string, message?: string): void {
    this.occupiedBy = botName?.trim() || 'outro bot';
    this.lastError = message ?? `Canal ocupado por outro bot (${this.occupiedBy})`;
    this.wantConnected = false;
  }

  clearOccupied(): void {
    if (this.occupiedBy !== null) {
      this.occupiedBy = null;
      if (this.lastError?.startsWith('Canal ocupado')) {
        this.lastError = null;
      }
    }
  }

  // ─── Comandos vindos do servidor ou da UI ────────────────────────────────

  async handleCommand(cmd: MusicBotCommand, opts?: { trustedLocal?: boolean }): Promise<void> {
    const trustedLocal = opts?.trustedLocal ?? true;
    const p = cmd.payload ?? {};
    switch (cmd.type) {
      case 'play': {
        const track = p.track as MusicTrack | undefined;
        if (!track?.url) return;
        // Security (MED-18): only tracks enqueued locally by the authenticated
        // Utilidades operator may resolve navidrome://, dlna://, cache files, or
        // LAN allowedOrigins; remote space commands stay strictly public-internet.
        if (trustedLocal && track.id) {
          this.trustedLocalTrackIds.add(track.id);
        }
        if (this.queue.add(track, Boolean(p.playNext))) this.startCurrent(0);
        else this.prefetchNext();
        break;
      }
      case 'pause':
        if (this.queue.current && this.status === 'playing') {
          this.status = 'paused';
          this.pausedAtMs = Date.now();
          this.clearWatchdogTimer();
        }
        break;
      case 'resume':
        if (this.queue.current && this.status === 'paused') {
          this.status = 'playing';
          if (this.pausedAtMs !== null) {
            this.accumulatedPausedMs += Math.max(0, Date.now() - this.pausedAtMs);
            this.pausedAtMs = null;
          }
          if (this.decodedDurationSec !== null && this.streamStartedAtMs > 0) {
            this.armWatchdog(this.generation);
          }
        }
        break;
      case 'skip': {
        const next = this.queue.advance(typeof p.nextTrackId === 'string' ? p.nextTrackId : undefined);
        if (next) this.startCurrent(0);
        else this.stopPlayback();
        break;
      }
      case 'stop':
        this.queue.stop();
        this.stopPlayback();
        break;
      case 'volume':
        if (typeof p.volume === 'number') this.volume = Math.max(0, Math.min(100, p.volume));
        break;
      case 'loop': {
        const m = p.loopMode;
        this.queue.loopMode = (m === 'track' || m === 'queue' ? m : 'off') as MusicLoopMode;
        break;
      }
      case 'seek':
        if (this.queue.current && typeof p.positionSec === 'number') this.startCurrent(p.positionSec);
        break;
      case 'queue_remove':
        if (typeof p.trackId === 'string') {
          const prevNextId = this.queue.queue[0]?.id;
          this.queue.remove(p.trackId);
          if (this.queue.queue[0]?.id !== prevNextId) this.prefetchNext();
        }
        break;
      case 'queue_move':
        if (typeof p.trackId === 'string' && typeof p.toIndex === 'number') {
          const prevNextId = this.queue.queue[0]?.id;
          this.queue.move(p.trackId, p.toIndex);
          if (p.toIndex === 0 || this.queue.queue[0]?.id !== prevNextId) this.prefetchNext();
        }
        break;
      case 'queue_play_next':
        if (typeof p.trackId === 'string' && this.queue.moveToFront(p.trackId)) {
          this.prefetchNext();
        }
        break;
      case 'queue_jump': {
        const targetId =
          typeof p.nextTrackId === 'string'
            ? p.nextTrackId
            : typeof p.trackId === 'string'
              ? p.trackId
              : undefined;
        if (targetId) {
          const next = this.queue.advance(targetId);
          if (next) this.startCurrent(0);
        }
        break;
      }
      case 'queue_shuffle':
        if (Array.isArray(p.orderIds)) {
          this.queue.reorder(p.orderIds.filter((x): x is string => typeof x === 'string'));
        } else {
          this.queue.shuffle();
        }
        this.prefetchNext();
        break;
      case 'queue_clear':
        this.queue.clear();
        break;
      case 'history_clear':
        this.queue.clearHistory();
        break;
    }
    await this.report();
  }

  // ─── Ponte com o WebVoiceEngine (livekit-client na WebView) ──────────────

  async getCredentials(): Promise<LivekitCredentials> {
    try {
      const creds = await this.api.getLivekitCredentials(this.channelId);
      this.clearOccupied();
      return creds;
    } catch (err) {
      if (err instanceof ChannelOccupiedError) {
        this.setOccupied(err.botName, err.message);
      }
      throw err;
    }
  }

  async onVoiceState(connected: boolean, info?: string): Promise<void> {
    this.connected = connected;
    if (info) this.log(`[${this.channelId}] ${info}`);
    await this.report(connected);
  }

  onPosition(gen: number, sec: number): void {
    if (gen !== this.generation) return;
    if (Number.isFinite(sec) && sec >= 0) {
      this.positionSec = sec;
      if (sec > this.lastPositionSec) {
        this.lastPositionSec = sec;
      }
    }
  }

  async onTrackEnded(gen: number, failed = false): Promise<void> {
    if (gen !== this.generation) return;
    let next: MusicTrack | null;
    if (failed) {
      // Nunca re-enfileirar uma faixa com falha mesmo com loopMode === 'queue'
      this.queue.current = null;
      next = this.queue.advance();
    } else {
      next = this.queue.onTrackEnded();
    }
    if (next) {
      this.startCurrent(0);
    } else {
      this.stopPlayback();
    }
    await this.report();
  }

  onStreamComplete(gen: number, info: StreamWavCompletion): void {
    if (info.aborted || gen !== this.generation) return;
    if (info.pcmBytes > 0) {
      this.decodedDurationSec = info.pcmBytes / (SAMPLE_RATE * CHANNELS * 2);
      if (this.status === 'playing') {
        this.armWatchdog(gen);
      }
      return;
    }
    if (info.exitCode !== 0 && info.pcmBytes === 0) {
      void this.onTrackEnded(gen, true);
    }
  }

  streamAudio(gen: number, res: http.ServerResponse): void {
    if (gen !== this.generation || !this.resolvedInput) {
      res.writeHead(404);
      res.end();
      return;
    }
    this.activeStreamCleanup?.();
    this.clearWatchdogTimer();
    this.streamStartSec = this.startSec;
    this.streamStartedAtMs = Date.now();
    this.pausedAtMs = this.status === 'paused' ? Date.now() : null;
    this.accumulatedPausedMs = 0;
    this.lastPositionSec = this.startSec;
    this.decodedDurationSec = null;

    const cleanup = streamWav(
      this.cfg.ffmpegPath,
      this.resolvedInput,
      this.startSec,
      res,
      (msg) => {
        this.lastError = msg;
        this.log(`[${this.channelId}] ${msg}`);
      },
      (info) => {
        this.onStreamComplete(gen, info);
      },
    );
    this.activeStreamCleanup = cleanup;
    res.once('close', () => {
      if (this.activeStreamCleanup === cleanup) {
        this.activeStreamCleanup = null;
      }
    });
  }

  // ─── Reprodução ──────────────────────────────────────────────────────────

  private clearWatchdogTimer(): void {
    if (this.watchdogTimer) {
      clearTimeout(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  private armWatchdog(gen: number): void {
    this.clearWatchdogTimer();
    if (
      gen !== this.generation
      || this.status !== 'playing'
      || this.decodedDurationSec === null
      || this.streamStartedAtMs <= 0
    ) {
      return;
    }
    const elapsedPlaySec = Math.max(0, (Date.now() - this.streamStartedAtMs - this.accumulatedPausedMs) / 1000);
    const posPlayedSec = Math.max(0, this.lastPositionSec - this.streamStartSec);
    const effectivePlayedSec = Math.max(elapsedPlaySec, posPlayedSec);
    const remainingMs =
      Math.max(0, Math.round((this.decodedDurationSec - effectivePlayedSec) * 1000)) + WATCHDOG_SAFETY_MARGIN_MS;

    this.watchdogTimer = setTimeout(() => {
      this.watchdogTimer = null;
      if (gen === this.generation && this.status === 'playing') {
        void this.onTrackEnded(gen, false);
      }
    }, remainingMs);
  }

  private cancelInFlightWork(): void {
    this.clearWatchdogTimer();
    if (this.resolveAbort) {
      this.resolveAbort.abort();
      this.resolveAbort = null;
    }
    if (this.activeStreamCleanup) {
      const cleanup = this.activeStreamCleanup;
      this.activeStreamCleanup = null;
      cleanup();
    }
  }

  private startCurrent(startSec: number): void {
    const track = this.queue.current;
    if (!track) return;
    this.cancelInFlightWork();
    const gen = ++this.generation;
    const abort = new AbortController();
    this.resolveAbort = abort;
    this.resolvedInput = null;
    this.wantConnected = true;
    this.status = 'playing';
    this.startSec = Math.max(0, Math.floor(startSec));
    this.positionSec = this.startSec;
    this.streamStartSec = this.startSec;
    this.streamStartedAtMs = 0;
    this.pausedAtMs = null;
    this.accumulatedPausedMs = 0;
    this.lastPositionSec = this.startSec;
    this.decodedDurationSec = null;
    this.lastError = null;
    this.clearIdleTimer();
    void this.prepareTrack(gen, track, abort.signal);
  }

  private stopPlayback(): void {
    this.cancelInFlightWork();
    this.generation++;
    this.resolvedInput = null;
    this.status = 'idle';
    this.startSec = 0;
    this.positionSec = 0;
    this.streamStartSec = 0;
    this.streamStartedAtMs = 0;
    this.pausedAtMs = null;
    this.accumulatedPausedMs = 0;
    this.lastPositionSec = 0;
    this.decodedDurationSec = null;
    this.armIdleTimer();
  }

  private prefetchNext(): void {
    const next = this.queue.queue[0];
    if (next) {
      this.resolver.prefetch(next, { trustedLocal: this.trustedLocalTrackIds.has(next.id) });
    }
  }

  private async prepareTrack(gen: number, track: MusicTrack, signal: AbortSignal): Promise<void> {
    try {
      const trustedLocal = this.trustedLocalTrackIds.has(track.id);
      this.log(`[${this.channelId}] resolvendo faixa (${track.source}): ${track.url}`);
      const resolved = await this.resolver.resolve(track, signal, { trustedLocal });
      if (gen !== this.generation) return;
      if (resolved.meta && this.queue.current?.id === track.id) {
        Object.assign(this.queue.current, {
          title: resolved.meta.title ?? track.title,
          artist: resolved.meta.artist ?? track.artist,
          durationSec: resolved.meta.durationSec ?? track.durationSec,
          thumbnailUrl: resolved.meta.thumbnailUrl ?? track.thumbnailUrl,
        });
      }
      this.resolvedInput = resolved.input;
      this.log(`[${this.channelId}] tocando (48 kHz estéreo): ${this.queue.current?.title ?? track.title}`);
      this.prefetchNext();
      this.startReportTimer(gen);
      await this.report();
    } catch (err) {
      if (gen !== this.generation) return;
      this.lastError = (err as Error).message;
      this.log(`[${this.channelId}] erro ao preparar "${track.title}": ${this.lastError}`);
      await this.onTrackEnded(gen, true);
    }
  }

  // ─── Estado / ciclo de vida ──────────────────────────────────────────────

  private async report(connected?: boolean): Promise<void> {
    try {
      await this.api.reportState(this.channelId, {
        botConnected: connected ?? this.connected,
        botName: this.cfg.botName,
        status: this.status,
        currentTrack: this.queue.current,
        positionSec: Math.floor(this.positionSec),
        volume: this.volume,
        loopMode: this.queue.loopMode,
        queue: this.queue.queue,
      });
      this.clearOccupied();
    } catch (err) {
      if (err instanceof ChannelOccupiedError) {
        this.setOccupied(err.botName, err.message);
        return;
      }
      this.log(`[${this.channelId}] falha ao reportar estado: ${(err as Error).message}`);
    }
  }

  private startReportTimer(gen: number): void {
    if (this.reportTimer) clearInterval(this.reportTimer);
    this.reportTimer = setInterval(() => {
      if (gen !== this.generation) {
        if (this.reportTimer) clearInterval(this.reportTimer);
        this.reportTimer = null;
        return;
      }
      void this.report();
    }, 5000);
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }

  private armIdleTimer(): void {
    this.clearIdleTimer();
    this.idleTimer = setTimeout(() => {
      void this.leave();
    }, this.cfg.idleLeaveSec * 1000);
  }

  async join(): Promise<void> {
    this.lastError = null;
    this.occupiedBy = null;
    this.wantConnected = true;
    this.armIdleTimer();
    await this.report(this.connected);
  }

  async leave(): Promise<void> {
    this.clearIdleTimer();
    if (this.reportTimer) clearInterval(this.reportTimer);
    this.reportTimer = null;
    this.cancelInFlightWork();
    this.generation++;
    this.resolvedInput = null;
    this.wantConnected = false;
    this.connected = false;
    this.status = 'idle';
    this.startSec = 0;
    this.positionSec = 0;
    this.streamStartSec = 0;
    this.streamStartedAtMs = 0;
    this.pausedAtMs = null;
    this.accumulatedPausedMs = 0;
    this.lastPositionSec = 0;
    this.decodedDurationSec = null;
    await this.report(false);
  }
}
