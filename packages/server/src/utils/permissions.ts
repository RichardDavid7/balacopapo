import { eq, and, inArray, sql } from 'drizzle-orm';
import { getDb, schema } from '../db/index.js';
import {
  PermissionBits,
  ALL_PERMISSIONS,
  stringToPermissions,
  permissionsToString,
} from '@backspace/shared/src/permissions.js';

// Re-export for convenience
export { PermissionBits, ALL_PERMISSIONS, permissionsToString, stringToPermissions };

// ─── Core Resolution Engine ─────────────────────────────────────────────────

/**
 * Compute the effective permissions for a user in a space, optionally scoped
 * to a specific channel. Follows Discord's resolution order:
 *
 * 1. Owner → ALL_PERMISSIONS
 * 2. Base = @everyone.permissions | union of all assigned role permissions
 * 3. ADMINISTRATOR in base → ALL_PERMISSIONS
 * 4. If channelId provided, apply channel overrides in order:
 *    a. @everyone role override
 *    b. Role overrides (combined)
 *    c. Member-specific override
 */
export function computePermissions(userId: string, spaceId: string, channelId?: string): bigint {
  const db = getDb();

  // 1. Owner check
  const space = db.select().from(schema.spaces).where(eq(schema.spaces.id, spaceId)).get();
  if (!space) return 0n;
  if (space.ownerId === userId) return ALL_PERMISSIONS;

  // 1b. Instance admin — full access across all spaces
  const userRow = db.select().from(schema.users).where(eq(schema.users.id, userId)).get();
  if (userRow?.isAdmin === 1) return ALL_PERMISSIONS;

  // 1c. Membership gate — a user who has not joined the space has NO permissions
  // in it. Without this, the @everyone role below leaks default member rights
  // (VIEW_CHANNEL, READ_MESSAGE_HISTORY, CREATE_INVITE, …) to any authenticated
  // non-member, which allowed reading channels and minting invite codes for
  // spaces the caller never joined. Owner and instance admin are handled above.
  if (!getMember(spaceId, userId)) return 0n;

  // 2. Base permissions from @everyone role (id === spaceId)
  const everyoneRole = db.select().from(schema.roles)
    .where(and(eq(schema.roles.id, spaceId), eq(schema.roles.spaceId, spaceId)))
    .get();
  let base = everyoneRole ? stringToPermissions(everyoneRole.permissions) : 0n;

  // Get user's assigned roles via member_roles
  const memberRoleRows = db.select().from(schema.memberRoles)
    .where(and(
      eq(schema.memberRoles.spaceId, spaceId),
      eq(schema.memberRoles.userId, userId),
    ))
    .all();

  const assignedRoleIds = memberRoleRows.map(mr => mr.roleId);

  if (assignedRoleIds.length > 0) {
    // Fetch all assigned roles in a single batch query sorted by position ascending
    // so higher-ranked roles override allow/deny bits from lower-ranked roles and @everyone.
    const assignedRoles = db
      .select()
      .from(schema.roles)
      .where(and(eq(schema.roles.spaceId, spaceId), inArray(schema.roles.id, assignedRoleIds)))
      .all()
      .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));

    for (const role of assignedRoles) {
      const deny = stringToPermissions(role.denyPermissions);
      const allow = stringToPermissions(role.permissions);
      base = (base & ~deny) | allow;
    }
  }

  // 3. Admin shortcut
  if ((base & PermissionBits.ADMINISTRATOR) !== 0n) return ALL_PERMISSIONS;

  // If no channel, return space-level perms
  if (!channelId) return base;

  // Look up the channel to get its categoryId
  const channel = db.select().from(schema.channels).where(eq(schema.channels.id, channelId)).get();
  if (!channel) return base;

  // Fetch category overrides (if channel is in a category)
  let catOverrides: typeof schema.categoryOverrides.$inferSelect[] = [];
  if (channel.categoryId) {
    catOverrides = db.select().from(schema.categoryOverrides)
      .where(eq(schema.categoryOverrides.categoryId, channel.categoryId))
      .all();
  }

  // Fetch channel overrides
  const chanOverrides = db.select().from(schema.channelOverrides)
    .where(eq(schema.channelOverrides.channelId, channelId))
    .all();

  // If neither has overrides, return base
  if (catOverrides.length === 0 && chanOverrides.length === 0) return base;

  // ─── Interleaved Resolution ──────────────────────────────────────────
  // Within each tier (@everyone, roles, member), apply category first,
  // then channel. Channel bits win for any bit they explicitly set.

  // Tier 1: @everyone override (targetType='role', targetId=spaceId)
  const catEveryoneOverride = catOverrides.find(o => o.targetType === 'role' && o.targetId === spaceId);
  if (catEveryoneOverride) {
    const deny = stringToPermissions(catEveryoneOverride.deny);
    const allow = stringToPermissions(catEveryoneOverride.allow);
    base = (base & ~deny) | allow;
  }
  const chanEveryoneOverride = chanOverrides.find(o => o.targetType === 'role' && o.targetId === spaceId);
  if (chanEveryoneOverride) {
    const deny = stringToPermissions(chanEveryoneOverride.deny);
    const allow = stringToPermissions(chanEveryoneOverride.allow);
    base = (base & ~deny) | allow;
  }

  // Tier 2: Role overrides (combined for all assigned roles)
  let catCombinedAllow = 0n;
  let catCombinedDeny = 0n;
  for (const roleId of assignedRoleIds) {
    const roleOverride = catOverrides.find(o => o.targetType === 'role' && o.targetId === roleId);
    if (roleOverride) {
      catCombinedAllow |= stringToPermissions(roleOverride.allow);
      catCombinedDeny |= stringToPermissions(roleOverride.deny);
    }
  }
  base = (base & ~catCombinedDeny) | catCombinedAllow;

  let chanCombinedAllow = 0n;
  let chanCombinedDeny = 0n;
  for (const roleId of assignedRoleIds) {
    const roleOverride = chanOverrides.find(o => o.targetType === 'role' && o.targetId === roleId);
    if (roleOverride) {
      chanCombinedAllow |= stringToPermissions(roleOverride.allow);
      chanCombinedDeny |= stringToPermissions(roleOverride.deny);
    }
  }
  base = (base & ~chanCombinedDeny) | chanCombinedAllow;

  // Tier 3: Member-specific override
  const catMemberOverride = catOverrides.find(o => o.targetType === 'member' && o.targetId === userId);
  if (catMemberOverride) {
    const deny = stringToPermissions(catMemberOverride.deny);
    const allow = stringToPermissions(catMemberOverride.allow);
    base = (base & ~deny) | allow;
  }
  const chanMemberOverride = chanOverrides.find(o => o.targetType === 'member' && o.targetId === userId);
  if (chanMemberOverride) {
    const deny = stringToPermissions(chanMemberOverride.deny);
    const allow = stringToPermissions(chanMemberOverride.allow);
    base = (base & ~deny) | allow;
  }

  return base;
}

