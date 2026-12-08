import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { P2PStatusButton } from './P2PMeshModal';
import { VoiceControls } from './VoiceControls';
import { useP2PStore, type P2PPeerInfo } from '../../stores/p2pStore';
import { useVoiceStore } from '../../stores/voiceStore';
import { useSpaceStore } from '../../stores/spaceStore';
import { useAuthStore } from '../../stores/authStore';

vi.mock('../../audio/AudioManager', () => ({
  AudioManager: { getInstance: () => ({}) },
}));

vi.mock('../../hooks/useWebSocket', () => ({
  wsSend: vi.fn(),
}));

vi.mock('../../utils/voiceActions', () => ({
  requestCameraToggle: vi.fn(),
  handleDisconnectAction: vi.fn(),
  handleScreenShareAction: vi.fn(),
  reconnectVoice: vi.fn(),
}));

vi.mock('../../p2p/P2PMeshManager', () => ({
  P2PMeshManager: {
    getInstance: () => ({
      setLocalUserId: vi.fn(),
      registerSignalSender: vi.fn(),
      setLocalAudioTrack: vi.fn(),
      setLocalAudioMuted: vi.fn(),
      setServerOnline: vi.fn(),
      leaveRoom: vi.fn(),
      syncRoomPeers: vi.fn(),
      sendFileToPeer: vi.fn(),
      acceptIncomingFile: vi.fn(),
      rejectIncomingFile: vi.fn(),
    }),
  },
}));

vi.mock('../../p2p/P2PScreenShareManager', () => ({
  P2PScreenShareManager: {
    getInstance: () => ({
      setLocalUserId: vi.fn(),
      registerSignalSender: vi.fn(),
      leaveRoom: vi.fn(),
      syncRoomPeers: vi.fn(),
    }),
  },
}));

vi.mock('./ScreenShareSettingsPopover', () => ({
  ScreenShareSettingsPopover: () => null,
}));

vi.mock('./ConnectionInfoPopover', () => ({
  ConnectionInfoPopover: () => null,
}));

vi.mock('./SoundboardPopover', () => ({
  SoundboardPopover: () => null,
}));

function makePeer(overrides: Partial<P2PPeerInfo> = {}): P2PPeerInfo {
  return {
    userId: 'peer-1',
    roomKey: 'ch:voice-1',
    state: 'connected',
    rttMs: 9,
    peerInstanceRttMs: 25,
    serverPathRttMs: 42,
    route: 'lan',
    audioRoute: 'p2p',
    hasRemoteAudio: true,
    dataChannelReady: true,
    lastUpdatedAt: Date.now(),
    ...overrides,
  };
}

