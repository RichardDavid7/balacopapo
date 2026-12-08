import fs from 'fs';
import net from 'net';
import path from 'path';

/**
 * Local rich presence IPC server.
 *
 * Games that integrate rich presence speak a local IPC protocol over
 * Unix domain sockets (POSIX) or named pipes (Windows: \\.\pipe\discord-ipc-0..9).
 * By speaking that protocol ourselves we can receive their activity pushes
 * (osu!lazer's "Playing [map] / streaming from menu", elapsed time, cover art)
 * and surface them as Backspace activities.
 *
 * Protocol (verified against public protocol documentation and the open-source
 * client library osu!lazer uses):
 *   - frames are [i32 LE opcode][i32 LE length][JSON payload]
 *   - opcodes: 0 HANDSHAKE, 1 FRAME, 2 CLOSE, 3 PING, 4 PONG
 *   - handshake payload {v, client_id}; some client libraries send it as raw JSON
 *     without the frame header, so both forms are accepted
 *   - commands ride in FRAME payloads: {cmd, args, nonce}
 *
 * Coexistence: slots whose socket answers a probe belong to a live server
 * (usually the first-party desktop client) and are left alone; socket files left
 * behind by crashed servers are reclaimed. With that client already running, a
 * connecting game may land in either server — same as running two
 * copies of it.
 */

// ─── Protocol constants ─────────────────────────────────────────────────────

const OP_HANDSHAKE = 0;
const OP_FRAME = 1;
const OP_CLOSE = 2;
const OP_PING = 3;
const OP_PONG = 4;

const SLOTS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
const MAX_FRAME_BYTES = 1024 * 1024;
const MAX_BUFFER_BYTES = 1024 * 1024;
const DISCONNECT_GRACE_MS = 2500;
const PID_LIVENESS_INTERVAL_MS = 5000;

const CLIENT_ID_RE = /^\d{1,64}$/;
const ASSET_KEY_RE = /^[a-zA-Z0-9_.-]{1,128}$/;
const DISCORD_ASSET_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const DISCORD_ICON_HASH_RE = /^[a-fA-F0-9_]{1,128}$/;
const DISCORD_METADATA_CACHE_TTL_MS = 10 * 60 * 1000;
const DISCORD_METADATA_TIMEOUT_MS = 3000;

/** Shared activity limits (kept in sync with @backspace/shared ACTIVITY_LIMITS). */
const LIMITS = {
  MAX_NAME_LENGTH: 128,
  MAX_DETAILS_LENGTH: 128,
  MAX_STATE_LENGTH: 128,
  MAX_ASSET_TEXT_LENGTH: 128,
  MAX_PARTY_ID_LENGTH: 128,
  MAX_PARTY_SIZE: 1_000_000,
  MAX_URL_LENGTH: 512,
} as const;

// ─── Public types ───────────────────────────────────────────────────────────

export interface IpcAssets {
  largeImage?: string;
  largeText?: string;
  smallImage?: string;
  smallText?: string;
}

export interface IpcActivityParty {
  id?: string;
  size?: [number, number];
}

export type IpcActivityType = 'playing' | 'listening' | 'watching' | 'streaming';

export interface IpcActivityPayload {
  type: IpcActivityType;
  name?: string;
  details?: string;
  state?: string;
  timestamps?: { start?: number; end?: number };
  assets?: IpcAssets;
  party?: IpcActivityParty;
  assetKeys?: { largeKey?: string; smallKey?: string };
}

/** One activity push from one connected game. */
export interface IpcActivityPush {
  clientId: string;
  pid: number | null;
  activity: IpcActivityPayload;
}

export interface IpcEndpoint {
  path: string;
  isPipe: boolean;
}

export interface RichPresenceIpcServerOptions {
  /**
   * Called with the currently winning push (last push wins), or null when no
   * live connection holds an activity.
   */
  onActivity: (push: IpcActivityPush | null) => void;
  /** Optional override for IPC endpoints (test hook). */
  endpoints?: IpcEndpoint[];
  /** Optional override for fetch (test hook). */
  fetchFn?: typeof fetch;
}

export interface RichPresenceIpcStatus {
  running: boolean;
  socketCount: number;
  connectionCount: number;
}

// ─── Frame codec (exported for tests) ───────────────────────────────────────

export function encodeFrame(op: number, payload: unknown): Buffer {
  const json = Buffer.from(JSON.stringify(payload), 'utf8');
  const head = Buffer.alloc(8);
  head.writeInt32LE(op, 0);
  head.writeInt32LE(json.length, 4);
  return Buffer.concat([head, json]);
}

