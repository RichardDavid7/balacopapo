import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { REQUEST_TTL_MS, remoteControlManager } from './remoteControlManager';
import { useRemoteControlStore } from '../stores/remoteControlStore';
import { useP2PScreenShareStore } from '../stores/p2pScreenShareStore';
import { useVoiceStore } from '../stores/voiceStore';
import type { P2PScreenControlMessage } from './p2pControlProtocol';

vi.mock('../hooks/useLiveKit', () => ({
  getActiveRoom: () => null,
}));

vi.mock('../stores/spaceStore', () => ({
  getMyUserIdForOrigin: () => 'host-user',
  useSpaceStore: { getState: () => ({ members: [], dmChannels: [], channelToSpaceMap: new Map() }) },
}));

describe('RemoteControlManager (Phase 8B security & permissions)', () => {
  const sent: Array<{ targetUserId: string | null; msg: P2PScreenControlMessage }> = [];

  beforeEach(() => {
    vi.useFakeTimers();
    sent.length = 0;
    useRemoteControlStore.getState().resetAll();
    useP2PScreenShareStore.getState().setAllowRemoteControlRequests(false);
    useVoiceStore.setState({ isScreenSharing: true, currentVoiceChannelId: 'vc-1', activeDmCall: null });
    remoteControlManager.setTransportForTest((targetUserId, msg) => {
      sent.push({ targetUserId, msg });
    });
  });

  afterEach(() => {
    remoteControlManager.handleVoiceDisconnect();
    remoteControlManager.setTransportForTest(null);
    vi.useRealTimers();
  });

  it('defaults to OFF and rejects incoming control requests until explicitly enabled', () => {
    expect(remoteControlManager.inputInjectionEnabled).toBe(false);
    expect(useRemoteControlStore.getState().allowRequests).toBe(false);
    expect(useP2PScreenShareStore.getState().allowRemoteControlRequests).toBe(false);

    remoteControlManager.handleIncomingControlMessage('viewer-1', 'Alice', {
      type: 'input:request',
      requesterId: 'viewer-1',
    });

    expect(useRemoteControlStore.getState().pendingRequests).toHaveLength(0);
    expect(sent).toContainEqual({
      targetUserId: 'viewer-1',
      msg: { type: 'input:revoke', reason: 'disabled' },
    });
  });

  it('requires explicit per-session approval and enforces single active controller', () => {
    remoteControlManager.setAllowRequests(true);
    expect(useRemoteControlStore.getState().allowRequests).toBe(true);

    remoteControlManager.handleIncomingControlMessage('viewer-1', 'Alice', {
      type: 'input:request',
      requesterId: 'viewer-1',
    });
    remoteControlManager.handleIncomingControlMessage('viewer-2', 'Bob', {
      type: 'input:request',
      requesterId: 'viewer-2',
    });
    expect(useRemoteControlStore.getState().pendingRequests).toHaveLength(2);

    expect(remoteControlManager.approveRequest('viewer-1')).toBe(true);
    const active1 = useRemoteControlStore.getState().activeController;
    expect(active1?.userId).toBe('viewer-1');
    expect(active1?.sessionToken).toBeTruthy();
    expect(sent).toContainEqual({
      targetUserId: 'viewer-1',
      msg: { type: 'input:grant', controllerId: 'viewer-1', sessionToken: active1!.sessionToken },
    });

    // Approving a second requester revokes the first automatically
    expect(remoteControlManager.approveRequest('viewer-2')).toBe(true);
    expect(useRemoteControlStore.getState().activeController?.userId).toBe('viewer-2');
    expect(sent).toContainEqual({
      targetUserId: 'viewer-1',
      msg: { type: 'input:revoke', reason: 'host_revoked' },
    });
  });

  it('expires unanswered pending requests after TTL', () => {
    remoteControlManager.setAllowRequests(true);
    remoteControlManager.handleIncomingControlMessage('viewer-1', 'Alice', {
      type: 'input:request',
      requesterId: 'viewer-1',
    });
    expect(useRemoteControlStore.getState().pendingRequests).toHaveLength(1);

    vi.advanceTimersByTime(REQUEST_TTL_MS + 10);
    expect(useRemoteControlStore.getState().pendingRequests).toHaveLength(0);
    expect(sent).toContainEqual({
      targetUserId: 'viewer-1',
      msg: { type: 'input:revoke', reason: 'expired' },
    });
  });

  it('triggerKillSwitch revokes active session, disables requests, clears queue, and releases held keys', () => {
    const releasedBatches: string[][] = [];
    const unregister = remoteControlManager.registerKeyReleaseHandler((codes) => {
      releasedBatches.push(codes);
    });

    remoteControlManager.setAllowRequests(true);
    remoteControlManager.handleIncomingControlMessage('viewer-1', 'Alice', {
      type: 'input:request',
      requesterId: 'viewer-1',
    });
    remoteControlManager.approveRequest('viewer-1');
    const token = useRemoteControlStore.getState().activeController!.sessionToken;

    // Simulate viewer holding W + ShiftLeft before panic kill-switch
    remoteControlManager.handleIncomingControlMessage('viewer-1', 'Alice', {
      type: 'input:key',
      code: 'ShiftLeft',
      action: 'down',
      sessionToken: token,
    });
    remoteControlManager.handleIncomingControlMessage('viewer-1', 'Alice', {
      type: 'input:key',
      code: 'KeyW',
      action: 'down',
      sessionToken: token,
    });
    // Unauthorized peer attempting key injection must be ignored
    remoteControlManager.handleIncomingControlMessage('intruder', 'Mallory', {
      type: 'input:key',
      code: 'KeyQ',
      action: 'down',
      sessionToken: token,
    });
    expect(useRemoteControlStore.getState().activeController?.pressedKeys).toEqual(['ShiftLeft', 'KeyW']);

    remoteControlManager.triggerKillSwitch();
    unregister();

    expect(releasedBatches).toEqual([['ShiftLeft', 'KeyW']]);
    expect(useRemoteControlStore.getState().activeController).toBeNull();
    expect(useRemoteControlStore.getState().allowRequests).toBe(false);
    expect(useRemoteControlStore.getState().pendingRequests).toHaveLength(0);
    expect(useP2PScreenShareStore.getState().allowRemoteControlRequests).toBe(false);
    expect(sent).toContainEqual({
      targetUserId: 'viewer-1',
      msg: { type: 'input:revoke', reason: 'kill_switch' },
    });
    expect(sent).toContainEqual({
      targetUserId: null,
      msg: { type: 'input:status', allowRequests: false, activeControllerId: null },
    });
  });

  it('revokes controller and resets allowRequests when screen share stops', () => {
    const releasedBatches: string[][] = [];
    const unregister = remoteControlManager.registerKeyReleaseHandler((codes) => {
      releasedBatches.push(codes);
    });

    remoteControlManager.setAllowRequests(true);
    remoteControlManager.handleIncomingControlMessage('viewer-1', 'Alice', {
      type: 'input:request',
      requesterId: 'viewer-1',
    });
    remoteControlManager.approveRequest('viewer-1');
    const token = useRemoteControlStore.getState().activeController!.sessionToken;

    remoteControlManager.handleIncomingControlMessage('viewer-1', 'Alice', {
      type: 'input:key',
      code: 'ControlLeft',
      action: 'down',
      sessionToken: token,
    });

    remoteControlManager.handleHostStreamStopped();
    unregister();

    expect(releasedBatches).toEqual([['ControlLeft']]);
    expect(useRemoteControlStore.getState().activeController).toBeNull();
    expect(useRemoteControlStore.getState().allowRequests).toBe(false);
    expect(sent).toContainEqual({
      targetUserId: 'viewer-1',
      msg: { type: 'input:revoke', reason: 'disconnect' },
    });
  });
});
