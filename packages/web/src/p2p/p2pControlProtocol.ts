import type { StreamPointerMode } from '../utils/streamPointerProtocol';

/**
 * Control-channel protocol for the dedicated P2P screen-share link (and LiveKit fallback).
 *
 * Strictly separates:
 *  - Phase A (active): `pointer:ping` (click-and-point over P2P) + `stream:ping`/`stream:pong` (RTT probe)
 *  - Phase B (active security gate): `input:status` / `input:request` / `input:grant` / `input:revoke` (explicit opt-in & kill-switch)
 *  - Phase C (reserved): `input:mouse` / `input:key` (ONLY accepted when remote control is explicitly granted)
 */

export interface P2PPointerPingMessage {
  type: 'pointer:ping';
  streamIdentity: string;
  x: number;
  y: number;
  mode: StreamPointerMode;
  color?: string;
}

export interface P2PStreamPingMessage {
  type: 'stream:ping';
  seq: number;
  sentAt: number;
}

export interface P2PStreamPongMessage {
  type: 'stream:pong';
  seq: number;
  sentAt: number;
}

export type GamepadSlot = 1 | 2 | 3 | 4;

export const GAMEPAD_SLOTS: readonly GamepadSlot[] = [1, 2, 3, 4] as const;

export interface RemoteControlPermissions {
  mouse: boolean;
  keyboard: boolean;
  gamepad: boolean;
  /** Player slot 1–4 when `gamepad === true`; `null` when `gamepad === false`. */
  gamepadSlot: GamepadSlot | null;
}

export const DEFAULT_REMOTE_CONTROL_PERMISSIONS: RemoteControlPermissions = {
  mouse: true,
  keyboard: true,
  gamepad: false,
  gamepadSlot: null,
};

export function parseGamepadSlot(raw: unknown): GamepadSlot | null {
  if (raw === 1 || raw === 2 || raw === 3 || raw === 4) return raw;
  return null;
}

export function normalizeRemoteControlPermissions(
  raw: unknown,
  fallback: RemoteControlPermissions = DEFAULT_REMOTE_CONTROL_PERMISSIONS,
): RemoteControlPermissions {
  if (!raw || typeof raw !== 'object') {
    return { ...fallback };
  }
  const obj = raw as Record<string, unknown>;
  const mouse = typeof obj.mouse === 'boolean' ? obj.mouse : fallback.mouse;
  const keyboard = typeof obj.keyboard === 'boolean' ? obj.keyboard : fallback.keyboard;
  const gamepad = typeof obj.gamepad === 'boolean' ? obj.gamepad : fallback.gamepad;
  const parsedSlot = parseGamepadSlot(obj.gamepadSlot);
  const gamepadSlot: GamepadSlot | null = gamepad
    ? (parsedSlot ?? fallback.gamepadSlot ?? 1)
    : null;
  return { mouse, keyboard, gamepad, gamepadSlot };
}

export function hasAnyRemoteControlPermission(perms: RemoteControlPermissions): boolean {
  return perms.mouse || perms.keyboard || perms.gamepad;
}

export type RemoteControlRevokeReason =
  | 'host_revoked'
  | 'kill_switch'
  | 'disconnect'
  | 'disabled'
  | 'denied'
  | 'expired';

export interface RemoteControlStatusControllerSummary {
  userId: string;
  displayName?: string;
  permissions: RemoteControlPermissions;
}

export interface P2PInputStatusMessage {
  type: 'input:status';
  allowRequests: boolean;
  activeControllerId: string | null;
  controllers?: RemoteControlStatusControllerSummary[];
  occupiedGamepadSlots?: GamepadSlot[];
}

export interface P2PInputRequestMessage {
  type: 'input:request';
  requesterId: string;
  requestedPermissions?: RemoteControlPermissions;
}

export interface P2PInputGrantMessage {
  type: 'input:grant';
  controllerId: string;
  sessionToken: string;
  permissions?: RemoteControlPermissions;
}

export interface P2PInputRevokeMessage {
  type: 'input:revoke';
  reason: RemoteControlRevokeReason;
}

