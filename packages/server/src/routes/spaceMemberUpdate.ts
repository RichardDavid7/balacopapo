import type { MemberWithUser, UpdateMemberRequest } from '@backspace/shared';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { and, eq } from 'drizzle-orm';
import { MAX_MEMBER_NICKNAME_LENGTH, normalizeMemberNickname } from '@backspace/shared/src/constants.js';
import { canActOnMember, canManageRoleAt, roleBitsChangeRefusal, stringToPermissions, type HeldBitsRefusal } from '@backspace/shared/src/permissions.js';
import { getDb, schema } from '../db/index.js';
import { authenticate } from '../utils/auth.js';
import { sendError } from '../utils/httpErrors.js';
import { hasPermission, computePermissions, PermissionBits, isActiveMemberRoleRow } from '../utils/permissions.js';
import { sanitizeUser } from '../utils/sanitize.js';
import { getHierarchyStanding } from '../utils/roleHierarchy.js';
import { memberRolesView } from '../utils/permissionDataView.js';
import { connectionManager } from '../ws/handler.js';
import { checkVoicePermissions } from '../ws/events.js';
import { recordSpaceAuditLog } from '../utils/auditLog.js';

const MAX_TEMP_ROLE_DURATION_MS = 366 * 86_400_000;

/**
 * Held-bits rule for handing out a role (permissions.md, "Held-bits rule"):
 * giving a member a role gives them its bits, so the actor must hold every
 * one of them. Taking a role away is governed by the hierarchy alone.
 */
export function roleGrantRefusal(spaceId: string, actorId: string, rolePermissions: string | null): HeldBitsRefusal | null {
  return roleBitsChangeRefusal(computePermissions(actorId, spaceId), 0n, stringToPermissions(rolePermissions));
}

interface MemberUpdateContext {
  spaceId: string;
  actorId: string;
  targetId: string;
  ownerId: string;
  reply: FastifyReply;
}

interface ValidatedRoleWrite {
  roleIds: string[];
  roleExpirations: Map<string, number | null>;
}

function parseRoleExpirations(
  raw: unknown,
  now: number,
): Record<string, number | null> | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return null;
  }
  const parsed: Record<string, number | null> = {};
  for (const [roleId, value] of Object.entries(raw)) {
    if (typeof roleId !== 'string' || roleId.length === 0) {
      return null;
    }
    if (value === null) {
      parsed[roleId] = null;
      continue;
    }
    if (
      typeof value !== 'number'
      || !Number.isFinite(value)
      || !Number.isInteger(value)
      || value <= now
      || value > now + MAX_TEMP_ROLE_DURATION_MS
    ) {
      return null;
    }
    parsed[roleId] = value;
  }
  return parsed;
}

