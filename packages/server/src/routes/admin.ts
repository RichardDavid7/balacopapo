import type { FastifyInstance } from 'fastify';
import crypto from 'crypto';
import { eq, like, or, and, ne, sql, isNull, isNotNull, gte, lte, asc, desc, inArray } from 'drizzle-orm';
import { authenticate, requireAdmin, hashPassword } from '../utils/auth.js';
import { getStorageStats, getOrphanedFiles, cleanupStorage, cleanupOldMedia, cleanupStaleTusSessions, getRetainedAttachments } from '../utils/storageJanitor.js';
import { getDb, getRawDb, schema } from '../db/index.js';
import { connectionManager } from '../ws/handler.js';
import { checkVoicePermissions } from '../ws/events.js';
import { tombstoneUser, collectDeletionBroadcastTargets } from '../utils/userDeletion.js';
import { deleteUploadFile, deleteAttachmentFiles } from '../utils/fileCleanup.js';
import { markDirectoryDirty } from '../directory/state.js';
import { sanitizeUser } from '../utils/sanitize.js';
import { sendError, ERROR_MESSAGES } from '../utils/httpErrors.js';
import {
  banIp,
  getLastKnownUserIp,
  isValidIpOrCidr,
  normalizeClientIp,
  unbanUserBySourceId,
} from '../utils/ipBans.js';
import type { AdminUser, AdminUserListResponse, AdminResetPasswordResponse, Space } from '@backspace/shared';

function reasonOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function toAdminUser(row: typeof schema.users.$inferSelect): AdminUser {
  return {
    id: row.id,
    username: row.username,
    displayName: row.displayName,
    avatar: row.avatar,
    avatarColor: row.avatarColor,
    status: row.status ?? 'offline',
    isAdmin: row.isAdmin === 1,
    isDeleted: row.isDeleted === 1,
    homeInstance: row.homeInstance,
    createdAt: row.createdAt,
  };
}

function deleteSpaceWithAssets(space: typeof schema.spaces.$inferSelect): void {
  const db = getDb();
  const spaceId = space.id;

  const channelIds = db.select({ id: schema.channels.id })
    .from(schema.channels)
    .where(eq(schema.channels.spaceId, spaceId))
    .all()
    .map((c) => c.id);

  let attachmentRows: { filename: string }[] = [];
  if (channelIds.length > 0) {
    const messageIds = db.select({ id: schema.messages.id })
      .from(schema.messages)
      .where(inArray(schema.messages.channelId, channelIds))
      .all()
      .map((m) => m.id);
    if (messageIds.length > 0) {
      attachmentRows = db.select({ filename: schema.attachments.filename })
        .from(schema.attachments)
        .where(inArray(schema.attachments.messageId, messageIds))
        .all();
    }
  }

  const spaceIcon = space.icon;
  const spaceBanner = space.banner;

  db.transaction((tx) => {
    if (channelIds.length > 0) {
      tx.delete(schema.readStates).where(inArray(schema.readStates.channelId, channelIds)).run();
    }
    tx.delete(schema.channels).where(eq(schema.channels.spaceId, spaceId)).run();
    tx.delete(schema.spaceMembers).where(eq(schema.spaceMembers.spaceId, spaceId)).run();
    tx.delete(schema.spaceFolderMembers).where(eq(schema.spaceFolderMembers.spaceId, spaceId)).run();
    tx.delete(schema.spaces).where(eq(schema.spaces.id, spaceId)).run();
  });

  if (space.directoryListed === 1) {
    markDirectoryDirty(getRawDb());
  }

  deleteAttachmentFiles(attachmentRows);
  if (spaceIcon && !spaceIcon.startsWith('http')) deleteUploadFile(spaceIcon);
  if (spaceBanner && !spaceBanner.startsWith('http')) deleteUploadFile(spaceBanner);
}

