import { eq, inArray } from 'drizzle-orm';
import { ownsChosenStatus, type Activity, type ChosenUserStatus } from '@backspace/shared';
import { stripActivitiesDetails } from '@backspace/shared/src/activities.js';
import { getDb, schema } from '../db/index.js';
import { connectionManager } from './handler.js';
import { collectProfileBroadcastTargetIds } from '../utils/userDeletion.js';
import { presenceUpdateEvent, presenceUpdateFor, snapshotActivities } from './presenceEvent.js';
import { showReplicaChoice } from './replicaPresence.js';

/**
 * The one path for a user changing their own status, shared by REST
 * `PATCH /api/users/@me` and the WS `presence_update` client event.
 *
 * - A row that owns its choice (native or detached, `ownsChosenStatus`): writes
 *   `chosen_status`, so the choice survives disconnects, restarts and the boot
 *   presence reset.
 * - Replicated row: the choice belongs to the home instance, so only the live
 *   `status` moves, until the home's next projection or the end of the last
 *   session here (`showReplicaChoice`). `chosen_status` on a replicated row is
 *   never written here and never read anywhere.
 * - Live `status` follows only while the user has a connection: 'offline'
 *   keeps meaning "no connection". Without one, nobody is told anything; the
 *   next socket auth publishes the choice (utils/presenceStatus.ts).
 * - While connected: updates the in-memory status cache (later activity
 *   broadcasts read it), tells friends, DM and space co-members and the user's
 *   own other sessions, and relays to peers (a no-op for replicated rows).
 */
export function applyChosenStatus(userId: string, status: ChosenUserStatus): void {
  const db = getDb();
  const row = db
    .select({ homeInstance: schema.users.homeInstance, federationHomeOrphaned: schema.users.federationHomeOrphaned })
    .from(schema.users)
    .where(eq(schema.users.id, userId))
    .get();
  if (!row) return;

  const ownsChoice = ownsChosenStatus(row);
  const connected = connectionManager.isUserOnline(userId);

  if (ownsChoice && connected) {
    db.update(schema.users).set({ chosenStatus: status, status }).where(eq(schema.users.id, userId)).run();
  } else if (ownsChoice) {
    db.update(schema.users).set({ chosenStatus: status }).where(eq(schema.users.id, userId)).run();
  } else if (connected) {
    showReplicaChoice(userId, status);
  }

  if (!connected) return;

  connectionManager.setUserStatus(userId, status);
  const rawActivities: Activity[] = connectionManager.getUserActivities(userId);
  const activities: Activity[] = (connectionManager.getUserShowActivityDetails?.(userId) ?? true)
    ? rawActivities
    : stripActivitiesDetails(rawActivities);
  const payload = presenceUpdateFor(userId, status, activities.length > 0 ? activities : undefined);
  for (const uid of collectProfileBroadcastTargetIds(userId)) connectionManager.sendToUser(uid, payload);
  connectionManager.sendToUser(userId, payload);

  void import('../utils/federationPresence.js').then(({ queuePresenceRelay }) => {
    try { queuePresenceRelay(userId, status, activities); } catch (e) { console.warn('[presence] queuePresenceRelay(chosen) failed', e); }
  });
}

/**
 * Send `recipientId`'s sessions the current presence of `subjectId`: status and
 * the activity snapshot (live or relayed activities, else the custom status),
 * as the ready payload would report them. An offline subject reports no
 * activities.
 */
export function sendPresenceSnapshot(recipientId: string, subjectId: string): void {
  const subject = getDb()
    .select({
      id: schema.users.id,
      homeUserId: schema.users.homeUserId,
      homeInstance: schema.users.homeInstance,
      status: schema.users.status,
      customStatus: schema.users.customStatus,
      showActivityDetails: schema.users.showActivityDetails,
    })
    .from(schema.users)
    .where(eq(schema.users.id, subjectId))
    .get();
  if (!subject) return;
  const status = subject.status ?? 'offline';
  const rawLive = connectionManager.getUserActivities(subject.id);
  const hideDetails = subject.showActivityDetails === 0 || !(connectionManager.getUserShowActivityDetails?.(subject.id) ?? true);
  const effectiveLive = hideDetails ? stripActivitiesDetails(rawLive) : rawLive;
  const activities = status === 'offline'
    ? []
    : snapshotActivities(effectiveLive, subject.customStatus);
  connectionManager.sendToUser(recipientId, presenceUpdateEvent(subject, status, activities));
}

/**
 * A friendship between two rows of this instance was just created. Presence
 * events only fire on change, so without this a friend who was already in a
 * game when the friendship formed would show none until it changed (#340).
 *
 * - Each side's sessions get the other's current presence.
 * - For each native side whose new friend is replicated, the friend's home is
 *   sent the native's current presence, so it can keep the activities and tell
 *   the friend (`snapshotPresenceForFriend`).
 */
export function exchangeFriendPresence(userIdA: string, userIdB: string): void {
  // Best effort: the friendship is already committed and its own relay still
  // has to go out, so nothing here may throw into the caller.
  try {
    sendPresenceSnapshot(userIdA, userIdB);
    sendPresenceSnapshot(userIdB, userIdA);
    const rows = getDb()
      .select({ id: schema.users.id, showActivityDetails: schema.users.showActivityDetails })
      .from(schema.users)
      .where(inArray(schema.users.id, [userIdA, userIdB]))
      .all();
    const showDetailsById = new Map(rows.map((r) => [r.id, r.showActivityDetails]));
    const rawA = connectionManager.getUserActivities(userIdA);
    const rawB = connectionManager.getUserActivities(userIdB);
    const hideA = showDetailsById.get(userIdA) === 0 || !(connectionManager.getUserShowActivityDetails?.(userIdA) ?? true);
    const hideB = showDetailsById.get(userIdB) === 0 || !(connectionManager.getUserShowActivityDetails?.(userIdB) ?? true);
    const activitiesA = hideA ? stripActivitiesDetails(rawA) : rawA;
    const activitiesB = hideB ? stripActivitiesDetails(rawB) : rawB;
    // Imported lazily: federationPresence reaches the federation routes, which
    // import the WS handler that imports this module.
    void import('../utils/federationPresence.js')
      .then(({ snapshotPresenceForFriend }) => {
        snapshotPresenceForFriend(userIdA, userIdB, activitiesA);
        snapshotPresenceForFriend(userIdB, userIdA, activitiesB);
      })
      .catch((e: unknown) => { console.warn('[presence] snapshotPresenceForFriend failed', e); });
  } catch (e) {
    console.warn('[presence] exchangeFriendPresence failed', e);
  }
}
