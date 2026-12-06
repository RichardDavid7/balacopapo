import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MusicPlayerState } from '@backspace/shared';
import { MusicMiniPlayer } from './MusicMiniPlayer';
import { useMusicStore } from '../../stores/musicStore';
import { useAuthStore } from '../../stores/authStore';
import { useSpaceStore } from '../../stores/spaceStore';
import { useVoiceStore } from '../../stores/voiceStore';
import { PermissionBits } from '../../utils/permissions';

const mocks = vi.hoisted(() => ({
  getState: vi.fn(),
  enqueue: vi.fn(),
  vote: vi.fn(),
  control: vi.fn(),
  updateSettings: vi.fn(),
}));

vi.mock('../../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/client')>();
  return {
    ...actual,
    api: {
      ...actual.api,
      music: {
        getState: mocks.getState,
        enqueue: mocks.enqueue,
        vote: mocks.vote,
        control: mocks.control,
        updateSettings: mocks.updateSettings,
      },
    },
  };
});

function makeMusicState(overrides: Partial<MusicPlayerState> = {}): MusicPlayerState {
  return {
    channelId: 'ch-music',
    botConnected: true,
    botName: 'DJ Bot',
    status: 'playing',
    volume: 75,
    loopMode: 'off',
    voteSkipThresholdPct: 50,
    listenerCount: 4,
    skipVotes: [],
    pauseVotes: [],
    stopVotes: [],
    playNextVotes: {},
    currentTrack: {
      id: 'trk-now',
      url: 'https://example.com/now',
      title: 'Current Track',
      artist: 'Artist A',
      durationSec: 215,
      source: 'youtube',
      requestedByUserId: 'user-other',
      requestedByName: 'Alice',
      addedAt: 1000,
    },
    queue: [
      {
        id: 'trk-own',
        url: 'https://example.com/own',
        title: 'My Own Song',
        artist: 'Artist B',
        durationSec: 180,
        source: 'youtube',
        requestedByUserId: 'user-me',
        requestedByName: 'Me',
        addedAt: 2000,
      },
      {
        id: 'trk-other',
        url: 'https://example.com/other',
        title: 'Someone Else Song',
        artist: 'Artist C',
        durationSec: 190,
        source: 'youtube',
        requestedByUserId: 'user-other',
        requestedByName: 'Alice',
        addedAt: 3000,
      },
    ],
    positionSec: 10,
    updatedAt: 5000,
    ...overrides,
  };
}