function validateRoleUpdate(
  context: MemberUpdateContext,
  roleIds: unknown,
  rawRoleExpirations: unknown,
  now: number,
): ValidatedRoleWrite | null {
  const { spaceId, actorId, targetId, ownerId, reply } = context;

  let parsedExpirations: Record<string, number | null> | undefined;
  if (rawRoleExpirations !== undefined) {
    const validated = parseRoleExpirations(rawRoleExpirations, now);
    if (!validated) {
      sendError(reply, 400, 'validation_failed');
      return null;
    }
    parsedExpirations = validated;
  }

  if (!hasPermission(actorId, spaceId, PermissionBits.MANAGE_ROLES)) {
    sendError(reply, 403, 'missing_permission', { permission: 'MANAGE_ROLES' });
    return null;
  }
  if (targetId === actorId) {
    sendError(reply, 400, 'cannot_change_own_roles');
    return null;
  }
  if (targetId === ownerId) {
    sendError(reply, 403, 'space_owner_only');
    return null;
  }

  const db = getDb();
  const currentActiveRows = db.select({
    roleId: schema.memberRoles.roleId,
    expiresAt: schema.memberRoles.expiresAt,
  })
    .from(schema.memberRoles)
    .where(and(eq(schema.memberRoles.spaceId, spaceId), eq(schema.memberRoles.userId, targetId)))
    .all()
    .filter(r => isActiveMemberRoleRow(r, now));

  const currentRoleIds = new Set(currentActiveRows.map(r => r.roleId));
  const currentExpirations = new Map<string, number | null>(
    currentActiveRows.map(r => [r.roleId, r.expiresAt ?? null]),
  );

  let effectiveRoleIds: string[];
  if (roleIds !== undefined) {
    if (!Array.isArray(roleIds) || roleIds.some((id) => typeof id !== 'string') || new Set(roleIds).size !== roleIds.length) {
      sendError(reply, 400, 'role_ids_invalid');
      return null;
    }
    effectiveRoleIds = roleIds;
  } else {
    // roleExpirations alone: union of current active roleIds + keys of roleExpirations
    effectiveRoleIds = [...new Set([...currentRoleIds, ...Object.keys(parsedExpirations ?? {})])];
  }

  const spaceRoles = db.select().from(schema.roles).where(eq(schema.roles.spaceId, spaceId)).all();
  const spaceRolePositions = new Map(spaceRoles.map(r => [r.id, r.position ?? 0]));

  const allMentionedRoleIds = new Set<string>([
    ...effectiveRoleIds,
    ...Object.keys(parsedExpirations ?? {}),
  ]);
  for (const roleId of allMentionedRoleIds) {
    if (!spaceRolePositions.has(roleId)) {
      sendError(reply, 400, 'role_not_in_space', { roleId });
      return null;
    }
    if (roleId === spaceId) {
      sendError(reply, 400, 'everyone_role_not_assignable');
      return null;
    }
  }

  // Role hierarchy: the member must rank below the actor, and every role
  // this request adds, removes, or updates expiration on must sit below the actor's top role.
  const actorStanding = getHierarchyStanding(spaceId, actorId);
  if (!canActOnMember(actorStanding, getHierarchyStanding(spaceId, targetId))) {
    sendError(reply, 403, 'role_hierarchy');
    return null;
  }

  const requestedRoleIds = new Set(effectiveRoleIds);
  const changedRoleIds = new Set<string>([
    ...effectiveRoleIds.filter(r => !currentRoleIds.has(r)),
    ...[...currentRoleIds].filter(r => !requestedRoleIds.has(r)),
  ]);

  if (parsedExpirations) {
    for (const [roleId, nextExp] of Object.entries(parsedExpirations)) {
      if (currentRoleIds.has(roleId) && requestedRoleIds.has(roleId)) {
        const prevExp = currentExpirations.get(roleId) ?? null;
        if (prevExp !== nextExp) {
          changedRoleIds.add(roleId);
        }
      }
    }
  }

  for (const roleId of changedRoleIds) {
    if (!canManageRoleAt(actorStanding, spaceRolePositions.get(roleId) ?? 0)) {
      sendError(reply, 403, 'role_hierarchy');
      return null;
    }
  }

  // Held-bits rule: a role this request adds must carry only bits (allow or deny) the actor holds.
  for (const roleId of effectiveRoleIds.filter(r => !currentRoleIds.has(r))) {
    const roleRow = spaceRoles.find(r => r.id === roleId);
    const refusal =
      roleGrantRefusal(spaceId, actorId, roleRow?.permissions ?? null)
      ?? roleGrantRefusal(spaceId, actorId, roleRow?.denyPermissions ?? null);
    if (refusal) {
      sendError(reply, 403, refusal);
      return null;
    }
  }

  const nextExpirations = new Map<string, number | null>();
  for (const roleId of effectiveRoleIds) {
    if (parsedExpirations && Object.prototype.hasOwnProperty.call(parsedExpirations, roleId)) {
      nextExpirations.set(roleId, parsedExpirations[roleId] ?? null);
    } else {
      nextExpirations.set(roleId, currentExpirations.get(roleId) ?? null);
    }
  }

  return { roleIds: effectiveRoleIds, roleExpirations: nextExpirations };
}

/**
 * Who may set whose nickname: anyone their own; another member's needs
 * MANAGE_SPACE, never reaches the owner, and follows the role hierarchy like
 * every other action on a member (permissions.md, "Role hierarchy").
 * Answers the stored form (null clears), or undefined after sending a refusal.
 */
function validateNicknameUpdate(context: MemberUpdateContext, nickname: unknown): string | null | undefined {
  const { spaceId, actorId, targetId, ownerId, reply } = context;
  if (actorId !== targetId) {
    if (!hasPermission(actorId, spaceId, PermissionBits.MANAGE_SPACE)) {
      sendError(reply, 403, 'missing_permission', { permission: 'MANAGE_SPACE' });
      return undefined;
    }
    if (targetId === ownerId) {
      sendError(reply, 403, 'space_owner_only');
      return undefined;
    }
    if (!canActOnMember(getHierarchyStanding(spaceId, actorId), getHierarchyStanding(spaceId, targetId))) {
      sendError(reply, 403, 'role_hierarchy');
      return undefined;
    }
  }
  const stored = normalizeMemberNickname(nickname);
  if (stored === undefined) {
    sendError(reply, 400, 'member_nickname_invalid', { max: MAX_MEMBER_NICKNAME_LENGTH });
    return undefined;
  }
  return stored;
}

