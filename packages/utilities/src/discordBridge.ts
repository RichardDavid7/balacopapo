import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { PassThrough } from 'node:stream';
import {
  AudioPlayerStatus,
  EndBehaviorType,
  NoSubscriberBehavior,
  StreamType,
  VoiceConnectionStatus,
  createAudioPlayer,
  createAudioResource,
  entersState,
  joinVoiceChannel,
  type AudioPlayer,
  type AudioReceiveStream,
  type DiscordGatewayAdapterCreator,
  type DiscordGatewayAdapterLibraryMethods,
  type PlayerSubscription,
  type VoiceConnection,
} from '@discordjs/voice';
import prism from 'prism-media';
import WebSocket, { type RawData } from 'ws';

// ============================================================================
// Constants & Types
// ============================================================================

export const DISCORD_API_BASE = 'https://discord.com/api/v10';
export const DISCORD_GATEWAY_URL = 'wss://gateway.discord.gg/?v=10&encoding=json';
/** GUILDS (1 << 0) | GUILD_VOICE_STATES (1 << 7) = 129 */
export const DISCORD_GATEWAY_INTENTS = (1 << 0) | (1 << 7);

export const PCM_SAMPLE_RATE = 48_000;
export const PCM_CHANNELS = 2;
export const PCM_FRAME_SAMPLES = 960;
export const PCM_FRAME_BYTES = PCM_FRAME_SAMPLES * PCM_CHANNELS * 2; // 3840 bytes (20ms @ 48kHz stereo s16le)
/** ~500ms max outbound PCM backlog (25 frames × 20ms) so bridge latency never drifts. */
export const MAX_OUTBOUND_BACKLOG_BYTES = PCM_FRAME_BYTES * 25;
/** ~500ms max per-speaker receive buffer before dropping stale PCM frames. */
export const MAX_SPEAKER_BUFFER_BYTES = PCM_FRAME_BYTES * 25;
/** ~120ms target per-speaker buffer kept after trimming an overflow stall. */
export const TARGET_SPEAKER_BUFFER_BYTES = PCM_FRAME_BYTES * 6;
/** 80ms (4 × 20ms) per-speaker initial jitter pre-buffer before draining a talkspurt. */
export const SPEAKER_PRIME_FRAMES = 4;
/** 60ms (3 × 20ms) without new packets flushes short <80ms utterances so nothing lingers. */
export const SPEAKER_STALL_FLUSH_TICKS = 3;
/** 60ms (3 × 20ms) of empty buffer resets priming so the next talkspurt cleanly pre-buffers. */
export const SPEAKER_RESET_PRIME_EMPTY_TICKS = 3;
/** Keep speaker receive stream + Opus decoder alive for 30s of inactivity across pauses/breaths. */
export const SPEAKER_INACTIVITY_MS = 30_000;
/** Max 20ms frames drained in a single monotonic wakeup after an event-loop stall (120ms). */
export const MIXER_MAX_CATCHUP_FRAMES = 6;

const REST_TIMEOUT_MS = 15_000;
const GATEWAY_READY_TIMEOUT_MS = 15_000;
const VOICE_READY_TIMEOUT_MS = 20_000;
const MIXER_INTERVAL_MS = 20;
const SPEAKER_ERROR_RESUBSCRIBE_WINDOW_MS = 2_000;
const SPEAKER_ERROR_MAX_RETRIES = 3;
const MIN_HEARTBEAT_INTERVAL_MS = 5_000;
const MAX_HEARTBEAT_INTERVAL_MS = 120_000;
const DEFAULT_HEARTBEAT_INTERVAL_MS = 41_250;
const DISCORD_USER_AGENT = 'Balacopapo-Utilidades (https://github.com/RichardDavid7/balacopapo, 1.3.0)';

const DISCORD_GATEWAY_ENDPOINTS: Readonly<Record<string, string>> = {
  'gateway.discord.gg': DISCORD_GATEWAY_URL,
  'gateway-us-east1-b.discord.gg': 'wss://gateway-us-east1-b.discord.gg/?v=10&encoding=json',
  'gateway-us-east1-c.discord.gg': 'wss://gateway-us-east1-c.discord.gg/?v=10&encoding=json',
  'gateway-us-east1-d.discord.gg': 'wss://gateway-us-east1-d.discord.gg/?v=10&encoding=json',
  'gateway-us-central1-a.discord.gg': 'wss://gateway-us-central1-a.discord.gg/?v=10&encoding=json',
  'gateway-us-central1-b.discord.gg': 'wss://gateway-us-central1-b.discord.gg/?v=10&encoding=json',
  'gateway-us-central1-c.discord.gg': 'wss://gateway-us-central1-c.discord.gg/?v=10&encoding=json',
  'gateway-us-central1-f.discord.gg': 'wss://gateway-us-central1-f.discord.gg/?v=10&encoding=json',
  'gateway-us-west1-a.discord.gg': 'wss://gateway-us-west1-a.discord.gg/?v=10&encoding=json',
  'gateway-us-west1-b.discord.gg': 'wss://gateway-us-west1-b.discord.gg/?v=10&encoding=json',
  'gateway-us-west1-c.discord.gg': 'wss://gateway-us-west1-c.discord.gg/?v=10&encoding=json',
  'gateway-europe-west1-b.discord.gg': 'wss://gateway-europe-west1-b.discord.gg/?v=10&encoding=json',
  'gateway-europe-west1-c.discord.gg': 'wss://gateway-europe-west1-c.discord.gg/?v=10&encoding=json',
  'gateway-europe-west1-d.discord.gg': 'wss://gateway-europe-west1-d.discord.gg/?v=10&encoding=json',
  'gateway-asia-east1-a.discord.gg': 'wss://gateway-asia-east1-a.discord.gg/?v=10&encoding=json',
  'gateway-asia-east1-b.discord.gg': 'wss://gateway-asia-east1-b.discord.gg/?v=10&encoding=json',
  'gateway-asia-east1-c.discord.gg': 'wss://gateway-asia-east1-c.discord.gg/?v=10&encoding=json',
  'gateway-southamerica-east1-a.discord.gg': 'wss://gateway-southamerica-east1-a.discord.gg/?v=10&encoding=json',
  'gateway-southamerica-east1-b.discord.gg': 'wss://gateway-southamerica-east1-b.discord.gg/?v=10&encoding=json',
  'gateway-southamerica-east1-c.discord.gg': 'wss://gateway-southamerica-east1-c.discord.gg/?v=10&encoding=json',
};

const FATAL_GATEWAY_CLOSE_CODES = new Set([4004, 4010, 4011, 4012, 4013, 4014]);

export interface DiscordBotUser {
  id: string;
  username: string;
  avatarUrl: string | null;
}

export interface DiscordGuild {
  id: string;
  name: string;
  iconUrl: string | null;
}

export interface DiscordVoiceChannel {
  id: string;
  name: string;
  type: 'voice' | 'stage';
}

export type BridgeRunState = 'stopped' | 'connecting' | 'running' | 'error';

export interface DiscordBridgeStatus {
  state: BridgeRunState;
  error: string | null;
  balacopapoChannelId: string | null;
  guildId: string | null;
  guildName: string | null;
  discordChannelId: string | null;
  discordChannelName: string | null;
  discordConnected: boolean;
  balacopapoConnected: boolean;
  activeDiscordSpeakers: string[];
  discordToBalacopapoVolume: number;
  balacopapoToDiscordVolume: number;
}

export interface DiscordBridgeStartOptions {
  token: string;
  balacopapoChannelId: string;
  guildId: string;
  guildName?: string;
  discordChannelId: string;
  discordChannelName?: string;
  discordToBalacopapoVolume?: number;
  balacopapoToDiscordVolume?: number;
}

