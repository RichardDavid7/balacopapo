import { describe, it, expect, beforeEach, vi } from 'vitest';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as schema from '../db/schema.js';
import {
  PermissionBits,
  ALL_PERMISSIONS,
  DEFAULT_EVERYONE_PERMISSIONS,
  permissionsToString,
} from '@backspace/shared/src/permissions.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

type TestDb = ReturnType<typeof drizzle<typeof schema>>;
let sqlite: Database.Database;
let testDb: TestDb;

vi.mock('../db/index.js', () => ({
  getDb: () => testDb,
  getRawDb: () => sqlite,
  schema,
}));

function applyMigrations(db: Database.Database): void {
  const migrationsDir = path.resolve(__dirname, '../../drizzle');
  const files = fs.readdirSync(migrationsDir).filter(f => f.endsWith('.sql')).sort();
  for (const f of files) {
    const sqlText = fs.readFileSync(path.join(migrationsDir, f), 'utf8');
    const statements = sqlText.split(/-->\s*statement-breakpoint/);
    for (const stmt of statements) {
      const clean = stmt.trim();
      if (clean) db.exec(clean);
    }
  }
}

const OWNER_ID = 'owner-1';
const MEMBER_ID = 'member-1';
const OUTSIDER_ID = 'outsider-1';
const ADMIN_ID = 'admin-1';
const SPACE_ID = 'space-1';
const now = 1_700_000_000_000;

function seed(): void {
  for (const [id, isAdmin] of [
    [OWNER_ID, 0],
    [MEMBER_ID, 0],
    [OUTSIDER_ID, 0],
    [ADMIN_ID, 1],
  ] as const) {
    testDb.insert(schema.users).values({
      id,
      username: id,
      passwordHash: 'x',
      isAdmin,
      createdAt: now,
    }).run();
  }

  testDb.insert(schema.spaces).values({
    id: SPACE_ID,
    name: 'Test Space',
    ownerId: OWNER_ID,
    inviteCode: 'code-1',
    visibility: 'request',
    createdAt: now,
  }).run();

  // @everyone role (id === spaceId) carries the default member permissions.
  testDb.insert(schema.roles).values({
    id: SPACE_ID,
    spaceId: SPACE_ID,
    name: '@everyone',
    permissions: permissionsToString(DEFAULT_EVERYONE_PERMISSIONS),
    createdAt: now,
  }).run();

  // Owner and one ordinary member are enrolled; OUTSIDER and ADMIN are not.
  testDb.insert(schema.spaceMembers).values({ spaceId: SPACE_ID, userId: OWNER_ID, joinedAt: now }).run();
  testDb.insert(schema.spaceMembers).values({ spaceId: SPACE_ID, userId: MEMBER_ID, joinedAt: now }).run();
}

beforeEach(() => {
  sqlite = new Database(':memory:');
  sqlite.pragma('foreign_keys = ON');
  applyMigrations(sqlite);
  testDb = drizzle(sqlite, { schema });
  seed();
});

