import crypto from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { eq } from 'drizzle-orm';
import type { SpaceApiKeyScope } from '@backspace/shared';
import { getDb, schema } from '../db/index.js';
import { config } from '../config.js';

export const VALID_SPACE_API_SCOPES: readonly SpaceApiKeyScope[] = ['music', 'voice_bridge'];
const LAST_USED_THROTTLE_MS = 60_000;
const SPACE_API_KEY_SCRYPT_SALT = 'balacopapo:space-api-key:v1';
const lastUsedTouchCache = new Map<string, number>();

/**
 * Derives a 256-bit hex digest of a space API key using scrypt so stored
 * key digests resist offline brute-force even if the database leaks.
 */
export function hashSpaceApiKey(apiKey: string): string {
  return crypto
    .scryptSync(apiKey, SPACE_API_KEY_SCRYPT_SALT, 32, { N: 16384, r: 8, p: 1 })
    .toString('hex');
}

export function generateSpaceApiKey(): { secret: string; keyPrefix: string; keyHash: string } {
  const token = crypto.randomBytes(24).toString('hex');
  const apiKey = `bp_${token}`;
  const keyPrefix = apiKey.slice(0, 12);
  const keyHash = hashSpaceApiKey(apiKey);
  return { secret: apiKey, keyPrefix, keyHash };
}

export function parseSpaceApiKeyScopes(raw: string): SpaceApiKeyScope[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return ['music'];
    const filtered = parsed.filter(
      (item): item is SpaceApiKeyScope =>
        typeof item === 'string' && (VALID_SPACE_API_SCOPES as readonly string[]).includes(item),
    );
    return filtered.length > 0 ? filtered : ['music'];
  } catch {
    return ['music'];
  }
}

export function sanitizeRequestedScopes(scopes?: unknown): SpaceApiKeyScope[] {
  if (!Array.isArray(scopes)) return ['music'];
  const unique = new Set<SpaceApiKeyScope>();
  for (const s of scopes) {
    if (typeof s === 'string' && (VALID_SPACE_API_SCOPES as readonly string[]).includes(s)) {
      unique.add(s as SpaceApiKeyScope);
    }
  }
  return unique.size > 0 ? Array.from(unique) : ['music'];
}

export function extractApiKeyFromRequest(request: FastifyRequest): string | null {
  const headerKey =
    (typeof request.headers['x-api-key'] === 'string' ? request.headers['x-api-key'].trim() : null)
    ?? (typeof request.headers['x-music-bot-key'] === 'string' ? request.headers['x-music-bot-key'].trim() : null)
    ?? (typeof request.headers['x-bot-key'] === 'string' ? request.headers['x-bot-key'].trim() : null);
  if (headerKey) return headerKey;

  const auth = typeof request.headers.authorization === 'string' ? request.headers.authorization : '';
  if (auth.startsWith('Bearer ')) {
    const token = auth.slice(7).trim();
    if (token.startsWith('bp_')) return token;
    if (config.musicBotApiKey && isGlobalMusicBotKey(token)) return token;
  }
  return null;
}

export function isGlobalMusicBotKey(candidateKey: string): boolean {
  const configured = config.musicBotApiKey;
  if (!configured || !candidateKey) return false;
  const expected = Buffer.from(configured, 'utf8');
  const actual = Buffer.from(candidateKey, 'utf8');
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

export interface ResolvedSpaceApiKey {
  id: string;
  spaceId: string;
  name: string;
  scopes: SpaceApiKeyScope[];
  createdBy: string | null;
}

export function resolveSpaceApiKey(
  apiKey: string,
  requiredScope?: SpaceApiKeyScope,
): ResolvedSpaceApiKey | null {
  if (!apiKey || !apiKey.startsWith('bp_')) return null;
  const keyPrefix = apiKey.slice(0, 12);
  const db = getDb();
  const candidates = db
    .select()
    .from(schema.spaceApiKeys)
    .where(eq(schema.spaceApiKeys.keyPrefix, keyPrefix))
    .all();
  if (candidates.length === 0) return null;

  const derivedBuf = Buffer.from(hashSpaceApiKey(apiKey), 'hex');
  const row = candidates.find((candidate) => {
    const storedBuf = Buffer.from(candidate.keyHash, 'hex');
    return storedBuf.length === derivedBuf.length && crypto.timingSafeEqual(storedBuf, derivedBuf);
  });
  if (!row) return null;

  const scopes = parseSpaceApiKeyScopes(row.scopes);
  if (requiredScope && !scopes.includes(requiredScope)) return null;

  const now = Date.now();
  const lastTouch = lastUsedTouchCache.get(row.id) ?? 0;
  if (now - lastTouch >= LAST_USED_THROTTLE_MS) {
    lastUsedTouchCache.set(row.id, now);
    db.update(schema.spaceApiKeys)
      .set({ lastUsedAt: now })
      .where(eq(schema.spaceApiKeys.id, row.id))
      .run();
  }

  return {
    id: row.id,
    spaceId: row.spaceId,
    name: row.name,
    scopes,
    createdBy: row.createdBy ?? null,
  };
}
