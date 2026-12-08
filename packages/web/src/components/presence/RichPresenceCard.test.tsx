import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Activity, User } from '@backspace/shared';

const mockWsSendAll = vi.hoisted(() => vi.fn());

vi.mock('../../hooks/useWebSocket', () => ({
  wsSend: vi.fn(),
  wsSendAll: (...args: unknown[]) => mockWsSendAll(...args),
}));

import { useAuthStore } from '../../stores/authStore';
import { useActivityStore } from '../../stores/activityStore';
import { useManualPresenceStore } from '../../stores/manualPresenceStore';
import * as lastfmClientCache from '../../utils/lastfmClientCache';
import { RichPresenceCard, useRichPresenceSync } from './RichPresenceCard';

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: 'user-1',
    username: 'alice',
    displayName: 'Alice',
    avatar: null,
    banner: null,
    accentColor: null,
    avatarColor: null,
    bio: null,
    status: 'online',
    customStatus: null,
    isAdmin: false,
    createdAt: 0,
    homeInstance: null,
    homeUserId: null,
    replicatedInstances: [],
    ...overrides,
  };
}

function SyncHarness() {
  useRichPresenceSync();
  return null;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-07T12:00:00Z'));
  mockWsSendAll.mockReset();
  useActivityStore.getState().reset();
  useManualPresenceStore.setState({
    detectedActivities: [],
    detectedActivity: null,
    manual: null,
    lastfmActivity: null,
    gameOrder: [],
    hiddenGameNames: [],
    gameAliases: {},
    manualBindings: [],
  });
  useAuthStore.setState({ user: null, myRowIds: new Map() });
});