type VoiceServerUpdatePayload = Parameters<DiscordGatewayAdapterLibraryMethods['onVoiceServerUpdate']>[0];
type VoiceStateUpdatePayload = Parameters<DiscordGatewayAdapterLibraryMethods['onVoiceStateUpdate']>[0];

// ============================================================================
// Pure PCM Audio Helpers
// ============================================================================

function clampGain(gainScale: number): number {
  if (typeof gainScale !== 'number' || !Number.isFinite(gainScale)) return 1;
  if (gainScale <= 0) return 0;
  if (gainScale >= 2) return 2;
  return gainScale;
}

function clampInt16(value: number): number {
  if (value > 32767) return 32767;
  if (value < -32768) return -32768;
  return value;
}

function clampVolumePercent(value: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.round(Math.max(0, Math.min(200, value)));
}

/**
 * Escala um quadro PCM s16le aplicando ganho limitado a 0..2.0 com clamp em -32768..32767.
 */
export function scalePcmFrame(frame: Buffer, gainScale: number): Buffer {
  const byteLength = frame.length - (frame.length % 2);
  if (byteLength === 0) return Buffer.alloc(0);

  const gain = clampGain(gainScale);
  if (gain === 0) return Buffer.alloc(byteLength);
  if (gain === 1) return Buffer.from(frame.subarray(0, byteLength));

  const out = Buffer.allocUnsafe(byteLength);
  for (let offset = 0; offset < byteLength; offset += 2) {
    const sample = frame.readInt16LE(offset);
    out.writeInt16LE(clampInt16(Math.round(sample * gain)), offset);
  }
  return out;
}

/**
 * Mixa múltiplos quadros PCM 48kHz estéreo s16le de 3840 bytes, aplica gainScale (0..2.0)
 * e faz saturação segura em [-32768, 32767]. Sempre retorna exatamente 3840 bytes.
 */
export function mixPcmFrames(frames: Buffer[], gainScale: number): Buffer {
  const gain = clampGain(gainScale);
  if (frames.length === 0 || gain === 0) {
    return Buffer.alloc(PCM_FRAME_BYTES);
  }

  const sampleCount = PCM_FRAME_BYTES / 2;
  const accumulator = new Int32Array(sampleCount);

  for (const frame of frames) {
    const samplesInFrame = Math.min(sampleCount, Math.floor(frame.length / 2));
    for (let i = 0; i < samplesInFrame; i++) {
      accumulator[i] = (accumulator[i] ?? 0) + frame.readInt16LE(i * 2);
    }
  }

  const out = Buffer.allocUnsafe(PCM_FRAME_BYTES);
  for (let i = 0; i < sampleCount; i++) {
    const mixed = Math.round((accumulator[i] ?? 0) * gain);
    out.writeInt16LE(clampInt16(mixed), i * 2);
  }
  return out;
}

/**
 * Gera um quadro PCM de 20ms (3840 bytes) com rampa suave de decaimento linear a partir do último
 * par estéreo `(lastL, lastR)` até zero (6ms = 288 amostras por padrão), evitando cliques audíveis
 * quando ocorre perda/atraso abrupto de pacote no meio de uma fala.
 */
export function buildFadeOutTailFrame(lastL: number, lastR: number, rampSamples = 288): Buffer {
  const out = Buffer.alloc(PCM_FRAME_BYTES);
  const startL = clampInt16(Math.round(Number.isFinite(lastL) ? lastL : 0));
  const startR = clampInt16(Math.round(Number.isFinite(lastR) ? lastR : 0));
  if (startL === 0 && startR === 0) return out;

  const steps = Math.max(1, Math.min(PCM_FRAME_SAMPLES, Math.trunc(rampSamples)));
  for (let i = 0; i < steps; i++) {
    const scale = (steps - 1 - i) / steps;
    out.writeInt16LE(clampInt16(Math.round(startL * scale)), i * 4);
    out.writeInt16LE(clampInt16(Math.round(startR * scale)), i * 4 + 2);
  }
  return out;
}

/**
 * Wrapper de `PassThrough` com fila de backpressure limitada (~500ms por padrão)
 * que descarta os quadros mais antigos quando há acúmulo, mantendo a latência baixa.
 */
export class BoundedPcmOutput {
  readonly stream: PassThrough;
  private readonly queue: Buffer[] = [];
  private queuedBytes = 0;
  private backpressured = false;
  private droppedFramesCount = 0;
  private droppedBytesCount = 0;

  constructor(readonly maxBacklogBytes = MAX_OUTBOUND_BACKLOG_BYTES) {
    // highWaterMark pequeno (1 quadro = 20ms) mantém o controle do backlog na fila FIFO acima.
    this.stream = new PassThrough({ highWaterMark: PCM_FRAME_BYTES });
    this.stream.on('drain', () => {
      this.backpressured = false;
      this.flush();
    });
    this.stream.on('close', () => {
      this.queue.length = 0;
      this.queuedBytes = 0;
      this.backpressured = false;
    });
  }

  get bufferedBytes(): number {
    return this.queuedBytes + this.stream.readableLength + this.stream.writableLength;
  }

  get queuedBacklogBytes(): number {
    return this.queuedBytes;
  }

  get droppedFrames(): number {
    return this.droppedFramesCount;
  }

  get droppedBytes(): number {
    return this.droppedBytesCount;
  }

  push(frame: Buffer): void {
    if (this.stream.destroyed || this.stream.writableEnded || frame.length === 0) return;

    this.queue.push(frame);
    this.queuedBytes += frame.length;

    const streamPending = this.stream.readableLength + this.stream.writableLength;
    const maxQueueBudget = Math.max(PCM_FRAME_BYTES, this.maxBacklogBytes - streamPending);
    while (this.queuedBytes > maxQueueBudget && this.queue.length > 1) {
      const stale = this.queue.shift();
      if (!stale) break;
      this.queuedBytes -= stale.length;
      this.droppedFramesCount += 1;
      this.droppedBytesCount += stale.length;
    }

    if (!this.backpressured) {
      this.flush();
    }
  }

  private flush(): void {
    while (
      !this.backpressured &&
      this.queue.length > 0 &&
      !this.stream.destroyed &&
      !this.stream.writableEnded
    ) {
      const next = this.queue.shift();
      if (!next) break;
      this.queuedBytes -= next.length;
      const canContinue = this.stream.write(next);
      if (!canContinue) {
        this.backpressured = true;
        break;
      }
    }
  }

  destroy(): void {
    this.queue.length = 0;
    this.queuedBytes = 0;
    this.backpressured = false;
    if (!this.stream.destroyed) {
      this.stream.destroy();
    }
  }
}

// ============================================================================
// Discord REST API v10 Helpers
// ============================================================================

function normalizeBotToken(raw: string): string {
  const cleaned = typeof raw === 'string' ? raw.trim().replace(/^Bot\s+/i, '').trim() : '';
  if (!cleaned) {
    throw new Error('Informe o token do bot do Discord');
  }
  if (/[\r\n]/.test(cleaned)) {
    throw new Error('Token do bot do Discord inválido');
  }
  return cleaned;
}

