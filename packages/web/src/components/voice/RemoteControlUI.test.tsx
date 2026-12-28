import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RemoteControlBanner } from './RemoteControlBanner';
import {
  RemoteControlHostPopover,
  RemoteControlViewerPopover,
} from './RemoteControlPopovers';
import { VoiceGrid } from './VoiceGrid';
import { useRemoteControlStore } from '../../stores/remoteControlStore';
import { useP2PScreenShareStore } from '../../stores/p2pScreenShareStore';
import { useVoiceStore } from '../../stores/voiceStore';
import { remoteControlManager } from '../../p2p/remoteControlManager';
import type { P2PScreenControlMessage } from '../../p2p/p2pControlProtocol';
import type { ParticipantInfo } from '../../hooks/useLiveKit';

vi.mock('../../audio/AudioManager', () => ({
  AudioManager: { getInstance: () => ({ playSound: vi.fn() }) },
}));

vi.mock('../../hooks/useLiveKit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks/useLiveKit')>();
  return {
    ...actual,
    getActiveRoom: () => null,
    setStreamSubscription: vi.fn(),
    setCameraSubscription: vi.fn(),
  };
});

vi.mock('../../stores/spaceStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../stores/spaceStore')>();
  return {
    ...actual,
    getMyUserIdForOrigin: () => 'viewer-local',
    useSpaceStore: Object.assign(
      (selector: (s: unknown) => unknown) =>
        selector({
          members: [],
          dmChannels: [],
          channelToSpaceMap: new Map(),
          channelPermissions: new Map(),
        }),
      {
        getState: () => ({
          members: [],
          dmChannels: [],
          channelToSpaceMap: new Map(),
          channelPermissions: new Map(),
        }),
      },
    ),
  };
});

