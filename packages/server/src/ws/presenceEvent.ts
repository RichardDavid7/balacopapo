import { eq } from 'drizzle-orm';
import type { Activity, ActivityAssets, ActivityPlayback, ActivityTimestamps, ActivityType, PresenceIdentity, ServerEvent } from '@backspace/shared';
import { ACTIVITY_LIMITS, normalizeActivityParty } from '@backspace/shared/src/activities.js';
import { getDb, schema } from '../db/index.js';

/**
 * The S→C `presence_update` event, built in one place so every emitter names
 * the subject the same way.
 *
 * `userId` is this instance's row id. The row's federated identity rides along
 * (`homeUserId`/`homeInstance`, null for a native row), because the client keys
 * activities by that identity: a replicated row here and the person's native
 * row on their home must land on the same key (#340).
 *
 * Kept free of `connectionManager` so the WS handler, the presence relay and
 * the federation receivers can all import it without an import cycle.
 */
export type PresenceUpdateEvent = Extract<ServerEvent, { type: 'presence_update' }>;

interface IdentityRow {
  homeUserId: string | null;
  homeInstance: string | null;
}

/** The identity a client needs to key a row's presence. Null pair for a native row. */
export function presenceIdentityOf(row: IdentityRow): PresenceIdentity {
  if (!row.homeInstance) return { homeUserId: null, homeInstance: null };
  return { homeUserId: row.homeUserId, homeInstance: row.homeInstance };
}

/**
 * Build a presence_update about a row already in hand. `activities` omitted
 * means "unchanged" to the client; an empty array clears.
 */
export function presenceUpdateEvent(
  subject: { id: string } & IdentityRow,
  status: string,
  activities?: Activity[],
): PresenceUpdateEvent {
  return {
    type: 'presence_update',
    userId: subject.id,
    status,
    ...(activities !== undefined ? { activities } : {}),
    ...presenceIdentityOf(subject),
  };
}

/** Build a presence_update about `userId`, reading its identity from the users table. */
export function presenceUpdateFor(userId: string, status: string, activities?: Activity[]): PresenceUpdateEvent {
  const row = getDb()
    .select({ homeUserId: schema.users.homeUserId, homeInstance: schema.users.homeInstance })
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .get();
  return presenceUpdateEvent({ id: userId, homeUserId: row?.homeUserId ?? null, homeInstance: row?.homeInstance ?? null }, status, activities);
}

/**
 * The activity set a snapshot reports for a user: their live (or relayed)
 * activities, else their custom status as a `custom` activity. Used by the
 * ready payload and by the friendship snapshot, so both show the same thing.
 */
export function snapshotActivities(live: Activity[], customStatus: string | null): Activity[] {
  if (live.length > 0) return live;
  return customStatus ? [{ type: 'custom', name: customStatus }] : [];
}

// ─── Activity Validation ──────────────────────────────────────────────────

const VALID_ACTIVITY_TYPES = new Set<string>(['custom', 'playing', 'looking_to_play', 'listening', 'watching', 'streaming']);
const MAX_TIMESTAMP = 4102444800000;
const MAX_PLAYBACK_MS = 7 * 24 * 60 * 60 * 1000;
const SAFE_UPLOAD_FILENAME_RE = /^[a-zA-Z0-9._-]+$/;

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function isSafeHttpUrl(value: string): boolean {
  if (!value.startsWith('https://') && !value.startsWith('http://')) {
    return false;
  }
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false;
    }
    if (parsed.username || parsed.password) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Validate an activity asset image URL (http/https without embedded credentials,
 * `/api/uploads/<filename>`, or bare upload filename). Rejects `javascript:`,
 * `data:`, `vbscript:`, `file:`, `.`, `..`, control chars, traversal, and query/hash tricks on local paths.
 */
export function isSafeActivityImageUrl(value: string): boolean {
  if (value.length === 0 || value.length > ACTIVITY_LIMITS.MAX_URL_LENGTH || hasControlChars(value)) {
    return false;
  }
  if (value.startsWith('/api/uploads/')) {
    const rest = value.slice('/api/uploads/'.length);
    return rest.length > 0 && rest !== '.' && rest !== '..' && !rest.includes('..') && SAFE_UPLOAD_FILENAME_RE.test(rest);
  }
  if (value !== '.' && value !== '..' && !value.includes('..') && SAFE_UPLOAD_FILENAME_RE.test(value)) {
    return true;
  }
  return isSafeHttpUrl(value);
}