/**
 * Check if a user has a specific permission in a space/channel.
 */
export function hasPermission(
  userId: string,
  spaceId: string,
  permission: bigint,
  channelId?: string,
): boolean {
  const perms = computePermissions(userId, spaceId, channelId);
  // ADMINISTRATOR grants everything
  if ((perms & PermissionBits.ADMINISTRATOR) !== 0n) return true;
  return (perms & permission) === permission;
}

// ─── Existing helpers ───────────────────────────────────────────────────────

export function getMember(spaceId: string, userId: string) {
  const db = getDb();
  return db.select().from(schema.spaceMembers)
    .where(and(
      eq(schema.spaceMembers.spaceId, spaceId),
      eq(schema.spaceMembers.userId, userId),
    ))
    .get();
}

export function isMember(spaceId: string, userId: string): boolean {
  return getMember(spaceId, userId) !== undefined;
}

export function isSpaceOwner(spaceId: string, userId: string): boolean {
  const db = getDb();
  const space = db.select().from(schema.spaces).where(eq(schema.spaces.id, spaceId)).get();
  return space?.ownerId === userId;
}

export function getChannelSpaceId(channelId: string): string | null {
  const db = getDb();
  const channel = db.select().from(schema.channels).where(eq(schema.channels.id, channelId)).get();
  return channel?.spaceId ?? null;
}

export function isDmMember(dmChannelId: string, userId: string): boolean {
  const db = getDb();
  const member = db.select().from(schema.dmMembers)
    .where(and(
      eq(schema.dmMembers.dmChannelId, dmChannelId),
      eq(schema.dmMembers.userId, userId),
    ))
    .get();
  return member !== undefined;
}

