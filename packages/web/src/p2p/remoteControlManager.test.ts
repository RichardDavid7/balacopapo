import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  mapKeyboardCodesToXusb,
  mapStandardGamepadToXusb,
  REQUEST_TTL_MS,
  remoteControlManager,
  XUSB_BUTTON,
} from './remoteControlManager';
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
    expect(remoteControlManager.inputInjectionEnabled).toBe(true);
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

  it('arms/disarms native Electron injector and forwards validated mouse/key frames (Phase 8C)', () => {
    const setRemoteInputArmed = vi.fn();
    const injectRemoteMouse = vi.fn();
    const injectRemoteKey = vi.fn();
    const releaseRemoteKeys = vi.fn();
    window.backspace = {
      setRemoteInputArmed,
      injectRemoteMouse,
      injectRemoteKey,
      releaseRemoteKeys,
    } as unknown as BackspaceElectronAPI;

    try {
      remoteControlManager.setAllowRequests(true);
      remoteControlManager.handleIncomingControlMessage('viewer-1', 'Alice', {
        type: 'input:request',
        requesterId: 'viewer-1',
      });
      remoteControlManager.approveRequest('viewer-1');
      expect(setRemoteInputArmed).toHaveBeenLastCalledWith(true);

      const token = useRemoteControlStore.getState().activeController!.sessionToken;
      remoteControlManager.handleIncomingControlMessage('viewer-1', 'Alice', {
        type: 'input:mouse',
        x: 0.4,
        y: 0.6,
        action: 'down',
        button: 0,
        sessionToken: token,
      });
      remoteControlManager.handleIncomingControlMessage('viewer-1', 'Alice', {
        type: 'input:key',
        code: 'KeyA',
        action: 'down',
        sessionToken: token,
      });
      // Bad token must be ignored
      remoteControlManager.handleIncomingControlMessage('viewer-1', 'Alice', {
        type: 'input:key',
        code: 'KeyZ',
        action: 'down',
        sessionToken: 'wrong-token',
      });

      expect(injectRemoteMouse).toHaveBeenCalledWith({
        x: 0.4,
        y: 0.6,
        action: 'down',
        button: 0,
        deltaY: undefined,
      });
      expect(injectRemoteKey).toHaveBeenCalledTimes(1);
      expect(injectRemoteKey).toHaveBeenCalledWith({ code: 'KeyA', action: 'down' });

      remoteControlManager.triggerKillSwitch();
      expect(releaseRemoteKeys).toHaveBeenCalledWith(['KeyA']);
      expect(setRemoteInputArmed).toHaveBeenLastCalledWith(false);
    } finally {
      delete window.backspace;
    }
  });

  it('sends viewer mouse/key events with sessionToken and releases held keys on blur', () => {
    useRemoteControlStore.getState().setControllingHost({
      hostUserId: 'host-9',
      hostName: 'Host',
      sessionToken: 'sess-xyz',
      grantedAt: Date.now(),
      permissions: { mouse: true, keyboard: true, gamepad: false, gamepadSlot: null },
    });

    expect(remoteControlManager.sendMouseInput('other-host', { x: 0.5, y: 0.5, action: 'move' })).toBe(false);
    expect(remoteControlManager.sendMouseInput('host-9', { x: 0.25, y: 0.75, action: 'down', button: 2 })).toBe(true);
    expect(remoteControlManager.sendKeyInput('host-9', { code: 'KeyW', action: 'down' })).toBe(true);
    remoteControlManager.releaseViewerHeldKeys();

    expect(sent).toContainEqual({
      targetUserId: 'host-9',
      msg: { type: 'input:mouse', x: 0.25, y: 0.75, action: 'down', button: 2, deltaY: undefined, sessionToken: 'sess-xyz' },
    });
    expect(sent).toContainEqual({
      targetUserId: 'host-9',
      msg: { type: 'input:key', code: 'KeyW', action: 'down', sessionToken: 'sess-xyz' },
    });
    expect(sent).toContainEqual({
      targetUserId: 'host-9',
      msg: { type: 'input:key', code: 'KeyW', action: 'up', sessionToken: 'sess-xyz' },
    });
  });

  it('supports up to 4 concurrent gamepad players (slots 1-4) with strict per-device gating and live permission updates', () => {
    const setRemoteInputArmed = vi.fn();
    const injectRemoteMouse = vi.fn();
    const injectRemoteKey = vi.fn();
    const injectRemoteGamepad = vi.fn();
    const unplugRemoteGamepad = vi.fn();
    const releaseRemoteKeys = vi.fn();
    window.backspace = {
      setRemoteInputArmed,
      injectRemoteMouse,
      injectRemoteKey,
      injectRemoteGamepad,
      unplugRemoteGamepad,
      releaseRemoteKeys,
    } as unknown as BackspaceElectronAPI;

    try {
      remoteControlManager.handleHostStreamStarted({ displayId: 'disp-1', sourceId: 'window:555:0' });
      expect(useRemoteControlStore.getState().allowRequests).toBe(true);

      // Player 1 requests mouse + keyboard + gamepad slot 1
      remoteControlManager.handleIncomingControlMessage('p1', 'Alice', {
        type: 'input:request',
        requesterId: 'p1',
        requestedPermissions: { mouse: true, keyboard: true, gamepad: true, gamepadSlot: 1 },
      });
      expect(remoteControlManager.approveRequest('p1', { mouse: true, keyboard: false, gamepad: true, gamepadSlot: 1 })).toBe(true);
      expect(setRemoteInputArmed).toHaveBeenLastCalledWith(true, 'disp-1', 'window:555:0');

      // Player 2 gets gamepad slot 2 ONLY — Player 1 stays connected!
      remoteControlManager.handleIncomingControlMessage('p2', 'Bob', {
        type: 'input:request',
        requesterId: 'p2',
        requestedPermissions: { mouse: false, keyboard: false, gamepad: true, gamepadSlot: 2 },
      });
      expect(remoteControlManager.approveRequest('p2', { mouse: false, keyboard: false, gamepad: true, gamepadSlot: 2 })).toBe(true);

      // Direct host grant for Player 3 (slot 3) and Player 4 (slot 4)
      expect(remoteControlManager.grantDirectControl('p3', 'Carol', { mouse: false, keyboard: false, gamepad: true, gamepadSlot: 3 })).toBe(true);
      expect(remoteControlManager.grantDirectControl('p4', 'Dave', { mouse: false, keyboard: false, gamepad: true, gamepadSlot: 4 })).toBe(true);

      const ctrls = useRemoteControlStore.getState().activeControllers;
      expect(Object.keys(ctrls)).toHaveLength(4);
      expect(useRemoteControlStore.getState().getOccupiedGamepadSlots()).toEqual([1, 2, 3, 4]);

      // Player 1: mouse allowed, keyboard BLOCKED, gamepad routed to slot 1
      remoteControlManager.handleIncomingControlMessage('p1', 'Alice', {
        type: 'input:key',
        code: 'KeyW',
        action: 'down',
        sessionToken: ctrls.p1!.sessionToken,
      });
      expect(injectRemoteKey).not.toHaveBeenCalled();

      remoteControlManager.handleIncomingControlMessage('p2', 'Bob', {
        type: 'input:gamepad',
        buttons: XUSB_BUTTON.A,
        lt: 0,
        rt: 200,
        lx: 1000,
        ly: 32767,
        rx: 0,
        ry: 0,
        sessionToken: ctrls.p2!.sessionToken,
      });
      expect(injectRemoteGamepad).toHaveBeenCalledWith({
        slot: 2,
        buttons: XUSB_BUTTON.A,
        lt: 0,
        rt: 200,
        lx: 1000,
        ly: 32767,
        rx: 0,
        ry: 0,
      });

      // Live slot change: move Player 2 from slot 2 -> disables gamepad (unplugs slot 2) and enables keyboard
      expect(
        remoteControlManager.updateControllerPermissions('p2', {
          mouse: false,
          keyboard: true,
          gamepad: false,
          gamepadSlot: null,
        }),
      ).toBe(true);
      expect(unplugRemoteGamepad).toHaveBeenCalledWith(2);

      // Revoking a single player unplugs only their slot and keeps injector armed for the others
      remoteControlManager.revokeController('p3');
      expect(unplugRemoteGamepad).toHaveBeenCalledWith(3);
      expect(Object.keys(useRemoteControlStore.getState().activeControllers)).toHaveLength(3);
    } finally {
      delete window.backspace;
    }
  });

  it('maps W3C standard gamepad axes (inverting Y for XInput) and keyboard emulation cleanly', () => {
    const fakeButtons = Array.from({ length: 17 }, (_, i) => ({
      pressed: i === 0 || i === 12,
      touched: false,
      value: i === 6 ? 0.5 : i === 7 ? 1 : (i === 0 || i === 12 ? 1 : 0),
    })) as unknown as readonly GamepadButton[];

    const report = mapStandardGamepadToXusb({
      buttons: fakeButtons,
      // W3C axes[1] = -1 is UP -> XInput sThumbLY must be +32767
      axes: [1, -1, 0.02, 1],
    });
    expect(report).toEqual({
      buttons: XUSB_BUTTON.A | XUSB_BUTTON.DPAD_UP,
      lt: 128,
      rt: 255,
      lx: 32767,
      ly: 32767,
      rx: 0, // within 0.06 deadzone
      ry: -32768,
    });

    const kb = mapKeyboardCodesToXusb(new Set(['KeyW', 'KeyD', 'Space', 'KeyE']));
    expect(kb).toEqual({
      buttons: XUSB_BUTTON.A,
      lt: 0,
      rt: 255,
      lx: 32767,
      ly: 32767,
      rx: 0,
      ry: 0,
    });
  });

  it('activates immersiveMode, watches stream, and focuses host stream on new input:grant, preserves choice on same-token update, and resets on release/revoke', () => {
    useVoiceStore.setState({
      focusedParticipantId: null,
      watchingStreams: new Set(),
      participants: [
        {
          identity: 'host-user:LocalViewer',
          userId: 'host-user',
          username: 'LocalViewer',
          homeUserId: null,
          isMuted: false,
          isDeafened: false,
          isCameraOn: false,
          isScreenSharing: false,
          isLocal: true,
          audioTrack: null,
          videoTrack: null,
          screenTrack: null,
          screenAudioTrack: null,
          lkVideoTrack: null,
          lkScreenTrack: null,
          cachedUser: null,
        },
        {
          identity: 'streamer-1:Alice',
          userId: 'streamer-1',
          username: 'Alice',
          homeUserId: null,
          isMuted: false,
          isDeafened: false,
          isCameraOn: false,
          isScreenSharing: true,
          isLocal: false,
          audioTrack: null,
          videoTrack: null,
          screenTrack: null,
          screenAudioTrack: null,
          lkVideoTrack: null,
          lkScreenTrack: null,
          cachedUser: null,
        },
      ],
    });

    expect(remoteControlManager.requestControl('streamer-1', 'Alice')).toBe(true);
    expect(useRemoteControlStore.getState().immersiveMode).toBe(false);

    // New grant enables immersive mode, watches host stream, and focuses `${identity}:stream`
    remoteControlManager.handleIncomingControlMessage('streamer-1', 'Alice', {
      type: 'input:grant',
      controllerId: 'host-user',
      sessionToken: 'sess-1',
      permissions: { mouse: true, keyboard: true, gamepad: false, gamepadSlot: null },
    });

    expect(useRemoteControlStore.getState().immersiveMode).toBe(true);
    expect(useVoiceStore.getState().watchingStreams.has('streamer-1')).toBe(true);
    expect(useVoiceStore.getState().focusedParticipantId).toBe('streamer-1:Alice:stream');

    // User exits immersive mode manually; a same-sessionToken permission update preserves immersiveMode: false
    useRemoteControlStore.getState().setImmersiveMode(false);
    remoteControlManager.handleIncomingControlMessage('streamer-1', 'Alice', {
      type: 'input:grant',
      controllerId: 'host-user',
      sessionToken: 'sess-1',
      permissions: { mouse: true, keyboard: false, gamepad: false, gamepadSlot: null },
    });
    expect(useRemoteControlStore.getState().immersiveMode).toBe(false);
    expect(useRemoteControlStore.getState().controllingHost?.permissions.keyboard).toBe(false);

    // Re-entering immersive mode and calling releaseMyControl() resets immersiveMode to false
    useRemoteControlStore.getState().setImmersiveMode(true);
    remoteControlManager.releaseMyControl();
    expect(useRemoteControlStore.getState().controllingHost).toBeNull();
    expect(useRemoteControlStore.getState().immersiveMode).toBe(false);

    // New session grant + host input:revoke also resets immersiveMode to false
    expect(remoteControlManager.requestControl('streamer-1', 'Alice')).toBe(true);
    remoteControlManager.handleIncomingControlMessage('streamer-1', 'Alice', {
      type: 'input:grant',
      controllerId: 'host-user',
      sessionToken: 'sess-2',
      permissions: { mouse: true, keyboard: true, gamepad: false, gamepadSlot: null },
    });
    expect(useRemoteControlStore.getState().immersiveMode).toBe(true);

    remoteControlManager.handleIncomingControlMessage('streamer-1', 'Alice', {
      type: 'input:revoke',
      reason: 'host_revoked',
    });
    expect(useRemoteControlStore.getState().controllingHost).toBeNull();
    expect(useRemoteControlStore.getState().immersiveMode).toBe(false);
  });
});
