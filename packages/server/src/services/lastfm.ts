import { createHash, scryptSync } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { LastFmNowPlayingResponse, LastFmNowPlayingTrack } from '@backspace/shared';
import { getDb, schema } from '../db/index.js';
import { config } from '../config.js';
import { decryptSecret } from '../utils/secretCrypto.js';

const LASTFM_ENDPOINT = 'https://ws.audioscrobbler.com/2.0/';
const CACHE_TTL_MS = 20_000;
const ERROR_CACHE_TTL_MS = 10_000;
const RATE_OR_KEY_ERROR_TTL_MS = 60_000;
const REQUEST_TIMEOUT_MS = 10_000;
const LASTFM_USERNAME_RE = /^[a-zA-Z0-9_-]{2,32}$/;
export const LASTFM_API_KEY_RE = /^[a-fA-F0-9]{32}$/;
export const LASTFM_API_SECRET_RE = /^[^\s\x00-\x1f]{16,128}$/;
// Last.fm returns this generic gray star image when an album has no artwork.
const LASTFM_PLACEHOLDER_HASH = '2a96cbd8b46e442fc41c2b86b821562f';
const LASTFM_KEY_FINGERPRINT_SALT = 'balacopapo:lastfm-cache-key:v1';
const MAX_KEY_FINGERPRINT_CACHE_SIZE = 1024;
const UTF8_ENCODER = new TextEncoder();

interface CacheEntry {
  expiresAt: number;
  isPlaying: boolean;
  privateProfile: boolean;
  errorCode: number | null;
  track: LastFmNowPlayingTrack | null;
  cachedAt: number;
}

const recentTracksCache = new Map<string, CacheEntry>();
const inFlightRequests = new Map<string, Promise<CacheEntry>>();
const keyFingerprintCache = new Map<string, string>();

export function normalizeLastFmUsername(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!trimmed) return null;
  // Also allow pasting full profile URLs with or without locale prefix (e.g. /pt/user/name, /user/name/library)
  const urlMatch = trimmed.match(/^https?:\/\/(?:www\.)?last\.fm\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?user\/([a-zA-Z0-9_-]{2,32})(?:\/.*|\?.*)?$/i);
  const candidate = urlMatch ? urlMatch[1]! : trimmed;
  return LASTFM_USERNAME_RE.test(candidate) ? candidate : null;
}

export function buildLastFmProfileUrl(username: string): string {
  return `https://www.last.fm/user/${encodeURIComponent(username)}`;
}

export interface ResolvedLastFmCredentials {
  key: string | null;
  secret: string | null;
  source: 'user' | 'database' | 'env' | 'none';
  usingUserKey: boolean;
}

export function resolveLastFmApiKey(): { key: string | null; source: 'database' | 'env' | 'none' } {
  const db = getDb();
  const row = db
    .select({ lastfmApiKey: schema.instanceSettings.lastfmApiKey })
    .from(schema.instanceSettings)
    .where(eq(schema.instanceSettings.id, 1))
    .get();
  const dbKey = row?.lastfmApiKey?.trim() || null;
  if (dbKey) return { key: dbKey, source: 'database' };
  const envKey = config.lastfmApiKey?.trim() || null;
  if (envKey) return { key: envKey, source: 'env' };
  return { key: null, source: 'none' };
}

export function resolveEffectiveLastFmCredentials(
  userEncryptedKey?: string | null,
  userEncryptedSecret?: string | null,
): ResolvedLastFmCredentials {
  const userKey = decryptSecret(userEncryptedKey);
  const userSecret = decryptSecret(userEncryptedSecret);
  if (userKey) {
    return {
      key: userKey,
      secret: userSecret,
      source: 'user',
      usingUserKey: true,
    };
  }
  const instance = resolveLastFmApiKey();
  return {
    key: instance.key,
    secret: userSecret,
    source: instance.source,
    usingUserKey: false,
  };
}