export interface DecodedFrame {
  op: number;
  /** Parsed JSON payload when parseable, else null */
  payload: unknown;
  /** Raw payload bytes as text */
  raw: string;
  /** Bytes consumed from the front of the buffer */
  consumed: number;
}

/**
 * Decode one frame from the head of buf. Returns null when more bytes are
 * needed or the head is not a valid frame (a raw-JSON handshake, for
 * instance, starts with '{' and fails the opcode check on purpose).
 */
export function tryDecodeFrame(buf: Buffer): DecodedFrame | null {
  if (buf.length < 8) return null;
  const op = buf.readInt32LE(0);
  const len = buf.readInt32LE(4);
  if (op < OP_HANDSHAKE || op > OP_PONG) return null;
  if (len < 0 || len > MAX_FRAME_BYTES) return null;
  if (buf.length < 8 + len) return null;
  const raw = buf.subarray(8, 8 + len).toString('utf8');
  let payload: unknown = null;
  try {
    payload = JSON.parse(raw);
  } catch {
    payload = null;
  }
  return { op, payload, raw, consumed: 8 + len };
}

/**
 * Parse a complete raw-JSON object (unframed, no frame header) from
 * the head of buf. Uses brace matching so a raw handshake glued to framed
 * commands in one TCP segment still splits correctly; returns null while
 * the object is incomplete.
 */
export function tryParseRawJson(buf: Buffer): { payload: unknown; consumed: number } | null {
  if (buf.length === 0 || buf[0] !== 0x7b /* '{' */) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < buf.length; i++) {
    const c = buf[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === 0x5c) escaped = true;
      else if (c === 0x22) inString = false;
      continue;
    }
    if (c === 0x22) {
      inString = true;
    } else if (c === 0x7b || c === 0x5b) {
      depth++;
    } else if (c === 0x7d || c === 0x5d) {
      depth--;
      if (depth === 0) {
        const text = buf.subarray(0, i + 1).toString('utf8');
        try {
          return { payload: JSON.parse(text), consumed: i + 1 };
        } catch {
          return null; // Complete but malformed — no point retrying
        }
      }
    }
  }
  return null; // Incomplete
}

// ─── Activity normalization (exported for tests) ────────────────────────────

/** Clamp a string to max codepoints (not UTF-16 units — emoji stay whole). */
export function clampByCodepoints(s: string, max: number): string {
  const cps = Array.from(s);
  return cps.length <= max ? s : cps.slice(0, max).join('');
}

/**
 * Accept an art reference from a pushed payload:
 * - http(s) URLs pass through when length-clamped and free of embedded credentials.
 * - `mp:external/<hash>/<proto>/<rest>` is decoded to `<proto>://<rest>` for http/https
 *   and validated via `new URL` (rejecting credentials and oversized URLs).
 * - Bare Discord asset keys return `undefined` here (recorded separately in `assetKeys`
 *   for async Discord CDN metadata lookup).
 */
export function resolveAssetUrl(value: string): string | undefined {
  const v = value.trim();
  // eslint-disable-next-line no-control-regex
  if (!v || /[\x00-\x1f\x7f]/.test(v)) return undefined;

  let candidate = v;
  if (/^mp:external\//i.test(v)) {
    const match = /^mp:external\/[^/]+\/(https?)\/([^/].*)$/i.exec(v);
    if (!match?.[1] || !match[2]) return undefined;
    candidate = `${match[1].toLowerCase()}://${match[2]}`;
  }

  if (candidate.length > LIMITS.MAX_URL_LENGTH) return undefined;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return undefined;
    if (parsed.username || parsed.password) return undefined;
    if (parsed.href.length > LIMITS.MAX_URL_LENGTH) return undefined;
    return parsed.href;
  } catch {
    return undefined;
  }
}

function extractAssetKey(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || resolveAssetUrl(trimmed)) return undefined;
  return ASSET_KEY_RE.test(trimmed) ? trimmed : undefined;
}

const TYPE_BY_NUMBER: Record<number, IpcActivityType> = {
  0: 'playing',
  1: 'streaming',
  2: 'listening',
  3: 'watching',
};

function mapActivityType(value: unknown): IpcActivityType {
  if (typeof value === 'string') {
    if (value === 'playing' || value === 'listening' || value === 'watching' || value === 'streaming') return value;
  }
  if (typeof value === 'number' && TYPE_BY_NUMBER[value]) return TYPE_BY_NUMBER[value];
  return 'playing'; // Custom/Competing and anything unknown render as playing
}

function clampOptionalString(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const s = clampByCodepoints(value, max).trim();
  return s || undefined;
}