function normalizeDiscordId(raw: string, label: string): string {
  const cleaned = typeof raw === 'string' ? raw.trim() : '';
  if (!cleaned || /[/?#\\\r\n]/.test(cleaned) || cleaned.includes('..')) {
    throw new Error(`${label} inválido`);
  }
  return cleaned;
}

function extractDiscordApiErrorMessage(bodyText: string): string | null {
  if (!bodyText) return null;
  try {
    const parsed = JSON.parse(bodyText) as { message?: unknown };
    if (typeof parsed.message === 'string' && parsed.message.trim()) {
      return parsed.message.trim().slice(0, 160);
    }
  } catch {
    // corpo não-JSON
  }
  return null;
}

function parseRetryAfterSeconds(res: Response, bodyText: string): number | null {
  const headerRaw = res.headers.get('retry-after');
  if (headerRaw) {
    const headerNum = Number(headerRaw);
    if (Number.isFinite(headerNum) && headerNum > 0) {
      return Math.ceil(headerNum);
    }
  }
  try {
    const parsed = JSON.parse(bodyText) as { retry_after?: unknown };
    if (typeof parsed.retry_after === 'number' && Number.isFinite(parsed.retry_after) && parsed.retry_after > 0) {
      return Math.ceil(parsed.retry_after);
    }
  } catch {
    // ignora
  }
  return null;
}

async function discordRestGet<T>(token: string, endpointPath: string): Promise<T> {
  const cleanToken = normalizeBotToken(token);
  let res: Response;
  try {
    res = await fetch(`${DISCORD_API_BASE}${endpointPath}`, {
      method: 'GET',
      headers: {
        Authorization: `Bot ${cleanToken}`,
        'User-Agent': DISCORD_USER_AGENT,
      },
      signal: AbortSignal.timeout(REST_TIMEOUT_MS),
    });
  } catch (err) {
    if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      throw new Error('Tempo limite excedido ao conectar à API do Discord');
    }
    throw new Error(
      `Falha de rede ao consultar a API do Discord: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const bodyText = await res.text();

  if (res.status === 401) {
    throw new Error('Token do bot do Discord inválido ou expirado (401)');
  }
  if (res.status === 403) {
    throw new Error('O bot do Discord não tem permissão para acessar este recurso (403)');
  }
  if (res.status === 429) {
    const retryAfter = parseRetryAfterSeconds(res, bodyText);
    const suffix = retryAfter ? ` — tente novamente em ${retryAfter}s` : '';
    throw new Error(`Limite de requisições da API do Discord excedido (429)${suffix}`);
  }
  if (!res.ok) {
    const apiMsg = extractDiscordApiErrorMessage(bodyText);
    throw new Error(`Erro na API do Discord (HTTP ${res.status})${apiMsg ? `: ${apiMsg}` : ''}`);
  }

  try {
    return JSON.parse(bodyText) as T;
  } catch {
    throw new Error('Resposta inválida (não-JSON) recebida da API do Discord');
  }
}

interface RawDiscordUser {
  id?: unknown;
  username?: unknown;
  avatar?: unknown;
}

interface RawDiscordGuild {
  id?: unknown;
  name?: unknown;
  icon?: unknown;
}

interface RawDiscordChannel {
  id?: unknown;
  name?: unknown;
  type?: unknown;
  position?: unknown;
}

/**
 * Valida o token do bot via `GET /users/@me` e retorna os dados básicos do bot.
 */
export async function testDiscordBotToken(token: string): Promise<DiscordBotUser> {
  const data = await discordRestGet<RawDiscordUser>(token, '/users/@me');
  if (typeof data.id !== 'string' || !data.id || typeof data.username !== 'string' || !data.username) {
    throw new Error('A API do Discord retornou um perfil de bot incompleto');
  }
  const avatarHash = typeof data.avatar === 'string' && data.avatar.trim() ? data.avatar.trim() : null;
  const avatarUrl = avatarHash
    ? `https://cdn.discordapp.com/avatars/${encodeURIComponent(data.id)}/${encodeURIComponent(avatarHash)}.${avatarHash.startsWith('a_') ? 'gif' : 'png'}?size=128`
    : null;
  return {
    id: data.id,
    username: data.username,
    avatarUrl,
  };
}

/**
 * Lista os guilds em que o bot do Discord está presente (`GET /users/@me/guilds`).
 */
export async function listDiscordGuilds(token: string): Promise<DiscordGuild[]> {
  const rawList = await discordRestGet<RawDiscordGuild[]>(token, '/users/@me/guilds');
  if (!Array.isArray(rawList)) {
    throw new Error('A API do Discord retornou uma lista de comunidades inválida');
  }
  const guilds: DiscordGuild[] = [];
  for (const item of rawList) {
    if (typeof item.id !== 'string' || !item.id || typeof item.name !== 'string') continue;
    const iconHash = typeof item.icon === 'string' && item.icon.trim() ? item.icon.trim() : null;
    const iconUrl = iconHash
      ? `https://cdn.discordapp.com/icons/${encodeURIComponent(item.id)}/${encodeURIComponent(iconHash)}.${iconHash.startsWith('a_') ? 'gif' : 'png'}?size=128`
      : null;
    guilds.push({
      id: item.id,
      name: item.name,
      iconUrl,
    });
  }
  return guilds;
}

/**
 * Lista os canais de voz (`type === 2`) e palco (`type === 13`) de um guild, ordenados por `position`.
 */
export async function listDiscordVoiceChannels(token: string, guildId: string): Promise<DiscordVoiceChannel[]> {
  const cleanGuildId = normalizeDiscordId(guildId, 'ID do guild do Discord');
  const rawList = await discordRestGet<RawDiscordChannel[]>(
    token,
    `/guilds/${encodeURIComponent(cleanGuildId)}/channels`,
  );
  if (!Array.isArray(rawList)) {
    throw new Error('A API do Discord retornou uma lista de canais inválida');
  }

  const filtered: Array<DiscordVoiceChannel & { position: number }> = [];
  for (const ch of rawList) {
    if (typeof ch.id !== 'string' || !ch.id || typeof ch.name !== 'string') continue;
    if (ch.type !== 2 && ch.type !== 13) continue;
    const position = typeof ch.position === 'number' && Number.isFinite(ch.position) ? ch.position : 0;
    filtered.push({
      id: ch.id,
      name: ch.name,
      type: ch.type === 13 ? 'stage' : 'voice',
      position,
    });
  }

  filtered.sort((a, b) => a.position - b.position || a.name.localeCompare(b.name));
  return filtered.map(({ id, name, type }) => ({ id, name, type }));
}

// ============================================================================
// Lightweight Discord Gateway v10 Client & @discordjs/voice Adapter
// ============================================================================

interface GatewayPayload {
  op: number;
  d: unknown;
  s?: number | null;
  t?: string | null;
}

interface RawMemberInfo {
  nick?: unknown;
  user?: {
    id?: unknown;
    username?: unknown;
    global_name?: unknown;
  };
}

export function buildGatewayUrl(baseUrl: string): string {
  try {
    const parsed = new URL(baseUrl);
    if (parsed.protocol !== 'wss:' || parsed.username || parsed.password || parsed.port) {
      return DISCORD_GATEWAY_URL;
    }
    const host = parsed.hostname.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(DISCORD_GATEWAY_ENDPOINTS, host)) {
      return DISCORD_GATEWAY_ENDPOINTS[host]!;
    }
    return DISCORD_GATEWAY_URL;
  } catch {
    return DISCORD_GATEWAY_URL;
  }
}

function formatFatalGatewayClose(code: number): string {
  switch (code) {
    case 4004:
      return 'Token do bot do Discord rejeitado pelo Gateway (4004)';
    case 4013:
      return 'Intents inválidas rejeitadas pelo Gateway do Discord (4013)';
    case 4014:
      return 'Intents não autorizadas para este bot no Portal de Desenvolvedores do Discord (4014)';
    default:
      return `Gateway do Discord encerrou a conexão com código fatal (${code})`;
  }
}

export class DiscordGatewayClient {
  private ws: WebSocket | null = null;
  private seq: number | null = null;
  private sessionId: string | null = null;
  private resumeGatewayUrl: string | null = null;
  private shouldResume = false;
  private heartbeatAcked = true;
  private heartbeatIntervalTimer: NodeJS.Timeout | null = null;
  private heartbeatJitterTimer: NodeJS.Timeout | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private reconnectAttempts = 0;
  private destroyed = false;
  private botUserId: string;
  private readonly adapters = new Map<string, DiscordGatewayAdapterLibraryMethods>();
  private readonly memberNames = new Map<string, string>();

  private readyResolve: (() => void) | null = null;
  private readyReject: ((err: Error) => void) | null = null;

  constructor(
    private readonly token: string,
    botUserId: string,
    private readonly log: (msg: string) => void = () => {},
    private readonly onFatalError?: (err: Error) => void,
  ) {
    this.botUserId = botUserId;
  }

  getMemberDisplayName(userId: string): string | null {
    return this.memberNames.get(userId) ?? null;
  }

  connect(timeoutMs = GATEWAY_READY_TIMEOUT_MS): Promise<void> {
    if (this.destroyed) {
      return Promise.reject(new Error('Cliente do Gateway do Discord já foi encerrado'));
    }

    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        this.readyResolve = null;
        this.readyReject = null;
        this.destroy();
        reject(new Error('Tempo limite excedido ao aguardar READY do Gateway do Discord'));
      }, timeoutMs);
      timer.unref?.();

      this.readyResolve = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.readyResolve = null;
        this.readyReject = null;
        resolve();
      };

      this.readyReject = (err: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.readyResolve = null;
        this.readyReject = null;
        reject(err);
      };

      this.openSocket(DISCORD_GATEWAY_URL);
    });
  }

  createAdapterCreator(guildId: string): DiscordGatewayAdapterCreator {
    return (methods: DiscordGatewayAdapterLibraryMethods) => {
      this.adapters.set(guildId, methods);
      return {
        sendPayload: (payload: unknown): boolean => {
          if (this.destroyed || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
            return false;
          }
          try {
            this.ws.send(JSON.stringify(payload));
            return true;
          } catch {
            return false;
          }
        },
        destroy: () => {
          if (this.adapters.get(guildId) === methods) {
            this.adapters.delete(guildId);
          }
        },
      };
    };
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.clearTimers();

    if (this.readyReject) {
      const reject = this.readyReject;
      this.readyResolve = null;
      this.readyReject = null;
      reject(new Error('Conexão com o Gateway do Discord cancelada'));
    }

    const adapters = [...this.adapters.values()];
    this.adapters.clear();
    for (const adapter of adapters) {
      try {
        adapter.destroy();
      } catch {
        // ignora
      }
    }

    const socket = this.ws;
    this.ws = null;
    if (socket) {
      socket.removeAllListeners();
      socket.on('error', () => {});
      try {
        if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
          socket.close(1000, 'Bridge stopped');
        }
      } catch {
        // ignora
      }
    }
  }

  private openSocket(url: string): void {
    if (this.destroyed) return;
    this.clearHeartbeatTimers();

    const prev = this.ws;
    if (prev) {
      prev.removeAllListeners();
      prev.on('error', () => {});
      try {
        prev.terminate();
      } catch {
        // ignora
      }
    }

    const ws = new WebSocket(buildGatewayUrl(url));
    this.ws = ws;

    ws.on('message', (raw: RawData) => {
      if (this.ws !== ws || this.destroyed) return;
      this.handleRawMessage(raw);
    });

    ws.on('error', (err: Error) => {
      if (this.ws !== ws || this.destroyed) return;
      this.log(`[DiscordGateway] Erro WebSocket: ${err.message}`);
    });

    ws.on('close', (code: number) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.clearHeartbeatTimers();
      if (this.destroyed) return;

      if (FATAL_GATEWAY_CLOSE_CODES.has(code)) {
        const fatalErr = new Error(formatFatalGatewayClose(code));
        this.log(`[DiscordGateway] ${fatalErr.message}`);
        this.destroyed = true;
        if (this.readyReject) {
          this.readyReject(fatalErr);
        }
        this.onFatalError?.(fatalErr);
        return;
      }

      if (code === 4007 || code === 4009) {
        this.sessionId = null;
        this.resumeGatewayUrl = null;
        this.seq = null;
        this.shouldResume = false;
      } else if (this.sessionId && this.seq !== null) {
        this.shouldResume = true;
      }

      const delayMs = code === 4000 ? 250 : Math.min(15_000, 1000 * 2 ** Math.min(this.reconnectAttempts, 4));
      this.reconnectAttempts += 1;
      this.log(`[DiscordGateway] Conexão encerrada (código ${code}); reconectando em ${delayMs}ms...`);
      this.scheduleReconnect(delayMs);
    });
  }

  private handleRawMessage(raw: RawData): void {
    let payload: GatewayPayload;
    try {
      const text = typeof raw === 'string' ? raw : raw.toString('utf8');
      payload = JSON.parse(text) as GatewayPayload;
    } catch {
      return;
    }

    if (typeof payload.s === 'number') {
      this.seq = payload.s;
    }

    switch (payload.op) {
      case 10: {
        // Hello
        const d = (payload.d ?? {}) as { heartbeat_interval?: unknown };
        let intervalMs = DEFAULT_HEARTBEAT_INTERVAL_MS;
        if (
          typeof d.heartbeat_interval === 'number' &&
          Number.isFinite(d.heartbeat_interval) &&
          d.heartbeat_interval >= MIN_HEARTBEAT_INTERVAL_MS &&
          d.heartbeat_interval <= MAX_HEARTBEAT_INTERVAL_MS
        ) {
          intervalMs = Math.trunc(d.heartbeat_interval);
        }
        this.startHeartbeat(intervalMs);
        this.identifyOrResume();
        break;
      }
      case 1: {
        // Heartbeat solicitado pelo Discord
        this.sendJson({ op: 1, d: this.seq });
        break;
      }
      case 11: {
        // Heartbeat ACK
        this.heartbeatAcked = true;
        break;
      }
      case 7: {
        // Reconnect
        this.log('[DiscordGateway] Reconexão solicitada pelo Discord (Op 7)');
        this.shouldResume = Boolean(this.sessionId && this.seq !== null);
        this.ws?.close(4000, 'Reconnect requested');
        break;
      }
      case 9: {
        // Invalid Session
        const resumable = payload.d === true;
        this.log(`[DiscordGateway] Sessão inválida (Op 9, resumable=${String(resumable)})`);
        this.clearHeartbeatTimers();
        if (!resumable) {
          this.sessionId = null;
          this.resumeGatewayUrl = null;
          this.seq = null;
          this.shouldResume = false;
        } else {
          this.shouldResume = Boolean(this.sessionId && this.seq !== null);
        }
        this.scheduleReconnect(1500);
        break;
      }
      case 0: {
        // Dispatch
        this.handleDispatch(payload.t ?? null, payload.d);
        break;
      }
      default:
        break;
    }
  }

  private handleDispatch(eventName: string | null, data: unknown): void {
    if (!eventName || typeof data !== 'object' || data === null) return;

    if (eventName === 'READY') {
      const ready = data as {
        session_id?: unknown;
        resume_gateway_url?: unknown;
        user?: { id?: unknown };
      };
      if (typeof ready.session_id === 'string' && ready.session_id) {
        this.sessionId = ready.session_id;
      }
      if (typeof ready.resume_gateway_url === 'string' && ready.resume_gateway_url) {
        this.resumeGatewayUrl = ready.resume_gateway_url;
      }
      if (typeof ready.user?.id === 'string' && ready.user.id) {
        this.botUserId = ready.user.id;
      }
      this.reconnectAttempts = 0;
      this.readyResolve?.();
      return;
    }

    if (eventName === 'RESUMED') {
      this.reconnectAttempts = 0;
      this.readyResolve?.();
      return;
    }

    if (eventName === 'GUILD_CREATE') {
      const guild = data as { members?: unknown };
      if (Array.isArray(guild.members)) {
        for (const member of guild.members) {
          this.cacheMemberName(member as RawMemberInfo);
        }
      }
      return;
    }

    if (eventName === 'VOICE_STATE_UPDATE') {
      const state = data as {
        guild_id?: unknown;
        user_id?: unknown;
        member?: RawMemberInfo;
      };
      if (state.member) {
        this.cacheMemberName(state.member, typeof state.user_id === 'string' ? state.user_id : undefined);
      }
      if (typeof state.guild_id === 'string' && state.user_id === this.botUserId) {
        this.adapters.get(state.guild_id)?.onVoiceStateUpdate(data as VoiceStateUpdatePayload);
      }
      return;
    }

    if (eventName === 'VOICE_SERVER_UPDATE') {
      const server = data as { guild_id?: unknown };
      if (typeof server.guild_id === 'string') {
        this.adapters.get(server.guild_id)?.onVoiceServerUpdate(data as VoiceServerUpdatePayload);
      }
    }
  }

  private cacheMemberName(member: RawMemberInfo, fallbackUserId?: string): void {
    const userId =
      typeof member.user?.id === 'string' && member.user.id ? member.user.id : fallbackUserId;
    if (!userId) return;
    const displayName =
      (typeof member.nick === 'string' && member.nick.trim()) ||
      (typeof member.user?.global_name === 'string' && member.user.global_name.trim()) ||
      (typeof member.user?.username === 'string' && member.user.username.trim()) ||
      null;
    if (displayName) {
      this.memberNames.set(userId, displayName);
    }
  }

  private identifyOrResume(): void {
    if (this.shouldResume && this.sessionId && this.seq !== null) {
      this.shouldResume = false;
      this.sendJson({
        op: 6,
        d: {
          token: this.token,
          session_id: this.sessionId,
          seq: this.seq,
        },
      });
      return;
    }

    this.sendJson({
      op: 2,
      d: {
        token: this.token,
        intents: DISCORD_GATEWAY_INTENTS,
        properties: {
          os: process.platform,
          browser: 'balacopapo-utilidades',
          device: 'balacopapo-utilidades',
        },
      },
    });
  }

  private startHeartbeat(rawIntervalMs: number): void {
    this.clearHeartbeatTimers();
    this.heartbeatAcked = true;

    let intervalMs = DEFAULT_HEARTBEAT_INTERVAL_MS;
    if (
      Number.isFinite(rawIntervalMs) &&
      rawIntervalMs >= MIN_HEARTBEAT_INTERVAL_MS &&
      rawIntervalMs <= MAX_HEARTBEAT_INTERVAL_MS
    ) {
      intervalMs = Math.trunc(rawIntervalMs);
    }

    const sendPulse = () => {
      if (this.destroyed || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      if (!this.heartbeatAcked) {
        this.log('[DiscordGateway] Heartbeat ACK ausente — reconectando');
        this.shouldResume = Boolean(this.sessionId && this.seq !== null);
        this.ws.terminate();
        return;
      }
      this.heartbeatAcked = false;
      this.sendJson({ op: 1, d: this.seq });
    };

    const jitterMs = crypto.randomInt(100, intervalMs);
    this.heartbeatJitterTimer = setTimeout(() => {
      this.heartbeatJitterTimer = null;
      sendPulse();
      this.heartbeatIntervalTimer = setInterval(sendPulse, intervalMs);
      this.heartbeatIntervalTimer.unref?.();
    }, jitterMs);
    this.heartbeatJitterTimer.unref?.();
  }

  private scheduleReconnect(delayMs: number): void {
    if (this.destroyed) return;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
    }
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.destroyed) return;
      const targetUrl = this.shouldResume && this.resumeGatewayUrl ? this.resumeGatewayUrl : DISCORD_GATEWAY_URL;
      this.openSocket(targetUrl);
    }, delayMs);
    this.reconnectTimer.unref?.();
  }

  private sendJson(payload: unknown): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(JSON.stringify(payload));
    } catch {
      // erro de envio será tratado pelo fechamento do socket
    }
  }

  private clearHeartbeatTimers(): void {
    if (this.heartbeatJitterTimer) {
      clearTimeout(this.heartbeatJitterTimer);
      this.heartbeatJitterTimer = null;
    }
    if (this.heartbeatIntervalTimer) {
      clearInterval(this.heartbeatIntervalTimer);
      this.heartbeatIntervalTimer = null;
    }
  }

  private clearTimers(): void {
    this.clearHeartbeatTimers();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }
}

