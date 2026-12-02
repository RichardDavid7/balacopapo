import type { StreamPointerMode } from '../utils/streamPointerProtocol';

/**
 * Control-channel protocol for the dedicated P2P screen-share link.
 *
 * Strictly separates:
 *  - Phase A (active): `pointer:ping` (click-and-point over P2P) + `stream:ping`/`stream:pong` (RTT probe)
 *  - Phase B (reserved): `input:request` / `input:grant` / `input:revoke` (explicit opt-in & kill-switch)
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
  reason: 'host_revoked' | 'kill_switch' | 'disconnect' | 'disabled';
}

export interface P2PInputMouseMessage {
  type: 'input:mouse';
  x: number;
  y: number;
  action: 'move' | 'down' | 'up' | 'wheel';
  button?: number;
  deltaY?: number;
}

export interface P2PInputKeyMessage {
  type: 'input:key';
  code: string;
  action: 'down' | 'up';
}

export type P2PScreenControlMessage =
  | P2PPointerPingMessage
  | P2PStreamPingMessage
  | P2PStreamPongMessage
  | P2PInputRequestMessage
  | P2PInputGrantMessage
  | P2PInputRevokeMessage
  | P2PInputMouseMessage
  | P2PInputKeyMessage;

export interface RemoteControlGuardState {
  /** Phase B/C master switch; must remain false in Phase A. */
  allowRemoteControlRequests: boolean;
  /** Explicitly approved controller userId for the active session, or null. */
  activeControllerUserId: string | null;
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
        if (reason !== 'host_revoked' && reason !== 'kill_switch' && reason !== 'disconnect' && reason !== 'disabled') {
          return null;
        }
        return { type: 'input:revoke', reason };
      }
      case 'input:mouse': {
        if (typeof data.x !== 'number' || typeof data.y !== 'number') return null;
        const action = data.action;
        if (action !== 'move' && action !== 'down' && action !== 'up' && action !== 'wheel') return null;
        return {
          type: 'input:mouse',
          x: clamp01(data.x),
          y: clamp01(data.y),
          action,
          button: typeof data.button === 'number' ? data.button : undefined,
          deltaY: typeof data.deltaY === 'number' ? data.deltaY : undefined,
        };
      }
      case 'input:key': {
        if (typeof data.code !== 'string' || !data.code || data.code.length > 64) return null;
        if (data.action !== 'down' && data.action !== 'up') return null;
        return { type: 'input:key', code: data.code, action: data.action };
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
  if (msg.type !== 'input:mouse' && msg.type !== 'input:key') return true;
  if (!guard.allowRemoteControlRequests) return false;
  if (!guard.activeControllerUserId) return false;
  return guard.activeControllerUserId === senderUserId;
}
