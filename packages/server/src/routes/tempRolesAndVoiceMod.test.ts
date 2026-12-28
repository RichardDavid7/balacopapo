import Database from 'better-sqlite3';
import { and, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import Fastify, { type FastifyInstance } from 'fastify';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as schema from '../db/schema.js';
import { computePermissions, PermissionBits } from '../utils/permissions.js';
import { getHierarchyStanding } from '../utils/roleHierarchy.js';
import { setWorkerId } from '../utils/snowflake.js';

setWorkerId(1);

let sqlite: Database.Database;
let testDb: ReturnType<typeof drizzle<typeof schema>>;
let app: FastifyInstance;
let currentUserId = 'owner';

const sendToSpace = vi.fn();
const sendToChannel = vi.fn();
const announceSpaceAccessChange = vi.fn();
const setSpaceMuted = vi.fn();
const setSpaceDeafened = vi.fn();
const getUserRoom = vi.fn();
const checkVoicePermissions = vi.fn();

vi.mock('../db/index.js', () => ({ getDb: () => testDb, getRawDb: () => sqlite, schema }));
vi.mock('../utils/auth.js', () => ({
  authenticate: async (req: { userId?: string }) => {
    req.userId = currentUserId;
  },
}));
vi.mock('../ws/handler.js', () => ({
  connectionManager: {
    sendToSpace: (...args: unknown[]) => sendToSpace(...args),
    sendToChannel: (...args: unknown[]) => sendToChannel(...args),
    announceSpaceAccessChange: (...args: unknown[]) => announceSpaceAccessChange(...args),
    setSpaceMuted: (...args: unknown[]) => setSpaceMuted(...args),
    setSpaceDeafened: (...args: unknown[]) => setSpaceDeafened(...args),
    getUserRoom: (...args: unknown[]) => getUserRoom(...args),
  },
}));
vi.mock('../ws/events.js', () => ({
  checkVoicePermissions: (...args: unknown[]) => checkVoicePermissions(...args),
}));

beforeEach(async () => {
  sqlite = new Database(':memory:');
  sqlite.pragma('foreign_keys = ON');
  const migrationsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../drizzle');
  for (const file of fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort()) {
    sqlite.exec(fs.readFileSync(path.join(migrationsDir, file), 'utf8'));
  }
  testDb = drizzle(sqlite, { schema });
  currentUserId = 'owner';
  vi.clearAllMocks();
  getUserRoom.mockReturnValue(undefined);

  for (const id of ['owner', 'mod', 'voice-mod', 'member', 'senior']) {
    testDb.insert(schema.users).values({ id, username: id, displayName: id, passwordHash: 'x', createdAt: 1 }).run();
  }
  testDb.insert(schema.spaces).values({ id: 'space', name: 'Space', ownerId: 'owner', createdAt: 1 }).run();
  for (const userId of ['owner', 'mod', 'voice-mod', 'member', 'senior']) {
    testDb.insert(schema.spaceMembers).values({ spaceId: 'space', userId, joinedAt: 1 }).run();
  }

  testDb.insert(schema.channels).values({
    id: 'ch-general',
    spaceId: 'space',
    name: 'general',
    type: 'text',
    position: 0,
    slowmodeSeconds: 10,
    createdAt: 1,
  }).run();

  testDb.insert(schema.roles).values([
    {
      id: 'space',
      spaceId: 'space',
      name: '@everyone',
      permissions: (PermissionBits.VIEW_CHANNEL | PermissionBits.SEND_MESSAGES).toString(),
      position: 0,
      createdAt: 1,
    },
    {
      id: 'vip-role',
      spaceId: 'space',
      name: 'VIP',
      permissions: (PermissionBits.MANAGE_MESSAGES).toString(),
      position: 1,
      createdAt: 1,
    },
    {
      id: 'helper-role',
      spaceId: 'space',
      name: 'Helper',
      permissions: (PermissionBits.SEND_MESSAGES).toString(),
      position: 2,
      createdAt: 1,
    },
    {
      id: 'mod-role',
      spaceId: 'space',
      name: 'Moderator',
      permissions: (PermissionBits.MANAGE_ROLES | PermissionBits.MANAGE_MESSAGES | PermissionBits.SEND_MESSAGES).toString(),
      position: 3,
      createdAt: 1,
    },
    {
      id: 'voice-mod-role',
      spaceId: 'space',
      name: 'VoiceMod',
      permissions: (PermissionBits.MUTE_MEMBERS | PermissionBits.DEAFEN_MEMBERS).toString(),
      position: 3,
      createdAt: 1,
    },
    {
      id: 'senior-role',
      spaceId: 'space',
      name: 'Senior',
      permissions: (PermissionBits.MANAGE_ROLES | PermissionBits.MUTE_MEMBERS | PermissionBits.DEAFEN_MEMBERS).toString(),
      position: 4,
      createdAt: 1,
    },
  ]).run();

  testDb.insert(schema.memberRoles).values([
    { spaceId: 'space', userId: 'mod', roleId: 'mod-role' },
    { spaceId: 'space', userId: 'voice-mod', roleId: 'voice-mod-role' },
    { spaceId: 'space', userId: 'senior', roleId: 'senior-role' },
  ]).run();

  const { spaceRoutes } = await import('./spaces.js');
  app = Fastify();
  await app.register(spaceRoutes);
});

afterEach(async () => {
  await app.close();
  sqlite.close();
});

const patchMember = (payload: object, userId = 'member') =>
  app.inject({ method: 'PATCH', url: `/api/spaces/space/members/${userId}`, payload });

describe('temporary roles and auto-expiry sweeper', () => {
  it('assigns temporary roles with roleIds + roleExpirations, preserves kept expirations, and clears with null', async () => {
    const exp1 = Date.now() + 60 * 60_000;
    const exp2 = Date.now() + 2 * 60 * 60_000;

    // Assign VIP temporarily
    const res1 = await patchMember({ roleIds: ['vip-role'], roleExpirations: { 'vip-role': exp1 } });
    expect(res1.statusCode).toBe(200);
    expect(res1.json().roleExpirations).toEqual({ 'vip-role': exp1 });
    expect(res1.json().roles.map((r: { id: string }) => r.id)).toEqual(['vip-role']);

    // Add Helper temporarily while keeping VIP without mentioning VIP in roleExpirations
    const res2 = await patchMember({
      roleIds: ['vip-role', 'helper-role'],
      roleExpirations: { 'helper-role': exp2 },
    });
    expect(res2.statusCode).toBe(200);
    expect(res2.json().roleExpirations).toEqual({ 'vip-role': exp1, 'helper-role': exp2 });

    // Clear VIP expiration using roleExpirations alone (no roleIds)
    const res3 = await patchMember({ roleExpirations: { 'vip-role': null } });
    expect(res3.statusCode).toBe(200);
    expect(res3.json().roles.map((r: { id: string }) => r.id).sort()).toEqual(['helper-role', 'vip-role']);
    expect(res3.json().roleExpirations).toEqual({ 'helper-role': exp2 });

    // Verify audit log recorded member_roles_update
    const logs = testDb.select().from(schema.spaceAuditLogs)
      .where(and(eq(schema.spaceAuditLogs.spaceId, 'space'), eq(schema.spaceAuditLogs.action, 'member_roles_update')))
      .all();
    expect(logs.length).toBeGreaterThanOrEqual(3);
  });

  it('rejects invalid roleExpirations timestamps and shapes', async () => {
    const past = Date.now() - 10_000;
    const tooFar = Date.now() + 400 * 86_400_000;

    expect((await patchMember({ roleExpirations: { 'vip-role': past } })).statusCode).toBe(400);
    expect((await patchMember({ roleExpirations: { 'vip-role': tooFar } })).statusCode).toBe(400);
    expect((await patchMember({ roleExpirations: { 'vip-role': Date.now() + 1000.5 } })).statusCode).toBe(400);
    expect((await patchMember({ roleExpirations: [] as unknown as Record<string, number> })).statusCode).toBe(400);
    expect((await patchMember({})).statusCode).toBe(400);
  });

  it('enforces hierarchy when modifying expiration of a role at or above actor rank', async () => {
    // Owner gives member senior-role (position 4)
    const future = Date.now() + 3600_000;
    expect((await patchMember({ roleIds: ['senior-role'], roleExpirations: { 'senior-role': future } })).statusCode).toBe(200);

    // Mod (position 3) cannot modify expiration on member's senior-role (position 4)
    currentUserId = 'mod';
    const refused = await patchMember({ roleExpirations: { 'senior-role': null } });
    expect(refused.statusCode).toBe(403);
    expect(refused.json().code).toBe('role_hierarchy');
  });

  it('hides expired roles in computePermissions, getHierarchyStanding, GET /spaces/:id, and GET /spaces/:id/members', async () => {
    const expiredAt = Date.now() - 5_000;
    testDb.insert(schema.memberRoles).values({
      spaceId: 'space',
      userId: 'member',
      roleId: 'vip-role',
      expiresAt: expiredAt,
    }).run();

    // computePermissions ignores expired VIP role (MANAGE_MESSAGES)
    const perms = computePermissions('member', 'space');
    expect((perms & PermissionBits.MANAGE_MESSAGES) === 0n).toBe(true);

    // getHierarchyStanding ignores expired VIP role (position 1 -> topPosition stays 0)
    const standing = getHierarchyStanding('space', 'member');
    expect(standing.topPosition).toBe(0);

    // GET /api/spaces/:id hides expired role AND attaches slowmodeSeconds + visibility metadata
    const spaceRes = await app.inject('/api/spaces/space');
    expect(spaceRes.statusCode).toBe(200);
    const spaceBody = spaceRes.json();
    const memberInDetail = spaceBody.members.find((m: { userId: string }) => m.userId === 'member');
    expect(memberInDetail.roles).toEqual([]);
    expect(memberInDetail.roleExpirations).toBeUndefined();
    const generalCh = spaceBody.channels.find((c: { id: string }) => c.id === 'ch-general');
    expect(generalCh.slowmodeSeconds).toBe(10);
    expect(generalCh.everyoneCanView).toBe(true);
    expect(generalCh.visibleMemberIds).toBeNull();

    // GET /api/spaces/:id/members hides expired role
    const membersRes = await app.inject('/api/spaces/space/members');
    expect(membersRes.statusCode).toBe(200);
    const memberInList = membersRes.json().find((m: { userId: string }) => m.userId === 'member');
    expect(memberInList.roles).toEqual([]);
    expect(memberInList.roleExpirations).toBeUndefined();
  });

  it('sweepExpiredMemberRoles removes expired rows, logs audit, broadcasts member_updated, and announces access change', async () => {
    const { sweepExpiredMemberRoles } = await import('../utils/tempRoleSweeper.js');
    const now = Date.now();
    testDb.insert(schema.memberRoles).values([
      { spaceId: 'space', userId: 'member', roleId: 'vip-role', expiresAt: now - 1000 },
      { spaceId: 'space', userId: 'member', roleId: 'helper-role', expiresAt: now + 60_000 },
    ]).run();

    const removed = sweepExpiredMemberRoles(now);
    expect(removed).toBe(1);

    // Expired row deleted, active row preserved
    const remaining = testDb.select().from(schema.memberRoles)
      .where(and(eq(schema.memberRoles.spaceId, 'space'), eq(schema.memberRoles.userId, 'member')))
      .all();
    expect(remaining.map(r => r.roleId)).toEqual(['helper-role']);

    // Audit log recorded
    const auditRows = testDb.select().from(schema.spaceAuditLogs)
      .where(and(eq(schema.spaceAuditLogs.spaceId, 'space'), eq(schema.spaceAuditLogs.action, 'member_temp_role_expired')))
      .all();
    expect(auditRows.length).toBe(1);
    expect(auditRows[0]!.targetId).toBe('member');

    // Broadcast + access change + voice permissions recheck
    expect(sendToSpace).toHaveBeenCalledWith('space', expect.objectContaining({
      type: 'member_updated',
      spaceId: 'space',
      member: expect.objectContaining({
        userId: 'member',
        roleExpirations: { 'helper-role': now + 60_000 },
      }),
    }));
    expect(announceSpaceAccessChange).toHaveBeenCalledWith('space', ['member']);
    expect(checkVoicePermissions).toHaveBeenCalledWith('space');

    // Second sweep is a no-op
    expect(sweepExpiredMemberRoles(now)).toBe(0);
  });
});

describe('space mute & space deafen via PATCH /api/spaces/:id/members/:uid', () => {
  it('persists offline space mute & deafen, broadcasts WS events, and surfaces on GET endpoints', async () => {
    currentUserId = 'voice-mod';
    const res = await patchMember({ spaceMuted: true, spaceDeafened: true });
    expect(res.statusCode).toBe(200);
    expect(res.json().spaceMuted).toBe(true);
    expect(res.json().spaceDeafened).toBe(true);

    // Persisted in voice_restrictions
    const rows = testDb.select().from(schema.voiceRestrictions)
      .where(and(eq(schema.voiceRestrictions.spaceId, 'space'), eq(schema.voiceRestrictions.userId, 'member')))
      .all();
    expect(rows.map(r => r.restrictionType).sort()).toEqual(['deafen', 'mute']);

    // In-memory state + WS broadcasts
    expect(setSpaceMuted).toHaveBeenCalledWith('space', 'member', true);
    expect(setSpaceDeafened).toHaveBeenCalledWith('space', 'member', true);
    expect(sendToSpace).toHaveBeenCalledWith('space', {
      type: 'voice_space_muted',
      userId: 'member',
      channelId: '',
      spaceId: 'space',
      muted: true,
    });
    expect(sendToSpace).toHaveBeenCalledWith('space', {
      type: 'voice_space_deafened',
      userId: 'member',
      channelId: '',
      spaceId: 'space',
      deafened: true,
    });

    // GET /api/spaces/:id and /members reflect voice restrictions
    const detail = (await app.inject('/api/spaces/space')).json();
    expect(detail.members.find((m: { userId: string }) => m.userId === 'member')).toMatchObject({
      spaceMuted: true,
      spaceDeafened: true,
    });
    const list = (await app.inject('/api/spaces/space/members')).json();
    expect(list.find((m: { userId: string }) => m.userId === 'member')).toMatchObject({
      spaceMuted: true,
      spaceDeafened: true,
    });

    // Online unmute includes active roomId in channel-scoped broadcast and deletes restriction row
    getUserRoom.mockReturnValue({ roomId: 'vc-1', room: { roomType: 'space', metadata: { spaceId: 'space' } } });
    const unmuteRes = await patchMember({ spaceMuted: false });
    expect(unmuteRes.statusCode).toBe(200);
    expect(unmuteRes.json().spaceMuted).toBe(false);
    expect(unmuteRes.json().spaceDeafened).toBe(true);
    expect(sendToChannel).toHaveBeenCalledWith('space', 'vc-1', {
      type: 'voice_space_muted',
      userId: 'member',
      channelId: 'vc-1',
      spaceId: 'space',
      muted: false,
    });
  });

  it('enforces MUTE_MEMBERS/DEAFEN_MEMBERS permissions, cannot_target_self, space_owner_only, and role_hierarchy', async () => {
    // Member lacks MUTE_MEMBERS / DEAFEN_MEMBERS
    currentUserId = 'member';
    expect((await patchMember({ spaceMuted: true }, 'mod')).statusCode).toBe(403);
    expect((await patchMember({ spaceDeafened: true }, 'mod')).statusCode).toBe(403);

    // Voice mod cannot target self
    currentUserId = 'voice-mod';
    const selfRes = await patchMember({ spaceMuted: true }, 'voice-mod');
    expect(selfRes.statusCode).toBe(400);
    expect(selfRes.json().code).toBe('cannot_target_self');

    // Voice mod cannot target owner
    const ownerRes = await patchMember({ spaceMuted: true }, 'owner');
    expect(ownerRes.statusCode).toBe(403);
    expect(ownerRes.json().code).toBe('space_owner_only');

    // Voice mod (pos 3) cannot target senior (pos 4)
    const hierarchyRes = await patchMember({ spaceDeafened: true }, 'senior');
    expect(hierarchyRes.statusCode).toBe(403);
    expect(hierarchyRes.json().code).toBe('role_hierarchy');
  });
});