beforeEach(() => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(JSON.stringify({ ok: true }), { status: 200 }),
  );

  useAuthStore.setState({ user: { id: 'me', username: 'ada' } } as never);
  useSpaceStore.setState({
    channels: [{ id: 'voice-1', name: 'Lounge', type: 'voice' }],
    channelPermissions: new Map(),
    members: [],
    dmChannels: [],
  } as never);
  useVoiceStore.setState({
    currentVoiceChannelId: 'voice-1',
    activeDmCall: null,
    isLiveKitConnected: true,
    voiceConnectionStatus: 'connected',
    connectionError: null,
    connectionQuality: 'good',
    participants: [],
    isMuted: false,
    isCameraOn: false,
    isScreenSharing: false,
    rnnoiseEnabled: true,
    soundboardMuted: false,
  } as never);
  useP2PStore.setState({
    enabled: true,
    survivalMode: false,
    peers: {},
    instanceRttMs: null,
    meshModalOpen: false,
    transfers: [],
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('P2PStatusButton sizing and actions', () => {
  it('normalizes both buttons in the inline-flex group with h-5, shrink-0, whitespace-nowrap, tabular-nums, and consistent padding across states', async () => {
    let rerender!: ReturnType<typeof render>['rerender'];
    await act(async () => {
      ({ rerender } = render(<P2PStatusButton />));
    });

    const assertNormalizedGroup = () => {
      const meshBtn = screen.getByTitle('Open P2P mesh latency map');
      const toggleBtn = screen.getByRole('button', { pressed: useP2PStore.getState().enabled });
      const group = meshBtn.parentElement;

      expect(group).toHaveClass('inline-flex', 'items-center', 'h-5', 'shrink-0', 'whitespace-nowrap');
      expect(meshBtn).toHaveClass('inline-flex', 'items-center', 'h-5', 'px-1.5', 'shrink-0', 'whitespace-nowrap', 'tabular-nums');
      expect(toggleBtn).toHaveClass('inline-flex', 'items-center', 'h-5', 'px-1.5', 'shrink-0', 'whitespace-nowrap', 'tabular-nums');
    };

    // Idle enabled
    assertNormalizedGroup();
    expect(screen.getByTitle('Open P2P mesh latency map')).toHaveClass('bg-white/[0.06]', 'text-txt-secondary');

    // Disabled
    await act(async () => {
      useP2PStore.setState({ enabled: false });
      rerender(<P2PStatusButton />);
    });
    assertNormalizedGroup();
    expect(screen.getByTitle('Open P2P mesh latency map')).toHaveClass('bg-white/[0.04]', 'text-txt-tertiary');

    // Active LAN with single-digit RTT (9 ms)
    await act(async () => {
      useP2PStore.setState({
        enabled: true,
        peers: { 'peer-1': makePeer({ route: 'lan', rttMs: 9, audioRoute: 'p2p' }) },
      });
      rerender(<P2PStatusButton />);
    });
    assertNormalizedGroup();
    expect(screen.getByTitle('Open P2P mesh latency map')).toHaveClass('bg-accent-mint/15', 'text-accent-mint');
    expect(screen.getByTitle('Open P2P mesh latency map')).toHaveTextContent('P2P1 · 9 ms');

    // Active Relay/NAT with 3-digit RTT (120 ms) and multiple peers
    await act(async () => {
      useP2PStore.setState({
        enabled: true,
        peers: {
          'peer-1': makePeer({ userId: 'peer-1', route: 'relay', rttMs: 120, audioRoute: 'livekit' }),
          'peer-2': makePeer({ userId: 'peer-2', route: 'nat', rttMs: 145, audioRoute: 'p2p' }),
        },
      });
      rerender(<P2PStatusButton />);
    });
    assertNormalizedGroup();
    expect(screen.getByTitle('Open P2P mesh latency map')).toHaveClass('bg-accent-mint/15', 'text-accent-mint');
    expect(screen.getByTitle('Open P2P mesh latency map')).toHaveTextContent('P2P2 · 120 ms');

    // Survival mode
    await act(async () => {
      useP2PStore.setState({ survivalMode: true });
      rerender(<P2PStatusButton />);
    });
    assertNormalizedGroup();
    expect(screen.getByTitle('Open P2P mesh latency map')).toHaveClass('bg-accent-amber/20', 'text-accent-amber');
  });

  it('opens the P2P mesh modal and toggles P2P enabled state on click', async () => {
    await act(async () => {
      render(<P2PStatusButton />);
    });

    fireEvent.click(screen.getByTitle('Open P2P mesh latency map'));
    expect(useP2PStore.getState().meshModalOpen).toBe(true);

    const toggleBtn = screen.getByRole('button', { name: 'Disable P2P' });
    fireEvent.click(toggleBtn);
    expect(useP2PStore.getState().enabled).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Enable P2P' }));
    expect(useP2PStore.getState().enabled).toBe(true);
  });
});

describe('VoiceControls inline P2P badge', () => {
  it('renders P2PInlineBadge inline beside statusLabel without the old extra row and opens the mesh modal on click', async () => {
    let rerender!: ReturnType<typeof render>['rerender'];
    await act(async () => {
      ({ rerender } = render(
        <div className="w-60 desktop:w-[296px]">
          <VoiceControls />
        </div>,
      ));
    });

    const assertInlineLayout = () => {
      const statusLabel = screen.getByTitle('Voice Connected');
      const inlineBadge = screen.getByTestId('voice-p2p-inline-badge');

      expect(screen.queryByTestId('voice-p2p-status-row')).toBeNull();
      expect(statusLabel.parentElement).toContainElement(inlineBadge);
      expect(statusLabel).toHaveClass('truncate');
      expect(inlineBadge).toHaveClass(
        'inline-flex',
        'items-center',
        'h-[17px]',
        'px-1.5',
        'shrink-0',
        'whitespace-nowrap',
        'tabular-nums',
      );
    };

    // Idle enabled state
    assertInlineLayout();
    expect(screen.getByTestId('voice-p2p-inline-badge')).toHaveClass('bg-white/[0.06]', 'text-txt-secondary');
    expect(screen.getByTestId('voice-p2p-inline-badge')).toHaveTextContent('P2P');

    // Disabled state
    await act(async () => {
      useP2PStore.setState({ enabled: false });
      rerender(
        <div className="w-60 desktop:w-[296px]">
          <VoiceControls />
        </div>,
      );
    });
    assertInlineLayout();
    expect(screen.getByTestId('voice-p2p-inline-badge')).toHaveClass('bg-white/[0.04]', 'text-txt-tertiary');
    expect(screen.getByTestId('voice-p2p-inline-badge')).toHaveTextContent('P2P');

    // Active state with multiple peers
    await act(async () => {
      useP2PStore.setState({
        enabled: true,
        peers: {
          'peer-1': makePeer({ userId: 'peer-1', route: 'nat', rttMs: 120, audioRoute: 'p2p' }),
          'peer-2': makePeer({ userId: 'peer-2', route: 'relay', rttMs: 185, audioRoute: 'livekit' }),
        },
      });
      rerender(
        <div className="w-60 desktop:w-[296px]">
          <VoiceControls />
        </div>,
      );
    });

    assertInlineLayout();
    expect(screen.getByTestId('voice-p2p-inline-badge')).toHaveClass('bg-accent-mint/15', 'text-accent-mint');
    expect(screen.getByTestId('voice-p2p-inline-badge')).toHaveTextContent('P2P2');

    // Survival mode
    await act(async () => {
      useP2PStore.setState({ survivalMode: true });
      rerender(
        <div className="w-60 desktop:w-[296px]">
          <VoiceControls />
        </div>,
      );
    });
    assertInlineLayout();
    expect(screen.getByTestId('voice-p2p-inline-badge')).toHaveClass('bg-accent-amber/20', 'text-accent-amber');

    // Clicking the inline badge opens the P2P mesh modal
    fireEvent.click(screen.getByTestId('voice-p2p-inline-badge'));
    expect(useP2PStore.getState().meshModalOpen).toBe(true);
  });
});
