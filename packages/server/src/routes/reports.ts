import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { desc, eq, inArray } from 'drizzle-orm';
import type {
  CreateReportRequest,
  InstanceReport,
  InstanceReportUserSummary,
  ReportReason,
  ReportStatus,
  UpdateReportRequest,
} from '@backspace/shared';
import { getDb, schema } from '../db/index.js';
import { authenticate, requireAdmin } from '../utils/auth.js';
import { hasPermission, isDmMember, PermissionBits } from '../utils/permissions.js';
import { sendError } from '../utils/httpErrors.js';
import { connectionManager } from '../ws/handler.js';

const VALID_REASONS = new Set<ReportReason>([
  'spam',
  'harassment',
  'hate_speech',
  'nsfw',
  'impersonation',
  'foi_paia',
  'trava_zap',
  'other',
]);

const VALID_STATUSES = new Set<ReportStatus>(['open', 'resolved', 'dismissed']);

function loadUserSummaries(userIds: string[]): Map<string, InstanceReportUserSummary> {
  const unique = Array.from(new Set(userIds.filter(Boolean)));
  const map = new Map<string, InstanceReportUserSummary>();
  if (unique.length === 0) return map;

  const db = getDb();
  const rows = db
    .select({
      id: schema.users.id,
      username: schema.users.username,
      displayName: schema.users.displayName,
      avatar: schema.users.avatar,
      avatarColor: schema.users.avatarColor,
    })
    .from(schema.users)
    .where(inArray(schema.users.id, unique))
    .all();

  for (const row of rows) {
    map.set(row.id, {
      id: row.id,
      username: row.username,
      displayName: row.displayName ?? null,
      avatar: row.avatar ?? null,
      avatarColor: row.avatarColor ?? null,
    });
  }
  return map;
}