describe('computePermissions', () => {
  it('returns 0n for a user who is not a member of the space', async () => {
    const { computePermissions } = await import('./permissions.js');
    expect(computePermissions(OUTSIDER_ID, SPACE_ID)).toBe(0n);
  });

  it('does not grant CREATE_INVITE to a non-member via @everyone', async () => {
    const { hasPermission } = await import('./permissions.js');
    expect(hasPermission(OUTSIDER_ID, SPACE_ID, PermissionBits.CREATE_INVITE)).toBe(false);
  });

  it('does not grant read access to a non-member via @everyone', async () => {
    const { hasPermission } = await import('./permissions.js');
    const read = PermissionBits.VIEW_CHANNEL | PermissionBits.READ_MESSAGE_HISTORY;
    expect(hasPermission(OUTSIDER_ID, SPACE_ID, read)).toBe(false);
  });

  it('grants @everyone permissions to an enrolled member', async () => {
    const { computePermissions } = await import('./permissions.js');
    const perms = computePermissions(MEMBER_ID, SPACE_ID);
    expect(perms).toBe(DEFAULT_EVERYONE_PERMISSIONS);
    expect(perms & PermissionBits.CREATE_INVITE).toBe(PermissionBits.CREATE_INVITE);
  });

  it('grants ALL_PERMISSIONS to the space owner', async () => {
    const { computePermissions } = await import('./permissions.js');
    expect(computePermissions(OWNER_ID, SPACE_ID)).toBe(ALL_PERMISSIONS);
  });

  it('grants ALL_PERMISSIONS to an instance admin even when not a member', async () => {
    const { computePermissions } = await import('./permissions.js');
    expect(computePermissions(ADMIN_ID, SPACE_ID)).toBe(ALL_PERMISSIONS);
  });

  it('ignores expired temporary member_roles rows in computePermissions, batch permissions, and hierarchy standing', async () => {
    const {
      computePermissions,
      computeChannelPermissionsBatch,
      isActiveMemberRoleRow,
    } = await import('./permissions.js');
    const { getHierarchyStanding } = await import('./roleHierarchy.js');

    const nowMs = Date.now();
    expect(isActiveMemberRoleRow({ expiresAt: null }, nowMs)).toBe(true);
    expect(isActiveMemberRoleRow({ expiresAt: undefined }, nowMs)).toBe(true);
    expect(isActiveMemberRoleRow({ expiresAt: nowMs + 60_000 }, nowMs)).toBe(true);
    expect(isActiveMemberRoleRow({ expiresAt: nowMs }, nowMs)).toBe(false);
    expect(isActiveMemberRoleRow({ expiresAt: nowMs - 1_000 }, nowMs)).toBe(false);

    const MOD_ROLE_ID = 'role-mod';
    const VIP_ROLE_ID = 'role-vip';
    const CH_ID = 'chan-1';

    testDb.insert(schema.channels).values({
      id: CH_ID,
      spaceId: SPACE_ID,
      name: 'general',
      type: 'text',
      position: 0,
      createdAt: now,
    }).run();

    testDb.insert(schema.roles).values([
      {
        id: VIP_ROLE_ID,
        spaceId: SPACE_ID,
        name: 'VIP',
        position: 5,
        permissions: permissionsToString(PermissionBits.MANAGE_MESSAGES),
        createdAt: now,
      },
      {
        id: MOD_ROLE_ID,
        spaceId: SPACE_ID,
        name: 'TempMod',
        position: 10,
        permissions: permissionsToString(PermissionBits.KICK_MEMBERS),
        createdAt: now,
      },
    ]).run();

    // Active VIP role + expired TempMod role
    testDb.insert(schema.memberRoles).values([
      { spaceId: SPACE_ID, userId: MEMBER_ID, roleId: VIP_ROLE_ID, expiresAt: nowMs + 3_600_000 },
      { spaceId: SPACE_ID, userId: MEMBER_ID, roleId: MOD_ROLE_ID, expiresAt: nowMs - 60_000 },
    ]).run();

    const perms = computePermissions(MEMBER_ID, SPACE_ID, CH_ID);
    expect((perms & PermissionBits.MANAGE_MESSAGES) !== 0n).toBe(true);
    expect((perms & PermissionBits.KICK_MEMBERS) !== 0n).toBe(false);

    const batch = computeChannelPermissionsBatch([OWNER_ID, MEMBER_ID], SPACE_ID, CH_ID);
    expect((batch.get(MEMBER_ID)! & PermissionBits.MANAGE_MESSAGES) !== 0n).toBe(true);
    expect((batch.get(MEMBER_ID)! & PermissionBits.KICK_MEMBERS) !== 0n).toBe(false);

    const standing = getHierarchyStanding(SPACE_ID, MEMBER_ID);
    expect(standing.topPosition).toBe(5);
  });
});