// ============================================================================
// Bidirectional Voice Bridge (Balacopapo ↔ Discord, AEAD + DAVE E2EE)
// ============================================================================

interface SpeakerPipeline {
  readonly userId: string;
  readonly receiveStream: AudioReceiveStream;
  readonly decoder: prism.opus.Decoder;
  chunks: Buffer[];
  chunkOffset: number;
  bufferedBytes: number;
  primed: boolean;
  stalledPrimeTicks: number;
  emptyTicks: number;
  lastSampleL: number;
  lastSampleR: number;
  ended: boolean;
  cleanup: () => void;
}

function discardSpeakerBytes(pipeline: SpeakerPipeline, bytesToDrop: number): void {
  let remaining = Math.min(bytesToDrop, pipeline.bufferedBytes);
  while (remaining > 0 && pipeline.chunks.length > 0) {
    const head = pipeline.chunks[0]!;
    const avail = head.length - pipeline.chunkOffset;
    if (avail <= remaining) {
      pipeline.chunks.shift();
      pipeline.chunkOffset = 0;
      pipeline.bufferedBytes -= avail;
      remaining -= avail;
    } else {
      pipeline.chunkOffset += remaining;
      pipeline.bufferedBytes -= remaining;
      remaining = 0;
    }
  }
}

function pushSpeakerChunk(pipeline: SpeakerPipeline, chunk: Buffer): void {
  if (!Buffer.isBuffer(chunk) || chunk.length === 0) return;
  pipeline.chunks.push(chunk);
  pipeline.bufferedBytes += chunk.length;
  pipeline.stalledPrimeTicks = 0;
  if (pipeline.bufferedBytes > MAX_SPEAKER_BUFFER_BYTES) {
    // Descarta excesso mais antigo preservando alinhamento de quadro PCM (3840 bytes = 4-byte stereo aligned)
    // e reduzindo até TARGET_SPEAKER_BUFFER_BYTES (120ms) para não manter latência de 500ms presa.
    const excess = pipeline.bufferedBytes - TARGET_SPEAKER_BUFFER_BYTES;
    const dropBytes = Math.ceil(excess / PCM_FRAME_BYTES) * PCM_FRAME_BYTES;
    discardSpeakerBytes(pipeline, dropBytes);
  }
}