/**
 * True when a DM is a 1-on-1 (ownerId NULL) whose only other participant(s)
 * are tombstoned (isDeleted=1). Used to make a Deleted-User thread read-only:
 * no message create/edit/delete, so we never enqueue doomed/mis-directed relays.
 */
export function isDeadOneOnOne(dmChannelId: string, requesterId: string): boolean {
  const db = getDb();
  const channel = db.select({ ownerId: schema.dmChannels.ownerId })
    .from(schema.dmChannels).where(eq(schema.dmChannels.id, dmChannelId)).get();
  if (!channel || channel.ownerId !== null) return false; // groups are never a dead 1-on-1
  const others = db.select({ isDeleted: schema.users.isDeleted })
    .from(schema.dmMembers)
    .innerJoin(schema.users, eq(schema.dmMembers.userId, schema.users.id))
    .where(and(
      eq(schema.dmMembers.dmChannelId, dmChannelId),
      sql`${schema.dmMembers.userId} != ${requesterId}`,
    ))
    .all();
  if (others.length === 0) return false;
  return others.every(o => o.isDeleted === 1);
}

export function isBanned(spaceId: string, userId: string): boolean {
  const db = getDb();
  const ban = db.select().from(schema.bans)
    .where(and(
      eq(schema.bans.spaceId, spaceId),
      eq(schema.bans.userId, userId),
    ))
    .get();
  return ban !== undefined;
}

/**
 * Batch-compute effective channel permissions for a set of candidate users in a space.
 * Replaces `9 * N` per-recipient synchronous SQLite queries during `sendToChannel`
 * broadcasts with a single bounded set of table reads.
 */