/**
 * Encodes a Last.fm API v2.0 signature base string (`sorted_key_value_pairs + api_secret`)
 * into raw UTF-8 bytes for the protocol-mandated `api_sig = md5(...)` parameter
 * (https://www.last.fm/api/authspec §8). This is external wire authentication
 * required by Last.fm and is never used for credential or password storage.
 */
function encodeLastFmSignatureBytes(payload: string): Buffer {
  const encoded = UTF8_ENCODER.encode(payload);
  const out = Buffer.allocUnsafe(encoded.length);
  for (let i = 0; i < encoded.length; i++) {
    out[i] = encoded[i]!;
  }
  return out;
}

/**
 * Computes a Last.fm API v2.0 `api_sig` request signature.
 * MD5 is strictly required by the external Last.fm API wire protocol
 * (https://www.last.fm/api/authspec §8) and is never used to store credentials.
 */
export function signLastFmParams(params: Record<string, string>, apiSecret: string): string {
  const sortedKeys = Object.keys(params)
    .filter((k) => k !== 'format' && k !== 'callback')
    .sort();
  const base = sortedKeys.map((k) => `${k}${params[k]}`).join('') + apiSecret;
  return createHash('md5').update(encodeLastFmSignatureBytes(base)).digest('hex');
}

export function maskLastFmApiKey(key: string | null): string | null {
  if (!key) return null;
  if (key.length <= 8) return '••••••••';
  return `${key.slice(0, 4)}••••${key.slice(-4)}`;
}

/**
 * Derives a short, non-reversible cache-key disambiguator for an API key using scrypt
 * with bounded in-memory memoization so repeated cache lookups remain O(1).
 */
function keyFingerprint(credential: string): string {
  const cached = keyFingerprintCache.get(credential);
  if (cached !== undefined) return cached;

  const derived = scryptSync(credential, LASTFM_KEY_FINGERPRINT_SALT, 16, {
    N: 16384,
    r: 8,
    p: 1,
  })
    .toString('hex')
    .slice(0, 12);

  if (keyFingerprintCache.size >= MAX_KEY_FINGERPRINT_CACHE_SIZE) {
    keyFingerprintCache.clear();
  }
  keyFingerprintCache.set(credential, derived);
  return derived;
}

function buildCacheKey(userId: string | undefined, username: string, apiKey: string): string {
  const safeUserId = userId && userId.trim() ? userId.trim() : 'anon';
  return `${safeUserId}:${username.toLowerCase()}:${keyFingerprint(apiKey)}`;
}

export function clearLastFmCache(usernameOrUserId?: string): void {
  if (!usernameOrUserId) {
    recentTracksCache.clear();
    return;
  }
  const raw = usernameOrUserId.trim();
  if (!raw) return;
  const lower = raw.toLowerCase();
  for (const cacheKey of recentTracksCache.keys()) {
    const lastColon = cacheKey.lastIndexOf(':');
    const secondLastColon = lastColon > 0 ? cacheKey.lastIndexOf(':', lastColon - 1) : -1;
    if (lastColon === -1 || secondLastColon === -1) {
      if (cacheKey === lower) recentTracksCache.delete(cacheKey);
      continue;
    }
    const entryUserId = cacheKey.slice(0, secondLastColon);
    const entryUsername = cacheKey.slice(secondLastColon + 1, lastColon);
    if (entryUserId === raw || entryUsername === lower) {
      recentTracksCache.delete(cacheKey);
    }
  }
}

interface LastFmApiTrack {
  name?: string;
  url?: string;
  artist?: { '#text'?: string; name?: string };
  album?: { '#text'?: string };
  image?: Array<{ '#text'?: string; size?: string }>;
  '@attr'?: { nowplaying?: string };
}

interface LastFmApiResponse {
  error?: number;
  message?: string;
  recenttracks?: {
    track?: LastFmApiTrack | LastFmApiTrack[];
  };
}

