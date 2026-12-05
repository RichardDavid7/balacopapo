import { create } from 'zustand';
import type { PollSummary } from '@backspace/shared';
import { getApiForOrigin } from './spaceStore';

interface PollState {
  polls: Map<string, PollSummary>;
  loading: Set<string>;
  fetchPoll: (pollId: string, origin?: string | null) => Promise<PollSummary | null>;
  vote: (pollId: string, optionIds: string[], origin?: string | null) => Promise<PollSummary | null>;
  closePoll: (pollId: string, origin?: string | null) => Promise<PollSummary | null>;
  applyServerUpdate: (poll: PollSummary) => void;
}

const inFlightPolls = new Map<string, Promise<PollSummary | null>>();

export const usePollStore = create<PollState>((set, get) => ({
  polls: new Map(),
  loading: new Set(),

  fetchPoll: async (pollId, origin = null) => {
    const key = `${origin ?? ''}:${pollId}`;
    const existing = inFlightPolls.get(key);
    if (existing) return existing;

    set((s) => {
      const next = new Set(s.loading);
      next.add(pollId);
      return { loading: next };
    });

    const promise = (async (): Promise<PollSummary | null> => {
      try {
        const client = getApiForOrigin(origin ?? '');
        const poll = await client.polls.get(pollId);
        set((s) => {
          const nextPolls = new Map(s.polls);
          nextPolls.set(poll.id, poll);
          const nextLoading = new Set(s.loading);
          nextLoading.delete(pollId);
          return { polls: nextPolls, loading: nextLoading };
        });
        return poll;
      } catch {
        set((s) => {
          const nextLoading = new Set(s.loading);
          nextLoading.delete(pollId);
          return { loading: nextLoading };
        });
        return get().polls.get(pollId) ?? null;
      } finally {
        inFlightPolls.delete(key);
      }
    })();

    inFlightPolls.set(key, promise);
    return promise;
  },

  vote: async (pollId, optionIds, origin = null) => {
    const client = getApiForOrigin(origin ?? '');
    const updated = await client.polls.vote(pollId, optionIds);
    set((s) => {
      const next = new Map(s.polls);
      next.set(updated.id, updated);
      return { polls: next };
    });
    return updated;
  },

  closePoll: async (pollId, origin = null) => {
    const client = getApiForOrigin(origin ?? '');
    const updated = await client.polls.close(pollId);
    set((s) => {
      const next = new Map(s.polls);
      next.set(updated.id, updated);
      return { polls: next };
    });
    return updated;
  },

  applyServerUpdate: (poll) => {
    set((s) => {
      const prev = s.polls.get(poll.id);
      const next = new Map(s.polls);
      // Shared WS broadcast omits myOptionIds; preserve the viewer's own selections
      next.set(poll.id, {
        ...poll,
        myOptionIds: poll.myOptionIds ?? prev?.myOptionIds ?? [],
      });
      return { polls: next };
    });
  },
}));
