import { describe, it, expect, beforeEach, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SpaceApiKeySummary, SpaceBotInfoResponse } from '@backspace/shared';
import * as schema from '../db/schema.js';
import { config } from '../config.js';
import { setWorkerId } from '../utils/snowflake.js';
import { BOT_LEASE_TTL_MS, resetMusicSessionsForTests } from '../utils/musicState.js';
import {
  DEFAULT_EVERYONE_PERMISSIONS,
  permissionsToString,
} from '@backspace/shared/src/permissions.js';

setWorkerId(1);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, '../../drizzle');

type TestDb = ReturnType<typeof drizzle<typeof schema>>;
let sqlite: Database.Database;
let testDb: TestDb;
let currentUserId = 'owner';

const sendToSpaceMock = vi.fn();

vi.mock('../db/index.js', () => ({
  getDb: () => testDb,
  getRawDb: () => sqlite,
  schema,
}));

vi.mock('../utils/auth.js', () => ({
  authenticate: async (req: { userId?: string }) => {
    req.userId = currentUserId;
  },
}));

vi.mock('../ws/handler.js', () => ({
  connectionManager: {
    getRoom: () => ({
      participants: { size: 2 },
    }),
    sendToSpace: sendToSpaceMock,
    sendToChannel: (spaceId: string, _channelId: string, event: unknown) => sendToSpaceMock(spaceId, event),
  },
}));

function applyMigrations(db: Database.Database): void {
  const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) {
    const sqlText = fs.readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8');
    for (const stmt of sqlText.split(/-->\s*statement-breakpoint/)) {
      const clean = stmt.trim();
      if (clean) db.exec(clean);
    }
  }
}

function decodeJwtPayload(jwt: string): { sub?: string; name?: string; metadata?: string } {
  const part = jwt.split('.')[1] ?? '';
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as {
    sub?: string;
    name?: string;
    metadata?: string;
  };
}

const SPACE_ID = 'space-keys-1';
const CATEGORY_ID = 'cat-keys-1';
const VOICE_CH_1 = 'voice-keys-1';
const VOICE_CH_2 = 'voice-keys-2';
const now = 1_700_000_000_000;

let app: FastifyInstance;

beforeEach(async () => {
  vi.useRealTimers();
  sendToSpaceMock.mockClear();
  resetMusicSessionsForTests();
  currentUserId = 'owner';
  const livekitConfig = config.livekit as { url?: string; apiKey?: string; apiSecret?: string };
  livekitConfig.url = 'wss://livekit.test';
  livekitConfig.apiKey = 'devkey';
  livekitConfig.apiSecret = 'k'.repeat(32);

  sqlite = new Database(':memory:');
  sqlite.pragma('foreign_keys = ON');
  applyMigrations(sqlite);
  testDb = drizzle(sqlite, { schema });

  for (const id of ['owner', 'member']) {
    testDb.insert(schema.users).values({ id, username: id, passwordHash: 'x', createdAt: now }).run();
  }
  testDb.insert(schema.instanceSettings).values({ id: 1, allowStereoAudio: 1, updatedAt: now }).onConflictDoNothing().run();

  testDb.insert(schema.spaces).values({
    id: SPACE_ID,
    name: 'Multi-Bot Space',
    ownerId: 'owner',
    inviteCode: 'multibot1',
    visibility: 'public',
    createdAt: now,
  }).run();

  for (const userId of ['owner', 'member']) {
    testDb.insert(schema.spaceMembers).values({ spaceId: SPACE_ID, userId, joinedAt: now }).run();
  }

  testDb.insert(schema.roles).values({
    id: SPACE_ID,
    spaceId: SPACE_ID,
    name: '@everyone',
    permissions: permissionsToString(DEFAULT_EVERYONE_PERMISSIONS),
    position: 0,
    createdAt: now,
  }).run();

  testDb.insert(schema.channelCategories).values({
    id: CATEGORY_ID,
    spaceId: SPACE_ID,
    name: 'Voice',
    position: 0,
    createdAt: now,
  }).run();

  testDb.insert(schema.channels).values([
    {
      id: VOICE_CH_1,
      spaceId: SPACE_ID,
      name: 'Geral',
      type: 'voice',
      categoryId: CATEGORY_ID,
      position: 0,
      createdAt: now,
    },
    {
      id: VOICE_CH_2,
      spaceId: SPACE_ID,
      name: 'Música 2',
      type: 'voice',
      categoryId: CATEGORY_ID,
      position: 1,
      createdAt: now,
    },
  ]).run();

  const { spaceApiKeyRoutes } = await import('./spaceApiKeys.js');
  const { musicRoutes } = await import('./music.js');
  app = Fastify();
  await app.register(spaceApiKeyRoutes);
  await app.register(musicRoutes);
  await app.ready();
});

