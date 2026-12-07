import { describe, it, expect, vi, beforeEach } from 'vitest';

// Stub AudioManager to avoid an AudioWorkletNode reference error in jsdom.
// Reached transitively via spaceStore -> chatStore -> useWebSocket -> voiceStore.
vi.mock('../../audio/AudioManager', () => ({
  AudioManager: {
    getInstance: vi.fn().mockReturnValue({
      setOutputDevice: vi.fn(),
      setVolume: vi.fn(),
    }),
  },
}));

import { buildVoiceModMenuItems } from './voiceMenuItems';
import { useSpaceStore } from '../../stores/spaceStore';
import { useAuthStore } from '../../stores/authStore';
import { PermissionBits, permissionsToString } from '../../utils/permissions';

const bits = (...b: bigint[]) => permissionsToString(b.reduce((acc, x) => acc | x, 0n));

const ALL_MOD = [
  PermissionBits.MUTE_MEMBERS,
  PermissionBits.DEAFEN_MEMBERS,
  PermissionBits.MOVE_MEMBERS,
  PermissionBits.DISCONNECT_MEMBERS,
];

function seed(spacePerms: string, channelPerms: string): void {
  useSpaceStore.setState({
    channels: [
      { id: 'voice-1', spaceId: 'space-1', name: 'lobby', type: 'voice', topic: null, position: 0, categoryId: null, createdAt: 1 },
      { id: 'voice-2', spaceId: 'space-1', name: 'stage', type: 'voice', topic: null, position: 1, categoryId: null, createdAt: 1 },
    ],
    channelToSpaceMap: new Map([['voice-1', 'space-1'], ['voice-2', 'space-1']]),
    spacePermissions: new Map([['space-1', spacePerms]]),
    channelPermissions: new Map([['voice-1', channelPerms]]),
  });
}

const keys = () => buildVoiceModMenuItems('target-user', 'voice-1').map((i) => i.key);

beforeEach(() => {
  useSpaceStore.setState({ channelPermissions: new Map(), spacePermissions: new Map() });
});

// The server checks each moderation bit against the voice channel the target
// is in, overrides included (ws/events.ts), so the menu must read that
// channel's permissions rather than the space's.
describe('buildVoiceModMenuItems permission scope', () => {
  it('offers every action a channel override grants, with none granted space-wide', () => {
    seed(bits(PermissionBits.VIEW_CHANNEL), bits(PermissionBits.VIEW_CHANNEL, ...ALL_MOD));
    expect(keys()).toEqual(expect.arrayContaining(['space-mute', 'space-deafen', 'disconnect', 'move-to']));
  });

  it('offers nothing when a channel override denies what the space grants', () => {
    seed(bits(PermissionBits.VIEW_CHANNEL, ...ALL_MOD), bits(PermissionBits.VIEW_CHANNEL));
    expect(keys()).toEqual([]);
  });

  it('offers only the granted subset', () => {
    seed(bits(PermissionBits.VIEW_CHANNEL), bits(PermissionBits.VIEW_CHANNEL, PermissionBits.MUTE_MEMBERS));
    expect(keys()).toEqual(['space-mute']);
  });
});

describe('buildVoiceModMenuItems self actions', () => {
  it('offers view-profile, space-mute, space-deafen, and move-to on self when permitted, while hiding disconnect', () => {
    seed(bits(PermissionBits.VIEW_CHANNEL), bits(PermissionBits.VIEW_CHANNEL, ...ALL_MOD));
    useAuthStore.setState({
      user: {
        id: 'me', username: 'me', displayName: null, avatar: null, banner: null, accentColor: null, avatarColor: null,
        bio: null, status: 'online', customStatus: null, isAdmin: false, createdAt: 1,
        homeInstance: null, homeUserId: null, replicatedInstances: [],
      },
      myRowIds: new Map(),
    });

    const onViewProfile = vi.fn();
    const items = buildVoiceModMenuItems('me', 'voice-1', { onViewProfile });
    expect(items.map((i) => i.key)).toEqual(
      expect.arrayContaining(['view-profile', 'space-mute', 'space-deafen', 'move-to']),
    );
    expect(items.map((i) => i.key)).not.toContain('disconnect');
  });

  it('hides disconnect on self even when DISCONNECT_MEMBERS is the only moderation bit', () => {
    seed(bits(PermissionBits.VIEW_CHANNEL), bits(PermissionBits.VIEW_CHANNEL, PermissionBits.DISCONNECT_MEMBERS));
    const onViewProfile = vi.fn();

    expect(buildVoiceModMenuItems('target-user', 'voice-1', { isSelf: true })).toEqual([]);
    expect(buildVoiceModMenuItems('target-user', 'voice-1', { isSelf: true, onViewProfile }).map((i) => i.key)).toEqual(['view-profile']);
  });
});

