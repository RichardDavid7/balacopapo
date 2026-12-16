import type { FastifyInstance } from 'fastify';
import { sendError, errorText } from '../utils/httpErrors';
import { eq, ne, or, and, inArray, isNull } from 'drizzle-orm';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { getDb, schema } from '../db/index.js';
import { authenticate, verifyPassword, hashPassword, signJwt } from '../utils/auth.js';
import { connectionManager } from '../ws/handler.js';
import type { Activity, UpdateUserRequest, VerifyPasswordRequest, VerifyPasswordResponse, ChangePasswordRequest, ChangePasswordResponse, DeleteAccountRequest, FederationCredentialRequest, FederationCredentialResponse, ReplicatedInstance, SpaceLayoutItem, SpaceFolder, FederationIdentityDeleteRequest, FederationIdentityDeleteResponse, FederationIdentityDeleteResult, FederationProfileUpdatePayload } from '@backspace/shared';
import { AVATAR_COLORS, MAX_NOTIFICATION_PRIORITY_DELAY_SECONDS, isChosenUserStatus, type ChosenUserStatus } from '@backspace/shared';
import { stripActivitiesDetails } from '@backspace/shared/src/activities.js';
import { PASSWORD_MIN_LENGTH } from '@backspace/shared/src/constants.js';
import {
  isSocialConnectionPlatform,
  MAX_SOCIAL_CONNECTIONS,
  validateSocialConnection,
  type UserSocialConnection,
} from '@backspace/shared';
import { sanitizeUser } from '../utils/sanitize.js';
import { encryptSecret } from '../utils/secretCrypto.js';
import { clearLastFmCache, LASTFM_API_KEY_RE, LASTFM_API_SECRET_RE, normalizeLastFmUsername } from '../services/lastfm.js';
import { recordUserProfileAuditForSpaces, snapshotUploadForAudit } from '../utils/auditLog.js';
import { applyChosenStatus } from '../ws/presence.js';
import { presenceUpdateFor } from '../ws/presenceEvent.js';
import { deleteUploadFile, deleteAttachmentByFilename } from '../utils/fileCleanup.js';
import { tombstoneUser, collectDeletionBroadcastTargets, collectProfileBroadcastTargetIds } from '../utils/userDeletion.js';
import { queueOutboxEvent, isFederationRelayEnabled, appendMutationLog } from '../utils/federationOutbox.js';
import { generateSnowflake } from '../utils/snowflake.js';
import { federationFetch } from '../utils/federationFetch.js';
import { finalizeProfileImage } from '../utils/thumbnail.js';
import { config } from '../config.js';
import { buildFederationHeaders, getOurOrigin, normalizeOriginForCompare, canonicalizeHomeInstance } from '../utils/federationAuth.js';
import { extractDomain } from './federation.js';
import path from 'path';

/**
 * Canonicalize a caller-supplied remote instance origin to the single storage
 * form `https://host[:port]` (lowercased, no path, no trailing slash) so that
 * `orbit.test`, `orbit.test/`, and `https://Orbit.test` all resolve to the same
 * credential row instead of minting three unrelated secrets for one instance.
 * Returns null when the value is not a usable http(s) origin.
 */
export function canonicalRemoteOrigin(value: string): string | null {
  const canonical = canonicalizeHomeInstance(value);
  if (!canonical) return null;
  if (canonical.length > 512) return null;
  let url: URL;
  try {
    url = new URL(canonical);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  // Same host charset the registration route enforces on `homeInstance`.
  if (!/^[a-z0-9.-]+$/.test(url.hostname) || url.hostname.length > 253) return null;
  return url.origin.toLowerCase();
}

/** Validates that a URL is a safe asset URL (relative upload path, bare filename, or http/https) */
export function isValidAssetUrl(url: string | null | undefined): boolean {
  if (!url || url.trim().length === 0) return true; // empty/null = clearing
  const trimmed = url.trim();
  if (trimmed.startsWith('/api/uploads/')) {
    const rest = trimmed.slice('/api/uploads/'.length);
    return rest.length > 0 && !rest.includes('/') && !rest.includes('\\') && !rest.includes('..');
  }
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) return true;
  // Accept bare filenames (the existing convention) — no slashes, no traversal
  if (!trimmed.includes('/') && !trimmed.includes('\\') && !trimmed.includes('..')) return true;
  return false;
}

export type ImageUploadValidationResult =
  | { ok: true; value: string | null }
  | { ok: false; status: 400 | 403; code: 'attachment_not_found' | 'attachment_not_owned' | 'icon_not_image' };

/**
 * Normalizes a profile/space asset (`null`, `http(s)://...`, or local upload filename)
 * and verifies that any newly-claimed local upload is an unlinked image uploaded by `userId`.
 */
export function validateProfileImageAsset(
  db: ReturnType<typeof getDb>,
  userId: string,
  rawValue: string | null | undefined,
  previousValue: string | null | undefined,
): ImageUploadValidationResult {
  if (!rawValue || typeof rawValue !== 'string' || rawValue.trim().length === 0) {
    return { ok: true, value: null };
  }
  const trimmed = rawValue.trim();
  const normalized = trimmed.startsWith('/api/uploads/')
    ? trimmed.slice('/api/uploads/'.length)
    : trimmed;

  if (normalized === (previousValue ?? null)) {
    return { ok: true, value: normalized };
  }
  if (normalized.startsWith('https://') || normalized.startsWith('http://')) {
    return { ok: true, value: normalized };
  }

  const attachment = db
    .select()
    .from(schema.attachments)
    .where(eq(schema.attachments.filename, normalized))
    .get();
  if (!attachment) {
    return { ok: false, status: 400, code: 'attachment_not_found' };
  }
  if (
    attachment.uploaderId !== userId
    || attachment.messageId !== null
    || attachment.dmMessageId !== null
  ) {
    return { ok: false, status: 403, code: 'attachment_not_owned' };
  }
  if (!attachment.mimetype.startsWith('image/')) {
    return { ok: false, status: 400, code: 'icon_not_image' };
  }
  return { ok: true, value: normalized };
}

