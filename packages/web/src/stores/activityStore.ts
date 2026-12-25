import { create } from 'zustand';
import type { Activity } from '@backspace/shared';
import { stripActivitiesDetails } from '@backspace/shared/src/activities.js';
import { wsSendAll } from '../hooks/useWebSocket';
import { userKey, type PresenceSubject } from '../utils/identity';

let pushTimer: ReturnType<typeof setTimeout> | null = null;
let lastPushSentAt = 0;
const ACTIVITY_DEBOUNCE_MS = 1500;
const ACTIVITY_MIN_INTERVAL_MS = 3200;

/** An activity list delivered for one user by one origin. */
export interface ActivityEntry {
  subject: PresenceSubject;
  activities: Activity[];
}

/**
 * The activities held for `subject` as delivered or listed by `origin`.
 * Every reader goes through this, so all views of one person agree.
 */
export function activitiesFor(
  userActivities: Map<string, Activity[]>,
  subject: PresenceSubject,
  origin: string,
): Activity[] {
  return userActivities.get(userKey(subject, origin)) ?? [];
}

interface ActivityState {
  /** Keyed by `userKey` (the person's home identity), never by a raw row id. */
  userActivities: Map<string, Activity[]>;
  /**
   * `userKey` → the origin whose delivery set that entry last. A `ready`
   * is an origin's full snapshot, so it replaces exactly the entries that
   * origin set (`initActivities`); an entry another origin set last is that
   * origin's to change.
   */
  activityWriters: Map<string, string>;
  /**
   * origin → (row id → subject), from the members an older server's `ready`
   * listed. Such a server sends `presence_update` with its row id only; this
   * is how `presenceSubjectOf` names a row of a space that is not open
   * (`utils/presenceSubject.ts`). No entry for a server that sends the
   * identity fields itself.
   */
  originRows: Map<string, Map<string, PresenceSubject>>;
  showActivity: boolean;
  showActivityDetails: boolean;
  myActivities: Activity[] | null;

  setUserActivities: (subject: PresenceSubject, origin: string, activities: Activity[]) => void;
  clearUserActivities: (subject: PresenceSubject, origin: string) => void;
  /**
   * Replace what `origin` set with its `ready` snapshot `entries`.
   * `coveredRows` is null for a current server, whose snapshot covers everyone
   * it reports on: every entry it set is replaced. An older server's snapshot
   * covered only the space and DM members its `ready` lists (`readyRowIndex`),
   * so only the entries of those rows are replaced; a friend it reports on
   * only live keeps what it last reported.
   */
  initActivities: (entries: ActivityEntry[], origin: string, coveredRows?: ReadonlyMap<string, PresenceSubject> | null) => void;
  /** Record (or, with null, drop) the rows an older server's `ready` listed. */
  setOriginRows: (origin: string, rows: Map<string, PresenceSubject> | null) => void;
  setShowActivity: (show: boolean) => void;
  setShowActivityDetails: (show: boolean) => void;
  pushActivities: (activities: Activity[]) => void;
  markActivitySentNow: () => void;
  flushClearOnUnload: () => void;
  reset: () => void;
}