/**
 * Validate and normalize an activity list from a client or a peer. Null when
 * anything in it is malformed or over the limits in `ACTIVITY_LIMITS`.
 */
export function validateActivities(raw: unknown): Activity[] | null {
  if (!Array.isArray(raw)) return null;
  if (raw.length > ACTIVITY_LIMITS.MAX_ACTIVITIES_PER_USER) return null;

  const validated: Activity[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') return null;
    const obj = item as Record<string, unknown>;
    if (!VALID_ACTIVITY_TYPES.has(obj.type as string)) return null;
    if (typeof obj.name !== 'string') return null;
    // Checked on the trimmed name, which is what is stored and relayed: a
    // name a sender accepts must pass every receiver's check too.
    if (obj.name.trim().length === 0 || obj.name.length > ACTIVITY_LIMITS.MAX_NAME_LENGTH) return null;

    const activity: Activity = { type: obj.type as ActivityType, name: (obj.name as string).trim() };

    if (typeof obj.details === 'string' && obj.details.length <= ACTIVITY_LIMITS.MAX_DETAILS_LENGTH) {
      const trimmed = obj.details.trim();
      if (trimmed.length > 0) activity.details = trimmed;
    }
    if (typeof obj.state === 'string' && obj.state.length <= ACTIVITY_LIMITS.MAX_STATE_LENGTH) {
      const trimmed = obj.state.trim();
      if (trimmed.length > 0) activity.state = trimmed;
    }
    if (
      typeof obj.url === 'string'
      && obj.url.length <= ACTIVITY_LIMITS.MAX_URL_LENGTH
      && !hasControlChars(obj.url)
      && isSafeHttpUrl(obj.url)
    ) {
      activity.url = obj.url;
    }

    if (obj.timestamps && typeof obj.timestamps === 'object') {
      const tsObj = obj.timestamps as Record<string, unknown>;
      const ts: ActivityTimestamps = {};
      if (typeof tsObj.start === 'number' && tsObj.start >= 0 && tsObj.start <= MAX_TIMESTAMP) ts.start = tsObj.start;
      if (typeof tsObj.end === 'number' && tsObj.end >= 0 && tsObj.end <= MAX_TIMESTAMP) ts.end = tsObj.end;
      if (ts.start !== undefined || ts.end !== undefined) activity.timestamps = ts;
    }

    if (obj.playback && typeof obj.playback === 'object') {
      const playbackObj = obj.playback as Record<string, unknown>;
      const positionMs = playbackObj.positionMs;
      const durationMs = playbackObj.durationMs;
      if (
        typeof positionMs === 'number'
        && Number.isFinite(positionMs)
        && positionMs >= 0
        && positionMs <= MAX_PLAYBACK_MS
      ) {
        const playback: ActivityPlayback = { positionMs };
        if (
          typeof durationMs === 'number'
          && Number.isFinite(durationMs)
          && durationMs > 0
          && durationMs <= MAX_PLAYBACK_MS
        ) {
          playback.durationMs = durationMs;
          playback.positionMs = Math.min(positionMs, durationMs);
        }
        activity.playback = playback;
      }
    }

    if (obj.assets && typeof obj.assets === 'object') {
      const aObj = obj.assets as Record<string, unknown>;
      const assets: ActivityAssets = {};
      if (typeof aObj.largeImage === 'string' && isSafeActivityImageUrl(aObj.largeImage)) assets.largeImage = aObj.largeImage;
      if (typeof aObj.largeText === 'string' && aObj.largeText.length <= ACTIVITY_LIMITS.MAX_ASSET_TEXT_LENGTH) {
        const trimmed = aObj.largeText.trim();
        if (trimmed.length > 0) assets.largeText = trimmed;
      }
      if (typeof aObj.smallImage === 'string' && isSafeActivityImageUrl(aObj.smallImage)) assets.smallImage = aObj.smallImage;
      if (typeof aObj.smallText === 'string' && aObj.smallText.length <= ACTIVITY_LIMITS.MAX_ASSET_TEXT_LENGTH) {
        const trimmed = aObj.smallText.trim();
        if (trimmed.length > 0) assets.smallText = trimmed;
      }
      if (Object.keys(assets).length > 0) activity.assets = assets;
    }

    const party = normalizeActivityParty(obj.party);
    if (party) {
      activity.party = party;
    }

    validated.push(activity);
  }
  return validated;
}
