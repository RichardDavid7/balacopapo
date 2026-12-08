import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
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
    participants: [],
    participantVolumes: new Map(),
    participantMutes: new Map(),
  });
}

function getButton(matcher: string | RegExp): HTMLButtonElement {
  const btn = queryButton(matcher);
  if (!btn) {
    throw new Error(`Unable to find button matching ${String(matcher)}`);
  }
  return btn;
}

function queryButton(matcher: string | RegExp): HTMLButtonElement | null {
  const matches = (value: string | null | undefined) => {
    if (!value) return false;
    return typeof matcher === 'string' ? value === matcher : matcher.test(value);
  };
  const buttons = Array.from(document.querySelectorAll('button'));
  return (
    buttons.find(
      (btn) => matches(btn.getAttribute('aria-label')) || matches(btn.textContent?.trim()),
    ) ?? null
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('MusicMiniPlayer', () => {
  it('shows normal vote controls, personal local volume, and own-track removal for regular listeners without bypass', async () => {
    const user = userEvent.setup({ delay: null });
    resetStores({ isAdmin: false });
    render(<MusicMiniPlayer channelId="ch-music" alwaysExpanded />);

    expect(screen.getByText('Normal controls (Vote)')).toBeInTheDocument();
    expect(screen.queryByText('Direct control (Bypass)')).not.toBeInTheDocument();

    // Vote skip calls music.vote
    await user.click(getButton(/Skip/i));
    expect(mocks.vote).toHaveBeenCalledWith('ch-music', 'skip');

    // Personal local volume adjusts participantVolumes for bot-music-ch-music
    const localSlider = screen.getByLabelText('My volume');
    fireEvent.change(localSlider, { target: { value: '140' } });
    expect(useVoiceStore.getState().participantVolumes.get('bot-music-ch-music')).toBe(140);

    // Regular member can remove only their own queued track, not someone else's
    const removeOwnBtn = getButton(/Delete My Own Song/i);
    expect(removeOwnBtn).toBeInTheDocument();
    expect(queryButton(/Delete Someone Else Song/i)).not.toBeInTheDocument();

    // Index 0 has "Up next" badge and no Vote Play Next button; total duration (180 + 190 = 6:10) is shown
    expect(screen.getByText('Up next')).toBeInTheDocument();
    expect(screen.getByText(/6:10/)).toBeInTheDocument();
    expect(queryButton(/Vote to play "My Own Song" next/i)).not.toBeInTheDocument();

    // Index 1 shows normal Vote Play Next pill for regular listeners
    const votePlayNextBtn = getButton(/Vote to play "Someone Else Song" next/i);
    expect(votePlayNextBtn).toHaveTextContent('⏭ 0/2');
    await user.click(votePlayNextBtn);
    expect(mocks.vote).toHaveBeenCalledWith('ch-music', 'play_next', 'trk-other');

    // Regular listeners do NOT see manager bypass buttons (Add Next, Shuffle, #1, Play Now)
    expect(queryButton('Next')).not.toBeInTheDocument();
    expect(queryButton('Shuffle')).not.toBeInTheDocument();
    expect(queryButton(/Play "Someone Else Song" next \(Bypass\)/i)).not.toBeInTheDocument();
    expect(queryButton(/Play "Someone Else Song" now \(Bypass\)/i)).not.toBeInTheDocument();

    await user.click(removeOwnBtn);
    expect(mocks.control).toHaveBeenCalledWith('ch-music', { action: 'queue_remove', value: 'trk-own' });
  });

  it('shows BOTH normal vote controls AND direct bypass controls for admins and MANAGE_MUSIC managers', async () => {
    const user = userEvent.setup({ delay: null });
    resetStores({ isAdmin: false, channelPerms: String(PermissionBits.MANAGE_MUSIC) });
    render(<MusicMiniPlayer channelId="ch-music" alwaysExpanded />);

    expect(screen.getByText('Normal controls (Vote)')).toBeInTheDocument();
    expect(screen.getByText('Direct control (Bypass)')).toBeInTheDocument();
    expect(screen.getByLabelText('My volume')).toBeInTheDocument();
    expect(screen.getByLabelText('Bot global volume')).toBeInTheDocument();

    // Clicking normal vote skip calls music.vote (NOT bypass control)
    const voteSkipBtn = getButton(/^Skip\s*0\/2$/i);
    await user.click(voteSkipBtn);
    expect(mocks.vote).toHaveBeenCalledWith('ch-music', 'skip');

    // Clicking bypass Skip now calls music.control
    const bypassSkipBtn = getButton('Skip now');
    await user.click(bypassSkipBtn);
    expect(mocks.control).toHaveBeenCalledWith('ch-music', { action: 'skip', value: undefined });

    // Manager STILL sees normal Vote Play Next on index 1 alongside bypass #1 and ▶
    const votePlayNextBtn = getButton(/Vote to play "Someone Else Song" next/i);
    await user.click(votePlayNextBtn);
    expect(mocks.vote).toHaveBeenCalledWith('ch-music', 'play_next', 'trk-other');

    const bypassPlayNextBtn = getButton('Play "Someone Else Song" next (Bypass)');
    expect(bypassPlayNextBtn).toHaveTextContent('#1');
    await user.click(bypassPlayNextBtn);
    expect(mocks.control).toHaveBeenCalledWith('ch-music', { action: 'queue_play_next', value: 'trk-other' });

    const playNowBtn = getButton('Play "Someone Else Song" now (Bypass)');
    expect(playNowBtn).toHaveTextContent('▶');
    await user.click(playNowBtn);
    expect(mocks.control).toHaveBeenCalledWith('ch-music', { action: 'queue_jump', value: 'trk-other' });

    // Manager can shuffle queue
    const shuffleBtn = getButton('Shuffle');
    await user.click(shuffleBtn);
    expect(mocks.control).toHaveBeenCalledWith('ch-music', { action: 'queue_shuffle', value: undefined });

    // Manager can add a track directly as Next (playNext: true) using search query or URL
    const input = screen.getByPlaceholderText('Search song name or paste URL...');
    await user.type(input, 'Daft Punk Around the World');
    const addNextBtn = getButton('Next');
    await user.click(addNextBtn);
    expect(mocks.enqueue).toHaveBeenCalledWith('ch-music', {
      url: 'Daft Punk Around the World',
      playNext: true,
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

    const votedBtn = getButton(/Vote to play "Someone Else Song" next \(1\/2/i);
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

  it('targets per-key botParticipantId for local volume/mute and displays botName when connected', async () => {
    const user = userEvent.setup({ delay: null });
    resetStores({
      isAdmin: false,
      stateOverrides: {
        botName: 'Radio Lounge Bot',
        botParticipantId: 'bot-music-key-42-ch-music',
      },
    });
    useVoiceStore.setState({
      participants: [
        {
          identity: 'bot-music-key-42-ch-music:Radio Lounge Bot',
          userId: 'bot-music-key-42-ch-music',
          username: 'Radio Lounge Bot',
          homeUserId: null,
          isMuted: false,
          isDeafened: false,
          isCameraOn: false,
          isScreenSharing: false,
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

    const { unmount } = render(<MusicMiniPlayer channelId="ch-music" alwaysExpanded />);
    expect(screen.getByText(/Radio Lounge Bot/)).toBeInTheDocument();

    const localSlider = screen.getByLabelText('My volume');
    fireEvent.change(localSlider, { target: { value: '65' } });
    expect(useVoiceStore.getState().participantVolumes.get('bot-music-key-42-ch-music')).toBe(65);
    expect(useVoiceStore.getState().participantVolumes.has('bot-music-ch-music')).toBe(false);

    const muteBtn = getButton('Mute music for me');
    await user.click(muteBtn);
    expect(useVoiceStore.getState().participantMutes.get('bot-music-key-42-ch-music')).toBe(true);
    unmount();

    // Idle state also displays botName and dynamically matches room participant when botParticipantId is omitted
    resetStores({
      isAdmin: false,
      stateOverrides: {
        botName: 'Stage Bot',
        botParticipantId: undefined,
        currentTrack: null,
        queue: [],
      },
    });
    useVoiceStore.setState({
      participants: [
        {
          identity: 'bot-music-key-99-ch-music:Stage Bot',
          userId: 'bot-music-key-99-ch-music',
          username: 'Stage Bot',
          homeUserId: null,
          isMuted: false,
          isDeafened: false,
          isCameraOn: false,
          isScreenSharing: false,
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

    render(<MusicMiniPlayer channelId="ch-music" alwaysExpanded />);
    expect(screen.getByText('Stage Bot')).toBeInTheDocument();
    const idleSlider = screen.getByLabelText('My volume');
    fireEvent.change(idleSlider, { target: { value: '120' } });
    expect(useVoiceStore.getState().participantVolumes.get('bot-music-key-99-ch-music')).toBe(120);
  });

  it('prefers state.botParticipantId over an earlier departing bot in participants during handoff', async () => {
    const user = userEvent.setup({ delay: null });
    resetStores({
      isAdmin: false,
      stateOverrides: {
        botName: 'New DJ Bot',
        botParticipantId: 'bot-music-k2-ch-music',
      },
    });
    useVoiceStore.setState({
      participants: [
        {
          identity: 'bot-music-k1-ch-music:Old DJ Bot',
          userId: 'bot-music-k1-ch-music',
          username: 'Old DJ Bot',
          homeUserId: null,
          isMuted: false,
          isDeafened: false,
          isCameraOn: false,
          isScreenSharing: false,
          isLocal: false,
          audioTrack: null,
          videoTrack: null,
          screenTrack: null,
          screenAudioTrack: null,
          lkVideoTrack: null,
          lkScreenTrack: null,
          cachedUser: null,
        },
        {
          identity: 'bot-music-k2-ch-music:New DJ Bot',
          userId: 'bot-music-k2-ch-music',
          username: 'New DJ Bot',
          homeUserId: null,
          isMuted: false,
          isDeafened: false,
          isCameraOn: false,
          isScreenSharing: false,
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

    render(<MusicMiniPlayer channelId="ch-music" alwaysExpanded />);

    const localSlider = screen.getByLabelText('My volume');
    fireEvent.change(localSlider, { target: { value: '85' } });
    expect(useVoiceStore.getState().participantVolumes.get('bot-music-k2-ch-music')).toBe(85);
    expect(useVoiceStore.getState().participantVolumes.has('bot-music-k1-ch-music')).toBe(false);

    await user.click(getButton('Mute music for me'));
    expect(useVoiceStore.getState().participantMutes.get('bot-music-k2-ch-music')).toBe(true);
    expect(useVoiceStore.getState().participantMutes.has('bot-music-k1-ch-music')).toBe(false);
  });

  it('switches between Queue and History tabs, supports 1-click requeue, and lets managers play next or clear history', async () => {
    const user = userEvent.setup({ delay: null });
    const historyTracks = [
      {
        id: 'hist-1',
        url: 'https://youtu.be/played-1',
        title: 'Played Song One',
        artist: 'Artist H1',
        durationSec: 195,
        source: 'youtube' as const,
        requestedByUserId: 'user-other',
        requestedByName: 'Alice',
        addedAt: 500,
        playedAt: 4000,
      },
    ];

    // Regular listener: can view History and click "+" to requeue, but cannot see "#1" or clear
    resetStores({
      isAdmin: false,
      stateOverrides: { history: historyTracks },
    });
    const { unmount } = render(<MusicMiniPlayer channelId="ch-music" alwaysExpanded />);

    expect(screen.getByTestId('music-queue-tab')).toHaveTextContent('Queue (2)');
    expect(screen.getByTestId('music-history-tab')).toHaveTextContent('History (1)');

    await user.click(screen.getByTestId('music-history-tab'));
    const historyList = screen.getByTestId('music-history-list');
    expect(historyList).toHaveTextContent('Played Song One');
    expect(screen.queryByTestId('music-history-clear')).not.toBeInTheDocument();
    expect(queryButton('Add "Played Song One" as next track (Bypass)')).not.toBeInTheDocument();

    await user.click(getButton('Add "Played Song One" to queue'));
    expect(mocks.enqueue).toHaveBeenCalledWith('ch-music', {
      url: 'https://youtu.be/played-1',
      title: 'Played Song One',
    });
    unmount();

    // Manager (MANAGE_MUSIC): gets "#1" play-next and Clear history controls
    mocks.enqueue.mockClear();
    mocks.control.mockClear();
    resetStores({
      isAdmin: false,
      channelPerms: String(PermissionBits.MANAGE_MUSIC),
      stateOverrides: { history: historyTracks },
    });
    render(<MusicMiniPlayer channelId="ch-music" alwaysExpanded />);

    await user.click(screen.getByTestId('music-history-tab'));
    await user.click(getButton('Add "Played Song One" as next track (Bypass)'));
    expect(mocks.enqueue).toHaveBeenCalledWith('ch-music', {
      url: 'https://youtu.be/played-1',
      title: 'Played Song One',
      playNext: true,
    });

    await user.click(screen.getByTestId('music-history-clear'));
    expect(mocks.control).toHaveBeenCalledWith('ch-music', {
      action: 'history_clear',
      value: undefined,
    });
  });
});
