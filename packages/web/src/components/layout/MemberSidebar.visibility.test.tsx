import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import type { Channel, MemberWithUser, Role, User } from '@backspace/shared';

vi.mock('../../audio/AudioManager', () => ({
  AudioManager: {
    getInstance: vi.fn().mockReturnValue({ setOutputDevice: vi.fn(), setVolume: vi.fn() }),
  },
}));

import { filterMembersForActiveChannel } from '../../utils/channelMemberVisibility';
import { MemberSidebar } from './MemberSidebar';
import { MobileMembersScreen } from './MobileMembersScreen';
import { useSpaceStore, type TaggedSpace } from '../../stores/spaceStore';
import { useChatStore } from '../../stores/chatStore';
import { useVoiceStore } from '../../stores/voiceStore';
import { useUIStore } from '../../stores/uiStore';

const SPACE_ID = 'space-1';

const SPACE: TaggedSpace = {
  id: SPACE_ID,
  name: 'Test Group',
  icon: null,
  banner: null,
  avatarColor: 'lavender',
  ownerId: 'u-owner',
  inviteCode: null,
  visibility: 'public',
  directoryListed: false,
  description: '',
  createdAt: 1,
  _instanceOrigin: '',
};

const MOD_ROLE: Role = {
  id: 'r-mod',
  spaceId: SPACE_ID,
  name: 'Moderators',
  color: '#c4b5fd',
  position: 2,
  createdAt: 1,
};

function makeUser(id: string, name: string, status: User['status'] = 'online'): User {
  return {
    id,
    username: name.toLowerCase(),
    displayName: name,
    avatar: null,
    banner: null,
    accentColor: null,
    avatarColor: null,
    bio: null,
    status,
    customStatus: null,
    isAdmin: false,
    createdAt: 1,
    homeInstance: null,
    homeUserId: null,
    replicatedInstances: [],
  };
}

function makeMember(u: User, roles: Role[] = []): MemberWithUser {
  return { spaceId: SPACE_ID, userId: u.id, nickname: null, joinedAt: 1, user: u, roles };
}

function makeChannel(overrides: Partial<Channel> & { id: string; name: string }): Channel {
  return {
    spaceId: SPACE_ID,
    type: 'text',
    topic: null,
    position: 0,
    categoryId: null,
    createdAt: 1,
    ...overrides,
  };
}

const OWNER = makeMember(makeUser('u-owner', 'Alice'));
const MOD = makeMember(makeUser('u-mod', 'Bruno'), [MOD_ROLE]);
const REGULAR = makeMember(makeUser('u-reg', 'Carla'));

const PUBLIC_CHANNEL = makeChannel({
  id: 'ch-public',
  name: 'general',
  visibleMemberIds: null,
  everyoneCanView: true,
});

const PRIVATE_CHANNEL = makeChannel({
  id: 'ch-private',
  name: 'staff',
  visibleMemberIds: ['u-owner', 'u-mod'],
  everyoneCanView: false,
});

const PRIVATE_VOICE = makeChannel({
  id: 'ch-voice-private',
  name: 'staff-voice',
  type: 'voice',
  visibleMemberIds: ['u-owner'],
  everyoneCanView: false,
});

beforeEach(() => {
  useSpaceStore.setState({
    spaces: [SPACE],
    currentSpaceId: SPACE_ID,
    loadingSpaceId: null,
    channels: [PUBLIC_CHANNEL, PRIVATE_CHANNEL, PRIVATE_VOICE],
    members: [OWNER, MOD, REGULAR],
  });
  useChatStore.setState({ currentChannelId: PUBLIC_CHANNEL.id });
  useVoiceStore.setState({ currentVoiceChannelId: null });
  useUIStore.setState({
    isMobile: false,
    memberListOpen: true,
  });
});

describe('filterMembersForActiveChannel', () => {
  it('returns all members when channel is undefined or visibleMemberIds is null', () => {
    expect(filterMembersForActiveChannel([OWNER, MOD, REGULAR], undefined, 'u-owner')).toHaveLength(3);
    expect(filterMembersForActiveChannel([OWNER, MOD, REGULAR], PUBLIC_CHANNEL, 'u-owner')).toHaveLength(3);
  });

  it('filters out members without VIEW_CHANNEL on a private channel', () => {
    const filtered = filterMembersForActiveChannel([OWNER, MOD, REGULAR], PRIVATE_CHANNEL, 'u-owner');
    expect(filtered.map((m) => m.userId)).toEqual(['u-owner', 'u-mod']);
  });

  it('retains roleless members when everyoneCanView is true', () => {
    const partialPublic = makeChannel({
      id: 'ch-partial',
      name: 'open',
      visibleMemberIds: ['u-owner'],
      everyoneCanView: true,
    });
    const filtered = filterMembersForActiveChannel([OWNER, MOD, REGULAR], partialPublic, 'u-owner');
    expect(filtered.map((m) => m.userId)).toEqual(['u-owner', 'u-reg']);
  });
});

describe('MemberSidebar: channel-sensitive visibility', () => {
  it('shows all members on a public channel and hides unauthorized members on a private channel', () => {
    const { rerender } = render(<MemoryRouter><MemberSidebar /></MemoryRouter>);
    expect(screen.getByText('Alice')).toBeInTheDocument();
    expect(screen.getByText('Bruno')).toBeInTheDocument();
    expect(screen.getByText('Carla')).toBeInTheDocument();

    act(() => {
      useChatStore.setState({ currentChannelId: PRIVATE_CHANNEL.id });
    });
    rerender(<MemoryRouter><MemberSidebar /></MemoryRouter>);
    expect(screen.getByText('Alice')).toBeInTheDocument();
    expect(screen.getByText('Bruno')).toBeInTheDocument();
    expect(screen.queryByText('Carla')).not.toBeInTheDocument();
  });

  it('falls back to the active voice channel when no text channel is selected', () => {
    useChatStore.setState({ currentChannelId: null });
    useVoiceStore.setState({ currentVoiceChannelId: PRIVATE_VOICE.id });

    render(<MemoryRouter><MemberSidebar /></MemoryRouter>);
    expect(screen.getByText('Alice')).toBeInTheDocument();
    expect(screen.queryByText('Bruno')).not.toBeInTheDocument();
    expect(screen.queryByText('Carla')).not.toBeInTheDocument();
  });
});

describe('MobileMembersScreen: channel-sensitive visibility', () => {
  it('filters members for the active channel on mobile', () => {
    useChatStore.setState({ currentChannelId: PRIVATE_CHANNEL.id });
    render(<MemoryRouter><MobileMembersScreen /></MemoryRouter>);
    expect(screen.getByText('Alice')).toBeInTheDocument();
    expect(screen.getByText('Bruno')).toBeInTheDocument();
    expect(screen.queryByText('Carla')).not.toBeInTheDocument();
  });
});
