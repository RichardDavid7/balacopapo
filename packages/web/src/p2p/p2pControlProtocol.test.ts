import { describe, expect, it } from 'vitest';
import {
  encodeP2PControlMessage,
  isRemoteControlInputAllowed,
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

  it('blocks input:mouse and input:key when remote control is disabled or ungranted', () => {
    const mouseMsg = { type: 'input:mouse' as const, x: 0.5, y: 0.5, action: 'down' as const, button: 0 };
    const keyMsg = { type: 'input:key' as const, code: 'KeyW', action: 'down' as const };
    const pointerMsg = { type: 'pointer:ping' as const, streamIdentity: 'host', x: 0.5, y: 0.5, mode: 'ping' as const };

    // Phase A default: disabled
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

    // Explicitly granted peer
    expect(
      isRemoteControlInputAllowed('peer-2', mouseMsg, {
        allowRemoteControlRequests: true,
        activeControllerUserId: 'peer-2',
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
});
