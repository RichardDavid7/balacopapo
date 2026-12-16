import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { WebSocket } from 'ws';
import type { Activity } from '@backspace/shared';
import * as schema from '../db/schema.js';
import { setWorkerId } from '../utils/snowflake.js';

setWorkerId(2);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
type TestDb = ReturnType<typeof drizzle<typeof schema>>;
let testDb: TestDb;
vi.mock('../db/index.js', () => ({ getDb: () => testDb, schema }));

import { connectionManager } from './handler.js';

function applyMigrations(db: Database.Database): void {
  const dir = path.resolve(__dirname, '../../drizzle');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
    for (const stmt of fs.readFileSync(path.join(dir, f), 'utf8').split(/-->\s*statement-breakpoint/)) {
      const clean = stmt.trim();
      if (clean) db.exec(clean);
    }
  }
}

interface MockSocket {
  ws: WebSocket;
  sent: Array<Record<string, unknown>>;
  pingCount: number;
  terminated: boolean;
  closed: boolean;
}

function makeMockSocket(): MockSocket {
  const sent: Array<Record<string, unknown>> = [];
  const state: MockSocket = {
    ws: null as unknown as WebSocket,
    sent,
    pingCount: 0,
    terminated: false,
    closed: false,
  };
  const ws = {
    readyState: 1,
    send: vi.fn((raw: string) => {
      try {
        sent.push(JSON.parse(raw) as Record<string, unknown>);
      } catch {
        // ignore
      }
    }),
    ping: vi.fn(() => {
      state.pingCount += 1;
    }),
    terminate: vi.fn(() => {
      state.terminated = true;
      (ws as { readyState: number }).readyState = 3;
    }),
    close: vi.fn(() => {
      state.closed = true;
      (ws as { readyState: number }).readyState = 3;
    }),
  } as unknown as WebSocket;
  state.ws = ws;
  return state;
}

const ELDEN_RING: Activity[] = [{ type: 'playing', name: 'Elden Ring' }];

describe('Rich Presence recovery after PC power loss / quick reconnect', () => {
  const trackedUserIds: string[] = [];

  beforeEach(() => {
    vi.useFakeTimers();
    const sqlite = new Database(':memory:');
    applyMigrations(sqlite);
    testDb = drizzle(sqlite, { schema });
    testDb.insert(schema.users).values([
      { id: 'u1', username: 'alice', passwordHash: 'x', status: 'online', createdAt: 1 },
      { id: 'u2', username: 'bob', passwordHash: 'x', status: 'online', createdAt: 1 },
    ]).run();
    testDb.insert(schema.friends).values({
      userId: 'u1',
      friendId: 'u2',
      createdAt: 1,
    }).run();
    trackedUserIds.push('u1', 'u2');
  });

  afterEach(() => {
    for (const uid of trackedUserIds) {
      connectionManager.forceDisconnectUser(uid);
    }
    trackedUserIds.length = 0;
    vi.useRealTimers();
  });

  it('clears userActivities immediately when the last socket closes so reconnecting within the 5s offline grace never resurrects ghost games', () => {
    const pcBeforeOutage = makeMockSocket();
    const pcAfterReboot = makeMockSocket();

    connectionManager.addConnection('u1', pcBeforeOutage.ws, 'desktop', 'desktop-pc-1');
    connectionManager.setUserActivities('u1', ELDEN_RING, pcBeforeOutage.ws);
    expect(connectionManager.getUserActivities('u1')).toEqual(ELDEN_RING);

    // PC disconnects (enters 5s offline grace period)
    connectionManager.removeConnection(pcBeforeOutage.ws);
    expect(connectionManager.getUserActivities('u1')).toEqual([]);

    // User reconnects 2 seconds later — BEFORE going offline!
    vi.advanceTimersByTime(2_000);
    connectionManager.addConnection('u1', pcAfterReboot.ws, 'desktop', 'desktop-pc-1');
    vi.advanceTimersByTime(10_000);

    expect(connectionManager.getUserActivities('u1')).toEqual([]);
  });

  it('immediately drops a half-open zombie Desktop socket and its ghost game when the same PC reconnects with the same deviceId', () => {
    const zombiePc = makeMockSocket();
    const rebootedPc = makeMockSocket();

    connectionManager.addConnection('u1', zombiePc.ws, 'desktop', 'desktop-pc-1');
    connectionManager.setUserActivities('u1', ELDEN_RING, zombiePc.ws);
    expect(connectionManager.getUserActivities('u1')).toEqual(ELDEN_RING);

    // Power outage: zombiePc never sent TCP FIN, so it is still registered.
    // Same PC reboots and reconnects with the same deviceId before heartbeat expires.
    const { replacedStaleActivities } = connectionManager.addConnection(
      'u1',
      rebootedPc.ws,
      'desktop',
      'desktop-pc-1',
    );

    expect(replacedStaleActivities).toBe(true);
    expect(zombiePc.terminated).toBe(true);
    expect(connectionManager.getUserActivities('u1')).toEqual([]);
    expect(connectionManager.getUserConnections('u1').size).toBe(1);
    expect(connectionManager.getUserConnections('u1').has(rebootedPc.ws)).toBe(true);
  });

  it('keeps activities intact when a different device (mobile) connects while PC is alive and answers the liveness probe', () => {
    const alivePc = makeMockSocket();
    const mobile = makeMockSocket();

    connectionManager.addConnection('u1', alivePc.ws, 'desktop', 'desktop-pc-1');
    connectionManager.setUserActivities('u1', ELDEN_RING, alivePc.ws);

    const { replacedStaleActivities } = connectionManager.addConnection('u1', mobile.ws, 'mobile', null);
    expect(replacedStaleActivities).toBe(false);

    connectionManager.probeActivitySiblings('u1', mobile.ws, 5_000);
    expect(alivePc.pingCount).toBe(1);

    // Alive PC responds with pong before 5s
    vi.advanceTimersByTime(1_000);
    connectionManager.markSocketAlive(alivePc.ws);

    vi.advanceTimersByTime(10_000);
    expect(alivePc.terminated).toBe(false);
    expect(connectionManager.getUserActivities('u1')).toEqual(ELDEN_RING);
  });

  it('evicts an unresponsive zombie socket (power loss without deviceId match) after the 5s liveness probe and broadcasts cleared activities to friends', () => {
    const zombiePc = makeMockSocket();
    const mobile = makeMockSocket();
    const friendSocket = makeMockSocket();

    connectionManager.addConnection('u2', friendSocket.ws, 'web', null);
    connectionManager.addConnection('u1', zombiePc.ws, 'desktop', null);
    connectionManager.setUserStatus('u1', 'online');
    connectionManager.setUserActivities('u1', ELDEN_RING, zombiePc.ws);

    // User opens mobile after PC lost power; zombiePc never answers ping
    connectionManager.addConnection('u1', mobile.ws, 'mobile', null);
    connectionManager.probeActivitySiblings('u1', mobile.ws, 5_000);
    expect(zombiePc.pingCount).toBe(1);

    vi.advanceTimersByTime(5_000);

    expect(zombiePc.terminated).toBe(true);
    expect(connectionManager.getUserActivities('u1')).toEqual([]);
    const friendClearEvent = friendSocket.sent.find(
      (ev) => ev.type === 'presence_update' && ev.userId === 'u1' && Array.isArray(ev.activities) && ev.activities.length === 0,
    );
    expect(friendClearEvent).toBeDefined();
  });
});