async function createApiKey(name: string, scopes: Array<'music' | 'voice_bridge'> = ['music', 'voice_bridge']) {
  const res = await app.inject({
    method: 'POST',
    url: `/api/spaces/${SPACE_ID}/api-keys`,
    payload: { name, scopes },
  });
  expect(res.statusCode).toBe(201);
  return res.json() as { apiKey: SpaceApiKeySummary; secret: string };
}

describe('spaceApiKeys multi-bot slots, sub-roles, revocation, TTL pruning & stereo', () => {
  it('lists activeChannels on GET /api-keys and activeBot on GET /bot/info across two keys in two channels', async () => {
    const k1 = await createApiKey('Bot One');
    const k2 = await createApiKey('Bot Two');

    const r1 = await app.inject({
      method: 'POST',
      url: `/api/music/bot/${VOICE_CH_1}/state`,
      headers: { 'x-api-key': k1.secret },
      payload: { botConnected: true, botName: 'Jukebox 1', status: 'playing' },
    });
    expect(r1.statusCode).toBe(200);

    const r2 = await app.inject({
      method: 'POST',
      url: `/api/spaces/bot/${VOICE_CH_2}/livekit-token`,
      headers: { 'x-api-key': k2.secret },
      payload: { botName: 'Bridge 2' },
    });
    expect(r2.statusCode).toBe(200);

    const keysRes = await app.inject({
      method: 'GET',
      url: `/api/spaces/${SPACE_ID}/api-keys`,
    });
    expect(keysRes.statusCode).toBe(200);
    const { apiKeys } = keysRes.json() as { apiKeys: SpaceApiKeySummary[] };
    const summary1 = apiKeys.find((k) => k.id === k1.apiKey.id);
    const summary2 = apiKeys.find((k) => k.id === k2.apiKey.id);
    expect(summary1?.activeChannels).toEqual([
      { channelId: VOICE_CH_1, channelName: 'Geral', botName: 'Jukebox 1' },
    ]);
    expect(summary2?.activeChannels).toEqual([
      { channelId: VOICE_CH_2, channelName: 'Música 2', botName: 'Bridge 2' },
    ]);

    const infoRes = await app.inject({
      method: 'GET',
      url: '/api/spaces/bot/info',
      headers: { 'x-api-key': k1.secret },
    });
    expect(infoRes.statusCode).toBe(200);
    const info = infoRes.json() as SpaceBotInfoResponse;
    expect(info.voiceChannels.find((c) => c.id === VOICE_CH_1)?.activeBot).toEqual({
      keyId: k1.apiKey.id,
      botName: 'Jukebox 1',
    });
    expect(info.voiceChannels.find((c) => c.id === VOICE_CH_2)?.activeBot).toEqual({
      keyId: k2.apiKey.id,
      botName: 'Bridge 2',
    });
  });

  it('allows same key to hold music + voice_bridge, blocks other key with 409, and releases by sub-role', async () => {
    const k1 = await createApiKey('Dual Bot');
    const k2 = await createApiKey('Intruder');

    // Same key claims music then voice_bridge on VOICE_CH_1
    const musicTok = await app.inject({
      method: 'POST',
      url: `/api/music/bot/${VOICE_CH_1}/livekit-token`,
      headers: { 'x-api-key': k1.secret },
      payload: { botName: 'Dual' },
    });
    expect(musicTok.statusCode).toBe(200);

    await app.inject({
      method: 'POST',
      url: `/api/music/bot/${VOICE_CH_1}/state`,
      headers: { 'x-api-key': k1.secret },
      payload: { botConnected: true, botName: 'Dual', status: 'playing' },
    });

    const bridgeTok = await app.inject({
      method: 'POST',
      url: `/api/spaces/bot/${VOICE_CH_1}/livekit-token`,
      headers: { 'x-api-key': k1.secret },
      payload: { botName: 'Dual Bridge' },
    });
    expect(bridgeTok.statusCode).toBe(200);

    // Intruder is blocked with 409 on both bridge livekit-token and release
    const intruderBridge = await app.inject({
      method: 'POST',
      url: `/api/spaces/bot/${VOICE_CH_1}/livekit-token`,
      headers: { 'x-api-key': k2.secret },
      payload: { botName: 'Intruder' },
    });
    expect(intruderBridge.statusCode).toBe(409);
    expect((intruderBridge.json() as { code: string }).code).toBe('bot_channel_occupied');

    const intruderRelease = await app.inject({
      method: 'POST',
      url: `/api/spaces/bot/${VOICE_CH_1}/release`,
      headers: { 'x-api-key': k2.secret },
      payload: {},
    });
    expect(intruderRelease.statusCode).toBe(409);
    expect((intruderRelease.json() as { code: string }).code).toBe('bot_channel_occupied');

    // Invalid role returns 400
    const badRole = await app.inject({
      method: 'POST',
      url: `/api/spaces/bot/${VOICE_CH_1}/release`,
      headers: { 'x-api-key': k1.secret },
      payload: { role: 'invalid' },
    });
    expect(badRole.statusCode).toBe(400);

    // Release only music sub-role: emits music_state_updated with botConnected=false, but bridge keeps channel occupied
    sendToSpaceMock.mockClear();
    const relMusic = await app.inject({
      method: 'POST',
      url: `/api/spaces/bot/${VOICE_CH_1}/release`,
      headers: { 'x-api-key': k1.secret },
      payload: { role: 'music' },
    });
    expect(relMusic.statusCode).toBe(200);
    expect(relMusic.json()).toEqual({ ok: true });
    expect(sendToSpaceMock).toHaveBeenCalledWith(
      SPACE_ID,
      expect.objectContaining({
        type: 'music_state_updated',
        state: expect.objectContaining({ channelId: VOICE_CH_1, botConnected: false, botKeyId: null }),
      }),
    );

    const stillOccupied = await app.inject({
      method: 'POST',
      url: `/api/spaces/bot/${VOICE_CH_1}/livekit-token`,
      headers: { 'x-api-key': k2.secret },
      payload: { botName: 'Intruder' },
    });
    expect(stillOccupied.statusCode).toBe(409);

    // Release voice_bridge sub-role: now channel is completely free for k2
    const relBridge = await app.inject({
      method: 'POST',
      url: `/api/spaces/bot/${VOICE_CH_1}/release`,
      headers: { 'x-api-key': k1.secret },
      payload: { role: 'voice_bridge' },
    });
    expect(relBridge.statusCode).toBe(200);

    const nowFree = await app.inject({
      method: 'POST',
      url: `/api/spaces/bot/${VOICE_CH_1}/livekit-token`,
      headers: { 'x-api-key': k2.secret },
      payload: { botName: 'New Owner' },
    });
    expect(nowFree.statusCode).toBe(200);
  });

  it('releases active channel locks and emits music_state_updated when an API key is deleted', async () => {
    const k1 = await createApiKey('ToRevoke');
    const k2 = await createApiKey('Replacement');

    await app.inject({
      method: 'POST',
      url: `/api/music/bot/${VOICE_CH_1}/state`,
      headers: { 'x-api-key': k1.secret },
      payload: { botConnected: true, botName: 'ToRevoke', status: 'playing' },
    });

    sendToSpaceMock.mockClear();
    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/spaces/${SPACE_ID}/api-keys/${k1.apiKey.id}`,
    });
    expect(delRes.statusCode).toBe(200);
    expect(sendToSpaceMock).toHaveBeenCalledWith(
      SPACE_ID,
      expect.objectContaining({
        type: 'music_state_updated',
        state: expect.objectContaining({ channelId: VOICE_CH_1, botConnected: false, botKeyId: null }),
      }),
    );

    // Replacement key can immediately take VOICE_CH_1
    const takeOver = await app.inject({
      method: 'POST',
      url: `/api/music/bot/${VOICE_CH_1}/livekit-token`,
      headers: { 'x-api-key': k2.secret },
      payload: { botName: 'Replacement' },
    });
    expect(takeOver.statusCode).toBe(200);
  });

  it('prunes expired bot leases on GET /bot/info and GET /api-keys and emits music_state_updated', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);

    const k1 = await createApiKey('Expiring1');
    const k2 = await createApiKey('Expiring2');

    await app.inject({
      method: 'POST',
      url: `/api/music/bot/${VOICE_CH_1}/state`,
      headers: { 'x-api-key': k1.secret },
      payload: { botConnected: true, botName: 'Expiring1', status: 'playing' },
    });
    await app.inject({
      method: 'POST',
      url: `/api/music/bot/${VOICE_CH_2}/state`,
      headers: { 'x-api-key': k2.secret },
      payload: { botConnected: true, botName: 'Expiring2', status: 'playing' },
    });

    // Advance past lease TTL -> GET /bot/info prunes both and emits WS updates
    vi.setSystemTime(now + BOT_LEASE_TTL_MS + 500);
    sendToSpaceMock.mockClear();
    const infoRes = await app.inject({
      method: 'GET',
      url: '/api/spaces/bot/info',
      headers: { 'x-api-key': k1.secret },
    });
    expect(infoRes.statusCode).toBe(200);
    const info = infoRes.json() as SpaceBotInfoResponse;
    expect(info.voiceChannels.every((vc) => vc.activeBot === null)).toBe(true);
    expect(sendToSpaceMock).toHaveBeenCalledTimes(2);

    // Re-claim VOICE_CH_1, advance past TTL, verify GET /api-keys also prunes and emits
    await app.inject({
      method: 'POST',
      url: `/api/music/bot/${VOICE_CH_1}/state`,
      headers: { 'x-api-key': k1.secret },
      payload: { botConnected: true, botName: 'Expiring1', status: 'playing' },
    });
    vi.setSystemTime(now + 2 * BOT_LEASE_TTL_MS + 1_000);
    sendToSpaceMock.mockClear();
    const keysRes = await app.inject({
      method: 'GET',
      url: `/api/spaces/${SPACE_ID}/api-keys`,
    });
    expect(keysRes.statusCode).toBe(200);
    const { apiKeys } = keysRes.json() as { apiKeys: SpaceApiKeySummary[] };
    expect(apiKeys.every((k) => (k.activeChannels?.length ?? 0) === 0)).toBe(true);
    expect(sendToSpaceMock).toHaveBeenCalledTimes(1);
  });

  it('computes bridge stereo via 4-level intersection and embeds stereo + maxBitrateBps in token metadata', async () => {
    const k1 = await createApiKey('BridgeStereo');
    const url = `/api/spaces/bot/${VOICE_CH_1}/livekit-token`;

    const fetchBridge = async () => {
      const res = await app.inject({
        method: 'POST',
        url,
        headers: { 'x-api-key': k1.secret },
        payload: { botName: 'BridgeStereo' },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json() as { token: string; stereo: boolean; maxBitrateBps: number };
      const claims = decodeJwtPayload(body.token);
      return { body, claims, meta: JSON.parse(claims.metadata!) as { stereo?: boolean; maxBitrateBps?: number } };
    };

    let out = await fetchBridge();
    expect(out.claims.sub).toBe(`bot-bridge-${k1.apiKey.id}-${VOICE_CH_1}:BridgeStereo`);
    expect(out.body.stereo).toBe(true);
    expect(out.meta.stereo).toBe(true);
    expect(out.meta.maxBitrateBps).toBe(out.body.maxBitrateBps);

    // Instance disables stereo
    testDb.update(schema.instanceSettings).set({ allowStereoAudio: 0 }).run();
    out = await fetchBridge();
    expect(out.body.stereo).toBe(false);
    expect(out.meta.stereo).toBe(false);
    testDb.update(schema.instanceSettings).set({ allowStereoAudio: 1 }).run();

    // Category disables stereo even when channel allows
    testDb.update(schema.channelCategories).set({ allowStereoAudio: 0 }).run();
    testDb.update(schema.channels).set({ allowStereoAudio: 1 }).run();
    out = await fetchBridge();
    expect(out.body.stereo).toBe(false);
    expect(out.meta.stereo).toBe(false);
  });

  it('keeps standalone voice_bridge lock alive past BOT_LEASE_TTL_MS via /heartbeat and returns 409 to another key', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);

    const k1 = await createApiKey('BridgeOwner', ['voice_bridge']);
    const k2 = await createApiKey('OtherBot', ['music', 'voice_bridge']);

    const bridgeTok = await app.inject({
      method: 'POST',
      url: `/api/spaces/bot/${VOICE_CH_1}/livekit-token`,
      headers: { 'x-api-key': k1.secret },
      payload: { botName: 'Standalone Bridge' },
    });
    expect(bridgeTok.statusCode).toBe(200);

    // Advance 25s (< 35s TTL) and renew with /heartbeat
    vi.setSystemTime(now + 25_000);
    const hb1 = await app.inject({
      method: 'POST',
      url: `/api/spaces/bot/${VOICE_CH_1}/heartbeat`,
      headers: { 'x-api-key': k1.secret },
    });
    expect(hb1.statusCode).toBe(200);
    expect(hb1.json()).toEqual({ ok: true });

    // Advance another 25s (50s total > BOT_LEASE_TTL_MS from initial claim, but only 25s since heartbeat)
    vi.setSystemTime(now + 50_000);

    // Another key gets 409 on both /heartbeat and /livekit-token
    const hbIntruder = await app.inject({
      method: 'POST',
      url: `/api/spaces/bot/${VOICE_CH_1}/heartbeat`,
      headers: { 'x-api-key': k2.secret },
      payload: { role: 'voice_bridge' },
    });
    expect(hbIntruder.statusCode).toBe(409);
    expect((hbIntruder.json() as { code: string }).code).toBe('bot_channel_occupied');

    const infoRes = await app.inject({
      method: 'GET',
      url: '/api/spaces/bot/info',
      headers: { 'x-api-key': k1.secret },
    });
    expect(infoRes.statusCode).toBe(200);
    const info = infoRes.json() as SpaceBotInfoResponse;
    expect(info.voiceChannels.find((c) => c.id === VOICE_CH_1)?.activeBot).toEqual({
      keyId: k1.apiKey.id,
      botName: 'Standalone Bridge',
    });

    // Invalid role returns 400
    const badRole = await app.inject({
      method: 'POST',
      url: `/api/spaces/bot/${VOICE_CH_1}/heartbeat`,
      headers: { 'x-api-key': k1.secret },
      payload: { role: 'invalid' },
    });
    expect(badRole.statusCode).toBe(400);
  });
});
