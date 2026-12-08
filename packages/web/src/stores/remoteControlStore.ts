import { create } from 'zustand';
import {
  DEFAULT_REMOTE_CONTROL_PERMISSIONS,
  GAMEPAD_SLOTS,
  type GamepadSlot,
  type RemoteControlPermissions,
  type RemoteControlRevokeReason,
  type RemoteControlStatusControllerSummary,
} from '../p2p/p2pControlProtocol';

export interface RemoteControlPendingRequest {
  requesterUserId: string;
  requesterName: string;
  requestedAt: number;
  expiresAt: number;
  requestedPermissions: RemoteControlPermissions;
}

export interface ActiveRemoteController {
  userId: string;
  displayName: string;
  sessionToken: string;
  grantedAt: number;
  pressedKeys: string[];
  permissions: RemoteControlPermissions;
}

export interface RemoteControlHostAvailability {
  allowRequests: boolean;
  activeControllerId: string | null;
  controllers?: RemoteControlStatusControllerSummary[];
  occupiedGamepadSlots?: GamepadSlot[];
}

export interface OutgoingRemoteControlRequest {
  hostUserId: string;
  hostName: string;
  requestedAt: number;
  requestedPermissions: RemoteControlPermissions;
}

export interface ControllingHostSession {
  hostUserId: string;
  hostName: string;
  sessionToken: string;
  grantedAt: number;
  permissions: RemoteControlPermissions;
}

function pickPrimaryController(map: Record<string, ActiveRemoteController>): ActiveRemoteController | null {
  const values = Object.values(map);
  if (values.length === 0) return null;
  values.sort((a, b) => b.grantedAt - a.grantedAt);
  return values[0] ?? null;
}

interface RemoteControlState {
  /** Strictly OFF on cold startup / after stop / kill-switch. */
  allowRequests: boolean;
  /** Host preference for new screen shares (defaults ON so viewers see "Pedir controle" immediately; still requires explicit approval). */
  allowOnShareDefault: boolean;
  pendingRequests: RemoteControlPendingRequest[];
  /** Multi-controller map (up to 4 concurrent players/devices). */
  activeControllers: Record<string, ActiveRemoteController>;
  /** Most recent active controller (kept in sync with `activeControllers` for legacy readers). */
  activeController: ActiveRemoteController | null;

  /** Viewer-side state when requesting or holding control over another participant's stream. */
  outgoingRequest: OutgoingRemoteControlRequest | null;
  controllingHost: ControllingHostSession | null;
  /** Viewer-side full-window distraction-free mode while controlling a remote stream. */
  immersiveMode: boolean;
  hostAvailability: Record<string, RemoteControlHostAvailability>;
  /** Optional viewer-side toggle allowing keyboard keys (WASD/Arrows/Space/JKL) to emulate a virtual gamepad. */
  keyboardGamepadEmulation: boolean;
  /** Preferred local physical gamepad index (`navigator.getGamepads()[idx]`), or null for auto-first. */
  selectedLocalGamepadIndex: number | null;

  /** Audit/diagnostic metadata for UI/tests. */
  lastRevokeReason: RemoteControlRevokeReason | null;
  lastKillSwitchAt: number | null;