// Discord RPC transmits timestamps as unix SECONDS, while the web renders elapsed
// time from Date.now() milliseconds. Values below 1e12 are seconds (millisecond
// epochs crossed 1e12 in 2001; second epochs stay below it until year 33658).
const toEpochMs = (value: number): number => (value > 0 && value < 1e12 ? value * 1000 : value);

function clampTimestamps(value: unknown): { start?: number; end?: number } | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const t = value as Record<string, unknown>;
  const start = typeof t.start === 'number' && Number.isFinite(t.start) ? toEpochMs(t.start) : undefined;
  const end = typeof t.end === 'number' && Number.isFinite(t.end) ? toEpochMs(t.end) : undefined;
  if (start === undefined && end === undefined) return undefined;
  return start !== undefined || end !== undefined ? { start, end } : undefined;
}

function normalizeParty(value: unknown): IpcActivityParty | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const id = clampOptionalString(raw.id, LIMITS.MAX_PARTY_ID_LENGTH);
  let size: [number, number] | undefined;
  if (Array.isArray(raw.size) && raw.size.length === 2) {
    const current = raw.size[0];
    const max = raw.size[1];
    if (
      typeof current === 'number' &&
      typeof max === 'number' &&
      Number.isInteger(current) &&
      Number.isInteger(max) &&
      current >= 1 &&
      current <= max &&
      max <= LIMITS.MAX_PARTY_SIZE
    ) {
      size = [current, max];
    }
  }
  if (id === undefined && size === undefined) return undefined;
  const party: IpcActivityParty = {};
  if (id !== undefined) party.id = id;
  if (size !== undefined) party.size = size;
  return party;
}

/**
 * Normalize a pushed SET_ACTIVITY payload into our clamped local shape.
 * buttons and secrets are intentionally never read, let alone relayed.
 */
export function normalizeActivity(raw: Record<string, unknown>): IpcActivityPayload {
  const assetsRaw = (raw.assets && typeof raw.assets === 'object' ? raw.assets : {}) as Record<string, unknown>;

  const rawLarge = typeof assetsRaw.large_image === 'string'
    ? assetsRaw.large_image
    : typeof assetsRaw.largeImage === 'string' ? assetsRaw.largeImage : undefined;
  const rawSmall = typeof assetsRaw.small_image === 'string'
    ? assetsRaw.small_image
    : typeof assetsRaw.smallImage === 'string' ? assetsRaw.smallImage : undefined;

  const largeImage = rawLarge !== undefined ? resolveAssetUrl(rawLarge) : undefined;
  const smallImage = rawSmall !== undefined ? resolveAssetUrl(rawSmall) : undefined;
  const largeKey = extractAssetKey(rawLarge);
  const smallKey = extractAssetKey(rawSmall);

  const largeText = clampOptionalString(assetsRaw.large_text ?? assetsRaw.largeText, LIMITS.MAX_ASSET_TEXT_LENGTH);
  const smallText = clampOptionalString(assetsRaw.small_text ?? assetsRaw.smallText, LIMITS.MAX_ASSET_TEXT_LENGTH);

  const assets: IpcAssets | undefined =
    largeImage || largeText || smallImage || smallText
      ? { largeImage, largeText, smallImage, smallText }
      : undefined;

  const assetKeys = largeKey || smallKey
    ? { ...(largeKey ? { largeKey } : {}), ...(smallKey ? { smallKey } : {}) }
    : undefined;

  const party = normalizeParty(raw.party);

  return {
    type: mapActivityType(raw.type),
    name: clampOptionalString(raw.name, LIMITS.MAX_NAME_LENGTH),
    details: clampOptionalString(raw.details, LIMITS.MAX_DETAILS_LENGTH),
    state: clampOptionalString(raw.state, LIMITS.MAX_STATE_LENGTH),
    timestamps: clampTimestamps(raw.timestamps),
    assets,
    ...(party ? { party } : {}),
    ...(assetKeys ? { assetKeys } : {}),
  };
}

/** Validate a handshake client_id: 1..64 digits, nothing else. */
export function isValidClientId(clientId: unknown): clientId is string {
  return typeof clientId === 'string' && CLIENT_ID_RE.test(clientId);
}

// ─── Server state ───────────────────────────────────────────────────────────

interface Connection {
  socket: net.Socket;
  clientId: string;
  pid: number | null;
  /** Latest push from this connection; null while none or cleared */
  push: { seq: number; push: IpcActivityPush; pidVerifiedAlive: boolean } | null;
  graceTimer: NodeJS.Timeout | null;
  handshakeDone: boolean;
  /** Undelivered bytes waiting for a complete message */
  buffer: Buffer;
}

