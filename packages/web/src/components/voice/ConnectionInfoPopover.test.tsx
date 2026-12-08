import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ConnectionInfoPopover } from './ConnectionInfoPopover';
import { useP2PStore, type P2PPeerInfo } from '../../stores/p2pStore';
import { useVoiceStore } from '../../stores/voiceStore';
import { useSpaceStore } from '../../stores/spaceStore';
import type { TrackStatsSnapshot } from '../../hooks/useTrackStats';

const mocks = vi.hoisted(() => ({
  activeRoom: {} as unknown,
  trackStats: null as TrackStatsSnapshot | null,
}));

vi.mock('../../audio/AudioManager', () => ({
  AudioManager: { getInstance: () => ({}) },
}));

vi.mock('../../hooks/useTrackStats', () => ({
  useTrackStats: () => mocks.trackStats,
}));

vi.mock('../../hooks/useLiveKit', () => ({
  getActiveRoom: () => mocks.activeRoom,
  resolveEffectiveAudioConfig: () => ({
    audioMode: 'voice' as const,
    audioStereo: false,
    audioBitrate: 64,
  }),
}));

function makePeer(overrides: Partial<P2PPeerInfo> = {}): P2PPeerInfo {
  return {
    userId: 'peer-1',
    roomKey: 'ch:voice-1',
    state: 'connected',
    rttMs: 12,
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

function makeStats(overrides: Partial<TrackStatsSnapshot> = {}): TrackStatsSnapshot {
  return {
    network: {
      ping: 28,
      packetLoss: 0.2,
      jitter: 4,
      serverAddress: '10.0.0.5',
      protocol: 'udp',
      candidateType: 'host',
    },
    audioTracks: [],
    videoTracks: [],
    ...overrides,
  };
}

function renderPopover(onClose = vi.fn()) {
  const anchorEl = document.createElement('button');
  document.body.appendChild(anchorEl);
  const anchorRef = { current: anchorEl };
  const result = render(
    <ConnectionInfoPopover open onClose={onClose} anchorRef={anchorRef} />,
  );
  return { ...result, onClose, anchorEl };
}

beforeEach(() => {
  mocks.activeRoom = { name: 'voice-1' };
  mocks.trackStats = makeStats();

  useSpaceStore.setState({
    channels: [],
    categories: [],
    spaces: [],
  } as never);
  useVoiceStore.setState({
    currentVoiceChannelId: 'voice-1',
    audioMode: 'voice',
    audioStereo: false,
    audioBitrateAuto: true,
    audioBitrate: 64,
    screenShareConfig: { codec: 'auto' },
  } as never);
  useP2PStore.setState({
    enabled: true,
    survivalMode: false,
    peers: {},
    instanceRttMs: 20,
    meshModalOpen: false,
    transfers: [],
  });
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('ConnectionInfoPopover P2P telemetry section', () => {
  it('displays direct peer count, best direct P2P ping, and direct P2P voice route when peers are connected', () => {
    useP2PStore.setState({
      enabled: true,
      survivalMode: false,
      peers: {
        'peer-1': makePeer({ userId: 'peer-1', state: 'connected', rttMs: 34, audioRoute: 'livekit' }),
        'peer-2': makePeer({ userId: 'peer-2', state: 'connected', rttMs: 11, audioRoute: 'p2p' }),
        'peer-3': makePeer({ userId: 'peer-3', state: 'connecting', rttMs: 5, audioRoute: 'livekit' }),
      },
    });

    renderPopover();

    const p2pSection = screen.getByTestId('connection-info-p2p-section');
    expect(within(p2pSection).getByText('P2P Mesh')).toBeInTheDocument();
    expect(within(p2pSection).getByText('Direct peers')).toBeInTheDocument();
    expect(within(p2pSection).getByText('2/3')).toBeInTheDocument();
    expect(within(p2pSection).getByText('Direct P2P ping')).toBeInTheDocument();
    expect(within(p2pSection).getByText('11 ms')).toBeInTheDocument();
    expect(within(p2pSection).getByText('Voice route')).toBeInTheDocument();
    expect(within(p2pSection).getByText('Direct P2P audio')).toBeInTheDocument();
  });

  it('shows LiveKit SFU voice route and dash ping when P2P is enabled with no direct audio peers', () => {
    useP2PStore.setState({
      enabled: true,
      survivalMode: false,
      peers: {
        'peer-1': makePeer({ userId: 'peer-1', state: 'connected', rttMs: null, audioRoute: 'livekit' }),
      },
    });

    renderPopover();

    const p2pSection = screen.getByTestId('connection-info-p2p-section');
    expect(within(p2pSection).getByText('1/1')).toBeInTheDocument();
    expect(within(p2pSection).getByText('\u2014')).toBeInTheDocument();
    expect(within(p2pSection).getByText('LiveKit SFU')).toBeInTheDocument();
  });

  it('toggles P2P enabled state and opens the P2P Mesh Map modal while closing the popover', () => {
    const onClose = vi.fn();
    renderPopover(onClose);

    const p2pSection = screen.getByTestId('connection-info-p2p-section');
    const toggleBtn = within(p2pSection).getByRole('button', { name: 'Enabled' });
    expect(toggleBtn).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(toggleBtn);
    expect(useP2PStore.getState().enabled).toBe(false);
    expect(within(p2pSection).getByRole('button', { name: 'Disabled' })).toHaveAttribute('aria-pressed', 'false');
    expect(within(p2pSection).queryByText('Direct peers')).not.toBeInTheDocument();

    fireEvent.click(within(p2pSection).getByRole('button', { name: 'Disabled' }));
    expect(useP2PStore.getState().enabled).toBe(true);
    expect(within(p2pSection).getByText('Direct peers')).toBeInTheDocument();

    const mapBtn = within(p2pSection).getByRole('button', { name: 'P2P Mesh Map' });
    fireEvent.click(mapBtn);
    expect(useP2PStore.getState().meshModalOpen).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps rendering P2P telemetry in Survival Mode even when LiveKit room is disconnected or stats are gathering', () => {
    mocks.activeRoom = null;
    mocks.trackStats = null;
    useP2PStore.setState({
      enabled: true,
      survivalMode: true,
      peers: {
        'peer-1': makePeer({ userId: 'peer-1', state: 'connected', rttMs: 18, audioRoute: 'p2p' }),
      },
    });

    const { unmount } = renderPopover();

    expect(screen.getByText('Not connected')).toBeInTheDocument();
    let p2pSection = screen.getByTestId('connection-info-p2p-section');
    expect(within(p2pSection).getByText('1/1')).toBeInTheDocument();
    expect(within(p2pSection).getByText('18 ms')).toBeInTheDocument();
    expect(within(p2pSection).getByText('Survival Mode')).toHaveClass('text-accent-amber');

    unmount();

    // Also when room exists but stats are still gathering
    mocks.activeRoom = { name: 'voice-1' };
    mocks.trackStats = null;
    renderPopover();

    expect(screen.getByText('Gathering stats...')).toBeInTheDocument();
    p2pSection = screen.getByTestId('connection-info-p2p-section');
    expect(within(p2pSection).getByText('Survival Mode')).toBeInTheDocument();
  });
});