describe('computeSpaceChannelVisibility', () => {
  it('computes open, restricted, private, temp-role, and interleaved category/channel visibility identically to hasPermission', async () => {
    const { computeSpaceChannelVisibility, hasPermission } = await import('./permissions.js');

    const nowMs = Date.now();
    const MEMBER_2_ID = 'member-2';
    const MEMBER_3_ID = 'member-3';
    testDb.insert(schema.users).values([
      { id: MEMBER_2_ID, username: MEMBER_2_ID, passwordHash: 'x', isAdmin: 0, createdAt: now },
      { id: MEMBER_3_ID, username: MEMBER_3_ID, passwordHash: 'x', isAdmin: 0, createdAt: now },
    ]).run();
    testDb.insert(schema.spaceMembers).values([
      { spaceId: SPACE_ID, userId: MEMBER_2_ID, joinedAt: now },
      { spaceId: SPACE_ID, userId: MEMBER_3_ID, joinedAt: now },
    ]).run();

    const ROLE_VIP = 'role-vip';
    const ROLE_ADMIN = 'role-admin';
    testDb.insert(schema.roles).values([
      { id: ROLE_VIP, spaceId: SPACE_ID, name: 'VIP', position: 2, permissions: '0', createdAt: now },
      { id: ROLE_ADMIN, spaceId: SPACE_ID, name: 'AdminRole', position: 3, permissions: permissionsToString(PermissionBits.ADMINISTRATOR), createdAt: now },
    ]).run();

    // MEMBER_ID has expired VIP role; MEMBER_2_ID has active VIP role; MEMBER_3_ID has AdminRole
    testDb.insert(schema.memberRoles).values([
      { spaceId: SPACE_ID, userId: MEMBER_ID, roleId: ROLE_VIP, expiresAt: nowMs - 10_000 },
      { spaceId: SPACE_ID, userId: MEMBER_2_ID, roleId: ROLE_VIP, expiresAt: nowMs + 60_000 },
      { spaceId: SPACE_ID, userId: MEMBER_3_ID, roleId: ROLE_ADMIN, expiresAt: null },
    ]).run();

    const CAT_PRIVATE = 'cat-private';
    testDb.insert(schema.channelCategories).values({
      id: CAT_PRIVATE,
      spaceId: SPACE_ID,
      name: 'Private Cat',
      position: 0,
      createdAt: now,
    }).run();
    testDb.insert(schema.categoryOverrides).values({
      categoryId: CAT_PRIVATE,
      targetType: 'role',
      targetId: SPACE_ID,
      allow: '0',
      deny: permissionsToString(PermissionBits.VIEW_CHANNEL),
    }).run();

    const CH_OPEN = 'ch-open';
    const CH_ONE_DENIED = 'ch-one-denied';
    const CH_PRIVATE_VIP = 'ch-private-vip';
    const CH_CAT_RESTORED = 'ch-cat-restored';

    testDb.insert(schema.channels).values([
      { id: CH_OPEN, spaceId: SPACE_ID, name: 'open', type: 'text', position: 0, categoryId: null, createdAt: now },
      { id: CH_ONE_DENIED, spaceId: SPACE_ID, name: 'one-denied', type: 'text', position: 1, categoryId: null, createdAt: now },
      { id: CH_PRIVATE_VIP, spaceId: SPACE_ID, name: 'private-vip', type: 'text', position: 2, categoryId: CAT_PRIVATE, createdAt: now },
      { id: CH_CAT_RESTORED, spaceId: SPACE_ID, name: 'cat-restored', type: 'text', position: 3, categoryId: CAT_PRIVATE, createdAt: now },
    ]).run();

    testDb.insert(schema.channelOverrides).values([
      // Deny MEMBER_ID explicitly on CH_ONE_DENIED
      { channelId: CH_ONE_DENIED, targetType: 'member', targetId: MEMBER_ID, allow: '0', deny: permissionsToString(PermissionBits.VIEW_CHANNEL) },
      // Allow ROLE_VIP on CH_PRIVATE_VIP
      { channelId: CH_PRIVATE_VIP, targetType: 'role', targetId: ROLE_VIP, allow: permissionsToString(PermissionBits.VIEW_CHANNEL), deny: '0' },
      // Restore @everyone on CH_CAT_RESTORED
      { channelId: CH_CAT_RESTORED, targetType: 'role', targetId: SPACE_ID, allow: permissionsToString(PermissionBits.VIEW_CHANNEL), deny: '0' },
    ]).run();

    const vis = computeSpaceChannelVisibility(SPACE_ID);
    expect(vis.get(CH_OPEN)).toEqual({ visibleMemberIds: null, everyoneCanView: true });
    expect(vis.get(CH_CAT_RESTORED)).toEqual({ visibleMemberIds: null, everyoneCanView: true });

    const oneDenied = vis.get(CH_ONE_DENIED)!;
    expect(oneDenied.everyoneCanView).toBe(true);
    expect(oneDenied.visibleMemberIds?.slice().sort()).toEqual([MEMBER_2_ID, MEMBER_3_ID, OWNER_ID].sort());

    const privateVip = vis.get(CH_PRIVATE_VIP)!;
    expect(privateVip.everyoneCanView).toBe(false);
    // MEMBER_ID's VIP role is expired, so excluded; OWNER_ID, MEMBER_2_ID (active VIP), MEMBER_3_ID (ADMINISTRATOR) included
    expect(privateVip.visibleMemberIds?.slice().sort()).toEqual([MEMBER_2_ID, MEMBER_3_ID, OWNER_ID].sort());

    // Filtered channelIds query
    const filtered = computeSpaceChannelVisibility(SPACE_ID, [CH_PRIVATE_VIP]);
    expect([...filtered.keys()]).toEqual([CH_PRIVATE_VIP]);
    expect(filtered.get(CH_PRIVATE_VIP)).toEqual(privateVip);

    // Exhaustive parity with hasPermission for every member and channel
    const members = [OWNER_ID, MEMBER_ID, MEMBER_2_ID, MEMBER_3_ID];
    for (const chId of [CH_OPEN, CH_ONE_DENIED, CH_PRIVATE_VIP, CH_CAT_RESTORED]) {
      const entry = vis.get(chId)!;
      const expectedAllowed = members.filter((uid) => hasPermission(uid, SPACE_ID, PermissionBits.VIEW_CHANNEL, chId)).sort();
      const actualAllowed = entry.visibleMemberIds === null ? [...members].sort() : [...entry.visibleMemberIds].sort();
      expect(actualAllowed).toEqual(expectedAllowed);
    }
  });
});
