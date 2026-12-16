import { create } from 'zustand';
import type { ClientKind } from '@backspace/shared';
import { flushDeferredAlertsForOrigin } from '../utils/notificationPriorityQueue';

export interface NotificationPriorityState {
  isPrimary: boolean;
  delayMs: number;
  primaryClient: ClientKind | null;
  activeSessions: number;
}

export const DEFAULT_NOTIFICATION_PRIORITY: NotificationPriorityState = {
  isPrimary: true,
  delayMs: 0,
  primaryClient: null,
  activeSessions: 1,
};

interface NotificationPriorityStore {
  byOrigin: Record<string, NotificationPriorityState>;
  setPriority: (origin: string, next: NotificationPriorityState) => void;
  clearOrigin: (origin: string) => void;
  reset: () => void;
}

export const useNotificationPriorityStore = create<NotificationPriorityStore>((set, get) => ({
  byOrigin: {},
  setPriority: (origin, next) => {
    const prev = get().byOrigin[origin];
    const unchanged =
      prev !== undefined
      && prev.isPrimary === next.isPrimary
      && prev.delayMs === next.delayMs
      && prev.primaryClient === next.primaryClient
      && prev.activeSessions === next.activeSessions;
    if (unchanged) return;

    const becameImmediate = (prev ? !prev.isPrimary && prev.delayMs > 0 : false)
      && (next.isPrimary || next.delayMs <= 0);

    set((state) => ({
      byOrigin: {
        ...state.byOrigin,
        [origin]: next,
      },
    }));

    // If the active device just went idle/disconnected and promoted us to
    // primary, immediately fire any unread alerts that were waiting.
    if (becameImmediate) {
      flushDeferredAlertsForOrigin(origin);
    }
  },
  clearOrigin: (origin) => {
    if (!(origin in get().byOrigin)) return;
    set((state) => {
      const next = { ...state.byOrigin };
      delete next[origin];
      return { byOrigin: next };
    });
  },
  reset: () => set({ byOrigin: {} }),
}));

export function getNotificationPriorityForOrigin(origin: string): NotificationPriorityState {
  return useNotificationPriorityStore.getState().byOrigin[origin] ?? DEFAULT_NOTIFICATION_PRIORITY;
}

/**
 * Returns the delay in milliseconds that this device should wait before
 * alerting for a new message from `origin` (`0` = alert immediately).
 */
export function getNotificationDelayForOrigin(origin: string): number {
  const priority = getNotificationPriorityForOrigin(origin);
  if (priority.isPrimary || priority.delayMs <= 0) return 0;
  return priority.delayMs;
}
