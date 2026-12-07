import { describe, expect, it } from 'vitest';
import {
  encodeLiveKitRemoteControl,
  encodeP2PControlMessage,
  isRemoteControlInputAllowed,
  parseLiveKitRemoteControl,
  parseP2PControlMessage,
} from './p2pControlProtocol';

describe('p2pControlProtocol', () => {
  it('round-trips pointer:ping and clamps coordinates to [0, 1]', () => {
    const raw = encodeP2PControlMessage({
      type: 'pointer:ping',
      streamIdentity: 'user-1',
      x: 1.4,
      y: -0.2,
      mode: 'ping',
      color: '#52e5b7',
    });
    expect(parseP2PControlMessage(raw)).toEqual({
      type: 'pointer:ping',
      streamIdentity: 'user-1',
      x: 1,
      y: 0,
      mode: 'ping',
      color: '#52e5b7',
    });
  });

  it('rejects malformed or oversized payloads', () => {
    expect(parseP2PControlMessage('')).toBeNull();
    expect(parseP2PControlMessage('{invalid')).toBeNull();
    expect(parseP2PControlMessage(JSON.stringify({ type: 'unknown' }))).toBeNull();
    expect(parseP2PControlMessage('x'.repeat(5000))).toBeNull();
  });

  it('round-trips input:status and all input:revoke reasons', () => {
    const statusRaw = encodeP2PControlMessage({
      type: 'input:status',
      allowRequests: true,
      activeControllerId: 'peer-2',
    });
    expect(parseP2PControlMessage(statusRaw)).toEqual({
      type: 'input:status',
      allowRequests: true,
      activeControllerId: 'peer-2',
    });

    for (const reason of ['host_revoked', 'kill_switch', 'disconnect', 'disabled', 'denied', 'expired'] as const) {
      const parsed = parseP2PControlMessage(encodeP2PControlMessage({ type: 'input:revoke', reason }));
      expect(parsed).toEqual({ type: 'input:revoke', reason });
    }
  });

  it('round-trips LiveKit remote control envelopes', () => {
    const msg = { type: 'input:request' as const, requesterId: 'viewer-1' };
    const encoded = encodeLiveKitRemoteControl(msg, 'host-1');
    expect(parseLiveKitRemoteControl(encoded)).toEqual({
      targetUserId: 'host-1',
      msg,
    });
    expect(parseLiveKitRemoteControl(new Uint8Array())).toBeNull();
    expect(parseLiveKitRemoteControl(new TextEncoder().encode('{"hello":"world"}'))).toBeNull();
  });

  it('blocks input:mouse and input:key when remote control is disabled, ungranted, or token mismatched', () => {
    const mouseMsg = { type: 'input:mouse' as const, x: 0.5, y: 0.5, action: 'down' as const, button: 0, sessionToken: 'tok-1' };
    const keyMsg = { type: 'input:key' as const, code: 'KeyW', action: 'down' as const, sessionToken: 'tok-1' };
    const pointerMsg = { type: 'pointer:ping' as const, streamIdentity: 'host', x: 0.5, y: 0.5, mode: 'ping' as const };

    // Default: disabled
    expect(
      isRemoteControlInputAllowed('peer-2', mouseMsg, {
        allowRemoteControlRequests: false,
        activeControllerUserId: null,
      }),
    ).toBe(false);
    expect(
      isRemoteControlInputAllowed('peer-2', keyMsg, {
        allowRemoteControlRequests: false,
        activeControllerUserId: 'peer-2',
      }),
    ).toBe(false);

    // Wrong peer
    expect(
      isRemoteControlInputAllowed('peer-3', mouseMsg, {
        allowRemoteControlRequests: true,
        activeControllerUserId: 'peer-2',
      }),
    ).toBe(false);

    // Mismatched session token
    expect(
      isRemoteControlInputAllowed('peer-2', mouseMsg, {
        allowRemoteControlRequests: true,
        activeControllerUserId: 'peer-2',
        activeSessionToken: 'tok-other',
      }),
    ).toBe(false);

    // Explicitly granted peer + matching token
    expect(
      isRemoteControlInputAllowed('peer-2', mouseMsg, {
        allowRemoteControlRequests: true,
        activeControllerUserId: 'peer-2',
        activeSessionToken: 'tok-1',
      }),
    ).toBe(true);

    // pointer:ping is always allowed independently of remote control
    expect(
      isRemoteControlInputAllowed('peer-2', pointerMsg, {
        allowRemoteControlRequests: false,
        activeControllerUserId: null,
      }),
    ).toBe(true);
  });

  it('round-trips input:gamepad with clamping and enforces per-device permissions across multiple controllers', () => {
    const rawPad = encodeP2PControlMessage({
      type: 'input:gamepad',
      buttons: 0x1001,
      lt: 300,
      rt: -5,
      lx: -40000,
      ly: 40000,
      rx: 120,
      ry: -240,
      sessionToken: 'tok-p2',
    });
    expect(parseP2PControlMessage(rawPad)).toEqual({
      type: 'input:gamepad',
      buttons: 0x1001,
      lt: 255,
      rt: 0,
      lx: -32768,
      ly: 32767,
      rx: 120,
      ry: -240,
      sessionToken: 'tok-p2',
    });

    const guard = {
      allowRemoteControlRequests: true,
      activeControllerUserId: 'player-1',
      activeControllers: {
        'player-1': {
          sessionToken: 'tok-p1',
          permissions: { mouse: true, keyboard: false, gamepad: true, gamepadSlot: 1 as const },
        },
        'player-2': {
          sessionToken: 'tok-p2',
          permissions: { mouse: false, keyboard: false, gamepad: true, gamepadSlot: 2 as const },
        },
      },
    };

    const mouseP1 = { type: 'input:mouse' as const, x: 0.5, y: 0.5, action: 'move' as const, sessionToken: 'tok-p1' };
    const keyP1 = { type: 'input:key' as const, code: 'KeyW', action: 'down' as const, sessionToken: 'tok-p1' };
    const padP2 = {
      type: 'input:gamepad' as const,
      buttons: 0x1000,
      lt: 0,
      rt: 255,
      lx: 0,
      ly: 0,
      rx: 0,
      ry: 0,
      sessionToken: 'tok-p2',
    };
    const mouseP2 = { type: 'input:mouse' as const, x: 0.5, y: 0.5, action: 'down' as const, button: 0, sessionToken: 'tok-p2' };

    expect(isRemoteControlInputAllowed('player-1', mouseP1, guard)).toBe(true);
    expect(isRemoteControlInputAllowed('player-1', keyP1, guard)).toBe(false);
    expect(isRemoteControlInputAllowed('player-2', padP2, guard)).toBe(true);
    expect(isRemoteControlInputAllowed('player-2', mouseP2, guard)).toBe(false);
  });

  it('round-trips LiveKit remote control envelopes with targetIdentity', () => {
    const msg = {
      type: 'input:request' as const,
      requesterId: 'viewer-1',
      requestedPermissions: { mouse: false, keyboard: false, gamepad: true, gamepadSlot: 3 as const },
    };
    const encoded = encodeLiveKitRemoteControl(msg, 'host-local-1', 'host-home-1:Host');
    expect(parseLiveKitRemoteControl(encoded)).toEqual({
      targetUserId: 'host-local-1',
      targetIdentity: 'host-home-1:Host',
      msg,
    });
  });
});
