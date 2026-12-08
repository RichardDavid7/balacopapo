import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { PollSummary } from '@backspace/shared';

const mockGet = vi.fn();
const mockVote = vi.fn();
const mockClose = vi.fn();

vi.mock('./spaceStore', () => ({
  getApiForOrigin: vi.fn(() => ({
    polls: {
      get: mockGet,
      vote: mockVote,
      close: mockClose,
    },
  })),
}));

import { usePollStore, pollKey, resetPollStore } from './pollStore';

function makePoll(overrides: Partial<PollSummary> = {}): PollSummary {
  return {
    id: 'poll-1',
    channelId: 'ch-1',
    spaceId: 'sp-1',
    messageId: null,
    creatorId: 'user-1',
    creatorName: 'Alice',
    question: 'Favorite?',
    isAnonymous: false,
    hideResultsUntilClosed: false,
    resultsHidden: false,
    revision: 100,
    maxSelections: 3,
    closesAt: null,
    closedAt: null,
    isClosed: false,
    createdAt: 1000,
    totalVotes: 0,
    totalVoters: 0,
    myOptionIds: [],
    options: [
      { id: 'opt-a', label: 'A', position: 0, voteCount: 0, voters: [] },
      { id: 'opt-b', label: 'B', position: 1, voteCount: 0, voters: [] },
      { id: 'opt-c', label: 'C', position: 2, voteCount: 0, voters: [] },
    ],
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (val: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('pollStore', () => {
  beforeEach(() => {
    resetPollStore();
    mockGet.mockReset();
    mockVote.mockReset();
    mockClose.mockReset();
  });

  it('keys polls by origin and pollId without cross-origin collisions', () => {
    const pHome = makePoll({ id: 'same-id', question: 'Home' });
    const pRemote = makePoll({ id: 'same-id', question: 'Remote' });

    usePollStore.getState().applyServerUpdate(pHome, '');
    usePollStore.getState().applyServerUpdate(pRemote, 'https://remote.example');

    expect(usePollStore.getState().getPoll('same-id', '')?.question).toBe('Home');
    expect(usePollStore.getState().getPoll('same-id', 'https://remote.example')?.question).toBe('Remote');
    expect(usePollStore.getState().polls.has(pollKey('', 'same-id'))).toBe(true);
    expect(usePollStore.getState().polls.has(pollKey('https://remote.example', 'same-id'))).toBe(true);
  });

  it('coalesces rapid multi-option clicks via per-poll serialized vote queue without dropping votes', async () => {
    const initial = makePoll({ id: 'poll-multi', maxSelections: 3, revision: 10 });
    usePollStore.getState().applyServerUpdate(initial);

    const req1 = deferred<PollSummary>();
    const req2 = deferred<PollSummary>();

    mockVote
      .mockImplementationOnce(() => req1.promise)
      .mockImplementationOnce(() => req2.promise);

    // Rapid clicks A -> B -> C while req1 is still in flight
    const p1 = usePollStore.getState().toggleVoteOption('poll-multi', 'opt-a');
    const p2 = usePollStore.getState().toggleVoteOption('poll-multi', 'opt-b');
    const p3 = usePollStore.getState().toggleVoteOption('poll-multi', 'opt-c');

    // Optimistic state already has all 3 selected immediately
    const optimistic = usePollStore.getState().getPoll('poll-multi')!;
    expect(optimistic.myOptionIds).toEqual(['opt-a', 'opt-b', 'opt-c']);
    expect(optimistic.totalVotes).toBe(3);
    expect(optimistic.totalVoters).toBe(1);
    expect(usePollStore.getState().isPollVoting('poll-multi')).toBe(true);

    // Only 1 network call started so far (for ['opt-a'])
    expect(mockVote).toHaveBeenCalledTimes(1);
    expect(mockVote).toHaveBeenNthCalledWith(1, 'poll-multi', ['opt-a']);

    // Resolve first request with stale server state (only opt-a)
    req1.resolve(makePoll({
      id: 'poll-multi',
      revision: 11,
      totalVotes: 1,
      totalVoters: 1,
      myOptionIds: ['opt-a'],
    }));
    await Promise.resolve();
    await Promise.resolve();

    // Queue must have coalesced B and C into a single second request ['opt-a', 'opt-b', 'opt-c']
    expect(mockVote).toHaveBeenCalledTimes(2);
    expect(mockVote).toHaveBeenNthCalledWith(2, 'poll-multi', ['opt-a', 'opt-b', 'opt-c']);

    // Optimistic state was NOT overwritten by stale req1
    expect(usePollStore.getState().getPoll('poll-multi')?.myOptionIds).toEqual(['opt-a', 'opt-b', 'opt-c']);

    // Resolve second request with final server state
    req2.resolve(makePoll({
      id: 'poll-multi',
      revision: 12,
      totalVotes: 3,
      totalVoters: 1,
      myOptionIds: ['opt-a', 'opt-b', 'opt-c'],
      options: [
        { id: 'opt-a', label: 'A', position: 0, voteCount: 1, voters: [] },
        { id: 'opt-b', label: 'B', position: 1, voteCount: 1, voters: [] },
        { id: 'opt-c', label: 'C', position: 2, voteCount: 1, voters: [] },
      ],
    }));

    const results = await Promise.all([p1, p2, p3]);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(usePollStore.getState().isPollVoting('poll-multi')).toBe(false);
    expect(usePollStore.getState().getPoll('poll-multi')?.myOptionIds).toEqual(['opt-a', 'opt-b', 'opt-c']);
  });

  it('runs votes on different polls independently in parallel', async () => {
    usePollStore.getState().applyServerUpdate(makePoll({ id: 'poll-1', maxSelections: 1 }));
    usePollStore.getState().applyServerUpdate(makePoll({ id: 'poll-2', maxSelections: 1 }));

    const d1 = deferred<PollSummary>();
    const d2 = deferred<PollSummary>();
    mockVote.mockImplementation((id: string) => (id === 'poll-1' ? d1.promise : d2.promise));

    const t1 = usePollStore.getState().toggleVoteOption('poll-1', 'opt-a');
    const t2 = usePollStore.getState().toggleVoteOption('poll-2', 'opt-b');

    expect(mockVote).toHaveBeenCalledTimes(2);
    expect(usePollStore.getState().isPollVoting('poll-1')).toBe(true);
    expect(usePollStore.getState().isPollVoting('poll-2')).toBe(true);

    // Poll 2 finishes before Poll 1
    d2.resolve(makePoll({ id: 'poll-2', myOptionIds: ['opt-b'], totalVotes: 1, totalVoters: 1 }));
    expect(await t2).toEqual({ ok: true });
    expect(usePollStore.getState().isPollVoting('poll-2')).toBe(false);
    expect(usePollStore.getState().isPollVoting('poll-1')).toBe(true);

    d1.resolve(makePoll({ id: 'poll-1', myOptionIds: ['opt-a'], totalVotes: 1, totalVoters: 1 }));
    expect(await t1).toEqual({ ok: true });
    expect(usePollStore.getState().isPollVoting('poll-1')).toBe(false);
  });

  it('preserves myOptionIds on WS updates, guards against stale revisions and active queues, and tracks myVotesKnown', async () => {
    // Update without myOptionIds does NOT mark myVotesKnown
    const withoutMine = makePoll({ id: 'poll-ws', revision: 20 });
    delete withoutMine.myOptionIds;
    usePollStore.getState().applyServerUpdate(withoutMine);
    expect(usePollStore.getState().hasKnownMyVotes('poll-ws')).toBe(false);

    // Update WITH myOptionIds marks myVotesKnown
    usePollStore.getState().applyServerUpdate(makePoll({ id: 'poll-ws', revision: 21, myOptionIds: ['opt-a'] }));
    expect(usePollStore.getState().hasKnownMyVotes('poll-ws')).toBe(true);
    expect(usePollStore.getState().getPoll('poll-ws')?.myOptionIds).toEqual(['opt-a']);

    // Stale revision (< 21) is ignored
    usePollStore.getState().applyServerUpdate(makePoll({ id: 'poll-ws', revision: 19, myOptionIds: [] }));
    expect(usePollStore.getState().getPoll('poll-ws')?.myOptionIds).toEqual(['opt-a']);

    // WS update during active local vote queue is ignored
    const dVote = deferred<PollSummary>();
    mockVote.mockReturnValueOnce(dVote.promise);
    const votePromise = usePollStore.getState().toggleVoteOption('poll-ws', 'opt-b');
    usePollStore.getState().applyServerUpdate(makePoll({ id: 'poll-ws', revision: 99, myOptionIds: ['opt-a'] }));
    expect(usePollStore.getState().getPoll('poll-ws')?.myOptionIds).toEqual(['opt-a', 'opt-b']);

    dVote.resolve(makePoll({ id: 'poll-ws', revision: 100, myOptionIds: ['opt-a', 'opt-b'] }));
    await votePromise;
    expect(usePollStore.getState().getPoll('poll-ws')?.revision).toBe(100);
  });

  it('ignores stale fetchPoll responses started before a local vote mutation', async () => {
    usePollStore.getState().applyServerUpdate(makePoll({ id: 'poll-race', revision: 5, myOptionIds: [] }));

    const dFetch = deferred<PollSummary>();
    const dVote = deferred<PollSummary>();
    mockGet.mockReturnValueOnce(dFetch.promise);
    mockVote.mockReturnValueOnce(dVote.promise);

    const fetchPromise = usePollStore.getState().fetchPoll('poll-race');
    const votePromise = usePollStore.getState().toggleVoteOption('poll-race', 'opt-a');

    // Stale fetch returns empty myOptionIds — must be ignored!
    dFetch.resolve(makePoll({ id: 'poll-race', revision: 5, myOptionIds: [] }));
    await fetchPromise;
    expect(usePollStore.getState().getPoll('poll-race')?.myOptionIds).toEqual(['opt-a']);

    dVote.resolve(makePoll({ id: 'poll-race', revision: 6, myOptionIds: ['opt-a'], totalVotes: 1, totalVoters: 1 }));
    await votePromise;
    expect(usePollStore.getState().getPoll('poll-race')?.myOptionIds).toEqual(['opt-a']);
  });

  it('handles blind poll optimistic updates and re-syncs via fetchPoll on vote error', async () => {
    usePollStore.getState().applyServerUpdate(makePoll({
      id: 'poll-blind',
      hideResultsUntilClosed: true,
      resultsHidden: true,
      totalVotes: 0,
      totalVoters: 1,
      myOptionIds: [],
    }));

    mockVote.mockRejectedValueOnce(new Error('network fail'));
    mockGet.mockResolvedValueOnce(makePoll({
      id: 'poll-blind',
      hideResultsUntilClosed: true,
      resultsHidden: true,
      totalVotes: 0,
      totalVoters: 1,
      myOptionIds: [],
    }));

    const res = await usePollStore.getState().toggleVoteOption('poll-blind', 'opt-a');
    expect(res).toEqual({ ok: false, reason: 'failed' });
    expect(mockGet).toHaveBeenCalledWith('poll-blind');
  });

  it('enforces maxSelections in toggleVoteOption', async () => {
    usePollStore.getState().applyServerUpdate(makePoll({
      id: 'poll-cap',
      maxSelections: 2,
      myOptionIds: ['opt-a', 'opt-b'],
    }));

    const res = await usePollStore.getState().toggleVoteOption('poll-cap', 'opt-c');
    expect(res).toEqual({ ok: false, reason: 'max_reached', maxSelections: 2 });
    expect(mockVote).not.toHaveBeenCalled();
  });
});
