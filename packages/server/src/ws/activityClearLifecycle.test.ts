import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { WebSocket } from 'ws';
import type { Activity, ServerEvent } from '@backspace/shared';
import * as schema from '../db/schema.js';
import { setWorkerId } from '../utils/snowflake.js';

setWorkerId(29);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

type TestDb = ReturnType<typeof drizzle<typeof schema>>;
let sqlite: Database.Database;
let testDb: TestDb;

vi.mock('../db/index.js', () => ({
  getDb: () => testDb,
  getRawDb: () => sqlite,
  schema,
}));

vi.mock('../utils/federationOutbox.js', () => ({
  isFederationRelayEnabled: () => false,
  getFriendEventTargets: () => [],
  queueOutboxEvent: vi.fn(),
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

const GAME: Activity = {
  type: 'playing',
  name: 'Hollow Knight',
  details: 'Dirtmouth',
};

const ALICE_ID = 'alice-clear-1';
const BOB_ID = 'bob-clear-2';

describe('Rich Presence clear lifecycle (rate-limit bypass on clear & multi-socket disconnect)', () => {
  beforeEach(() => {
    sqlite = new Database(':memory:');
    applyMigrations(sqlite);
    testDb = drizzle(sqlite, { schema });

    testDb.insert(schema.users).values([
      { id: ALICE_ID, username: 'alice', passwordHash: 'x', status: 'online', createdAt: 1 },
      { id: BOB_ID, username: 'bob', passwordHash: 'x', status: 'online', createdAt: 1 },
    ]).run();

    testDb.insert(schema.friends).values([
      { userId: ALICE_ID, friendId: BOB_ID, createdAt: 1 },
      { userId: BOB_ID, friendId: ALICE_ID, createdAt: 1 },
    ]).run();
  });

  afterEach(async () => {
    const { connectionManager } = await import('./handler.js');
    connectionManager.forceDisconnectUser(ALICE_ID);
    connectionManager.forceDisconnectUser(BOB_ID);
    sqlite.close();
  });

  it('does not rate-limit clearing active Rich Presence within 3s of a push', async () => {
    const { connectionManager } = await import('./handler.js');
    const { handleClientEvent } = await import('./events.js');

    const aliceDesktop = createFakeSocket();
    const bobSocket = createFakeSocket();

    connectionManager.addConnection(ALICE_ID, aliceDesktop.ws);
    connectionManager.addConnection(BOB_ID, bobSocket.ws);
    connectionManager.setUserStatus(ALICE_ID, 'online');
    connectionManager.setUserShowActivity(ALICE_ID, true);
    connectionManager.setUserShowActivityDetails(ALICE_ID, true);

    handleClientEvent({ type: 'activity_update', activities: [GAME] }, ALICE_ID, 'alice', aliceDesktop.ws, false);
    expect(connectionManager.getUserActivities(ALICE_ID)).toEqual([GAME]);

    // Immediately clear (< 3s later): must NOT be dropped by checkActivityRateLimit
    aliceDesktop.sent.length = 0;
    bobSocket.sent.length = 0;

    handleClientEvent({ type: 'activity_update', activities: [] }, ALICE_ID, 'alice', aliceDesktop.ws, false);

    expect(connectionManager.getUserActivities(ALICE_ID)).toEqual([]);
    expect(aliceDesktop.sent.some((e) => e.type === 'error')).toBe(false);
    expect(bobSocket.sent).toContainEqual(
      expect.objectContaining({
        type: 'presence_update',
        userId: ALICE_ID,
        activities: [],
      }),
    );

    // Once already empty, a repeated empty update within 3s is still rate-limited
    aliceDesktop.sent.length = 0;
    handleClientEvent({ type: 'activity_update', activities: [] }, ALICE_ID, 'alice', aliceDesktop.ws, false);
    expect(aliceDesktop.sent).toContainEqual({
      type: 'error',
      message: 'Activity update rate limited',
    });
  });

  it('clears Desktop activities and broadcasts [] when Desktop disconnects while Browser remains online', async () => {
    const { connectionManager } = await import('./handler.js');
    const { handleClientEvent } = await import('./events.js');

    const aliceDesktop = createFakeSocket();
    const aliceBrowser = createFakeSocket();
    const bobSocket = createFakeSocket();

    connectionManager.addConnection(ALICE_ID, aliceDesktop.ws);
    connectionManager.addConnection(ALICE_ID, aliceBrowser.ws);
    connectionManager.addConnection(BOB_ID, bobSocket.ws);
    connectionManager.setUserStatus(ALICE_ID, 'online');
    connectionManager.setUserShowActivity(ALICE_ID, true);
    connectionManager.setUserShowActivityDetails(ALICE_ID, true);

    handleClientEvent({ type: 'activity_update', activities: [GAME] }, ALICE_ID, 'alice', aliceDesktop.ws, false);
    expect(connectionManager.getUserActivities(ALICE_ID)).toEqual([GAME]);

    // Passive browser sending [] must NOT wipe Desktop's active game
    handleClientEvent({ type: 'activity_update', activities: [] }, ALICE_ID, 'alice', aliceBrowser.ws, false);
    expect(connectionManager.getUserActivities(ALICE_ID)).toEqual([GAME]);

    // Closing Desktop while Browser remains online must immediately clear Desktop's activity
    aliceBrowser.sent.length = 0;
    bobSocket.sent.length = 0;

    connectionManager.removeConnection(aliceDesktop.ws);

    expect(connectionManager.isUserOnline(ALICE_ID)).toBe(true);
    expect(connectionManager.getUserActivities(ALICE_ID)).toEqual([]);
    expect(bobSocket.sent).toContainEqual(
      expect.objectContaining({
        type: 'presence_update',
        userId: ALICE_ID,
        activities: [],
      }),
    );
    expect(aliceBrowser.sent).toContainEqual(
      expect.objectContaining({
        type: 'presence_update',
        userId: ALICE_ID,
        activities: [],
      }),
    );
  });
});
