import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { VoiceChannel } from './VoiceChannel';
import { VoiceGrid } from './VoiceGrid';
import { ChannelSidebar } from '../layout/ChannelSidebar';
import { useAuthStore } from '../../stores/authStore';
import { useSpaceStore } from '../../stores/spaceStore';
import { useVoiceStore } from '../../stores/voiceStore';
import { useMusicStore } from '../../stores/musicStore';
import { useContextMenuStore } from '../../stores/contextMenuStore';
import { useUIStore } from '../../stores/uiStore';
import { useP2PStore } from '../../stores/p2pStore';
import { PermissionBits, permissionsToString } from '../../utils/permissions';
import * as wsModule from '../../hooks/useWebSocket';
import type { ParticipantInfo } from '../../hooks/useLiveKit';
import type { Channel, MemberWithUser, User } from '@backspace/shared';
import type { ActiveDmCall } from '../../stores/voiceStore';

vi.mock('../../audio/AudioManager', () => ({
  AudioManager: { getInstance: () => ({ setOutputDevice: vi.fn(), setVolume: vi.fn() }) },
}));

vi.mock('../../hooks/useHubUpdateState', () => ({
  useHubUpdateState: () => ({ state: 'current', version: '1.2.0' }),
}));

vi.mock('../../hooks/useLiveKit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks/useLiveKit')>();
  return {
    ...actual,
    getActiveRoom: () => null,
    setCameraSubscription: vi.fn(),
    setStreamSubscription: vi.fn(),
  };
});

function participant(userId: string, username: string, isLocal: boolean, overrides: Partial<ParticipantInfo> = {}): ParticipantInfo {
  return {
    identity: `${userId}:${username}`,
    userId,
    username,
    homeUserId: null,
    isMuted: false,
    isDeafened: false,
    isCameraOn: false,
    isScreenSharing: false,
    isLocal,
    audioTrack: null,
    videoTrack: null,
    screenTrack: null,
    screenAudioTrack: null,
    lkVideoTrack: null,
    lkScreenTrack: null,
    cachedUser: null,
    ...overrides,
  };
}

function testUser(id: string, username: string, displayName: string, extra: Partial<User> = {}): User {
  return {
    id,
    username,
    displayName,
    avatar: null,
    banner: null,
    accentColor: null,
    avatarColor: null,
    bio: null,
    status: 'online',
    customStatus: null,
    isAdmin: false,
    createdAt: 1,
    homeInstance: null,
    homeUserId: null,
    replicatedInstances: [],
    ...extra,
  };
}

const realContextMenuOpen = useContextMenuStore.getState().open;
const realOpenUserProfile = useUIStore.getState().openUserProfile;