export async function userRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/users/@me', { preHandler: authenticate }, async (request, reply) => {
    const db = getDb();

    const user = db.select().from(schema.users).where(eq(schema.users.id, request.userId)).get();
    if (!user || user.isDeleted) {
      return sendError(reply, 401, 'account_deleted');
    }

    return reply.code(200).send(sanitizeUser(user, true));
  });

  // POST /api/users/@me/verify-password — verify password matches current account
  app.post<{ Body: VerifyPasswordRequest }>('/api/users/@me/verify-password', { preHandler: authenticate }, async (request, reply) => {
    const { password } = request.body;

    if (!password || typeof password !== 'string') {
      return sendError(reply, 400, 'password_required');
    }

    const db = getDb();
    const user = db.select().from(schema.users).where(eq(schema.users.id, request.userId)).get();
    if (!user) {
      return sendError(reply, 404, 'user_not_found');
    }

    const valid = await verifyPassword(password, user.passwordHash);
    const response: VerifyPasswordResponse = { valid };
    return reply.code(200).send(response);
  });

  // POST /api/users/@me/change-password — change account password
  app.post<{ Body: ChangePasswordRequest }>('/api/users/@me/change-password', {
    preHandler: authenticate,
    config: { rateLimit: { max: 5, timeWindow: '15 minutes' } },
  }, async (request, reply) => {
    const { currentPassword, newPassword } = request.body;

    if (!newPassword || typeof newPassword !== 'string' || newPassword.length < PASSWORD_MIN_LENGTH) {
      return sendError(reply, 400, 'password_too_short', { min: PASSWORD_MIN_LENGTH });
    }

    const db = getDb();
    const user = db.select().from(schema.users).where(eq(schema.users.id, request.userId)).get();
    if (!user) {
      return sendError(reply, 404, 'user_not_found');
    }

    // Federated users (replicas on this instance) don't need currentPassword —
    // their home instance already verified the password change, and JWT auth
    // proves identity. EXCEPTION: detached accounts (federation_home_orphaned=1)
    // have no home verifying anything — they follow the LOCAL rule (detach spec §4.4).
    if (!user.homeInstance || user.federationHomeOrphaned === 1) {
      // Local users must provide current password
      if (!currentPassword || typeof currentPassword !== 'string') {
        return sendError(reply, 400, 'password_required');
      }
      const valid = await verifyPassword(currentPassword, user.passwordHash);
      if (!valid) {
        return sendError(reply, 403, 'current_password_incorrect');
      }
    }

    const newHash = await hashPassword(newPassword);
    db.update(schema.users).set({ passwordHash: newHash, passwordChangedAt: Date.now() }).where(eq(schema.users.id, request.userId)).run();

    // Issue fresh JWT
    const token = signJwt({ userId: user.id, username: user.username });
    const response: ChangePasswordResponse = { token };
    return reply.code(200).send(response);
  });

  // DELETE /api/users/@me — delete (tombstone) account
  app.delete<{ Body: DeleteAccountRequest }>('/api/users/@me', {
    preHandler: authenticate,
    config: { rateLimit: { max: 3, timeWindow: '15 minutes' } },
  }, async (request, reply) => {
    const { password, username } = request.body;

    if (!username || typeof username !== 'string') {
      return sendError(reply, 400, 'username_confirmation_required');
    }

    const db = getDb();
    const user = db.select().from(schema.users).where(eq(schema.users.id, request.userId)).get();
    if (!user) {
      return sendError(reply, 404, 'user_not_found');
    }

    // Verify username matches (confirmation safeguard)
    if (user.username !== username) {
      return sendError(reply, 400, 'username_confirmation_mismatch');
    }

    // Native users must verify password; non-detached federated users rely on
    // JWT auth (their home instance already vouches for them). EXCEPTION:
    // detached accounts (federation_home_orphaned = 1) are sovereign local
    // accounts with no home verifying anything — they follow the LOCAL rule and
    // must supply their local password to self-destruct, mirroring
    // change-password (detach spec §4.4).
    if (!user.homeInstance || user.federationHomeOrphaned === 1) {
      if (!password || typeof password !== 'string') {
        return sendError(reply, 400, 'password_required');
      }
      const valid = await verifyPassword(password, user.passwordHash);
      if (!valid) {
        return sendError(reply, 403, 'account_deletion_password_incorrect');
      }
    }

    // Check if user owns any spaces
    const ownedSpaces = db.select({ id: schema.spaces.id, name: schema.spaces.name })
      .from(schema.spaces)
      .where(eq(schema.spaces.ownerId, request.userId))
      .all();
    if (ownedSpaces.length > 0) {
      // Not sendError: the dialog needs the list of spaces next to the code.
      return reply.code(400).send({
        error: errorText('account_deletion_blocked_owned_spaces'),
        code: 'account_deletion_blocked_owned_spaces',
        statusCode: 400,
        ownedSpaces,
      });
    }

    // Collect broadcast targets BEFORE tombstone deletes DB rows
    const { memberSpaceIds, targetUserIds } = collectDeletionBroadcastTargets(request.userId);

    // Tombstone the account (transaction handles all DB cleanup)
    const filesToDelete = tombstoneUser(request.userId);

    // Clean up files from disk after transaction commits
    for (const filename of filesToDelete) {
      deleteUploadFile(filename);
    }

    // Broadcast member_left to each space
    for (const spaceId of memberSpaceIds) {
      connectionManager.sendToSpace(spaceId, {
        type: 'member_left',
        spaceId,
        userId: request.userId,
      });
    }

    // Broadcast user_updated with sanitized deleted user data
    const deletedRow = getDb().select().from(schema.users).where(eq(schema.users.id, request.userId)).get();
    if (deletedRow) {
      const deletedUser = sanitizeUser(deletedRow);
      const userUpdatedEvent = { type: 'user_updated' as const, user: deletedUser };
      for (const uid of targetUserIds) {
        connectionManager.sendToUser(uid, userUpdatedEvent);
      }
    }

    // Force-close all WebSocket connections
    connectionManager.forceDisconnectUser(request.userId);

    return reply.code(200).send({ success: true });
  });

  app.patch<{ Body: UpdateUserRequest }>('/api/users/@me', { preHandler: authenticate }, async (request, reply) => {
    const { username, displayName, avatar, banner, accentColor, avatarColor, bio, customStatus, status, replicatedInstances, homeUserId, profileUpdatedAt, discoverable, showActivity, showActivityDetails, lastfmUsername, lastfmShowNowPlaying, lastfmApiKey, lastfmApiSecret, socialConnections, oidcAvatarSyncEnabled, notificationPriorityDelaySeconds } = request.body;
    const db = getDb();

    const updateData: Record<string, string | null | undefined> = {};

    // Fetch the current user row upfront — used for:
    // 1. Write-protection guard (replicated users can't update durable fields)
    // 2. Change detection (only relay if values actually differ)
    const DURABLE_PROFILE_FIELDS = ['username', 'displayName', 'avatar', 'banner', 'accentColor', 'avatarColor', 'bio'] as const;
    const preUpdateUser = db.select().from(schema.users).where(eq(schema.users.id, request.userId)).get();
    if (!preUpdateUser) {
      return sendError(reply, 404, 'user_not_found');
    }

    // Write-protection: replicated users cannot update durable profile fields —
    // these are managed by the home instance via S2S relay. EXCEPTION: detached
    // accounts (federation_home_orphaned = 1) have no home instance anymore and
    // manage their profile locally (detach spec §4.4).
    if (preUpdateUser.homeInstance && preUpdateUser.federationHomeOrphaned !== 1) {
      const hasDurableField = DURABLE_PROFILE_FIELDS.some(f => (request.body as Record<string, unknown>)[f] !== undefined);
      if (hasDurableField) {
        return sendError(reply, 403, 'profile_managed_by_home');
      }
    }

    if (username !== undefined) {
      if (typeof username !== 'string') {
        return sendError(reply, 400, 'username_required');
      }
      const trimmedUsername = username.trim().toLowerCase();
      if (trimmedUsername.length < 3 || trimmedUsername.length > 32) {
        return sendError(reply, 400, 'username_length_invalid', { min: 3, max: 32 });
      }
      if (!/^[a-z0-9_]+$/.test(trimmedUsername)) {
        return sendError(reply, 400, 'username_characters_invalid');
      }
      if (trimmedUsername !== preUpdateUser.username) {
        const conflict = db
          .select({ id: schema.users.id })
          .from(schema.users)
          .where(and(eq(schema.users.username, trimmedUsername), ne(schema.users.id, request.userId)))
          .get();
        if (conflict) {
          return sendError(reply, 409, 'username_taken');
        }
        updateData.username = trimmedUsername;
      }
    }

    if (displayName !== undefined) {
      if (displayName !== null && typeof displayName === 'string') {
        const trimmed = displayName.trim();
        if (trimmed.length > 32) {
          return sendError(reply, 400, 'display_name_too_long', { max: 32 });
        }
        updateData.displayName = trimmed || null;
      } else {
        updateData.displayName = null;
      }
    }

    // Track old files for cleanup after update
    let oldAvatar: string | null = null;
    let oldBanner: string | null = null;
    if (avatar !== undefined || banner !== undefined) {
      const current = db.select({ avatar: schema.users.avatar, banner: schema.users.banner })
        .from(schema.users).where(eq(schema.users.id, request.userId)).get();
      oldAvatar = current?.avatar ?? null;
      oldBanner = current?.banner ?? null;
    }

    let newLocalAvatar: string | null = null;
    if (avatar !== undefined) {
      if (avatar !== null && typeof avatar !== 'string') {
        return sendError(reply, 400, 'avatar_url_invalid');
      }
      if (!isValidAssetUrl(avatar)) {
        return sendError(reply, 400, 'avatar_url_invalid');
      }
      const checked = validateProfileImageAsset(db, request.userId, avatar, oldAvatar);
      if (!checked.ok) {
        return sendError(reply, checked.status, checked.code);
      }
      updateData.avatar = checked.value;
      if (checked.value && checked.value !== oldAvatar && !checked.value.startsWith('http')) {
        newLocalAvatar = checked.value;
      }
    }

    let newLocalBanner: string | null = null;
    if (banner !== undefined) {
      if (banner !== null && typeof banner !== 'string') {
        return sendError(reply, 400, 'banner_url_invalid');
      }
      if (!isValidAssetUrl(banner)) {
        return sendError(reply, 400, 'banner_url_invalid');
      }
      const checked = validateProfileImageAsset(db, request.userId, banner, oldBanner);
      if (!checked.ok) {
        return sendError(reply, checked.status, checked.code);
      }
      updateData.banner = checked.value;
      if (checked.value && checked.value !== oldBanner && !checked.value.startsWith('http')) {
        newLocalBanner = checked.value;
      }
    }

    if (accentColor !== undefined) {
      if (accentColor && typeof accentColor === 'string' && accentColor.trim().length > 0) {
        const hex = accentColor.trim();
        if (!/^#[0-9a-fA-F]{6}$/.test(hex)) {
          return sendError(reply, 400, 'accent_color_invalid');
        }
        updateData.accentColor = hex;
      } else {
        updateData.accentColor = null;
      }
    }

    if (avatarColor !== undefined) {
      if (avatarColor && typeof avatarColor === 'string' && avatarColor.trim().length > 0) {
        const trimmed = avatarColor.trim();
        if (!(AVATAR_COLORS as readonly string[]).includes(trimmed)) {
          return sendError(reply, 400, 'avatar_color_invalid');
        }
        updateData.avatarColor = trimmed;
      } else {
        updateData.avatarColor = null;
      }
    }

    if (bio !== undefined) {
      if (bio && typeof bio === 'string') {
        const trimmed = bio.trim();
        if (trimmed.length > 190) {
          return sendError(reply, 400, 'bio_too_long', { max: 190 });
        }
        updateData.bio = trimmed || null;
      } else {
        updateData.bio = null;
      }
    }

    if (customStatus !== undefined) {
      if (customStatus !== null && typeof customStatus === 'string') {
        const trimmed = customStatus.trim();
        if (trimmed.length > 128) {
          return sendError(reply, 400, 'custom_status_too_long', { max: 128 });
        }
        updateData.customStatus = trimmed || null;
      } else {
        updateData.customStatus = null;
      }
    }

    // A status is a choice among online/idle/dnd; 'offline' only ever means
    // "no connection" and is not something a user can pick. It is applied
    // after the row update below, through applyChosenStatus.
    let chosenStatus: ChosenUserStatus | undefined;
    if (status !== undefined) {
      if (!isChosenUserStatus(status)) {
        return sendError(reply, 400, 'status_invalid');
      }
      chosenStatus = status;
    }

    if (replicatedInstances !== undefined) {
      if (!Array.isArray(replicatedInstances)) {
        return sendError(reply, 400, 'validation_failed', { field: 'replicatedInstances', reason: 'must be an array' });
      }
      if (replicatedInstances.length > 20) {
        return sendError(reply, 400, 'validation_failed', { field: 'replicatedInstances', reason: 'at most 20 entries' });
      }
      const domainRegex = /^[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]*[a-zA-Z0-9])?)*$/;
      for (const inst of replicatedInstances) {
        if (!inst || typeof inst.username !== 'string' || inst.username.trim().length === 0) {
          return sendError(reply, 400, 'validation_failed', { field: 'replicatedInstances.username', reason: 'must be a non-empty string' });
        }
        if (inst.username.length > 255) {
          return sendError(reply, 400, 'validation_failed', { field: 'replicatedInstances.username', reason: 'at most 255 characters' });
        }
        if (typeof inst.origin !== 'string' && typeof inst.domain !== 'string') {
          return sendError(reply, 400, 'validation_failed', { field: 'replicatedInstances', reason: 'each entry needs an origin or domain string' });
        }
        if (typeof inst.origin === 'string') {
          if (inst.origin.length > 512) {
            return sendError(reply, 400, 'validation_failed', { field: 'replicatedInstances.origin', reason: 'at most 512 characters' });
          }
          if (!inst.origin.startsWith('https://') && !inst.origin.startsWith('http://')) {
            return sendError(reply, 400, 'validation_failed', { field: 'replicatedInstances.origin', reason: 'must start with https:// or http://' });
          }
        }
        if (typeof inst.domain === 'string') {
          if (inst.domain.length > 253) {
            return sendError(reply, 400, 'validation_failed', { field: 'replicatedInstances.domain', reason: 'at most 253 characters' });
          }
          if (!domainRegex.test(inst.domain)) {
            return sendError(reply, 400, 'validation_failed', { field: 'replicatedInstances.domain', reason: 'contains invalid characters' });
          }
        }
      }
      updateData.replicatedInstances = JSON.stringify(replicatedInstances);

      // Bootstrap: if new remote origins appeared, push a profile_update to each new peer.
      // preUpdateUser already has the full row including replicatedInstances and all profile fields.
      if (isFederationRelayEnabled() && !preUpdateUser.homeInstance) {
        const existingOrigins = new Set<string>(
          preUpdateUser.replicatedInstances
            ? (JSON.parse(preUpdateUser.replicatedInstances) as ReplicatedInstance[]).map(ri => ri.origin)
            : [],
        );
        const newOrigins = replicatedInstances
          .filter(ri => ri.origin && !existingOrigins.has(ri.origin))
          .map(ri => ri.origin);

        if (newOrigins.length > 0) {
          const origin = getOurOrigin();
          const profilePayload: FederationProfileUpdatePayload = {
            homeUserId: preUpdateUser.id,
            homeInstance: origin,
            profileUpdatedAt: preUpdateUser.profileUpdatedAt ?? Date.now(),
            username: preUpdateUser.username,
            displayName: preUpdateUser.displayName,
            avatar: preUpdateUser.avatar && !preUpdateUser.avatar.startsWith('http')
              ? `${origin}/api/uploads/${preUpdateUser.avatar}`
              : preUpdateUser.avatar,
            banner: preUpdateUser.banner && !preUpdateUser.banner.startsWith('http')
              ? `${origin}/api/uploads/${preUpdateUser.banner}`
              : preUpdateUser.banner,
            accentColor: preUpdateUser.accentColor,
            avatarColor: preUpdateUser.avatarColor,
            bio: preUpdateUser.bio,
          };

          appendMutationLog(
            preUpdateUser.id,
            preUpdateUser.id,
            'profile_update',
            JSON.stringify({ profileUpdate: profilePayload }),
            'profile',
          );
          for (const targetOrigin of newOrigins) {
            queueOutboxEvent(
              preUpdateUser.id,
              preUpdateUser.id,
              'profile_update',
              JSON.stringify({ profileUpdate: profilePayload }),
              [targetOrigin],
              'profile',
            );
          }
        }
      }
    }

    if (homeUserId !== undefined) {
      // Only allow setting homeUserId for replicated users (has homeInstance)
      const currentUser = db.select().from(schema.users).where(eq(schema.users.id, request.userId)).get();
      if (currentUser?.homeInstance && typeof homeUserId === 'string' && homeUserId.length > 0) {
        updateData.homeUserId = homeUserId;
      }
    }

    if (discoverable !== undefined) {
      if (typeof discoverable !== 'boolean') {
        return sendError(reply, 400, 'validation_failed', { field: 'discoverable', reason: 'must be a boolean' });
      }
      (updateData as Record<string, unknown>).discoverable = discoverable ? 1 : 0;
    }

    if (showActivity !== undefined) {
      if (typeof showActivity !== 'boolean') {
        return sendError(reply, 400, 'validation_failed', { field: 'showActivity', reason: 'must be a boolean' });
      }
      (updateData as Record<string, unknown>).showActivity = showActivity ? 1 : 0;
    }

    if (showActivityDetails !== undefined) {
      if (typeof showActivityDetails !== 'boolean') {
        return sendError(reply, 400, 'validation_failed', { field: 'showActivityDetails', reason: 'must be a boolean' });
      }
      (updateData as Record<string, unknown>).showActivityDetails = showActivityDetails ? 1 : 0;
    }

    if (oidcAvatarSyncEnabled !== undefined) {
      if (typeof oidcAvatarSyncEnabled !== 'boolean') {
        return sendError(reply, 400, 'validation_failed', { field: 'oidcAvatarSyncEnabled', reason: 'must be a boolean' });
      }
      (updateData as Record<string, unknown>).oidcAvatarSyncEnabled = oidcAvatarSyncEnabled ? 1 : 0;
    }

    if (notificationPriorityDelaySeconds !== undefined) {
      if (
        typeof notificationPriorityDelaySeconds !== 'number'
        || !Number.isInteger(notificationPriorityDelaySeconds)
        || notificationPriorityDelaySeconds < 0
        || notificationPriorityDelaySeconds > MAX_NOTIFICATION_PRIORITY_DELAY_SECONDS
      ) {
        return sendError(reply, 400, 'validation_failed', {
          field: 'notificationPriorityDelaySeconds',
          reason: `must be an integer between 0 and ${MAX_NOTIFICATION_PRIORITY_DELAY_SECONDS}`,
        });
      }
      (updateData as Record<string, unknown>).notificationPriorityDelaySeconds = notificationPriorityDelaySeconds;
    }

    let clearLastfmUserCache = false;

    if (lastfmUsername !== undefined) {
      if (lastfmUsername === null || (typeof lastfmUsername === 'string' && lastfmUsername.trim() === '')) {
        updateData.lastfmUsername = null;
      } else {
        const normalized = normalizeLastFmUsername(lastfmUsername);
        if (!normalized) {
          return sendError(reply, 400, 'validation_failed', { field: 'lastfmUsername', reason: 'invalid Last.fm username' });
        }
        updateData.lastfmUsername = normalized;
      }
      clearLastfmUserCache = true;
    }

    if (lastfmShowNowPlaying !== undefined) {
      if (typeof lastfmShowNowPlaying !== 'boolean') {
        return sendError(reply, 400, 'validation_failed', { field: 'lastfmShowNowPlaying', reason: 'must be a boolean' });
      }
      (updateData as Record<string, unknown>).lastfmShowNowPlaying = lastfmShowNowPlaying ? 1 : 0;
      clearLastfmUserCache = true;
    }

    if (lastfmApiKey !== undefined) {
      if (lastfmApiKey === null || lastfmApiKey === '') {
        updateData.lastfmApiKey = null;
      } else if (typeof lastfmApiKey !== 'string') {
        return sendError(reply, 400, 'validation_failed', { field: 'lastfmApiKey', reason: 'must be a string or null' });
      } else {
        const trimmedKey = lastfmApiKey.trim();
        if (!LASTFM_API_KEY_RE.test(trimmedKey)) {
          return sendError(reply, 400, 'validation_failed', { field: 'lastfmApiKey', reason: 'must be a 32-character hexadecimal key' });
        }
        updateData.lastfmApiKey = encryptSecret(trimmedKey);
      }
      clearLastfmUserCache = true;
    }

    if (lastfmApiSecret !== undefined) {
      if (lastfmApiSecret === null || lastfmApiSecret === '') {
        updateData.lastfmApiSecret = null;
      } else if (typeof lastfmApiSecret !== 'string') {
        return sendError(reply, 400, 'validation_failed', { field: 'lastfmApiSecret', reason: 'must be a string or null' });
      } else {
        const trimmedSecret = lastfmApiSecret.trim();
        if (!LASTFM_API_SECRET_RE.test(trimmedSecret)) {
          return sendError(reply, 400, 'validation_failed', { field: 'lastfmApiSecret', reason: 'must be 16-128 non-whitespace characters' });
        }
        updateData.lastfmApiSecret = encryptSecret(trimmedSecret);
      }
      clearLastfmUserCache = true;
    }

    if (clearLastfmUserCache) {
      clearLastFmCache(request.userId);
      if (preUpdateUser.lastfmUsername) clearLastFmCache(preUpdateUser.lastfmUsername);
      if (updateData.lastfmUsername) clearLastFmCache(updateData.lastfmUsername);
    }

    if (socialConnections !== undefined) {
      if (!Array.isArray(socialConnections) || socialConnections.length > MAX_SOCIAL_CONNECTIONS) {
        return sendError(reply, 400, 'validation_failed', { field: 'socialConnections', reason: 'too many connections' });
      }
      const validated: UserSocialConnection[] = [];
      for (const item of socialConnections) {
        if (!item || typeof item !== 'object' || !isSocialConnectionPlatform(item.platform)) {
          return sendError(reply, 400, 'validation_failed', { field: 'socialConnections', reason: 'invalid platform' });
        }
        const rawInput = typeof item.url === 'string' && item.url.trim()
          ? item.url
          : (typeof item.displayLabel === 'string' ? item.displayLabel : '');
        const check = validateSocialConnection(
          item.platform,
          rawInput,
          item.platform === 'website' ? undefined : (typeof item.displayLabel === 'string' ? item.displayLabel : undefined),
        );
        if (!check.ok) {
          return sendError(reply, 400, 'validation_failed', { field: 'socialConnections', reason: check.reason });
        }
        const id = typeof item.id === 'string' && item.id.trim().length > 0 && item.id.length <= 64
          ? item.id.trim()
          : crypto.randomUUID();
        validated.push({ id, ...check.connection });
      }
      updateData.socialConnections = JSON.stringify(validated);
    }

    if (Object.keys(updateData).length === 0 && chosenStatus === undefined) {
      return sendError(reply, 400, 'no_fields_to_update');
    }

    // Finalize newly-claimed local profile images (HD resize / animated preservation / JXL + WebP companion)
    // and drop their temporary attachment rows BEFORE writing to schema.users.
    if (newLocalAvatar) {
      deleteAttachmentByFilename(newLocalAvatar);
      updateData.avatar = await finalizeProfileImage(newLocalAvatar, 'avatar', config.uploadDir);
    }
    if (newLocalBanner) {
      deleteAttachmentByFilename(newLocalBanner);
      updateData.banner = await finalizeProfileImage(newLocalBanner, 'banner', config.uploadDir);
    }

    // Detect profile changes and stamp timestamp
    const hasProfileChange = ['username', 'displayName', 'avatar', 'banner', 'accentColor', 'avatarColor', 'bio', 'customStatus', 'lastfmUsername', 'lastfmShowNowPlaying', 'socialConnections'].some(f => f in updateData);
    const hasDurableChange = DURABLE_PROFILE_FIELDS.some(f => f in updateData);
    if (hasDurableChange) {
      (updateData as Record<string, unknown>).profileUpdatedAt = Date.now();
    }

    if (Object.keys(updateData).length > 0) {
      try {
        db.update(schema.users).set(updateData).where(eq(schema.users.id, request.userId)).run();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('UNIQUE constraint failed: users.username')) {
          return sendError(reply, 409, 'username_taken');
        }
        throw err;
      }
    }
    // Update activity privacy caches and in-memory activities BEFORE applyChosenStatus
    // so a combined status + privacy PATCH never broadcasts/relays stale unstripped activities.
    if (showActivity !== undefined) {
      connectionManager.setUserShowActivity?.(request.userId, showActivity);
      if (!showActivity) {
        connectionManager.clearUserActivities?.(request.userId);
      }
    }

    if (notificationPriorityDelaySeconds !== undefined) {
      connectionManager.setUserNotificationPriorityDelaySeconds?.(request.userId, notificationPriorityDelaySeconds);
    }

    let strippedActivitiesOnHide: Activity[] | null = null;
    if (showActivityDetails !== undefined) {
      connectionManager.setUserShowActivityDetails?.(request.userId, showActivityDetails);
      if (showActivityDetails === false) {
        const currentActivities = connectionManager.getUserActivities?.(request.userId) ?? [];
        const stripped = stripActivitiesDetails(currentActivities);
        connectionManager.setUserActivities?.(request.userId, stripped);
        strippedActivitiesOnHide = stripped;
      }
    }

    // Writes chosen_status (and the live status while connected), then tells
    // local observers and peers.
    if (chosenStatus !== undefined) applyChosenStatus(request.userId, chosenStatus);

    // Broadcast clear when showActivity toggled off
    if (showActivity === false) {
      const clearPayload = presenceUpdateFor(request.userId, connectionManager.getUserStatus(request.userId), []);
      const clearTargets = collectProfileBroadcastTargetIds(request.userId);
      for (const uid of clearTargets) connectionManager.sendToUser(uid, clearPayload);
      connectionManager.sendToUser(request.userId, clearPayload);

      // S2S: broadcast the cleared-activities snapshot to peers (see queueOutboxEvent).
      void import('../utils/federationPresence.js').then(({ queuePresenceRelay }) => {
        try {
          queuePresenceRelay(
            request.userId,
            (connectionManager.getUserStatus(request.userId) ?? 'online') as 'online' | 'idle' | 'dnd' | 'offline',
            [],
          );
        } catch (e) { console.warn('[users] queuePresenceRelay(showActivity-clear) failed', e); }
      });
    }

    // Broadcast stripped activities when showActivityDetails toggled off
    if (strippedActivitiesOnHide && strippedActivitiesOnHide.length > 0 && showActivity !== false && chosenStatus === undefined) {
      const currentStatus = connectionManager.getUserStatus(request.userId);
      const stripPayload = presenceUpdateFor(request.userId, currentStatus, strippedActivitiesOnHide);
      const stripTargets = collectProfileBroadcastTargetIds(request.userId);
      for (const uid of stripTargets) connectionManager.sendToUser(uid, stripPayload);
      connectionManager.sendToUser(request.userId, stripPayload);

      // S2S: broadcast the stripped-activities snapshot to peers (see queueOutboxEvent).
      void import('../utils/federationPresence.js').then(({ queuePresenceRelay }) => {
        try {
          queuePresenceRelay(
            request.userId,
            (currentStatus ?? 'online') as 'online' | 'idle' | 'dnd' | 'offline',
            strippedActivitiesOnHide,
          );
        } catch (e) { console.warn('[users] queuePresenceRelay(showActivityDetails-strip) failed', e); }
      });
    }

    // Record profile changes (old/new avatar snapshot, banner snapshot, displayName, bio, customStatus)
    // in the 15-day audit log of every space this user belongs to BEFORE deleting replaced files.
    const profileDiff: Record<string, unknown> = {};
    if (avatar !== undefined && oldAvatar !== (updateData.avatar ?? null)) {
      const snap = snapshotUploadForAudit(oldAvatar);
      profileDiff.oldAvatar = snap ?? oldAvatar ?? null;
      profileDiff.newAvatar = (updateData.avatar as string | null) ?? null;
    }
    if (banner !== undefined && oldBanner !== (updateData.banner ?? null)) {
      const snap = snapshotUploadForAudit(oldBanner);
      profileDiff.oldBanner = snap ?? oldBanner ?? null;
      profileDiff.newBanner = (updateData.banner as string | null) ?? null;
    }
    if (displayName !== undefined && preUpdateUser.displayName !== (updateData.displayName ?? null)) {
      profileDiff.oldDisplayName = preUpdateUser.displayName ?? null;
      profileDiff.newDisplayName = (updateData.displayName as string | null) ?? null;
    }
    if (bio !== undefined && preUpdateUser.bio !== (updateData.bio ?? null)) {
      profileDiff.oldBio = preUpdateUser.bio ?? null;
      profileDiff.newBio = (updateData.bio as string | null) ?? null;
    }
    if (customStatus !== undefined && preUpdateUser.customStatus !== (updateData.customStatus ?? null)) {
      profileDiff.oldCustomStatus = preUpdateUser.customStatus ?? null;
      profileDiff.newCustomStatus = (updateData.customStatus as string | null) ?? null;
    }
    if (Object.keys(profileDiff).length > 0) {
      recordUserProfileAuditForSpaces(
        request.userId,
        (updateData.displayName as string | null) ?? preUpdateUser.displayName ?? preUpdateUser.username,
        profileDiff,
      );
    }

    const nextAvatar = (updateData.avatar as string | null | undefined) ?? null;
    const nextBanner = (updateData.banner as string | null | undefined) ?? null;

    // Clean up old avatar/banner files that were replaced
    if (avatar !== undefined && oldAvatar && oldAvatar !== nextAvatar && !oldAvatar.startsWith('http')) {
      deleteUploadFile(oldAvatar);
      deleteAttachmentByFilename(oldAvatar);
    }
    if (banner !== undefined && oldBanner && oldBanner !== nextBanner && !oldBanner.startsWith('http')) {
      deleteUploadFile(oldBanner);
      deleteAttachmentByFilename(oldBanner);
    }

    const updatedUser = db.select().from(schema.users).where(eq(schema.users.id, request.userId)).get();
    if (!updatedUser) {
      return sendError(reply, 404, 'user_not_found');
    }

    const sanitized = sanitizeUser(updatedUser, true);

    // Broadcast user_updated for profile field changes
    if (hasProfileChange) {
      const publicUserUpdatedEvent = { type: 'user_updated' as const, user: sanitizeUser(updatedUser, false) };
      const targetUserIds = collectProfileBroadcastTargetIds(sanitized.id);
      targetUserIds.delete(sanitized.id);
      for (const uid of targetUserIds) {
        connectionManager.sendToUser(uid, publicUserUpdatedEvent);
      }
      connectionManager.sendToUser(sanitized.id, { type: 'user_updated' as const, user: sanitized });
    } else if (
      showActivity !== undefined
      || showActivityDetails !== undefined
      || notificationPriorityDelaySeconds !== undefined
    ) {
      // Multi-session self-sync without leaking self-only privacy fields to other users
      connectionManager.sendToUser(request.userId, { type: 'user_updated' as const, user: sanitized });
    }

    // S2S profile relay: queue profile_update to all peers when durable fields actually changed
    if (hasDurableChange && !preUpdateUser.homeInstance && isFederationRelayEnabled()) {
      // Compare pre-update row against post-update to detect actual value changes
      const durableActuallyChanged = DURABLE_PROFILE_FIELDS.some(f =>
        f in updateData && (updateData[f] ?? null) !== (preUpdateUser[f] ?? null)
      );

      if (durableActuallyChanged) {
        const origin = getOurOrigin();
        const profilePayload: FederationProfileUpdatePayload = {
          homeUserId: updatedUser!.id,
          homeInstance: origin,
          profileUpdatedAt: updatedUser!.profileUpdatedAt ?? Date.now(),
          username: updatedUser!.username,
          displayName: updatedUser!.displayName,
          avatar: updatedUser!.avatar && !updatedUser!.avatar.startsWith('http')
            ? `${origin}/api/uploads/${updatedUser!.avatar}`
            : updatedUser!.avatar,
          banner: updatedUser!.banner && !updatedUser!.banner.startsWith('http')
            ? `${origin}/api/uploads/${updatedUser!.banner}`
            : updatedUser!.banner,
          accentColor: updatedUser!.accentColor,
          avatarColor: updatedUser!.avatarColor,
          bio: updatedUser!.bio,
        };

        appendMutationLog(
          updatedUser!.id,
          updatedUser!.id,
          'profile_update',
          JSON.stringify({ profileUpdate: profilePayload }),
          'profile',
        );
        queueOutboxEvent(
          updatedUser!.id,    // entityId — user's ID (queue `profile:<id>`: a newer edit replaces a queued one)
          updatedUser!.id,    // contextId — user-scoped
          'profile_update',
          JSON.stringify({ profileUpdate: profilePayload }),
          undefined,          // targetPeerOrigins — broadcast to active and unreachable peers
          'profile',          // contextType
        );
      }
    }

    return reply.code(200).send(sanitized);
  });

  // GET /api/users/@me/federation-registry — retrieve persistent federation registry
  app.get('/api/users/@me/federation-registry', { preHandler: authenticate }, async (request, reply) => {
    const userId = request.userId;
    const db = getDb();

    const entries = db.select().from(schema.userFederationRegistry)
      .where(eq(schema.userFederationRegistry.userId, userId))
      .all();

    const user = db.select({ federationRegistryUpdatedAt: schema.users.federationRegistryUpdatedAt })
      .from(schema.users)
      .where(eq(schema.users.id, userId))
      .get();

    return reply.code(200).send({
      registry: entries.map((e) => ({
        origin: e.origin,
        label: e.label,
        username: e.username,
        remoteUserId: e.remoteUserId,
        status: e.status,
        addedAt: e.addedAt,
        lastConnectedAt: e.lastConnectedAt,
        disconnectedAt: e.disconnectedAt,
        errorMessage: e.errorMessage,
      })),
      updatedAt: user?.federationRegistryUpdatedAt ?? 0,
    });
  });

  // PUT /api/users/@me/federation-registry — replace federation registry (LWW)
  app.put<{ Body: { registry: Array<{ origin: string; label?: string; username?: string; remoteUserId?: string; status: string; addedAt: number; lastConnectedAt?: number | null; disconnectedAt?: number | null; errorMessage?: string | null }>; updatedAt: number } }>(
    '/api/users/@me/federation-registry', { preHandler: authenticate }, async (request, reply) => {
    const userId = request.userId;
    const { registry, updatedAt } = request.body;

    if (!Array.isArray(registry)) {
      return sendError(reply, 400, 'validation_failed', { field: 'registry', reason: 'must be an array' });
    }
    if (typeof updatedAt !== 'number' || updatedAt <= 0) {
      return sendError(reply, 400, 'validation_failed', { field: 'updatedAt', reason: 'must be a positive number' });
    }

    // Size cap — prevent unbounded registry writes
    if (registry.length > 100) {
      return sendError(reply, 400, 'validation_failed', { field: 'registry', reason: 'at most 100 entries' });
    }

    // Duplicate origin check
    const origins = registry.map(e => e.origin);
    if (new Set(origins).size !== origins.length) {
      return sendError(reply, 400, 'validation_failed', { field: 'registry', reason: 'duplicate origins' });
    }

    const validStatuses = ['connected', 'disconnected', 'unreachable', 'auth_expired'];
    for (const entry of registry) {
      if (!entry || typeof entry.origin !== 'string' || !entry.origin) {
        return sendError(reply, 400, 'validation_failed', { field: 'registry.origin', reason: 'must be a string' });
      }
      if (!validStatuses.includes(entry.status)) {
        return sendError(reply, 400, 'validation_failed', { field: 'registry.status', reason: `must be one of: ${validStatuses.join(', ')}` });
      }
      if (typeof entry.addedAt !== 'number') {
        return sendError(reply, 400, 'validation_failed', { field: 'registry.addedAt', reason: 'must be a number' });
      }
    }

    const db = getDb();

    // LWW guard: reject if incoming timestamp is not newer than stored
    const user = db.select({ federationRegistryUpdatedAt: schema.users.federationRegistryUpdatedAt })
      .from(schema.users)
      .where(eq(schema.users.id, userId))
      .get();

    const storedUpdatedAt = user?.federationRegistryUpdatedAt ?? 0;
    if (updatedAt <= storedUpdatedAt) {
      return sendError(reply, 409, 'registry_conflict');
    }

    // Atomic replace: delete existing, insert all incoming, update timestamp
    db.transaction((tx) => {
      tx.delete(schema.userFederationRegistry)
        .where(eq(schema.userFederationRegistry.userId, userId))
        .run();

      if (registry.length > 0) {
        tx.insert(schema.userFederationRegistry).values(
          registry.map((e) => ({
            userId,
            origin: e.origin,
            label: e.label ?? '',
            username: e.username ?? '',
            remoteUserId: e.remoteUserId ?? '',
            status: e.status,
            addedAt: e.addedAt,
            lastConnectedAt: e.lastConnectedAt ?? null,
            disconnectedAt: e.disconnectedAt ?? null,
            errorMessage: e.errorMessage ?? null,
          }))
        ).run();
      }

      tx.update(schema.users)
        .set({ federationRegistryUpdatedAt: updatedAt })
        .where(eq(schema.users.id, userId))
        .run();
    });

    return reply.code(200).send({ ok: true, updatedAt });
  });

  // POST /api/users/@me/federation-credential — issue (or re-read) the per-remote
  // credential this account's client uses to register/log in on ANOTHER instance.
  //
  // Get-or-create with first-writer-wins semantics: the row is inserted with
  // `onConflictDoNothing` and then re-read, so two clients racing for the same
  // (user, origin) converge on one secret instead of overwriting each other and
  // locking the loser out of the remote account.
  //
  // Only an account that is sovereign HERE may hold credentials here: a
  // replicated federated account's credentials are issued by its own home
  // instance, so that one secret exists per (user, remote) no matter which
  // instance the user happens to be browsing. Detached accounts
  // (`federationHomeOrphaned = 1`) have no home left to ask and follow the LOCAL
  // rule, mirroring change-password and account deletion (detach spec §4.4).
  app.post<{ Body: FederationCredentialRequest }>('/api/users/@me/federation-credential', {
    preHandler: authenticate,
  }, async (request, reply) => {
    const { origin, markProvisioned } = request.body ?? {};

    if (!origin || typeof origin !== 'string') {
      return sendError(reply, 400, 'origin_required');
    }
    const target = canonicalRemoteOrigin(origin);
    if (!target) {
      return sendError(reply, 400, 'origin_invalid');
    }
    if (normalizeOriginForCompare(target) === normalizeOriginForCompare(getOurOrigin())) {
      return sendError(reply, 400, 'federation_credential_remote_only');
    }

    const db = getDb();
    const user = db.select().from(schema.users).where(eq(schema.users.id, request.userId)).get();
    if (!user || user.isDeleted) {
      return sendError(reply, 401, 'account_deleted');
    }
    if (user.homeInstance && user.federationHomeOrphaned !== 1) {
      return sendError(reply, 409, 'federation_credential_home_only');
    }

    const now = Date.now();
    db.insert(schema.userFederationCredentials)
      .values({
        userId: request.userId,
        origin: target,
        secret: randomBytes(32).toString('base64url'),
        createdAt: now,
        provisionedAt: markProvisioned === true ? now : null,
      })
      .onConflictDoNothing()
      .run();

    if (markProvisioned === true) {
      db.update(schema.userFederationCredentials)
        .set({ provisionedAt: now })
        .where(and(
          eq(schema.userFederationCredentials.userId, request.userId),
          eq(schema.userFederationCredentials.origin, target),
          isNull(schema.userFederationCredentials.provisionedAt),
        ))
        .run();
    }

    const row = db.select().from(schema.userFederationCredentials)
      .where(and(
        eq(schema.userFederationCredentials.userId, request.userId),
        eq(schema.userFederationCredentials.origin, target),
      ))
      .get();
    if (!row) {
      return sendError(reply, 500, 'federation_credential_failed');
    }

    const response: FederationCredentialResponse = {
      origin: row.origin,
      secret: row.secret,
      provisioned: row.provisionedAt !== null,
    };
    return reply.code(200).send(response);
  });

  // POST /api/users/@me/federation-identity/delete — request identity deletion on remote instances via S2S
  app.post<{ Body: FederationIdentityDeleteRequest }>('/api/users/@me/federation-identity/delete', {
    preHandler: authenticate,
    config: { rateLimit: { max: 5, timeWindow: '15 minutes' } },
  }, async (request, reply) => {
    const { origins, mode } = request.body;

    if (!mode || !['leave', 'soft', 'full'].includes(mode)) {
      return sendError(reply, 400, 'validation_failed', { field: 'mode', reason: 'must be "leave", "soft" or "full"' });
    }
    if (!Array.isArray(origins) || origins.length === 0 || !origins.every(o => typeof o === 'string')) {
      return sendError(reply, 400, 'validation_failed', { field: 'origins', reason: 'must be a non-empty array of strings' });
    }

    const db = getDb();
    const ourOrigin = getOurOrigin();
    const homeInstance = extractDomain(ourOrigin);

    const results: Record<string, FederationIdentityDeleteResult> = {};

    await Promise.all(origins.map(async (origin) => {
      try {
        // Leave mode: no S2S call, just clean up the registry entry
        if (mode === 'leave') {
          results[origin] = { success: true };
        } else {
          // Soft/full mode: S2S relay to remote instance
          const peer = db
            .select()
            .from(schema.federationPeers)
            .where(eq(schema.federationPeers.origin, origin))
            .get();

          if (!peer || peer.status !== 'active') {
            results[origin] = { success: false, error: 'no_active_peer' };
            return;
          }

          const body = JSON.stringify({
            homeUserId: request.userId,
            homeInstance,
            mode,
          });

          const headers = buildFederationHeaders(body, peer.hmacSecret, ourOrigin);

          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 15_000);

          try {
            // 'approved': the block above refused anything without a
            // matching federation_peers row in 'active'.
            const response = await federationFetch(origin, '/api/federation/identity', {
              method: 'DELETE',
              headers,
              body,
              signal: controller.signal,
            }, 'approved');

            clearTimeout(timeout);

            const data = await response.json() as Record<string, unknown>;

            if (response.ok) {
              results[origin] = { success: true };
            } else if (data.error === 'owns_spaces') {
              results[origin] = {
                success: false,
                error: 'owns_spaces',
                ownedSpaces: data.ownedSpaces as { id: string; name: string }[],
              };
            } else {
              results[origin] = {
                success: false,
                error: (data.error as string) || `HTTP ${response.status}`,
              };
            }
          } catch (err) {
            clearTimeout(timeout);
            if (err instanceof Error && err.name === 'AbortError') {
              results[origin] = { success: false, error: 'timeout' };
            } else {
              results[origin] = { success: false, error: 'unreachable' };
            }
          }
        }

        // On success, authoritatively remove the registry entry and bump LWW timestamp
        if (results[origin]?.success) {
          db.delete(schema.userFederationRegistry)
            .where(and(
              eq(schema.userFederationRegistry.userId, request.userId),
              eq(schema.userFederationRegistry.origin, origin),
            ))
            .run();

          // The remote account itself is gone in soft/full mode, so its credential
          // is dead — drop it. In `leave` mode the remote account survives and
          // keeps using this secret, so the row must stay or a later re-connect
          // would mint a second secret and lock the user out of their own account.
          if (mode !== 'leave') {
            const canonical = canonicalRemoteOrigin(origin);
            db.delete(schema.userFederationCredentials)
              .where(and(
                eq(schema.userFederationCredentials.userId, request.userId),
                canonical && canonical !== origin
                  ? or(
                      eq(schema.userFederationCredentials.origin, origin),
                      eq(schema.userFederationCredentials.origin, canonical),
                    )
                  : eq(schema.userFederationCredentials.origin, origin),
              ))
              .run();
          }

          db.update(schema.users)
            .set({ federationRegistryUpdatedAt: Date.now() })
            .where(eq(schema.users.id, request.userId))
            .run();
        }
      } catch (err) {
        results[origin] = {
          success: false,
          error: err instanceof Error ? err.message : 'Unknown error',
        };
      }
    }));

    // Remove successful origins from the user's replicatedInstances JSON column
    const successfulOrigins = Object.entries(results)
      .filter(([, r]) => r.success)
      .map(([o]) => o);

    if (successfulOrigins.length > 0) {
      const user = db.select({ replicatedInstances: schema.users.replicatedInstances })
        .from(schema.users)
        .where(eq(schema.users.id, request.userId))
        .get();

      if (user?.replicatedInstances) {
        const parsed: ReplicatedInstance[] = JSON.parse(user.replicatedInstances);
        const filtered = parsed.filter(ri => !successfulOrigins.includes(ri.origin));
        db.update(schema.users)
          .set({ replicatedInstances: JSON.stringify(filtered) })
          .where(eq(schema.users.id, request.userId))
          .run();
      }
    }

    const response: FederationIdentityDeleteResponse = { results };
    return reply.code(200).send(response);
  });

  // PUT /api/users/@me/space-layout — save sidebar layout (reorder, folders)
  app.put<{ Body: { items: SpaceLayoutItem[]; folders: Record<string, { name: string | null; color: string | null; spaceIds: string[] }>; updatedAt?: number } }>(
    '/api/users/@me/space-layout', { preHandler: authenticate }, async (request, reply) => {
    const { items, folders, updatedAt: incomingTs } = request.body;
    const userId = request.userId;

    if (!Array.isArray(items)) {
      return sendError(reply, 400, 'validation_failed', { field: 'items', reason: 'must be an array' });
    }
    if (!folders || typeof folders !== 'object') {
      return sendError(reply, 400, 'validation_failed', { field: 'folders', reason: 'must be an object' });
    }

    // Validate items
    for (const item of items) {
      if (!item || (item.t !== 's' && item.t !== 'f') || typeof item.id !== 'string') {
        return sendError(reply, 400, 'validation_failed', { field: 'items', reason: 'each item needs t ("s" or "f") and an id string' });
      }
    }

    // Validate folders
    for (const [key, folder] of Object.entries(folders)) {
      if (!Array.isArray(folder.spaceIds)) {
        return sendError(reply, 400, 'validation_failed', { field: `folders.${key}.spaceIds`, reason: 'must be an array' });
      }
    }

    const db = getDb();

    // LWW guard: reject stale layout writes
    if (incomingTs !== undefined && typeof incomingTs === 'number') {
      const existingLayout = db.select().from(schema.userSpaceLayout)
        .where(eq(schema.userSpaceLayout.userId, userId)).get();
      if (existingLayout && incomingTs < existingLayout.updatedAt) {
        // Incoming layout is older — return current state without updating
        const currentItems: SpaceLayoutItem[] = JSON.parse(existingLayout.layout);
        const currentFolderRows = db.select().from(schema.spaceFolders)
          .where(eq(schema.spaceFolders.userId, userId))
          .orderBy(schema.spaceFolders.position)
          .all();
        const currentFolders: SpaceFolder[] = currentFolderRows.map(folder => {
          const memberRows = db.select()
            .from(schema.spaceFolderMembers)
            .where(eq(schema.spaceFolderMembers.folderId, folder.id))
            .orderBy(schema.spaceFolderMembers.position)
            .all();
          return {
            id: folder.id,
            userId: folder.userId,
            name: folder.name,
            color: folder.color,
            position: folder.position ?? 0,
            spaceIds: memberRows.map(m => m.spaceId),
          };
        });
        return reply.code(200).send({ items: currentItems, folders: currentFolders, updatedAt: existingLayout.updatedAt });
      }
    }

    // Resolve the effective timestamp for this write
    const effectiveTs = (incomingTs !== undefined && typeof incomingTs === 'number') ? incomingTs : Date.now();

    // Map new:* folder keys to server-generated IDs
    const newIdMap = new Map<string, string>();
    for (const key of Object.keys(folders)) {
      if (key.startsWith('new:')) {
        newIdMap.set(key, generateSnowflake());
      }
    }

    db.transaction((tx) => {
      // Get existing folder IDs for this user
      const existingFolders = tx.select({ id: schema.spaceFolders.id })
        .from(schema.spaceFolders)
        .where(eq(schema.spaceFolders.userId, userId))
        .all();
      const existingFolderIds = new Set(existingFolders.map(f => f.id));

      // Determine which folders to keep (ones in the request, with resolved IDs)
      const keepFolderIds = new Set<string>();
      for (const [key, folder] of Object.entries(folders)) {
        const resolvedId = newIdMap.get(key) ?? key;
        keepFolderIds.add(resolvedId);

        if (key.startsWith('new:')) {
          // Create new folder
          tx.insert(schema.spaceFolders).values({
            id: resolvedId,
            userId,
            name: folder.name,
            color: folder.color,
            position: 0,
            createdAt: Date.now(),
          }).run();
        } else if (existingFolderIds.has(key)) {
          // Update existing folder
          tx.update(schema.spaceFolders)
            .set({ name: folder.name, color: folder.color })
            .where(and(eq(schema.spaceFolders.id, key), eq(schema.spaceFolders.userId, userId)))
            .run();
        } else {
          // Folder from a remote instance — create it locally with the original ID
          tx.insert(schema.spaceFolders).values({
            id: key,
            userId,
            name: folder.name,
            color: folder.color,
            position: 0,
            createdAt: Date.now(),
          }).run();
        }

        // Clear and re-insert folder members with position
        tx.delete(schema.spaceFolderMembers)
          .where(eq(schema.spaceFolderMembers.folderId, resolvedId))
          .run();

        for (let i = 0; i < folder.spaceIds.length; i++) {
          const spaceId = folder.spaceIds[i];
          if (!spaceId) continue;
          tx.insert(schema.spaceFolderMembers).values({
            folderId: resolvedId,
            spaceId,
            position: i,
          }).run();
        }
      }

      // Delete folders that are no longer in the request
      for (const existingId of existingFolderIds) {
        if (!keepFolderIds.has(existingId)) {
          tx.delete(schema.spaceFolderMembers)
            .where(eq(schema.spaceFolderMembers.folderId, existingId))
            .run();
          tx.delete(schema.spaceFolders)
            .where(and(eq(schema.spaceFolders.id, existingId), eq(schema.spaceFolders.userId, userId)))
            .run();
        }
      }

      // Replace new:* keys in items array with server-generated IDs
      const finalItems: SpaceLayoutItem[] = items.map(item => {
        if (item.t === 'f' && newIdMap.has(item.id)) {
          return { t: 'f' as const, id: newIdMap.get(item.id)! };
        }
        return item;
      });

      // Upsert user_space_layout
      const existing = tx.select().from(schema.userSpaceLayout)
        .where(eq(schema.userSpaceLayout.userId, userId)).get();
      if (existing) {
        tx.update(schema.userSpaceLayout)
          .set({ layout: JSON.stringify(finalItems), updatedAt: effectiveTs })
          .where(eq(schema.userSpaceLayout.userId, userId))
          .run();
      } else {
        tx.insert(schema.userSpaceLayout).values({
          userId,
          layout: JSON.stringify(finalItems),
          updatedAt: effectiveTs,
        }).run();
      }
    });

    // Build response: fetch final state
    const finalLayout = db.select().from(schema.userSpaceLayout)
      .where(eq(schema.userSpaceLayout.userId, userId)).get();
    const finalItems: SpaceLayoutItem[] = finalLayout ? JSON.parse(finalLayout.layout) : [];

    const finalFolderRows = db.select().from(schema.spaceFolders)
      .where(eq(schema.spaceFolders.userId, userId))
      .orderBy(schema.spaceFolders.position)
      .all();

    const responseFolders: SpaceFolder[] = [];
    for (const folder of finalFolderRows) {
      const memberRows = db.select()
        .from(schema.spaceFolderMembers)
        .where(eq(schema.spaceFolderMembers.folderId, folder.id))
        .orderBy(schema.spaceFolderMembers.position)
        .all();
      responseFolders.push({
        id: folder.id,
        userId: folder.userId,
        name: folder.name,
        color: folder.color,
        position: folder.position ?? 0,
        spaceIds: memberRows.map(m => m.spaceId),
      });
    }

    const layoutUpdatedAt = finalLayout?.updatedAt ?? effectiveTs;

    // Broadcast to user's other connections (multi-tab sync)
    connectionManager.sendToUser(userId, {
      type: 'space_layout_updated',
      layout: finalItems,
      folders: responseFolders,
      updatedAt: layoutUpdatedAt,
    });

    return reply.code(200).send({ items: finalItems, folders: responseFolders, updatedAt: layoutUpdatedAt });
  });

  app.get<{ Params: { id: string } }>('/api/users/:id', { preHandler: authenticate }, async (request, reply) => {
    const { id } = request.params;
    const db = getDb();

    const user = db.select().from(schema.users).where(eq(schema.users.id, id)).get();
    if (!user) {
      return sendError(reply, 404, 'user_not_found');
    }

    return reply.code(200).send(sanitizeUser(user));
  });

  app.get<{ Params: { id: string }; Querystring: { homeUserId?: string } }>(
    '/api/users/:id/mutuals', { preHandler: authenticate }, async (request, reply) => {
    const { id: targetId } = request.params;
    const homeUserId = request.query.homeUserId;
    const myId = request.userId;
    const db = getDb();

    // Resolve target: try path ID first, then homeUserId fallback (federation)
    let resolvedTargetId = targetId;
    const directUser = db.select().from(schema.users).where(eq(schema.users.id, targetId)).get();
    if (!directUser && homeUserId) {
      const fallbackUser = db.select().from(schema.users)
        .where(or(eq(schema.users.homeUserId, homeUserId), eq(schema.users.id, homeUserId))).get();
      if (fallbackUser) resolvedTargetId = fallbackUser.id;
    }

    // Mutual friends: users who are friends with both me and the target
    const myFriendRows = db.select().from(schema.friends).where(
      or(eq(schema.friends.userId, myId), eq(schema.friends.friendId, myId))
    ).all();
    const targetFriendRows = db.select().from(schema.friends).where(
      or(eq(schema.friends.userId, resolvedTargetId), eq(schema.friends.friendId, resolvedTargetId))
    ).all();
    const myFriendIds = new Set(myFriendRows.map(f => f.userId === myId ? f.friendId : f.userId));
    const targetFriendIds = new Set(targetFriendRows.map(f => f.userId === resolvedTargetId ? f.friendId : f.userId));
    const mutualFriendIds = [...myFriendIds].filter((id) => targetFriendIds.has(id));

    const mutualFriends = mutualFriendIds.length > 0
      ? db.select().from(schema.users).where(inArray(schema.users.id, mutualFriendIds)).all().map(u => sanitizeUser(u))
      : [];

    // Mutual spaces: spaces both me and the target are members of
    const myMemberships = db.select().from(schema.spaceMembers).where(eq(schema.spaceMembers.userId, myId)).all();
    const targetMemberships = db.select().from(schema.spaceMembers).where(eq(schema.spaceMembers.userId, resolvedTargetId)).all();
    const mySpaceIds = new Set(myMemberships.map((m) => m.spaceId));
    const targetSpaceIds = new Set(targetMemberships.map((m) => m.spaceId));
    const mutualSpaceIds = [...mySpaceIds].filter((id) => targetSpaceIds.has(id));

    const mutualSpaces = mutualSpaceIds.length > 0
      ? db.select({ id: schema.spaces.id, name: schema.spaces.name, icon: schema.spaces.icon, avatarColor: schema.spaces.avatarColor })
          .from(schema.spaces)
          .where(inArray(schema.spaces.id, mutualSpaceIds))
          .all()
      : [];

    return reply.code(200).send({ mutualFriends, mutualSpaces });
  });

  // POST /api/users/@me/game-icon — upload a locally extracted game icon (deduplicated by SHA-256)
  app.post<{ Body: { mime?: string; base64?: string } }>('/api/users/@me/game-icon', {
    preHandler: authenticate,
  }, async (request, reply) => {
    const mime = typeof request.body?.mime === 'string' ? request.body.mime.trim().toLowerCase() : '';
    const base64 = typeof request.body?.base64 === 'string' ? request.body.base64.trim() : '';
    const ext = mime === 'image/png' ? 'png' : mime === 'image/jpeg' ? 'jpg' : mime === 'image/webp' ? 'webp' : null;
    if (!ext || !base64 || base64.length > 750_000) {
      return sendError(reply, 400, 'validation_failed');
    }
    const bytes = Buffer.from(base64, 'base64');
    if (bytes.length === 0 || bytes.length > 512 * 1024) {
      return sendError(reply, 400, 'validation_failed');
    }
    // Verify image magic bytes
    const isPng = bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
    const isJpg = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    const isWebp = bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP';
    if (!isPng && !isJpg && !isWebp) {
      return sendError(reply, 400, 'validation_failed');
    }

    const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 32);
    const filename = `game-icon-${hash}.${ext}`;
    const dest = path.join(config.uploadDir, filename);
    if (!fs.existsSync(dest)) {
      fs.mkdirSync(config.uploadDir, { recursive: true });
      fs.writeFileSync(dest, bytes);
    }
    return reply.code(200).send({ url: `/api/uploads/${filename}` });
  });
}