export const useActivityStore = create<ActivityState>((set, get) => ({
  userActivities: new Map(),
  activityWriters: new Map(),
  originRows: new Map(),
  showActivity: true,
  showActivityDetails: true,
  myActivities: null,

  setUserActivities: (subject, origin, activities) => {
    const key = userKey(subject, origin);
    set((state) => {
      const next = new Map(state.userActivities);
      const writers = new Map(state.activityWriters);
      if (activities.length === 0) {
        next.delete(key);
        writers.delete(key);
      } else {
        next.set(key, activities);
        writers.set(key, origin);
      }
      return { userActivities: next, activityWriters: writers };
    });
  },

  clearUserActivities: (subject, origin) => {
    const key = userKey(subject, origin);
    set((state) => {
      const next = new Map(state.userActivities);
      const writers = new Map(state.activityWriters);
      next.delete(key);
      writers.delete(key);
      return { userActivities: next, activityWriters: writers };
    });
  },

  initActivities: (entries, origin, coveredRows) => {
    set((state) => {
      const next = new Map(state.userActivities);
      const writers = new Map(state.activityWriters);
      const covered = coveredRows
        ? new Set([...coveredRows.values()].map((subject) => userKey(subject, origin)))
        : null;
      // What this origin reported before and its snapshot no longer lists has
      // ended while the client was not hearing from it.
      for (const [key, writer] of state.activityWriters) {
        if (writer !== origin) continue;
        if (covered && !covered.has(key)) continue;
        next.delete(key);
        writers.delete(key);
      }
      for (const { subject, activities } of entries) {
        const key = userKey(subject, origin);
        if (activities.length > 0) {
          next.set(key, activities);
          writers.set(key, origin);
        } else {
          next.delete(key);
          writers.delete(key);
        }
      }
      return { userActivities: next, activityWriters: writers };
    });
  },

  setOriginRows: (origin, rows) => {
    set((state) => {
      if (!rows && !state.originRows.has(origin)) return state;
      const originRows = new Map(state.originRows);
      if (rows) originRows.set(origin, rows);
      else originRows.delete(origin);
      return { originRows };
    });
  },

  setShowActivity: (show) => {
    set({ showActivity: show });
    if (!show) {
      if (pushTimer) { clearTimeout(pushTimer); pushTimer = null; }
      wsSendAll({ type: 'activity_update', activities: [] });
      set({ myActivities: null });
    }
  },

  setShowActivityDetails: (show) => {
    set((state) => {
      if (!show && state.myActivities && state.myActivities.length > 0) {
        return {
          showActivityDetails: false,
          myActivities: stripActivitiesDetails(state.myActivities),
        };
      }
      return { showActivityDetails: show };
    });
  },

  markActivitySentNow: () => {
    lastPushSentAt = Date.now();
  },

  pushActivities: (activities) => {
    const initial = get();
    if (!initial.showActivity) return;
    const hadActive = (initial.myActivities?.length ?? 0) > 0;
    const stored = initial.showActivityDetails ? activities : stripActivitiesDetails(activities);
    set({ myActivities: stored });
    if (pushTimer) {
      clearTimeout(pushTimer);
      pushTimer = null;
    }
    if (activities.length === 0) {
      if (hadActive) {
        lastPushSentAt = Date.now();
        wsSendAll({ type: 'activity_update', activities: [] });
      }
      return;
    }
    const elapsedSinceSend = Date.now() - lastPushSentAt;
    const delayMs = Math.max(ACTIVITY_DEBOUNCE_MS, ACTIVITY_MIN_INTERVAL_MS - elapsedSinceSend);
    pushTimer = setTimeout(() => {
      pushTimer = null;
      const state = get();
      if (!state.showActivity) return;
      const latest = state.myActivities;
      if (!latest || latest.length === 0) return;
      const effective = state.showActivityDetails ? latest : stripActivitiesDetails(latest);
      lastPushSentAt = Date.now();
      wsSendAll({ type: 'activity_update', activities: effective });
    }, delayMs);
  },

  flushClearOnUnload: () => {
    if (pushTimer) {
      clearTimeout(pushTimer);
      pushTimer = null;
    }
    const state = get();
    if (state.showActivity && state.myActivities && state.myActivities.length > 0) {
      set({ myActivities: [] });
      wsSendAll({ type: 'activity_update', activities: [] });
    }
  },

  reset: () => {
    if (pushTimer) { clearTimeout(pushTimer); pushTimer = null; }
    set({
      userActivities: new Map(),
      activityWriters: new Map(),
      originRows: new Map(),
      showActivity: true,
      showActivityDetails: true,
      myActivities: null,
    });
  },
}));
