import { create } from 'zustand';
import type { PollSummary } from '@backspace/shared';
import { getApiForOrigin } from './spaceStore';

export function pollKey(origin: string | null | undefined, pollId: string): string {
  return `${origin || ''}:${pollId}`;
}

export interface ToggleVoteResult {
  ok: boolean;
  reason?: 'closed' | 'max_reached' | 'not_found' | 'failed';
  maxSelections?: number;
}

interface PollState {
  polls: Map<string, PollSummary>;
  loading: Set<string>;
  voting: Set<string>;
  myVotesKnown: Set<string>;
  getPoll: (pollId: string, origin?: string | null) => PollSummary | undefined;
  hasKnownMyVotes: (pollId: string, origin?: string | null) => boolean;
  isPollVoting: (pollId: string, origin?: string | null) => boolean;
  fetchPoll: (pollId: string, origin?: string | null) => Promise<PollSummary | null>;
  vote: (pollId: string, optionIds: string[], origin?: string | null) => Promise<PollSummary | null>;
  toggleVoteOption: (
    pollId: string,
    optionId: string,
    origin?: string | null,
  ) => Promise<ToggleVoteResult>;
  closePoll: (pollId: string, origin?: string | null) => Promise<PollSummary | null>;
  applyServerUpdate: (poll: PollSummary, origin?: string | null) => void;
}

interface VoteQueueEntry {
  desiredOptionIds: string[];
  dirty: boolean;
  running: boolean;
  waiters: Array<(ok: boolean) => void>;
}

const inFlightPolls = new Map<string, Promise<PollSummary | null>>();
const mutationSeqByKey = new Map<string, number>();
const voteQueueByKey = new Map<string, VoteQueueEntry>();

function bumpMutationSeq(key: string): number {
  const next = (mutationSeqByKey.get(key) ?? 0) + 1;
  mutationSeqByKey.set(key, next);
  return next;
}

function applyOptimisticVote(poll: PollSummary, nextOptionIds: string[]): PollSummary {
  const prevSet = new Set(poll.myOptionIds ?? []);
  const nextSet = new Set(nextOptionIds);

  const hadVote = prevSet.size > 0;
  const hasVote = nextSet.size > 0;
  const voterDelta = !hadVote && hasVote ? 1 : hadVote && !hasVote ? -1 : 0;
  const nextTotalVoters = Math.max(0, poll.totalVoters + voterDelta);

  if (poll.resultsHidden) {
    return {
      ...poll,
      myOptionIds: nextOptionIds,
      totalVoters: nextTotalVoters,
    };
  }

  const voteDelta = nextSet.size - prevSet.size;
  return {
    ...poll,
    myOptionIds: nextOptionIds,
    totalVoters: nextTotalVoters,
    totalVotes: Math.max(0, poll.totalVotes + voteDelta),
    options: poll.options.map((opt) => {
      const wasSelected = prevSet.has(opt.id);
      const isSelected = nextSet.has(opt.id);
      if (wasSelected === isSelected) return opt;
      return {
        ...opt,
        voteCount: Math.max(0, opt.voteCount + (isSelected ? 1 : -1)),
      };
    }),
  };
}

export function resetPollStore(): void {
  inFlightPolls.clear();
  mutationSeqByKey.clear();
  voteQueueByKey.clear();
  usePollStore.setState({
    polls: new Map(),
    loading: new Set(),
    voting: new Set(),
    myVotesKnown: new Set(),
  });
}