// #299: the server refuses voice moderation of a member ranked at or above the
// actor (permissions.md, "Role hierarchy"), so the menu does not offer it.
describe('buildVoiceModMenuItems role hierarchy', () => {
  function role(id: string, position: number) {
    return { id, spaceId: 'space-1', name: id, color: '#c4b5fd', position, createdAt: 1 };
  }
  function user(id: string) {
    return {
      id, username: id, displayName: null, avatar: null, banner: null, accentColor: null, avatarColor: null,
      bio: null, status: 'online' as const, customStatus: null, isAdmin: false, createdAt: 1,
      homeInstance: null, homeUserId: null, replicatedInstances: [],
    };
  }
  function member(id: string, roles: ReturnType<typeof role>[]) {
    return { spaceId: 'space-1', userId: id, nickname: null, joinedAt: 1, user: user(id), roles };
  }

  beforeEach(() => {
    seed(bits(PermissionBits.VIEW_CHANNEL), bits(PermissionBits.VIEW_CHANNEL, ...ALL_MOD));
    useAuthStore.setState({ user: user('me') });
    useSpaceStore.setState({
      currentSpaceId: 'space-1',
      spaces: [{
        id: 'space-1', name: 'Space', icon: null, banner: null, avatarColor: null, ownerId: 'owner',
        inviteCode: null, visibility: 'public', directoryListed: false, description: null, createdAt: 1, _instanceOrigin: '',
      }],
      members: [
        member('me', [role('r-helper', 2)]),
        member('senior', [role('r-mod', 3)]),
        member('peer', [role('r-helper', 2)]),
        member('junior', [role('r-member', 1)]),
        member('owner', []),
      ],
    });
  });

  const keysFor = (target: string) => buildVoiceModMenuItems(target, 'voice-1').map((i) => i.key);

  it('offers nothing against a member ranked above or level with the viewer, or the owner', () => {
    expect(keysFor('senior')).toEqual([]);
    expect(keysFor('peer')).toEqual([]);
    expect(keysFor('owner')).toEqual([]);
  });

  it('offers the actions against a member ranked below the viewer', () => {
    expect(keysFor('junior')).toEqual(expect.arrayContaining(['space-mute', 'space-deafen', 'disconnect', 'move-to']));
  });

  it('offers everything to the space owner', () => {
    useAuthStore.setState({ user: user('owner') });
    expect(keysFor('senior')).toEqual(expect.arrayContaining(['space-mute', 'disconnect']));
  });

  it('leaves the decision to the server on an instance from before the hierarchy (every role at 0)', () => {
    useSpaceStore.setState({
      roles: [],
      members: [member('me', [role('r-helper', 0)]), member('senior', [role('r-mod', 0)]), member('owner', [])],
    });
    expect(keysFor('senior')).toEqual(expect.arrayContaining(['space-mute', 'space-deafen', 'disconnect', 'move-to']));
  });
});