function pickCoverUrl(images?: Array<{ '#text'?: string; size?: string }>): string | null {
  if (!Array.isArray(images) || images.length === 0) return null;
  const preferredSizes = ['large', 'extralarge', 'medium', 'small'];
  for (const size of preferredSizes) {
    const found = images.find((img) => img.size === size && typeof img['#text'] === 'string' && img['#text'].trim());
    if (found && found['#text'] && !found['#text'].includes(LASTFM_PLACEHOLDER_HASH)) {
      return found['#text'].trim();
    }
  }
  for (let i = images.length - 1; i >= 0; i--) {
    const url = images[i]?.['#text']?.trim();
    if (url && !url.includes(LASTFM_PLACEHOLDER_HASH)) return url;
  }
  return null;
}

export function parseLastFmRecentTracksPayload(
  payload: unknown,
  nowMs = Date.now(),
): CacheEntry {
  const data = (payload && typeof payload === 'object' ? payload : {}) as LastFmApiResponse;

  // Error 17: "Login: User required to be logged in" (user hid recent listening info).
  if (data.error === 17) {
    return {
      expiresAt: nowMs + CACHE_TTL_MS,
      isPlaying: false,
      privateProfile: true,
      errorCode: 17,
      track: null,
      cachedAt: nowMs,
    };
  }

  if (typeof data.error === 'number') {
    const backoff = data.error === 10 || data.error === 26 || data.error === 29 || data.error === 33
      ? RATE_OR_KEY_ERROR_TTL_MS
      : ERROR_CACHE_TTL_MS;
    return {
      expiresAt: nowMs + backoff,
      isPlaying: false,
      privateProfile: false,
      errorCode: data.error,
      track: null,
      cachedAt: nowMs,
    };
  }

  const rawTracks = data.recenttracks?.track;
  const firstTrack = Array.isArray(rawTracks) ? rawTracks[0] : rawTracks;
  const isNowPlaying = firstTrack && String(firstTrack['@attr']?.nowplaying ?? '').toLowerCase() === 'true';
  if (!firstTrack || !isNowPlaying) {
    return {
      expiresAt: nowMs + CACHE_TTL_MS,
      isPlaying: false,
      privateProfile: false,
      errorCode: null,
      track: null,
      cachedAt: nowMs,
    };
  }

  const name = typeof firstTrack.name === 'string' ? firstTrack.name.trim() : '';
  const artist = (firstTrack.artist?.['#text'] ?? firstTrack.artist?.name ?? '').trim();
  if (!name || !artist) {
    return {
      expiresAt: nowMs + CACHE_TTL_MS,
      isPlaying: false,
      privateProfile: false,
      errorCode: null,
      track: null,
      cachedAt: nowMs,
    };
  }

  const album = firstTrack.album?.['#text']?.trim() || null;
  const trackUrl = typeof firstTrack.url === 'string' && firstTrack.url.startsWith('https://')
    ? firstTrack.url.trim()
    : null;

  return {
    expiresAt: nowMs + CACHE_TTL_MS,
    isPlaying: true,
    privateProfile: false,
    errorCode: null,
    track: {
      name,
      artist,
      album,
      coverUrl: pickCoverUrl(firstTrack.image),
      trackUrl,
    },
    cachedAt: nowMs,
  };
}