  setAllowRequests: (allow: boolean) => void;
  setAllowOnShareDefault: (allow: boolean) => void;
  addPendingRequest: (req: RemoteControlPendingRequest) => void;
  removePendingRequest: (requesterUserId: string) => void;
  pruneExpiredRequests: (now?: number) => RemoteControlPendingRequest[];
  setActiveController: (controller: ActiveRemoteController | null) => void;
  upsertActiveController: (controller: ActiveRemoteController) => void;
  removeActiveController: (userId: string) => ActiveRemoteController | null;
  clearActiveControllers: () => void;
  updateActiveControllerPermissions: (userId: string, permissions: RemoteControlPermissions) => void;
  getOccupiedGamepadSlots: (excludeUserId?: string) => GamepadSlot[];
  firstFreeGamepadSlot: (excludeUserId?: string) => GamepadSlot;
  trackHeldKey: (code: string, pressed: boolean, userId?: string) => void;
  clearHeldKeys: (userId?: string) => string[];
  setOutgoingRequest: (req: OutgoingRemoteControlRequest | null) => void;
  setControllingHost: (session: ControllingHostSession | null) => void;
  setImmersiveMode: (immersiveMode: boolean) => void;
  toggleImmersiveMode: () => void;
  setHostAvailability: (hostUserId: string, availability: RemoteControlHostAvailability) => void;
  clearHostAvailability: (hostUserId: string) => void;
  setKeyboardGamepadEmulation: (enabled: boolean) => void;
  setSelectedLocalGamepadIndex: (index: number | null) => void;
  recordRevoke: (reason: RemoteControlRevokeReason, killSwitch?: boolean) => void;
  resetAll: () => void;
}

