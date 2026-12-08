import { and, eq, isNotNull, lte } from 'drizzle-orm';
import type { MemberWithUser } from '@backspace/shared';
import { getDb, schema } from '../db/index.js';
import { isActiveMemberRoleRow } from './permissions.js';
import { memberRolesView } from './permissionDataView.js';
import { sanitizeUser } from './sanitize.js';
import { recordSpaceAuditLog } from './auditLog.js';
import { connectionManager } from '../ws/handler.js';
import { checkVoicePermissions } from '../ws/events.js';

const SWEEP_INTERVAL_MS = 15_000;
let sweepTimer: ReturnType<typeof setInterval> | null = null;

/**
 * Deletes all expired rows from `member_roles` (`expires_at IS NOT NULL AND expires_at <= now`),
 * logs `member_temp_role_expired` per affected member, broadcasts `member_updated`,
 * announces space access changes, and re-evaluates voice permissions.
 *
 * Returns the number of expired role rows removed.
 */
export function sweepExpiredMemberRoles(now = Date.now()): number {
  const db = getDb();

  const expiredRows = db.select({
    spaceId: schema.memberRoles.spaceId,
    userId: schema.memberRoles.userId,
    roleId: schema.memberRoles.roleId,
    expiresAt: schema.memberRoles.expiresAt,
  })
    .from(schema.memberRoles)
    .where(and(
      isNotNull(schema.memberRoles.expiresAt),
      lte(schema.memberRoles.expiresAt, now),
    ))
    .all();

  if (expiredRows.length === 0) {
    return 0;
  }

  db.transaction((tx) => {
    for (const row of expiredRows) {
      tx.delete(schema.memberRoles)
        .where(and(
          eq(schema.memberRoles.spaceId, row.spaceId),
          eq(schema.memberRoles.userId, row.userId),
          eq(schema.memberRoles.roleId, row.roleId),
        ))
        .run();
    }
  });

  // Group expired role IDs by spaceId -> userId -> roleIds[]
  const bySpace = new Map<string, Map<string, string[]>>();
  for (const row of expiredRows) {
    let byUser = bySpace.get(row.spaceId);
    if (!byUser) {
      byUser = new Map();
      bySpace.set(row.spaceId, byUser);
    }
    let roleIds = byUser.get(row.userId);
    if (!roleIds) {
      roleIds = [];
      byUser.set(row.userId, roleIds);
    }
    roleIds.push(row.roleId);
  }

  for (const [spaceId, usersMap] of bySpace.entries()) {
    const allRoles = db.select()
      .from(schema.roles)
      .where(eq(schema.roles.spaceId, spaceId))
      .orderBy(schema.roles.position)
      .all();
    const roleNameById = new Map(allRoles.map(r => [r.id, r.name]));

    const affectedUserIds = [...usersMap.keys()];

    for (const [userId, expiredRoleIds] of usersMap.entries()) {
      const user = db.select().from(schema.users).where(eq(schema.users.id, userId)).get();
      const targetLabel = user ? (user.displayName ?? user.username) : userId;

      recordSpaceAuditLog({
        spaceId,
        actorId: null,
        category: 'member',
        action: 'member_temp_role_expired',
        targetType: 'user',
        targetId: userId,
        targetLabel,
        metadata: {
          expiredRoleIds,
          expiredRoleNames: expiredRoleIds.map(id => roleNameById.get(id) ?? id),
        },
      });

      const memberRow = db.select()
        .from(schema.spaceMembers)
        .where(and(
          eq(schema.spaceMembers.spaceId, spaceId),
          eq(schema.spaceMembers.userId, userId),
        ))
        .get();

      if (!memberRow || !user) continue;

      const remainingRoleRows = db.select()
        .from(schema.memberRoles)
        .where(and(
          eq(schema.memberRoles.spaceId, spaceId),
          eq(schema.memberRoles.userId, userId),
        ))
        .all()
        .filter(r => isActiveMemberRoleRow(r, now));

      const remainingRoleIds = new Set(remainingRoleRows.map(r => r.roleId));
      const roleExpirations: Record<string, number> = {};
      for (const r of remainingRoleRows) {
        if (r.expiresAt != null) roleExpirations[r.roleId] = r.expiresAt;
      }

      const restrictions = db.select({ restrictionType: schema.voiceRestrictions.restrictionType })
        .from(schema.voiceRestrictions)
        .where(and(
          eq(schema.voiceRestrictions.spaceId, spaceId),
          eq(schema.voiceRestrictions.userId, userId),
        ))
        .all();
      const spaceMuted = restrictions.some(r => r.restrictionType === 'mute');
      const spaceDeafened = restrictions.some(r => r.restrictionType === 'deafen');

      const memberPayload: MemberWithUser = {
        spaceId: memberRow.spaceId,
        userId: memberRow.userId,
        nickname: memberRow.nickname,
        joinedAt: memberRow.joinedAt,
        user: sanitizeUser(user),
        roles: memberRolesView(allRoles, remainingRoleIds),
        spaceMuted,
        spaceDeafened,
      };
      if (Object.keys(roleExpirations).length > 0) {
        memberPayload.roleExpirations = roleExpirations;
      }

      connectionManager.sendToSpace(spaceId, {
        type: 'member_updated',
        spaceId,
        member: memberPayload,
      });
    }

    connectionManager.announceSpaceAccessChange(spaceId, affectedUserIds);
    checkVoicePermissions(spaceId);
  }

  return expiredRows.length;
}

export function startTempRoleSweeper(): void {
  const disabled = process.env.DISABLE_FEDERATION_WORKERS === '1'
    || process.env.DISABLE_FEDERATION_WORKERS === 'true';
  if (disabled) return;
  if (sweepTimer) return;

  sweepTimer = setInterval(() => {
    try {
      sweepExpiredMemberRoles();
    } catch (err) {
      console.error('[tempRoleSweeper] sweep failed:', err);
    }
  }, SWEEP_INTERVAL_MS);
  sweepTimer.unref();
}

export function stopTempRoleSweeper(): void {
  if (sweepTimer) {
    clearInterval(sweepTimer);
    sweepTimer = null;
  }
}
