import { describe, it, expect, beforeEach, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as schema from '../db/schema.js';
import { config } from '../config.js';
import { setWorkerId } from '../utils/snowflake.js';
import { BOT_LEASE_TTL_MS, applyBotStateReport, drainBotCommands, resetMusicSessionsForTests } from '../utils/musicState.js';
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

vi.mock('dns', () => ({
  default: { promises: { lookup: async () => [{ address: '93.184.216.34', family: 4 }] } },
}));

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

const sendToSpaceMock = vi.fn();

vi.mock('../ws/handler.js', () => ({
  connectionManager: {
    getRoom: () => ({
      participants: { size: mockRoomListenerCount },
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

const SPACE_ID = 'space-music-1';
const VOICE_CHANNEL_ID = 'voice-music-1';
const DJ_ROLE_ID = 'role-music-dj';
const now = 1_700_000_000_000;

let app: FastifyInstance;

beforeEach(async () => {
  vi.useRealTimers();
  sendToSpaceMock.mockClear();
  resetMusicSessionsForTests();
  currentUserId = 'member';
  mockRoomListenerCount = 4;
  const livekitConfig = config.livekit as { url?: string; apiKey?: string; apiSecret?: string };
  livekitConfig.url = 'wss://livekit.test';
  livekitConfig.apiKey = 'devkey';
  livekitConfig.apiSecret = 'k'.repeat(32);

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

describe('music routes — multi-bot isolation, space music listing, 409 lock & 4-level stereo', () => {
  const VOICE_CHANNEL_2_ID = 'voice-music-2';
  const HIDDEN_VOICE_CHANNEL_ID = 'voice-music-hidden';
  const CATEGORY_ID = 'cat-music-1';

  function decodeJwtPayload(jwt: string): { sub?: string; name?: string; metadata?: string } {
    const part = jwt.split('.')[1] ?? '';
    return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as {
      sub?: string;
      name?: string;
      metadata?: string;
    };
  }

  beforeEach(() => {
    testDb.insert(schema.instanceSettings).values({ id: 1, allowStereoAudio: 1, updatedAt: now }).onConflictDoNothing().run();
    testDb.insert(schema.channelCategories).values({
      id: CATEGORY_ID,
      spaceId: SPACE_ID,
      name: 'Voice Cat',
      position: 0,
      createdAt: now,
    }).run();
    testDb.insert(schema.channels).values([
      {
        id: VOICE_CHANNEL_2_ID,
        spaceId: SPACE_ID,
        name: 'Stage',
        type: 'voice',
        categoryId: CATEGORY_ID,
        position: 1,
        createdAt: now,
      },
      {
        id: HIDDEN_VOICE_CHANNEL_ID,
        spaceId: SPACE_ID,
        name: 'VIP Room',
        type: 'voice',
        position: 2,
        createdAt: now,
      },
    ]).run();
    // Hide HIDDEN_VOICE_CHANNEL_ID from @everyone (regular members)
    testDb.insert(schema.channelOverrides).values({
      channelId: HIDDEN_VOICE_CHANNEL_ID,
      targetType: 'role',
      targetId: SPACE_ID,
      allow: '0',
      deny: permissionsToString(PermissionBits.VIEW_CHANNEL),
    }).run();
  });

  async function createKey(name: string): Promise<{ id: string; secret: string }> {
    const { generateSpaceApiKey } = await import('../utils/spaceApiKeyAuth.js');
    const { secret, keyPrefix, keyHash } = generateSpaceApiKey();
    const id = `key-${name}-${Math.random().toString(36).slice(2, 8)}`;
    testDb.insert(schema.spaceApiKeys).values({
      id,
      spaceId: SPACE_ID,
      name,
      keyPrefix,
      keyHash,
      scopes: JSON.stringify(['music']),
      createdBy: 'owner',
      createdAt: now,
    }).run();
    return { id, secret };
  }

  it('allows two space API keys to operate concurrently on distinct channels with isolated LiveKit identities', async () => {
    const key1 = await createKey('BotOne');
    const key2 = await createKey('BotTwo');

    const tok1 = await app.inject({
      method: 'POST',
      url: `/api/music/bot/${VOICE_CHANNEL_ID}/livekit-token`,
      headers: { 'x-api-key': key1.secret },
      payload: { botName: 'DJ Alpha' },
    });
    expect(tok1.statusCode).toBe(200);
    const claims1 = decodeJwtPayload((tok1.json() as { token: string }).token);
    expect(claims1.sub).toBe(`bot-music-${key1.id}-${VOICE_CHANNEL_ID}:DJ Alpha`);
    expect(JSON.parse(claims1.metadata!)).toMatchObject({ bot: true, displayName: 'DJ Alpha', stereo: true });

    const tok2 = await app.inject({
      method: 'POST',
      url: `/api/music/bot/${VOICE_CHANNEL_2_ID}/livekit-token`,
      headers: { 'x-api-key': key2.secret },
      payload: { botName: 'DJ Beta' },
    });
    expect(tok2.statusCode).toBe(200);
    const claims2 = decodeJwtPayload((tok2.json() as { token: string }).token);
    expect(claims2.sub).toBe(`bot-music-${key2.id}-${VOICE_CHANNEL_2_ID}:DJ Beta`);

    // Both report connected independently
    const rep1 = await app.inject({
      method: 'POST',
      url: `/api/music/bot/${VOICE_CHANNEL_ID}/state`,
      headers: { 'x-api-key': key1.secret },
      payload: { botConnected: true, botName: 'DJ Alpha', status: 'playing' },
    });
    expect(rep1.statusCode).toBe(200);
    expect(rep1.json()).toMatchObject({
      channelId: VOICE_CHANNEL_ID,
      botConnected: true,
      botKeyId: key1.id,
      botParticipantId: `bot-music-${key1.id}-${VOICE_CHANNEL_ID}`,
    });

    const rep2 = await app.inject({
      method: 'POST',
      url: `/api/music/bot/${VOICE_CHANNEL_2_ID}/state`,
      headers: { 'x-api-key': key2.secret },
      payload: { botConnected: true, botName: 'DJ Beta', status: 'playing' },
    });
    expect(rep2.statusCode).toBe(200);
    expect(rep2.json()).toMatchObject({
      channelId: VOICE_CHANNEL_2_ID,
      botConnected: true,
      botKeyId: key2.id,
      botParticipantId: `bot-music-${key2.id}-${VOICE_CHANNEL_2_ID}`,
    });
  });

  it('rejects a second bot on the same channel with 409 bot_channel_occupied without draining commands, while idle polling never locks free channels', async () => {
    const key1 = await createKey('Alpha');
    const key2 = await createKey('Beta');

    // Key1 polls commands on empty channel 1 -> does NOT lock channel 1
    const idlePoll = await app.inject({
      method: 'GET',
      url: `/api/music/bot/${VOICE_CHANNEL_ID}/commands`,
      headers: { 'x-api-key': key1.secret },
    });
    expect(idlePoll.statusCode).toBe(200);
    expect(idlePoll.json()).toEqual({ commands: [] });

    // Key1 sends truly idle state on channel 1 -> still does NOT lock channel 1
    const idleState = await app.inject({
      method: 'POST',
      url: `/api/music/bot/${VOICE_CHANNEL_ID}/state`,
      headers: { 'x-api-key': key1.secret },
      payload: { botConnected: false, status: 'idle', currentTrack: null, queue: [] },
    });
    expect(idleState.statusCode).toBe(200);

    // Key2 can freely take channel 1
    const tok2 = await app.inject({
      method: 'POST',
      url: `/api/music/bot/${VOICE_CHANNEL_ID}/livekit-token`,
      headers: { 'x-api-key': key2.secret },
      payload: { botName: 'Beta Bot' },
    });
    expect(tok2.statusCode).toBe(200);

    // Immediate botConnected: false during pre-connect grace does NOT drop Key2's lock
    const preConnReport = await app.inject({
      method: 'POST',
      url: `/api/music/bot/${VOICE_CHANNEL_ID}/state`,
      headers: { 'x-api-key': key2.secret },
      payload: { botConnected: false },
    });
    expect(preConnReport.statusCode).toBe(200);

    // Queue a command while Key2 holds the channel
    currentUserId = 'member';
    await app.inject({
      method: 'POST',
      url: `/api/channels/${VOICE_CHANNEL_ID}/music/queue`,
      payload: { url: 'https://youtu.be/abc', title: 'Locked Song' },
    });

    // Key1 is blocked with 409 on /commands, /state, and /livekit-token, and command stays in queue
    const cmdBlocked = await app.inject({
      method: 'GET',
      url: `/api/music/bot/${VOICE_CHANNEL_ID}/commands`,
      headers: { 'x-api-key': key1.secret },
    });
    expect(cmdBlocked.statusCode).toBe(409);
    expect(cmdBlocked.json()).toMatchObject({ code: 'bot_channel_occupied', details: { botName: 'Beta Bot' } });

    const stateBlocked = await app.inject({
      method: 'POST',
      url: `/api/music/bot/${VOICE_CHANNEL_ID}/state`,
      headers: { 'x-api-key': key1.secret },
      payload: { botConnected: true },
    });
    expect(stateBlocked.statusCode).toBe(409);
    expect((stateBlocked.json() as { code: string }).code).toBe('bot_channel_occupied');

    const tokBlocked = await app.inject({
      method: 'POST',
      url: `/api/music/bot/${VOICE_CHANNEL_ID}/livekit-token`,
      headers: { 'x-api-key': key1.secret },
      payload: { botName: 'Alpha Bot' },
    });
    expect(tokBlocked.statusCode).toBe(409);

    // Key2 still receives the queued command intact
    const cmdOk = await app.inject({
      method: 'GET',
      url: `/api/music/bot/${VOICE_CHANNEL_ID}/commands`,
      headers: { 'x-api-key': key2.secret },
    });
    expect(cmdOk.statusCode).toBe(200);
    expect((cmdOk.json() as { commands: unknown[] }).commands).toHaveLength(1);
  });

  it('lists active music states for a space filtered by VIEW_CHANNEL and prunes expired leases on read', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);

    const key1 = await createKey('VisibleBot');
    const key2 = await createKey('HiddenBot');

    await app.inject({
      method: 'POST',
      url: `/api/music/bot/${VOICE_CHANNEL_ID}/state`,
      headers: { 'x-api-key': key1.secret },
      payload: { botConnected: true, botName: 'VisibleBot', status: 'playing' },
    });
    await app.inject({
      method: 'POST',
      url: `/api/music/bot/${HIDDEN_VOICE_CHANNEL_ID}/state`,
      headers: { 'x-api-key': key2.secret },
      payload: { botConnected: true, botName: 'HiddenBot', status: 'playing' },
    });

    // Non-member gets 403 not_space_member
    currentUserId = 'outsider';
    testDb.insert(schema.users).values({ id: 'outsider', username: 'outsider', passwordHash: 'x', createdAt: now }).run();
    const outsiderRes = await app.inject({ method: 'GET', url: `/api/spaces/${SPACE_ID}/music` });
    expect(outsiderRes.statusCode).toBe(403);
    expect((outsiderRes.json() as { code: string }).code).toBe('not_space_member');

    // Regular member only sees VOICE_CHANNEL_ID (not HIDDEN_VOICE_CHANNEL_ID)
    currentUserId = 'member';
    const memberRes = await app.inject({ method: 'GET', url: `/api/spaces/${SPACE_ID}/music` });
    expect(memberRes.statusCode).toBe(200);
    const memberStates = (memberRes.json() as { states: Array<{ channelId: string }> }).states;
    expect(memberStates.map((s) => s.channelId)).toEqual([VOICE_CHANNEL_ID]);

    // Owner sees both channels
    currentUserId = 'owner';
    const ownerRes = await app.inject({ method: 'GET', url: `/api/spaces/${SPACE_ID}/music` });
    expect(ownerRes.statusCode).toBe(200);
    expect((ownerRes.json() as { states: Array<{ channelId: string }> }).states.map((s) => s.channelId).sort()).toEqual([
      VOICE_CHANNEL_ID,
      HIDDEN_VOICE_CHANNEL_ID,
    ].sort());

    // Advance beyond BOT_LEASE_TTL_MS: listing prunes expired leases and emits music_state_updated
    sendToSpaceMock.mockClear();
    vi.setSystemTime(now + BOT_LEASE_TTL_MS + 1_000);
    currentUserId = 'member';
    const afterExpiry = await app.inject({ method: 'GET', url: `/api/spaces/${SPACE_ID}/music` });
    expect(afterExpiry.statusCode).toBe(200);
    expect((afterExpiry.json() as { states: unknown[] }).states).toEqual([]);
    expect(sendToSpaceMock).toHaveBeenCalledWith(
      SPACE_ID,
      expect.objectContaining({
        type: 'music_state_updated',
        state: expect.objectContaining({ channelId: VOICE_CHANNEL_ID, botConnected: false, botKeyId: null }),
      }),
    );
  });

  it('computes stereo via strict 4-level intersection and embeds stereo + maxBitrateBps in token metadata', async () => {
    const key = await createKey('StereoBot');
    const url = `/api/music/bot/${VOICE_CHANNEL_2_ID}/livekit-token`;

    const fetchTok = async () => {
      const res = await app.inject({
        method: 'POST',
        url,
        headers: { 'x-api-key': key.secret },
        payload: { botName: 'StereoBot' },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json() as { token: string; stereo: boolean; maxBitrateBps: number };
      const claims = decodeJwtPayload(body.token);
      return { body, meta: JSON.parse(claims.metadata!) as { stereo?: boolean; maxBitrateBps?: number } };
    };

    // All 4 levels allow -> stereo = true
    let out = await fetchTok();
    expect(out.body.stereo).toBe(true);
    expect(out.meta.stereo).toBe(true);
    expect(out.meta.maxBitrateBps).toBe(out.body.maxBitrateBps);

    // Instance disables stereo even though channel/category/space allow -> stereo = false
    testDb.update(schema.instanceSettings).set({ allowStereoAudio: 0 }).run();
    out = await fetchTok();
    expect(out.body.stereo).toBe(false);
    expect(out.meta.stereo).toBe(false);
    testDb.update(schema.instanceSettings).set({ allowStereoAudio: 1 }).run();

    // Space disables stereo even though channel has explicit 1 -> stereo = false
    testDb.update(schema.spaces).set({ allowStereoAudio: 0 }).run();
    testDb.update(schema.channels).set({ allowStereoAudio: 1 }).run();
    out = await fetchTok();
    expect(out.body.stereo).toBe(false);
    expect(out.meta.stereo).toBe(false);
    testDb.update(schema.spaces).set({ allowStereoAudio: null }).run();

    // Category disables stereo even though channel has explicit 1 -> stereo = false
    testDb.update(schema.channelCategories).set({ allowStereoAudio: 0 }).run();
    out = await fetchTok();
    expect(out.body.stereo).toBe(false);
    expect(out.meta.stereo).toBe(false);
    testDb.update(schema.channelCategories).set({ allowStereoAudio: null }).run();

    // Channel disables stereo -> stereo = false
    testDb.update(schema.channels).set({ allowStereoAudio: 0 }).run();
    out = await fetchTok();
    expect(out.body.stereo).toBe(false);
    expect(out.meta.stereo).toBe(false);
  });

  it('tracks played history (newest-first, deduped, capped at 50) across skip, jump, stop, bot transitions, and supports history_clear', async () => {
    currentUserId = 'dj';

    await app.inject({
      method: 'POST',
      url: `/api/channels/${VOICE_CHANNEL_ID}/music/queue`,
      payload: { url: 'https://youtu.be/h1', title: 'Track 1' },
    });
    await app.inject({
      method: 'POST',
      url: `/api/channels/${VOICE_CHANNEL_ID}/music/queue`,
      payload: { url: 'https://youtu.be/h2', title: 'Track 2' },
    });
    const q3 = await app.inject({
      method: 'POST',
      url: `/api/channels/${VOICE_CHANNEL_ID}/music/queue`,
      payload: { url: 'https://youtu.be/h3', title: 'Track 3' },
    });
    const t3Id = (q3.json() as { queue: Array<{ id: string }> }).queue[1]!.id;

    // 1. Skip moves Track 1 into history
    const afterSkip = await app.inject({
      method: 'POST',
      url: `/api/channels/${VOICE_CHANNEL_ID}/music/control`,
      payload: { action: 'skip' },
    });
    expect(afterSkip.statusCode).toBe(200);
    expect((afterSkip.json() as { history?: Array<{ title: string }> }).history?.map((t) => t.title)).toEqual(['Track 1']);

    // 2. queue_jump records Track 2 before jumping to Track 3
    const afterJump = await app.inject({
      method: 'POST',
      url: `/api/channels/${VOICE_CHANNEL_ID}/music/control`,
      payload: { action: 'queue_jump', value: t3Id },
    });
    expect(afterJump.statusCode).toBe(200);
    expect((afterJump.json() as { history?: Array<{ title: string }> }).history?.map((t) => t.title)).toEqual([
      'Track 2',
      'Track 1',
    ]);

    // 3. Natural bot transition (drain pending commands first, then applyBotStateReport) records Track 3 once and dedupes heartbeats
    drainBotCommands(VOICE_CHANNEL_ID);
    const nextBotTrack = {
      id: 'bot-next-4',
      url: 'https://youtu.be/h4',
      title: 'Track 4',
      artist: null,
      durationSec: 120,
      source: 'youtube' as const,
      requestedByUserId: 'dj',
      requestedByName: 'dj',
      addedAt: now,
    };
    const afterBot1 = applyBotStateReport(VOICE_CHANNEL_ID, {
      status: 'playing',
      currentTrack: nextBotTrack,
      queue: [],
    }, 4);
    expect(afterBot1.history?.map((t) => t.title)).toEqual(['Track 3', 'Track 2', 'Track 1']);

    // Repeated heartbeat with same currentTrack does not duplicate history
    const afterBot2 = applyBotStateReport(VOICE_CHANNEL_ID, {
      status: 'playing',
      currentTrack: nextBotTrack,
      queue: [],
    }, 4);
    expect(afterBot2.history?.map((t) => t.title)).toEqual(['Track 3', 'Track 2', 'Track 1']);

    // 4. Stop records Track 4 into history
    const afterStop = await app.inject({
      method: 'POST',
      url: `/api/channels/${VOICE_CHANNEL_ID}/music/control`,
      payload: { action: 'stop' },
    });
    expect(afterStop.statusCode).toBe(200);
    expect((afterStop.json() as { history?: Array<{ title: string }> }).history?.map((t) => t.title)).toEqual([
      'Track 4',
      'Track 3',
      'Track 2',
      'Track 1',
    ]);

    // 5. History cap at 50 entries (drain the stop command before bot heartbeats)
    drainBotCommands(VOICE_CHANNEL_ID);
    for (let i = 5; i <= 58; i++) {
      applyBotStateReport(VOICE_CHANNEL_ID, {
        status: 'playing',
        currentTrack: {
          id: `cap-${i}`,
          url: `https://youtu.be/cap-${i}`,
          title: `Cap ${i}`,
          artist: null,
          durationSec: 60,
          source: 'youtube',
          requestedByUserId: 'dj',
          requestedByName: 'dj',
          addedAt: now + i,
        },
        queue: [],
      }, 4);
    }
    const cappedState = applyBotStateReport(VOICE_CHANNEL_ID, {
      status: 'idle',
      currentTrack: null,
      queue: [],
    }, 4);
    expect(cappedState.history).toHaveLength(50);
    expect(cappedState.history?.[0]?.title).toBe('Cap 58');

    // 6. Regular member cannot clear history; DJ can clear via history_clear
    currentUserId = 'member';
    const forbiddenClear = await app.inject({
      method: 'POST',
      url: `/api/channels/${VOICE_CHANNEL_ID}/music/control`,
      payload: { action: 'history_clear' },
    });
    expect(forbiddenClear.statusCode).toBe(403);

    currentUserId = 'dj';
    const cleared = await app.inject({
      method: 'POST',
      url: `/api/channels/${VOICE_CHANNEL_ID}/music/control`,
      payload: { action: 'history_clear' },
    });
    expect(cleared.statusCode).toBe(200);
    expect((cleared.json() as { history?: unknown[] }).history).toEqual([]);
  });
});