function resetStores(
  opts: {
    isAdmin?: boolean;
    channelPerms?: string;
    spacePerms?: string;
    stateOverrides?: Partial<MusicPlayerState>;
  } = {},
) {
  const state = makeMusicState(opts.stateOverrides);
  mocks.getState.mockResolvedValue(state);
  mocks.enqueue.mockResolvedValue(state);
  mocks.vote.mockResolvedValue({ triggered: false, requiredVotes: 2, state });
  mocks.control.mockResolvedValue(state);
  mocks.updateSettings.mockResolvedValue(state);

  useMusicStore.setState({ byChannel: { 'ch-music': state } });
  useAuthStore.setState({
    user: {
      id: 'user-me',
      username: 'me',
      displayName: 'Me',
      avatarUrl: null,
      status: 'online',
      customStatus: null,
      isAdmin: Boolean(opts.isAdmin),
      homeInstance: null,
      homeUserId: null,
      replicatedInstances: [],
      createdAt: '2026-01-01T00:00:00Z',
    } as unknown as ReturnType<typeof useAuthStore.getState>['user'],
  });
  useSpaceStore.setState({
    spaces: [],
    channelToSpaceMap: new Map([['ch-music', 'sp-1']]),
    channelPermissions: new Map(opts.channelPerms ? [['ch-music', opts.channelPerms]] : []),
    spacePermissions: new Map(opts.spacePerms ? [['sp-1', opts.spacePerms]] : []),
  });
  useVoiceStore.setState({
    participantVolumes: new Map(),
    participantMutes: new Map(),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('MusicMiniPlayer', () => {
  it('shows normal vote controls, personal local volume, and own-track removal for regular listeners without bypass', async () => {
    resetStores({ isAdmin: false });
    render(<MusicMiniPlayer channelId="ch-music" alwaysExpanded />);

    expect(screen.getByText('Normal controls (Vote)')).toBeInTheDocument();
    expect(screen.queryByText('Direct control (Bypass)')).not.toBeInTheDocument();

    // Vote skip calls music.vote
    await userEvent.click(screen.getByRole('button', { name: /Skip/i }));
    await waitFor(() => expect(mocks.vote).toHaveBeenCalledWith('ch-music', 'skip'));

    // Personal local volume adjusts participantVolumes for bot-music-ch-music
    const localSlider = screen.getByLabelText('My volume');
    fireEvent.change(localSlider, { target: { value: '140' } });
    expect(useVoiceStore.getState().participantVolumes.get('bot-music-ch-music')).toBe(140);

    // Regular member can remove only their own queued track, not someone else's
    const removeOwnBtn = screen.getByRole('button', { name: /Delete My Own Song/i });
    expect(removeOwnBtn).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Delete Someone Else Song/i })).not.toBeInTheDocument();

    // Index 0 has "Up next" badge and no Vote Play Next button; total duration (180 + 190 = 6:10) is shown
    expect(screen.getByText('Up next')).toBeInTheDocument();
    expect(screen.getByText(/6:10/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Vote to play "My Own Song" next/i })).not.toBeInTheDocument();

    // Index 1 shows normal Vote Play Next pill for regular listeners
    const votePlayNextBtn = screen.getByRole('button', { name: /Vote to play "Someone Else Song" next/i });
    expect(votePlayNextBtn).toHaveTextContent('⏭ 0/2');
    await userEvent.click(votePlayNextBtn);
    await waitFor(() => expect(mocks.vote).toHaveBeenCalledWith('ch-music', 'play_next', 'trk-other'));

    // Regular listeners do NOT see manager bypass buttons (Add Next, Shuffle, #1, Play Now)
    expect(screen.queryByRole('button', { name: 'Next' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Shuffle' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Play "Someone Else Song" next \(Bypass\)/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Play "Someone Else Song" now \(Bypass\)/i })).not.toBeInTheDocument();

    await userEvent.click(removeOwnBtn);
    await waitFor(() => {
      expect(mocks.control).toHaveBeenCalledWith('ch-music', { action: 'queue_remove', value: 'trk-own' });
    });
  });

  it('shows BOTH normal vote controls AND direct bypass controls for admins and MANAGE_MUSIC managers', async () => {
    resetStores({ isAdmin: false, channelPerms: String(PermissionBits.MANAGE_MUSIC) });
    render(<MusicMiniPlayer channelId="ch-music" alwaysExpanded />);

    expect(screen.getByText('Normal controls (Vote)')).toBeInTheDocument();
    expect(screen.getByText('Direct control (Bypass)')).toBeInTheDocument();
    expect(screen.getByLabelText('My volume')).toBeInTheDocument();
    expect(screen.getByLabelText('Bot global volume')).toBeInTheDocument();

    // Clicking normal vote skip calls music.vote (NOT bypass control)
    const voteSkipBtn = screen.getByRole('button', { name: /^Skip\s*0\/2$/i });
    await userEvent.click(voteSkipBtn);
    await waitFor(() => expect(mocks.vote).toHaveBeenCalledWith('ch-music', 'skip'));

    // Clicking bypass Skip now calls music.control
    const bypassSkipBtn = screen.getByRole('button', { name: 'Skip now' });
    await userEvent.click(bypassSkipBtn);
    await waitFor(() => expect(mocks.control).toHaveBeenCalledWith('ch-music', { action: 'skip', value: undefined }));

    // Manager STILL sees normal Vote Play Next on index 1 alongside bypass #1 and ▶
    const votePlayNextBtn = screen.getByRole('button', { name: /Vote to play "Someone Else Song" next/i });
    await userEvent.click(votePlayNextBtn);
    await waitFor(() => expect(mocks.vote).toHaveBeenCalledWith('ch-music', 'play_next', 'trk-other'));

    const bypassPlayNextBtn = screen.getByRole('button', { name: 'Play "Someone Else Song" next (Bypass)' });
    expect(bypassPlayNextBtn).toHaveTextContent('#1');
    await userEvent.click(bypassPlayNextBtn);
    await waitFor(() => {
      expect(mocks.control).toHaveBeenCalledWith('ch-music', { action: 'queue_play_next', value: 'trk-other' });
    });

    const playNowBtn = screen.getByRole('button', { name: 'Play "Someone Else Song" now (Bypass)' });
    expect(playNowBtn).toHaveTextContent('▶');
    await userEvent.click(playNowBtn);
    await waitFor(() => {
      expect(mocks.control).toHaveBeenCalledWith('ch-music', { action: 'queue_jump', value: 'trk-other' });
    });

    // Manager can shuffle queue
    const shuffleBtn = screen.getByRole('button', { name: 'Shuffle' });
    await userEvent.click(shuffleBtn);
    await waitFor(() => {
      expect(mocks.control).toHaveBeenCalledWith('ch-music', { action: 'queue_shuffle', value: undefined });
    });

    // Manager can add a track directly as Next (playNext: true) using search query or URL
    const input = screen.getByPlaceholderText('Search song name or paste URL...');
    await userEvent.type(input, 'Daft Punk Around the World');
    const addNextBtn = screen.getByRole('button', { name: 'Next' });
    await userEvent.click(addNextBtn);
    await waitFor(() => {
      expect(mocks.enqueue).toHaveBeenCalledWith('ch-music', {
        url: 'Daft Punk Around the World',
        playNext: true,
      });
    });
  });

  it('highlights voted play-next tracks and shows empty-queue hint when no upcoming tracks exist', () => {
    resetStores({
      isAdmin: false,
      stateOverrides: {
        playNextVotes: { 'trk-other': ['user-me'] },
      },
    });
    const { unmount } = render(<MusicMiniPlayer channelId="ch-music" alwaysExpanded />);

    const votedBtn = screen.getByRole('button', { name: /Vote to play "Someone Else Song" next \(1\/2/i });
    expect(votedBtn).toHaveTextContent('⏭ 1/2');
    expect(votedBtn.className).toContain('bg-accent-mint/20');
    expect(votedBtn.className).toContain('text-accent-mint');
    unmount();

    resetStores({
      isAdmin: false,
      stateOverrides: { queue: [] },
    });
    render(<MusicMiniPlayer channelId="ch-music" alwaysExpanded />);
    expect(screen.getByText('Queue is empty — search a song or paste a URL above.')).toBeInTheDocument();
  });
});
