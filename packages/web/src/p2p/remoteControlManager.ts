import i18n from '../i18n';
import {
  useRemoteControlStore,
  type ActiveRemoteController,
} from '../stores/remoteControlStore';
import { useP2PScreenShareStore } from '../stores/p2pScreenShareStore';
import { useVoiceStore } from '../stores/voiceStore';
import { useUIStore } from '../stores/uiStore';
import { getMyUserIdForOrigin } from '../stores/spaceStore';
import { voiceSessionOrigin } from '../utils/dmCall';
import { getActiveRoom } from '../hooks/useLiveKit';
import { P2PScreenShareManager } from './P2PScreenShareManager';
import {
  DEFAULT_REMOTE_CONTROL_PERMISSIONS,
  encodeLiveKitRemoteControl,
  hasAnyRemoteControlPermission,
  isRemoteControlInputAllowed,
  normalizeRemoteControlPermissions,
  type GamepadSlot,
  type P2PScreenControlMessage,
  type RemoteControlPermissions,
  type RemoteControlRevokeReason,
} from './p2pControlProtocol';

export const REQUEST_TTL_MS = 45_000;
export const MAX_ACTIVE_CONTROLLERS = 4;

export type ControlTransportSender = (targetUserId: string | null, msg: P2PScreenControlMessage) => void;
export type KeyReleaseHandler = (codes: string[]) => void;

export interface GamepadReportState {
  buttons: number;
  lt: number;
  rt: number;
  lx: number;
  ly: number;
  rx: number;
  ry: number;
}

export const NEUTRAL_GAMEPAD_STATE: GamepadReportState = {
  buttons: 0,
  lt: 0,
  rt: 0,
  lx: 0,
  ly: 0,
  rx: 0,
  ry: 0,
};

/** XInput / ViGEm `XUSB_BUTTON` bitmask constants. */
export const XUSB_BUTTON = {
  DPAD_UP: 0x0001,
  DPAD_DOWN: 0x0002,
  DPAD_LEFT: 0x0004,
  DPAD_RIGHT: 0x0008,
  START: 0x0010,
  BACK: 0x0020,
  LEFT_THUMB: 0x0040,
  RIGHT_THUMB: 0x0080,
  LEFT_SHOULDER: 0x0100,
  RIGHT_SHOULDER: 0x0200,
  GUIDE: 0x0400,
  A: 0x1000,
  B: 0x2000,
  X: 0x4000,
  Y: 0x8000,
} as const;

const STICK_DEADZONE = 0.06;

function axisToI16(raw: number | undefined, invertY = false): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 0;
  const clamped = Math.max(-1, Math.min(1, invertY ? -raw : raw));
  if (Math.abs(clamped) < STICK_DEADZONE) return 0;
  return clamped < 0 ? Math.max(-32768, Math.round(clamped * 32768)) : Math.min(32767, Math.round(clamped * 32767));
}

function triggerToU8(btn: { pressed: boolean; value: number } | undefined): number {
  if (!btn) return 0;
  const val = Number.isFinite(btn.value) ? btn.value : (btn.pressed ? 1 : 0);
  return Math.max(0, Math.min(255, Math.round(val * 255)));
}

/**
 * Maps a W3C standard `Gamepad` snapshot into an XInput / ViGEm `XUSB_REPORT` payload.
 * Note: Browser Gamepad API Y axes use `-1 = UP, +1 = DOWN`, whereas Windows XInput uses
 * `+32767 = UP, -32768 = DOWN`, so both thumbstick Y axes are inverted here.
 */
export function mapStandardGamepadToXusb(
  gp: Pick<Gamepad, 'buttons' | 'axes'>,
): GamepadReportState {
  const b = gp.buttons;
  const a = gp.axes;
  const pressed = (idx: number): boolean => Boolean(b[idx]?.pressed || (b[idx]?.value ?? 0) > 0.5);

  let buttons = 0;
  if (pressed(0)) buttons |= XUSB_BUTTON.A;
  if (pressed(1)) buttons |= XUSB_BUTTON.B;
  if (pressed(2)) buttons |= XUSB_BUTTON.X;
  if (pressed(3)) buttons |= XUSB_BUTTON.Y;
  if (pressed(4)) buttons |= XUSB_BUTTON.LEFT_SHOULDER;
  if (pressed(5)) buttons |= XUSB_BUTTON.RIGHT_SHOULDER;
  if (pressed(8)) buttons |= XUSB_BUTTON.BACK;
  if (pressed(9)) buttons |= XUSB_BUTTON.START;
  if (pressed(10)) buttons |= XUSB_BUTTON.LEFT_THUMB;
  if (pressed(11)) buttons |= XUSB_BUTTON.RIGHT_THUMB;
  if (pressed(12)) buttons |= XUSB_BUTTON.DPAD_UP;
  if (pressed(13)) buttons |= XUSB_BUTTON.DPAD_DOWN;
  if (pressed(14)) buttons |= XUSB_BUTTON.DPAD_LEFT;
  if (pressed(15)) buttons |= XUSB_BUTTON.DPAD_RIGHT;
  if (pressed(16)) buttons |= XUSB_BUTTON.GUIDE;

  return {
    buttons,
    lt: triggerToU8(b[6]),
    rt: triggerToU8(b[7]),
    lx: axisToI16(a[0], false),
    ly: axisToI16(a[1], true),
    rx: axisToI16(a[2], false),
    ry: axisToI16(a[3], true),
  };
}

/** Converts held DOM keyboard codes into a virtual Xbox 360 gamepad report when viewer enables keyboard→gamepad emulation. */
export function mapKeyboardCodesToXusb(heldCodes: ReadonlySet<string>): GamepadReportState {
  let buttons = 0;
  if (heldCodes.has('ArrowUp')) buttons |= XUSB_BUTTON.DPAD_UP;
  if (heldCodes.has('ArrowDown')) buttons |= XUSB_BUTTON.DPAD_DOWN;
  if (heldCodes.has('ArrowLeft')) buttons |= XUSB_BUTTON.DPAD_LEFT;
  if (heldCodes.has('ArrowRight')) buttons |= XUSB_BUTTON.DPAD_RIGHT;
  if (heldCodes.has('Space') || heldCodes.has('KeyK')) buttons |= XUSB_BUTTON.A;
  if (heldCodes.has('KeyL') || heldCodes.has('ShiftRight')) buttons |= XUSB_BUTTON.B;
  if (heldCodes.has('KeyJ')) buttons |= XUSB_BUTTON.X;
  if (heldCodes.has('KeyI')) buttons |= XUSB_BUTTON.Y;
  if (heldCodes.has('KeyU')) buttons |= XUSB_BUTTON.LEFT_SHOULDER;
  if (heldCodes.has('KeyO')) buttons |= XUSB_BUTTON.RIGHT_SHOULDER;
  if (heldCodes.has('Enter')) buttons |= XUSB_BUTTON.START;
  if (heldCodes.has('Backspace')) buttons |= XUSB_BUTTON.BACK;

  const lx = (heldCodes.has('KeyD') ? 32767 : 0) + (heldCodes.has('KeyA') ? -32768 : 0);
  const ly = (heldCodes.has('KeyW') ? 32767 : 0) + (heldCodes.has('KeyS') ? -32768 : 0);
  const lt = heldCodes.has('KeyQ') ? 255 : 0;
  const rt = heldCodes.has('KeyE') ? 255 : 0;

  return {
    buttons,
    lt,
    rt,
    lx: Math.max(-32768, Math.min(32767, lx)),
    ly: Math.max(-32768, Math.min(32767, ly)),
    rx: 0,
    ry: 0,
  };
}

