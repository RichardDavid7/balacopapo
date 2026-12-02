import type { FastifyInstance, FastifyReply } from 'fastify';
import { and, eq, isNull } from 'drizzle-orm';
import {
  isMuteActive,
  isNotificationLevel,
  isNotificationMuteDuration,
  NOTIFICATION_MUTE_DURATION_MS,
  type NotificationLevel,
  type NotificationMuteDuration,
  type NotificationSetting,
  type NotificationSettingsResponse,
  type UpdateNotificationSettingRequest,
} from '@backspace/shared';
import { getDb, schema } from '../db/index.js';
import { authenticate } from '../utils/auth.js';
import { computePermissions, isMember, PermissionBits } from '../utils/permissions.js';
import { sendError } from '../utils/httpErrors.js';
import { connectionManager } from '../ws/handler.js';

/**
 * Per-space, per-category, and per-channel notification settings of the signed-in user.
 *
 * Hierarchy (inverse override): Channel -> Category -> Space -> Default.
 * Every change is pushed to the user's other sessions on this instance as
 * `notification_settings_updated`.
 */

type SettingRow = typeof schema.notificationSettings.$inferSelect;

interface SettingState {
  suppressEveryone: boolean;
  suppressRoles: boolean;
  suppressDirect: boolean;
  level: NotificationLevel | null;
  muted: boolean;
  mutedUntil: number | null;
}

export function rowToNotificationSetting(row: SettingRow): NotificationSetting {
  const result: NotificationSetting = {
    suppressEveryone: row.suppressEveryone === 1,
    suppressRoles: row.suppressRoles === 1,
    spaceId: row.spaceId,
    channelId: row.channelId ?? null,
    level: isNotificationLevel(row.level) ? row.level : null,
    muted: row.muted === 1,
    mutedUntil: row.muted === 1 ? row.mutedUntil ?? null : null,
    updatedAt: row.updatedAt,
  };
  if (row.suppressDirect === 1) result.suppressDirect = true;
  if (row.categoryId) result.categoryId = row.categoryId;
  return result;
}

type SettingChange = {
  level: NotificationLevel | null | undefined;
  mute: NotificationMuteDuration | null | undefined;
  suppressEveryone?: boolean;
  suppressRoles?: boolean;
  suppressDirect?: boolean;
};

type ParsedBody =
  | ({ ok: true } & SettingChange)
  | { ok: false };

/** Validates a PATCH body. At least one known field, each of the right shape. */
export function parseUpdateBody(body: unknown): ParsedBody {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { ok: false };
  const input = body as Record<string, unknown>;
  const validators = {
    level: (value: unknown) => value === null || isNotificationLevel(value),
    mute: (value: unknown) => value === null || isNotificationMuteDuration(value),
    suppressEveryone: (value: unknown) => typeof value === 'boolean',
    suppressRoles: (value: unknown) => typeof value === 'boolean',
    suppressDirect: (value: unknown) => typeof value === 'boolean',
  };
  const fields = (Object.keys(validators) as (keyof typeof validators)[])
    .filter(field => Object.prototype.hasOwnProperty.call(input, field));
  if (fields.length === 0) return { ok: false };
  for (const field of fields) {
    if (!validators[field](input[field])) return { ok: false };
  }
  return {
    ok: true,
    level: input.level as NotificationLevel | null | undefined,
    mute: input.mute as NotificationMuteDuration | null | undefined,
    suppressEveryone: input.suppressEveryone as boolean | undefined,
    suppressRoles: input.suppressRoles as boolean | undefined,
    suppressDirect: input.suppressDirect as boolean | undefined,
  };
}

/**
 * The state after applying a change to the stored one. A mute that already
 * ended is read as no mute, so it never survives into the new row.
 */
