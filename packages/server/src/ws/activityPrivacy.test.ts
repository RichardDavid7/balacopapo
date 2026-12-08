import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { eq } from 'drizzle-orm';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { WebSocket } from 'ws';
import type { Activity, ServerEvent } from '@backspace/shared';
import * as schema from '../db/schema.js';
import { setWorkerId } from '../utils/snowflake.js';
import { hashPassword, signJwt } from '../utils/auth.js';

setWorkerId(27);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

type TestDb = ReturnType<typeof drizzle<typeof schema>>;
let sqlite: Database.Database;
let testDb: TestDb;
let app: FastifyInstance;

const outboxCalls: Array<{
  entityId: string;
  eventType: string;
  payload: Record<string, unknown>;
  targets: string[] | undefined;
}> = [];

vi.mock('../db/index.js', () => ({
  getDb: () => testDb,
  getRawDb: () => sqlite,
  schema,
}));

vi.mock('../utils/federationAuth.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../utils/federationAuth.js')>();
  return {
    ...actual,
    getOurOrigin: () => 'https://home.example',
  };
});

vi.mock('../utils/federationOutbox.js', () => ({
  isFederationRelayEnabled: () => true,
  getFriendEventTargets: (_userId: string | null, homeInstance: string) => [
    `https://${homeInstance}`,
  ],
  queueOutboxEvent: vi.fn(
    (entityId: string, _ctxId: string, eventType: string, rawPayload: string, targets?: string[]) => {
      outboxCalls.push({
        entityId,
        eventType,
        payload: JSON.parse(rawPayload) as Record<string, unknown>,
        targets,
      });
    },
  ),
  appendMutationLog: vi.fn(),
}));

function applyMigrations(db: Database.Database): void {
  const dir = path.resolve(__dirname, '../../drizzle');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
    const sqlText = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const stmt of sqlText.split(/-->\s*statement-breakpoint/)) {
      const clean = stmt.trim();
      if (clean) db.exec(clean);
    }
  }
}

interface FakeSocket {
  ws: WebSocket;
  sent: ServerEvent[];
}

function createFakeSocket(): FakeSocket {
  const sent: ServerEvent[] = [];
  const ws = {
    readyState: 1,
    send: vi.fn((data: string) => {
      sent.push(JSON.parse(data) as ServerEvent);
    }),
    close: vi.fn(),
  } as unknown as WebSocket;
  return { ws, sent };
}

const RICH_ACTIVITY: Activity = {
  type: 'playing',
  name: 'Counter-Strike 2',
  details: 'Competitive Mirage',
  state: '9 : 7',
  party: { id: 'lobby-1', size: [2, 5] },
  timestamps: { start: 1_700_000_000_000, end: 1_700_003_600_000 },
  url: 'https://example.com/match',
  assets: {
    largeImage: '/api/uploads/game-icon-730.webp',
    largeText: 'de_mirage',
    smallImage: 'https://cdn.example.com/rank.png',
    smallText: 'Global Elite',
  },
};

const EXPECTED_STRIPPED_ACTIVITY: Activity = {
  type: 'playing',
  name: 'Counter-Strike 2',
  assets: {
    largeImage: '/api/uploads/game-icon-730.webp',
  },
};

const ALICE_ID = 'alice-1';
const BOB_ID = 'bob-2';
const REMOTE_STUB_ID = 'stub-carol';
const TRACKED_USERS = [ALICE_ID, BOB_ID, REMOTE_STUB_ID];

let cachedPwHash = '';

function authHeader(userId: string, username: string): Record<string, string> {
  return { Authorization: `Bearer ${signJwt({ userId, username })}` };
}

beforeAll(async () => {
  sqlite = new Database(':memory:');
  sqlite.pragma('foreign_keys = ON');
  applyMigrations(sqlite);
  testDb = drizzle(sqlite, { schema });
  cachedPwHash = await hashPassword('correct-horse-battery');

  const { userRoutes } = await import('../routes/users.js');
  app = Fastify({ logger: false });
  await app.register(userRoutes);
  await app.ready();
});

beforeEach(() => {
  outboxCalls.length = 0;
  sqlite.exec('DELETE FROM friends; DELETE FROM users;');

  const now = Date.now();
  testDb.insert(schema.users).values([
    {
      id: ALICE_ID,
      username: 'alice',
      passwordHash: cachedPwHash,
      status: 'online',
      chosenStatus: 'online',
      showActivity: 1,
      showActivityDetails: 1,
      createdAt: now,
    },
    {
      id: BOB_ID,
      username: 'bob',
      passwordHash: cachedPwHash,
      status: 'online',
      chosenStatus: 'online',
      showActivity: 1,
      showActivityDetails: 1,
      createdAt: now,
    },
    {
      id: REMOTE_STUB_ID,
      username: 'carol@peer.example',
      passwordHash: '!federated',
      status: 'online',
      chosenStatus: 'online',
      homeInstance: 'peer.example',
      homeUserId: 'carol-home',
      createdAt: now,
    },
  ]).run();

  testDb.insert(schema.friends).values([
    { userId: ALICE_ID, friendId: BOB_ID, createdAt: now },
    { userId: ALICE_ID, friendId: REMOTE_STUB_ID, createdAt: now },
  ]).run();
});