export function computeChannelPermissionsBatch(
  userIds: readonly string[],
  spaceId: string,
  channelId: string,
): Map<string, bigint> {
  const result = new Map<string, bigint>();
  if (userIds.length === 0) return result;
  if (userIds.length === 1) {
    result.set(userIds[0]!, computePermissions(userIds[0]!, spaceId, channelId));
    return result;
  }

  const db = getDb();
  const space = db.select({ ownerId: schema.spaces.ownerId })
    .from(schema.spaces)
    .where(eq(schema.spaces.id, spaceId))
    .get();
  if (!space) {
    for (const uid of userIds) result.set(uid, 0n);
    return result;
  }

  const adminSet = new Set<string>();
  const memberSet = new Set<string>();
  const roleIdsByUser = new Map<string, string[]>();

  const CHUNK = 500;
  for (let i = 0; i < userIds.length; i += CHUNK) {
    const slice = userIds.slice(i, i + CHUNK);
    const uRows = db.select({ id: schema.users.id, isAdmin: schema.users.isAdmin })
      .from(schema.users)
      .where(inArray(schema.users.id, slice))
      .all();
    for (const u of uRows) {
      if (u.isAdmin === 1) adminSet.add(u.id);
    }

    const mRows = db.select({ userId: schema.spaceMembers.userId })
      .from(schema.spaceMembers)
      .where(and(eq(schema.spaceMembers.spaceId, spaceId), inArray(schema.spaceMembers.userId, slice)))
      .all();
    for (const m of mRows) memberSet.add(m.userId);

    const mrRows = db.select({ userId: schema.memberRoles.userId, roleId: schema.memberRoles.roleId })
      .from(schema.memberRoles)
      .where(and(eq(schema.memberRoles.spaceId, spaceId), inArray(schema.memberRoles.userId, slice)))
      .all();
    for (const mr of mrRows) {
      let arr = roleIdsByUser.get(mr.userId);
      if (!arr) {
        arr = [];
        roleIdsByUser.set(mr.userId, arr);
      }
      arr.push(mr.roleId);
    }
  }

  const allRoles = db.select().from(schema.roles).where(eq(schema.roles.spaceId, spaceId)).all();
  const roleById = new Map(allRoles.map((r) => [r.id, r]));
  const everyoneRole = roleById.get(spaceId);
  const everyoneBase = everyoneRole ? stringToPermissions(everyoneRole.permissions) : 0n;

  const channel = db.select({ id: schema.channels.id, categoryId: schema.channels.categoryId })
    .from(schema.channels)
    .where(eq(schema.channels.id, channelId))
    .get();

  const catOverrides = channel?.categoryId
    ? db.select().from(schema.categoryOverrides).where(eq(schema.categoryOverrides.categoryId, channel.categoryId)).all()
    : [];
  const chanOverrides = channel
    ? db.select().from(schema.channelOverrides).where(eq(schema.channelOverrides.channelId, channelId)).all()
    : [];

  const catEveryoneOverride = catOverrides.find((o) => o.targetType === 'role' && o.targetId === spaceId);
  const chanEveryoneOverride = chanOverrides.find((o) => o.targetType === 'role' && o.targetId === spaceId);

  const catRoleOverrides = new Map<string, { allow: bigint; deny: bigint }>();
  for (const o of catOverrides) {
    if (o.targetType === 'role') {
      catRoleOverrides.set(o.targetId, { allow: stringToPermissions(o.allow), deny: stringToPermissions(o.deny) });
    }
  }
  const chanRoleOverrides = new Map<string, { allow: bigint; deny: bigint }>();
  for (const o of chanOverrides) {
    if (o.targetType === 'role') {
      chanRoleOverrides.set(o.targetId, { allow: stringToPermissions(o.allow), deny: stringToPermissions(o.deny) });
    }
  }
  const catMemberOverrides = new Map<string, { allow: bigint; deny: bigint }>();
  for (const o of catOverrides) {
    if (o.targetType === 'member') {
      catMemberOverrides.set(o.targetId, { allow: stringToPermissions(o.allow), deny: stringToPermissions(o.deny) });
    }
  }
  const chanMemberOverrides = new Map<string, { allow: bigint; deny: bigint }>();
  for (const o of chanOverrides) {
    if (o.targetType === 'member') {
      chanMemberOverrides.set(o.targetId, { allow: stringToPermissions(o.allow), deny: stringToPermissions(o.deny) });
    }
  }

  for (const uid of userIds) {
    if (space.ownerId === uid || adminSet.has(uid)) {
      result.set(uid, ALL_PERMISSIONS);
      continue;
    }
    if (!memberSet.has(uid)) {
      result.set(uid, 0n);
      continue;
    }

    let base = everyoneBase;
    const assignedIds = roleIdsByUser.get(uid) ?? [];
    if (assignedIds.length > 0) {
      const assignedRoles = assignedIds
        .map((rid) => roleById.get(rid))
        .filter((r): r is NonNullable<typeof r> => Boolean(r))
        .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
      for (const role of assignedRoles) {
        const deny = stringToPermissions(role.denyPermissions);
        const allow = stringToPermissions(role.permissions);
        base = (base & ~deny) | allow;
      }
    }

    if ((base & PermissionBits.ADMINISTRATOR) !== 0n) {
      result.set(uid, ALL_PERMISSIONS);
      continue;
    }

    if (!channel || (catOverrides.length === 0 && chanOverrides.length === 0)) {
      result.set(uid, base);
      continue;
    }

    if (catEveryoneOverride) {
      base = (base & ~stringToPermissions(catEveryoneOverride.deny)) | stringToPermissions(catEveryoneOverride.allow);
    }
    if (chanEveryoneOverride) {
      base = (base & ~stringToPermissions(chanEveryoneOverride.deny)) | stringToPermissions(chanEveryoneOverride.allow);
    }

    let catCombinedAllow = 0n;
    let catCombinedDeny = 0n;
    let chanCombinedAllow = 0n;
    let chanCombinedDeny = 0n;
    for (const rid of assignedIds) {
      const co = catRoleOverrides.get(rid);
      if (co) {
        catCombinedAllow |= co.allow;
        catCombinedDeny |= co.deny;
      }
      const cho = chanRoleOverrides.get(rid);
      if (cho) {
        chanCombinedAllow |= cho.allow;
        chanCombinedDeny |= cho.deny;
      }
    }
    base = (base & ~catCombinedDeny) | catCombinedAllow;
    base = (base & ~chanCombinedDeny) | chanCombinedAllow;

    const cmo = catMemberOverrides.get(uid);
    if (cmo) base = (base & ~cmo.deny) | cmo.allow;
    const chmo = chanMemberOverrides.get(uid);
    if (chmo) base = (base & ~chmo.deny) | chmo.allow;

    result.set(uid, base);
  }

  return result;
}