export async function adminRoutes(app: FastifyInstance): Promise<void> {
  // ─── Storage Management ──────────────────────────────────────────────────

  // GET /api/admin/storage/stats — storage overview
  app.get('/api/admin/storage/stats', { preHandler: [authenticate, requireAdmin] }, async (_request, reply) => {
    try {
      const stats = getStorageStats();
      return reply.code(200).send(stats);
    } catch (err: unknown) {
      return sendError(reply, 500, 'storage_stats_failed', { reason: reasonOf(err) });
    }
  });

  // GET /api/admin/storage/orphans — list orphaned files
  app.get('/api/admin/storage/orphans', { preHandler: [authenticate, requireAdmin] }, async (_request, reply) => {
    try {
      const orphans = getOrphanedFiles();
      return reply.code(200).send({ orphans });
    } catch (err: unknown) {
      return sendError(reply, 500, 'storage_orphans_failed', { reason: reasonOf(err) });
    }
  });

  // POST /api/admin/storage/cleanup — delete orphaned files
  app.post<{ Body: { dryRun?: boolean } }>('/api/admin/storage/cleanup', { preHandler: [authenticate, requireAdmin] }, async (request, reply) => {
    try {
      const dryRun = request.body?.dryRun ?? false;
      const result = cleanupStorage(dryRun);
      return reply.code(200).send(result);
    } catch (err: unknown) {
      return sendError(reply, 500, 'storage_cleanup_failed', { reason: reasonOf(err) });
    }
  });

  // POST /api/admin/storage/cleanup-media — delete chat media older than N days
  app.post<{ Body: { maxAgeDays: number; dryRun?: boolean } }>('/api/admin/storage/cleanup-media', { preHandler: [authenticate, requireAdmin] }, async (request, reply) => {
    try {
      const maxAgeDays = Number(request.body?.maxAgeDays);
      if (isNaN(maxAgeDays) || maxAgeDays < 1) {
        return sendError(reply, 400, 'cleanup_age_invalid', { field: 'maxAgeDays' });
      }
      const dryRun = request.body?.dryRun ?? false;
      const result = cleanupOldMedia(maxAgeDays, dryRun);
      return reply.code(200).send(result);
    } catch (err: unknown) {
      return sendError(reply, 500, 'media_cleanup_failed', { reason: reasonOf(err) });
    }
  });

  // GET /api/admin/storage/retained — list files preserved by instance admins
  app.get('/api/admin/storage/retained', { preHandler: [authenticate, requireAdmin] }, async (_request, reply) => {
    try {
      const files = getRetainedAttachments();
      return reply.code(200).send({ files });
    } catch (err: unknown) {
      return sendError(reply, 500, 'storage_stats_failed', { reason: reasonOf(err) });
    }
  });

  // PATCH /api/admin/storage/retained/:attachmentId — preserve or unpreserve a specific attachment
  app.patch<{ Params: { attachmentId: string }; Body: { retain?: boolean } }>(
    '/api/admin/storage/retained/:attachmentId',
    { preHandler: [authenticate, requireAdmin] },
    async (request, reply) => {
      const { attachmentId } = request.params;
      const { retain } = request.body ?? {};
      if (typeof retain !== 'boolean') {
        return sendError(reply, 400, 'field_not_boolean', { field: 'retain' });
      }
      const db = getDb();
      const att = db.select().from(schema.attachments).where(eq(schema.attachments.id, attachmentId)).get();
      if (!att) {
        return sendError(reply, 404, 'attachment_not_found');
      }
      db.update(schema.attachments)
        .set({ retainFiles: retain ? 1 : 0 })
        .where(eq(schema.attachments.id, attachmentId))
        .run();
      if (att.messageId) {
        if (retain) {
          db.update(schema.messages).set({ retainFiles: 1 }).where(eq(schema.messages.id, att.messageId)).run();
        } else {
          const remaining = db.select({ id: schema.attachments.id })
            .from(schema.attachments)
            .where(and(eq(schema.attachments.messageId, att.messageId), eq(schema.attachments.retainFiles, 1)))
            .all();
          if (remaining.length === 0) {
            db.update(schema.messages).set({ retainFiles: 0 }).where(eq(schema.messages.id, att.messageId)).run();
          }
        }
      }
      return reply.code(200).send({ id: attachmentId, retainFiles: retain });
    },
  );

  // DELETE /api/admin/storage/retained/:attachmentId — immediately delete a preserved attachment
  app.delete<{ Params: { attachmentId: string } }>(
    '/api/admin/storage/retained/:attachmentId',
    { preHandler: [authenticate, requireAdmin] },
    async (request, reply) => {
      const { attachmentId } = request.params;
      const db = getDb();
      const att = db.select().from(schema.attachments).where(eq(schema.attachments.id, attachmentId)).get();
      if (!att) {
        return sendError(reply, 404, 'attachment_not_found');
      }
      deleteUploadFile(att.filename);
      db.delete(schema.attachments).where(eq(schema.attachments.id, attachmentId)).run();
      if (att.messageId) {
        const remaining = db.select({ id: schema.attachments.id })
          .from(schema.attachments)
          .where(and(eq(schema.attachments.messageId, att.messageId), eq(schema.attachments.retainFiles, 1)))
          .all();
        if (remaining.length === 0) {
          db.update(schema.messages).set({ retainFiles: 0 }).where(eq(schema.messages.id, att.messageId)).run();
        }
      }
      return reply.code(200).send({ deleted: true, id: attachmentId });
    },
  );

  // POST /api/admin/storage/cleanup-tus — admin-driven sweep of stale tus
  // upload sessions. Defaults: maxAgeHours=1 (matches the staleTusSessions
  // display threshold), dryRun=false. Per-file unlink errors are surfaced via
  // CleanupResult.errors. No DB rows touched — `.tus/` is filesystem-only.
  app.post<{ Body: { maxAgeHours?: number; dryRun?: boolean } }>('/api/admin/storage/cleanup-tus', { preHandler: [authenticate, requireAdmin] }, async (request, reply) => {
    try {
      const rawAge = request.body?.maxAgeHours;
      const maxAgeHours = rawAge === undefined ? 1 : Number(rawAge);
      if (!Number.isFinite(maxAgeHours) || maxAgeHours <= 0) {
        return sendError(reply, 400, 'cleanup_age_invalid', { field: 'maxAgeHours' });
      }
      const dryRun = request.body?.dryRun ?? false;
      const thresholdMs = maxAgeHours * 60 * 60 * 1000;
      const result = cleanupStaleTusSessions(thresholdMs, dryRun);
      return reply.code(200).send({
        dryRun,
        deletedFiles: result.deletedFiles,
        freedBytes: result.freedBytes,
        deletedAttachmentRecords: 0,
        errors: result.errors,
      });
    } catch (err: unknown) {
      return sendError(reply, 500, 'upload_session_cleanup_failed', { reason: reasonOf(err) });
    }
  });

  // ─── User Management ────────────────────────────────────────────────────

  // GET /api/admin/users — paginated user list with search
  app.get<{ Querystring: { q?: string; page?: string; pageSize?: string; showDeleted?: string; homeInstance?: string; role?: string; joinedAfter?: string; joinedBefore?: string; sort?: string } }>(
    '/api/admin/users',
    { preHandler: [authenticate, requireAdmin] },
    async (request, reply) => {
      const db = getDb();
      const q = request.query.q?.trim() || '';
      const page = Math.max(1, parseInt(request.query.page || '1', 10) || 1);
      const pageSize = Math.min(100, Math.max(1, parseInt(request.query.pageSize || '50', 10) || 50));
      const showDeleted = request.query.showDeleted === 'true';

      const conditions = [];
      if (!showDeleted) {
        conditions.push(eq(schema.users.isDeleted, 0));
      }
      if (q) {
        const pattern = `%${q}%`;
        conditions.push(or(
          like(schema.users.username, pattern),
          like(schema.users.displayName, pattern),
        )!);
      }

      // Instance filter
      const homeInstanceFilter = request.query.homeInstance;
      if (homeInstanceFilter === 'local') {
        conditions.push(isNull(schema.users.homeInstance));
      } else if (homeInstanceFilter) {
        conditions.push(eq(schema.users.homeInstance, homeInstanceFilter));
      }

      // Role filter
      const roleFilter = request.query.role;
      if (roleFilter === 'admin') {
        conditions.push(eq(schema.users.isAdmin, 1));
      } else if (roleFilter === 'non-admin') {
        conditions.push(eq(schema.users.isAdmin, 0));
      }

      // Date range filter
      const joinedAfter = request.query.joinedAfter;
      if (joinedAfter) {
        const ts = new Date(joinedAfter).getTime();
        if (!isNaN(ts)) conditions.push(gte(schema.users.createdAt, ts));
      }
      const joinedBefore = request.query.joinedBefore;
      if (joinedBefore) {
        const ts = new Date(joinedBefore + 'T23:59:59.999Z').getTime();
        if (!isNaN(ts)) conditions.push(lte(schema.users.createdAt, ts));
      }

      const where = conditions.length > 0 ? and(...conditions) : undefined;

      // Dynamic sort
      const sortParam = request.query.sort || 'newest';
      let orderByClause;
      switch (sortParam) {
        case 'oldest': orderByClause = asc(schema.users.createdAt); break;
        case 'az': orderByClause = asc(schema.users.username); break;
        case 'za': orderByClause = desc(schema.users.username); break;
        default: orderByClause = desc(schema.users.createdAt); break;
      }

      const countResult = db.select({ count: sql<number>`count(*)` })
        .from(schema.users)
        .where(where)
        .get();
      const total = countResult?.count ?? 0;

      const rows = db.select()
        .from(schema.users)
        .where(where)
        .orderBy(orderByClause)
        .limit(pageSize)
        .offset((page - 1) * pageSize)
        .all();

      const response: AdminUserListResponse = {
        users: rows.map(toAdminUser),
        total,
        page,
        pageSize,
      };

      return reply.code(200).send(response);
    },
  );

  // GET /api/admin/users/instances — distinct home instance domains
  app.get('/api/admin/users/instances', { preHandler: [authenticate, requireAdmin] }, async (_request, reply) => {
    const db = getDb();
    const rows = db.selectDistinct({ homeInstance: schema.users.homeInstance })
      .from(schema.users)
      .where(isNotNull(schema.users.homeInstance))
      .all();
    const instances = rows.map(r => r.homeInstance).filter(Boolean) as string[];
    return reply.code(200).send({ instances });
  });

  // PATCH /api/admin/users/:id/role — promote/demote admin
  app.patch<{ Params: { id: string }; Body: { isAdmin: boolean } }>(
    '/api/admin/users/:id/role',
    { preHandler: [authenticate, requireAdmin] },
    async (request, reply) => {
      const { id: targetId } = request.params;
      const { isAdmin } = request.body;

      if (typeof isAdmin !== 'boolean') {
        return sendError(reply, 400, 'field_not_boolean', { field: 'isAdmin' });
      }

      const db = getDb();
      const target = db.select().from(schema.users).where(eq(schema.users.id, targetId)).get();
      if (!target) {
        return sendError(reply, 404, 'user_not_found');
      }
      if (target.isDeleted === 1) {
        return sendError(reply, 400, 'deleted_user_role_change');
      }

      // Promote: block federated users
      if (isAdmin && target.homeInstance) {
        return sendError(reply, 403, 'federated_user_cannot_be_admin');
      }

      // Demote: prevent removing the last admin
      if (!isAdmin && target.isAdmin === 1) {
        const adminCount = db.select({ count: sql<number>`count(*)` })
          .from(schema.users)
          .where(and(eq(schema.users.isAdmin, 1), eq(schema.users.isDeleted, 0)))
          .get();
        if ((adminCount?.count ?? 0) <= 1) {
          return sendError(reply, 400, 'last_admin_cannot_be_demoted');
        }
      }

      db.update(schema.users)
        .set({ isAdmin: isAdmin ? 1 : 0 })
        .where(eq(schema.users.id, targetId))
        .run();

      const updated = db.select().from(schema.users).where(eq(schema.users.id, targetId)).get()!;

      // Broadcast user_updated so the target's UI reflects the isAdmin change
      connectionManager.sendToUser(targetId, {
        type: 'user_updated',
        user: sanitizeUser(updated),
      });

      // An instance admin holds every permission in every space on this
      // instance, so the target's own permissions changed in each space they
      // belong to. Nobody else's did: only the target refetches those spaces.
      if (target.isAdmin !== updated.isAdmin) {
        const spaceIds = db.select({ spaceId: schema.spaceMembers.spaceId })
          .from(schema.spaceMembers)
          .where(eq(schema.spaceMembers.userId, targetId))
          .all()
          .map(m => m.spaceId);
        connectionManager.announceUserAccessChange(targetId, spaceIds);
        for (const spaceId of spaceIds) checkVoicePermissions(spaceId);
      }

      return reply.code(200).send(toAdminUser(updated));
    },
  );

  // POST /api/admin/users/:id/reset-password — generate temporary password
  app.post<{ Params: { id: string } }>(
    '/api/admin/users/:id/reset-password',
    { preHandler: [authenticate, requireAdmin] },
    async (request, reply) => {
      const { id: targetId } = request.params;
      const db = getDb();

      const target = db.select().from(schema.users).where(eq(schema.users.id, targetId)).get();
      if (!target) {
        return sendError(reply, 404, 'user_not_found');
      }
      if (target.isDeleted === 1) {
        return sendError(reply, 400, 'deleted_user_password_reset');
      }
      if (target.homeInstance) {
        return sendError(reply, 400, 'federated_user_password_managed_by_home');
      }

      const temporaryPassword = crypto.randomBytes(12).toString('base64url');
      const hash = await hashPassword(temporaryPassword);

      db.update(schema.users)
        .set({ passwordHash: hash, passwordChangedAt: Date.now() })
        .where(eq(schema.users.id, targetId))
        .run();

      // Force re-auth by disconnecting all sessions
      connectionManager.forceDisconnectUser(targetId);

      const response: AdminResetPasswordResponse = { temporaryPassword };
      return reply.code(200).send(response);
    },
  );

  // DELETE /api/admin/users/:id — tombstone a user account
  app.delete<{ Params: { id: string } }>(
    '/api/admin/users/:id',
    { preHandler: [authenticate, requireAdmin] },
    async (request, reply) => {
      const { id: targetId } = request.params;
      const db = getDb();

      if (targetId === request.userId) {
        return sendError(reply, 400, 'admin_cannot_delete_self');
      }

      const target = db.select().from(schema.users).where(eq(schema.users.id, targetId)).get();
      if (!target) {
        return sendError(reply, 404, 'user_not_found');
      }
      if (target.isDeleted === 1) {
        return sendError(reply, 400, 'user_already_deleted');
      }

      // Check if user owns any spaces
      const ownedSpaces = db.select({ id: schema.spaces.id, name: schema.spaces.name })
        .from(schema.spaces)
        .where(eq(schema.spaces.ownerId, targetId))
        .all();
      if (ownedSpaces.length > 0) {
        // Carries the list of spaces on top of the shared error shape, so the
        // panel can name them; sendError has no slot for extra fields.
        return reply.code(400).send({
          error: ERROR_MESSAGES.user_owns_spaces,
          code: 'user_owns_spaces',
          statusCode: 400,
          ownedSpaces,
        });
      }

      // Collect broadcast targets BEFORE tombstone deletes DB rows
      const { memberSpaceIds, targetUserIds } = collectDeletionBroadcastTargets(targetId);

      const filesToDelete = tombstoneUser(targetId);
      for (const filename of filesToDelete) {
        deleteUploadFile(filename);
      }

      // Broadcast member_left to each space
      for (const spaceId of memberSpaceIds) {
        connectionManager.sendToSpace(spaceId, {
          type: 'member_left',
          spaceId,
          userId: targetId,
        });
      }

      // Broadcast user_updated with sanitized deleted user data
      const deletedRow = getDb().select().from(schema.users).where(eq(schema.users.id, targetId)).get();
      if (deletedRow) {
        const deletedUser = sanitizeUser(deletedRow);
        const userUpdatedEvent = { type: 'user_updated' as const, user: deletedUser };
        for (const uid of targetUserIds) {
          connectionManager.sendToUser(uid, userUpdatedEvent);
        }
      }

      connectionManager.forceDisconnectUser(targetId);

      return reply.code(200).send({ success: true });
    },
  );

  // POST /api/admin/users/:id/ban — ban user from instance (IPs + account sentinel, optional tombstone)
  app.post<{
    Params: { id: string };
    Body: { reason?: string | null; durationDays?: number | null; deleteAccount?: boolean };
  }>(
    '/api/admin/users/:id/ban',
    { preHandler: [authenticate, requireAdmin] },
    async (request, reply) => {
      const { id: targetId } = request.params;
      const { reason, durationDays, deleteAccount } = request.body ?? {};
      const db = getDb();

      if (targetId === request.userId) {
        return sendError(reply, 400, 'cannot_target_self');
      }

      const target = db.select().from(schema.users).where(eq(schema.users.id, targetId)).get();
      if (!target) {
        return sendError(reply, 404, 'user_not_found');
      }
      if (target.isAdmin === 1) {
        return reply.code(400).send({
          error: 'Cannot ban another instance admin. Demote them first.',
          code: 'validation_failed',
          statusCode: 400,
        });
      }

      if (
        durationDays !== undefined
        && durationDays !== null
        && (typeof durationDays !== 'number' || !Number.isFinite(durationDays) || durationDays < 0 || durationDays > 3650)
      ) {
        return sendError(reply, 400, 'validation_failed', { field: 'durationDays', reason: 'must be between 0 and 3650' });
      }

      const normalizedReason = typeof reason === 'string' && reason.trim().length > 0
        ? reason.trim().slice(0, 300)
        : null;
      const normalizedDurationDays = durationDays && durationDays > 0 ? durationDays : null;

      // Collect all known client IPs BEFORE force-disconnecting active sockets
      const rawAddresses: Array<string | null> = [
        ...connectionManager.getUserClientAddresses(targetId),
        getLastKnownUserIp(targetId),
      ];
      const uniqueIps = new Set<string>();
      for (const raw of rawAddresses) {
        const ip = normalizeClientIp(raw);
        if (!ip || ip === '127.0.0.1' || ip === '::1' || !isValidIpOrCidr(ip)) continue;
        uniqueIps.add(ip);
      }

      for (const ip of uniqueIps) {
        banIp({
          ip,
          reason: normalizedReason,
          bannedBy: request.userId,
          sourceUserId: targetId,
          durationDays: normalizedDurationDays,
        });
      }
      const bannedIpsCount = uniqueIps.size;

      // Always register the account sentinel so offline users are blocked too
      banIp({
        ip: `user:${targetId}`,
        reason: normalizedReason,
        bannedBy: request.userId,
        sourceUserId: targetId,
        durationDays: normalizedDurationDays,
      });

      // Revoke active JWTs and kick live WS sessions immediately
      db.update(schema.users)
        .set({ passwordChangedAt: Date.now() })
        .where(eq(schema.users.id, targetId))
        .run();
      connectionManager.forceDisconnectUser(targetId);

      if (deleteAccount === true && target.isDeleted === 0) {
        const ownedSpaces = db.select()
          .from(schema.spaces)
          .where(eq(schema.spaces.ownerId, targetId))
          .all();
        for (const ownedSpace of ownedSpaces) {
          deleteSpaceWithAssets(ownedSpace);
        }

        const { memberSpaceIds, targetUserIds } = collectDeletionBroadcastTargets(targetId);
        const filesToDelete = tombstoneUser(targetId);
        for (const filename of filesToDelete) {
          deleteUploadFile(filename);
        }

        for (const spaceId of memberSpaceIds) {
          connectionManager.sendToSpace(spaceId, {
            type: 'member_left',
            spaceId,
            userId: targetId,
          });
        }

        const deletedRow = db.select().from(schema.users).where(eq(schema.users.id, targetId)).get();
        if (deletedRow) {
          const deletedUser = sanitizeUser(deletedRow);
          const userUpdatedEvent = { type: 'user_updated' as const, user: deletedUser };
          for (const uid of targetUserIds) {
            connectionManager.sendToUser(uid, userUpdatedEvent);
          }
        }
      }

      return reply.code(200).send({
        ok: true,
        bannedIpsCount,
        deletedAccount: Boolean(deleteAccount),
      });
    },
  );

  // DELETE /api/admin/users/:id/ban — remove all instance bans associated with this user
  app.delete<{ Params: { id: string } }>(
    '/api/admin/users/:id/ban',
    { preHandler: [authenticate, requireAdmin] },
    async (request, reply) => {
      const { id: targetId } = request.params;
      const removedCount = unbanUserBySourceId(targetId);
      return reply.code(200).send({ ok: true, removedCount });
    },
  );

  // Test-only: seed federation_peers row directly. STRICTLY gated by NODE_ENV='test'
  // AND ENABLE_TEST_ROUTES='1'. Returns 404 in any other configuration. Used by
  // the two-instance integration harness to wire up matching HMAC secrets between
  // home and remote without running the multi-step approval flow.
  app.post<{ Body: { origin: string; hmacSecret: string; status?: string; instanceName?: string } }>(
    '/api/admin/test/seed-peer',
    async (request, reply) => {
      if (process.env.NODE_ENV !== 'test' || process.env.ENABLE_TEST_ROUTES !== '1') {
        return reply.code(404).send({ error: 'Not Found', statusCode: 404 });
      }
      const { origin, hmacSecret, status, instanceName } = request.body;
      if (typeof origin !== 'string' || !origin.startsWith('http')) {
        return reply.code(400).send({ error: 'origin must be an http(s) URL', statusCode: 400 });
      }
      if (typeof hmacSecret !== 'string' || hmacSecret.length < 32) {
        return reply.code(400).send({ error: 'hmacSecret must be a string ≥32 chars', statusCode: 400 });
      }
      const validStatuses = new Set(['active', 'pending', 'awaiting_approval', 'rejected', 'revoked', 'needs_attention', 'unreachable', 'accepted']);
      if (status !== undefined && !validStatuses.has(status)) {
        return reply.code(400).send({ error: `status must be one of ${[...validStatuses].join(', ')}`, statusCode: 400 });
      }
      const db = getDb();
      const id = crypto.randomUUID();
      db.insert(schema.federationPeers)
        .values({
          id,
          origin,
          instanceName: instanceName ?? null,
          hmacSecret,
          status: status ?? 'active',
          consecutiveFailures: 0,
          consecutiveAuthFailures: 0,
          lastSyncedAt: 0,
          nonceSupported: 1,
          autoRotateIntervalDays: 90,
          createdAt: Date.now(),
        })
        .onConflictDoUpdate({
          target: schema.federationPeers.origin,
          set: { hmacSecret, status: status ?? 'active', instanceName: instanceName ?? null },
        })
        .run();
      return reply.code(200).send({ ok: true, id });
    },
  );

  // ─── Space File Retention Authorization ─────────────────────────────────

  app.get('/api/admin/spaces/retention', { preHandler: [authenticate, requireAdmin] }, async (_request, reply) => {
    const db = getDb();
    const rows = db.select({
      id: schema.spaces.id,
      name: schema.spaces.name,
      ownerId: schema.spaces.ownerId,
      allowFileRetention: schema.spaces.allowFileRetention,
      fileRetentionEnabled: schema.spaces.fileRetentionEnabled,
      createdAt: schema.spaces.createdAt,
    })
      .from(schema.spaces)
      .orderBy(asc(schema.spaces.name))
      .all();

    const memberCounts = db.select({
      spaceId: schema.spaceMembers.spaceId,
      count: sql<number>`count(*)`,
    })
      .from(schema.spaceMembers)
      .groupBy(schema.spaceMembers.spaceId)
      .all();
    const countMap = new Map(memberCounts.map((m) => [m.spaceId, Number(m.count)]));

    const ownerIds = Array.from(new Set(rows.map((r) => r.ownerId).filter(Boolean)));
    const owners = ownerIds.length > 0
      ? db.select({ id: schema.users.id, username: schema.users.username })
        .from(schema.users)
        .where(inArray(schema.users.id, ownerIds))
        .all()
      : [];
    const ownerMap = new Map(owners.map((o) => [o.id, o.username]));

    return reply.code(200).send({
      spaces: rows.map((r) => ({
        id: r.id,
        name: r.name,
        allowFileRetention: r.allowFileRetention === 1,
        fileRetentionEnabled: r.fileRetentionEnabled === 1,
        memberCount: countMap.get(r.id) ?? 0,
        ownerUsername: ownerMap.get(r.ownerId) ?? null,
        createdAt: r.createdAt,
      })),
    });
  });

  app.delete<{ Params: { spaceId: string } }>(
    '/api/admin/spaces/:spaceId',
    { preHandler: [authenticate, requireAdmin] },
    async (request, reply) => {
      const { spaceId } = request.params;
      const db = getDb();

      const space = db.select().from(schema.spaces).where(eq(schema.spaces.id, spaceId)).get();
      if (!space) {
        return sendError(reply, 404, 'space_not_found');
      }

      deleteSpaceWithAssets(space);

      return reply.code(200).send({ success: true });
    },
  );

  app.patch<{ Params: { spaceId: string }; Body: { allowFileRetention?: boolean } }>(
    '/api/admin/spaces/:spaceId/retention',
    { preHandler: [authenticate, requireAdmin] },
    async (request, reply) => {
      const { spaceId } = request.params;
      const { allowFileRetention } = request.body ?? {};
      if (typeof allowFileRetention !== 'boolean') {
        return sendError(reply, 400, 'field_not_boolean', { field: 'allowFileRetention' });
      }
      const db = getDb();
      const existing = db.select().from(schema.spaces).where(eq(schema.spaces.id, spaceId)).get();
      if (!existing) {
        return sendError(reply, 404, 'space_not_found');
      }

      db.update(schema.spaces)
        .set({
          allowFileRetention: allowFileRetention ? 1 : 0,
          // Revoking instance permission also disables retention on the space
          ...(allowFileRetention ? {} : { fileRetentionEnabled: 0 }),
        })
        .where(eq(schema.spaces.id, spaceId))
        .run();

      const updated = db.select().from(schema.spaces).where(eq(schema.spaces.id, spaceId)).get()!;
      connectionManager.sendToSpace(spaceId, {
        type: 'space_updated',
        space: {
          id: updated.id,
          name: updated.name,
          icon: updated.icon,
          banner: updated.banner,
          avatarColor: (updated.avatarColor ?? null) as Space['avatarColor'],
          ownerId: updated.ownerId,
          ownerTitle: updated.ownerTitle ?? null,
          inviteCode: updated.inviteCode,
          visibility: (updated.visibility ?? 'private') as Space['visibility'],
          directoryListed: updated.directoryListed === 1,
          description: updated.description ?? null,
          audioBitrateKbps: updated.audioBitrateKbps ?? null,
          maxAudioBitrateKbps: updated.maxAudioBitrateKbps ?? null,
          allowMusicMode: updated.allowMusicMode === null || updated.allowMusicMode === undefined ? null : updated.allowMusicMode === 1,
          allowStereoAudio: updated.allowStereoAudio === null || updated.allowStereoAudio === undefined ? null : updated.allowStereoAudio === 1,
          allowFileRetention: updated.allowFileRetention === 1,
          fileRetentionEnabled: updated.fileRetentionEnabled === 1,
          createdAt: updated.createdAt,
        },
      });

      return reply.code(200).send({
        id: updated.id,
        name: updated.name,
        allowFileRetention: updated.allowFileRetention === 1,
        fileRetentionEnabled: updated.fileRetentionEnabled === 1,
      });
    },
  );

  // Test-only: run one pull from a peer now, then the retry tick, and return
  // what the pull did. Gated exactly like seed-peer above. The two-instance
  // e2e suites use it so a pull happens when the test says, not on the
  // periodic timer.
  app.post<{ Body: { peerOrigin: string; contexts?: string[]; retryAt?: number } }>(
    '/api/admin/test/federation/resync',
    async (request, reply) => {
      if (process.env.NODE_ENV !== 'test' || process.env.ENABLE_TEST_ROUTES !== '1') {
        return reply.code(404).send({ error: 'Not Found', statusCode: 404 });
      }
      const { peerOrigin, contexts, retryAt } = request.body ?? {};
      if (typeof peerOrigin !== 'string') {
        return reply.code(400).send({ error: 'peerOrigin is required', statusCode: 400 });
      }
      const { ALL_SYNC_CONTEXTS, processSyncRetryTick, syncPeerMutationLog } = await import('../utils/federationSync.js');
      const wanted = Array.isArray(contexts)
        ? ALL_SYNC_CONTEXTS.filter(context => contexts.includes(context))
        : ALL_SYNC_CONTEXTS;
      const peer = getDb().select({ id: schema.federationPeers.id })
        .from(schema.federationPeers)
        .where(eq(schema.federationPeers.origin, peerOrigin))
        .get();
      if (!peer) return reply.code(404).send({ error: 'No such peer', statusCode: 404 });
      const result = await syncPeerMutationLog(peer.id, 'manual', wanted);
      const retried = await processSyncRetryTick(typeof retryAt === 'number' ? retryAt : Date.now());
      return reply.code(200).send({ result, retried });
    },
  );

  // Test-only: bind a verified homeUserId on a test-registered federated user row
  // when the loopback harness uses non-resolving `.test.local` domains where S2S
  // attach-proof callbacks cannot dial `https://home.test.local`.
  app.post<{ Body: { userId: string; homeInstance: string; homeUserId: string } }>(
    '/api/admin/test/bind-home-identity',
    async (request, reply) => {
      if (process.env.NODE_ENV !== 'test' || process.env.ENABLE_TEST_ROUTES !== '1') {
        return reply.code(404).send({ error: 'Not Found', statusCode: 404 });
      }
      const { userId, homeInstance, homeUserId } = request.body ?? {};
      if (typeof userId !== 'string' || typeof homeInstance !== 'string' || typeof homeUserId !== 'string') {
        return reply.code(400).send({ error: 'userId, homeInstance and homeUserId are required', statusCode: 400 });
      }
      getDb()
        .update(schema.users)
        .set({ homeInstance, homeUserId })
        .where(eq(schema.users.id, userId))
        .run();
      return reply.code(200).send({ ok: true });
    },
  );
}
