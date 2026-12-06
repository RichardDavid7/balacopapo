import { describe, it, expect, beforeEach, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as schema from '../db/schema.js';
import { setWorkerId } from '../utils/snowflake.js';
import { resetMusicSessionsForTests } from '../utils/musicState.js';
import {
  DEFAULT_EVERYONE_PERMISSIONS,
  PermissionBits,
  permissionsToString,
} from '@backspace/shared/src/permissions.js';

setWorkerId(1);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, '../../drizzle');

type TestDb = ReturnType<typeof drizzle<typeof schema>>;
let sqlite: Database.Database;
let testDb: TestDb;
let currentUserId = 'member';
let mockRoomListenerCount = 4;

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
      participants: { size: mockRoomListenerCount },
    }),
    sendToSpace: vi.fn(),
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

const SPACE_ID = 'space-music-1';
const VOICE_CHANNEL_ID = 'voice-music-1';
const DJ_ROLE_ID = 'role-music-dj';
const now = 1_700_000_000_000;

let app: FastifyInstance;

beforeEach(async () => {
  resetMusicSessionsForTests();
  currentUserId = 'member';
  mockRoomListenerCount = 4;

  sqlite = new Database(':memory:');
  sqlite.pragma('foreign_keys = ON');
  applyMigrations(sqlite);
  testDb = drizzle(sqlite, { schema });

  for (const id of ['owner', 'member', 'member2', 'dj']) {
    testDb.insert(schema.users).values({ id, username: id, passwordHash: 'x', createdAt: now }).run();
  }
  testDb
    .insert(schema.users)
    .values({ id: 'admin', username: 'admin', passwordHash: 'x', isAdmin: 1, createdAt: now })
    .run();

  testDb
    .insert(schema.spaces)
    .values({
      id: SPACE_ID,
      name: 'Music Group',
      ownerId: 'owner',
      inviteCode: 'music1',
      visibility: 'public',
      createdAt: now,
    })
    .run();

  for (const userId of ['owner', 'member', 'member2', 'dj']) {
    testDb.insert(schema.spaceMembers).values({ spaceId: SPACE_ID, userId, joinedAt: now }).run();
  }

  testDb
    .insert(schema.roles)
    .values([
      {
        id: SPACE_ID,
        spaceId: SPACE_ID,
        name: '@everyone',
        permissions: permissionsToString(DEFAULT_EVERYONE_PERMISSIONS),
        position: 0,
        createdAt: now,
      },
      {
        id: DJ_ROLE_ID,
        spaceId: SPACE_ID,
        name: 'DJ',
        permissions: permissionsToString(PermissionBits.MANAGE_MUSIC),
        position: 1,
        createdAt: now,
      },
    ])
    .run();

  testDb
    .insert(schema.memberRoles)
    .values({ spaceId: SPACE_ID, userId: 'dj', roleId: DJ_ROLE_ID })
    .run();

  testDb
    .insert(schema.channels)
    .values({
      id: VOICE_CHANNEL_ID,
      spaceId: SPACE_ID,
      name: 'Lounge',
      type: 'voice',
      position: 0,
      createdAt: now,
    })
    .run();

  const { musicRoutes } = await import('./music.js');
  app = Fastify();
  await app.register(musicRoutes);
  await app.ready();
});

