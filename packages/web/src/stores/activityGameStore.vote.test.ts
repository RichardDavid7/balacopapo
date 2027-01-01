import { describe, it, expect, beforeEach } from 'vitest';
import {
  getRequiredActivityVotes,
  subscribeActivityReset,
  useActivityGameStore,
} from './activityGameStore';
import { encodeActivityMessage, decodeActivityMessage } from '../utils/activityProtocol';

describe('activityGameStore 60% vote system', () => {
  beforeEach(() => {
    useActivityGameStore.getState().resetOnDisconnect();
  });

  it('computes >=60% quorum accurately across room sizes', () => {
    expect(getRequiredActivityVotes(1)).toBe(1);
    expect(getRequiredActivityVotes(2)).toBe(2);
    expect(getRequiredActivityVotes(3)).toBe(2);
    expect(getRequiredActivityVotes(4)).toBe(3);
    expect(getRequiredActivityVotes(5)).toBe(3);
    expect(getRequiredActivityVotes(6)).toBe(4);
  });

  it('round-trips activity_vote and activity_reset kind through protocol codec', () => {
    const encodedVote = encodeActivityMessage({
      type: 'activity_vote',
      gameId: 'chess',
      sessionId: 'sess-1',
      senderId: 'u1',
      vote: 'next_round',
    });
    expect(decodeActivityMessage(encodedVote)).toEqual({
      type: 'activity_vote',
      gameId: 'chess',
      sessionId: 'sess-1',
      senderId: 'u1',
      vote: 'next_round',
    });

    const encodedReset = encodeActivityMessage({
      type: 'activity_reset',
      gameId: 'chess',
      sessionId: 'sess-1',
      senderId: 'u1',
      kind: 'restart',
    });
    expect(decodeActivityMessage(encodedReset)).toEqual({
      type: 'activity_reset',
      gameId: 'chess',
      sessionId: 'sess-1',
      senderId: 'u1',
      kind: 'restart',
    });
  });

  it('requires >=60% votes in a 3-player session before firing reset', () => {
    useActivityGameStore.setState({
      activeGameId: 'uno',
      session: {
        sessionId: 'sess-3p',
        gameId: 'uno',
        hostId: 'u1',
        hostName: 'Alice',
        guestId: 'u2',
        guestName: 'Bob',
        players: [
          { userId: 'u1', userName: 'Alice' },
          { userId: 'u2', userName: 'Bob' },
          { userId: 'u3', userName: 'Carol' },
        ],
        role: 'host',
      },
      votes: { restart: [], next_round: [] },
    });

    const received: Array<string | undefined> = [];
    const unsub = subscribeActivityReset((msg) => received.push(msg.kind));

    // 1/3 votes (33%) -> should NOT trigger yet
    useActivityGameStore.getState().castVote('next_round', 'u1');
    expect(received).toEqual([]);
    expect(useActivityGameStore.getState().votes.next_round).toEqual(['u1']);

    // 2/3 votes (67% >= 60%) -> triggers reset with kind 'next_round' and clears votes
    useActivityGameStore.getState().handleIncomingMessage(
      {
        type: 'activity_vote',
        gameId: 'uno',
        sessionId: 'sess-3p',
        senderId: 'u2',
        vote: 'next_round',
      },
      'u2',
      'Bob',
    );

    expect(received).toEqual(['next_round']);
    expect(useActivityGameStore.getState().votes.next_round).toEqual([]);
    unsub();
  });

  it('executes immediately in solo mode', () => {
    useActivityGameStore.getState().openSoloGame('chess', 'u1', 'Alice');
    const received: Array<string | undefined> = [];
    const unsub = subscribeActivityReset((msg) => received.push(msg.kind));

    useActivityGameStore.getState().castVote('restart', 'u1');
    expect(received).toEqual(['restart']);
    unsub();
  });
});