export interface P2PInputMouseMessage {
  type: 'input:mouse';
  x: number;
  y: number;
  action: 'move' | 'move_rel' | 'down' | 'up' | 'wheel';
  button?: number;
  deltaY?: number;
  dx?: number;
  dy?: number;
  relative?: boolean;
  sessionToken?: string;
}

export interface P2PInputKeyMessage {
  type: 'input:key';
  code: string;
  action: 'down' | 'up';
  sessionToken?: string;
}

export interface P2PInputGamepadMessage {
  type: 'input:gamepad';
  buttons: number;
  lt: number;
  rt: number;
  lx: number;
  ly: number;
  rx: number;
  ry: number;
  sessionToken?: string;
}

export interface P2PInputKeepaliveMessage {
  type: 'input:keepalive';
  sessionToken?: string;
}

export type P2PScreenControlMessage =
  | P2PPointerPingMessage
  | P2PStreamPingMessage
  | P2PStreamPongMessage
  | P2PInputStatusMessage
  | P2PInputRequestMessage
  | P2PInputGrantMessage
  | P2PInputRevokeMessage
  | P2PInputMouseMessage
  | P2PInputKeyMessage
  | P2PInputGamepadMessage
  | P2PInputKeepaliveMessage;

export interface RemoteControlGuardState {
  /** Phase B/C master switch; defaults to false on every startup/share. */
  allowRemoteControlRequests: boolean;
  /** Explicitly approved controller userId for single-controller callers, or null. */
  activeControllerUserId: string | null;
  /** Optional session token bound to the granted controller. */
  activeSessionToken?: string | null;
  /** Optional permissions for legacy single-controller callers. */
  activePermissions?: RemoteControlPermissions;
  /** Multi-controller map supporting up to 4 concurrent players/devices. */
  activeControllers?: Record<
    string,
    {
      sessionToken: string;
      permissions: RemoteControlPermissions;
    }
  >;
}

const VALID_POINTER_MODES = new Set<StreamPointerMode>(['ping', 'drag', 'clear']);

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

export function encodeP2PControlMessage(msg: P2PScreenControlMessage): string {
  return JSON.stringify(msg);
}

