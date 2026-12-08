import { describe, it, expect, beforeEach, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { eq } from 'drizzle-orm';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as schema from '../db/schema.js';
import { setWorkerId } from '../utils/snowflake.js';
import { PermissionBits, permissionsToString } from '@backspace/shared/src/permissions.js';

setWorkerId(1);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

type TestDb = ReturnType<typeof drizzle<typeof schema>>;
let sqlite: Database.Database;
let testDb: TestDb;
let currentAuthUserId = 'owner';

vi.mock('../db/index.js', () => ({
  getDb: () => testDb,
  getRawDb: () => sqlite,
  schema,
}));

vi.mock('../utils/auth.js', () => ({
  authenticate: async (req: { userId?: string }) => {
    req.userId = currentAuthUserId;
  },
  verifyJwt: vi.fn(),
}));

interface SentEvent {
  type: string;
  code?: string;
  details?: Record<string, unknown>;
  channelId?: string;
  channel?: {
    id: string;
    slowmodeSeconds?: number;
    visibleMemberIds?: string[] | null;
    everyoneCanView?: boolean;
  };
  channels?: Array<{
    id: string;
    visibleMemberIds?: string[] | null;
    everyoneCanView?: boolean;
  }>;
  message?: { id: string; content: string | null };
}

const sendToUser = vi.fn<(userId: string, event: SentEvent) => void>();
const sendToSpace = vi.fn<(spaceId: string, event: SentEvent) => void>();
const sendToChannel = vi.fn<(spaceId: string, channelId: string, event: SentEvent) => void>();
const pushSpaceVoiceState = vi.fn<(userId: string, spaceId: string) => void>();

const SPACE_ID = 'space-1';
const ROLE_MOD_ID = 'role-mod';
const PRIVATE_CAT_ID = 'cat-private';
const PUBLIC_TEXT_ID = 'chan-public';
const PRIVATE_TEXT_ID = 'chan-private';
const VOICE_ID = 'chan-voice';
const now = 1_700_000_000_000;

import { connectionManager, buildReadyPayload } from '../ws/handler.js';

function applyMigrations(db: Database.Database): void {
  const migrationsDir = path.resolve(__dirname, '../../drizzle');
  const files = fs.readdirSync(migrationsDir).filter(f => f.endsWith('.sql')).sort();
  for (const f of files) {
    const sqlText = fs.readFileSync(path.join(migrationsDir, f), 'utf8');
    for (const stmt of sqlText.split(/-->\s*statement-breakpoint/)) {
      const clean = stmt.trim();
      if (clean) db.exec(clean);
    }
  }
}

let app: FastifyInstance;

beforeEach(async () => {
  currentAuthUserId = 'owner';
  sendToUser.mockClear();
  sendToSpace.mockClear();
  sendToChannel.mockClear();
  pushSpaceVoiceState.mockClear();

  vi.spyOn(connectionManager, 'sendToSpace').mockImplementation((spaceId, event) => sendToSpace(spaceId, event as SentEvent));
  vi.spyOn(connectionManager, 'sendToChannel').mockImplementation((spaceId, channelId, event) => sendToChannel(spaceId, channelId, event as SentEvent));
  vi.spyOn(connectionManager, 'sendToUser').mockImplementation((userId, event) => sendToUser(userId, event as SentEvent));
  vi.spyOn(connectionManager, 'pushSpaceVoiceState').mockImplementation((userId, spaceId) => pushSpaceVoiceState(userId, spaceId));
  vi.spyOn(connectionManager, 'getUserSpaceEntries').mockImplementation(() => new Map([
    ['owner', new Set([SPACE_ID])],
    ['mod', new Set([SPACE_ID])],
    ['member', new Set([SPACE_ID])],
    ['guest', new Set([SPACE_ID])],
  ]).entries());

  sqlite = new Database(':memory:');
  sqlite.pragma('foreign_keys = ON');
  applyMigrations(sqlite);
  testDb = drizzle(sqlite, { schema });

  for (const id of ['owner', 'mod', 'member', 'guest']) {
    testDb.insert(schema.users).values({
      id,
      username: id,
      passwordHash: 'x',
      createdAt: now,
    }).run();
  }

  testDb.insert(schema.spaces).values({
    id: SPACE_ID,
    name: 'Space',
    ownerId: 'owner',
    inviteCode: 'code',
    visibility: 'public',
    createdAt: now,
  }).run();

  for (const userId of ['owner', 'mod', 'member', 'guest']) {
    testDb.insert(schema.spaceMembers).values({
      spaceId: SPACE_ID,
      userId,
      joinedAt: now,
    }).run();
  }

  testDb.insert(schema.roles).values([
    {
      id: SPACE_ID,
      spaceId: SPACE_ID,
      name: '@everyone',
      position: 0,
      permissions: permissionsToString(
        PermissionBits.VIEW_CHANNEL
        | PermissionBits.SEND_MESSAGES
        | PermissionBits.READ_MESSAGE_HISTORY
        | PermissionBits.CONNECT,
      ),
      createdAt: now,
    },
    {
      id: ROLE_MOD_ID,
      spaceId: SPACE_ID,
      name: 'Moderators',
      position: 1,
      permissions: permissionsToString(PermissionBits.MANAGE_MESSAGES),
      createdAt: now,
    },
  ]).run();

  testDb.insert(schema.memberRoles).values({
    spaceId: SPACE_ID,
    userId: 'mod',
    roleId: ROLE_MOD_ID,
  }).run();

  testDb.insert(schema.channelCategories).values({
    id: PRIVATE_CAT_ID,
    spaceId: SPACE_ID,
    name: 'Private',
    position: 0,
    createdAt: now,
  }).run();

  testDb.insert(schema.categoryOverrides).values({
    categoryId: PRIVATE_CAT_ID,
    targetType: 'role',
    targetId: SPACE_ID,
    allow: '0',
    deny: permissionsToString(PermissionBits.VIEW_CHANNEL),
  }).run();

  testDb.insert(schema.channels).values([
    { id: PUBLIC_TEXT_ID, spaceId: SPACE_ID, name: 'general', type: 'text', position: 0, createdAt: now },
    { id: PRIVATE_TEXT_ID, spaceId: SPACE_ID, name: 'staff', type: 'text', position: 1, createdAt: now },
    { id: VOICE_ID, spaceId: SPACE_ID, name: 'voice', type: 'voice', position: 2, createdAt: now },
  ]).run();

  // Hide staff channel from @everyone
  testDb.insert(schema.channelOverrides).values({
    channelId: PRIVATE_TEXT_ID,
    targetType: 'role',
    targetId: SPACE_ID,
    allow: '0',
    deny: permissionsToString(PermissionBits.VIEW_CHANNEL),
  }).run();

  const { channelRoutes } = await import('./channels.js');
  const { messageRoutes } = await import('./messages.js');
  app = Fastify();
  await app.register(channelRoutes);
  await app.register(messageRoutes);
});

describe('Per-channel slowmode settings & enforcement', () => {
  it('validates slowmodeSeconds on PATCH /api/channels/:id and logs audit metadata', async () => {
    currentAuthUserId = 'owner';

    const okRes = await app.inject({
      method: 'PATCH',
      url: `/api/channels/${PUBLIC_TEXT_ID}`,
      payload: { slowmodeSeconds: 30 },
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.json().slowmodeSeconds).toBe(30);

    const audit = testDb.select().from(schema.spaceAuditLogs).where(eq(schema.spaceAuditLogs.spaceId, SPACE_ID)).all();
    expect(audit.length).toBeGreaterThan(0);
    const meta = JSON.parse(audit[0]!.metadata ?? '{}');
    expect(meta.before?.slowmodeSeconds).toBe(0);
    expect(meta.after?.slowmodeSeconds).toBe(30);

    // Reject on voice channel
    const voiceRes = await app.inject({
      method: 'PATCH',
      url: `/api/channels/${VOICE_ID}`,
      payload: { slowmodeSeconds: 10 },
    });
    expect(voiceRes.statusCode).toBe(400);
    expect(voiceRes.json().code).toBe('validation_failed');

    // Reject negative, float, and > 21600
    for (const bad of [-1, 1.5, 21601]) {
      const badRes = await app.inject({
        method: 'PATCH',
        url: `/api/channels/${PUBLIC_TEXT_ID}`,
        payload: { slowmodeSeconds: bad },
      });
      expect(badRes.statusCode).toBe(400);
      expect(badRes.json().code).toBe('validation_failed');
    }
  });

  it('enforces slowmode on REST message creation and allows moderator/owner bypass', async () => {
    testDb.update(schema.channels).set({ slowmodeSeconds: 60 }).where(eq(schema.channels.id, PUBLIC_TEXT_ID)).run();

    // Regular member: 1st succeeds, 2nd returns 429 slowmode_active + Retry-After
    currentAuthUserId = 'member';
    const first = await app.inject({
      method: 'POST',
      url: `/api/channels/${PUBLIC_TEXT_ID}/messages`,
      payload: { content: 'first' },
    });
    expect(first.statusCode).toBe(201);

    const second = await app.inject({
      method: 'POST',
      url: `/api/channels/${PUBLIC_TEXT_ID}/messages`,
      payload: { content: 'second' },
    });
    expect(second.statusCode).toBe(429);
    expect(second.json().code).toBe('slowmode_active');
    expect(second.json().details?.seconds).toBeGreaterThan(0);
    expect(Number(second.headers['retry-after'])).toBeGreaterThan(0);

    // checkChannelSlowmode allows again after cooldown elapses
    const { checkChannelSlowmode } = await import('../utils/slowmode.js');
    const afterWindow = checkChannelSlowmode('member', SPACE_ID, PUBLIC_TEXT_ID, Date.now() + 61_000);
    expect(afterWindow.allowed).toBe(true);

    // Moderator with MANAGE_MESSAGES bypasses slowmode
    currentAuthUserId = 'mod';
    const mod1 = await app.inject({
      method: 'POST',
      url: `/api/channels/${PUBLIC_TEXT_ID}/messages`,
      payload: { content: 'mod 1' },
    });
    const mod2 = await app.inject({
      method: 'POST',
      url: `/api/channels/${PUBLIC_TEXT_ID}/messages`,
      payload: { content: 'mod 2' },
    });
    expect(mod1.statusCode).toBe(201);
    expect(mod2.statusCode).toBe(201);

    // Space owner bypasses slowmode
    currentAuthUserId = 'owner';
    const owner1 = await app.inject({
      method: 'POST',
      url: `/api/channels/${PUBLIC_TEXT_ID}/messages`,
      payload: { content: 'owner 1' },
    });
    const owner2 = await app.inject({
      method: 'POST',
      url: `/api/channels/${PUBLIC_TEXT_ID}/messages`,
      payload: { content: 'owner 2' },
    });
    expect(owner1.statusCode).toBe(201);
    expect(owner2.statusCode).toBe(201);
  });

  it('enforces slowmode on WebSocket message_create and allows moderator bypass', async () => {
    testDb.update(schema.channels).set({ slowmodeSeconds: 45 }).where(eq(schema.channels.id, PUBLIC_TEXT_ID)).run();
    const { handleClientEvent } = await import('../ws/events.js');
    const fakeWs = {} as never;

    handleClientEvent({ type: 'message_create', channelId: PUBLIC_TEXT_ID, content: 'ws 1' }, 'member', 'member', fakeWs, false);
    expect(sendToChannel).toHaveBeenCalledTimes(1);

    handleClientEvent({ type: 'message_create', channelId: PUBLIC_TEXT_ID, content: 'ws 2' }, 'member', 'member', fakeWs, false);
    expect(sendToChannel).toHaveBeenCalledTimes(1);
    const errCall = sendToUser.mock.calls.find(([uid, evt]) => uid === 'member' && evt.type === 'error');
    expect(errCall?.[1].code).toBe('slowmode_active');
    expect((errCall?.[1].details?.seconds as number)).toBeGreaterThan(0);

    // Moderator bypasses over WS
    handleClientEvent({ type: 'message_create', channelId: PUBLIC_TEXT_ID, content: 'mod ws 1' }, 'mod', 'mod', fakeWs, false);
    handleClientEvent({ type: 'message_create', channelId: PUBLIC_TEXT_ID, content: 'mod ws 2' }, 'mod', 'mod', fakeWs, false);
    expect(sendToChannel).toHaveBeenCalledTimes(3);
  });
});

describe('Channel-sensitive visibleMemberIds & everyoneCanView', () => {
  it('computes visibility for public, private, role-override, and member-override channels', async () => {
    currentAuthUserId = 'owner';

    // Initially: public channel -> visibleMemberIds: null, everyoneCanView: true;
    // private channel -> only owner, everyoneCanView: false
    const listRes = await app.inject({
      method: 'GET',
      url: `/api/spaces/${SPACE_ID}/channels`,
    });
    expect(listRes.statusCode).toBe(200);
    const channels = listRes.json() as Array<{ id: string; visibleMemberIds: string[] | null; everyoneCanView: boolean }>;
    const pub = channels.find((c) => c.id === PUBLIC_TEXT_ID)!;
    const priv = channels.find((c) => c.id === PRIVATE_TEXT_ID)!;
    expect(pub.visibleMemberIds).toBeNull();
    expect(pub.everyoneCanView).toBe(true);
    expect(priv.visibleMemberIds).toEqual(['owner']);
    expect(priv.everyoneCanView).toBe(false);

    // Grant VIEW_CHANNEL to mod role via override -> broadcastChannelVisibility sends updated visibleMemberIds
    const roleOverrideRes = await app.inject({
      method: 'PUT',
      url: `/api/channels/${PRIVATE_TEXT_ID}/overrides`,
      payload: {
        targetType: 'role',
        targetId: ROLE_MOD_ID,
        allow: permissionsToString(PermissionBits.VIEW_CHANNEL),
        deny: '0',
      },
    });
    expect(roleOverrideRes.statusCode).toBe(200);

    const modUpdate = sendToUser.mock.calls.find(
      ([uid, evt]) => uid === 'mod' && evt.type === 'channel_updated' && evt.channel?.id === PRIVATE_TEXT_ID,
    );
    expect(modUpdate).toBeDefined();
    expect(modUpdate?.[1].channel?.everyoneCanView).toBe(false);
    expect(new Set(modUpdate?.[1].channel?.visibleMemberIds ?? [])).toEqual(new Set(['owner', 'mod']));

    // Grant VIEW_CHANNEL to guest via member override
    sendToUser.mockClear();
    const memberOverrideRes = await app.inject({
      method: 'PUT',
      url: `/api/channels/${PRIVATE_TEXT_ID}/overrides`,
      payload: {
        targetType: 'member',
        targetId: 'guest',
        allow: permissionsToString(PermissionBits.VIEW_CHANNEL),
        deny: '0',
      },
    });
    expect(memberOverrideRes.statusCode).toBe(200);

    const guestUpdate = sendToUser.mock.calls.find(
      ([uid, evt]) => uid === 'guest' && evt.type === 'channel_updated' && evt.channel?.id === PRIVATE_TEXT_ID,
    );
    expect(guestUpdate).toBeDefined();
    expect(new Set(guestUpdate?.[1].channel?.visibleMemberIds ?? [])).toEqual(new Set(['owner', 'mod', 'guest']));

    // Regular member still gets channel_deleted (never sees visibleMemberIds of a channel they cannot view)
    const memberEvt = sendToUser.mock.calls.find(
      ([uid, evt]) => uid === 'member' && evt.type === 'channel_deleted' && evt.channelId === PRIVATE_TEXT_ID,
    );
    expect(memberEvt).toBeDefined();

    // buildReadyPayload also includes visibleMemberIds, everyoneCanView, and slowmodeSeconds
    const ready = buildReadyPayload('mod');
    const readySpace = ready.spaces.find((s) => s.id === SPACE_ID)!;
    const readyPriv = readySpace.channels.find((c) => c.id === PRIVATE_TEXT_ID)!;
    expect(readyPriv.everyoneCanView).toBe(false);
    expect(new Set(readyPriv.visibleMemberIds ?? [])).toEqual(new Set(['owner', 'mod', 'guest']));
    expect(readyPriv.slowmodeSeconds).toBe(0);
  });

  it('updates visibleMemberIds when moving a channel into a private category via channel-layout', async () => {
    currentAuthUserId = 'owner';
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/spaces/${SPACE_ID}/channel-layout`,
      payload: {
        channels: [
          { id: PUBLIC_TEXT_ID, position: 0, categoryId: PRIVATE_CAT_ID },
        ],
        categories: [
          { id: PRIVATE_CAT_ID, position: 0 },
        ],
      },
    });
    expect(res.statusCode).toBe(200);

    const ownerLayout = sendToUser.mock.calls.find(
      ([uid, evt]) => uid === 'owner' && evt.type === 'channel_layout_updated',
    );
    expect(ownerLayout).toBeDefined();
    const moved = ownerLayout?.[1].channels?.find((c) => c.id === PUBLIC_TEXT_ID);
    expect(moved?.everyoneCanView).toBe(false);
    expect(moved?.visibleMemberIds).toEqual(['owner']);
  });
});
