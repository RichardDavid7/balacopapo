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
});