function gamepadStatesEqual(a: GamepadReportState | null, b: GamepadReportState): boolean {
  if (!a) return false;
  return (
    a.buttons === b.buttons
    && a.lt === b.lt
    && a.rt === b.rt
    && a.lx === b.lx
    && a.ly === b.ly
    && a.rx === b.rx
    && a.ry === b.ry
  );
}

function createSessionToken(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `rc-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function defaultTransportSender(targetUserId: string | null, msg: P2PScreenControlMessage): void {
  if (targetUserId) {
    const sentOverP2P = P2PScreenShareManager.getInstance().sendControlMessage(targetUserId, msg);
    if (sentOverP2P) return;
  }
  const room = getActiveRoom();
  if (!room) return;
  const targetIdentity = targetUserId
    ? useVoiceStore.getState().participants.find((p) => p.userId === targetUserId)?.identity
    : undefined;
  // Security (HIGH-W2): NEVER fall back to un-targeted room broadcast for a
  // directed control message (such as `input:grant` carrying `sessionToken`)
  // when the target participant's LiveKit identity cannot be resolved.
  if (targetUserId && !targetIdentity) return;
  const payload = encodeLiveKitRemoteControl(msg, targetUserId ?? undefined, targetIdentity);
  const publishOpts = targetIdentity
    ? { reliable: true, destinationIdentities: [targetIdentity] }
    : { reliable: true };
  void room.localParticipant.publishData(payload, publishOpts).catch(() => {});
}

function getLocalUserId(): string | null {
  const voice = useVoiceStore.getState();
  const localParticipant = voice.participants.find((p) => p.isLocal);
  if (localParticipant?.userId) return localParticipant.userId;
  const origin = voiceSessionOrigin(voice);
  const byOrigin = getMyUserIdForOrigin(origin);
  if (byOrigin) return byOrigin;
  const lkId = getActiveRoom()?.localParticipant.identity;
  if (!lkId) return null;
  return lkId.split(':')[0] ?? lkId;
}

function notifyToast(
  message: string,
  tone: 'info' | 'warning' | 'success',
  overlayTitle?: string,
  overlaySubtitle?: string,
): void {
  useUIStore.getState().addToast(message, tone);
  if (overlayTitle) {
    window.backspace?.dispatchOverlayEvent?.({
      kind: 'toast',
      title: overlayTitle,
      subtitle: overlaySubtitle,
      icon: '🛡',
      tone: 'info',
      category: 'general',
    });
  }
}

/**
 * Phase 8B/8C/8D — Multi-Controller Remote Control Security Gate & Native Input Dispatch Manager.
 *
 * Responsibilities:
 *  - Enforces explicit per-session host approval and per-device permissions (mouse, keyboard,
 *    gamepad on Player slots 1–4).
 *  - Supports up to 4 concurrent controllers (e.g. Player 1–4 co-op gamepads + optional mouse/keyboard).
 *  - Guarantees atomic panic kill-switch (`triggerKillSwitch()`) that revokes all active controllers,
 *    disables requests, clears pending prompts, releases held keys, unplugs all virtual gamepads,
 *    and disarms the native Electron OS input injector.
 */
class RemoteControlManager {
  readonly inputInjectionEnabled = true;

  private transport: ControlTransportSender = defaultTransportSender;
  private keyReleaseHandlers = new Set<KeyReleaseHandler>();
  private expiryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private viewerHeldKeys = new Set<string>();
  private viewerKeepaliveTimer: ReturnType<typeof setInterval> | null = null;
  private viewerGamepadTimer: ReturnType<typeof setInterval> | null = null;
  private lastSentGamepadState: GamepadReportState | null = null;
  private lastSentGamepadAt = 0;
  private nativeGamepadState: GamepadReportState | null = null;
  private nativeGamepadUpdatedAt = 0;
  private unsubNativeGamepadState: (() => void) | null = null;
  private viewerKbGamepadCodes = new Set<string>();
  private captureTarget: { displayId: string | null; sourceId: string | null } = {
    displayId: null,
    sourceId: null,
  };
  private userExplicitlyToggledBeforeShare = false;

  setTransportForTest(sender: ControlTransportSender | null): void {
    this.transport = sender ?? defaultTransportSender;
  }

  registerKeyReleaseHandler(handler: KeyReleaseHandler): () => void {
    this.keyReleaseHandlers.add(handler);
    return () => {
      this.keyReleaseHandlers.delete(handler);
    };
  }

  setCaptureTarget(displayId?: string | null, sourceId?: string | null): void {
    this.captureTarget = {
      displayId: displayId ?? null,
      sourceId: sourceId ?? null,
    };
    const hasActive = Object.keys(useRemoteControlStore.getState().activeControllers).length > 0;
    if (hasActive) {
      this.armNativeInjector();
    }
  }

  handleHostStreamStarted(opts?: { displayId?: string | null; sourceId?: string | null }): void {
    if (opts) {
      this.captureTarget = {
        displayId: opts.displayId ?? null,
        sourceId: opts.sourceId ?? null,
      };
    }
    const store = useRemoteControlStore.getState();
    const shouldAllow = this.userExplicitlyToggledBeforeShare
      ? store.allowRequests
      : store.allowOnShareDefault;
    this.userExplicitlyToggledBeforeShare = false;
    store.setAllowRequests(shouldAllow);
    useP2PScreenShareStore.getState().setAllowRemoteControlRequests(shouldAllow);
    this.announceHostStatus();
  }

  releaseAllHeldKeys(userId?: string): string[] {
    const released = useRemoteControlStore.getState().clearHeldKeys(userId);
    if (released.length > 0) {
      window.backspace?.releaseRemoteKeys?.(released);
      for (const handler of this.keyReleaseHandlers) {
        try {
          handler(released);
        } catch {
          // ignore handler cleanup errors
        }
      }
    }
    return released;
  }

  private armNativeInjector(): void {
    if (this.captureTarget.displayId !== null || this.captureTarget.sourceId !== null) {
      window.backspace?.setRemoteInputArmed?.(true, this.captureTarget.displayId, this.captureTarget.sourceId);
    } else {
      window.backspace?.setRemoteInputArmed?.(true);
    }
  }

  private disarmNativeInjector(): void {
    window.backspace?.unplugRemoteGamepad?.();
    window.backspace?.setRemoteInputArmed?.(false);
    window.backspace?.dispatchOverlayEvent?.({ kind: 'remote_control_status', label: null });
  }

  private syncHostOverlayBadge(): void {
    const activeList = Object.values(useRemoteControlStore.getState().activeControllers);
    if (activeList.length === 0) {
      window.backspace?.dispatchOverlayEvent?.({ kind: 'remote_control_status', label: null });
      return;
    }
    const names = activeList
      .map((c) => {
        const slot = c.permissions.gamepad && c.permissions.gamepadSlot ? ` #${c.permissions.gamepadSlot}` : '';
        return `${c.displayName}${slot}`;
      })
      .join(', ');
    window.backspace?.dispatchOverlayEvent?.({
      kind: 'remote_control_status',
      label: `${i18n.t('voice:remoteControl.hostControlBadge', { name: names })} · Ctrl+Alt+Esc`,
    });
  }

  private syncViewerKeepalive(): void {
    if (this.viewerHeldKeys.size === 0) {
      if (this.viewerKeepaliveTimer !== null) {
        clearInterval(this.viewerKeepaliveTimer);
        this.viewerKeepaliveTimer = null;
      }
      return;
    }
    if (this.viewerKeepaliveTimer !== null) return;
    this.viewerKeepaliveTimer = setInterval(() => {
      const controlling = useRemoteControlStore.getState().controllingHost;
      if (!controlling || this.viewerHeldKeys.size === 0) {
        this.syncViewerKeepalive();
        return;
      }
      this.send(controlling.hostUserId, {
        type: 'input:keepalive',
        sessionToken: controlling.sessionToken,
      });
    }, 1000);
  }

  private syncViewerGamepadPoller(): void {
    const state = useRemoteControlStore.getState();
    const controlling = state.controllingHost;
    const shouldPoll = Boolean(controlling?.permissions.gamepad);
    if (!shouldPoll) {
      if (this.viewerGamepadTimer !== null) {
        clearInterval(this.viewerGamepadTimer);
        this.viewerGamepadTimer = null;
      }
      if (this.unsubNativeGamepadState) {
        this.unsubNativeGamepadState();
        this.unsubNativeGamepadState = null;
      }
      window.backspace?.stopLocalGamepadWatch?.();
      this.nativeGamepadState = null;
      this.nativeGamepadUpdatedAt = 0;
      this.lastSentGamepadState = null;
      this.viewerKbGamepadCodes.clear();
      return;
    }
    if (!this.unsubNativeGamepadState && typeof window.backspace?.onLocalGamepadState === 'function') {
      this.unsubNativeGamepadState = window.backspace.onLocalGamepadState((nativeState) => {
        this.nativeGamepadState = {
          buttons: nativeState.buttons,
          lt: nativeState.lt,
          rt: nativeState.rt,
          lx: nativeState.lx,
          ly: nativeState.ly,
          rx: nativeState.rx,
          ry: nativeState.ry,
        };
        this.nativeGamepadUpdatedAt = Date.now();
        this.pollLocalGamepadOnce();
      });
      window.backspace?.startLocalGamepadWatch?.(state.selectedLocalGamepadIndex);
    }
    if (this.viewerGamepadTimer !== null) return;
    this.viewerGamepadTimer = setInterval(() => {
      this.pollLocalGamepadOnce();
    }, 16);
  }

  private pollLocalGamepadOnce(): void {
    const state = useRemoteControlStore.getState();
    const controlling = state.controllingHost;
    if (!controlling || !controlling.permissions.gamepad) {
      this.syncViewerGamepadPoller();
      return;
    }

    let report: GamepadReportState | null = null;
    if (typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function') {
      try {
        const pads = Array.from(navigator.getGamepads()).filter((g): g is Gamepad => g !== null && g.connected);
        const preferredIdx = state.selectedLocalGamepadIndex;
        const chosen =
          (preferredIdx !== null ? pads.find((g) => g.index === preferredIdx) : undefined)
          ?? pads[0];
        if (chosen) {
          report = mapStandardGamepadToXusb(chosen);
        }
      } catch {
        // ignore browser Gamepad API permission errors
      }
    }

    // Fallback to native Windows XInput/DirectInput watcher when Chromium's Gamepad API
    // doesn't expose the physical controller (or while window is unfocused).
    if (!report && this.nativeGamepadState && Date.now() - this.nativeGamepadUpdatedAt < 2000) {
      report = this.nativeGamepadState;
    }

    // Merge optional keyboard->gamepad emulation when enabled by viewer
    if (state.keyboardGamepadEmulation && this.viewerKbGamepadCodes.size > 0) {
      const kb = mapKeyboardCodesToXusb(this.viewerKbGamepadCodes);
      report = report
        ? {
            buttons: report.buttons | kb.buttons,
            lt: Math.max(report.lt, kb.lt),
            rt: Math.max(report.rt, kb.rt),
            lx: kb.lx !== 0 ? kb.lx : report.lx,
            ly: kb.ly !== 0 ? kb.ly : report.ly,
            rx: kb.rx !== 0 ? kb.rx : report.rx,
            ry: kb.ry !== 0 ? kb.ry : report.ry,
          }
        : kb;
    }

    if (!report) return;
    const now = Date.now();
    const changed = !gamepadStatesEqual(this.lastSentGamepadState, report);
    if (changed || now - this.lastSentGamepadAt >= 500) {
      this.sendGamepadInput(controlling.hostUserId, report);
    }
  }

  handleViewerKeyboardGamepadKey(hostUserId: string, code: string, pressed: boolean): boolean {
    const state = useRemoteControlStore.getState();
    const controlling = state.controllingHost;
    if (!controlling || controlling.hostUserId !== hostUserId || !controlling.permissions.gamepad) return false;
    if (!state.keyboardGamepadEmulation) return false;

    const trackedCodes = new Set([
      'KeyW', 'KeyA', 'KeyS', 'KeyD',
      'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
      'Space', 'KeyK', 'KeyL', 'ShiftRight', 'KeyJ', 'KeyI',
      'KeyU', 'KeyO', 'KeyQ', 'KeyE', 'Enter', 'Backspace',
    ]);
    if (!trackedCodes.has(code)) return false;

    if (pressed) this.viewerKbGamepadCodes.add(code);
    else this.viewerKbGamepadCodes.delete(code);

    const kbReport = mapKeyboardCodesToXusb(this.viewerKbGamepadCodes);
    this.sendGamepadInput(hostUserId, kbReport);
    return true;
  }

  releaseViewerGamepad(): void {
    this.viewerKbGamepadCodes.clear();
    const controlling = useRemoteControlStore.getState().controllingHost;
    if (controlling?.permissions.gamepad && this.lastSentGamepadState && !gamepadStatesEqual(this.lastSentGamepadState, NEUTRAL_GAMEPAD_STATE)) {
      this.sendGamepadInput(controlling.hostUserId, NEUTRAL_GAMEPAD_STATE);
    }
    this.lastSentGamepadState = null;
  }

  private clearExpiryTimer(requesterUserId: string): void {
    const timer = this.expiryTimers.get(requesterUserId);
    if (timer) {
      clearTimeout(timer);
      this.expiryTimers.delete(requesterUserId);
    }
  }

  private clearAllExpiryTimers(): void {
    for (const timer of this.expiryTimers.values()) {
      clearTimeout(timer);
    }
    this.expiryTimers.clear();
  }

  private send(targetUserId: string | null, msg: P2PScreenControlMessage): void {
    this.transport(targetUserId, msg);
  }

  setAllowRequests(enabled: boolean): void {
    const store = useRemoteControlStore.getState();
    const isSharing = useVoiceStore.getState().isScreenSharing;
    if (!isSharing) {
      this.userExplicitlyToggledBeforeShare = true;
    }
    store.setAllowRequests(enabled);
    store.setAllowOnShareDefault(enabled);
    useP2PScreenShareStore.getState().setAllowRemoteControlRequests(enabled);

    if (!enabled) {
      const actives = Object.values(store.activeControllers);
      if (actives.length > 0) {
        this.releaseAllHeldKeys();
        this.disarmNativeInjector();
        store.clearActiveControllers();
        store.recordRevoke('disabled');
        for (const active of actives) {
          this.send(active.userId, { type: 'input:revoke', reason: 'disabled' });
        }
      }
      for (const req of store.pendingRequests) {
        this.clearExpiryTimer(req.requesterUserId);
        store.removePendingRequest(req.requesterUserId);
        this.send(req.requesterUserId, { type: 'input:revoke', reason: 'disabled' });
      }
    }

    this.announceHostStatus();
  }

  announceHostStatus(targetUserId?: string): void {
    const voice = useVoiceStore.getState();
    const store = useRemoteControlStore.getState();
    const activeList = Object.values(store.activeControllers);
    if (!voice.isScreenSharing && !store.allowRequests && activeList.length === 0) return;
    const occupiedGamepadSlots = store.getOccupiedGamepadSlots();
    this.send(targetUserId ?? null, {
      type: 'input:status',
      allowRequests: voice.isScreenSharing ? store.allowRequests : false,
      activeControllerId: store.activeController?.userId ?? null,
      ...(activeList.length > 0
        ? {
            controllers: activeList.map((c) => ({
              userId: c.userId,
              displayName: c.displayName,
              permissions: c.permissions,
            })),
            occupiedGamepadSlots,
          }
        : {}),
    });
  }

  requestControl(
    hostUserId: string,
    hostName: string,
    requestedPermissions?: Partial<RemoteControlPermissions>,
  ): boolean {
    const myUserId = getLocalUserId();
    if (!myUserId || hostUserId === myUserId) return false;
    const store = useRemoteControlStore.getState();
    if (store.controllingHost?.hostUserId === hostUserId) return false;

    const avail = store.hostAvailability[hostUserId];
    if (avail && !avail.allowRequests) return false;

    const normalizedPerms = normalizeRemoteControlPermissions(
      requestedPermissions,
      DEFAULT_REMOTE_CONTROL_PERMISSIONS,
    );
    if (!hasAnyRemoteControlPermission(normalizedPerms)) return false;

    store.setOutgoingRequest({
      hostUserId,
      hostName,
      requestedAt: Date.now(),
      requestedPermissions: normalizedPerms,
    });
    this.send(hostUserId, {
      type: 'input:request',
      requesterId: myUserId,
      ...(requestedPermissions ? { requestedPermissions: normalizedPerms } : {}),
    });
    return true;
  }

  cancelOutgoingRequest(): void {
    const store = useRemoteControlStore.getState();
    const outgoing = store.outgoingRequest;
    if (!outgoing) return;
    store.setOutgoingRequest(null);
    this.send(outgoing.hostUserId, { type: 'input:revoke', reason: 'disconnect' });
  }

  releaseMyControl(): void {
    const store = useRemoteControlStore.getState();
    const controlling = store.controllingHost;
    if (!controlling) return;
    this.releaseViewerHeldKeys();
    this.releaseViewerGamepad();
    store.setControllingHost(null);
    this.syncViewerGamepadPoller();
    store.recordRevoke('disconnect');
    this.send(controlling.hostUserId, { type: 'input:revoke', reason: 'disconnect' });
  }

  sendMouseInput(
    hostUserId: string,
    event: {
      x: number;
      y: number;
      action: 'move' | 'move_rel' | 'down' | 'up' | 'wheel';
      button?: number;
      deltaY?: number;
      dx?: number;
      dy?: number;
      relative?: boolean;
    },
  ): boolean {
    const controlling = useRemoteControlStore.getState().controllingHost;
    if (!controlling || controlling.hostUserId !== hostUserId) return false;
    if (!controlling.permissions.mouse) return false;
    this.send(hostUserId, {
      type: 'input:mouse',
      x: event.x,
      y: event.y,
      action: event.action,
      button: event.button,
      deltaY: event.deltaY,
      dx: event.dx,
      dy: event.dy,
      relative: event.relative,
      sessionToken: controlling.sessionToken,
    });
    return true;
  }

  sendKeyInput(hostUserId: string, event: { code: string; action: 'down' | 'up' }): boolean {
    const controlling = useRemoteControlStore.getState().controllingHost;
    if (!controlling || controlling.hostUserId !== hostUserId) return false;
    if (!controlling.permissions.keyboard) return false;
    if (event.action === 'down') this.viewerHeldKeys.add(event.code);
    else this.viewerHeldKeys.delete(event.code);
    this.syncViewerKeepalive();
    this.send(hostUserId, {
      type: 'input:key',
      code: event.code,
      action: event.action,
      sessionToken: controlling.sessionToken,
    });
    return true;
  }

  sendGamepadInput(hostUserId: string, report: GamepadReportState): boolean {
    const controlling = useRemoteControlStore.getState().controllingHost;
    if (!controlling || controlling.hostUserId !== hostUserId) return false;
    if (!controlling.permissions.gamepad) return false;
    this.lastSentGamepadState = { ...report };
    this.lastSentGamepadAt = Date.now();
    this.send(hostUserId, {
      type: 'input:gamepad',
      buttons: report.buttons,
      lt: report.lt,
      rt: report.rt,
      lx: report.lx,
      ly: report.ly,
      rx: report.rx,
      ry: report.ry,
      sessionToken: controlling.sessionToken,
    });
    return true;
  }

  releaseViewerHeldKeys(): void {
    if (this.viewerHeldKeys.size === 0) {
      this.syncViewerKeepalive();
      return;
    }
    const controlling = useRemoteControlStore.getState().controllingHost;
    const codes = Array.from(this.viewerHeldKeys);
    this.viewerHeldKeys.clear();
    this.syncViewerKeepalive();
    if (!controlling) return;
    for (const code of codes) {
      this.send(controlling.hostUserId, {
        type: 'input:key',
        code,
        action: 'up',
        sessionToken: controlling.sessionToken,
      });
    }
  }

  private resolveSlotConflicts(
    targetUserId: string,
    nextPerms: RemoteControlPermissions,
    evictExclusiveMouseKeyboard: boolean,
  ): void {
    const store = useRemoteControlStore.getState();
    const others = Object.values(store.activeControllers).filter((c) => c.userId !== targetUserId);

    for (const other of others) {
      let updated: RemoteControlPermissions = { ...other.permissions };
      let changed = false;

      // 1. Gamepad slots 1..4 are strictly 1-to-1: if target claims other's slot, move or disable other's gamepad.
      if (nextPerms.gamepad && nextPerms.gamepadSlot && updated.gamepad && updated.gamepadSlot === nextPerms.gamepadSlot) {
        const oldSlot = updated.gamepadSlot;
        window.backspace?.unplugRemoteGamepad?.(oldSlot);
        updated = { ...updated, gamepad: false, gamepadSlot: null };
        changed = true;
      }

      // 2. When approving a new mouse/keyboard controller (without explicit shared multi-mouse),
      //    take over mouse/keyboard from previous mouse/keyboard-only holders (preserving legacy exclusivity
      //    while letting gamepad players stay connected simultaneously!).
      if (evictExclusiveMouseKeyboard && !other.permissions.gamepad) {
        if ((nextPerms.mouse && updated.mouse) || (nextPerms.keyboard && updated.keyboard)) {
          if (updated.keyboard && nextPerms.keyboard) {
            this.releaseAllHeldKeys(other.userId);
          }
          updated = {
            ...updated,
            mouse: nextPerms.mouse ? false : updated.mouse,
            keyboard: nextPerms.keyboard ? false : updated.keyboard,
          };
          changed = true;
        }
      }

      if (!changed) continue;
      if (!hasAnyRemoteControlPermission(updated)) {
        this.releaseAllHeldKeys(other.userId);
        store.removeActiveController(other.userId);
        this.send(other.userId, { type: 'input:revoke', reason: 'host_revoked' });
      } else {
        store.updateActiveControllerPermissions(other.userId, updated);
        this.send(other.userId, {
          type: 'input:grant',
          controllerId: other.userId,
          sessionToken: other.sessionToken,
          permissions: updated,
        });
      }
    }
  }

  private resolveEffectivePermissions(
    userId: string,
    requested?: Partial<RemoteControlPermissions>,
    fallback: RemoteControlPermissions = DEFAULT_REMOTE_CONTROL_PERMISSIONS,
  ): RemoteControlPermissions {
    const store = useRemoteControlStore.getState();
    const norm = normalizeRemoteControlPermissions(requested, fallback);
    if (norm.gamepad) {
      const slot: GamepadSlot = requested?.gamepadSlot
        ? norm.gamepadSlot ?? store.firstFreeGamepadSlot(userId)
        : store.firstFreeGamepadSlot(userId);
      return { ...norm, gamepadSlot: slot };
    }
    return { ...norm, gamepadSlot: null };
  }

  approveRequest(
    requesterUserId: string,
    permissions?: Partial<RemoteControlPermissions>,
  ): boolean {
    const store = useRemoteControlStore.getState();
    if (!store.allowRequests) return false;

    const req = store.pendingRequests.find((r) => r.requesterUserId === requesterUserId);
    if (!req) return false;

    const effectivePerms = this.resolveEffectivePermissions(
      requesterUserId,
      permissions ?? req.requestedPermissions,
      req.requestedPermissions,
    );
    if (!hasAnyRemoteControlPermission(effectivePerms)) return false;

    this.clearExpiryTimer(requesterUserId);
    store.removePendingRequest(requesterUserId);

    this.resolveSlotConflicts(requesterUserId, effectivePerms, true);

    // Enforce max concurrent controllers (evict oldest if > MAX_ACTIVE_CONTROLLERS)
    const currentList = Object.values(useRemoteControlStore.getState().activeControllers)
      .filter((c) => c.userId !== requesterUserId)
      .sort((a, b) => a.grantedAt - b.grantedAt);
    while (currentList.length >= MAX_ACTIVE_CONTROLLERS) {
      const oldest = currentList.shift();
      if (oldest) this.revokeController(oldest.userId, 'host_revoked');
    }

    const sessionToken = createSessionToken();
    const entry: ActiveRemoteController = {
      userId: req.requesterUserId,
      displayName: req.requesterName,
      sessionToken,
      grantedAt: Date.now(),
      pressedKeys: [],
      permissions: effectivePerms,
    };
    store.upsertActiveController(entry);
    this.armNativeInjector();
    this.syncHostOverlayBadge();

    const includePerms =
      permissions !== undefined
      || req.requestedPermissions.gamepad
      || !req.requestedPermissions.mouse
      || !req.requestedPermissions.keyboard;

    this.send(req.requesterUserId, {
      type: 'input:grant',
      controllerId: req.requesterUserId,
      sessionToken,
      ...(includePerms ? { permissions: effectivePerms } : {}),
    });
    this.announceHostStatus();

    const toastText = i18n.t('voice:remoteControl.toast.grantedHost', { name: req.requesterName });
    notifyToast(toastText, 'info', toastText);
    return true;
  }

  /**
   * Lets the host proactively grant remote control to any stream watcher (or update an existing
   * active controller's devices & gamepad slot 1–4 directly from the host popover).
   */
  grantDirectControl(
    viewerUserId: string,
    viewerName: string,
    permissions: Partial<RemoteControlPermissions>,
  ): boolean {
    if (!useVoiceStore.getState().isScreenSharing) return false;
    const store = useRemoteControlStore.getState();
    const existing = store.activeControllers[viewerUserId];
    if (existing) {
      return this.updateControllerPermissions(
        viewerUserId,
        this.resolveEffectivePermissions(viewerUserId, permissions, existing.permissions),
      );
    }

    if (!store.allowRequests) {
      store.setAllowRequests(true);
      useP2PScreenShareStore.getState().setAllowRemoteControlRequests(true);
    }

    const effectivePerms = this.resolveEffectivePermissions(
      viewerUserId,
      permissions,
      DEFAULT_REMOTE_CONTROL_PERMISSIONS,
    );
    if (!hasAnyRemoteControlPermission(effectivePerms)) return false;

    this.clearExpiryTimer(viewerUserId);
    store.removePendingRequest(viewerUserId);
    this.resolveSlotConflicts(viewerUserId, effectivePerms, false);

    const currentList = Object.values(useRemoteControlStore.getState().activeControllers)
      .filter((c) => c.userId !== viewerUserId)
      .sort((a, b) => a.grantedAt - b.grantedAt);
    while (currentList.length >= MAX_ACTIVE_CONTROLLERS) {
      const oldest = currentList.shift();
      if (oldest) this.revokeController(oldest.userId, 'host_revoked');
    }

    const sessionToken = createSessionToken();
    store.upsertActiveController({
      userId: viewerUserId,
      displayName: viewerName,
      sessionToken,
      grantedAt: Date.now(),
      pressedKeys: [],
      permissions: effectivePerms,
    });
    this.armNativeInjector();
    this.syncHostOverlayBadge();

    this.send(viewerUserId, {
      type: 'input:grant',
      controllerId: viewerUserId,
      sessionToken,
      permissions: effectivePerms,
    });
    this.announceHostStatus();

    const toastText = i18n.t('voice:remoteControl.toast.grantedHost', { name: viewerName });
    notifyToast(toastText, 'info', toastText);
    return true;
  }

  updateControllerPermissions(
    userId: string,
    nextPermissions: Partial<RemoteControlPermissions>,
  ): boolean {
    const store = useRemoteControlStore.getState();
    const existing = store.activeControllers[userId];
    if (!existing) return false;

    const normalized = this.resolveEffectivePermissions(userId, nextPermissions, existing.permissions);
    if (!hasAnyRemoteControlPermission(normalized)) {
      this.revokeController(userId, 'host_revoked');
      return true;
    }

    // Flush held keys immediately if keyboard access was removed
    if (existing.permissions.keyboard && !normalized.keyboard) {
      this.releaseAllHeldKeys(userId);
    }

    // Unplug previous virtual gamepad slot if gamepad was disabled or slot changed
    const prevSlot = existing.permissions.gamepad ? existing.permissions.gamepadSlot : null;
    const nextSlot = normalized.gamepad ? normalized.gamepadSlot : null;
    if (prevSlot && prevSlot !== nextSlot) {
      window.backspace?.unplugRemoteGamepad?.(prevSlot);
    }

    // Ensure 1-to-1 gamepad slot ownership without revoking shared mouse/keyboard
    if (nextSlot) {
      this.resolveSlotConflicts(userId, normalized, false);
    }

    store.updateActiveControllerPermissions(userId, normalized);
    this.syncHostOverlayBadge();
    this.send(userId, {
      type: 'input:grant',
      controllerId: userId,
      sessionToken: existing.sessionToken,
      permissions: normalized,
    });
    this.announceHostStatus();
    return true;
  }

  denyRequest(requesterUserId: string): void {
    const store = useRemoteControlStore.getState();
    this.clearExpiryTimer(requesterUserId);
    const exists = store.pendingRequests.some((r) => r.requesterUserId === requesterUserId);
    store.removePendingRequest(requesterUserId);
    if (exists) {
      store.recordRevoke('denied');
      this.send(requesterUserId, { type: 'input:revoke', reason: 'denied' });
    }
  }

  revokeController(userId: string, reason: RemoteControlRevokeReason = 'host_revoked'): void {
    const store = useRemoteControlStore.getState();
    const target = store.activeControllers[userId];
    if (!target) return;

    this.releaseAllHeldKeys(userId);
    if (target.permissions.gamepad && target.permissions.gamepadSlot) {
      window.backspace?.unplugRemoteGamepad?.(target.permissions.gamepadSlot);
    }
    store.removeActiveController(userId);
    store.recordRevoke(reason);

    const remaining = Object.keys(useRemoteControlStore.getState().activeControllers).length;
    if (remaining === 0) {
      this.disarmNativeInjector();
    } else {
      this.syncHostOverlayBadge();
    }

    this.send(userId, { type: 'input:revoke', reason });
    this.announceHostStatus();
  }

  revokeActiveController(reason: RemoteControlRevokeReason = 'host_revoked'): void {
    const active = useRemoteControlStore.getState().activeController;
    if (!active) return;
    this.revokeController(active.userId, reason);
  }

  /**
   * Emergency Panic Kill-Switch (e.g. `Ctrl+Alt+Esc` or UI Panic Button).
   * Atomically revokes ALL active controllers, disables further requests,
   * clears pending prompts, releases held keys, unplugs all virtual gamepads,
   * and aborts any viewer session.
   */
  triggerKillSwitch(): void {
    const store = useRemoteControlStore.getState();
    const actives = Object.values(store.activeControllers);
    const hadHostSide = actives.length > 0 || store.allowRequests || store.pendingRequests.length > 0;
    const pending = [...store.pendingRequests];
    const controlling = store.controllingHost;
    const outgoing = store.outgoingRequest;

    if (hadHostSide) {
      this.releaseAllHeldKeys();
      this.disarmNativeInjector();
      store.clearActiveControllers();
      store.setAllowRequests(false);
      useP2PScreenShareStore.getState().setAllowRemoteControlRequests(false);
      store.recordRevoke('kill_switch', true);

      const notified = new Set<string>();
      for (const active of actives) {
        notified.add(active.userId);
        this.send(active.userId, { type: 'input:revoke', reason: 'kill_switch' });
      }
      for (const req of pending) {
        this.clearExpiryTimer(req.requesterUserId);
        store.removePendingRequest(req.requesterUserId);
        if (!notified.has(req.requesterUserId)) {
          this.send(req.requesterUserId, { type: 'input:revoke', reason: 'kill_switch' });
        }
      }

      this.announceHostStatus();
      const title = i18n.t('voice:remoteControl.toast.killSwitch');
      notifyToast(title, 'warning', title);
    }

    if (controlling) {
      this.releaseViewerHeldKeys();
      this.releaseViewerGamepad();
      store.setControllingHost(null);
      this.syncViewerGamepadPoller();
      store.recordRevoke('kill_switch', true);
      this.send(controlling.hostUserId, { type: 'input:revoke', reason: 'kill_switch' });
      if (!hadHostSide) {
        notifyToast(i18n.t('voice:remoteControl.toast.killSwitch'), 'warning');
      }
    }

    if (outgoing) {
      store.setOutgoingRequest(null);
      this.send(outgoing.hostUserId, { type: 'input:revoke', reason: 'kill_switch' });
    }
  }

  handleIncomingControlMessage(
    senderUserId: string,
    senderName: string,
    msg: P2PScreenControlMessage,
  ): void {
    const store = useRemoteControlStore.getState();

    switch (msg.type) {
      case 'input:status': {
        store.setHostAvailability(senderUserId, {
          allowRequests: msg.allowRequests,
          activeControllerId: msg.activeControllerId,
          controllers: msg.controllers,
          occupiedGamepadSlots: msg.occupiedGamepadSlots,
        });
        if (!msg.allowRequests && store.outgoingRequest?.hostUserId === senderUserId) {
          store.setOutgoingRequest(null);
          notifyToast(i18n.t('voice:remoteControl.toast.disabled', { name: senderName }), 'info');
        }
        return;
      }

      case 'input:request': {
        const isSharing = useVoiceStore.getState().isScreenSharing;
        if (!isSharing || !store.allowRequests) {
          this.send(senderUserId, { type: 'input:revoke', reason: 'disabled' });
          return;
        }
        if (store.activeControllers[senderUserId]) {
          return;
        }

        const requestedPerms = normalizeRemoteControlPermissions(
          msg.requestedPermissions,
          DEFAULT_REMOTE_CONTROL_PERMISSIONS,
        );
        const now = Date.now();
        this.clearExpiryTimer(senderUserId);
        store.addPendingRequest({
          requesterUserId: senderUserId,
          requesterName: senderName || senderUserId,
          requestedAt: now,
          expiresAt: now + REQUEST_TTL_MS,
          requestedPermissions: requestedPerms,
        });

        const timer = setTimeout(() => {
          this.expiryTimers.delete(senderUserId);
          const stillPending = useRemoteControlStore
            .getState()
            .pendingRequests.some((r) => r.requesterUserId === senderUserId);
          if (stillPending) {
            useRemoteControlStore.getState().removePendingRequest(senderUserId);
            useRemoteControlStore.getState().recordRevoke('expired');
            this.send(senderUserId, { type: 'input:revoke', reason: 'expired' });
          }
        }, REQUEST_TTL_MS);
        this.expiryTimers.set(senderUserId, timer);

        const overlayTitle = i18n.t('voice:remoteControl.pendingTitle', { name: senderName || senderUserId });
        notifyToast(overlayTitle, 'info', overlayTitle);
        return;
      }

      case 'input:grant': {
        const myUserId = getLocalUserId();
        if (myUserId && msg.controllerId !== myUserId) return;
        const outgoing = store.outgoingRequest;
        const prevControlling = store.controllingHost;
        const alreadyControlling = prevControlling?.hostUserId === senderUserId;
        const isNewGrant =
          !prevControlling
          || prevControlling.hostUserId !== senderUserId
          || prevControlling.sessionToken !== msg.sessionToken;
        const voiceState = useVoiceStore.getState();
        // Security (HIGH-W2): Reject unsolicited input:grant messages so a malicious
        // host cannot force a passive viewer into immersive mode without a request.
        if (!alreadyControlling && (!outgoing || outgoing.hostUserId !== senderUserId)) {
          return;
        }

        const grantedPerms = normalizeRemoteControlPermissions(
          msg.permissions,
          outgoing?.requestedPermissions ?? prevControlling?.permissions ?? DEFAULT_REMOTE_CONTROL_PERMISSIONS,
        );
        const hostName = outgoing?.hostName || prevControlling?.hostName || senderName;

        // If keyboard permission was removed mid-session, release any viewer held keys
        if (alreadyControlling && prevControlling?.permissions.keyboard && !grantedPerms.keyboard) {
          this.releaseViewerHeldKeys();
        }

        store.setOutgoingRequest(null);
        store.setControllingHost({
          hostUserId: senderUserId,
          hostName,
          sessionToken: msg.sessionToken,
          grantedAt: alreadyControlling && !isNewGrant ? prevControlling!.grantedAt : Date.now(),
          permissions: grantedPerms,
        });
        this.syncViewerGamepadPoller();

        if (isNewGrant) {
          if (!voiceState.watchingStreams.has(senderUserId)) {
            voiceState.watchStream(senderUserId);
          }
          const hostP = useVoiceStore.getState().participants.find((p) => p.userId === senderUserId);
          if (hostP) {
            useVoiceStore.getState().setFocusedParticipant(`${hostP.identity}:stream`);
          }
          useRemoteControlStore.getState().setImmersiveMode(true);
        }

        if (!alreadyControlling) {
          notifyToast(
            i18n.t('voice:remoteControl.toast.grantedViewer', { name: hostName }),
            'success',
          );
        }
        return;
      }

      case 'input:revoke': {
        const activeTarget = store.activeControllers[senderUserId];
        if (activeTarget) {
          this.releaseAllHeldKeys(senderUserId);
          if (activeTarget.permissions.gamepad && activeTarget.permissions.gamepadSlot) {
            window.backspace?.unplugRemoteGamepad?.(activeTarget.permissions.gamepadSlot);
          }
          store.removeActiveController(senderUserId);
          store.recordRevoke(msg.reason, msg.reason === 'kill_switch');
          if (Object.keys(useRemoteControlStore.getState().activeControllers).length === 0) {
            this.disarmNativeInjector();
          } else {
            this.syncHostOverlayBadge();
          }
          this.announceHostStatus();
          notifyToast(i18n.t('voice:remoteControl.toast.disconnected', { name: senderName }), 'info');
          return;
        }

        const wasPending = store.pendingRequests.some((r) => r.requesterUserId === senderUserId);
        if (wasPending) {
          this.clearExpiryTimer(senderUserId);
          store.removePendingRequest(senderUserId);
        }

        const wasViewer =
          store.controllingHost?.hostUserId === senderUserId
          || store.outgoingRequest?.hostUserId === senderUserId;
        if (wasViewer) {
          const hostName = store.controllingHost?.hostName || store.outgoingRequest?.hostName || senderName;
          this.viewerHeldKeys.clear();
          this.syncViewerKeepalive();
          store.setControllingHost(null);
          store.setOutgoingRequest(null);
          this.syncViewerGamepadPoller();
          store.recordRevoke(msg.reason, msg.reason === 'kill_switch');

          const toastMessage =
            msg.reason === 'denied'
              ? i18n.t('voice:remoteControl.toast.denied', { name: hostName })
              : msg.reason === 'expired'
                ? i18n.t('voice:remoteControl.toast.expired')
                : msg.reason === 'disabled'
                  ? i18n.t('voice:remoteControl.toast.disabled', { name: hostName })
                  : msg.reason === 'kill_switch'
                    ? i18n.t('voice:remoteControl.toast.killSwitch')
                    : i18n.t('voice:remoteControl.toast.revoked', { name: hostName });
          notifyToast(toastMessage, msg.reason === 'kill_switch' ? 'warning' : 'info');
        }
        return;
      }

      case 'input:mouse':
      case 'input:key':
      case 'input:gamepad':
      case 'input:keepalive': {
        const activeMap: Record<string, { sessionToken: string; permissions: RemoteControlPermissions }> = {};
        for (const [id, ctrl] of Object.entries(store.activeControllers)) {
          activeMap[id] = { sessionToken: ctrl.sessionToken, permissions: ctrl.permissions };
        }
        const allowed = isRemoteControlInputAllowed(senderUserId, msg, {
          allowRemoteControlRequests: store.allowRequests,
          activeControllerUserId: store.activeController?.userId ?? null,
          activeSessionToken: store.activeController?.sessionToken ?? null,
          activeControllers: activeMap,
        });
        if (!allowed) return;

        if (msg.type === 'input:keepalive') {
          if (this.inputInjectionEnabled) {
            window.backspace?.heartbeatRemoteInput?.();
          }
          return;
        }

        if (msg.type === 'input:key') {
          store.trackHeldKey(msg.code, msg.action === 'down', senderUserId);
          if (this.inputInjectionEnabled) {
            window.backspace?.injectRemoteKey?.({ code: msg.code, action: msg.action });
          }
        } else if (msg.type === 'input:mouse') {
          if (this.inputInjectionEnabled) {
            window.backspace?.injectRemoteMouse?.({
              x: msg.x,
              y: msg.y,
              action: msg.action,
              button: msg.button,
              deltaY: msg.deltaY,
              dx: msg.dx,
              dy: msg.dy,
              relative: msg.relative,
            });
          }
        } else if (msg.type === 'input:gamepad') {
          const ctrl = store.activeControllers[senderUserId];
          const slot = ctrl?.permissions.gamepadSlot;
          if (this.inputInjectionEnabled && slot) {
            window.backspace?.injectRemoteGamepad?.({
              slot,
              buttons: msg.buttons,
              lt: msg.lt,
              rt: msg.rt,
              lx: msg.lx,
              ly: msg.ly,
              rx: msg.rx,
              ry: msg.ry,
            });
          }
        }
      }
    }
  }

  handlePeerDisconnected(peerUserId: string): void {
    const store = useRemoteControlStore.getState();
    this.clearExpiryTimer(peerUserId);
    store.removePendingRequest(peerUserId);
    store.clearHostAvailability(peerUserId);

    const active = store.activeControllers[peerUserId];
    if (active) {
      this.releaseAllHeldKeys(peerUserId);
      if (active.permissions.gamepad && active.permissions.gamepadSlot) {
        window.backspace?.unplugRemoteGamepad?.(active.permissions.gamepadSlot);
      }
      store.removeActiveController(peerUserId);
      store.recordRevoke('disconnect');
      if (Object.keys(useRemoteControlStore.getState().activeControllers).length === 0) {
        this.disarmNativeInjector();
      } else {
        this.syncHostOverlayBadge();
      }
      this.announceHostStatus();
    }

    if (store.outgoingRequest?.hostUserId === peerUserId) {
      store.setOutgoingRequest(null);
    }

    if (store.controllingHost?.hostUserId === peerUserId) {
      const hostName = store.controllingHost.hostName;
      this.viewerHeldKeys.clear();
      this.syncViewerKeepalive();
      store.setControllingHost(null);
      this.syncViewerGamepadPoller();
      store.recordRevoke('disconnect');
      notifyToast(i18n.t('voice:remoteControl.toast.disconnected', { name: hostName }), 'info');
    }
  }

  handleHostStreamStopped(): void {
    const store = useRemoteControlStore.getState();
    const actives = Object.values(store.activeControllers);
    const pending = [...store.pendingRequests];

    if (actives.length > 0) {
      this.releaseAllHeldKeys();
      this.disarmNativeInjector();
      store.clearActiveControllers();
      store.recordRevoke('disconnect');
      for (const active of actives) {
        this.send(active.userId, { type: 'input:revoke', reason: 'disconnect' });
      }
    }

    for (const req of pending) {
      this.clearExpiryTimer(req.requesterUserId);
      store.removePendingRequest(req.requesterUserId);
      this.send(req.requesterUserId, { type: 'input:revoke', reason: 'disabled' });
    }

    this.captureTarget = { displayId: null, sourceId: null };
    this.userExplicitlyToggledBeforeShare = false;
    if (store.allowRequests) {
      store.setAllowRequests(false);
    }
    useP2PScreenShareStore.getState().setAllowRemoteControlRequests(false);
  }

  handleVoiceDisconnect(): void {
    const store = useRemoteControlStore.getState();
    const actives = Object.values(store.activeControllers);
    if (actives.length > 0) {
      this.releaseAllHeldKeys();
      this.disarmNativeInjector();
      for (const active of actives) {
        this.send(active.userId, { type: 'input:revoke', reason: 'disconnect' });
      }
    }
    this.viewerHeldKeys.clear();
    this.syncViewerKeepalive();
    if (store.controllingHost) {
      this.send(store.controllingHost.hostUserId, { type: 'input:revoke', reason: 'disconnect' });
    }
    if (store.outgoingRequest) {
      this.send(store.outgoingRequest.hostUserId, { type: 'input:revoke', reason: 'disconnect' });
    }
    this.clearAllExpiryTimers();
    this.captureTarget = { displayId: null, sourceId: null };
    this.userExplicitlyToggledBeforeShare = false;
    store.resetAll();
    this.syncViewerGamepadPoller();
    useP2PScreenShareStore.getState().setAllowRemoteControlRequests(false);
  }
}

export const remoteControlManager = new RemoteControlManager();