beforeEach(() => {
  useContextMenuStore.setState({ open: realContextMenuOpen });
  useContextMenuStore.getState().close();
  useUIStore.setState({ openUserProfile: realOpenUserProfile, isMobile: false });
  useUIStore.getState().closeUserProfile();
  useP2PStore.setState({ enabled: false });
  useAuthStore.setState({ user: testUser('1', 'ada', 'Ada'), myRowIds: new Map() });
  useSpaceStore.setState({
    spaces: [],
    currentSpaceId: 'space-1',
    channels: [],
    categories: [],
    dmChannels: [],
    members: [
      { spaceId: 'space-1', userId: '1', nickname: null, joinedAt: 1, user: testUser('1', 'ada', 'Ada'), roles: [] },
      { spaceId: 'space-1', userId: '2', nickname: null, joinedAt: 1, user: testUser('2', 'bob', 'Bob'), roles: [] },
    ],
    channelToSpaceMap: new Map([['voice-1', 'space-1']]),
    channelOriginMap: new Map(),
    spacePermissions: new Map(),
    channelPermissions: new Map(),
  });
  useVoiceStore.setState({
    currentVoiceChannelId: 'voice-1',
    activeDmCall: null,
    focusedParticipantId: null,
    hideNonVideoParticipants: false,
    isLiveKitConnected: true,
    voiceConnectionStatus: 'connected',
    participants: [participant('1', 'ada', true), participant('2', 'bob', false)],
    voiceUsers: new Map([['voice-1', ['1', '2']]]),
    voiceChannelElapsedSeconds: new Map(),
    voiceUserStates: new Map(),
    connectionQuality: 'good',
    connectionQualities: new Map(),
    spaceMutedUserIds: new Set(),
    spaceDeafenedUserIds: new Set(),
    permissionMutedUserIds: new Set(),
    participantMutes: new Map(),
    unwatchedCameras: new Set(),
    speakingUserIds: new Set(),
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function renderChannel(canManage = false, onSettingsClick = () => {}) {
  return render(
    <VoiceChannel
      channelId="voice-1"
      channelName="Voice"
      onClick={() => {}}
      canManage={canManage}
      onSettingsClick={onSettingsClick}
    />,
  );
}

describe('VoiceChannel connection diagnostics', () => {
  it('attributes a poor remote connection to that participant', () => {
    useVoiceStore.setState({
      connectionQualities: new Map([['2:bob', 'poor']]),
    });

    renderChannel();

    expect(screen.getByLabelText('Bob has an unstable connection')).toBeInTheDocument();
  });

  it('shows a voice-server reconnect warning on the local participant', () => {
    useVoiceStore.setState({ voiceConnectionStatus: 'reconnecting' });

    renderChannel();

    expect(screen.getByLabelText('Connection to the voice server was interrupted — reconnecting…')).toBeInTheDocument();
  });
});

describe('VoiceChannel occupancy timer', () => {
  it('shows and updates the server-authoritative channel duration even when viewing another channel', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2038-01-19T03:14:07Z'));
    useVoiceStore.setState({
      currentVoiceChannelId: 'voice-2',
      voiceChannelElapsedSeconds: new Map([['voice-1', {
        elapsedSeconds: 65,
        observedAt: Date.now(),
      }]]),
    });

    renderChannel();

    expect(screen.getByTestId('voice-channel-timer')).toHaveTextContent('01:05');
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(screen.getByTestId('voice-channel-timer')).toHaveTextContent('01:06');
  });

  it('clears the server duration only when the channel becomes empty', () => {
    const observation = { elapsedSeconds: 65, observedAt: Date.now() };
    useVoiceStore.setState({ voiceChannelElapsedSeconds: new Map([['voice-1', observation]]) });

    useVoiceStore.getState().removeVoiceUser('voice-1', '2');
    expect(useVoiceStore.getState().voiceChannelElapsedSeconds.get('voice-1')).toBe(observation);

    useVoiceStore.getState().removeVoiceUser('voice-1', '1');
    expect(useVoiceStore.getState().voiceChannelElapsedSeconds.has('voice-1')).toBe(false);
  });

  it('overlays channel settings without reserving space beside the timer', () => {
    useVoiceStore.setState({
      voiceChannelElapsedSeconds: new Map([['voice-1', {
        elapsedSeconds: 0,
        observedAt: Date.now(),
      }]]),
    });

    renderChannel(true);

    expect(screen.getByTestId('voice-channel-timer')).not.toHaveClass('group-hover:opacity-0');
    expect(screen.getByTestId('voice-channel-settings')).toHaveClass(
      'absolute',
      'right-full',
      'mr-1',
      'pointer-events-none',
      'group-hover:pointer-events-auto',
    );
  });

  it('opens channel settings without also activating the channel row', () => {
    const onSettingsClick = vi.fn();
    const onClick = vi.fn();
    render(
      <VoiceChannel
        channelId="voice-1"
        channelName="Voice"
        onClick={onClick}
        canManage
        onSettingsClick={onSettingsClick}
      />,
    );

    fireEvent.click(screen.getByTestId('voice-channel-settings'));

    expect(onSettingsClick).toHaveBeenCalledOnce();
    expect(onClick).not.toHaveBeenCalled();
  });

  it('keeps the ticking duration out of the accessible name of the channel row', () => {
    useVoiceStore.setState({
      voiceChannelElapsedSeconds: new Map([['voice-1', {
        elapsedSeconds: 65,
        observedAt: Date.now(),
      }]]),
    });

    renderChannel(true);

    expect(screen.getByTestId('voice-channel-timer')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByRole('button', { name: 'Voice' })).toBeInTheDocument();
  });
});

describe('VoiceChannel own row', () => {
  const ORBIT = 'https://orbit.example';
  const dragHandlers = () => ({ draggable: true, isBeingDragged: false, onDragStart: () => {}, onDragEnd: () => {} });

  function renderWithDrag() {
    return render(
      <VoiceChannel channelId="voice-1" channelName="Voice" onClick={() => {}} voiceUserHandlers={dragHandlers} />,
    );
  }

  function rowOf(name: string): HTMLElement {
    return screen.getByText(name).closest('[draggable]') as HTMLElement;
  }

  it("distinguishes the user's own row on a remote space's instance and allows self drag and self menu", () => {
    // orbit knows the user as o-7; orbit's Cleo has the id the session row has.
    useAuthStore.setState({ myRowIds: new Map([[ORBIT, 'o-7']]) });
    useSpaceStore.setState({
      channelOriginMap: new Map([['voice-1', ORBIT]]),
      members: [
        { spaceId: 'space-1', userId: 'o-7', user: { id: 'o-7', username: 'ada@nova', displayName: 'Ada', avatar: null }, roles: [] },
        { spaceId: 'space-1', userId: '1', user: { id: '1', username: 'cleo', displayName: 'Cleo', avatar: null }, roles: [] },
      ] as unknown as MemberWithUser[],
    });
    useVoiceStore.setState({
      participants: [participant('o-7', 'ada', true), participant('1', 'cleo', false)],
      voiceUsers: new Map([['voice-1', ['o-7', '1']]]),
      participantMutes: new Map([['o-7', true], ['1', true]]),
    });
    const open = vi.fn();
    useContextMenuStore.setState({ open });
    renderWithDrag();

    expect(rowOf('Ada')).toHaveAttribute('draggable', 'true');
    expect(rowOf('Cleo')).toHaveAttribute('draggable', 'true');
    // Locally muted badge is shown for Cleo (remote) but not Ada (self)
    expect(screen.getAllByTitle('Locally Muted')).toHaveLength(1);

    fireEvent.contextMenu(rowOf('Ada'));
    expect(open).toHaveBeenCalledTimes(1);
    const adaItems = open.mock.calls[0]![1] as Array<{ key: string }>;
    expect(adaItems.map((i) => i.key)).toContain('view-profile');
    expect(adaItems.map((i) => i.key)).not.toContain('mute-user');
    expect(adaItems.map((i) => i.key)).not.toContain('volume');

    fireEvent.contextMenu(rowOf('Cleo'));
    expect(open).toHaveBeenCalledTimes(2);
    const cleoItems = open.mock.calls[1]![1] as Array<{ key: string }>;
    expect(cleoItems.map((i) => i.key)).toEqual(expect.arrayContaining(['view-profile', 'mute-user', 'volume', 'report-user']));
  });

  it("allows self drag and self context menu on the page instance", () => {
    const modPerms = permissionsToString(PermissionBits.VIEW_CHANNEL | PermissionBits.MUTE_MEMBERS | PermissionBits.DEAFEN_MEMBERS | PermissionBits.MOVE_MEMBERS | PermissionBits.DISCONNECT_MEMBERS);
    useSpaceStore.setState({
      channelPermissions: new Map([['voice-1', modPerms]]),
      channels: [
        { id: 'voice-1', spaceId: 'space-1', name: 'Voice', type: 'voice', topic: null, position: 0, categoryId: null, createdAt: 1 },
        { id: 'voice-2', spaceId: 'space-1', name: 'Lounge', type: 'voice', topic: null, position: 1, categoryId: null, createdAt: 1 },
      ] satisfies Channel[],
    });
    const open = vi.fn();
    useContextMenuStore.setState({ open });
    renderWithDrag();

    expect(rowOf('Ada')).toHaveAttribute('draggable', 'true');
    expect(rowOf('Bob')).toHaveAttribute('draggable', 'true');
    fireEvent.contextMenu(rowOf('Ada'));
    expect(open).toHaveBeenCalledTimes(1);
    const adaItems = open.mock.calls[0]![1] as Array<{ key: string }>;
    expect(adaItems.map((i) => i.key)).toEqual(expect.arrayContaining(['view-profile', 'space-mute', 'space-deafen', 'move-to']));
    expect(adaItems.map((i) => i.key)).not.toContain('disconnect');
    expect(adaItems.map((i) => i.key)).not.toContain('mute-user');
  });

  it('opens user profile when clicking or pressing Enter on a participant name and preserves drag from name/avatar', () => {
    const ORBIT = 'https://orbit.example';
    const onDragStart = vi.fn();
    const openUserProfile = vi.fn();
    useUIStore.setState({ openUserProfile });
    useSpaceStore.setState({
      channelOriginMap: new Map([['voice-1', ORBIT]]),
      members: [
        { spaceId: 'space-1', userId: '1', user: { id: '1', username: 'ada', displayName: 'Ada', avatar: 'ada.png', homeUserId: 'home-1' }, roles: [] },
        { spaceId: 'space-1', userId: '2', user: { id: '2', username: 'bob', displayName: 'Bob', avatar: 'bob.png', homeUserId: 'home-2' }, roles: [] },
      ] as unknown as MemberWithUser[],
    });
    const onChannelClick = vi.fn();
    render(
      <VoiceChannel
        channelId="voice-1"
        channelName="Voice"
        onClick={onChannelClick}
        voiceUserHandlers={() => ({ draggable: true, isBeingDragged: false, onDragStart, onDragEnd: () => {} })}
      />,
    );

    // Avatar image is non-draggable so drag gestures pass through to the row
    const bobImg = screen.getByAltText('Bob');
    expect(bobImg).toHaveAttribute('draggable', 'false');

    const bobName = screen.getByRole('button', { name: "View Bob's profile" });
    fireEvent.click(bobName);
    expect(openUserProfile).toHaveBeenCalledTimes(1);
    expect(openUserProfile).toHaveBeenCalledWith(
      expect.objectContaining({ id: '2', username: 'bob' }),
      ORBIT,
      expect.any(Object),
      'right',
      { spaceId: 'space-1', userId: '2' },
    );
    expect(onChannelClick).not.toHaveBeenCalled();

    fireEvent.keyDown(bobName, { key: 'Enter' });
    expect(openUserProfile).toHaveBeenCalledTimes(2);

    // Dragging starting from the clickable name bubbles to the draggable row
    fireEvent.dragStart(bobName);
    expect(onDragStart).toHaveBeenCalledTimes(1);
  });

  it('keeps highlight on the right-clicked user row while context menu is open and clears on close', () => {
    renderWithDrag();
    const bobRow = rowOf('Bob');

    expect(bobRow.className).not.toContain('ring-accent-primary/40');
    fireEvent.contextMenu(bobRow);
    expect(useContextMenuStore.getState().targetKey).toBe('voice-channel-user:voice-1:2');
    expect(bobRow.className).toContain('bg-interactive-hover');
    expect(bobRow.className).toContain('ring-accent-primary/40');

    act(() => useContextMenuStore.getState().close());
    expect(useContextMenuStore.getState().targetKey).toBeNull();
    expect(bobRow.className).not.toContain('ring-accent-primary/40');
  });
});

describe('VoiceGrid / VoiceUser profile click, highlight, and self/DM context menu', () => {
  it('opens user profile when clicking participant name in main grid and focused strip without toggling focus', () => {
    const openUserProfile = vi.fn();
    useUIStore.setState({ openUserProfile });
    useVoiceStore.setState({ focusedParticipantId: 'ada' });
    const participants = [
      participant('1', 'ada', true, { identity: 'ada' }),
      participant('2', 'bob', false, { identity: 'bob' }),
    ];

    render(<VoiceGrid participants={participants} />);

    // Main focused tile: clicking Ada's name opens profile without unfocusing
    fireEvent.click(screen.getByRole('button', { name: "View Ada's profile" }));
    expect(openUserProfile).toHaveBeenCalledTimes(1);
    expect(openUserProfile).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: '1' }),
      '',
      expect.any(Object),
      'right',
      { spaceId: 'space-1', userId: '1' },
    );
    expect(useVoiceStore.getState().focusedParticipantId).toBe('ada');

    // Bottom strip tile: clicking Bob's name opens profile without focusing Bob
    fireEvent.click(screen.getByRole('button', { name: "View Bob's profile" }));
    expect(openUserProfile).toHaveBeenCalledTimes(2);
    expect(openUserProfile).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: '2' }),
      '',
      expect.any(Object),
      'right',
      { spaceId: 'space-1', userId: '2' },
    );
    expect(useVoiceStore.getState().focusedParticipantId).toBe('ada');
  });

  it('persists tile highlight while context menu is open and supports self menu in space vs DM calls', () => {
    const modPerms = permissionsToString(PermissionBits.VIEW_CHANNEL | PermissionBits.MUTE_MEMBERS | PermissionBits.DISCONNECT_MEMBERS);
    useSpaceStore.setState({
      channelPermissions: new Map([['voice-1', modPerms]]),
    });
    const participants = [
      participant('1', 'ada', true, { identity: 'ada' }),
      participant('2', 'bob', false, { identity: 'bob' }),
    ];

    const { rerender } = render(<VoiceGrid participants={participants} />);

    const adaTile = screen.getByText('Ada').closest('[data-context-menu]') as HTMLElement;
    fireEvent.contextMenu(adaTile);
    expect(useContextMenuStore.getState().targetKey).toBe('voice-grid-user:voice-1:1');
    expect(adaTile.className).toContain('ring-accent-primary');
    const spaceSelfKeys = useContextMenuStore.getState().menu!.items.map((i) => i.key);
    expect(spaceSelfKeys).toEqual(expect.arrayContaining(['view-profile', 'space-mute']));
    expect(spaceSelfKeys).not.toContain('disconnect');
    expect(spaceSelfKeys).not.toContain('mute-user');

    act(() => useContextMenuStore.getState().close());
    expect(adaTile.className).not.toContain('ring-accent-primary');

    // DM call (!currentVoiceChannelId): never shows space moderation items
    useVoiceStore.setState({ currentVoiceChannelId: null, activeDmCall: { dmChannelId: 'dm-1' } as unknown as ActiveDmCall });
    rerender(<VoiceGrid participants={participants} />);
    fireEvent.contextMenu(screen.getByText('Ada').closest('[data-context-menu]') as HTMLElement);
    const dmSelfKeys = useContextMenuStore.getState().menu!.items.map((i) => i.key);
    expect(dmSelfKeys).toEqual(['view-profile']);
  });
});