function validateVoiceRestrictionUpdate(
  context: MemberUpdateContext,
  spaceMuted: unknown,
  spaceDeafened: unknown,
): { spaceMuted?: boolean; spaceDeafened?: boolean } | null {
  const { spaceId, actorId, targetId, ownerId, reply } = context;
  const out: { spaceMuted?: boolean; spaceDeafened?: boolean } = {};

  if (spaceMuted !== undefined) {
    if (typeof spaceMuted !== 'boolean') {
      sendError(reply, 400, 'validation_failed');
      return null;
    }
    if (!hasPermission(actorId, spaceId, PermissionBits.MUTE_MEMBERS)) {
      sendError(reply, 403, 'missing_permission', { permission: 'MUTE_MEMBERS' });
      return null;
    }
    out.spaceMuted = spaceMuted;
  }

  if (spaceDeafened !== undefined) {
    if (typeof spaceDeafened !== 'boolean') {
      sendError(reply, 400, 'validation_failed');
      return null;
    }
    if (!hasPermission(actorId, spaceId, PermissionBits.DEAFEN_MEMBERS)) {
      sendError(reply, 403, 'missing_permission', { permission: 'DEAFEN_MEMBERS' });
      return null;
    }
    out.spaceDeafened = spaceDeafened;
  }

  if (targetId === actorId) {
    sendError(reply, 400, 'cannot_target_self');
    return null;
  }
  if (targetId === ownerId) {
    sendError(reply, 403, 'space_owner_only');
    return null;
  }
  if (!canActOnMember(getHierarchyStanding(spaceId, actorId), getHierarchyStanding(spaceId, targetId))) {
    sendError(reply, 403, 'role_hierarchy');
    return null;
  }

  return out;
}

/** What a valid PATCH writes: each field only when sent. */
interface MemberWrite {
  roleIds?: string[];
  roleExpirations?: Map<string, number | null>;
  nickname?: string | null;
  spaceMuted?: boolean;
  spaceDeafened?: boolean;
}

/**
 * Checks every field before anything is written, so a request that changes
 * multiple fields together never half succeeds. Answers the write, or
 * null after sending a refusal.
 */
function validateMemberPatch(context: MemberUpdateContext, patch: UpdateMemberRequest): MemberWrite | null {
  const { roleIds, roleExpirations, nickname, spaceMuted, spaceDeafened } = patch;
  if (
    roleIds === undefined
    && roleExpirations === undefined
    && nickname === undefined
    && spaceMuted === undefined
    && spaceDeafened === undefined
  ) {
    sendError(context.reply, 400, 'validation_failed');
    return null;
  }

  const write: MemberWrite = {};
  const now = Date.now();

  if (roleIds !== undefined || roleExpirations !== undefined) {
    const validatedRoles = validateRoleUpdate(context, roleIds, roleExpirations, now);
    if (!validatedRoles) return null;
    write.roleIds = validatedRoles.roleIds;
    write.roleExpirations = validatedRoles.roleExpirations;
  }

  if (nickname !== undefined) {
    const stored = validateNicknameUpdate(context, nickname);
    if (stored === undefined) return null;
    write.nickname = stored;
  }

  if (spaceMuted !== undefined || spaceDeafened !== undefined) {
    const validatedVoice = validateVoiceRestrictionUpdate(context, spaceMuted, spaceDeafened);
    if (!validatedVoice) return null;
    if (validatedVoice.spaceMuted !== undefined) write.spaceMuted = validatedVoice.spaceMuted;
    if (validatedVoice.spaceDeafened !== undefined) write.spaceDeafened = validatedVoice.spaceDeafened;
  }

  return write;
}