export function parseP2PControlMessage(raw: string): P2PScreenControlMessage | null {
  if (!raw || raw.length > 4096) return null;
  try {
    const data = JSON.parse(raw) as Record<string, unknown>;
    if (!data || typeof data.type !== 'string') return null;

    switch (data.type) {
      case 'pointer:ping': {
        if (typeof data.streamIdentity !== 'string' || !data.streamIdentity) return null;
        const mode = data.mode as StreamPointerMode;
        if (!VALID_POINTER_MODES.has(mode)) return null;
        if (typeof data.x !== 'number' || typeof data.y !== 'number') return null;
        return {
          type: 'pointer:ping',
          streamIdentity: data.streamIdentity,
          x: clamp01(data.x),
          y: clamp01(data.y),
          mode,
          color: typeof data.color === 'string' && data.color.length <= 32 ? data.color : undefined,
        };
      }
      case 'stream:ping':
      case 'stream:pong': {
        if (typeof data.seq !== 'number' || typeof data.sentAt !== 'number') return null;
        return { type: data.type, seq: data.seq, sentAt: data.sentAt };
      }
      case 'input:status': {
        if (typeof data.allowRequests !== 'boolean') return null;
        if (data.activeControllerId !== null && typeof data.activeControllerId !== 'string') return null;
        const result: P2PInputStatusMessage = {
          type: 'input:status',
          allowRequests: data.allowRequests,
          activeControllerId: data.activeControllerId,
        };
        if (Array.isArray(data.controllers)) {
          const parsedControllers: RemoteControlStatusControllerSummary[] = [];
          for (const item of data.controllers.slice(0, 8)) {
            if (!item || typeof item !== 'object') continue;
            const rec = item as Record<string, unknown>;
            if (typeof rec.userId !== 'string' || !rec.userId) continue;
            parsedControllers.push({
              userId: rec.userId,
              ...(typeof rec.displayName === 'string' && rec.displayName.length <= 80
                ? { displayName: rec.displayName }
                : {}),
              permissions: normalizeRemoteControlPermissions(rec.permissions),
            });
          }
          result.controllers = parsedControllers;
        }
        if (Array.isArray(data.occupiedGamepadSlots)) {
          const slots: GamepadSlot[] = [];
          for (const rawSlot of data.occupiedGamepadSlots) {
            const slot = parseGamepadSlot(rawSlot);
            if (slot && !slots.includes(slot)) slots.push(slot);
          }
          result.occupiedGamepadSlots = slots;
        }
        return result;
      }
      case 'input:request': {
        if (typeof data.requesterId !== 'string' || !data.requesterId) return null;
        return {
          type: 'input:request',
          requesterId: data.requesterId,
          ...(data.requestedPermissions !== undefined
            ? { requestedPermissions: normalizeRemoteControlPermissions(data.requestedPermissions) }
            : {}),
        };
      }
      case 'input:grant': {
        if (typeof data.controllerId !== 'string' || typeof data.sessionToken !== 'string') return null;
        return {
          type: 'input:grant',
          controllerId: data.controllerId,
          sessionToken: data.sessionToken,
          ...(data.permissions !== undefined
            ? { permissions: normalizeRemoteControlPermissions(data.permissions) }
            : {}),
        };
      }
      case 'input:revoke': {
        const reason = data.reason;
        if (
          reason !== 'host_revoked'
          && reason !== 'kill_switch'
          && reason !== 'disconnect'
          && reason !== 'disabled'
          && reason !== 'denied'
          && reason !== 'expired'
        ) {
          return null;
        }
        return { type: 'input:revoke', reason };
      }
      case 'input:mouse': {
        if (typeof data.x !== 'number' || typeof data.y !== 'number') return null;
        const action = data.action;
        if (
          action !== 'move'
          && action !== 'move_rel'
          && action !== 'down'
          && action !== 'up'
          && action !== 'wheel'
        ) {
          return null;
        }
        return {
          type: 'input:mouse',
          x: clamp01(data.x),
          y: clamp01(data.y),
          action,
          button: typeof data.button === 'number' ? data.button : undefined,
          deltaY: typeof data.deltaY === 'number' ? data.deltaY : undefined,
          dx: typeof data.dx === 'number' && Number.isFinite(data.dx) ? Math.max(-8192, Math.min(8192, Math.round(data.dx))) : undefined,
          dy: typeof data.dy === 'number' && Number.isFinite(data.dy) ? Math.max(-8192, Math.min(8192, Math.round(data.dy))) : undefined,
          relative: data.relative === true ? true : undefined,
          sessionToken: typeof data.sessionToken === 'string' && data.sessionToken.length <= 128 ? data.sessionToken : undefined,
        };
      }
      case 'input:key': {
        if (typeof data.code !== 'string' || !data.code || data.code.length > 64) return null;
        if (data.action !== 'down' && data.action !== 'up') return null;
        return {
          type: 'input:key',
          code: data.code,
          action: data.action,
          sessionToken: typeof data.sessionToken === 'string' && data.sessionToken.length <= 128 ? data.sessionToken : undefined,
        };
      }
      case 'input:gamepad': {
        if (
          typeof data.buttons !== 'number'
          || typeof data.lt !== 'number'
          || typeof data.rt !== 'number'
          || typeof data.lx !== 'number'
          || typeof data.ly !== 'number'
          || typeof data.rx !== 'number'
          || typeof data.ry !== 'number'
        ) {
          return null;
        }
        const clampInt = (n: number, min: number, max: number) =>
          Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : 0;
        return {
          type: 'input:gamepad',
          buttons: clampInt(data.buttons, 0, 0xffff),
          lt: clampInt(data.lt, 0, 255),
          rt: clampInt(data.rt, 0, 255),
          lx: clampInt(data.lx, -32768, 32767),
          ly: clampInt(data.ly, -32768, 32767),
          rx: clampInt(data.rx, -32768, 32767),
          ry: clampInt(data.ry, -32768, 32767),
          sessionToken: typeof data.sessionToken === 'string' && data.sessionToken.length <= 128 ? data.sessionToken : undefined,
        };
      }
      case 'input:keepalive': {
        return {
          type: 'input:keepalive',
          sessionToken: typeof data.sessionToken === 'string' && data.sessionToken.length <= 128 ? data.sessionToken : undefined,
        };
      }
      default:
        return null;
    }
  } catch {
    return null;
  }
}

