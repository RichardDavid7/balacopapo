import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { eq } from 'drizzle-orm';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as schema from '../db/schema.js';
import { setWorkerId } from '../utils/snowflake.js';
import { signJwt } from '../utils/auth.js';
import { clearLastFmCache } from '../services/lastfm.js';
import { sanitizeUser } from '../utils/sanitize.js';

setWorkerId(27);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

type TestDb = ReturnType<typeof drizzle<typeof schema>>;
let sqlite: Database.Database;
let testDb: TestDb;
let app: FastifyInstance;
const originalFetch = globalThis.fetch;

vi.mock('../db/index.js', () => ({
  getDb: () => testDb,
  getRawDb: () => sqlite,
  schema,
}));

vi.mock('../ws/handler.js', () => ({
  connectionManager: {
    sendToUser: vi.fn(),
    sendToSpace: vi.fn(),
    sendToDmMembers: vi.fn(),
    setUserShowActivity: vi.fn(),
    setUserShowActivityDetails: vi.fn(),
    getUserActivities: vi.fn(() => []),
    setUserActivities: vi.fn(),
    clearUserActivities: vi.fn(),
    getUserStatus: vi.fn(() => 'online'),
    forceDisconnectUser: vi.fn(),
  },
}));

function applyMigrations(db: Database.Database): void {
  const dir = path.resolve(__dirname, '../../drizzle');
  for (const f of fs.readdirSync(dir).filter((file) => file.endsWith('.sql')).sort()) {
    const sqlText = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const stmt of sqlText.split(/-->\s*statement-breakpoint/)) {
      const clean = stmt.trim();
      if (clean) db.exec(clean);
    }
  }
}

async function buildApp(): Promise<FastifyInstance> {
  const { userRoutes } = await import('./users.js');
  const { lastfmRoutes } = await import('./lastfm.js');
  const f = Fastify({ logger: false });
  await f.register(userRoutes);
  await f.register(lastfmRoutes);
  await f.ready();
  return f;
}

const USER_A_ID = 'user-lastfm-a';
const USER_B_ID = 'user-lastfm-b';
const ADMIN_ID = 'user-lastfm-admin';

function authHeader(userId: string, username: string): Record<string, string> {
  return { Authorization: `Bearer ${signJwt({ userId, username })}` };
}