afterEach(async () => {
  const { connectionManager } = await import('./handler.js');
  for (const uid of TRACKED_USERS) {
    connectionManager.forceDisconnectUser(uid);
  }
  vi.clearAllMocks();
});

afterAll(async () => {
  await app?.close();
  sqlite?.close();
});

describe('Migration 0053 & user REST privacy routes', () => {
  it('applies migration 0053 with default show_activity_details = 1', () => {
    const cols = sqlite.prepare('PRAGMA table_info(users)').all() as Array<{ name: string; dflt_value: string | null }>;
    const col = cols.find((c) => c.name === 'show_activity_details');
    expect(col).toBeDefined();
    expect(col?.dflt_value).toBe('1');
  });

  it('persists showActivityDetails via PATCH /api/users/@me, exposes it to self only, and emits user_updated only to own sessions', async () => {
    const { connectionManager } = await import('./handler.js');
    const aliceWs = createFakeSocket();
    const bobWs = createFakeSocket();
    connectionManager.addConnection(ALICE_ID, aliceWs.ws);
    connectionManager.addConnection(BOB_ID, bobWs.ws);

    const invalid = await app.inject({
      method: 'PATCH',
      url: '/api/users/@me',
      headers: authHeader(ALICE_ID, 'alice'),
      payload: { showActivityDetails: 'no' },
    });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json()).toMatchObject({
      code: 'validation_failed',
      details: { field: 'showActivityDetails' },
    });

    const patchRes = await app.inject({
      method: 'PATCH',
      url: '/api/users/@me',
      headers: authHeader(ALICE_ID, 'alice'),
      payload: { showActivityDetails: false },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json().showActivityDetails).toBe(false);

    // Self GET sees showActivityDetails: false
    const selfGet = await app.inject({
      method: 'GET',
      url: '/api/users/@me',
      headers: authHeader(ALICE_ID, 'alice'),
    });
    expect(selfGet.statusCode).toBe(200);
    expect(selfGet.json().showActivityDetails).toBe(false);

    // Another viewer GET does NOT receive self-only showActivityDetails
    const otherGet = await app.inject({
      method: 'GET',
      url: `/api/users/${ALICE_ID}`,
      headers: authHeader(BOB_ID, 'bob'),
    });
    expect(otherGet.statusCode).toBe(200);
    expect('showActivityDetails' in otherGet.json()).toBe(false);
    expect('showActivity' in otherGet.json()).toBe(false);

    // user_updated emitted ONLY to Alice's own sessions, never to Bob
    expect(aliceWs.sent.some((e) => e.type === 'user_updated' && e.user.showActivityDetails === false)).toBe(true);
    expect(bobWs.sent.some((e) => e.type === 'user_updated')).toBe(false);
  });
});

