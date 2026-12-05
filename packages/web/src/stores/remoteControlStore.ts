import { create } from 'zustand';
import type { RemoteControlRevokeReason } from '../p2p/p2pControlProtocol';

export interface RemoteControlPendingRequest {
  requesterUserId: string;
  requesterName: string;
  requestedAt: number;
  expiresAt: number;
}

export interface ActiveRemoteController {
  userId: string;
  displayName: string;
  sessionToken: string;
  grantedAt: number;
  pressedKeys: string[];
}

export interface RemoteControlHostAvailability {
  allowRequests: boolean;
  activeControllerId: string | null;
}

export interface OutgoingRemoteControlRequest {
  hostUserId: string;
  hostName: string;
  requestedAt: number;
}

export interface ControllingHostSession {
  hostUserId: string;
  hostName: string;
  sessionToken: string;
  grantedAt: number;
}

interface RemoteControlState {
  /** Strictly OFF by default and NEVER persisted — host must opt-in each session. */
  allowRequests: boolean;
  pendingRequests: RemoteControlPendingRequest[];
  activeController: ActiveRemoteController | null;

  /** Viewer-side state when requesting or holding control over another participant's stream. */
  outgoingRequest: OutgoingRemoteControlRequest | null;
  controllingHost: ControllingHostSession | null;
  hostAvailability: Record<string, RemoteControlHostAvailability>;

  /** Audit/diagnostic metadata for UI/tests. */
  lastRevokeReason: RemoteControlRevokeReason | null;
  lastKillSwitchAt: number | null;

  setAllowRequests: (allow: boolean) => void;
  addPendingRequest: (req: RemoteControlPendingRequest) => void;
  removePendingRequest: (requesterUserId: string) => void;
  pruneExpiredRequests: (now?: number) => RemoteControlPendingRequest[];
  setActiveController: (controller: ActiveRemoteController | null) => void;
  trackHeldKey: (code: string, pressed: boolean) => void;
  clearHeldKeys: () => string[];
  setOutgoingRequest: (req: OutgoingRemoteControlRequest | null) => void;
  setControllingHost: (session: ControllingHostSession | null) => void;
  setHostAvailability: (hostUserId: string, availability: RemoteControlHostAvailability) => void;
  clearHostAvailability: (hostUserId: string) => void;
  recordRevoke: (reason: RemoteControlRevokeReason, killSwitch?: boolean) => void;
  resetAll: () => void;
}

export const useRemoteControlStore = create<RemoteControlState>()((set, get) => ({
  allowRequests: false,
  pendingRequests: [],
  activeController: null,
  outgoingRequest: null,
  controllingHost: null,
  hostAvailability: {},
  lastRevokeReason: null,
  lastKillSwitchAt: null,

  setAllowRequests: (allowRequests) => set({ allowRequests }),

  addPendingRequest: (req) =>
    set((s) => ({
      pendingRequests: [
        ...s.pendingRequests.filter((r) => r.requesterUserId !== req.requesterUserId),
        req,
      ],
    })),

  removePendingRequest: (requesterUserId) =>
    set((s) => ({
      pendingRequests: s.pendingRequests.filter((r) => r.requesterUserId !== requesterUserId),
    })),

  pruneExpiredRequests: (now = Date.now()) => {
    const expired = get().pendingRequests.filter((r) => r.expiresAt <= now);
    if (expired.length > 0) {
      set((s) => ({
        pendingRequests: s.pendingRequests.filter((r) => r.expiresAt > now),
      }));
    }
    return expired;
  },

  setActiveController: (activeController) => set({ activeController }),

  trackHeldKey: (code, pressed) =>
    set((s) => {
      if (!s.activeController) return s;
      const current = s.activeController.pressedKeys;
      if (pressed) {
        if (current.includes(code)) return s;
        return {
          activeController: {
            ...s.activeController,
            pressedKeys: [...current, code],
          },
        };
      }
      if (!current.includes(code)) return s;
      return {
        activeController: {
          ...s.activeController,
          pressedKeys: current.filter((k) => k !== code),
        },
      };
    }),

  clearHeldKeys: () => {
    const curr = get().activeController;
    if (!curr || curr.pressedKeys.length === 0) return [];
    const released = [...curr.pressedKeys];
    set({
      activeController: {
        ...curr,
        pressedKeys: [],
      },
    });
    return released;
  },

  setOutgoingRequest: (outgoingRequest) => set({ outgoingRequest }),

  setControllingHost: (controllingHost) => set({ controllingHost }),

  setHostAvailability: (hostUserId, availability) =>
    set((s) => ({
      hostAvailability: { ...s.hostAvailability, [hostUserId]: availability },
    })),

  clearHostAvailability: (hostUserId) =>
    set((s) => {
      if (!(hostUserId in s.hostAvailability)) return s;
      const next = { ...s.hostAvailability };
      delete next[hostUserId];
      return { hostAvailability: next };
    }),

  recordRevoke: (reason, killSwitch = false) =>
    set({
      lastRevokeReason: reason,
      ...(killSwitch ? { lastKillSwitchAt: Date.now() } : {}),
    }),

  resetAll: () =>
    set({
      allowRequests: false,
      pendingRequests: [],
      activeController: null,
      outgoingRequest: null,
      controllingHost: null,
      hostAvailability: {},
    }),
}));