export async function reportRoutes(app: FastifyInstance): Promise<void> {
  // ─── Submit a report (any authenticated user) ──────────────────────────────
  app.post<{ Body: CreateReportRequest }>(
    '/api/reports',
    {
      preHandler: authenticate,
      config: {
        rateLimit: {
          max: 10,
          timeWindow: '15 minutes',
          keyGenerator: (request) => request.userId || request.ip,
        },
      },
    },
    async (request, reply) => {
      const body = request.body;
      if (!body || (body.targetType !== 'message' && body.targetType !== 'user')) {
        return sendError(reply, 400, 'validation_failed');
      }

      const reason = typeof body.reason === 'string' && VALID_REASONS.has(body.reason as ReportReason)
        ? (body.reason as ReportReason)
        : 'other';

      const details = typeof body.details === 'string'
        ? body.details.trim().slice(0, 1000) || null
        : null;

      let targetUserId = typeof body.targetUserId === 'string' && body.targetUserId.trim()
        ? body.targetUserId.trim()
        : null;
      const targetMessageId = typeof body.targetMessageId === 'string' && body.targetMessageId.trim()
        ? body.targetMessageId.trim()
        : null;
      let channelId = typeof body.channelId === 'string' && body.channelId.trim()
        ? body.channelId.trim()
        : null;
      let spaceId = typeof body.spaceId === 'string' && body.spaceId.trim()
        ? body.spaceId.trim()
        : null;
      let messageSnapshot = typeof body.messageSnapshot === 'string'
        ? body.messageSnapshot.trim().slice(0, 1000) || null
        : null;

      const db = getDb();

      if (body.targetType === 'message' && !targetMessageId) {
        return sendError(reply, 400, 'validation_failed');
      }
      if (body.targetType === 'user' && !targetUserId) {
        return sendError(reply, 400, 'validation_failed');
      }

      // Resolve snapshot/metadata authoritatively from local DB when reporting a message.
      // Never trust client-supplied targetUserId, channelId, spaceId, or messageSnapshot for local messages.
      if (targetMessageId) {
        const channelMsg = db
          .select({
            id: schema.messages.id,
            channelId: schema.messages.channelId,
            userId: schema.messages.userId,
            content: schema.messages.content,
          })
          .from(schema.messages)
          .where(eq(schema.messages.id, targetMessageId))
          .get();

        if (channelMsg) {
          const ch = db
            .select({ spaceId: schema.channels.spaceId })
            .from(schema.channels)
            .where(eq(schema.channels.id, channelMsg.channelId))
            .get();
          if (
            !ch
            || !hasPermission(request.userId!, ch.spaceId, PermissionBits.VIEW_CHANNEL, channelMsg.channelId)
            || !hasPermission(request.userId!, ch.spaceId, PermissionBits.READ_MESSAGE_HISTORY, channelMsg.channelId)
          ) {
            return sendError(reply, 403, 'forbidden');
          }
          channelId = channelMsg.channelId;
          targetUserId = channelMsg.userId;
          messageSnapshot = (channelMsg.content ?? '').slice(0, 1000) || null;
          spaceId = ch.spaceId;
        } else {
          const dmMsg = db
            .select({
              id: schema.dmMessages.id,
              dmChannelId: schema.dmMessages.dmChannelId,
              userId: schema.dmMessages.userId,
              content: schema.dmMessages.content,
            })
            .from(schema.dmMessages)
            .where(eq(schema.dmMessages.id, targetMessageId))
            .get();

          if (dmMsg) {
            if (!isDmMember(dmMsg.dmChannelId, request.userId!)) {
              return sendError(reply, 403, 'forbidden');
            }
            channelId = dmMsg.dmChannelId;
            targetUserId = dmMsg.userId;
            messageSnapshot = (dmMsg.content ?? '').slice(0, 1000) || null;
            spaceId = null;
          } else {
            return sendError(reply, 404, 'message_not_found');
          }
        }
      } else {
        // User reports must not carry forged message snapshots
        messageSnapshot = null;
      }

      // Verify target user exists locally if specified (avoid FK failure)
      if (targetUserId) {
        const exists = db
          .select({ id: schema.users.id })
          .from(schema.users)
          .where(eq(schema.users.id, targetUserId))
          .get();
        if (!exists) {
          targetUserId = null;
        }
      }

      const id = crypto.randomUUID();
      const now = Date.now();
      const reporterId = request.userId!;
      db.insert(schema.instanceReports)
        .values({
          id,
          reporterId,
          targetType: body.targetType,
          targetUserId,
          targetMessageId,
          channelId,
          spaceId,
          reason,
          details,
          messageSnapshot,
          status: 'open',
          createdAt: now,
        })
        .run();

      const usersMap = loadUserSummaries([reporterId, targetUserId ?? '']);
      const report: InstanceReport = {
        id,
        reporterId,
        reporter: usersMap.get(reporterId) ?? null,
        targetType: body.targetType,
        targetUserId,
        targetUser: targetUserId ? (usersMap.get(targetUserId) ?? null) : null,
        targetMessageId,
        channelId,
        spaceId,
        reason,
        details,
        messageSnapshot,
        status: 'open',
        resolvedBy: null,
        resolver: null,
        resolutionNote: null,
        createdAt: now,
        resolvedAt: null,
      };

      // Notify all connected instance admins in real time so they don't have to poll the panel
      const admins = db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(eq(schema.users.isAdmin, 1))
        .all();
      for (const admin of admins) {
        connectionManager.sendToUser(admin.id, { type: 'report_created', report });
      }

      // Omit messageSnapshot from reporter response to prevent any data echoing
      return reply.code(201).send({ ...report, messageSnapshot: null });
    },
  );

  // ─── Admin: list reports ───────────────────────────────────────────────────
  app.get<{ Querystring: { status?: string } }>(
    '/api/admin/reports',
    { preHandler: [authenticate, requireAdmin] },
    async (request, reply) => {
      const db = getDb();
      const rawStatus = request.query?.status;
      const filterStatus = rawStatus && VALID_STATUSES.has(rawStatus as ReportStatus)
        ? (rawStatus as ReportStatus)
        : null;

      const allRows = db
        .select()
        .from(schema.instanceReports)
        .orderBy(desc(schema.instanceReports.createdAt))
        .limit(200)
        .all();

      const openCount = allRows.filter((r) => r.status === 'open').length;
      const rows = filterStatus ? allRows.filter((r) => r.status === filterStatus) : allRows;

      const userIds: string[] = [];
      for (const r of rows) {
        userIds.push(r.reporterId);
        if (r.targetUserId) userIds.push(r.targetUserId);
        if (r.resolvedBy) userIds.push(r.resolvedBy);
      }
      const usersMap = loadUserSummaries(userIds);

      const reports: InstanceReport[] = rows.map((r) => ({
        id: r.id,
        reporterId: r.reporterId,
        reporter: usersMap.get(r.reporterId) ?? null,
        targetType: (r.targetType === 'user' ? 'user' : 'message'),
        targetUserId: r.targetUserId ?? null,
        targetUser: r.targetUserId ? (usersMap.get(r.targetUserId) ?? null) : null,
        targetMessageId: r.targetMessageId ?? null,
        channelId: r.channelId ?? null,
        spaceId: r.spaceId ?? null,
        reason: r.reason,
        details: r.details ?? null,
        messageSnapshot: r.messageSnapshot ?? null,
        status: (VALID_STATUSES.has(r.status as ReportStatus) ? r.status : 'open') as ReportStatus,
        resolvedBy: r.resolvedBy ?? null,
        resolver: r.resolvedBy ? (usersMap.get(r.resolvedBy) ?? null) : null,
        resolutionNote: r.resolutionNote ?? null,
        createdAt: r.createdAt,
        resolvedAt: r.resolvedAt ?? null,
      }));

      return reply.code(200).send({ reports, openCount });
    },
  );

  // ─── Admin: update report status / note ────────────────────────────────────
  app.patch<{ Params: { id: string }; Body: UpdateReportRequest }>(
    '/api/admin/reports/:id',
    { preHandler: [authenticate, requireAdmin] },
    async (request, reply) => {
      const { id } = request.params;
      const body = request.body;
      if (!body || !VALID_STATUSES.has(body.status)) {
        return sendError(reply, 400, 'validation_failed');
      }

      const db = getDb();
      const existing = db
        .select()
        .from(schema.instanceReports)
        .where(eq(schema.instanceReports.id, id))
        .get();

      if (!existing) {
        return sendError(reply, 404, 'not_found');
      }

      const note = body.resolutionNote === undefined
        ? existing.resolutionNote
        : (typeof body.resolutionNote === 'string' ? body.resolutionNote.trim().slice(0, 1000) || null : null);

      const resolvedAt = body.status === 'open' ? null : Date.now();
      const resolvedBy = body.status === 'open' ? null : request.userId!;

      db.update(schema.instanceReports)
        .set({
          status: body.status,
          resolutionNote: note,
          resolvedBy,
          resolvedAt,
        })
        .where(eq(schema.instanceReports.id, id))
        .run();

      const usersMap = loadUserSummaries([
        existing.reporterId,
        existing.targetUserId ?? '',
        resolvedBy ?? '',
      ]);

      const updated: InstanceReport = {
        id: existing.id,
        reporterId: existing.reporterId,
        reporter: usersMap.get(existing.reporterId) ?? null,
        targetType: existing.targetType === 'user' ? 'user' : 'message',
        targetUserId: existing.targetUserId ?? null,
        targetUser: existing.targetUserId ? (usersMap.get(existing.targetUserId) ?? null) : null,
        targetMessageId: existing.targetMessageId ?? null,
        channelId: existing.channelId ?? null,
        spaceId: existing.spaceId ?? null,
        reason: existing.reason,
        details: existing.details ?? null,
        messageSnapshot: existing.messageSnapshot ?? null,
        status: body.status,
        resolvedBy,
        resolver: resolvedBy ? (usersMap.get(resolvedBy) ?? null) : null,
        resolutionNote: note ?? null,
        createdAt: existing.createdAt,
        resolvedAt,
      };

      return reply.code(200).send(updated);
    },
  );

  // ─── Admin: delete report ──────────────────────────────────────────────────
  app.delete<{ Params: { id: string } }>(
    '/api/admin/reports/:id',
    { preHandler: [authenticate, requireAdmin] },
    async (request, reply) => {
      const db = getDb();
      db.delete(schema.instanceReports)
        .where(eq(schema.instanceReports.id, request.params.id))
        .run();
      return reply.code(200).send({ ok: true });
    },
  );
}