describe('music routes — normal voting commands vs bypass controls', () => {
  it('allows admins and MANAGE_MUSIC users to cast normal votes without bypassing when threshold > 1', async () => {
    currentUserId = 'member';
    const add1 = await app.inject({
      method: 'POST',
      url: `/api/channels/${VOICE_CHANNEL_ID}/music/queue`,
      payload: { url: 'https://youtu.be/song-one', title: 'Song One' },
    });
    expect(add1.statusCode).toBe(200);

    const add2 = await app.inject({
      method: 'POST',
      url: `/api/channels/${VOICE_CHANNEL_ID}/music/queue`,
      payload: { url: 'https://youtu.be/song-two', title: 'Song Two' },
    });
    expect(add2.statusCode).toBe(200);

    // 4 listeners, 50% threshold => 2 votes needed.
    // Admin casts a normal vote (no bypass) => should NOT immediately skip.
    currentUserId = 'admin';
    const vote1 = await app.inject({
      method: 'POST',
      url: `/api/channels/${VOICE_CHANNEL_ID}/music/vote`,
      payload: { action: 'skip' },
    });
    expect(vote1.statusCode).toBe(200);
    const body1 = vote1.json() as { triggered: boolean; requiredVotes: number; state: { currentTrack: { title: string } | null; skipVotes: string[] } };
    expect(body1.triggered).toBe(false);
    expect(body1.requiredVotes).toBe(2);
    expect(body1.state.skipVotes).toEqual(['admin']);
    expect(body1.state.currentTrack?.title).toBe('Song One');

    // Second vote from a regular member reaches threshold => advances to Song Two.
    currentUserId = 'member';
    const vote2 = await app.inject({
      method: 'POST',
      url: `/api/channels/${VOICE_CHANNEL_ID}/music/vote`,
      payload: { action: 'skip' },
    });
    expect(vote2.statusCode).toBe(200);
    const body2 = vote2.json() as { triggered: boolean; state: { currentTrack: { title: string } | null; skipVotes: string[] } };
    expect(body2.triggered).toBe(true);
    expect(body2.state.currentTrack?.title).toBe('Song Two');
    expect(body2.state.skipVotes).toEqual([]);
  });

  it('allows normal members to remove their own queued track, blocks removing others or direct bypass controls, and allows DJ/admin bypass', async () => {
    currentUserId = 'member';
    await app.inject({
      method: 'POST',
      url: `/api/channels/${VOICE_CHANNEL_ID}/music/queue`,
      payload: { url: 'https://youtu.be/playing', title: 'Playing Track' },
    });

    const ownQueuedRes = await app.inject({
      method: 'POST',
      url: `/api/channels/${VOICE_CHANNEL_ID}/music/queue`,
      payload: { url: 'https://youtu.be/own', title: 'Own Track' },
    });
    const ownTrackId = (ownQueuedRes.json() as { queue: Array<{ id: string }> }).queue[0]!.id;

    currentUserId = 'member2';
    const otherQueuedRes = await app.inject({
      method: 'POST',
      url: `/api/channels/${VOICE_CHANNEL_ID}/music/queue`,
      payload: { url: 'https://youtu.be/other', title: 'Other Track' },
    });
    const otherTrackId = (otherQueuedRes.json() as { queue: Array<{ id: string }> }).queue[1]!.id;

    // Regular member cannot bypass skip/pause/volume
    currentUserId = 'member';
    const forbiddenSkip = await app.inject({
      method: 'POST',
      url: `/api/channels/${VOICE_CHANNEL_ID}/music/control`,
      payload: { action: 'skip' },
    });
    expect(forbiddenSkip.statusCode).toBe(403);

    // Regular member cannot remove another user's queued track
    const forbiddenRemove = await app.inject({
      method: 'POST',
      url: `/api/channels/${VOICE_CHANNEL_ID}/music/control`,
      payload: { action: 'queue_remove', value: otherTrackId },
    });
    expect(forbiddenRemove.statusCode).toBe(403);

    // Regular member CAN remove their own queued track
    const ownRemove = await app.inject({
      method: 'POST',
      url: `/api/channels/${VOICE_CHANNEL_ID}/music/control`,
      payload: { action: 'queue_remove', value: ownTrackId },
    });
    expect(ownRemove.statusCode).toBe(200);
    expect((ownRemove.json() as { queue: Array<{ id: string }> }).queue.map((t) => t.id)).toEqual([otherTrackId]);

    // User with MANAGE_MUSIC CAN bypass skip and remove any track
    currentUserId = 'dj';
    const djSkip = await app.inject({
      method: 'POST',
      url: `/api/channels/${VOICE_CHANNEL_ID}/music/control`,
      payload: { action: 'skip' },
    });
    expect(djSkip.statusCode).toBe(200);
    expect((djSkip.json() as { currentTrack: { title: string } | null }).currentTrack?.title).toBe('Other Track');
  });

  it('supports plain-text search queries (ytsearch1:), validates unsafe inputs, and restricts playNext to managers', async () => {
    // Plain-text search query becomes ytsearch1:... with youtube source
    currentUserId = 'member';
    const searchRes = await app.inject({
      method: 'POST',
      url: `/api/channels/${VOICE_CHANNEL_ID}/music/queue`,
      payload: { url: 'Daft Punk Get Lucky' },
    });
    expect(searchRes.statusCode).toBe(200);
    const firstState = searchRes.json() as { currentTrack: { url: string; title: string; source: string } | null };
    expect(firstState.currentTrack).toMatchObject({
      url: 'ytsearch1:Daft Punk Get Lucky',
      title: 'Daft Punk Get Lucky',
      source: 'youtube',
    });

    // Regular member queues track 2
    await app.inject({
      method: 'POST',
      url: `/api/channels/${VOICE_CHANNEL_ID}/music/queue`,
      payload: { url: 'https://youtu.be/second', title: 'Second' },
    });

    // Regular member passing playNext: true is accepted, but playNext is NOT applied (appended to end)
    const memberPlayNext = await app.inject({
      method: 'POST',
      url: `/api/channels/${VOICE_CHANNEL_ID}/music/queue`,
      payload: { url: 'lofi chill beats', playNext: true },
    });
    expect(memberPlayNext.statusCode).toBe(200);
    expect((memberPlayNext.json() as { queue: Array<{ title: string }> }).queue.map((t) => t.title)).toEqual([
      'Second',
      'lofi chill beats',
    ]);

    // DJ (MANAGE_MUSIC) passing playNext: true inserts at index 0
    currentUserId = 'dj';
    const djPlayNext = await app.inject({
      method: 'POST',
      url: `/api/channels/${VOICE_CHANNEL_ID}/music/queue`,
      payload: { url: 'synthwave night drive', title: 'Synthwave', playNext: true },
    });
    expect(djPlayNext.statusCode).toBe(200);
    const djState = djPlayNext.json() as { queue: Array<{ title: string; url: string; source: string }> };
    expect(djState.queue.map((t) => t.title)).toEqual(['Synthwave', 'Second', 'lofi chill beats']);
    expect(djState.queue[0]).toMatchObject({
      url: 'ytsearch1:synthwave night drive',
      title: 'Synthwave',
      source: 'youtube',
    });

    // Boundary: 185-char query is allowed, 186-char query is rejected
    const ok185 = await app.inject({
      method: 'POST',
      url: `/api/channels/${VOICE_CHANNEL_ID}/music/queue`,
      payload: { url: 'a'.repeat(185) },
    });
    expect(ok185.statusCode).toBe(200);

    const invalidInputs = [
      '',
      '   ',
      '--exec=id',
      '/etc/passwd',
      '\\\\fileserver\\share\\song.mp3',
      'C:\\Users\\song.mp3',
      'file:///etc/passwd',
      'ftp://example.com/song.mp3',
      'javascript:alert(1)',
      'song\n--exec',
      'song\x7fname',
      'a'.repeat(186),
      'http://127.0.0.1/stream.mp3',
      'http://localhost:8080/stream.mp3',
      'http://[::1]/stream.mp3',
      'http://192.168.1.50/stream.mp3',
      'https://nas.local/stream.mp3',
    ];
    for (const badUrl of invalidInputs) {
      const res = await app.inject({
        method: 'POST',
        url: `/api/channels/${VOICE_CHANNEL_ID}/music/queue`,
        payload: { url: badUrl },
      });
      expect(res.statusCode, `expected 400 for ${JSON.stringify(badUrl)}`).toBe(400);
    }
  });

  it('supports play_next voting via /music/vote and requires non-empty trackId', async () => {
    currentUserId = 'member';
    await app.inject({
      method: 'POST',
      url: `/api/channels/${VOICE_CHANNEL_ID}/music/queue`,
      payload: { url: 'https://youtu.be/now', title: 'Now' },
    });
    await app.inject({
      method: 'POST',
      url: `/api/channels/${VOICE_CHANNEL_ID}/music/queue`,
      payload: { url: 'https://youtu.be/q0', title: 'Up Next' },
    });
    const q1Res = await app.inject({
      method: 'POST',
      url: `/api/channels/${VOICE_CHANNEL_ID}/music/queue`,
      payload: { url: 'https://youtu.be/q1', title: 'Candidate' },
    });
    const candidateId = (q1Res.json() as { queue: Array<{ id: string }> }).queue[1]!.id;

    // Missing trackId returns 400
    const missingTrack = await app.inject({
      method: 'POST',
      url: `/api/channels/${VOICE_CHANNEL_ID}/music/vote`,
      payload: { action: 'play_next' },
    });
    expect(missingTrack.statusCode).toBe(400);

    const blankTrack = await app.inject({
      method: 'POST',
      url: `/api/channels/${VOICE_CHANNEL_ID}/music/vote`,
      payload: { action: 'play_next', trackId: '   ' },
    });
    expect(blankTrack.statusCode).toBe(400);

    // 4 listeners, 50% threshold => 2 votes needed. Admin casts normal vote (no bypass).
    currentUserId = 'admin';
    const v1 = await app.inject({
      method: 'POST',
      url: `/api/channels/${VOICE_CHANNEL_ID}/music/vote`,
      payload: { action: 'play_next', trackId: candidateId },
    });
    expect(v1.statusCode).toBe(200);
    const v1Body = v1.json() as {
      triggered: boolean;
      requiredVotes: number;
      state: { queue: Array<{ id: string }>; playNextVotes?: Record<string, string[]> };
    };
    expect(v1Body.triggered).toBe(false);
    expect(v1Body.requiredVotes).toBe(2);
    expect(v1Body.state.playNextVotes?.[candidateId]).toEqual(['admin']);

    // Second vote from regular member promotes Candidate to index 0
    currentUserId = 'member';
    const v2 = await app.inject({
      method: 'POST',
      url: `/api/channels/${VOICE_CHANNEL_ID}/music/vote`,
      payload: { action: 'play_next', trackId: candidateId },
    });
    expect(v2.statusCode).toBe(200);
    const v2Body = v2.json() as {
      triggered: boolean;
      state: { queue: Array<{ id: string; title: string }>; playNextVotes?: Record<string, string[]> };
    };
    expect(v2Body.triggered).toBe(true);
    expect(v2Body.state.queue[0]?.id).toBe(candidateId);
    expect(v2Body.state.playNextVotes).toEqual({});
  });

  it('guards queue_play_next, queue_jump, queue_shuffle, queue_move, and queue_clear behind MANAGE_MUSIC / MANAGE_SPACE', async () => {
    currentUserId = 'member';
    await app.inject({
      method: 'POST',
      url: `/api/channels/${VOICE_CHANNEL_ID}/music/queue`,
      payload: { url: 'https://youtu.be/t0', title: 'T0' },
    });
    await app.inject({
      method: 'POST',
      url: `/api/channels/${VOICE_CHANNEL_ID}/music/queue`,
      payload: { url: 'https://youtu.be/t1', title: 'T1' },
    });
    await app.inject({
      method: 'POST',
      url: `/api/channels/${VOICE_CHANNEL_ID}/music/queue`,
      payload: { url: 'https://youtu.be/t2', title: 'T2' },
    });
    const lastRes = await app.inject({
      method: 'POST',
      url: `/api/channels/${VOICE_CHANNEL_ID}/music/queue`,
      payload: { url: 'https://youtu.be/t3', title: 'T3' },
    });
    const [t1, t2, t3] = (lastRes.json() as { queue: Array<{ id: string }> }).queue;

    // Regular member is forbidden from all queue management bypass actions
    for (const payload of [
      { action: 'queue_play_next', value: t3!.id },
      { action: 'queue_jump', value: t2!.id },
      { action: 'queue_shuffle' },
      { action: 'queue_move', value: `${t3!.id}:0` },
      { action: 'queue_clear' },
    ]) {
      const res = await app.inject({
        method: 'POST',
        url: `/api/channels/${VOICE_CHANNEL_ID}/music/control`,
        payload,
      });
      expect(res.statusCode, `expected 403 for ${payload.action}`).toBe(403);
    }

    // Invalid action returns 400
    const badAction = await app.inject({
      method: 'POST',
      url: `/api/channels/${VOICE_CHANNEL_ID}/music/control`,
      payload: { action: 'not_a_real_action' },
    });
    expect(badAction.statusCode).toBe(400);

    // DJ (MANAGE_MUSIC) can bypass play next, shuffle, and jump
    currentUserId = 'dj';
    const playNextRes = await app.inject({
      method: 'POST',
      url: `/api/channels/${VOICE_CHANNEL_ID}/music/control`,
      payload: { action: 'queue_play_next', value: t3!.id },
    });
    expect(playNextRes.statusCode).toBe(200);
    expect((playNextRes.json() as { queue: Array<{ id: string }> }).queue.map((t) => t.id)).toEqual([
      t3!.id,
      t1!.id,
      t2!.id,
    ]);

    const shuffleRes = await app.inject({
      method: 'POST',
      url: `/api/channels/${VOICE_CHANNEL_ID}/music/control`,
      payload: { action: 'queue_shuffle' },
    });
    expect(shuffleRes.statusCode).toBe(200);
    expect([...(shuffleRes.json() as { queue: Array<{ id: string }> }).queue.map((t) => t.id)].sort()).toEqual(
      [t1!.id, t2!.id, t3!.id].sort(),
    );

    // Owner (MANAGE_SPACE) can bypass queue_jump
    currentUserId = 'owner';
    const jumpRes = await app.inject({
      method: 'POST',
      url: `/api/channels/${VOICE_CHANNEL_ID}/music/control`,
      payload: { action: 'queue_jump', value: t2!.id },
    });
    expect(jumpRes.statusCode).toBe(200);
    const jumped = jumpRes.json() as { currentTrack: { id: string } | null; queue: Array<{ id: string }> };
    expect(jumped.currentTrack?.id).toBe(t2!.id);
    expect(jumped.queue.some((t) => t.id === t2!.id)).toBe(false);
  });
});