function persistMemberUpdate(
  target: { spaceId: string; userId: string; actorId: string },
  write: MemberWrite,
): void {
  const { spaceId: id, userId: uid, actorId } = target;
  const { roleIds, roleExpirations, nickname, spaceMuted, spaceDeafened } = write;
  const db = getDb();
  const now = Date.now();
  db.transaction((tx) => {
    if (roleIds !== undefined) {
      tx.delete(schema.memberRoles)
        .where(and(eq(schema.memberRoles.spaceId, id), eq(schema.memberRoles.userId, uid))).run();
      for (const roleId of roleIds) {
        const expiresAt = roleExpirations?.get(roleId) ?? null;
        tx.insert(schema.memberRoles).values({ spaceId: id, userId: uid, roleId, expiresAt }).run();
      }
    }
    if (nickname !== undefined) {
      tx.update(schema.spaceMembers).set({ nickname })
        .where(and(eq(schema.spaceMembers.spaceId, id), eq(schema.spaceMembers.userId, uid))).run();
    }
    if (spaceMuted !== undefined) {
      if (spaceMuted) {
        tx.insert(schema.voiceRestrictions).values({
          spaceId: id,
          userId: uid,
          restrictionType: 'mute',
          moderatorId: actorId,
          createdAt: now,
        }).onConflictDoNothing().run();
      } else {
        tx.delete(schema.voiceRestrictions).where(and(
          eq(schema.voiceRestrictions.spaceId, id),
          eq(schema.voiceRestrictions.userId, uid),
          eq(schema.voiceRestrictions.restrictionType, 'mute'),
        )).run();
      }
    }
    if (spaceDeafened !== undefined) {
      if (spaceDeafened) {
        tx.insert(schema.voiceRestrictions).values({
          spaceId: id,
          userId: uid,
          restrictionType: 'deafen',
          moderatorId: actorId,
          createdAt: now,
        }).onConflictDoNothing().run();
      } else {
        tx.delete(schema.voiceRestrictions).where(and(
          eq(schema.voiceRestrictions.spaceId, id),
          eq(schema.voiceRestrictions.userId, uid),
          eq(schema.voiceRestrictions.restrictionType, 'deafen'),
        )).run();
      }
    }
  });
}

export function updateSpaceMemberRoutes(app: FastifyInstance): void {
  app.patch<{ Params: { id: string; uid: string }; Body: UpdateMemberRequest }>('/api/spaces/:id/members/:uid', {
    preHandler: authenticate,
  }, async (request, reply) => {
    const { id, uid } = request.params;
    if (!request.body || typeof request.body !== 'object' || Array.isArray(request.body)) {
      return sendError(reply, 400, 'validation_failed');
    }
    const db = getDb();
    const server = db.select().from(schema.spaces).where(eq(schema.spaces.id, id)).get();
    if (!server) return sendError(reply, 404, 'space_not_found');

    // No membership check on the actor: the permission checks decide, as
    // before nicknames, so an instance admin keeps managing roles in a space
    // they have not joined. A nickname of one's own needs a member row (404).
    const context = { spaceId: id, actorId: request.userId, targetId: uid, ownerId: server.ownerId, reply };
    const write = validateMemberPatch(context, request.body);
    if (!write) return reply;
    const member = db.select().from(schema.spaceMembers)
      .where(and(eq(schema.spaceMembers.spaceId, id), eq(schema.spaceMembers.userId, uid))).get();
    if (!member) return sendError(reply, 404, 'member_not_found');

    persistMemberUpdate({ spaceId: id, userId: uid, actorId: request.userId }, write);

    const targetUser = db.select({ username: schema.users.username, displayName: schema.users.displayName })
      .from(schema.users)
      .where(eq(schema.users.id, uid))
      .get();
    const targetLabel = targetUser ? (targetUser.displayName ?? targetUser.username) : uid;

    if (write.roleIds !== undefined) {
      const activeExpirations: Record<string, number> = {};
      if (write.roleExpirations) {
        for (const [rId, exp] of write.roleExpirations.entries()) {
          if (exp != null) activeExpirations[rId] = exp;
        }
      }
      recordSpaceAuditLog({
        spaceId: id,
        actorId: request.userId,
        category: 'member',
        action: 'member_roles_update',
        targetType: 'user',
        targetId: uid,
        targetLabel,
        metadata: {
          roleIds: write.roleIds,
          ...(Object.keys(activeExpirations).length > 0 ? { roleExpirations: activeExpirations } : {}),
        },
      });
      // Recompute the target's permissions in addition to refreshing everyone's member display.
      connectionManager.announceSpaceAccessChange(id, [uid]);
      checkVoicePermissions(id);
    }

    if (write.spaceMuted !== undefined) {
      connectionManager.setSpaceMuted(id, uid, write.spaceMuted);
      const userRoom = connectionManager.getUserRoom(uid);
      const channelId =
        userRoom?.room?.roomType === 'space'
        && (userRoom.room.metadata as { spaceId?: string })?.spaceId === id
          ? userRoom.roomId
          : '';
      recordSpaceAuditLog({
        spaceId: id,
        actorId: request.userId,
        category: 'voice',
        action: 'voice_space_mute',
        targetType: 'user',
        targetId: uid,
        targetLabel,
        metadata: { muted: write.spaceMuted, channelId: channelId || null },
      });
      if (channelId) {
        connectionManager.sendToChannel(id, channelId, {
          type: 'voice_space_muted',
          userId: uid,
          channelId,
          spaceId: id,
          muted: write.spaceMuted,
        });
      } else {
        connectionManager.sendToSpace(id, {
          type: 'voice_space_muted',
          userId: uid,
          channelId: '',
          spaceId: id,
          muted: write.spaceMuted,
        });
      }
    }

    if (write.spaceDeafened !== undefined) {
      connectionManager.setSpaceDeafened(id, uid, write.spaceDeafened);
      const userRoom = connectionManager.getUserRoom(uid);
      const channelId =
        userRoom?.room?.roomType === 'space'
        && (userRoom.room.metadata as { spaceId?: string })?.spaceId === id
          ? userRoom.roomId
          : '';
      recordSpaceAuditLog({
        spaceId: id,
        actorId: request.userId,
        category: 'voice',
        action: 'voice_space_deafen',
        targetType: 'user',
        targetId: uid,
        targetLabel,
        metadata: { deafened: write.spaceDeafened, channelId: channelId || null },
      });
      if (channelId) {
        connectionManager.sendToChannel(id, channelId, {
          type: 'voice_space_deafened',
          userId: uid,
          channelId,
          spaceId: id,
          deafened: write.spaceDeafened,
        });
      } else {
        connectionManager.sendToSpace(id, {
          type: 'voice_space_deafened',
          userId: uid,
          channelId: '',
          spaceId: id,
          deafened: write.spaceDeafened,
        });
      }
    }

    return publishUpdatedMember(id, uid, reply);
  });
}