describe('ChannelSidebar categorized voice user drag-and-drop', () => {
  it('moves both remote and self voice users between categorized channels and supports dataTransfer fallback', () => {
    const wsSpy = vi.spyOn(wsModule, 'wsSend').mockImplementation(() => {});
    const perms = permissionsToString(
      PermissionBits.VIEW_CHANNEL | PermissionBits.CONNECT | PermissionBits.MANAGE_CHANNELS | PermissionBits.MOVE_MEMBERS,
    );
    useSpaceStore.setState({
      spaces: [{ id: 'space-1', name: 'Space', icon: null, banner: null, avatarColor: null, ownerId: '1', inviteCode: null, visibility: 'public', directoryListed: false, description: null, createdAt: 1, _instanceOrigin: '' }],
      currentSpaceId: 'space-1',
      categories: [{ id: 'cat-1', spaceId: 'space-1', name: 'Voice Cat', position: 0, createdAt: 1 }],
      channels: [
        { id: 'voice-1', spaceId: 'space-1', name: 'Lobby', type: 'voice', topic: null, position: 0, categoryId: 'cat-1', createdAt: 1 },
        { id: 'voice-2', spaceId: 'space-1', name: 'Stage', type: 'voice', topic: null, position: 1, categoryId: 'cat-1', createdAt: 1 },
      ] satisfies Channel[],
      channelToSpaceMap: new Map([['voice-1', 'space-1'], ['voice-2', 'space-1']]),
      spacePermissions: new Map([['space-1', perms]]),
      channelPermissions: new Map([['voice-1', perms], ['voice-2', perms]]),
    });

    render(
      <MemoryRouter initialEntries={['/channels/space-1/voice-1']}>
        <ChannelSidebar />
      </MemoryRouter>,
    );

    // Channel header button holds draggable, NOT the outer wrapper div
    const lobbyButton = screen.getByRole('button', { name: 'Lobby' });
    expect(lobbyButton).toHaveAttribute('draggable', 'true');
    expect(lobbyButton.parentElement).not.toHaveAttribute('draggable');

    const adaRow = screen.getByRole('button', { name: "View Ada's profile" }).closest('[draggable]') as HTMLElement;
    expect(adaRow).toHaveAttribute('draggable', 'true');

    const storeData = new Map<string, string>();
    const dt = {
      effectAllowed: 'none',
      dropEffect: 'none',
      types: [] as string[],
      setData: (type: string, val: string) => {
        storeData.set(type, val);
        if (!dt.types.includes(type)) dt.types.push(type);
      },
      getData: (type: string) => storeData.get(type) ?? '',
    };

    fireEvent.dragStart(adaRow, { dataTransfer: dt });
    expect(dt.effectAllowed).toBe('move');
    expect(JSON.parse(storeData.get('application/x-backspace-voice-user')!)).toEqual({
      type: 'voiceUser',
      userId: '1',
      fromChannelId: 'voice-1',
    });

    // While voiceUser drag is active, categorized channel header buttons also disable draggable
    expect(lobbyButton).toHaveAttribute('draggable', 'false');

    const stageDropZone = screen.getByRole('button', { name: 'Stage' }).parentElement as HTMLElement;
    fireEvent.dragOver(stageDropZone, { dataTransfer: dt });
    fireEvent.drop(stageDropZone, { dataTransfer: dt });

    expect(wsSpy).toHaveBeenCalledWith(
      { type: 'voice_move', userId: '1', targetChannelId: 'voice-2' },
      '',
    );

    // Also works purely from dataTransfer fallback if drag state was cleared
    wsSpy.mockClear();
    const fallbackDt = {
      effectAllowed: 'move',
      dropEffect: 'move',
      types: ['application/x-backspace-voice-user'],
      getData: (type: string) =>
        type === 'application/x-backspace-voice-user'
          ? JSON.stringify({ type: 'voiceUser', userId: '2', fromChannelId: 'voice-1' })
          : '',
    };
    fireEvent.dragOver(stageDropZone, { dataTransfer: fallbackDt });
    fireEvent.drop(stageDropZone, { dataTransfer: fallbackDt });

    expect(wsSpy).toHaveBeenCalledWith(
      { type: 'voice_move', userId: '2', targetChannelId: 'voice-2' },
      '',
    );
  });
});

