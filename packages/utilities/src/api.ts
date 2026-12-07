import type { MusicBotCommand, MusicPlayerState, MusicTrack, MusicLoopMode, MusicPlaybackStatus } from '@backspace/shared';
import type { UtilitiesConfig } from './config.js';

export interface BotInfo {
  space: { id: string; name: string };
  key: { id: string; name: string; scopes: string[] };
  voiceChannels: {
    id: string;
    name: string;
    activeBot?: { keyId: string | null; botName: string } | null;
  }[];
}

export interface LivekitCredentials {
  token: string;
  url: string;
  room: string;
  maxBitrateBps?: number;
  stereo?: boolean;
}

export interface BotStateReport {
  botConnected?: boolean;
  botName?: string;
  status?: MusicPlaybackStatus;
  currentTrack?: MusicTrack | null;
  positionSec?: number;
  volume?: number;
  loopMode?: MusicLoopMode;
  queue?: MusicTrack[];
}

export class RateLimitError extends Error {
  constructor(readonly retryAfterSec: number, message: string) {
    super(message);
    this.name = 'RateLimitError';
  }
}

export class ChannelOccupiedError extends Error {
  readonly status = 409;
  readonly code = 'bot_channel_occupied';
  constructor(
    readonly botName: string | undefined,
    message: string,
  ) {
    super(message);
    this.name = 'ChannelOccupiedError';
  }
}

export class BalacopapoApi {
  constructor(private readonly cfg: UtilitiesConfig) {}

  private normalizeLivekitUrl(url: string): string {
    if (url.startsWith('/')) {
      const u = new URL(url, this.cfg.baseUrl);
      u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
      return u.toString();
    }
    return url;
  }

  private async request<T>(method: string, route: string, body?: unknown): Promise<T> {
    const fullUrl = `${this.cfg.baseUrl}${route}`;
    const res = await fetch(fullUrl, {
      method,
      headers: {
        'X-Api-Key': this.cfg.apiKey,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
    const text = await res.text();
    if (res.status === 429) {
      let retryAfter = Number(res.headers.get('retry-after')) || 10;
      try {
        const parsed = JSON.parse(text) as { retryAfter?: number };
        if (typeof parsed.retryAfter === 'number' && parsed.retryAfter > 0) retryAfter = parsed.retryAfter;
      } catch {
        /* ignore */
      }
      throw new RateLimitError(retryAfter, `Rate limit (429) — aguardando ${retryAfter}s`);
    }
    if (res.status === 409) {
      let botName: string | undefined;
      let serverMsg = '';
      try {
        const parsed = JSON.parse(text) as {
          code?: string;
          error?: string;
          details?: { botName?: unknown };
        };
        if (typeof parsed.details?.botName === 'string' && parsed.details.botName.trim()) {
          botName = parsed.details.botName.trim();
        }
        if (typeof parsed.error === 'string') serverMsg = parsed.error;
      } catch {
        /* ignore */
      }
      const msg = botName
        ? `Canal ocupado por outro bot (${botName})`
        : serverMsg || 'Canal ocupado por outro bot';
      throw new ChannelOccupiedError(botName, msg);
    }
    if (!res.ok) {
      throw new Error(`${method} ${route} → HTTP ${res.status}${text && !text.startsWith('<') ? `: ${text.slice(0, 120)}` : ''}`);
    }
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new Error(
        `A instância respondeu HTML em vez de JSON em ${route} — verifique se a URL (${this.cfg.baseUrl}) está correta e se a instância Balacopapo está atualizada com a API do aplicativo.`,
      );
    }
  }

  getInfo(): Promise<BotInfo> {
    return this.request('GET', '/api/spaces/bot/info');
  }

  async fetchCommands(channelId: string): Promise<MusicBotCommand[]> {
    const r = await this.request<{ commands: MusicBotCommand[] }>('GET', `/api/music/bot/${encodeURIComponent(channelId)}/commands`);
    return r.commands;
  }

  reportState(channelId: string, report: BotStateReport): Promise<MusicPlayerState> {
    return this.request('POST', `/api/music/bot/${encodeURIComponent(channelId)}/state`, report);
  }

  async getLivekitCredentials(channelId: string): Promise<LivekitCredentials> {
    const creds = await this.request<LivekitCredentials>(
      'POST',
      `/api/music/bot/${encodeURIComponent(channelId)}/livekit-token`,
      {
        botName: this.cfg.botName,
        botAvatarUrl: this.cfg.botAvatarUrl || undefined,
      },
    );
    creds.url = this.normalizeLivekitUrl(creds.url);
    return creds;
  }

  async getBridgeLivekitCredentials(
    channelId: string,
    botName: string,
    botAvatarUrl?: string,
  ): Promise<LivekitCredentials & { scopes?: string[] }> {
    const creds = await this.request<LivekitCredentials & { scopes?: string[] }>(
      'POST',
      `/api/spaces/bot/${encodeURIComponent(channelId)}/livekit-token`,
      {
        botName,
        botAvatarUrl: botAvatarUrl || undefined,
      },
    );
    creds.url = this.normalizeLivekitUrl(creds.url);
    return creds;
  }

  async releaseBotChannel(channelId: string, role?: 'music' | 'voice_bridge'): Promise<void> {
    await this.request<{ ok?: boolean }>(
      'POST',
      `/api/spaces/bot/${encodeURIComponent(channelId)}/release`,
      role ? { role } : {},
    );
  }

  async heartbeatBotChannel(channelId: string, role: 'music' | 'voice_bridge' = 'voice_bridge'): Promise<void> {
    await this.request<{ ok?: boolean }>(
      'POST',
      `/api/spaces/bot/${encodeURIComponent(channelId)}/heartbeat`,
      { role },
    );
  }
}