async function fetchRecentTrackUncached(
  username: string,
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<CacheEntry> {
  const url = new URL(LASTFM_ENDPOINT);
  url.searchParams.set('method', 'user.getrecenttracks');
  url.searchParams.set('user', username);
  url.searchParams.set('api_key', apiKey);
  url.searchParams.set('format', 'json');
  url.searchParams.set('limit', '1');

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetchImpl(url.toString(), {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Balacopapo/1.0 (+https://github.com/RichardDavid7/balacopapo)',
      },
      signal: controller.signal,
    });
    const json = (await res.json().catch(() => ({}))) as unknown;
    const parsed = parseLastFmRecentTracksPayload(json);
    const safeLabel = username.replace(/[\r\n]/g, '');
    if (parsed.errorCode && parsed.errorCode !== 17) {
      console.warn('[lastfm] API error %d for user %s (HTTP %d)', Number(parsed.errorCode), safeLabel, Number(res.status));
    }
    return parsed;
  } catch (err) {
    const safeLabel = username.replace(/[\r\n]/g, '');
    console.warn('[lastfm] Request failed for user %s:', safeLabel, err instanceof Error ? err.message : err);
    const now = Date.now();
    return {
      expiresAt: now + ERROR_CACHE_TTL_MS,
      isPlaying: false,
      privateProfile: false,
      errorCode: -1,
      track: null,
      cachedAt: now,
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

export interface GetLastFmNowPlayingOptions {
  userId?: string;
  userApiKey?: string | null;
  userApiSecret?: string | null;
  fetchImpl?: typeof fetch;
}

export async function getLastFmNowPlaying(
  username: string | null,
  showNowPlaying: boolean,
  optsOrFetch?: GetLastFmNowPlayingOptions | typeof fetch,
  fetchImplArg?: typeof fetch,
): Promise<LastFmNowPlayingResponse> {
  const opts: GetLastFmNowPlayingOptions =
    typeof optsOrFetch === 'function' ? { fetchImpl: optsOrFetch } : (optsOrFetch ?? {});
  const fetchImpl = opts.fetchImpl ?? fetchImplArg ?? fetch;

  const { key: apiKey, usingUserKey } = resolveEffectiveLastFmCredentials(
    opts.userApiKey,
    opts.userApiSecret,
  );
  const configured = Boolean(apiKey);

  if (!username) {
    return {
      configured,
      usingUserKey,
      username: null,
      profileUrl: null,
      showNowPlaying,
      isPlaying: false,
      privateProfile: false,
      track: null,
      cachedAt: null,
    };
  }

  const profileUrl = buildLastFmProfileUrl(username);
  if (!showNowPlaying || !apiKey) {
    return {
      configured,
      usingUserKey,
      username,
      profileUrl,
      showNowPlaying,
      isPlaying: false,
      privateProfile: false,
      track: null,
      cachedAt: null,
    };
  }

  const cacheKey = buildCacheKey(opts.userId, username, apiKey);
  const now = Date.now();
  const cached = recentTracksCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return {
      configured,
      usingUserKey,
      username,
      profileUrl,
      showNowPlaying,
      isPlaying: cached.isPlaying,
      privateProfile: cached.privateProfile,
      errorCode: cached.errorCode,
      track: cached.track,
      cachedAt: cached.cachedAt,
    };
  }

  let pending = inFlightRequests.get(cacheKey);
  if (!pending) {
    pending = fetchRecentTrackUncached(username, apiKey, fetchImpl).then((entry) => {
      recentTracksCache.set(cacheKey, entry);
      return entry;
    }).finally(() => {
      inFlightRequests.delete(cacheKey);
    });
    inFlightRequests.set(cacheKey, pending);
  }

  let entry = await pending;
  // If the user's personal API key is rejected (invalid/suspended) and the
  // instance has a working key, fall back transparently to the instance key.
  if (
    usingUserKey
    && (entry.errorCode === 10 || entry.errorCode === 26 || entry.errorCode === 33)
  ) {
    const fallback = resolveLastFmApiKey();
    if (fallback.key && fallback.key !== apiKey) {
      const fbKey = buildCacheKey(opts.userId, username, fallback.key);
      const fbCached = recentTracksCache.get(fbKey);
      if (fbCached && fbCached.expiresAt > Date.now()) {
        entry = fbCached;
      } else {
        entry = await fetchRecentTrackUncached(username, fallback.key, fetchImpl);
        recentTracksCache.set(fbKey, entry);
      }
    }
  }
  return {
    configured,
    usingUserKey,
    username,
    profileUrl,
    showNowPlaying,
    isPlaying: entry.isPlaying,
    privateProfile: entry.privateProfile,
    errorCode: entry.errorCode,
    track: entry.track,
    cachedAt: entry.cachedAt,
  };
}
