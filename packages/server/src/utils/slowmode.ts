import { and, eq, sql } from 'drizzle-orm';
import { getDb, schema } from '../db/index.js';
import { hasPermission, PermissionBits } from './permissions.js';

/** Maximum per-channel chat slowmode interval (6 hours). */
export const MAX_SLOWMODE_SECONDS = 21600;

export type ChannelSlowmodeCheckResult =
  | { allowed: true; slowmodeSeconds: number; bypassed?: boolean }
  | { allowed: false; slowmodeSeconds: number; retryAfterSeconds: number };

/**
 * Moderators (MANAGE_MESSAGES or MANAGE_CHANNELS), space owners,
 * ADMINISTRATOR holders, and instance admins bypass channel slowmode.
 */
export function canBypassSlowmode(userId: string, spaceId: string, channelId: string): boolean {
  return (
    hasPermission(userId, spaceId, PermissionBits.MANAGE_MESSAGES, channelId)
    || hasPermission(userId, spaceId, PermissionBits.MANAGE_CHANNELS, channelId)
  );
}

/**
 * Check whether `userId` is currently allowed to send a message in `channelId`
 * under the channel's configured slowmode interval.
 */
export function checkChannelSlowmode(
  userId: string,
  spaceId: string,
  channelId: string,
  now = Date.now(),
): ChannelSlowmodeCheckResult {
  const db = getDb();
  const channel = db
    .select({ slowmodeSeconds: schema.channels.slowmodeSeconds })
    .from(schema.channels)
    .where(eq(schema.channels.id, channelId))
    .get();

  const slowmodeSeconds = channel?.slowmodeSeconds ?? 0;
  if (slowmodeSeconds <= 0) {
    return { allowed: true, slowmodeSeconds: 0 };
  }

  if (canBypassSlowmode(userId, spaceId, channelId)) {
    return { allowed: true, slowmodeSeconds, bypassed: true };
  }

  const latest = db
    .select({ createdAt: schema.messages.createdAt })
    .from(schema.messages)
    .where(
      and(
        eq(schema.messages.channelId, channelId),
        eq(schema.messages.userId, userId),
        eq(schema.messages.type, 'user'),
      ),
    )
    .orderBy(sql`CAST(${schema.messages.id} AS INTEGER) DESC`)
    .limit(1)
    .get();

  if (latest) {
    const elapsedMs = now - latest.createdAt;
    const windowMs = slowmodeSeconds * 1000;
    if (elapsedMs < windowMs) {
      const retryAfterSeconds = Math.max(1, Math.ceil((windowMs - elapsedMs) / 1000));
      return { allowed: false, slowmodeSeconds, retryAfterSeconds };
    }
  }

  return { allowed: true, slowmodeSeconds };
}
