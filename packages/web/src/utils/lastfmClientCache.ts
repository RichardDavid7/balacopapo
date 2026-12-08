import type { LastFmNowPlayingResponse } from '@backspace/shared';
import { getApiForOrigin } from './crossStoreResolvers';

export const DEFAULT_LASTFM_CACHE_TTL_MS = 20_000;

interface CacheEntry {
  data: LastFmNowPlayingResponse;
  fetchedAt: number;
}

const cache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<LastFmNowPlayingResponse>>();

function makeKey(origin: string, userId: string): string {
  return `${origin}::${userId}`;
}

export interface FetchLastFmCachedOptions {
  force?: boolean;
  ttlMs?: number;
}

/**
 * Deduplicates and TTL-caches Last.fm now-playing lookups per (origin, userId)
 * so concurrent components (e.g. LastFmStatus + RichPresenceCard) share one HTTP request.
 */
export async function fetchLastFmNowPlayingCached(
  origin: string,
  userId: string,
  opts?: FetchLastFmCachedOptions,
): Promise<LastFmNowPlayingResponse> {
  const key = makeKey(origin, userId);
  const ttlMs = opts?.ttlMs ?? DEFAULT_LASTFM_CACHE_TTL_MS;
  const force = opts?.force === true;

  if (!force) {
    const existing = cache.get(key);
    if (existing && Date.now() - existing.fetchedAt < ttlMs) {
      return existing.data;
    }
    const pending = inFlight.get(key);
    if (pending) {
      return pending;
    }
  }

  const client = getApiForOrigin(origin);
  const promise = client.lastfm
    .getNowPlaying(userId)
    .then((data) => {
      cache.set(key, { data, fetchedAt: Date.now() });
      return data;
    })
    .finally(() => {
      if (inFlight.get(key) === promise) {
        inFlight.delete(key);
      }
    });

  inFlight.set(key, promise);
  return promise;
}

/**
 * Invalidates cached Last.fm responses.
 * - No arguments: clears all cached entries.
 * - Both origin & userId: clears that specific key.
 * - Only origin: clears all keys for that origin.
 * - Only userId: clears all keys for that userId across origins.
 */
export function invalidateLastFmClientCache(origin?: string, userId?: string): void {
  if (origin === undefined && userId === undefined) {
    cache.clear();
    return;
  }
  if (origin !== undefined && userId !== undefined) {
    cache.delete(makeKey(origin, userId));
    return;
  }
  for (const key of cache.keys()) {
    if (origin !== undefined && key.startsWith(`${origin}::`)) {
      cache.delete(key);
    } else if (userId !== undefined && key.endsWith(`::${userId}`)) {
      cache.delete(key);
    }
  }
}

export function clearLastFmClientCacheForTest(): void {
  cache.clear();
  inFlight.clear();
}
