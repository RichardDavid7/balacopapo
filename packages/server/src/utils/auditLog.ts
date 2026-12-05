import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { eq, lt } from 'drizzle-orm';
import type { AuditLogAction, AuditLogCategory } from '@backspace/shared';
import { getDb, schema } from '../db/index.js';
import { config } from '../config.js';

export const AUDIT_LOG_RETENTION_DAYS = 15;
export const AUDIT_LOG_RETENTION_MS = AUDIT_LOG_RETENTION_DAYS * 24 * 60 * 60 * 1000;
const AUDIT_SNAPSHOT_PREFIX = 'audit-prev-';

const PRUNE_THROTTLE_MS = 60 * 60 * 1000; // 1 hour
let lastPruneAt = 0;

/**
 * Copies an existing upload file (avatar/banner/icon) to a temporary
 * `audit-prev-*` file before the original is deleted, so the 15-day audit log
 * can still display the previous image thumbnail. Expired snapshots are cleaned
 * up automatically by `pruneExpiredAuditLogs`.
 */
export function snapshotUploadForAudit(filenameOrUrl: string | null | undefined): string | null {
  if (!filenameOrUrl) return null;
  if (filenameOrUrl.startsWith('http://') || filenameOrUrl.startsWith('https://')) {
    return filenameOrUrl;
  }
  const bare = filenameOrUrl.startsWith('/api/uploads/')
    ? filenameOrUrl.slice('/api/uploads/'.length)
    : filenameOrUrl;
  const safeBase = path.basename(bare);
  if (!safeBase || safeBase.includes('..')) return null;
  const srcPath = path.join(config.uploadDir, safeBase);
  if (!fs.existsSync(srcPath)) return null;
  try {
    const ext = path.extname(safeBase) || '.webp';
    const snapName = `${AUDIT_SNAPSHOT_PREFIX}${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`;
    fs.copyFileSync(srcPath, path.join(config.uploadDir, snapName));
    return snapName;
  } catch {
    return null;
  }
}

/**
 * Deletes audit log entries and `audit-prev-*` snapshots older than 15 days.
 * Safe to call on reads/writes; pass `force = true` to bypass the 1-hour throttle.
 */
export function pruneExpiredAuditLogs(force = false): void {
  const now = Date.now();
  if (!force && now - lastPruneAt < PRUNE_THROTTLE_MS) return;
  lastPruneAt = now;
  try {
    const db = getDb();
    const cutoff = now - AUDIT_LOG_RETENTION_MS;
    db.delete(schema.spaceAuditLogs)
      .where(lt(schema.spaceAuditLogs.createdAt, cutoff))
      .run();

    void fs.promises.readdir(config.uploadDir).then(async (entries) => {
      for (const entry of entries) {
        if (!entry.startsWith(AUDIT_SNAPSHOT_PREFIX)) continue;
        const full = path.join(config.uploadDir, entry);
        try {
          const stat = await fs.promises.stat(full);
          if (stat.mtimeMs < cutoff) {
            await fs.promises.unlink(full);
          }
        } catch {
          /* ignore */
        }
      }
    }).catch(() => { /* uploadDir may not exist yet */ });
  } catch (err) {
    console.warn('[auditLog] Failed to prune expired entries:', err);
  }
}

export interface RecordAuditLogInput {
  spaceId: string;
  actorId?: string | null;
  category: AuditLogCategory;
  action: AuditLogAction | string;
  targetType?: string | null;
  targetId?: string | null;
  targetLabel?: string | null;
  summary?: string | null;
  metadata?: Record<string, unknown> | null;
}

/**
 * Records a space audit log entry (best-effort; never throws into the caller).
 */
export function recordSpaceAuditLog(input: RecordAuditLogInput): void {
  if (!input.spaceId) return;
  try {
    pruneExpiredAuditLogs(false);
    const db = getDb();
    const safeSummary = typeof input.summary === 'string'
      ? input.summary.slice(0, 1200)
      : null;
    const safeLabel = typeof input.targetLabel === 'string'
      ? input.targetLabel.slice(0, 200)
      : null;
    const metadataJson = input.metadata && Object.keys(input.metadata).length > 0
      ? JSON.stringify(input.metadata).slice(0, 4000)
      : null;

    db.insert(schema.spaceAuditLogs)
      .values({
        id: crypto.randomUUID(),
        spaceId: input.spaceId,
        actorId: input.actorId ?? null,
        category: input.category,
        action: input.action,
        targetType: input.targetType ?? null,
        targetId: input.targetId ?? null,
        targetLabel: safeLabel,
        summary: safeSummary,
        metadata: metadataJson,
        createdAt: Date.now(),
      })
      .run();
  } catch (err) {
    console.warn('[auditLog] Failed to record entry:', err);
  }
}

/**
 * Records a member's profile change (avatar, banner, displayName, bio, customStatus)
 * in every space the user belongs to, preserving before/after values and old image paths.
 */
export function recordUserProfileAuditForSpaces(
  userId: string,
  userLabel: string,
  metadata: Record<string, unknown>,
  summary?: string | null,
): void {
  if (!userId || Object.keys(metadata).length === 0) return;
  try {
    const db = getDb();
    const memberships = db
      .select({ spaceId: schema.spaceMembers.spaceId })
      .from(schema.spaceMembers)
      .where(eq(schema.spaceMembers.userId, userId))
      .all();

    for (const m of memberships) {
      recordSpaceAuditLog({
        spaceId: m.spaceId,
        actorId: userId,
        category: 'profile',
        action: 'user_profile_update',
        targetType: 'user',
        targetId: userId,
        targetLabel: userLabel,
        summary: summary ?? null,
        metadata,
      });
    }
  } catch (err) {
    console.warn('[auditLog] Failed to fan-out profile audit:', err);
  }
}