afterEach(() => {
  cleanup();
  useActivityStore.getState().reset();
  useAuthStore.setState({ user: null, myRowIds: new Map() });
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('RichPresenceCard', () => {
  it('renders largeImage, smallImage badge, largeText/smallText, details, state, party size, and elapsed time', () => {
    const user = makeUser({ id: 'friend-1', username: 'bob' });
    const activity: Activity = {
      type: 'playing',
      name: 'Counter-Strike 2',
      details: 'Competitive Mirage',
      state: '9 : 7',
      party: { id: 'p-1', size: [2, 5] },
      timestamps: { start: Date.now() - 15 * 60 * 1000 },
      assets: {
        largeImage: 'https://cdn.example.com/mirage.png',
        largeText: 'de_mirage',
        smallImage: 'https://cdn.example.com/rank.png',
        smallText: 'Premier Rank',
      },
    };
    useActivityStore.getState().setUserActivities({ id: user.id }, '', [activity]);

    const { container } = render(<RichPresenceCard user={user} />);

    expect(screen.getByText('Counter-Strike 2')).toBeInTheDocument();
    expect(screen.getByText('Competitive Mirage')).toBeInTheDocument();
    expect(screen.getByText('9 : 7 · Party (2 of 5)')).toBeInTheDocument();
    expect(screen.getByText('15m elapsed')).toBeInTheDocument();

    const largeImg = screen.getByAltText('de_mirage');
    expect(largeImg).toHaveAttribute('src', 'https://cdn.example.com/mirage.png');
    expect(container.querySelector('[title="de_mirage"]')).not.toBeNull();

    const smallImg = screen.getByAltText('Premier Rank');
    expect(smallImg).toHaveAttribute('src', 'https://cdn.example.com/rank.png');
    expect(smallImg).toHaveAttribute('title', 'Premier Rank');

    // Broken largeImage falls back to SVG icon
    fireEvent.error(largeImg);
    expect(screen.queryByAltText('de_mirage')).not.toBeInTheDocument();
    expect(container.querySelector('svg')).not.toBeNull();
  });

  it('renders remaining time when timestamps.end is provided without timestamps.start', () => {
    const user = makeUser({ id: 'friend-2', username: 'carol' });
    const activity: Activity = {
      type: 'playing',
      name: 'Valorant',
      timestamps: { end: Date.now() + 5 * 60 * 1000 },
    };
    useActivityStore.getState().setUserActivities({ id: user.id }, '', [activity]);

    render(<RichPresenceCard user={user} />);
    expect(screen.getByText('Valorant')).toBeInTheDocument();
    expect(screen.getByText('5m left')).toBeInTheDocument();
  });

  it('falls back cleanly when only activity name is present', () => {
    const user = makeUser({ id: 'friend-3', username: 'dave' });
    useActivityStore.getState().setUserActivities({ id: user.id }, '', [{ type: 'playing', name: 'Factorio' }]);

    const { container } = render(<RichPresenceCard user={user} />);
    expect(screen.getByText('Factorio')).toBeInTheDocument();
    expect(container.querySelector('svg')).not.toBeNull();
    expect(screen.queryByText(/Party/)).not.toBeInTheDocument();
  });

  it('applies defense-in-depth stripping for self when showActivityDetails is false', () => {
    const selfUser = makeUser({ id: 'self-1', username: 'me', showActivityDetails: false });
    useAuthStore.setState({ user: selfUser });
    useActivityStore.setState({ showActivityDetails: false });
    useActivityStore.getState().setUserActivities({ id: selfUser.id }, '', [
      {
        type: 'playing',
        name: 'Counter-Strike 2',
        details: 'Competitive Mirage',
        state: '9 : 7',
        party: { size: [2, 5] },
        timestamps: { start: Date.now() - 60_000 },
        assets: {
          largeImage: 'https://cdn.example.com/mirage.png',
          largeText: 'de_mirage',
          smallImage: 'https://cdn.example.com/rank.png',
          smallText: 'Premier',
        },
      },
    ]);

    render(<RichPresenceCard user={selfUser} />);

    expect(screen.getByText('Counter-Strike 2')).toBeInTheDocument();
    expect(screen.getByAltText('Counter-Strike 2')).toHaveAttribute('src', 'https://cdn.example.com/mirage.png');
    expect(screen.queryByText('Competitive Mirage')).not.toBeInTheDocument();
    expect(screen.queryByText(/9 : 7/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Party/)).not.toBeInTheDocument();
    expect(screen.queryByAltText('Premier')).not.toBeInTheDocument();
    expect(screen.queryByText(/elapsed/)).not.toBeInTheDocument();
  });
});

describe('useRichPresenceSync & activityStore privacy stripping', () => {
  it('useRichPresenceSync strips extra details when showActivityDetails === false and sends [] when showActivity === false', () => {
    const selfUser = makeUser({ id: 'self-sync', username: 'me' });
    useAuthStore.setState({ user: selfUser });
    const origPushActivities = useActivityStore.getState().pushActivities;
    const pushSpy = vi.fn();
    useActivityStore.setState({
      showActivity: true,
      showActivityDetails: false,
      pushActivities: pushSpy,
    });
    useManualPresenceStore.setState({
      detectedActivities: [
        {
          type: 'playing',
          name: 'Counter-Strike 2',
          details: 'Competitive Mirage',
          state: '9 : 7',
          party: { size: [2, 5] },
          timestamps: { start: 1_700_000_000_000 },
          assets: {
            largeImage: '/api/uploads/game-icon-730.webp',
            largeText: 'Mirage',
            smallImage: 'https://cdn.example.com/rank.png',
            smallText: 'Global',
          },
        },
      ],
    });

    try {
      render(<SyncHarness />);

      expect(pushSpy).toHaveBeenCalledWith([
        {
          type: 'playing',
          name: 'Counter-Strike 2',
          assets: { largeImage: '/api/uploads/game-icon-730.webp' },
        },
      ]);

      pushSpy.mockClear();
      act(() => {
        useActivityStore.setState({ showActivity: false });
      });
      expect(pushSpy).toHaveBeenCalledWith([]);
    } finally {
      useActivityStore.setState({ pushActivities: origPushActivities });
    }
  });

  it('useActivityStore.setShowActivityDetails(false) immediately strips in-memory myActivities', () => {
    useActivityStore.setState({
      showActivityDetails: true,
      myActivities: [
        {
          type: 'playing',
          name: 'Counter-Strike 2',
          details: 'Competitive Mirage',
          state: '9 : 7',
          party: { size: [2, 5] },
          assets: {
            largeImage: '/api/uploads/game-icon-730.webp',
            smallImage: 'https://cdn.example.com/rank.png',
          },
        },
      ],
    });

    useActivityStore.getState().setShowActivityDetails(false);

    expect(useActivityStore.getState().showActivityDetails).toBe(false);
    expect(useActivityStore.getState().myActivities).toEqual([
      {
        type: 'playing',
        name: 'Counter-Strike 2',
        assets: { largeImage: '/api/uploads/game-icon-730.webp' },
      },
    ]);
  });

  it('calling setShowActivityDetails(false) during pushActivities 5s debounce sends stripped activities over wsSendAll', () => {
    const fullActivity: Activity = {
      type: 'playing',
      name: 'Counter-Strike 2',
      details: 'Competitive Mirage',
      state: '9 : 7',
      party: { id: 'p-1', size: [2, 5] },
      timestamps: { start: Date.now() - 60_000 },
      assets: {
        largeImage: '/api/uploads/game-icon-730.webp',
        largeText: 'Mirage',
        smallImage: 'https://cdn.example.com/rank.png',
        smallText: 'Global Elite',
      },
    };

    useActivityStore.getState().pushActivities([fullActivity]);
    expect(mockWsSendAll).not.toHaveBeenCalled();

    useActivityStore.getState().setShowActivityDetails(false);
    vi.advanceTimersByTime(5000);

    expect(mockWsSendAll).toHaveBeenCalledTimes(1);
    expect(mockWsSendAll).toHaveBeenCalledWith({
      type: 'activity_update',
      activities: [
        {
          type: 'playing',
          name: 'Counter-Strike 2',
          assets: { largeImage: '/api/uploads/game-icon-730.webp' },
        },
      ],
    });
  });

  it('continues polling Last.fm while document is hidden if lastfmActivity is active so stopping playback clears it', async () => {
    const selfUser = makeUser({
      id: 'self-lastfm',
      username: 'me',
      lastfmUsername: 'alice_lfm',
      lastfmShowNowPlaying: true,
    });
    useAuthStore.setState({ user: selfUser });

    const fetchSpy = vi
      .spyOn(lastfmClientCache, 'fetchLastFmNowPlayingCached')
      .mockResolvedValueOnce({
        linked: true,
        enabled: true,
        username: 'alice_lfm',
        profileUrl: 'https://www.last.fm/user/alice_lfm',
        isPlaying: true,
        track: {
          name: 'Nude',
          artist: 'Radiohead',
          album: 'In Rainbows',
          coverUrl: null,
          trackUrl: 'https://www.last.fm/music/Radiohead/_/Nude',
        },
      })
      .mockResolvedValueOnce({
        linked: true,
        enabled: true,
        username: 'alice_lfm',
        profileUrl: 'https://www.last.fm/user/alice_lfm',
        isPlaying: false,
        track: null,
      });

    const originalHidden = Object.getOwnPropertyDescriptor(document, 'hidden');
    try {
      render(<SyncHarness />);
      await act(async () => {
        await Promise.resolve();
      });

      expect(useManualPresenceStore.getState().lastfmActivity?.name).toBe('Nude');

      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });

      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(useManualPresenceStore.getState().lastfmActivity).toBeNull();

      // Once cleared, hidden window stops polling Last.fm
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    } finally {
      if (originalHidden) {
        Object.defineProperty(document, 'hidden', originalHidden);
      } else {
        delete (document as { hidden?: boolean }).hidden;
      }
    }
  });
});