function shiftSpeakerFrame(pipeline: SpeakerPipeline, padShort = false): Buffer | null {
  if (pipeline.bufferedBytes === 0) return null;
  if (!padShort && pipeline.bufferedBytes < PCM_FRAME_BYTES) return null;

  const first = pipeline.chunks[0];
  if (first && pipeline.chunkOffset === 0 && first.length === PCM_FRAME_BYTES) {
    pipeline.chunks.shift();
    pipeline.bufferedBytes -= PCM_FRAME_BYTES;
    pipeline.lastSampleL = first.readInt16LE(PCM_FRAME_BYTES - 4);
    pipeline.lastSampleR = first.readInt16LE(PCM_FRAME_BYTES - 2);
    return first;
  }

  const bytesToRead = Math.min(PCM_FRAME_BYTES, pipeline.bufferedBytes);
  const out = bytesToRead < PCM_FRAME_BYTES ? Buffer.alloc(PCM_FRAME_BYTES) : Buffer.allocUnsafe(PCM_FRAME_BYTES);
  let written = 0;
  while (written < bytesToRead && pipeline.chunks.length > 0) {
    const head = pipeline.chunks[0]!;
    const avail = head.length - pipeline.chunkOffset;
    const take = Math.min(avail, bytesToRead - written);
    head.copy(out, written, pipeline.chunkOffset, pipeline.chunkOffset + take);
    written += take;
    pipeline.bufferedBytes -= take;
    if (take === avail) {
      pipeline.chunks.shift();
      pipeline.chunkOffset = 0;
    } else {
      pipeline.chunkOffset += take;
    }
  }
  pipeline.lastSampleL = out.readInt16LE(PCM_FRAME_BYTES - 4);
  pipeline.lastSampleR = out.readInt16LE(PCM_FRAME_BYTES - 2);
  return out;
}