export const useRemoteControlStore = create<RemoteControlState>()((set, get) => ({
  allowRequests: false,
  allowOnShareDefault: true,
  pendingRequests: [],
  activeControllers: {},
  activeController: null,
  outgoingRequest: null,
  controllingHost: null,
  immersiveMode: false,
  hostAvailability: {},
  keyboardGamepadEmulation: false,
  selectedLocalGamepadIndex: null,
  lastRevokeReason: null,
  lastKillSwitchAt: null,

  setAllowRequests: (allowRequests) => set({ allowRequests }),

  setAllowOnShareDefault: (allowOnShareDefault) => set({ allowOnShareDefault }),

  addPendingRequest: (req) =>
    set((s) => ({
      pendingRequests: [
        ...s.pendingRequests.filter((r) => r.requesterUserId !== req.requesterUserId),
        {
          ...req,
          requestedPermissions: req.requestedPermissions ?? { ...DEFAULT_REMOTE_CONTROL_PERMISSIONS },
        },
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

  setActiveController: (controller) =>
    set(() => {
      if (!controller) {
        return { activeControllers: {}, activeController: null };
      }
      const normalized: ActiveRemoteController = {
        ...controller,
        permissions: controller.permissions ?? { ...DEFAULT_REMOTE_CONTROL_PERMISSIONS },
      };
      return {
        activeControllers: { [normalized.userId]: normalized },
        activeController: normalized,
      };
    }),

  upsertActiveController: (controller) =>
    set((s) => {
      const normalized: ActiveRemoteController = {
        ...controller,
        permissions: controller.permissions ?? { ...DEFAULT_REMOTE_CONTROL_PERMISSIONS },
      };
      const next = { ...s.activeControllers, [normalized.userId]: normalized };
      return {
        activeControllers: next,
        activeController: pickPrimaryController(next),
      };
    }),

  removeActiveController: (userId) => {
    const existing = get().activeControllers[userId] ?? null;
    if (!existing) return null;
    set((s) => {
      const next = { ...s.activeControllers };
      delete next[userId];
      return {
        activeControllers: next,
        activeController: pickPrimaryController(next),
      };
    });
    return existing;
  },

  clearActiveControllers: () => set({ activeControllers: {}, activeController: null }),

  updateActiveControllerPermissions: (userId, permissions) =>
    set((s) => {
      const existing = s.activeControllers[userId];
      if (!existing) return s;
      const updated: ActiveRemoteController = {
        ...existing,
        permissions: { ...permissions },
      };
      const next = { ...s.activeControllers, [userId]: updated };
      return {
        activeControllers: next,
        activeController:
          s.activeController?.userId === userId ? updated : pickPrimaryController(next),
      };
    }),

  getOccupiedGamepadSlots: (excludeUserId) => {
    const slots: GamepadSlot[] = [];
    for (const c of Object.values(get().activeControllers)) {
      if (excludeUserId && c.userId === excludeUserId) continue;
      if (c.permissions.gamepad && c.permissions.gamepadSlot && !slots.includes(c.permissions.gamepadSlot)) {
        slots.push(c.permissions.gamepadSlot);
      }
    }
    slots.sort((a, b) => a - b);
    return slots;
  },

  firstFreeGamepadSlot: (excludeUserId) => {
    const occupied = new Set(get().getOccupiedGamepadSlots(excludeUserId));
    for (const slot of GAMEPAD_SLOTS) {
      if (!occupied.has(slot)) return slot;
    }
    return 1;
  },

  trackHeldKey: (code, pressed, userId) =>
    set((s) => {
      const targetId = userId ?? s.activeController?.userId;
      if (!targetId) return s;
      const target = s.activeControllers[targetId];
      if (!target) return s;
      const current = target.pressedKeys;
      let nextKeys: string[] | null = null;
      if (pressed) {
        if (!current.includes(code)) nextKeys = [...current, code];
      } else if (current.includes(code)) {
        nextKeys = current.filter((k) => k !== code);
      }
      if (!nextKeys) return s;
      const updated: ActiveRemoteController = { ...target, pressedKeys: nextKeys };
      const nextMap = { ...s.activeControllers, [targetId]: updated };
      return {
        activeControllers: nextMap,
        activeController:
          s.activeController?.userId === targetId ? updated : s.activeController,
      };
    }),

  clearHeldKeys: (userId) => {
    const state = get();
    if (userId) {
      const target = state.activeControllers[userId];
      if (!target || target.pressedKeys.length === 0) return [];
      const released = [...target.pressedKeys];
      set((s) => {
        const curr = s.activeControllers[userId];
        if (!curr) return s;
        const updated = { ...curr, pressedKeys: [] };
        const nextMap = { ...s.activeControllers, [userId]: updated };
        return {
          activeControllers: nextMap,
          activeController:
            s.activeController?.userId === userId ? updated : s.activeController,
        };
      });
      return released;
    }

    const releasedSet = new Set<string>();
    const nextMap: Record<string, ActiveRemoteController> = {};
    let changed = false;
    for (const [id, ctrl] of Object.entries(state.activeControllers)) {
      if (ctrl.pressedKeys.length > 0) {
        for (const k of ctrl.pressedKeys) releasedSet.add(k);
        nextMap[id] = { ...ctrl, pressedKeys: [] };
        changed = true;
      } else {
        nextMap[id] = ctrl;
      }
    }
    if (!changed) return [];
    set({
      activeControllers: nextMap,
      activeController: pickPrimaryController(nextMap),
    });
    return Array.from(releasedSet);
  },

  setOutgoingRequest: (outgoingRequest) => set({ outgoingRequest }),

  setControllingHost: (controllingHost) =>
    set((s) => ({
      controllingHost: controllingHost
        ? {
            ...controllingHost,
            permissions: controllingHost.permissions ?? { ...DEFAULT_REMOTE_CONTROL_PERMISSIONS },
          }
        : null,
      immersiveMode: controllingHost ? s.immersiveMode : false,
      keyboardGamepadEmulation: controllingHost?.permissions?.gamepad
        ? s.keyboardGamepadEmulation
        : false,
    })),

  setImmersiveMode: (immersiveMode) => set({ immersiveMode }),

  toggleImmersiveMode: () => set((s) => ({ immersiveMode: !s.immersiveMode })),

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

  setKeyboardGamepadEmulation: (keyboardGamepadEmulation) => set({ keyboardGamepadEmulation }),

  setSelectedLocalGamepadIndex: (selectedLocalGamepadIndex) => set({ selectedLocalGamepadIndex }),

  recordRevoke: (reason, killSwitch = false) =>
    set({
      lastRevokeReason: reason,
      ...(killSwitch ? { lastKillSwitchAt: Date.now() } : {}),
    }),

  resetAll: () =>
    set({
      allowRequests: false,
      pendingRequests: [],
      activeControllers: {},
      activeController: null,
      outgoingRequest: null,
      controllingHost: null,
      immersiveMode: false,
      hostAvailability: {},
      keyboardGamepadEmulation: false,
    }),
}));