describe('Remote Control UI (Viewer request, Host granular approval, and Gamepad Slots 1–4)', () => {
  const sent: Array<{ targetUserId: string | null; msg: P2PScreenControlMessage }> = [];

  beforeEach(() => {
    sent.length = 0;
    useRemoteControlStore.getState().resetAll();
    useP2PScreenShareStore.getState().clearAll();
    useRemoteControlStore.getState().setAllowOnShareDefault(true);
    useVoiceStore.setState({
      isScreenSharing: true,
      currentVoiceChannelId: 'vc-1',
      activeDmCall: null,
      focusedParticipantId: null,
      watchingStreams: new Set(),
      participants: [
        {
          identity: 'viewer-local:Local',
          userId: 'viewer-local',
          username: 'Local',
          homeUserId: null,
          isLocal: true,
          isMuted: false,
          isDeafened: false,
          isCameraOn: false,
          isScreenSharing: false,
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
    remoteControlManager.setTransportForTest((targetUserId, msg) => {
      sent.push({ targetUserId, msg });
    });
  });

  afterEach(() => {
    remoteControlManager.handleVoiceDisconnect();
    remoteControlManager.setTransportForTest(null);
  });

  it('starts with no devices selected by default and lets a viewer choose Keyboard + Controller slot 3', async () => {
    const user = userEvent.setup({ delay: null });
    const onClose = vi.fn();

    render(
      <RemoteControlViewerPopover
        hostUserId="host-1"
        hostName="Richard"
        hostAllowRequests={true}
        occupiedSlots={[1, 2]}
        onClose={onClose}
      />,
    );

    const mouseBtn = screen.getByRole('button', { name: /mouse/i });
    const keyboardBtn = screen.getByRole('button', { name: /keyboard|teclado/i });
    const gamepadBtn = screen.getByRole('button', { name: /controller|controle/i });
    const sendBtn = screen.getByRole('button', { name: /send request|enviar pedido/i });

    // Nothing selected by default; send button disabled until at least one device is chosen
    expect(mouseBtn.getAttribute('aria-pressed')).toBe('false');
    expect(keyboardBtn.getAttribute('aria-pressed')).toBe('false');
    expect(gamepadBtn.getAttribute('aria-pressed')).toBe('false');
    expect(sendBtn.hasAttribute('disabled')).toBe(true);

    // Enable keyboard + controller, pick slot 3
    await user.click(keyboardBtn);
    await user.click(gamepadBtn);
    await user.click(screen.getByRole('button', { name: /3/ }));
    await user.click(sendBtn);

    expect(onClose).toHaveBeenCalledOnce();
    expect(sent).toContainEqual({
      targetUserId: 'host-1',
      msg: {
        type: 'input:request',
        requesterId: 'viewer-local',
        requestedPermissions: {
          mouse: false,
          keyboard: true,
          gamepad: true,
          gamepadSlot: 3,
        },
      },
    });
  });

  it('explains cleanly when the host disabled remote control requests', () => {
    render(
      <RemoteControlViewerPopover
        hostUserId="host-1"
        hostName="Richard"
        hostAllowRequests={false}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByText(/disabled remote control|desativou pedidos/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /send request|enviar pedido/i })).toBeNull();
  });

  it('lets the host pick devices and gamepad slot 2 on the incoming approval banner before approving', async () => {
    const user = userEvent.setup({ delay: null });
    remoteControlManager.setAllowRequests(true);
    remoteControlManager.handleIncomingControlMessage('friend-2', 'Bob', {
      type: 'input:request',
      requesterId: 'friend-2',
      requestedPermissions: { mouse: true, keyboard: true, gamepad: false, gamepadSlot: null },
    });

    render(<RemoteControlBanner />);

    // Host switches Bob to Gamepad Slot 2 ONLY (unchecking Mouse and Keyboard)
    await user.click(screen.getByRole('button', { name: /mouse/i }));
    await user.click(screen.getByRole('button', { name: /keyboard|teclado/i }));
    await user.click(screen.getByRole('button', { name: /controller|controle/i }));
    await user.click(screen.getByRole('button', { name: /2/ }));
    await user.click(screen.getByRole('button', { name: /approve|aprovar/i }));

    const active = useRemoteControlStore.getState().activeControllers['friend-2'];
    expect(active?.permissions).toEqual({
      mouse: false,
      keyboard: false,
      gamepad: true,
      gamepadSlot: 2,
    });
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  it('lets the host live-edit gamepad slot (2 -> 4) and revoke an individual controller from RemoteControlHostPopover', async () => {
    const user = userEvent.setup({ delay: null });
    remoteControlManager.setAllowRequests(true);
    remoteControlManager.grantDirectControl('p2', 'Bob', {
      mouse: false,
      keyboard: false,
      gamepad: true,
      gamepadSlot: 2,
    });

    render(<RemoteControlHostPopover watchers={[]} onClose={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: /4/ }));
    expect(useRemoteControlStore.getState().activeControllers.p2?.permissions.gamepadSlot).toBe(4);

    await user.click(screen.getByRole('button', { name: /revoke|revogar/i }));
    expect(useRemoteControlStore.getState().activeControllers.p2).toBeUndefined();
  });

  it('leaves all devices unselected by default when host grants control to a watcher', async () => {
    const user = userEvent.setup({ delay: null });
    const watcher: ParticipantInfo = {
      identity: 'viewer-2:Ana',
      userId: 'viewer-2',
      username: 'Ana',
      homeUserId: null,
      isLocal: false,
      isMuted: false,
      isDeafened: false,
      isCameraOn: false,
      isScreenSharing: false,
      audioTrack: null,
      videoTrack: null,
      screenTrack: null,
      screenAudioTrack: null,
      lkVideoTrack: null,
      lkScreenTrack: null,
      cachedUser: null,
    };

    render(<RemoteControlHostPopover watchers={[watcher]} onClose={vi.fn()} />);

    // Open device selection for Ana — nothing is granted or pre-selected yet
    await user.click(screen.getByRole('button', { name: /grant|permitir/i }));
    expect(useRemoteControlStore.getState().activeControllers['viewer-2']).toBeUndefined();

    const mouseBtn = screen.getByRole('button', { name: /mouse/i });
    const keyboardBtn = screen.getByRole('button', { name: /keyboard|teclado/i });
    const gamepadBtn = screen.getByRole('button', { name: /controller|controle/i });
    const confirmBtn = screen.getByRole('button', { name: /grant|permitir/i });

    expect(mouseBtn.getAttribute('aria-pressed')).toBe('false');
    expect(keyboardBtn.getAttribute('aria-pressed')).toBe('false');
    expect(gamepadBtn.getAttribute('aria-pressed')).toBe('false');
    expect(confirmBtn.hasAttribute('disabled')).toBe(true);

    // Host chooses ONLY gamepad (slot 1) and confirms
    await user.click(gamepadBtn);
    await user.click(confirmBtn);

    expect(useRemoteControlStore.getState().activeControllers['viewer-2']?.permissions).toEqual({
      mouse: false,
      keyboard: false,
      gamepad: true,
      gamepadSlot: 1,
    });
  });

  it('renders immersive floating HUD, hides stream/grid chrome, isolates video clicks, and supports exiting/re-entering immersive mode', async () => {
    const user = userEvent.setup({ delay: null });
    const liveScreenTrack = {
      readyState: 'live',
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      getSettings: () => ({ height: 1080, frameRate: 60 }),
    } as unknown as MediaStreamTrack;

    const participants: ParticipantInfo[] = [
      {
        identity: 'viewer-local:Local',
        userId: 'viewer-local',
        username: 'Local',
        homeUserId: null,
        isLocal: true,
        isMuted: false,
        isDeafened: false,
        isCameraOn: false,
        isScreenSharing: false,
        audioTrack: null,
        videoTrack: null,
        screenTrack: null,
        screenAudioTrack: null,
        lkVideoTrack: null,
        lkScreenTrack: null,
        cachedUser: null,
      },
      {
        identity: 'host-1:Richard',
        userId: 'host-1',
        username: 'Richard',
        homeUserId: null,
        isLocal: false,
        isMuted: false,
        isDeafened: false,
        isCameraOn: false,
        isScreenSharing: true,
        audioTrack: null,
        videoTrack: null,
        screenTrack: liveScreenTrack,
        screenAudioTrack: null,
        lkVideoTrack: null,
        lkScreenTrack: null,
        cachedUser: null,
      },
    ];

    useVoiceStore.setState({
      participants,
      watchingStreams: new Set(['host-1']),
      focusedParticipantId: 'host-1:Richard:stream',
    });

    // Viewer requests control, then host grants it -> activates immersive mode and keeps stream focused
    remoteControlManager.requestControl('host-1', 'Richard');
    remoteControlManager.handleIncomingControlMessage('host-1', 'Richard', {
      type: 'input:grant',
      controllerId: 'viewer-local',
      sessionToken: 'sess-imm',
      permissions: { mouse: true, keyboard: true, gamepad: false, gamepadSlot: null },
    });

    const { container } = render(<VoiceGrid participants={participants} />);

    // Floating HUD visible with Exit immersive mode & Stop control buttons
    const hud = screen.getByTestId('remote-immersive-hud');
    expect(hud).toBeInTheDocument();
    expect(screen.getByTestId('exit-immersive-control-btn')).toBeInTheDocument();
    expect(screen.getByTestId('stop-remote-control-btn')).toBeInTheDocument();

    // Stream tile promoted to fixed full-window without raw vh/vw classes
    const immersiveTile = screen.getByTestId('immersive-stream-tile');
    expect(immersiveTile.className).toContain('fixed');
    expect(immersiveTile.className).toContain('inset-0');

    // Common stream & grid controls are hidden in immersive mode
    expect(screen.queryByTestId('stream-tile-caption')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /grid|grade/i })).not.toBeInTheDocument();
    expect(screen.queryByTestId('members-strip')).not.toBeInTheDocument();
    expect(screen.queryByTestId('members-toggle-bar')).not.toBeInTheDocument();

    // Clicking on video sends input:mouse and does NOT exit focus mode
    const videoEl = container.querySelector('video') as HTMLVideoElement;
    expect(videoEl).toBeTruthy();
    vi.spyOn(videoEl, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 1000,
      height: 500,
      right: 1000,
      bottom: 500,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);

    fireEvent.pointerDown(videoEl, { clientX: 500, clientY: 250, button: 0 });
    fireEvent.pointerUp(videoEl, { clientX: 500, clientY: 250, button: 0 });
    fireEvent.click(videoEl, { clientX: 500, clientY: 250, button: 0 });

    expect(sent).toContainEqual({
      targetUserId: 'host-1',
      msg: expect.objectContaining({
        type: 'input:mouse',
        action: 'down',
        x: 0.5,
        y: 0.5,
        button: 0,
        sessionToken: 'sess-imm',
      }),
    });
    expect(sent).toContainEqual({
      targetUserId: 'host-1',
      msg: expect.objectContaining({
        type: 'input:mouse',
        action: 'up',
        x: 0.5,
        y: 0.5,
        button: 0,
        sessionToken: 'sess-imm',
      }),
    });
    expect(useVoiceStore.getState().focusedParticipantId).toBe('host-1:Richard:stream');

    // Plain Escape goes to remote host without exiting immersive mode
    sent.length = 0;
    fireEvent.keyDown(window, { code: 'Escape' });
    expect(useRemoteControlStore.getState().immersiveMode).toBe(true);
    expect(sent).toContainEqual({
      targetUserId: 'host-1',
      msg: { type: 'input:key', code: 'Escape', action: 'down', sessionToken: 'sess-imm' },
    });

    // Clicking Exit immersive mode returns to normal view while keeping control and showing re-enter button
    sent.length = 0;
    await user.click(screen.getByTestId('exit-immersive-control-btn'));
    expect(useRemoteControlStore.getState().immersiveMode).toBe(false);
    expect(useRemoteControlStore.getState().controllingHost?.hostUserId).toBe('host-1');
    expect(screen.queryByTestId('remote-immersive-hud')).not.toBeInTheDocument();
    expect(screen.getByTestId('enter-immersive-control-btn')).toBeInTheDocument();
    expect(screen.getByTestId('stream-tile-caption')).toBeInTheDocument();
    // Clicking the HUD exit button must not have sent mouse input to the remote host
    expect(sent.filter((s) => s.msg.type === 'input:mouse')).toHaveLength(0);

    // Clicking & double-clicking controlled video outside immersive mode STILL does not leave focus mode
    fireEvent.click(videoEl, { clientX: 400, clientY: 200, button: 0 });
    fireEvent.doubleClick(videoEl, { clientX: 400, clientY: 200, button: 0 });
    expect(useVoiceStore.getState().focusedParticipantId).toBe('host-1:Richard:stream');

    // Re-entering immersive mode via top bar button works in 1 click
    await user.click(screen.getByTestId('enter-immersive-control-btn'));
    expect(useRemoteControlStore.getState().immersiveMode).toBe(true);
    expect(screen.getByTestId('remote-immersive-hud')).toBeInTheDocument();

    // Ctrl+Shift+Escape safely exits immersive mode without sending Escape to host
    sent.length = 0;
    fireEvent.keyDown(window, { code: 'Escape', ctrlKey: true, shiftKey: true });
    expect(useRemoteControlStore.getState().immersiveMode).toBe(false);
    expect(useRemoteControlStore.getState().controllingHost?.hostUserId).toBe('host-1');
    expect(sent.filter((s) => s.msg.type === 'input:key' && s.msg.code === 'Escape')).toHaveLength(0);

    // Re-enter and click Stop control -> ends remote control + exits immersive mode
    await user.click(screen.getByTestId('enter-immersive-control-btn'));
    await user.click(screen.getByTestId('stop-remote-control-btn'));
    expect(useRemoteControlStore.getState().controllingHost).toBeNull();
    expect(useRemoteControlStore.getState().immersiveMode).toBe(false);
  });
});