export class DiscordVoiceBridge {
  private state: BridgeRunState = 'stopped';
  private error: string | null = null;
  private balacopapoChannelId: string | null = null;
  private guildId: string | null = null;
  private guildName: string | null = null;
  private discordChannelId: string | null = null;
  private discordChannelName: string | null = null;
  private discordConnected = false;
  private balacopapoConnected = false;
  private discordToBalacopapoVolume = 100;
  private balacopapoToDiscordVolume = 100;

  private botUserId: string | null = null;
  private gateway: DiscordGatewayClient | null = null;
  private connection: VoiceConnection | null = null;
  private audioPlayer: AudioPlayer | null = null;
  private playerSubscription: PlayerSubscription | null = null;
  private outboundOutput: BoundedPcmOutput | null = null;

  private readonly audioListeners = new Set<(pcm3840: Buffer) => void>();
  private readonly speakerPipelines = new Map<string, SpeakerPipeline>();
  private readonly drainingPipelines = new Set<SpeakerPipeline>();
  private readonly speakingUserIds = new Set<string>();
  private readonly speakerErrorRetries = new Map<string, { count: number; windowStartMs: number }>();
  private readonly resubscribeTimers = new Map<string, NodeJS.Timeout>();
  private mixerTimer: NodeJS.Timeout | null = null;
  private nextMixAtMs = 0;
  private sessionEpoch = 0;

  constructor(private readonly log: (msg: string) => void = () => {}) {}

  getStatus(): DiscordBridgeStatus {
    return {
      state: this.state,
      error: this.error,
      balacopapoChannelId: this.balacopapoChannelId,
      guildId: this.guildId,
      guildName: this.guildName,
      discordChannelId: this.discordChannelId,
      discordChannelName: this.discordChannelName,
      discordConnected: this.discordConnected,
      balacopapoConnected: this.balacopapoConnected,
      activeDiscordSpeakers: [...this.speakingUserIds].map(
        (id) => this.gateway?.getMemberDisplayName(id) ?? id,
      ),
      discordToBalacopapoVolume: this.discordToBalacopapoVolume,
      balacopapoToDiscordVolume: this.balacopapoToDiscordVolume,
    };
  }

  setBalacopapoConnected(connected: boolean, info?: string): void {
    this.balacopapoConnected = Boolean(connected);
    if (info && info.trim()) {
      this.log(`[DiscordBridge] Balacopapo: ${info.trim()}`);
    }
  }

  setVolumes(discordToBalacopapo: number, balacopapoToDiscord: number): void {
    this.discordToBalacopapoVolume = clampVolumePercent(
      discordToBalacopapo,
      this.discordToBalacopapoVolume,
    );
    this.balacopapoToDiscordVolume = clampVolumePercent(
      balacopapoToDiscord,
      this.balacopapoToDiscordVolume,
    );
  }

  onDiscordAudioFrame(listener: (pcm3840: Buffer) => void): () => void {
    this.audioListeners.add(listener);
    return () => {
      this.audioListeners.delete(listener);
    };
  }

  pushBalacopapoPcmFrame(frame: Buffer): void {
    if (!Buffer.isBuffer(frame) || frame.length < 4) return;
    if (this.state !== 'running' || !this.discordConnected) return;

    if (
      !this.outboundOutput ||
      this.outboundOutput.stream.destroyed ||
      this.outboundOutput.stream.writableEnded ||
      this.audioPlayer?.state.status === AudioPlayerStatus.Idle
    ) {
      this.attachOutboundStream();
    }
    if (!this.outboundOutput) return;

    // Mantém alinhamento de 4 bytes (2 canais × int16le) para nunca inverter L/R.
    const alignedLength = frame.length - (frame.length % 4);
    const aligned = alignedLength === frame.length ? frame : frame.subarray(0, alignedLength);
    const scaled = scalePcmFrame(aligned, this.balacopapoToDiscordVolume / 100);
    this.outboundOutput.push(scaled);
  }

  async start(opts: DiscordBridgeStartOptions): Promise<void> {
    await this.stop();
    const epoch = ++this.sessionEpoch;

    const cleanToken = normalizeBotToken(opts.token);
    const balacopapoChannelId = normalizeDiscordId(opts.balacopapoChannelId, 'Canal do Balacopapo');
    const guildId = normalizeDiscordId(opts.guildId, 'ID do guild do Discord');
    const discordChannelId = normalizeDiscordId(opts.discordChannelId, 'ID do canal de voz do Discord');

    this.state = 'connecting';
    this.error = null;
    this.balacopapoChannelId = balacopapoChannelId;
    this.guildId = guildId;
    this.guildName = opts.guildName?.trim() || null;
    this.discordChannelId = discordChannelId;
    this.discordChannelName = opts.discordChannelName?.trim() || null;
    this.discordConnected = false;

    if (
      opts.discordToBalacopapoVolume !== undefined ||
      opts.balacopapoToDiscordVolume !== undefined
    ) {
      this.setVolumes(
        opts.discordToBalacopapoVolume ?? this.discordToBalacopapoVolume,
        opts.balacopapoToDiscordVolume ?? this.balacopapoToDiscordVolume,
      );
    }

    try {
      // 1. Verifica token e descobre o userId do próprio bot (previne loop/eco).
      const botUser = await testDiscordBotToken(cleanToken);
      if (this.sessionEpoch !== epoch) return;
      this.botUserId = botUser.id;
      this.log(`[DiscordBridge] Bot autenticado: ${botUser.username} (${botUser.id})`);

      // 2. Conecta ao Gateway v10 do Discord (GUILDS | GUILD_VOICE_STATES).
      const gateway = new DiscordGatewayClient(cleanToken, botUser.id, this.log, (fatalErr) => {
        if (this.sessionEpoch !== epoch) return;
        this.teardownSession();
        this.state = 'error';
        this.discordConnected = false;
        this.error = fatalErr.message;
      });
      this.gateway = gateway;
      await gateway.connect(GATEWAY_READY_TIMEOUT_MS);
      if (this.sessionEpoch !== epoch) {
        gateway.destroy();
        return;
      }

      // 3. Entra no canal de voz com AEAD AES-256-GCM + DAVE E2EE habilitado.
      const connection = joinVoiceChannel({
        channelId: discordChannelId,
        guildId,
        adapterCreator: gateway.createAdapterCreator(guildId),
        selfDeaf: false,
        selfMute: false,
        daveEncryption: true,
      });
      this.connection = connection;

      connection.on('error', (err) => {
        if (this.sessionEpoch !== epoch) return;
        this.log(`[DiscordBridge] Erro na conexão de voz do Discord: ${err.message}`);
      });

      connection.on('stateChange', (_oldState, newState) => {
        if (this.sessionEpoch !== epoch) return;
        if (newState.status === VoiceConnectionStatus.Ready) {
          this.discordConnected = true;
          return;
        }
        if (newState.status === VoiceConnectionStatus.Disconnected && this.state === 'running') {
          this.discordConnected = false;
          void this.handleVoiceDisconnect(connection, epoch);
        }
      });

      try {
        await entersState(connection, VoiceConnectionStatus.Ready, VOICE_READY_TIMEOUT_MS);
      } catch {
        throw new Error(
          'Tempo limite excedido (20s) ao conectar ao canal de voz do Discord — verifique se o bot tem permissões de Conectar e Falar neste canal',
        );
      }
      if (this.sessionEpoch !== epoch) {
        connection.destroy();
        return;
      }

      // 4. Configura saída Balacopapo → Discord (AudioPlayer + PassThrough limitado).
      const player = createAudioPlayer({
        behaviors: {
          noSubscriber: NoSubscriberBehavior.Play,
          maxMissedFrames: Number.MAX_SAFE_INTEGER,
        },
      });
      player.on('error', (err) => {
        if (this.sessionEpoch !== epoch) return;
        this.log(`[DiscordBridge] Erro no AudioPlayer: ${err.message}`);
        if (this.state === 'running') {
          this.attachOutboundStream();
        }
      });
      this.audioPlayer = player;
      this.playerSubscription = connection.subscribe(player) ?? null;
      this.attachOutboundStream();

      // 5. Configura recepção Discord → Balacopapo (speaking + Opus decode + mixer 20ms).
      connection.receiver.speaking.on('start', (userId: string) => {
        if (this.sessionEpoch !== epoch) return;
        this.onDiscordSpeakerStart(connection, userId);
      });
      connection.receiver.speaking.on('end', (userId: string) => {
        if (this.sessionEpoch !== epoch) return;
        this.onDiscordSpeakerEnd(userId);
      });

      this.discordConnected = true;
      this.state = 'running';
      this.error = null;
      this.startMixerLoop();
      this.log(
        `[DiscordBridge] Ponte de voz ativa no canal "${this.discordChannelName ?? discordChannelId}" (AEAD + DAVE E2EE)`,
      );
    } catch (err) {
      if (this.sessionEpoch === epoch) {
        const message = err instanceof Error ? err.message : String(err);
        this.teardownSession();
        this.state = 'error';
        this.discordConnected = false;
        this.error = message;
        this.log(`[DiscordBridge] Falha ao iniciar ponte: ${message}`);
      }
      throw err;
    }
  }

