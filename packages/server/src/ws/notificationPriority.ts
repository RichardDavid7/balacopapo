import {
  DEFAULT_NOTIFICATION_PRIORITY_DELAY_SECONDS,
  MAX_NOTIFICATION_PRIORITY_DELAY_SECONDS,
  type ClientKind,
} from '@backspace/shared';

/**
 * How long a non-focused session with `active: true` (e.g. Desktop minimized
 * while the user is actively using the PC) stays eligible as the primary
 * notification device without a newer activity heartbeat.
 */
export const ACTIVE_DEVICE_FRESHNESS_MS = 3 * 60_000;

/**
 * Upper bound for a focused session to remain eligible if its tab freezes or
 * stops sending periodic activity keep-alives.
 */
export const FOCUSED_DEVICE_FRESHNESS_MS = 5 * 60_000;

export interface DeviceSessionActivity {
  clientKind: ClientKind | null;
  focused: boolean;
  active: boolean;
  lastInteractionAt: number;
  activeChannelId: string | null;
  inVoiceCall: boolean;
}

export interface NotificationPriorityDecision {
  isPrimary: boolean;
  delayMs: number;
  primaryClient: ClientKind | null;
  activeSessions: number;
}

export interface SessionActivityEntry<Id = unknown> extends DeviceSessionActivity {
  id: Id;
}

const CLIENT_KIND_TIEBREAKER: Record<ClientKind, number> = {
  desktop: 3,
  web: 2,
  mobile: 1,
};

export function clampNotificationPriorityDelaySeconds(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_NOTIFICATION_PRIORITY_DELAY_SECONDS;
  }
  return Math.max(0, Math.min(MAX_NOTIFICATION_PRIORITY_DELAY_SECONDS, Math.round(value)));
}

function sessionPriorityTier(session: DeviceSessionActivity, now: number): number {
  const ageMs = Math.max(0, now - session.lastInteractionAt);
  if (session.focused && session.active && ageMs < FOCUSED_DEVICE_FRESHNESS_MS) {
    return 3;
  }
  if (session.inVoiceCall) {
    return 2;
  }
  if (session.active && ageMs < ACTIVE_DEVICE_FRESHNESS_MS) {
    return 1;
  }
  return 0;
}

function clientKindRank(kind: ClientKind | null): number {
  return kind ? CLIENT_KIND_TIEBREAKER[kind] : 0;
}

/**
 * Minimum interaction lead (ms) another device in the SAME priority tier must
 * have before taking over from the current primary session. Prevents ping-pong
 * flapping between two active sessions whose periodic keep-alive heartbeats
 * interleave every 20–45s. Higher tiers (e.g. focusing the other window or
 * joining voice) still switch immediately.
 */
export const PRIMARY_SWITCH_HYSTERESIS_MS = 15_000;

/**
 * Picks the currently-in-use session that should receive notifications first.
 * Returns `null` when the user has 0–1 sessions or when every session is idle,
 * meaning no session should suppress/defer any other session.
 */
export function selectPrimarySession<Id>(
  sessions: readonly SessionActivityEntry<Id>[],
  now: number,
  currentPrimaryId?: Id | null,
): SessionActivityEntry<Id> | null {
  if (sessions.length <= 1) return null;

  let winner: SessionActivityEntry<Id> | null = null;
  let winnerTier = 0;

  for (const session of sessions) {
    const tier = sessionPriorityTier(session, now);
    if (tier <= 0) continue;

    if (!winner || tier > winnerTier) {
      winner = session;
      winnerTier = tier;
      continue;
    }

    if (tier === winnerTier) {
      if (session.lastInteractionAt > winner.lastInteractionAt) {
        winner = session;
      } else if (
        session.lastInteractionAt === winner.lastInteractionAt
        && clientKindRank(session.clientKind) > clientKindRank(winner.clientKind)
      ) {
        winner = session;
      }
    }
  }

  if (!winner) return null;

  // Hysteresis: if the previously-primary session is still alive in the same
  // tier and the challenger is not clearly fresher by at least
  // PRIMARY_SWITCH_HYSTERESIS_MS, keep the current primary stable.
  if (currentPrimaryId !== undefined && currentPrimaryId !== null && winner.id !== currentPrimaryId) {
    const currentPrimary = sessions.find((s) => s.id === currentPrimaryId);
    if (currentPrimary) {
      const currentTier = sessionPriorityTier(currentPrimary, now);
      if (
        currentTier === winnerTier
        && winner.lastInteractionAt - currentPrimary.lastInteractionAt < PRIMARY_SWITCH_HYSTERESIS_MS
      ) {
        return currentPrimary;
      }
    }
  }

  return winner;
}

/**
 * Computes the per-session notification priority decision for all live
 * connections of a single user.
 */
export function computeNotificationPriorities<Id>(
  sessions: readonly SessionActivityEntry<Id>[],
  delaySeconds: number,
  now = Date.now(),
  currentPrimaryId?: Id | null,
): Map<Id, NotificationPriorityDecision> {
  const clampedSeconds = clampNotificationPriorityDelaySeconds(delaySeconds);
  const activeSessions = sessions.length;
  const result = new Map<Id, NotificationPriorityDecision>();

  if (activeSessions === 0) return result;

  const primary = clampedSeconds > 0 ? selectPrimarySession(sessions, now, currentPrimaryId) : null;
  const delayMs = primary ? clampedSeconds * 1000 : 0;

  for (const session of sessions) {
    const isPrimary = !primary || session.id === primary.id;
    result.set(session.id, {
      isPrimary,
      delayMs: isPrimary ? 0 : delayMs,
      primaryClient: primary ? primary.clientKind : null,
      activeSessions,
    });
  }

  return result;
}

export function samePriorityDecision(
  a: NotificationPriorityDecision | undefined,
  b: NotificationPriorityDecision,
): boolean {
  if (!a) return false;
  return (
    a.isPrimary === b.isPrimary
    && a.delayMs === b.delayMs
    && a.primaryClient === b.primaryClient
    && a.activeSessions === b.activeSessions
  );
}