let servers: net.Server[] = [];
let boundEndpoints: IpcEndpoint[] = [];
let connections = new Set<Connection>();
let seqCounter = 0;
let serverEpoch = 0;
let lastPush: IpcActivityPush | null = null;
let onActivityCb: RichPresenceIpcServerOptions['onActivity'] | null = null;
let fetchFnCb: typeof fetch | null = null;
let startPromise: Promise<void> | null = null;
let pidWatchdogTimer: NodeJS.Timeout | null = null;

/** Zero-subprocess OS PID existence probe (signal 0). EPERM means alive under higher privilege. */
function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * Clear pushes whose owner PID was verified alive at SET_ACTIVITY time and has
 * since exited (e.g. Windows inherited named-pipe handle in a child/helper
 * process, or a persistent RPC bridge that forgot to clear on game exit).
 */
export function sweepDeadPidConnections(): void {
  let cleared = false;
  for (const conn of connections) {
    if (conn.push?.pidVerifiedAlive && conn.pid !== null && !isPidAlive(conn.pid)) {
      conn.push = null;
      cleared = true;
    }
  }
  if (cleared) {
    recompute();
  }
}

function syncPidWatchdog(): void {
  let needsWatchdog = false;
  for (const conn of connections) {
    if (conn.push?.pidVerifiedAlive && conn.pid !== null) {
      needsWatchdog = true;
      break;
    }
  }
  if (needsWatchdog && !pidWatchdogTimer) {
    pidWatchdogTimer = setInterval(sweepDeadPidConnections, PID_LIVENESS_INTERVAL_MS);
    pidWatchdogTimer.unref?.();
  } else if (!needsWatchdog && pidWatchdogTimer) {
    clearInterval(pidWatchdogTimer);
    pidWatchdogTimer = null;
  }
}

// ─── Discord RPC Metadata Resolution ────────────────────────────────────────

interface CachedDiscordApp {
  at: number;
  name?: string;
  icon?: string;
  assets: Map<string, string>;
}

const discordAppCache = new Map<string, CachedDiscordApp>();

export function __testResetDiscordIpcMetadataCache(): void {
  discordAppCache.clear();
}