beforeEach(async () => {
  clearLastFmCache();
  sqlite = new Database(':memory:');
  sqlite.pragma('foreign_keys = ON');
  applyMigrations(sqlite);
  testDb = drizzle(sqlite, { schema });

  const now = Date.now();
  testDb.insert(schema.instanceSettings).values({
    id: 1,
    registrationOpen: 1,
    federatedRegistrationOpen: 1,
    federationRelayEnabled: 1,
    updatedAt: now,
  }).run();

  testDb.insert(schema.users).values([
    {
      id: USER_A_ID,
      username: 'alice',
      passwordHash: 'x',
      isAdmin: 0,
      lastfmUsername: 'alice_fm',
      lastfmShowNowPlaying: 1,
      createdAt: now,
    },
    {
      id: USER_B_ID,
      username: 'bob',
      passwordHash: 'x',
      isAdmin: 0,
      lastfmUsername: 'bob_fm',
      lastfmShowNowPlaying: 1,
      createdAt: now,
    },
    {
      id: ADMIN_ID,
      username: 'admin',
      passwordHash: 'x',
      isAdmin: 1,
      createdAt: now,
    },
  ]).run();

  app = await buildApp();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('Last.fm per-user credentials & multi-user routes', () => {
  it('validates lastfmApiKey and lastfmApiSecret on PATCH /api/users/@me', async () => {
    const badKeyCases = ['short', 'g'.repeat(32), '   ', 12345];
    for (const badKey of badKeyCases) {
      const res = await app.inject({
        method: 'PATCH',
        url: '/api/users/@me',
        headers: authHeader(USER_A_ID, 'alice'),
        payload: { lastfmApiKey: badKey },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().code).toBe('validation_failed');
    }

    const badSecretCases = ['tooshort', 'has whitespace here!!', 'ctrl\nchar12345678', 12345];
    for (const badSecret of badSecretCases) {
      const res = await app.inject({
        method: 'PATCH',
        url: '/api/users/@me',
        headers: authHeader(USER_A_ID, 'alice'),
        payload: { lastfmApiSecret: badSecret },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().code).toBe('validation_failed');
    }
  });

  it('encrypts credentials at rest, never leaks raw secrets, and never relays over federation', async () => {
    const mockHexInput = `abcd${'0'.repeat(24)}1234`;
    const mockSharedInput = 's'.repeat(24);

    const patchRes = await app.inject({
      method: 'PATCH',
      url: '/api/users/@me',
      headers: authHeader(USER_A_ID, 'alice'),
      payload: {
        lastfmApiKey: `  ${mockHexInput}  `,
        lastfmApiSecret: `  ${mockSharedInput}  `,
      },
    });
    expect(patchRes.statusCode).toBe(200);
    const body = patchRes.json();

    expect(body.lastfmHasApiKey).toBe(true);
    expect(body.lastfmApiKeyPreview).toBe('abcd••••1234');
    expect(body.lastfmHasApiSecret).toBe(true);
    expect(body.lastfmApiKey).toBeUndefined();
    expect(body.lastfmApiSecret).toBeUndefined();

    // Stored encrypted in DB (not plaintext)
    const row = testDb.select().from(schema.users).where(eq(schema.users.id, USER_A_ID)).get()!;
    expect(row.lastfmApiKey).toMatch(/^enc:v1:/);
    expect(row.lastfmApiKey).not.toContain(mockHexInput);
    expect(row.lastfmApiSecret).toMatch(/^enc:v1:/);
    expect(row.lastfmApiSecret).not.toContain(mockSharedInput);

    // Non-self view never sees even credential presence or preview
    const publicUser = sanitizeUser(row, false);
    expect(publicUser.lastfmHasApiKey).toBeUndefined();
    expect(publicUser.lastfmApiKeyPreview).toBeUndefined();
    expect(publicUser.lastfmHasApiSecret).toBeUndefined();
    expect('lastfmApiKey' in publicUser).toBe(false);
    expect('lastfmApiSecret' in publicUser).toBe(false);

    // Must never trigger federation outbox or mutation log
    const outboxRows = testDb.select().from(schema.federationOutbox).all();
    const mutRows = testDb.select().from(schema.federationMutationLog).all();
    expect(outboxRows).toHaveLength(0);
    expect(mutRows).toHaveLength(0);

    // Clear with empty string / null
    const clearRes = await app.inject({
      method: 'PATCH',
      url: '/api/users/@me',
      headers: authHeader(USER_A_ID, 'alice'),
      payload: { lastfmApiKey: '', lastfmApiSecret: null },
    });
    expect(clearRes.statusCode).toBe(200);
    const cleared = clearRes.json();
    expect(cleared.lastfmHasApiKey).toBe(false);
    expect(cleared.lastfmApiKeyPreview).toBeNull();
    expect(cleared.lastfmHasApiSecret).toBe(false);
  });

  it('serves multiple connected users with distinct API keys without Error 10 poisoning and invalidates cache on update', async () => {
    const invalidKey = '00000000000000000000000000000000';
    const validKeyA = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const validKeyB = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

    await app.inject({
      method: 'PATCH',
      url: '/api/users/@me',
      headers: authHeader(USER_A_ID, 'alice'),
      payload: { lastfmApiKey: invalidKey },
    });
    await app.inject({
      method: 'PATCH',
      url: '/api/users/@me',
      headers: authHeader(USER_B_ID, 'bob'),
      payload: { lastfmApiKey: validKeyB },
    });

    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
      const apiKey = url.searchParams.get('api_key');
      const lfmUser = url.searchParams.get('user');

      if (apiKey === invalidKey) {
        return new Response(JSON.stringify({ error: 10, message: 'Invalid API key' }), { status: 403 });
      }
      return new Response(
        JSON.stringify({
          recenttracks: {
            track: [
              {
                name: `Song for ${lfmUser}`,
                artist: { '#text': 'Test Artist' },
                '@attr': { nowplaying: 'true' },
              },
            ],
          },
        }),
        { status: 200 },
      );
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const [resA1, resB1] = await Promise.all([
      app.inject({
        method: 'GET',
        url: `/api/users/${USER_A_ID}/lastfm`,
        headers: authHeader(USER_A_ID, 'alice'),
      }),
      app.inject({
        method: 'GET',
        url: `/api/users/${USER_B_ID}/lastfm`,
        headers: authHeader(USER_B_ID, 'bob'),
      }),
    ]);

    expect(resA1.statusCode).toBe(200);
    expect(resA1.json()).toMatchObject({
      configured: true,
      usingUserKey: true,
      errorCode: 10,
      isPlaying: false,
    });

    expect(resB1.statusCode).toBe(200);
    expect(resB1.json()).toMatchObject({
      configured: true,
      usingUserKey: true,
      errorCode: null,
      isPlaying: true,
      track: { name: 'Song for bob_fm', artist: 'Test Artist' },
    });

    // User A fixes their key -> cache clears and immediate refetch succeeds
    const fixRes = await app.inject({
      method: 'PATCH',
      url: '/api/users/@me',
      headers: authHeader(USER_A_ID, 'alice'),
      payload: { lastfmApiKey: validKeyA },
    });
    expect(fixRes.statusCode).toBe(200);

    const resA2 = await app.inject({
      method: 'GET',
      url: `/api/users/${USER_A_ID}/lastfm`,
      headers: authHeader(USER_A_ID, 'alice'),
    });
    expect(resA2.statusCode).toBe(200);
    expect(resA2.json()).toMatchObject({
      configured: true,
      usingUserKey: true,
      errorCode: null,
      isPlaying: true,
      track: { name: 'Song for alice_fm', artist: 'Test Artist' },
    });
  });

  it('falls back to instance API key when user has no personal key', async () => {
    const instanceKey = 'cccccccccccccccccccccccccccccccc';
    const adminRes = await app.inject({
      method: 'PATCH',
      url: '/api/admin/lastfm',
      headers: authHeader(ADMIN_ID, 'admin'),
      payload: { apiKey: instanceKey },
    });
    expect(adminRes.statusCode).toBe(200);

    globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
      expect(url.searchParams.get('api_key')).toBe(instanceKey);
      return new Response(JSON.stringify({ recenttracks: { track: [] } }), { status: 200 });
    }) as unknown as typeof fetch;

    const res = await app.inject({
      method: 'GET',
      url: `/api/users/${USER_A_ID}/lastfm`,
      headers: authHeader(USER_A_ID, 'alice'),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      configured: true,
      usingUserKey: false,
      isPlaying: false,
    });
  });
});
