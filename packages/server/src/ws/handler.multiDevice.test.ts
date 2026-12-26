import { describe, expect, it } from 'vitest';
import type WebSocket from 'ws';
import { connectionManager } from './handler.js';

function fakeWs(readyState = 1): WebSocket {
  return { readyState, send: () => {} } as unknown as WebSocket;
}

describe('ConnectionManager — multi-device voice status aggregation', () => {
  it('stays unmuted when one device is muted and another is unmuted, and tracks micDeviceTag', () => {
    const uid = 'multi-dev-user-1';
    const pcWs = fakeWs(1);
    const mobileWs = fakeWs(1);

    connectionManager.clearVoiceUserStatus(uid);

    // PC joins unmuted, sharing screen
    const s1 = connectionManager.setVoiceDeviceStatus(uid, 'pc-aaaa', pcWs, {
      isMuted: false,
      isDeafened: false,
      isCameraOn: false,
      isScreenSharing: true,
    });
    expect(s1.isMuted).toBe(false);
    expect(s1.isScreenSharing).toBe(true);
    expect(s1.micDeviceTag).toBe('pc-aaaa');
    expect(s1.devices).toHaveLength(1);

    // Mobile joins muted with camera on -> user must NOT appear muted!
    const s2 = connectionManager.setVoiceDeviceStatus(uid, 'mobile-bbbb', mobileWs, {
      isMuted: true,
      isDeafened: false,
      isCameraOn: true,
      isScreenSharing: false,
    });
    expect(s2.isMuted).toBe(false);
    expect(s2.isDeafened).toBe(false);
    expect(s2.isCameraOn).toBe(true);
    expect(s2.isScreenSharing).toBe(true);
    expect(s2.micDeviceTag).toBe('pc-aaaa');
    expect(s2.devices).toHaveLength(2);

    // Now PC mutes too -> user is muted across ALL devices
    const s3 = connectionManager.setVoiceDeviceStatus(uid, 'pc-aaaa', pcWs, {
      isMuted: true,
      isDeafened: false,
      isCameraOn: false,
      isScreenSharing: true,
    });
    expect(s3.isMuted).toBe(true);
    expect(s3.micDeviceTag).toBeNull();

    // Mobile unmutes -> mobile becomes micDeviceTag
    const s4 = connectionManager.setVoiceDeviceStatus(uid, 'mobile-bbbb', mobileWs, {
      isMuted: false,
      isDeafened: false,
      isCameraOn: true,
      isScreenSharing: false,
    });
    expect(s4.isMuted).toBe(false);
    expect(s4.micDeviceTag).toBe('mobile-bbbb');

    connectionManager.clearVoiceUserStatus(uid);
  });
});