describe('buildVoiceModMenuItems move-to channel ordering', () => {
  const voiceChannel = (
    id: string,
    name: string,
    position: number,
    categoryId: string | null = null,
    spaceId = 'space-1',
    createdAt = 1,
  ) => ({
    id,
    spaceId,
    name,
    type: 'voice' as const,
    topic: null,
    position,
    categoryId,
    createdAt,
  });

  const textChannel = (
    id: string,
    name: string,
    position: number,
    categoryId: string | null = null,
    spaceId = 'space-1',
  ) => ({
    id,
    spaceId,
    name,
    type: 'text' as const,
    topic: null,
    position,
    categoryId,
    createdAt: 1,
  });

  const category = (
    id: string,
    name: string,
    position: number,
    spaceId = 'space-1',
    createdAt = 1,
  ) => ({
    id,
    spaceId,
    name,
    position,
    createdAt,
  });

  const moveToChildren = (currentChannelId: string) => {
    const moveItem = buildVoiceModMenuItems('target-user', currentChannelId).find((i) => i.key === 'move-to');
    expect(moveItem).toBeDefined();
    expect(moveItem?.type).toBe('submenu');
    return moveItem?.type === 'submenu' ? moveItem.children : [];
  };

  beforeEach(() => {
    const movePerms = bits(PermissionBits.VIEW_CHANNEL, PermissionBits.MOVE_MEMBERS);
    useSpaceStore.setState({
      currentSpaceId: null,
      spaces: [],
      members: [],
      roles: [],
      categories: [],
      channels: [],
      channelToSpaceMap: new Map(),
      spacePermissions: new Map([['space-1', movePerms]]),
      channelPermissions: new Map([
        ['voice-cur', movePerms],
        ['voice-a0', movePerms],
      ]),
    });
  });

  it('orders destination channels by uncategorized then category position, excluding current, text, and other-space channels', () => {
    // Store channels sorted flat by per-category position (interleaving cat-b pos 0, cat-a pos 0, uncat pos 0...)
    // and categories in unsorted array order (cat-b pos 1 before cat-a pos 0).
    const channels = [
      voiceChannel('voice-b0', 'Beta 0', 0, 'cat-b'),
      voiceChannel('voice-a0', 'Alpha 0 (current)', 0, 'cat-a'),
      voiceChannel('voice-u0', 'Uncat 0', 0, null),
      voiceChannel('voice-other-space', 'Other Space Voice', 0, 'cat-other', 'space-2'),
      textChannel('text-a0', 'Text Ignore', 0, 'cat-a'),
      voiceChannel('voice-b1', 'Beta 1', 1, 'cat-b'),
      voiceChannel('voice-a1', 'Alpha 1', 1, 'cat-a'),
      voiceChannel('voice-u1', 'Uncat 1', 1, null),
      voiceChannel('voice-a2', 'Alpha 2', 2, 'cat-a'),
    ];
    const categories = [
      category('cat-b', 'Category B', 1),
      category('cat-other', 'Other Space Cat', 0, 'space-2'),
      category('cat-a', 'Category A', 0),
    ];

    useSpaceStore.setState({
      channels,
      categories,
      channelToSpaceMap: new Map(channels.map((ch) => [ch.id, ch.spaceId])),
    });

    const destinations = moveToChildren('voice-a0').map((c) => ({ key: c.key, label: c.label }));
    expect(destinations).toEqual([
      { key: 'voice-u0', label: 'Uncat 0' },
      { key: 'voice-u1', label: 'Uncat 1' },
      { key: 'voice-a1', label: 'Alpha 1' },
      { key: 'voice-a2', label: 'Alpha 2' },
      { key: 'voice-b0', label: 'Beta 0' },
      { key: 'voice-b1', label: 'Beta 1' },
    ]);
  });

  it('breaks ties deterministically by position, createdAt, then id and falls back when categories are empty or unknown', () => {
    // Case A: empty categories array -> all channels treated as uncategorized with deterministic tie-breaking
    const emptyCatChannels = [
      voiceChannel('voice-cur', 'Current', 99, null, 'space-1', 1),
      voiceChannel('ch-id-b', 'Tie ID B', 1, 'cat-1', 'space-1', 100),
      voiceChannel('ch-id-a', 'Tie ID A', 1, 'cat-2', 'space-1', 100),
      voiceChannel('ch-earlier', 'Earlier Created', 1, null, 'space-1', 50),
      voiceChannel('ch-pos-0', 'Pos 0', 0, 'cat-2', 'space-1', 200),
    ];
    useSpaceStore.setState({
      channels: emptyCatChannels,
      categories: [],
      channelToSpaceMap: new Map(emptyCatChannels.map((ch) => [ch.id, ch.spaceId])),
    });

    expect(moveToChildren('voice-cur').map((c) => c.key)).toEqual([
      'ch-pos-0',
      'ch-earlier',
      'ch-id-a',
      'ch-id-b',
    ]);

    // Case B: unknown categoryId treated as uncategorized + tie-breaking on categories (position -> createdAt -> id)
    const categoriesWithTies = [
      category('cat-id-b', 'Cat Tie B', 0, 'space-1', 100),
      category('cat-id-a', 'Cat Tie A', 0, 'space-1', 100),
      category('cat-earlier', 'Cat Earlier', 0, 'space-1', 50),
    ];
    const channelsWithUnknownCat = [
      voiceChannel('voice-cur', 'Current', 99, null, 'space-1', 1),
      voiceChannel('ch-cat-b', 'In Cat B', 0, 'cat-id-b', 'space-1', 1),
      voiceChannel('ch-cat-a', 'In Cat A', 0, 'cat-id-a', 'space-1', 1),
      voiceChannel('ch-cat-earlier', 'In Cat Earlier', 0, 'cat-earlier', 'space-1', 1),
      voiceChannel('ch-unknown-cat', 'Orphaned Cat', 1, 'cat-missing', 'space-1', 1),
      voiceChannel('ch-uncat-0', 'Uncat 0', 0, null, 'space-1', 1),
    ];
    useSpaceStore.setState({
      channels: channelsWithUnknownCat,
      categories: categoriesWithTies,
      channelToSpaceMap: new Map(channelsWithUnknownCat.map((ch) => [ch.id, ch.spaceId])),
    });

    expect(moveToChildren('voice-cur').map((c) => c.key)).toEqual([
      'ch-uncat-0',
      'ch-unknown-cat',
      'ch-cat-earlier',
      'ch-cat-a',
      'ch-cat-b',
    ]);
  });
});