describe('VoiceChannel music bot layout', () => {
  afterEach(() => {
    useMusicStore.setState({ byChannel: {} });
  });

  it('renders the music bot indicator below the channel header button so channel name and timer stay unobstructed', () => {
    useMusicStore.setState({
      byChannel: {
        'voice-1': {
          channelId: 'voice-1',
          botConnected: true,
          botName: 'DJ Bala',
          status: 'playing',
          volume: 80,
          loopMode: 'off',
          voteSkipThresholdPct: 50,
          listenerCount: 2,
          skipVotes: [],
          pauseVotes: [],
          stopVotes: [],
          playNextVotes: {},
          currentTrack: {
            id: 't1',
            url: 'https://youtu.be/samba',
            title: 'Samba Hit',
            artist: 'Banda',
            durationSec: 200,
            source: 'youtube',
            requestedByUserId: '1',
            requestedByName: 'Ada',
            addedAt: 1000,
          },
          queue: [],
          positionSec: 12,
          updatedAt: 2000,
        },
      },
    });

    render(
      <VoiceChannel
        channelId="voice-1"
        channelName="Sala Principal de Música"
        onClick={() => {}}
      />,
    );

    const channelButton = screen.getByRole('button', { name: /Sala Principal de Música/i });
    const badge = screen.getByTestId('voice-channel-music-badge');

    expect(badge).toBeInTheDocument();
    expect(badge).toHaveTextContent('DJ Bala');
    expect(badge).toHaveTextContent('Samba Hit');
    expect(channelButton.contains(badge)).toBe(false);
  });
});
