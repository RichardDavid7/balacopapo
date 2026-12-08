import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { eq } from 'drizzle-orm';
import type { WebSocket } from 'ws';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as schema from '../db/schema.js';
import type { PollSummary, ServerEvent } from '@backspace/shared';
import {
  PermissionBits,
  DEFAULT_EVERYONE_PERMISSIONS,
  permissionsToString,
} from '@backspace/shared/src/permissions.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

type TestDb = ReturnType<typeof drizzle<typeof schema>>;
let sqlite: Database.Database;
let testDb: TestDb;
let currentUserId = 'alice';

vi.mock('../db/index.js', () => ({
  getDb: () => testDb,
  getRawDb: () => sqlite,
  schema,
}));

vi.mock('../utils/auth.js', () => ({
  authenticate: async (req: { userId?: string }) => {
    req.userId = currentUserId;
  },
  verifyJwt: vi.fn(),
}));

function applyMigrations(db: Database.Database): void {
  const migrationsDir = path.resolve(__dirname, '../../drizzle');
  const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) {
    const sqlText = fs.readFileSync(path.join(migrationsDir, f), 'utf8');
    const statements = sqlText.split(/-->\s*statement-breakpoint/);
    for (const stmt of statements) {
      const clean = stmt.trim();
      if (clean) db.exec(clean);
    }
  }
}

const NOW = 1_700_000_000_000;
const SPACE = 'space-polls';
const CHAN = 'chan-polls';
const DM_CHAN = 'dm-polls';

function seedUser(id: string): void {
  testDb.insert(schema.users).values({
    id,
    username: id,
    displayName: id.toUpperCase(),
    passwordHash: 'x',
    status: 'online',
    isAdmin: 0,
    isDeleted: 0,
    discoverable: 1,
    homeInstance: null,
    homeUserId: null,
    createdAt: NOW,
  }).run();
}

function seedSpace(ownerId: string, memberIds: string[], slowmodeSeconds = 0): void {
  testDb.insert(schema.spaces).values({
    id: SPACE,
    name: 'Polls Space',
    ownerId,
    inviteCode: 'inv-polls',
    visibility: 'private',
    createdAt: NOW,
  }).run();

  testDb.insert(schema.roles).values({
    id: SPACE,
    spaceId: SPACE,
    name: '@everyone',
    permissions: permissionsToString(DEFAULT_EVERYONE_PERMISSIONS | PermissionBits.CREATE_POLLS),
    createdAt: NOW,
  }).run();

  for (const uid of memberIds) {
    testDb.insert(schema.spaceMembers).values({
      spaceId: SPACE,
      userId: uid,
      joinedAt: NOW,
    }).run();
  }

  testDb.insert(schema.channels).values({
    id: CHAN,
    spaceId: SPACE,
    name: 'general',
    type: 'text',
    position: 0,
    slowmodeSeconds,
    createdAt: NOW,
  }).run();
}

function createFakeWs(sent: ServerEvent[]): WebSocket {
  return {
    readyState: 1,
    send: (raw: string) => {
      sent.push(JSON.parse(raw) as ServerEvent);
    },
    close: () => {},
  } as unknown as WebSocket;
}