  async stop(): Promise<void> {
    this.sessionEpoch += 1;
    this.teardownSession();
    this.state = 'stopped';
    this.error = null;
    this.balacopapoChannelId = null;
    this.guildId = null;
    this.guildName = null;
    this.discordChannelId = null;
    this.discordChannelName = null;
    this.discordConnected = false;
    this.balacopapoConnected = false;
    this.botUserId = null;
  }

  private async handleVoiceDisconnect(connection: VoiceConnection, epoch: number): Promise<void> {
    try {
      await Promise.race([
        entersState(connection, VoiceConnectionStatus.Signalling, 5_000),
        entersState(connection, VoiceConnectionStatus.Connecting, 5_000),
      ]);
      // @discordjs/voice está reconectando automaticamente ou trocando de canal
    } catch {
      if (this.sessionEpoch !== epoch || this.state !== 'running') return;
      this.log('[DiscordBridge] Conexão de voz com o Discord perdida definitivamente');
      this.teardownSession();
      this.state = 'error';
      this.discordConnected = false;
      this.error = 'Desconectado do canal de voz do Discord';
    }
  }

  private attachOutboundStream(): void {
    if (!this.audioPlayer) return;

    if (this.outboundOutput) {
      this.outboundOutput.destroy();
      this.outboundOutput = null;
    }

    const output = new BoundedPcmOutput(MAX_OUTBOUND_BACKLOG_BYTES);
    output.stream.on('error', (err) => {
      this.log(`[DiscordBridge] Erro no stream PCM de saída: ${err.message}`);
    });
    this.outboundOutput = output;

    const resource = createAudioResource(output.stream, {
      inputType: StreamType.Raw,
      silencePaddingFrames: 5,
    });
    this.audioPlayer.play(resource);
  }

  private onDiscordSpeakerStart(connection: VoiceConnection, userId: string): void {
    if (!userId || userId === this.botUserId) return;
    this.speakingUserIds.add(userId);

    const existing = this.speakerPipelines.get(userId);
    if (existing) {
      if (!existing.ended && !existing.receiveStream.destroyed && !existing.receiveStream.readableEnded) {
        return;
      }
      this.speakerPipelines.delete(userId);
      existing.ended = true;
      if (existing.bufferedBytes > 0) {
        this.drainingPipelines.add(existing);
      } else {
        existing.cleanup();
      }
    }

    const pendingResub = this.resubscribeTimers.get(userId);
    if (pendingResub) {
      clearTimeout(pendingResub);
      this.resubscribeTimers.delete(userId);
    }

    const receiveStream = connection.receiver.subscribe(userId, {
      end: {
        behavior: EndBehaviorType.AfterInactivity,
        duration: SPEAKER_INACTIVITY_MS,
      },
    });

    const decoder = new prism.opus.Decoder({
      rate: PCM_SAMPLE_RATE,
      channels: PCM_CHANNELS,
      frameSize: PCM_FRAME_SAMPLES,
    });

    let cleaned = false;
    const pipeline: SpeakerPipeline = {
      userId,
      receiveStream,
      decoder,
      chunks: [],
      chunkOffset: 0,
      bufferedBytes: 0,
      primed: false,
      stalledPrimeTicks: 0,
      emptyTicks: 0,
      lastSampleL: 0,
      lastSampleR: 0,
      ended: false,
      cleanup: () => {
        if (cleaned) return;
        cleaned = true;
        pipeline.chunks.length = 0;
        pipeline.chunkOffset = 0;
        pipeline.bufferedBytes = 0;
        receiveStream.unpipe(decoder);
        receiveStream.removeAllListeners();
        decoder.removeAllListeners();
        receiveStream.on('error', () => {});
        decoder.on('error', () => {});
        if (!receiveStream.destroyed) receiveStream.destroy();
        if (!decoder.destroyed) decoder.destroy();
        this.drainingPipelines.delete(pipeline);
        if (this.speakerPipelines.get(userId) === pipeline) {
          this.speakerPipelines.delete(userId);
          this.speakingUserIds.delete(userId);
        }
      },
    };

    const detachToDrain = () => {
      pipeline.ended = true;
      if (this.speakerPipelines.get(userId) === pipeline) {
        this.speakerPipelines.delete(userId);
        this.speakingUserIds.delete(userId);
      }
      if (pipeline.bufferedBytes > 0) {
        this.drainingPipelines.add(pipeline);
      } else {
        pipeline.cleanup();
      }
    };

    const handlePipelineError = (source: string, err: Error) => {
      const wasSpeaking = this.speakingUserIds.has(userId);
      this.log(`[DiscordBridge] Erro ao ${source} de ${userId}: ${err.message}`);
      pipeline.cleanup();
      if (wasSpeaking) {
        this.speakingUserIds.add(userId);
        this.scheduleSpeakerResubscribe(connection, userId);
      }
    };

    this.speakerPipelines.set(userId, pipeline);

    receiveStream.on('error', (err) => {
      handlePipelineError('receber áudio', err);
    });

    decoder.on('error', (err) => {
      handlePipelineError('decodificar Opus', err);
    });

    decoder.on('data', (chunk: Buffer) => {
      pushSpeakerChunk(pipeline, chunk);
    });

    receiveStream.once('end', () => {
      if (!decoder.writableEnded && !decoder.destroyed) {
        decoder.end();
      }
    });

    decoder.once('end', detachToDrain);
    decoder.once('close', detachToDrain);

    receiveStream.pipe(decoder);
  }