async function fetchJsonWithTimeout(url: string, fetchFn: typeof fetch): Promise<unknown> {
  const res = await fetchFn(url, {
    signal: AbortSignal.timeout(DISCORD_METADATA_TIMEOUT_MS),
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) return null;
  return res.json();
}

async function loadDiscordAppMetadata(
  clientId: string,
  fetchFn: typeof fetch,
  now: number,
): Promise<CachedDiscordApp | null> {
  const cached = discordAppCache.get(clientId);
  if (cached && now - cached.at < DISCORD_METADATA_CACHE_TTL_MS) {
    return cached;
  }

  const assetsUrl = `https://discord.com/api/v10/oauth2/applications/${clientId}/assets`;
  const rpcUrl = `https://discord.com/api/v10/oauth2/applications/${clientId}/rpc`;

  const [assetsRes, rpcRes] = await Promise.allSettled([
    fetchJsonWithTimeout(assetsUrl, fetchFn),
    fetchJsonWithTimeout(rpcUrl, fetchFn),
  ]);

  const assets = new Map<string, string>();
  let anySuccess = false;

  if (assetsRes.status === 'fulfilled' && Array.isArray(assetsRes.value)) {
    anySuccess = true;
    for (const item of assetsRes.value) {
      if (!item || typeof item !== 'object') continue;
      const row = item as { id?: unknown; name?: unknown };
      if (
        typeof row.id === 'string' &&
        typeof row.name === 'string' &&
        DISCORD_ASSET_ID_RE.test(row.id) &&
        ASSET_KEY_RE.test(row.name)
      ) {
        assets.set(row.name, row.id);
      }
    }
  }

  let name: string | undefined;
  let icon: string | undefined;
  if (rpcRes.status === 'fulfilled' && rpcRes.value && typeof rpcRes.value === 'object' && !Array.isArray(rpcRes.value)) {
    anySuccess = true;
    const rpc = rpcRes.value as { name?: unknown; icon?: unknown };
    name = clampOptionalString(rpc.name, LIMITS.MAX_NAME_LENGTH);
    if (typeof rpc.icon === 'string' && DISCORD_ICON_HASH_RE.test(rpc.icon)) {
      icon = rpc.icon;
    }
  }

  if (!anySuccess) {
    return null;
  }

  const entry: CachedDiscordApp = { at: now, name, icon, assets };
  discordAppCache.set(clientId, entry);
  return entry;
}

/**
 * Resolve bare Discord asset keys and missing app name/icon via Discord's public
 * application endpoints, cached for 10 minutes per `clientId`. Silent no-op offline.
 */
export async function resolveDiscordIpcMetadata(
  clientId: string,
  activity: IpcActivityPayload,
  opts?: { fetchFn?: typeof fetch; now?: number },
): Promise<IpcActivityPayload> {
  if (!isValidClientId(clientId)) return activity;

  const needsAssets = Boolean(activity.assetKeys?.largeKey || activity.assetKeys?.smallKey);
  const needsName = !activity.name;
  const needsIconFallback = !activity.assets?.largeImage;
  if (!needsAssets && !needsName && !needsIconFallback) {
    return activity;
  }

  const fetchFn = opts?.fetchFn ?? fetch;
  const now = opts?.now ?? Date.now();
  const appMeta = await loadDiscordAppMetadata(clientId, fetchFn, now);
  if (!appMeta) return activity;

  const nextAssets: IpcAssets = { ...(activity.assets ?? {}) };
  if (!nextAssets.largeImage && activity.assetKeys?.largeKey) {
    const assetId = appMeta.assets.get(activity.assetKeys.largeKey);
    if (assetId) {
      nextAssets.largeImage = `https://cdn.discordapp.com/app-assets/${clientId}/${assetId}.png`;
    }
  }
  if (!nextAssets.smallImage && activity.assetKeys?.smallKey) {
    const assetId = appMeta.assets.get(activity.assetKeys.smallKey);
    if (assetId) {
      nextAssets.smallImage = `https://cdn.discordapp.com/app-assets/${clientId}/${assetId}.png`;
    }
  }
  if (!nextAssets.largeImage && appMeta.icon) {
    nextAssets.largeImage = `https://cdn.discordapp.com/app-icons/${clientId}/${appMeta.icon}.png`;
  }

  const hasAnyAsset = Boolean(
    nextAssets.largeImage || nextAssets.largeText || nextAssets.smallImage || nextAssets.smallText,
  );
  const nextName = activity.name ?? appMeta.name;

  return {
    ...activity,
    ...(nextName ? { name: nextName } : {}),
    assets: hasAnyAsset ? nextAssets : undefined,
  };
}

// ─── Socket directory/slot discovery ────────────────────────────────────────

/**
 * Directories clients scan for the sockets: XDG_RUNTIME_DIR first (the
 * documented location), then the TMPDIR/TMP/TEMP//tmp chain.
 */
export function candidateSocketDirs(): string[] {
  const dirs: string[] = [];
  const xdg = process.env['XDG_RUNTIME_DIR'];
  if (xdg && xdg.trim()) dirs.push(xdg);
  const tmp = process.env['TMPDIR'] || process.env['TMP'] || process.env['TEMP'] || '/tmp';
  if (!dirs.includes(tmp)) dirs.push(tmp);
  return dirs;
}

/**
 * Candidate IPC endpoints for the target platform:
 * - win32: `\\.\pipe\discord-ipc-0..9` (`isPipe: true`)
 * - posix: `discord-ipc-0..9` inside `candidateSocketDirs()` (`isPipe: false`)
 */
export function candidateIpcEndpoints(platform: NodeJS.Platform = process.platform): IpcEndpoint[] {
  if (platform === 'win32') {
    return SLOTS.map((slot) => ({ path: `\\\\.\\pipe\\discord-ipc-${slot}`, isPipe: true }));
  }
  const endpoints: IpcEndpoint[] = [];
  for (const dir of candidateSocketDirs()) {
    for (const slot of SLOTS) {
      endpoints.push({ path: path.join(dir, `discord-ipc-${slot}`), isPipe: false });
    }
  }
  return endpoints;
}

type SlotStatus = 'free' | 'live' | 'stale' | 'occupied';

/** Probe one socket or named pipe path: live servers answer, crash leftovers are stale. */
function probeSocketPath(socketPath: string, timeoutMs = 400): Promise<'live' | 'stale' | 'free'> {
  return new Promise((resolve) => {
    const client = net.connect(socketPath);
    let settled = false;
    let timer: NodeJS.Timeout | null = null;
    const finish = (result: 'live' | 'stale' | 'free') => {
      if (settled) return;
      settled = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      client.destroy();
      resolve(result);
    };
    client.once('connect', () => finish('live'));
    client.once('error', (err) => {
      const code = (err as NodeJS.ErrnoException).code;
      finish(code === 'ECONNREFUSED' ? 'stale' : 'free'); // ENOENT/permissions: not ours to take
    });
    timer = setTimeout(() => finish('live'), timeoutMs); // A slow answer still means someone is there
  });
}

async function slotStatus(endpoint: IpcEndpoint): Promise<SlotStatus> {
  if (endpoint.isPipe) {
    const probe = await probeSocketPath(endpoint.path);
    return probe === 'live' ? 'live' : 'free';
  }
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(endpoint.path);
  } catch {
    return 'free';
  }
  if (!stat.isSocket()) return 'occupied'; // Never delete a non-socket file
  const probe = await probeSocketPath(endpoint.path);
  if (probe === 'live') return 'live';
  if (probe === 'stale') return 'stale';
  return 'occupied';
}