export function applyUpdate(
  existing: SettingRow | undefined,
  change: SettingChange,
  now: number,
): SettingState {
  const stored = existing ? rowToNotificationSetting(existing) : null;
  const level = change.level !== undefined ? change.level : stored?.level ?? null;

  let muted = isMuteActive(stored, now);
  let mutedUntil = muted ? stored?.mutedUntil ?? null : null;
  if (change.mute === null) {
    muted = false;
    mutedUntil = null;
  } else if (change.mute !== undefined) {
    muted = true;
    mutedUntil = change.mute === 'indefinite' ? null : now + NOTIFICATION_MUTE_DURATION_MS[change.mute];
  }

  return {
    level,
    muted,
    mutedUntil,
    suppressEveryone: change.suppressEveryone ?? stored?.suppressEveryone ?? false,
    suppressRoles: change.suppressRoles ?? stored?.suppressRoles ?? false,
    suppressDirect: change.suppressDirect ?? stored?.suppressDirect ?? false,
  };
}

function rowWhere(userId: string, spaceId: string, channelId: string | null, categoryId: string | null) {
  const t = schema.notificationSettings;
  if (channelId !== null) {
    return and(eq(t.userId, userId), eq(t.channelId, channelId));
  }
  if (categoryId !== null) {
    return and(eq(t.userId, userId), eq(t.categoryId, categoryId));
  }
  return and(eq(t.userId, userId), eq(t.spaceId, spaceId), isNull(t.channelId), isNull(t.categoryId));
}

function findRow(
  userId: string,
  spaceId: string,
  channelId: string | null,
  categoryId: string | null,
): SettingRow | undefined {
  const db = getDb();
  return db.select().from(schema.notificationSettings)
    .where(rowWhere(userId, spaceId, channelId, categoryId))
    .get();
}

function storeSetting(
  userId: string,
  spaceId: string,
  channelId: string | null,
  categoryId: string | null,
  change: SettingChange,
): NotificationSetting {
  const db = getDb();
  const t = schema.notificationSettings;
  return db.transaction(() => {
    const existing = findRow(userId, spaceId, channelId, categoryId);
    const now = Date.now();
    const next = applyUpdate(existing, change, now);
    const updatedAt = Math.max(now, (existing?.updatedAt ?? 0) + 1);

    const isEmpty =
      next.level === null
      && !next.muted
      && !next.suppressEveryone
      && !next.suppressRoles
      && !next.suppressDirect;

    const toResponse = (): NotificationSetting => {
      const out: NotificationSetting = {
        suppressEveryone: next.suppressEveryone,
        suppressRoles: next.suppressRoles,
        spaceId,
        channelId,
        level: next.level,
        muted: next.muted,
        mutedUntil: next.mutedUntil,
        updatedAt,
      };
      if (next.suppressDirect) out.suppressDirect = true;
      if (categoryId) out.categoryId = categoryId;
      return out;
    };

    if (isEmpty) {
      if (existing) {
        db.delete(t).where(rowWhere(userId, spaceId, channelId, categoryId)).run();
      }
      return toResponse();
    }

    const values = {
      suppressEveryone: next.suppressEveryone ? 1 : 0,
      suppressRoles: next.suppressRoles ? 1 : 0,
      suppressDirect: next.suppressDirect ? 1 : 0,
      level: next.level,
      muted: next.muted ? 1 : 0,
      mutedUntil: next.mutedUntil,
      updatedAt,
    };
    if (existing) {
      db.update(t)
        .set(values)
        .where(rowWhere(userId, spaceId, channelId, categoryId))
        .run();
    } else {
      db.insert(t).values({ userId, spaceId, channelId, categoryId, ...values }).run();
    }
    return toResponse();
  });
}

function canViewChannel(userId: string, spaceId: string, channelId: string): boolean {
  const perms = computePermissions(userId, spaceId, channelId);
  return (perms & PermissionBits.VIEW_CHANNEL) !== 0n || (perms & PermissionBits.ADMINISTRATOR) !== 0n;
}

function respondWithSetting(reply: FastifyReply, userId: string, setting: NotificationSetting): FastifyReply {
  connectionManager.sendToUser(userId, { type: 'notification_settings_updated', setting });
  return reply.code(200).send(setting);
}

