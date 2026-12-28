import type { FastifyInstance } from 'fastify';
import { and, desc, eq, inArray, lt } from 'drizzle-orm';
import type {
  AuditLogActorSummary,
  AuditLogCategory,
  SpaceAuditLogEntry,
  SpaceAuditLogsResponse,
} from '@backspace/shared';
import { getDb, schema } from '../db/index.js';
import { authenticate } from '../utils/auth.js';
import { hasPermission, PermissionBits } from '../utils/permissions.js';
import { sendError } from '../utils/httpErrors.js';
import { AUDIT_LOG_RETENTION_DAYS, pruneExpiredAuditLogs } from '../utils/auditLog.js';

const VALID_CATEGORIES = new Set<AuditLogCategory>([
  'message',
  'channel',
  'voice',
  'space',
  'member',
  'profile',
]);

export async function auditLogRoutes(app: FastifyInstance): Promise<void> {
  app.get<{
    Params: { spaceId: string };
    Querystring: {
      category?: string;
      action?: string;
      actorId?: string;
      search?: string;
      limit?: string;
      before?: string;
    };
  }>(
    '/api/spaces/:spaceId/audit-logs',
    { preHandler: authenticate },
    async (request, reply) => {
      const { spaceId } = request.params;
      const userId = request.userId!;
      const db = getDb();

      const space = db
        .select({ id: schema.spaces.id, ownerId: schema.spaces.ownerId })
        .from(schema.spaces)
        .where(eq(schema.spaces.id, spaceId))
        .get();

      if (!space) {
        return sendError(reply, 404, 'space_not_found');
      }

      const isAdmin = db
        .select({ isAdmin: schema.users.isAdmin })
        .from(schema.users)
        .where(eq(schema.users.id, userId))
        .get()?.isAdmin === 1;

      const canView =
        isAdmin
        || space.ownerId === userId
        || hasPermission(userId, spaceId, PermissionBits.VIEW_AUDIT_LOG)
        || hasPermission(userId, spaceId, PermissionBits.MANAGE_SPACE)
        || hasPermission(userId, spaceId, PermissionBits.ADMINISTRATOR);

      if (!canView) {
        return sendError(reply, 403, 'forbidden');
      }

      // Enforce 15-day retention on query
      pruneExpiredAuditLogs(false);

      const rawCategory = request.query?.category;
      const category = rawCategory && VALID_CATEGORIES.has(rawCategory as AuditLogCategory)
        ? (rawCategory as AuditLogCategory)
        : null;
      const action = typeof request.query?.action === 'string' && request.query.action.trim()
        ? request.query.action.trim()
        : null;
      const actorId = typeof request.query?.actorId === 'string' && request.query.actorId.trim()
        ? request.query.actorId.trim()
        : null;
      const search = typeof request.query?.search === 'string' && request.query.search.trim()
        ? request.query.search.trim().toLowerCase()
        : null;
      const before = request.query?.before ? Number(request.query.before) : null;
      const limit = Math.max(10, Math.min(100, Number(request.query?.limit) || 50));

      const conditions = [eq(schema.spaceAuditLogs.spaceId, spaceId)];
      if (category) conditions.push(eq(schema.spaceAuditLogs.category, category));
      if (action) conditions.push(eq(schema.spaceAuditLogs.action, action));
      if (actorId) conditions.push(eq(schema.spaceAuditLogs.actorId, actorId));
      if (before && Number.isFinite(before) && before > 0) {
        conditions.push(lt(schema.spaceAuditLogs.createdAt, before));
      }

      // Fetch extra rows when search filtering in-memory so pagination stays smooth
      const fetchLimit = search ? 300 : limit + 1;
      const rawRows = db
        .select()
        .from(schema.spaceAuditLogs)
        .where(and(...conditions))
        .orderBy(desc(schema.spaceAuditLogs.createdAt))
        .limit(fetchLimit)
        .all();

      const actorIds = Array.from(
        new Set(rawRows.map((r) => r.actorId).filter((id): id is string => Boolean(id))),
      );
      const actorMap = new Map<string, AuditLogActorSummary>();
      if (actorIds.length > 0) {
        const users = db
          .select({
            id: schema.users.id,
            username: schema.users.username,
            displayName: schema.users.displayName,
            avatar: schema.users.avatar,
            avatarColor: schema.users.avatarColor,
          })
          .from(schema.users)
          .where(inArray(schema.users.id, actorIds))
          .all();
        for (const u of users) {
          actorMap.set(u.id, {
            id: u.id,
            username: u.username,
            displayName: u.displayName ?? null,
            avatar: u.avatar ?? null,
            avatarColor: u.avatarColor ?? null,
          });
        }
      }

      let mapped: SpaceAuditLogEntry[] = rawRows.map((r) => {
        let parsedMeta: Record<string, unknown> | null = null;
        if (r.metadata) {
          try {
            parsedMeta = JSON.parse(r.metadata) as Record<string, unknown>;
          } catch {
            parsedMeta = null;
          }
        }
        return {
          id: r.id,
          spaceId: r.spaceId,
          actorId: r.actorId ?? null,
          actor: r.actorId ? (actorMap.get(r.actorId) ?? null) : null,
          category: (VALID_CATEGORIES.has(r.category as AuditLogCategory) ? r.category : 'space') as AuditLogCategory,
          action: r.action,
          targetType: r.targetType ?? null,
          targetId: r.targetId ?? null,
          targetLabel: r.targetLabel ?? null,
          summary: r.summary ?? null,
          metadata: parsedMeta,
          createdAt: r.createdAt,
        };
      });

      const hasFullChannelAccess =
        isAdmin
        || space.ownerId === userId
        || hasPermission(userId, spaceId, PermissionBits.ADMINISTRATOR);
      const visibleChannelCache = new Map<string, boolean>();
      const canSeeChannel = (channelId: string): boolean => {
        if (hasFullChannelAccess) return true;
        const cached = visibleChannelCache.get(channelId);
        if (cached !== undefined) return cached;
        const ch = db
          .select({ id: schema.channels.id })
          .from(schema.channels)
          .where(and(eq(schema.channels.id, channelId), eq(schema.channels.spaceId, spaceId)))
          .get();
        // Deleted channels have no row left; allow viewing historical log unless channel exists and is hidden
        const allowed = !ch || hasPermission(userId, spaceId, PermissionBits.VIEW_CHANNEL, channelId);
        visibleChannelCache.set(channelId, allowed);
        return allowed;
      };

      mapped = mapped.filter((entry) => {
        if (entry.targetType === 'channel' && entry.targetId && !canSeeChannel(entry.targetId)) {
          return false;
        }
        const meta = entry.metadata;
        if (meta) {
          for (const key of ['channelId', 'fromChannelId', 'toChannelId'] as const) {
            const cid = meta[key];
            if (typeof cid === 'string' && cid.length > 0 && !canSeeChannel(cid)) {
              return false;
            }
          }
        }
        return true;
      });

      if (search) {
        mapped = mapped.filter((entry) => {
          const hay = [
            entry.targetLabel ?? '',
            entry.summary ?? '',
            entry.action,
            entry.actor?.displayName ?? '',
            entry.actor?.username ?? '',
            entry.metadata ? JSON.stringify(entry.metadata) : '',
          ]
            .join(' ')
            .toLowerCase();
          return hay.includes(search);
        });
      }

      const hasMore = mapped.length > limit;
      const logs = mapped.slice(0, limit);

      const response: SpaceAuditLogsResponse = {
        logs,
        retentionDays: AUDIT_LOG_RETENTION_DAYS,
        hasMore,
      };
      return reply.code(200).send(response);
    },
  );
}