// ─── Connection handling ────────────────────────────────────────────────────

function reply(conn: Connection, payload: unknown): void {
  if (conn.socket.destroyed) return;
  conn.socket.write(encodeFrame(OP_FRAME, payload));
}

function handleHandshakePayload(conn: Connection, payload: unknown): boolean {
  const obj = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
  if (!isValidClientId(obj.client_id)) {
    conn.socket.write(encodeFrame(OP_CLOSE, { code: 4004, message: 'invalid client id' }));
    conn.socket.end();
    return false;
  }
  conn.clientId = obj.client_id;
  conn.handshakeDone = true;
  console.log(`[RichPresenceIpc] Handshake ok (client ${conn.clientId})`);
  reply(conn, {
    cmd: 'DISPATCH',
    evt: 'READY',
    data: {
      v: 1,
      cfg: { cdn_host: 'cdn.discordapp.com', api_endpoint: '//discord.com/api', environment: 'production' },
      config: { cdn_host: 'cdn.discordapp.com', api_endpoint: '//discord.com/api', environment: 'production' },
      user: { id: '123456789012345678', username: 'backspace', discriminator: '0', avatar: null, bot: false, flags: 0 },
    },
  });
  return true;
}

function handleCommandPayload(conn: Connection, payload: unknown): void {
  const obj = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
  const cmd = typeof obj.cmd === 'string' ? obj.cmd : '';
  const nonce = typeof obj.nonce === 'string' || typeof obj.nonce === 'number' ? obj.nonce : null;
  const args = (obj.args && typeof obj.args === 'object' ? obj.args : {}) as Record<string, unknown>;

  if (cmd === 'SET_ACTIVITY') {
    handleSetActivity(conn, args, nonce);
    return;
  }

  if (cmd === 'SUBSCRIBE' || cmd === 'UNSUBSCRIBE') {
    // ACK the subscription; we never dispatch join/spectate events
    reply(conn, { cmd, data: { evt: typeof args.evt === 'string' ? args.evt : null }, evt: null, nonce });
    return;
  }

  if (cmd === 'DISPATCH') {
    return; // Server→client only; ignore
  }

  reply(conn, { cmd: cmd || 'UNKNOWN', data: { code: -1, message: 'unsupported command' }, evt: 'ERROR', nonce });
}

function handleSetActivity(conn: Connection, args: Record<string, unknown>, nonce: unknown): void {
  const pid = typeof args.pid === 'number' && Number.isFinite(args.pid) ? Math.trunc(args.pid) : null;

  const rawActivity = args.activity;
  if (!rawActivity || typeof rawActivity !== 'object') {
    conn.pid = pid;
    conn.push = null; // activity: null clears
    recompute();
    reply(conn, { cmd: 'SET_ACTIVITY', data: null, evt: null, nonce });
    return;
  }

  // The live connection is the source of truth for liveness: a client that
  // just sent a frame is running, even when the pid it reports is dead (an
  // AppImage wrapper's pid, a pid from another namespace) or bogus. Pushes
  // from a game that exits are dropped by the disconnect grace instead.
  const activity = normalizeActivity(rawActivity as Record<string, unknown>);
  console.log(
    `[RichPresenceIpc] Push from client ${conn.clientId}: pid=${pid ?? 'none'}` +
    ` name=${activity.name ?? 'none'} details=${activity.details ? 'yes' : 'no'}` +
    ` state=${activity.state ? 'yes' : 'no'} assets=${activity.assets ? 'yes' : 'no'}`,
  );
  conn.pid = pid;
  const seq = ++seqCounter;
  const pidVerifiedAlive = pid !== null && isPidAlive(pid);
  conn.push = { seq, push: { clientId: conn.clientId, pid, activity }, pidVerifiedAlive };
  recompute();
  reply(conn, { cmd: 'SET_ACTIVITY', data: activity, evt: null, nonce });

  if (activity.assetKeys?.largeKey || activity.assetKeys?.smallKey || !activity.name || !activity.assets?.largeImage) {
    const targetClientId = conn.clientId;
    void resolveDiscordIpcMetadata(targetClientId, activity, {
      fetchFn: fetchFnCb ?? undefined,
    })
      .then((enriched) => {
        if (!connections.has(conn) || conn.push?.seq !== seq) return;
        if (JSON.stringify(enriched) === JSON.stringify(conn.push.push.activity)) return;
        conn.push = {
          seq,
          push: { clientId: targetClientId, pid, activity: enriched },
          pidVerifiedAlive: conn.push.pidVerifiedAlive,
        };
        recompute();
      })
      .catch(() => {
        // Silent no-op offline / transient failure
      });
  }
}

