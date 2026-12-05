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

export type RemoteControlRevokeReason =
  | 'host_revoked'
  | 'kill_switch'
  | 'disconnect'
  | 'disabled'
  | 'denied'
  | 'expired';

export interface P2PInputStatusMessage {
  type: 'input:status';
  allowRequests: boolean;
  activeControllerId: string | null;
}

export interface P2PInputRequestMessage {
  type: 'input:request';
  requesterId: string;
}

export interface P2PInputGrantMessage {
  type: 'input:grant';
  controllerId: string;
  sessionToken: string;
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
  | P2PInputKeepaliveMessage;

export interface RemoteControlGuardState {
  /** Phase B/C master switch; defaults to false on every startup/share. */
  allowRemoteControlRequests: boolean;
  /** Explicitly approved controller userId for the active session, or null. */
  activeControllerUserId: string | null;
  /** Optional session token bound to the granted controller. */
  activeSessionToken?: string | null;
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
        return {
          type: 'input:status',
          allowRequests: data.allowRequests,
          activeControllerId: data.activeControllerId,
        };
      }
      case 'input:request': {
        if (typeof data.requesterId !== 'string' || !data.requesterId) return null;
        return { type: 'input:request', requesterId: data.requesterId };
      }
      case 'input:grant': {
        if (typeof data.controllerId !== 'string' || typeof data.sessionToken !== 'string') return null;
        return { type: 'input:grant', controllerId: data.controllerId, sessionToken: data.sessionToken };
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
 * Safety gate ensuring synthetic input frames (`input:mouse` / `input:key`) are
 * strictly rejected unless the host has explicitly enabled remote control AND
 * granted an active session to `senderUserId`.
 */
export function isRemoteControlInputAllowed(
  senderUserId: string,
  msg: P2PScreenControlMessage,
  guard: RemoteControlGuardState,
): boolean {
  if (msg.type !== 'input:mouse' && msg.type !== 'input:key' && msg.type !== 'input:keepalive') return true;
  if (!guard.allowRemoteControlRequests) return false;
  if (!guard.activeControllerUserId) return false;
  if (guard.activeControllerUserId !== senderUserId) return false;
  if (guard.activeSessionToken && msg.sessionToken !== guard.activeSessionToken) return false;
  return true;
}

const lkEncoder = new TextEncoder();
const lkDecoder = new TextDecoder();

/**
 * Encodes a Phase B/C remote-control signaling message for transmission over the
 * LiveKit DataChannel (used when Standard engine is selected or P2P control channel
 * is unavailable).
 */
export function encodeLiveKitRemoteControl(msg: P2PScreenControlMessage, targetUserId?: string): Uint8Array<ArrayBuffer> {
  const envelope: Record<string, unknown> = { __bp_rc: 1, msg };
  if (targetUserId) envelope.targetUserId = targetUserId;
  const encoded = lkEncoder.encode(JSON.stringify(envelope));
  const out = new Uint8Array(new ArrayBuffer(encoded.byteLength));
  out.set(encoded);
  return out;
}

export function parseLiveKitRemoteControl(
  payload: Uint8Array,
): { targetUserId?: string; msg: P2PScreenControlMessage } | null {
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
    return { targetUserId, msg };
  } catch {
    return null;
  }
}