describe('pollRoutes', () => {
  let app: FastifyInstance;
  let connectionManager: typeof import('../ws/handler.js').connectionManager;

  beforeAll(async () => {
    const mod = await import('./polls.js');
    const wsMod = await import('../ws/handler.js');
    connectionManager = wsMod.connectionManager;

    app = Fastify();
    await app.register(mod.pollRoutes);
    await app.ready();
  });

  beforeEach(() => {
    sqlite = new Database(':memory:');
    sqlite.pragma('foreign_keys = ON');
    applyMigrations(sqlite);
    testDb = drizzle(sqlite, { schema });

    seedUser('owner');
    seedUser('alice');
    seedUser('bob');
    seedUser('charlie');
    seedSpace('owner', ['owner', 'alice', 'bob', 'charlie']);
    currentUserId = 'alice';
  });

  it('supports 15d (360h), 1m (720h), and up to 8760h durations', async () => {
    const before = Date.now();
    const res15d = await app.inject({
      method: 'POST',
      url: '/api/polls',
      payload: {
        channelId: CHAN,
        question: '15 day poll?',
        options: ['Yes', 'No'],
        durationHours: 360,
      },
    });
    expect(res15d.statusCode).toBe(201);
    const poll15d = res15d.json<PollSummary>();
    expect(poll15d.closesAt).toBeGreaterThanOrEqual(before + 360 * 3600 * 1000 - 1000);
    expect(poll15d.closesAt).toBeLessThanOrEqual(Date.now() + 360 * 3600 * 1000 + 1000);

    const res1m = await app.inject({
      method: 'POST',
      url: '/api/polls',
      payload: {
        channelId: CHAN,
        question: '1 month poll?',
        options: ['A', 'B'],
        durationHours: 720,
      },
    });
    expect(res1m.statusCode).toBe(201);
    const poll1m = res1m.json<PollSummary>();
    expect(poll1m.closesAt).toBeGreaterThanOrEqual(before + 720 * 3600 * 1000 - 1000);

    const res1y = await app.inject({
      method: 'POST',
      url: '/api/polls',
      payload: {
        channelId: CHAN,
        question: 'Long poll?',
        options: ['A', 'B'],
        durationHours: 99999,
      },
    });
    expect(res1y.statusCode).toBe(201);
    const poll1y = res1y.json<PollSummary>();
    expect(poll1y.closesAt).toBeLessThanOrEqual(Date.now() + 8760 * 3600 * 1000 + 1000);
    expect(poll1y.closesAt).toBeGreaterThanOrEqual(before + 8760 * 3600 * 1000 - 1000);
  });

  it('masks vote counts/voters when hideResultsUntilClosed is true and reveals on close or expiry', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/polls',
      payload: {
        channelId: CHAN,
        question: 'Blind vote?',
        options: ['Alpha', 'Beta'],
        hideResultsUntilClosed: true,
        maxSelections: 1,
      },
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json<PollSummary>();
    expect(created.hideResultsUntilClosed).toBe(true);
    expect(created.resultsHidden).toBe(true);
    expect(typeof created.revision).toBe('number');

    const [optA, optB] = created.options;

    // Alice votes Alpha
    currentUserId = 'alice';
    const voteA = await app.inject({
      method: 'POST',
      url: `/api/polls/${created.id}/vote`,
      payload: { optionIds: [optA!.id] },
    });
    expect(voteA.statusCode).toBe(200);
    const summaryA = voteA.json<PollSummary>();
    expect(summaryA.resultsHidden).toBe(true);
    expect(summaryA.totalVoters).toBe(1);
    expect(summaryA.totalVotes).toBe(0);
    expect(summaryA.myOptionIds).toEqual([optA!.id]);
    expect(summaryA.options.every((o) => o.voteCount === 0 && o.voters.length === 0)).toBe(true);

    // Bob votes Beta
    currentUserId = 'bob';
    const voteB = await app.inject({
      method: 'POST',
      url: `/api/polls/${created.id}/vote`,
      payload: { optionIds: [optB!.id] },
    });
    expect(voteB.statusCode).toBe(200);
    const summaryB = voteB.json<PollSummary>();
    expect(summaryB.resultsHidden).toBe(true);
    expect(summaryB.totalVoters).toBe(2);
    expect(summaryB.totalVotes).toBe(0);
    expect(summaryB.myOptionIds).toEqual([optB!.id]);
    expect(summaryB.options.every((o) => o.voteCount === 0 && o.voters.length === 0)).toBe(true);

    // Creator (Alice) closes the poll -> results are revealed!
    currentUserId = 'alice';
    const closeRes = await app.inject({
      method: 'POST',
      url: `/api/polls/${created.id}/close`,
    });
    expect(closeRes.statusCode).toBe(200);
    const closed = closeRes.json<PollSummary>();
    expect(closed.isClosed).toBe(true);
    expect(closed.resultsHidden).toBe(false);
    expect(closed.totalVoters).toBe(2);
    expect(closed.totalVotes).toBe(2);
    expect(closed.options[0]!.voteCount).toBe(1);
    expect(closed.options[0]!.voters.map((v) => v.id)).toEqual(['alice']);
    expect(closed.options[1]!.voteCount).toBe(1);
    expect(closed.options[1]!.voters.map((v) => v.id)).toEqual(['bob']);

    // Test natural expiry reveal (closesAt <= Date.now())
    const expRes = await app.inject({
      method: 'POST',
      url: '/api/polls',
      payload: {
        channelId: CHAN,
        question: 'Expiring blind?',
        options: ['One', 'Two'],
        hideResultsUntilClosed: true,
        durationHours: 1,
      },
    });
    const expPoll = expRes.json<PollSummary>();
    await app.inject({
      method: 'POST',
      url: `/api/polls/${expPoll.id}/vote`,
      payload: { optionIds: [expPoll.options[0]!.id] },
    });
    // Force closesAt into the past
    testDb
      .update(schema.polls)
      .set({ closesAt: Date.now() - 1000 })
      .where(eq(schema.polls.id, expPoll.id))
      .run();

    const getExp = await app.inject({
      method: 'GET',
      url: `/api/polls/${expPoll.id}`,
    });
    expect(getExp.statusCode).toBe(200);
    const revealed = getExp.json<PollSummary>();
    expect(revealed.isClosed).toBe(true);
    expect(revealed.resultsHidden).toBe(false);
    expect(revealed.totalVotes).toBe(1);
    expect(revealed.options[0]!.voteCount).toBe(1);
  });

  it('handles concurrent votes from the same user inside a transaction without UNIQUE errors', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/polls',
      payload: {
        channelId: CHAN,
        question: 'Multi choice?',
        options: ['A', 'B', 'C'],
        maxSelections: 3,
      },
    });
    const poll = createRes.json<PollSummary>();
    const [optA, optB, optC] = poll.options;

    currentUserId = 'alice';
    const responses = await Promise.all([
      app.inject({ method: 'POST', url: `/api/polls/${poll.id}/vote`, payload: { optionIds: [optA!.id] } }),
      app.inject({ method: 'POST', url: `/api/polls/${poll.id}/vote`, payload: { optionIds: [optA!.id, optB!.id] } }),
      app.inject({ method: 'POST', url: `/api/polls/${poll.id}/vote`, payload: { optionIds: [optA!.id, optB!.id, optC!.id] } }),
    ]);

    for (const r of responses) {
      expect(r.statusCode).toBe(200);
    }

    const revs = responses.map((r) => r.json<PollSummary>().revision ?? 0);
    expect(new Set(revs).size).toBe(3);
  });

  it('broadcasts poll_updated with individualized myOptionIds per Space member and DM member', async () => {
    const aliceSent: ServerEvent[] = [];
    const bobSent: ServerEvent[] = [];
    const charlieSent: ServerEvent[] = [];

    const wsAlice = createFakeWs(aliceSent);
    const wsBob = createFakeWs(bobSent);
    const wsCharlie = createFakeWs(charlieSent);

    connectionManager.addConnection('alice', wsAlice);
    connectionManager.addConnection('bob', wsBob);
    connectionManager.addConnection('charlie', wsCharlie);
    connectionManager.setUserSpaces('alice', [SPACE]);
    connectionManager.setUserSpaces('bob', [SPACE]);
    connectionManager.setUserSpaces('charlie', [SPACE]);

    try {
      const createRes = await app.inject({
        method: 'POST',
        url: '/api/polls',
        payload: {
          channelId: CHAN,
          question: 'Space WS poll?',
          options: ['Red', 'Blue'],
          maxSelections: 1,
        },
      });
      const poll = createRes.json<PollSummary>();
      const [red, blue] = poll.options;

      // Alice votes Red
      currentUserId = 'alice';
      await app.inject({
        method: 'POST',
        url: `/api/polls/${poll.id}/vote`,
        payload: { optionIds: [red!.id] },
      });

      aliceSent.length = 0;
      bobSent.length = 0;
      charlieSent.length = 0;

      // Bob votes Blue -> Alice MUST keep [red.id], Bob gets [blue.id], Charlie gets []
      currentUserId = 'bob';
      await app.inject({
        method: 'POST',
        url: `/api/polls/${poll.id}/vote`,
        payload: { optionIds: [blue!.id] },
      });

      const aliceEvt = aliceSent.find((e) => e.type === 'poll_updated');
      const bobEvt = bobSent.find((e) => e.type === 'poll_updated');
      const charlieEvt = charlieSent.find((e) => e.type === 'poll_updated');

      expect(aliceEvt && aliceEvt.type === 'poll_updated' ? aliceEvt.poll.myOptionIds : null).toEqual([red!.id]);
      expect(bobEvt && bobEvt.type === 'poll_updated' ? bobEvt.poll.myOptionIds : null).toEqual([blue!.id]);
      expect(charlieEvt && charlieEvt.type === 'poll_updated' ? charlieEvt.poll.myOptionIds : null).toEqual([]);

      // DM poll broadcast
      testDb.insert(schema.dmChannels).values({ id: DM_CHAN, createdAt: NOW }).run();
      testDb.insert(schema.dmMembers).values([
        { dmChannelId: DM_CHAN, userId: 'alice', closed: 0, closedChangedAt: 0 },
        { dmChannelId: DM_CHAN, userId: 'bob', closed: 0, closedChangedAt: 0 },
      ]).run();

      currentUserId = 'alice';
      const dmCreate = await app.inject({
        method: 'POST',
        url: '/api/polls',
        payload: {
          channelId: DM_CHAN,
          question: 'DM poll?',
          options: ['Tea', 'Coffee'],
          maxSelections: 1,
        },
      });
      const dmPoll = dmCreate.json<PollSummary>();
      const [tea, coffee] = dmPoll.options;

      await app.inject({
        method: 'POST',
        url: `/api/polls/${dmPoll.id}/vote`,
        payload: { optionIds: [tea!.id] },
      });

      aliceSent.length = 0;
      bobSent.length = 0;
      charlieSent.length = 0;

      currentUserId = 'bob';
      await app.inject({
        method: 'POST',
        url: `/api/polls/${dmPoll.id}/vote`,
        payload: { optionIds: [coffee!.id] },
      });

      const dmAliceEvt = aliceSent.find((e) => e.type === 'poll_updated');
      const dmBobEvt = bobSent.find((e) => e.type === 'poll_updated');
      expect(dmAliceEvt && dmAliceEvt.type === 'poll_updated' ? dmAliceEvt.poll.myOptionIds : null).toEqual([tea!.id]);
      expect(dmBobEvt && dmBobEvt.type === 'poll_updated' ? dmBobEvt.poll.myOptionIds : null).toEqual([coffee!.id]);
      expect(charlieSent.length).toBe(0);
    } finally {
      connectionManager.forceDisconnectUser('alice');
      connectionManager.forceDisconnectUser('bob');
      connectionManager.forceDisconnectUser('charlie');
    }
  });

  it('enforces channel slowmode on POST /api/polls for regular members and lets moderators bypass', async () => {
    testDb
      .update(schema.channels)
      .set({ slowmodeSeconds: 30 })
      .where(eq(schema.channels.id, CHAN))
      .run();

    // Seed a recent message by alice
    testDb.insert(schema.messages).values({
      id: '1000001',
      channelId: CHAN,
      userId: 'alice',
      content: 'hello',
      type: 'user',
      createdAt: Date.now() - 5000,
    }).run();

    currentUserId = 'alice';
    const blocked = await app.inject({
      method: 'POST',
      url: '/api/polls',
      payload: {
        channelId: CHAN,
        question: 'Too fast?',
        options: ['Yes', 'No'],
      },
    });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().code).toBe('slowmode_active');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);

    // Owner also sent a recent message, but bypasses slowmode
    testDb.insert(schema.messages).values({
      id: '1000002',
      channelId: CHAN,
      userId: 'owner',
      content: 'mod msg',
      type: 'user',
      createdAt: Date.now() - 1000,
    }).run();

    currentUserId = 'owner';
    const allowed = await app.inject({
      method: 'POST',
      url: '/api/polls',
      payload: {
        channelId: CHAN,
        question: 'Mod poll?',
        options: ['Yes', 'No'],
      },
    });
    expect(allowed.statusCode).toBe(201);
  });
});
