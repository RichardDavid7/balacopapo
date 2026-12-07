import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RemoteControlBanner } from './RemoteControlBanner';
import {
  RemoteControlHostPopover,
  RemoteControlViewerPopover,
} from './RemoteControlPopovers';
import { useRemoteControlStore } from '../../stores/remoteControlStore';
import { useVoiceStore } from '../../stores/voiceStore';
import { remoteControlManager } from '../../p2p/remoteControlManager';
import type { P2PScreenControlMessage } from '../../p2p/p2pControlProtocol';

vi.mock('../../hooks/useLiveKit', () => ({
  getActiveRoom: () => null,
}));

vi.mock('../../stores/spaceStore', () => ({
  getMyUserIdForOrigin: () => 'viewer-local',
  useSpaceStore: Object.assign(
    (selector: (s: unknown) => unknown) =>
      selector({
        members: [],
        dmChannels: [],
        channelToSpaceMap: new Map(),
      }),
    {
      getState: () => ({
        members: [],
        dmChannels: [],
        channelToSpaceMap: new Map(),
      }),
    },
  ),
}));

describe('Remote Control UI (Viewer request, Host granular approval, and Gamepad Slots 1–4)', () => {
  const sent: Array<{ targetUserId: string | null; msg: P2PScreenControlMessage }> = [];

  beforeEach(() => {
    sent.length = 0;
    useRemoteControlStore.getState().resetAll();
    useRemoteControlStore.getState().setAllowOnShareDefault(true);
    useVoiceStore.setState({
      isScreenSharing: true,
      currentVoiceChannelId: 'vc-1',
      activeDmCall: null,
      participants: [
        {
          identity: 'viewer-local:Local',
          userId: 'viewer-local',
          username: 'Local',
          isLocal: true,
          isMuted: false,
          isSpeaking: false,
          hasVideo: false,
          hasScreenShare: false,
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

  it('lets a viewer choose Mouse/Keyboard/Controller + slot 3 and submit a request', async () => {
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

    // Disable mouse, enable controller, pick slot 3
    await user.click(screen.getByRole('button', { name: /mouse/i }));
    await user.click(screen.getByRole('button', { name: /controller|controle/i }));
    await user.click(screen.getByRole('button', { name: /3/ }));
    await user.click(screen.getByRole('button', { name: /send request|enviar pedido/i }));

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
});