  private scheduleSpeakerResubscribe(connection: VoiceConnection, userId: string): void {
    if (this.state !== 'running' || !this.discordConnected || this.connection !== connection) return;
    if (this.resubscribeTimers.has(userId)) return;

    const now = performance.now();
    const record = this.speakerErrorRetries.get(userId);
    if (!record || now - record.windowStartMs > SPEAKER_ERROR_RESUBSCRIBE_WINDOW_MS) {
      this.speakerErrorRetries.set(userId, { count: 1, windowStartMs: now });
    } else if (record.count >= SPEAKER_ERROR_MAX_RETRIES) {
      return;
    } else {
      record.count += 1;
    }

    const epoch = this.sessionEpoch;
    const timer = setTimeout(() => {
      this.resubscribeTimers.delete(userId);
      if (
        this.sessionEpoch !== epoch ||
        this.state !== 'running' ||
        !this.discordConnected ||
        this.connection !== connection ||
        !this.speakingUserIds.has(userId)
      ) {
        return;
      }
      this.onDiscordSpeakerStart(connection, userId);
    }, MIXER_INTERVAL_MS);
    timer.unref?.();
    this.resubscribeTimers.set(userId, timer);
  }

  private onDiscordSpeakerEnd(userId: string): void {
    if (!userId || userId === this.botUserId) return;
    this.speakingUserIds.delete(userId);
  }

  private startMixerLoop(): void {
    this.stopMixerLoop();
    this.nextMixAtMs = performance.now() + MIXER_INTERVAL_MS;
    this.scheduleNextMix();
  }

  private scheduleNextMix(): void {
    if (this.state !== 'running' && this.state !== 'connecting') return;
    const remainingMs = this.nextMixAtMs - performance.now();
    // Limite de 5ms no setTimeout evita que o timer de 15,625ms do Windows 11 arredonde 20ms para 31,25ms.
    const delayMs = Math.max(1, Math.min(5, Math.floor(remainingMs)));
    this.mixerTimer = setTimeout(() => {
      this.mixerTimer = null;
      this.onMixerWakeup();
    }, delayMs);
    this.mixerTimer.unref?.();
  }

  private onMixerWakeup(): void {
    if (this.state !== 'running') return;
    const now = performance.now();
    let emitted = 0;
    while (now >= this.nextMixAtMs && emitted < MIXER_MAX_CATCHUP_FRAMES) {
      this.nextMixAtMs += MIXER_INTERVAL_MS;
      this.mixTick();
      emitted += 1;
    }
    if (now >= this.nextMixAtMs) {
      // Travamento > 120ms no event loop: ressincroniza o relógio para não disparar rajada obsoleta.
      this.nextMixAtMs = now + MIXER_INTERVAL_MS;
    }
    if (this.state === 'running') {
      this.scheduleNextMix();
    }
  }

  private stopMixerLoop(): void {
    if (this.mixerTimer) {
      clearTimeout(this.mixerTimer);
      this.mixerTimer = null;
    }
  }

  private mixTick(): void {
    if (this.state !== 'running' || !this.discordConnected) return;

    const frames: Buffer[] = [];
    const pipelines: SpeakerPipeline[] = [
      ...this.speakerPipelines.values(),
      ...this.drainingPipelines.values(),
    ];

    for (const pipeline of pipelines) {
      if (!pipeline.primed && !pipeline.ended) {
        if (pipeline.bufferedBytes >= PCM_FRAME_BYTES * SPEAKER_PRIME_FRAMES) {
          pipeline.primed = true;
          pipeline.stalledPrimeTicks = 0;
          pipeline.emptyTicks = 0;
        } else if (pipeline.bufferedBytes > 0) {
          pipeline.stalledPrimeTicks += 1;
          if (pipeline.stalledPrimeTicks >= SPEAKER_STALL_FLUSH_TICKS) {
            pipeline.primed = true;
            pipeline.emptyTicks = 0;
          } else {
            continue;
          }
        } else {
          continue;
        }
      }

      if (pipeline.bufferedBytes >= PCM_FRAME_BYTES) {
        const frame = shiftSpeakerFrame(pipeline, false);
        if (frame) {
          frames.push(frame);
          pipeline.emptyTicks = 0;
        }
        if (pipeline.ended && pipeline.bufferedBytes === 0) {
          pipeline.cleanup();
        }
      } else if (pipeline.ended) {
        if (pipeline.bufferedBytes > 0) {
          const tail = shiftSpeakerFrame(pipeline, true);
          if (tail) frames.push(tail);
        }
        pipeline.cleanup();
      } else if (pipeline.bufferedBytes > 0 && pipeline.stalledPrimeTicks >= SPEAKER_STALL_FLUSH_TICKS) {
        const tail = shiftSpeakerFrame(pipeline, true);
        if (tail) {
          frames.push(tail);
          pipeline.emptyTicks = 0;
        }
      } else {
        pipeline.emptyTicks += 1;
        if (
          pipeline.emptyTicks === 1 &&
          (Math.abs(pipeline.lastSampleL) > 32 || Math.abs(pipeline.lastSampleR) > 32)
        ) {
          frames.push(buildFadeOutTailFrame(pipeline.lastSampleL, pipeline.lastSampleR));
          pipeline.lastSampleL = 0;
          pipeline.lastSampleR = 0;
        }
        if (pipeline.emptyTicks >= SPEAKER_RESET_PRIME_EMPTY_TICKS) {
          pipeline.primed = false;
          pipeline.stalledPrimeTicks = 0;
        }
      }
    }

    if (frames.length === 0 || this.audioListeners.size === 0) return;
    const gainScale = this.discordToBalacopapoVolume / 100;
    if (gainScale <= 0) return;

    const mixed = mixPcmFrames(frames, gainScale);
    for (const listener of this.audioListeners) {
      try {
        listener(mixed);
      } catch (err) {
        this.log(
          `[DiscordBridge] Erro no listener de áudio Discord → Balacopapo: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }

  private teardownSession(): void {
    this.stopMixerLoop();

    for (const timer of this.resubscribeTimers.values()) {
      clearTimeout(timer);
    }
    this.resubscribeTimers.clear();
    this.speakerErrorRetries.clear();

    for (const pipeline of [...this.speakerPipelines.values(), ...this.drainingPipelines.values()]) {
      pipeline.cleanup();
    }
    this.speakerPipelines.clear();
    this.drainingPipelines.clear();
    this.speakingUserIds.clear();

    if (this.playerSubscription) {
      try {
        this.playerSubscription.unsubscribe();
      } catch {
        // ignora
      }
      this.playerSubscription = null;
    }

    if (this.audioPlayer) {
      try {
        this.audioPlayer.stop(true);
        this.audioPlayer.removeAllListeners();
      } catch {
        // ignora
      }
      this.audioPlayer = null;
    }

    if (this.outboundOutput) {
      this.outboundOutput.destroy();
      this.outboundOutput = null;
    }

    if (this.connection) {
      try {
        this.connection.removeAllListeners();
        this.connection.on('error', () => {});
        if (this.connection.state.status !== VoiceConnectionStatus.Destroyed) {
          this.connection.destroy();
        }
      } catch {
        // ignora
      }
      this.connection = null;
    }

    if (this.gateway) {
      this.gateway.destroy();
      this.gateway = null;
    }
  }
}