/**
 * The winning push is the one with the highest sequence number among live
 * connections (and connections still inside their disconnect grace):
 * "last push wins", so a newer game overrides an older one.
 */
function recompute(): void {
  let best: { seq: number; push: IpcActivityPush } | null = null;
  for (const conn of connections) {
    if (conn.push && (!best || conn.push.seq > best.seq)) best = conn.push;
  }

  const next = best ? best.push : null;
  const changed = JSON.stringify(next) !== JSON.stringify(lastPush);
  if (changed) {
    lastPush = next;
    console.log(`[RichPresenceIpc] Activity ${next ? `update (client ${next.clientId})` : 'cleared'}`);
    onActivityCb?.(next);
  }
  syncPidWatchdog();
}

function feedConnection(conn: Connection, chunk: Buffer): void {
  const socket = conn.socket;
  let buf = Buffer.concat([conn.buffer, chunk]);
  conn.buffer = buf;

  // Parse as many messages as the buffer allows
  for (;;) {
    if (buf.length === 0) break;

    // Raw JSON first (unframed handshake, no frame header)
    const rawJson = tryParseRawJson(buf);
    if (rawJson) {
      if (!conn.handshakeDone) {
        if (!handleHandshakePayload(conn, rawJson.payload)) return;
      } else {
        // Raw JSON after the handshake: an unframed command
        handleCommandPayload(conn, rawJson.payload);
      }
      buf = buf.subarray(rawJson.consumed);
      conn.buffer = buf;
      continue;
    }

    const frame = tryDecodeFrame(buf);
    if (!frame) {
      const looksLikeRawJson = buf[0] === 0x7b; // '{'
      if (looksLikeRawJson) {
        // Incomplete raw JSON — keep buffering, but cap the damage
        if (buf.length > MAX_BUFFER_BYTES) {
          socket.end();
          return;
        }
        break;
      }
      if (buf.length >= 8) {
        const op = buf.readInt32LE(0);
        const len = buf.readInt32LE(4);
        if (op < OP_HANDSHAKE || op > OP_PONG || len < 0 || len > MAX_FRAME_BYTES) {
          socket.write(encodeFrame(OP_CLOSE, { code: 4000, message: 'malformed payload' }));
          socket.end();
          return;
        }
        if (buf.length > MAX_BUFFER_BYTES) {
          socket.end();
          return;
        }
        break; // Valid header; wait for remaining frame bytes
      }
      break;
    }

    buf = buf.subarray(frame.consumed);
    conn.buffer = buf;

    if (frame.op === OP_HANDSHAKE) {
      if (!handleHandshakePayload(conn, frame.payload)) return;
      continue;
    }

    if (!conn.handshakeDone) {
      socket.write(encodeFrame(OP_CLOSE, { code: 4001, message: 'expected handshake' }));
      socket.end();
      return;
    }

    if (frame.op === OP_FRAME) {
      handleCommandPayload(conn, frame.payload);
      continue;
    }

    if (frame.op === OP_PING) {
      socket.write(encodeFrame(OP_PONG, frame.payload ?? {}));
      continue;
    }

    if (frame.op === OP_CLOSE) {
      socket.end();
      return;
    }

    // Unknown opcode inside range cannot happen (tryDecodeFrame gates 0..4)
  }
}

function handleConnection(socket: net.Socket): void {
  const conn: Connection = {
    socket,
    clientId: '',
    pid: null,
    push: null,
    graceTimer: null,
    handshakeDone: false,
    buffer: Buffer.alloc(0),
  };
  connections.add(conn);

  socket.on('data', (chunk: Buffer) => feedConnection(conn, chunk));

  socket.on('error', () => {
    /* handled by close */
  });

  socket.on('close', () => {
    // Disconnect grace: hold the connection's push briefly so a reconnecting
    // client doesn't flicker the activity.
    if (conn.graceTimer) clearTimeout(conn.graceTimer);
    conn.graceTimer = setTimeout(() => {
      conn.graceTimer = null;
      connections.delete(conn);
      recompute();
    }, DISCONNECT_GRACE_MS);
  });
}