export const usePollStore = create<PollState>((set, get) => ({
  polls: new Map(),
  loading: new Set(),
  voting: new Set(),
  myVotesKnown: new Set(),

  getPoll: (pollId, origin = '') => {
    return get().polls.get(pollKey(origin, pollId));
  },

  hasKnownMyVotes: (pollId, origin = '') => {
    return get().myVotesKnown.has(pollKey(origin, pollId));
  },

  isPollVoting: (pollId, origin = '') => {
    return get().voting.has(pollKey(origin, pollId));
  },

  fetchPoll: async (pollId, origin = '') => {
    const key = pollKey(origin, pollId);
    const existing = inFlightPolls.get(key);
    if (existing) return existing;

    const startSeq = mutationSeqByKey.get(key) ?? 0;

    set((s) => {
      const next = new Set(s.loading);
      next.add(key);
      return { loading: next };
    });

    const promise = (async (): Promise<PollSummary | null> => {
      try {
        const client = getApiForOrigin(origin ?? '');
        const poll = await client.polls.get(pollId);

        // Ignore stale fetch responses if a local vote mutation started while in flight
        if ((mutationSeqByKey.get(key) ?? 0) !== startSeq || voteQueueByKey.has(key)) {
          set((s) => {
            const nextLoading = new Set(s.loading);
            nextLoading.delete(key);
            return { loading: nextLoading };
          });
          return get().polls.get(key) ?? null;
        }

        set((s) => {
          const nextPolls = new Map(s.polls);
          nextPolls.set(key, poll);
          const nextLoading = new Set(s.loading);
          nextLoading.delete(key);
          const nextKnown = new Set(s.myVotesKnown);
          if (Array.isArray(poll.myOptionIds)) {
            nextKnown.add(key);
          }
          return { polls: nextPolls, loading: nextLoading, myVotesKnown: nextKnown };
        });
        return poll;
      } catch {
        set((s) => {
          const nextLoading = new Set(s.loading);
          nextLoading.delete(key);
          return { loading: nextLoading };
        });
        return get().polls.get(key) ?? null;
      } finally {
        inFlightPolls.delete(key);
      }
    })();

    inFlightPolls.set(key, promise);
    return promise;
  },

  vote: async (pollId, optionIds, origin = '') => {
    const key = pollKey(origin, pollId);
    bumpMutationSeq(key);
    const client = getApiForOrigin(origin ?? '');
    const updated = await client.polls.vote(pollId, optionIds);
    set((s) => {
      const nextPolls = new Map(s.polls);
      nextPolls.set(key, updated);
      const nextKnown = new Set(s.myVotesKnown);
      if (Array.isArray(updated.myOptionIds)) {
        nextKnown.add(key);
      }
      return { polls: nextPolls, myVotesKnown: nextKnown };
    });
    return updated;
  },

  toggleVoteOption: (pollId, optionId, origin = '') => {
    const key = pollKey(origin, pollId);
    const poll = get().polls.get(key);
    if (!poll) {
      return Promise.resolve({ ok: false, reason: 'not_found' });
    }
    if (poll.isClosed) {
      return Promise.resolve({ ok: false, reason: 'closed' });
    }

    const nextSet = new Set(poll.myOptionIds ?? []);
    if (nextSet.has(optionId)) {
      nextSet.delete(optionId);
    } else if (poll.maxSelections === 1) {
      nextSet.clear();
      nextSet.add(optionId);
    } else {
      if (poll.maxSelections > 0 && nextSet.size >= poll.maxSelections) {
        return Promise.resolve({
          ok: false,
          reason: 'max_reached',
          maxSelections: poll.maxSelections,
        });
      }
      nextSet.add(optionId);
    }

    const nextOptionIds = Array.from(nextSet);
    bumpMutationSeq(key);

    // Apply optimistic update immediately
    set((s) => {
      const latest = s.polls.get(key);
      if (!latest) return s;
      const nextPolls = new Map(s.polls);
      nextPolls.set(key, applyOptimisticVote(latest, nextOptionIds));
      const nextVoting = new Set(s.voting);
      nextVoting.add(key);
      const nextKnown = new Set(s.myVotesKnown);
      nextKnown.add(key);
      return { polls: nextPolls, voting: nextVoting, myVotesKnown: nextKnown };
    });

    return new Promise<ToggleVoteResult>((resolve) => {
      let entry = voteQueueByKey.get(key);
      if (!entry) {
        entry = {
          desiredOptionIds: nextOptionIds,
          dirty: true,
          running: false,
          waiters: [],
        };
        voteQueueByKey.set(key, entry);
      } else {
        entry.desiredOptionIds = nextOptionIds;
        entry.dirty = true;
      }
      entry.waiters.push((ok) => {
        resolve(ok ? { ok: true } : { ok: false, reason: 'failed' });
      });

      if (entry.running) return;
      entry.running = true;

      const drain = async () => {
        const client = getApiForOrigin(origin ?? '');
        let lastServerPoll: PollSummary | null = null;
        let failed = false;

        try {
          while (entry.dirty) {
            entry.dirty = false;
            const toSend = [...entry.desiredOptionIds];
            lastServerPoll = await client.polls.vote(pollId, toSend);
          }
        } catch {
          failed = true;
        }

        const waiters = entry.waiters.splice(0);
        voteQueueByKey.delete(key);

        if (failed) {
          set((s) => {
            const nextVoting = new Set(s.voting);
            nextVoting.delete(key);
            return { voting: nextVoting };
          });
          // Re-sync with authoritative server state on error
          void get().fetchPoll(pollId, origin);
          for (const w of waiters) w(false);
          return;
        }

        if (lastServerPoll) {
          const finalPoll = lastServerPoll;
          set((s) => {
            const nextPolls = new Map(s.polls);
            nextPolls.set(key, finalPoll);
            const nextVoting = new Set(s.voting);
            nextVoting.delete(key);
            const nextKnown = new Set(s.myVotesKnown);
            if (Array.isArray(finalPoll.myOptionIds)) {
              nextKnown.add(key);
            }
            return { polls: nextPolls, voting: nextVoting, myVotesKnown: nextKnown };
          });
        } else {
          set((s) => {
            const nextVoting = new Set(s.voting);
            nextVoting.delete(key);
            return { voting: nextVoting };
          });
        }

        for (const w of waiters) w(true);
      };

      void drain();
    });
  },

  closePoll: async (pollId, origin = '') => {
    const key = pollKey(origin, pollId);
    const client = getApiForOrigin(origin ?? '');
    const updated = await client.polls.close(pollId);
    set((s) => {
      const nextPolls = new Map(s.polls);
      nextPolls.set(key, updated);
      const nextKnown = new Set(s.myVotesKnown);
      if (Array.isArray(updated.myOptionIds)) {
        nextKnown.add(key);
      }
      return { polls: nextPolls, myVotesKnown: nextKnown };
    });
    return updated;
  },

  applyServerUpdate: (poll, origin = '') => {
    const key = pollKey(origin, poll.id);
    // Do not overwrite optimistic state while a local vote queue is active for this poll
    if (voteQueueByKey.has(key)) return;

    set((s) => {
      const prev = s.polls.get(key);
      if (
        prev
        && typeof poll.revision === 'number'
        && typeof prev.revision === 'number'
        && poll.revision < prev.revision
      ) {
        return s;
      }

      const nextPolls = new Map(s.polls);
      const hasMyOptionIds = Array.isArray(poll.myOptionIds);
      nextPolls.set(key, {
        ...poll,
        myOptionIds: hasMyOptionIds ? poll.myOptionIds : (prev?.myOptionIds ?? []),
      });

      if (hasMyOptionIds && !s.myVotesKnown.has(key)) {
        const nextKnown = new Set(s.myVotesKnown);
        nextKnown.add(key);
        return { polls: nextPolls, myVotesKnown: nextKnown };
      }

      return { polls: nextPolls };
    });
  },
}));