export async function notificationSettingsRoutes(app: FastifyInstance): Promise<void> {
  // GET /api/users/@me/notification-settings
  app.get('/api/users/@me/notification-settings', { preHandler: authenticate }, async (request, reply) => {
    const db = getDb();
    const rows = db.select().from(schema.notificationSettings)
      .where(eq(schema.notificationSettings.userId, request.userId))
      .all();

    const memberOf = new Map<string, boolean>();
    const settings: NotificationSetting[] = [];
    for (const row of rows) {
      let member = memberOf.get(row.spaceId);
      if (member === undefined) {
        member = isMember(row.spaceId, request.userId);
        memberOf.set(row.spaceId, member);
      }
      if (!member) continue;
      if (row.channelId !== null && !canViewChannel(request.userId, row.spaceId, row.channelId)) continue;
      settings.push(rowToNotificationSetting(row));
    }

    const body: NotificationSettingsResponse = { settings };
    return reply.code(200).send(body);
  });

  // PATCH /api/spaces/:spaceId/notification-settings
  app.patch<{ Params: { spaceId: string }; Body: UpdateNotificationSettingRequest }>(
    '/api/spaces/:spaceId/notification-settings',
    { preHandler: authenticate },
    async (request, reply) => {
      const { spaceId } = request.params;
      const parsed = parseUpdateBody(request.body);
      if (!parsed.ok) return sendError(reply, 400, 'validation_failed');

      const db = getDb();
      const space = db.select({ id: schema.spaces.id }).from(schema.spaces)
        .where(eq(schema.spaces.id, spaceId)).get();
      if (!space) return sendError(reply, 404, 'space_not_found');
      if (!isMember(spaceId, request.userId)) return sendError(reply, 403, 'not_space_member');

      const setting = storeSetting(request.userId, spaceId, null, null, parsed);
      return respondWithSetting(reply, request.userId, setting);
    },
  );

  // PATCH /api/categories/:categoryId/notification-settings
  app.patch<{ Params: { categoryId: string }; Body: UpdateNotificationSettingRequest }>(
    '/api/categories/:categoryId/notification-settings',
    { preHandler: authenticate },
    async (request, reply) => {
      const { categoryId } = request.params;
      const parsed = parseUpdateBody(request.body);
      if (!parsed.ok) return sendError(reply, 400, 'validation_failed');

      const db = getDb();
      const category = db.select({ id: schema.channelCategories.id, spaceId: schema.channelCategories.spaceId })
        .from(schema.channelCategories)
        .where(eq(schema.channelCategories.id, categoryId))
        .get();
      if (!category) return sendError(reply, 404, 'category_not_found');
      if (!isMember(category.spaceId, request.userId)) return sendError(reply, 403, 'not_space_member');

      const setting = storeSetting(request.userId, category.spaceId, null, categoryId, parsed);
      return respondWithSetting(reply, request.userId, setting);
    },
  );

  // PATCH /api/channels/:channelId/notification-settings
  app.patch<{ Params: { channelId: string }; Body: UpdateNotificationSettingRequest }>(
    '/api/channels/:channelId/notification-settings',
    { preHandler: authenticate },
    async (request, reply) => {
      const { channelId } = request.params;
      const parsed = parseUpdateBody(request.body);
      if (!parsed.ok) return sendError(reply, 400, 'validation_failed');

      const db = getDb();
      const channel = db.select({ id: schema.channels.id, spaceId: schema.channels.spaceId })
        .from(schema.channels)
        .where(eq(schema.channels.id, channelId))
        .get();
      if (!channel) return sendError(reply, 404, 'channel_not_found');
      if (!isMember(channel.spaceId, request.userId)) return sendError(reply, 403, 'not_space_member');
      if (!canViewChannel(request.userId, channel.spaceId, channelId)) {
        return sendError(reply, 403, 'missing_permission', { permission: 'VIEW_CHANNEL' });
      }

      const setting = storeSetting(request.userId, channel.spaceId, channelId, null, parsed);
      return respondWithSetting(reply, request.userId, setting);
    },
  );
}