/**
 * Safety gate ensuring synthetic input frames (`input:mouse` / `input:key` / `input:gamepad`)
 * are strictly rejected unless the host has explicitly granted an active session to
 * `senderUserId` AND granted permission for that specific input device.
 */
export function isRemoteControlInputAllowed(
  senderUserId: string,
  msg: P2PScreenControlMessage,
  guard: RemoteControlGuardState,
): boolean {
  if (
    msg.type !== 'input:mouse'
    && msg.type !== 'input:key'
    && msg.type !== 'input:gamepad'
    && msg.type !== 'input:keepalive'
  ) {
    return true;
  }
  if (!guard.allowRemoteControlRequests) return false;

  let expectedToken: string | null | undefined;
  let perms: RemoteControlPermissions;

  if (guard.activeControllers) {
    const entry = guard.activeControllers[senderUserId];
    if (!entry) return false;
    expectedToken = entry.sessionToken;
    perms = entry.permissions;
  } else {
    if (!guard.activeControllerUserId) return false;
    if (guard.activeControllerUserId !== senderUserId) return false;
    expectedToken = guard.activeSessionToken;
    perms = guard.activePermissions ?? DEFAULT_REMOTE_CONTROL_PERMISSIONS;
  }

  if (expectedToken && msg.sessionToken !== expectedToken) return false;

  if (msg.type === 'input:mouse') return perms.mouse;
  if (msg.type === 'input:key') return perms.keyboard;
  if (msg.type === 'input:gamepad') return perms.gamepad && perms.gamepadSlot !== null;
  return true;
}

const lkEncoder = new TextEncoder();
const lkDecoder = new TextDecoder();

/**
 * Encodes a Phase B/C remote-control signaling message for transmission over the
 * LiveKit DataChannel (used when Standard engine is selected or P2P control channel
 * is unavailable).
 */
export function encodeLiveKitRemoteControl(
  msg: P2PScreenControlMessage,
  targetUserId?: string,
  targetIdentity?: string,
): Uint8Array<ArrayBuffer> {
  const envelope: Record<string, unknown> = { __bp_rc: 1, msg };
  if (targetUserId) envelope.targetUserId = targetUserId;
  if (targetIdentity) envelope.targetIdentity = targetIdentity;
  const encoded = lkEncoder.encode(JSON.stringify(envelope));
  const out = new Uint8Array(new ArrayBuffer(encoded.byteLength));
  out.set(encoded);
  return out;
}

export function parseLiveKitRemoteControl(
  payload: Uint8Array,
): { targetUserId?: string; targetIdentity?: string; msg: P2PScreenControlMessage } | null {
  if (!payload || payload.byteLength === 0 || payload.byteLength > 8192) return null;
  try {
    const raw = lkDecoder.decode(payload);
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || parsed.__bp_rc !== 1 || !parsed.msg || typeof parsed.msg !== 'object') return null;
    const msg = parseP2PControlMessage(JSON.stringify(parsed.msg));
    if (!msg) return null;
    const targetUserId = typeof parsed.targetUserId === 'string' && parsed.targetUserId
      ? parsed.targetUserId
      : undefined;
    const targetIdentity = typeof parsed.targetIdentity === 'string' && parsed.targetIdentity
      ? parsed.targetIdentity
      : undefined;
    return {
      ...(targetUserId ? { targetUserId } : {}),
      ...(targetIdentity ? { targetIdentity } : {}),
      msg,
    };
  } catch {
    return null;
  }
}