// ─── Public API ─────────────────────────────────────────────────────────────

/**
 * Start listening on every free protocol slot in every candidate
 * directory. Idempotent; concurrent calls share one startup.
 */
export async function startRichPresenceIpcServer(opts: RichPresenceIpcServerOptions): Promise<void> {
  if (servers.length > 0 || startPromise) {
    if (startPromise) await startPromise;
    return;
  }

  const epoch = ++serverEpoch;
  onActivityCb = opts.onActivity;
  fetchFnCb = opts.fetchFn ?? null;
  const endpoints = opts.endpoints ?? candidateIpcEndpoints();

  const cleanupAborted = (spawned: net.Server[], bound: IpcEndpoint[]) => {
    for (const s of spawned) s.close();
    for (const ep of bound) {
      if (ep.isPipe) continue;
      try {
        fs.unlinkSync(ep.path);
      } catch {
        // Ignore cleanup errors
      }
    }
  };

  const run = (async () => {
    const bound: IpcEndpoint[] = [];
    const spawned: net.Server[] = [];

    for (const endpoint of endpoints) {
      if (epoch !== serverEpoch) {
        cleanupAborted(spawned, bound);
        return;
      }
      const status = await slotStatus(endpoint);
      if (epoch !== serverEpoch) {
        cleanupAborted(spawned, bound);
        return;
      }
      if (status === 'live' || status === 'occupied') continue; // Someone else's — leave it alone
      if (!endpoint.isPipe && status === 'stale') {
        try {
          fs.unlinkSync(endpoint.path); // Reclaim a crashed server's leftover
        } catch {
          continue;
        }
      }

      // One net.Server per path — a server can only listen once
      const socketServer = net.createServer(handleConnection);
      const listen = new Promise<boolean>((resolve) => {
        socketServer.once('error', () => resolve(false));
        socketServer.listen(endpoint.path, () => resolve(true));
      });
      const listened = await listen;
      if (epoch !== serverEpoch) {
        if (listened) {
          socketServer.close();
          if (!endpoint.isPipe) {
            try {
              fs.unlinkSync(endpoint.path);
            } catch {
              // Ignore cleanup errors
            }
          }
        } else {
          socketServer.close();
        }
        cleanupAborted(spawned, bound);
        return;
      }
      if (listened) {
        if (!endpoint.isPipe) {
          try {
            fs.chmodSync(endpoint.path, 0o600);
          } catch {
            // Permissions are best-effort hardening
          }
        }
        spawned.push(socketServer);
        bound.push(endpoint);
      } else {
        socketServer.close();
      }
    }

    if (epoch !== serverEpoch) {
      cleanupAborted(spawned, bound);
      return;
    }

    if (bound.length === 0) {
      for (const s of spawned) s.close();
      console.log('[RichPresenceIpc] No free IPC slots — server not started');
      return;
    }

    servers = spawned;
    boundEndpoints = bound;
    console.log(`[RichPresenceIpc] Listening on ${bound.length} endpoint(s)`);
  })();

  startPromise = run;
  try {
    await run;
  } finally {
    if (startPromise === run) {
      startPromise = null;
    }
  }
}

/** Stop the server, unlink its sockets and drop all state. Restartable. */
export function stopRichPresenceIpcServer(): void {
  serverEpoch++;

  if (pidWatchdogTimer) {
    clearInterval(pidWatchdogTimer);
    pidWatchdogTimer = null;
  }

  for (const conn of connections) {
    if (conn.graceTimer) clearTimeout(conn.graceTimer);
    conn.socket.destroy();
  }
  connections = new Set();

  if (servers.length > 0) {
    for (const s of servers) s.close();
    servers = [];
  }

  for (const endpoint of boundEndpoints) {
    if (endpoint.isPipe) continue;
    try {
      fs.unlinkSync(endpoint.path);
    } catch {
      // Already gone
    }
  }
  boundEndpoints = [];

  if (lastPush !== null) {
    lastPush = null;
    onActivityCb?.(null);
  }
  onActivityCb = null;
  fetchFnCb = null;
  startPromise = null;
}

export function getRichPresenceIpcStatus(): RichPresenceIpcStatus {
  return {
    running: servers.length > 0,
    socketCount: boundEndpoints.length,
    connectionCount: connections.size,
  };
}