function publishUpdatedMember(id: string, uid: string, reply: FastifyReply) {
  const db = getDb();
  const now = Date.now();
  // Build response with populated roles
  const updatedMember = db.select()
    .from(schema.spaceMembers)
    .where(and(
      eq(schema.spaceMembers.spaceId, id),
      eq(schema.spaceMembers.userId, uid),
    ))
    .get();

  if (!updatedMember) {
    return sendError(reply, 500, 'member_update_failed');
  }

  const user = db.select().from(schema.users).where(eq(schema.users.id, uid)).get();
  if (!user) {
    return sendError(reply, 500, 'user_not_found');
  }

  const updatedRoleRows = db.select()
    .from(schema.memberRoles)
    .where(and(
      eq(schema.memberRoles.spaceId, id),
      eq(schema.memberRoles.userId, uid),
    ))
    .all()
    .filter(r => isActiveMemberRoleRow(r, now));

  const updatedRoleIds = updatedRoleRows.map(r => r.roleId);
  const roleExpirations: Record<string, number> = {};
  for (const r of updatedRoleRows) {
    if (r.expiresAt != null) roleExpirations[r.roleId] = r.expiresAt;
  }

  const allRoles = db.select()
    .from(schema.roles)
    .where(eq(schema.roles.spaceId, id))
    .orderBy(schema.roles.position)
    .all();

  const restrictions = db.select({ restrictionType: schema.voiceRestrictions.restrictionType })
    .from(schema.voiceRestrictions)
    .where(and(
      eq(schema.voiceRestrictions.spaceId, id),
      eq(schema.voiceRestrictions.userId, uid),
    ))
    .all();
  const spaceMuted = restrictions.some(r => r.restrictionType === 'mute');
  const spaceDeafened = restrictions.some(r => r.restrictionType === 'deafen');

  const result: MemberWithUser = {
    spaceId: updatedMember.spaceId,
    userId: updatedMember.userId,
    nickname: updatedMember.nickname,
    joinedAt: updatedMember.joinedAt,
    user: sanitizeUser(user),
    roles: memberRolesView(allRoles, new Set(updatedRoleIds)),
    spaceMuted,
    spaceDeafened,
  };
  if (Object.keys(roleExpirations).length > 0) {
    result.roleExpirations = roleExpirations;
  }

  connectionManager.sendToSpace(id, { type: 'member_updated', spaceId: id, member: result });
  return reply.code(200).send(result);
}