describe('Server-side stripping when showActivityDetails === false', () => {
  it('strips extra details on handleClientEvent(activity_update), sendPresenceSnapshot, applyChosenStatus, exchangeFriendPresence, buildReadyPayload, and snapshotPresenceForPeer', async () => {
    const { connectionManager, buildReadyPayload } = await import('./handler.js');
    const { handleClientEvent } = await import('./events.js');
    const { applyChosenStatus, exchangeFriendPresence, sendPresenceSnapshot } = await import('./presence.js');
    const { snapshotPresenceForPeer } = await import('../utils/federationPresence.js');

    const aliceWs = createFakeSocket();
    const bobWs = createFakeSocket();
    connectionManager.addConnection(ALICE_ID, aliceWs.ws);
    connectionManager.addConnection(BOB_ID, bobWs.ws);
    connectionManager.setUserStatus(ALICE_ID, 'online');
    connectionManager.setUserShowActivity(ALICE_ID, true);
    connectionManager.setUserShowActivityDetails(ALICE_ID, false);
    testDb.update(schema.users).set({ showActivityDetails: 0 }).where(eq(schema.users.id, ALICE_ID)).run();

    // 1. handleClientEvent('activity_update')
    handleClientEvent(
      { type: 'activity_update', activities: [RICH_ACTIVITY] },
      ALICE_ID,
      'alice',
      aliceWs.ws,
      false,
    );
    await new Promise((r) => setTimeout(r, 20));

    expect(connectionManager.getUserActivities(ALICE_ID)).toEqual([EXPECTED_STRIPPED_ACTIVITY]);
    const bobUpdate = bobWs.sent.filter((e) => e.type === 'presence_update' && e.userId === ALICE_ID).at(-1);
    expect(bobUpdate).toMatchObject({
      type: 'presence_update',
      userId: ALICE_ID,
      activities: [EXPECTED_STRIPPED_ACTIVITY],
    });
    const relayUpdate = outboxCalls.filter((c) => c.entityId === ALICE_ID && c.eventType === 'presence_update').at(-1);
    expect((relayUpdate?.payload.presenceUpdate as { activities?: Activity[] } | undefined)?.activities).toEqual([
      EXPECTED_STRIPPED_ACTIVITY,
    ]);

    // 2. applyChosenStatus (even if unstripped activities were somehow in memory, must strip before emit/relay)
    connectionManager.setUserActivities(ALICE_ID, [RICH_ACTIVITY]);
    bobWs.sent.length = 0;
    outboxCalls.length = 0;
    applyChosenStatus(ALICE_ID, 'dnd');
    await new Promise((r) => setTimeout(r, 20));

    const statusUpdate = bobWs.sent.filter((e) => e.type === 'presence_update' && e.userId === ALICE_ID).at(-1);
    expect(statusUpdate).toMatchObject({
      type: 'presence_update',
      userId: ALICE_ID,
      status: 'dnd',
      activities: [EXPECTED_STRIPPED_ACTIVITY],
    });
    const statusRelay = outboxCalls.filter((c) => c.entityId === ALICE_ID && c.eventType === 'presence_update').at(-1);
    expect((statusRelay?.payload.presenceUpdate as { activities?: Activity[] } | undefined)?.activities).toEqual([
      EXPECTED_STRIPPED_ACTIVITY,
    ]);

    // 3. sendPresenceSnapshot (even when connectionManager session cache was cleared, DB row showActivityDetails === 0 enforces strip)
    connectionManager.setUserActivities(ALICE_ID, [RICH_ACTIVITY]);
    bobWs.sent.length = 0;
    sendPresenceSnapshot(BOB_ID, ALICE_ID);
    expect(bobWs.sent.filter((e) => e.type === 'presence_update').at(-1)).toMatchObject({
      type: 'presence_update',
      userId: ALICE_ID,
      activities: [EXPECTED_STRIPPED_ACTIVITY],
    });

    // 4. exchangeFriendPresence (strips both WS snapshot and S2S snapshotPresenceForFriend)
    bobWs.sent.length = 0;
    outboxCalls.length = 0;
    exchangeFriendPresence(ALICE_ID, REMOTE_STUB_ID);
    await new Promise((r) => setTimeout(r, 20));
    const friendRelay = outboxCalls.filter((c) => c.entityId === ALICE_ID && c.eventType === 'presence_update').at(-1);
    expect((friendRelay?.payload.presenceUpdate as { activities?: Activity[] } | undefined)?.activities).toEqual([
      EXPECTED_STRIPPED_ACTIVITY,
    ]);

    // 5. buildReadyPayload
    const ready = buildReadyPayload(BOB_ID);
    expect(ready.userActivities?.[ALICE_ID]).toEqual([EXPECTED_STRIPPED_ACTIVITY]);

    // 6. snapshotPresenceForPeer
    outboxCalls.length = 0;
    await snapshotPresenceForPeer('https://peer.example');
    const peerSnap = outboxCalls.filter((c) => c.entityId === ALICE_ID && c.eventType === 'presence_update').at(-1);
    expect((peerSnap?.payload.presenceUpdate as { activities?: Activity[] } | undefined)?.activities).toEqual([
      EXPECTED_STRIPPED_ACTIVITY,
    ]);
  });

  it('immediately strips and broadcasts live activities when toggling showActivityDetails from true to false via PATCH /api/users/@me', async () => {
    const { connectionManager } = await import('./handler.js');
    const aliceWs = createFakeSocket();
    const bobWs = createFakeSocket();
    connectionManager.addConnection(ALICE_ID, aliceWs.ws);
    connectionManager.addConnection(BOB_ID, bobWs.ws);
    connectionManager.setUserStatus(ALICE_ID, 'online');
    connectionManager.setUserShowActivity(ALICE_ID, true);
    connectionManager.setUserShowActivityDetails(ALICE_ID, true);
    connectionManager.setUserActivities(ALICE_ID, [RICH_ACTIVITY]);

    const res = await app.inject({
      method: 'PATCH',
      url: '/api/users/@me',
      headers: authHeader(ALICE_ID, 'alice'),
      payload: { showActivityDetails: false },
    });
    expect(res.statusCode).toBe(200);
    await new Promise((r) => setTimeout(r, 20));

    expect(connectionManager.getUserActivities(ALICE_ID)).toEqual([EXPECTED_STRIPPED_ACTIVITY]);
    const bobBroadcast = bobWs.sent.filter((e) => e.type === 'presence_update' && e.userId === ALICE_ID).at(-1);
    expect(bobBroadcast).toMatchObject({
      type: 'presence_update',
      userId: ALICE_ID,
      activities: [EXPECTED_STRIPPED_ACTIVITY],
    });
    const relay = outboxCalls.filter((c) => c.entityId === ALICE_ID && c.eventType === 'presence_update').at(-1);
    expect((relay?.payload.presenceUpdate as { activities?: Activity[] } | undefined)?.activities).toEqual([
      EXPECTED_STRIPPED_ACTIVITY,
    ]);
  });

  it('never broadcasts or relays unstripped details when status and showActivityDetails: false are sent in one PATCH /api/users/@me request', async () => {
    const { connectionManager } = await import('./handler.js');
    const aliceWs = createFakeSocket();
    const bobWs = createFakeSocket();
    connectionManager.addConnection(ALICE_ID, aliceWs.ws);
    connectionManager.addConnection(BOB_ID, bobWs.ws);
    connectionManager.setUserStatus(ALICE_ID, 'online');
    connectionManager.setUserShowActivity(ALICE_ID, true);
    connectionManager.setUserShowActivityDetails(ALICE_ID, true);
    connectionManager.setUserActivities(ALICE_ID, [RICH_ACTIVITY]);

    const res = await app.inject({
      method: 'PATCH',
      url: '/api/users/@me',
      headers: authHeader(ALICE_ID, 'alice'),
      payload: { status: 'dnd', showActivityDetails: false },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().showActivityDetails).toBe(false);
    await new Promise((r) => setTimeout(r, 20));

    expect(connectionManager.getUserShowActivityDetails(ALICE_ID)).toBe(false);
    expect(connectionManager.getUserActivities(ALICE_ID)).toEqual([EXPECTED_STRIPPED_ACTIVITY]);

    const bobPresenceEvents = bobWs.sent.filter(
      (e): e is Extract<ServerEvent, { type: 'presence_update' }> =>
        e.type === 'presence_update' && e.userId === ALICE_ID,
    );
    expect(bobPresenceEvents.length).toBeGreaterThanOrEqual(1);
    for (const evt of bobPresenceEvents) {
      expect(evt.activities).toEqual([EXPECTED_STRIPPED_ACTIVITY]);
    }

    const aliceRelays = outboxCalls.filter((c) => c.entityId === ALICE_ID && c.eventType === 'presence_update');
    expect(aliceRelays.length).toBeGreaterThanOrEqual(1);
    for (const call of aliceRelays) {
      expect((call.payload.presenceUpdate as { activities?: Activity[] } | undefined)?.activities).toEqual([
        EXPECTED_STRIPPED_ACTIVITY,
      ]);
    }
  });

  it('preserves existing showActivity: false behavior (hides all activities completely)', async () => {
    const { connectionManager } = await import('./handler.js');
    const { handleClientEvent } = await import('./events.js');
    const aliceWs = createFakeSocket();
    const bobWs = createFakeSocket();
    connectionManager.addConnection(ALICE_ID, aliceWs.ws);
    connectionManager.addConnection(BOB_ID, bobWs.ws);
    connectionManager.setUserStatus(ALICE_ID, 'online');
    connectionManager.setUserShowActivity(ALICE_ID, true);
    connectionManager.setUserActivities(ALICE_ID, [RICH_ACTIVITY]);

    const res = await app.inject({
      method: 'PATCH',
      url: '/api/users/@me',
      headers: authHeader(ALICE_ID, 'alice'),
      payload: { showActivity: false },
    });
    expect(res.statusCode).toBe(200);
    expect(connectionManager.getUserActivities(ALICE_ID)).toEqual([]);

    const bobClear = bobWs.sent.filter((e) => e.type === 'presence_update' && e.userId === ALICE_ID).at(-1);
    expect(bobClear).toMatchObject({
      type: 'presence_update',
      userId: ALICE_ID,
      activities: [],
    });

    bobWs.sent.length = 0;
    handleClientEvent(
      { type: 'activity_update', activities: [RICH_ACTIVITY] },
      ALICE_ID,
      'alice',
      aliceWs.ws,
      false,
    );
    expect(connectionManager.getUserActivities(ALICE_ID)).toEqual([]);
    expect(bobWs.sent.some((e) => e.type === 'presence_update')).toBe(false);
  });
});
