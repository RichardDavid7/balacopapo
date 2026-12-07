import { describe, it, expect, beforeEach } from 'vitest';
import {
  BOT_LEASE_TTL_MS,
  PRE_CONNECT_GRACE_MS,
  applyBotStateReport,
  applyMusicControl,
  claimOrVerifyBotSlot,
  drainBotCommands,
  drainBotCommandsForCaller,
  enqueueMusicTrack,
  getActiveMusicStateIfAny,
  getChannelActiveBotLock,
  getMusicState,
  inferMusicSource,
  isActiveBotStatePatch,
  releaseBotLocksForKey,
  releaseBotSlot,
  requiredSkipVotes,
  resetMusicSessionsForTests,
  toggleMusicVote,
  toggleVoteSkip,
  updateMusicSettings,
  type BotCallerIdentity,
} from './musicState.js';

describe('musicState vote-skip % and bot API', () => {
  beforeEach(() => {
    resetMusicSessionsForTests();
  });

  it('computes required skip votes from listener count and configurable percentage', () => {
    expect(requiredSkipVotes(4, 50)).toBe(2);
    expect(requiredSkipVotes(4, 60)).toBe(3);
    expect(requiredSkipVotes(4, 75)).toBe(3);
    expect(requiredSkipVotes(4, 100)).toBe(4);
    expect(requiredSkipVotes(1, 100)).toBe(1);
    expect(requiredSkipVotes(5, 50)).toBe(3);
  });

  it('infers youtube source for ytsearch1 queries', () => {
    expect(inferMusicSource('ytsearch1:lofi beats')).toBe('youtube');
    expect(inferMusicSource('https://youtu.be/abc')).toBe('youtube');
    expect(inferMusicSource('https://example.com/song.mp3')).toBe('url');
  });

  it('skips automatically when vote-skip percentage threshold is reached and drains bot commands', () => {
    enqueueMusicTrack('ch-1', {
      url: 'https://youtu.be/first',
      title: 'Track 1',
      requestedByUserId: 'u1',
      requestedByName: 'Alice',
    }, 4);
    enqueueMusicTrack('ch-1', {
      url: 'https://youtu.be/second',
      title: 'Track 2',
      requestedByUserId: 'u2',
      requestedByName: 'Bob',
    }, 4);

    // 4 listeners, 50% threshold => 2 votes needed
    const v1 = toggleVoteSkip('ch-1', 'u1', 4);
    expect(v1.skipped).toBe(false);
    expect(v1.requiredVotes).toBe(2);
    expect(v1.state.skipVotes).toEqual(['u1']);
    expect(v1.state.currentTrack?.title).toBe('Track 1');

    // Second vote reaches 50% => auto-skip to Track 2
    const v2 = toggleVoteSkip('ch-1', 'u2', 4);
    expect(v2.skipped).toBe(true);
    expect(v2.state.currentTrack?.title).toBe('Track 2');
    expect(v2.state.skipVotes).toEqual([]);

    const cmds = drainBotCommands('ch-1');
    expect(cmds.map((c) => c.type)).toEqual(['play', 'play', 'skip']);
    expect(drainBotCommands('ch-1')).toEqual([]);
  });

  it('triggers skip immediately when vote-skip threshold is lowered below existing votes', () => {
    enqueueMusicTrack('ch-2', {
      url: 'https://youtu.be/a',
      title: 'Song A',
      requestedByUserId: 'u1',
      requestedByName: 'Alice',
    }, 4);
    updateMusicSettings('ch-2', 75, 'admin', 4); // needs 3 of 4
    toggleVoteSkip('ch-2', 'u1', 4);
    toggleVoteSkip('ch-2', 'u2', 4);
    expect(getMusicState('ch-2', 4).currentTrack?.title).toBe('Song A');

    // Lowering to 50% (needs 2 of 4) skips immediately
    const res = updateMusicSettings('ch-2', 50, 'admin', 4);
    expect(res.skipped).toBe(true);
    expect(res.state.currentTrack).toBeNull();
  });

  it('accepts companion bot state reports after commands are drained and resets votes on track change', () => {
    enqueueMusicTrack('ch-3', {
      url: 'https://youtu.be/x',
      title: 'Old',
      requestedByUserId: 'u1',
      requestedByName: 'Alice',
    }, 3);
    drainBotCommands('ch-3');
    toggleVoteSkip('ch-3', 'u1', 3);
    const updated = applyBotStateReport('ch-3', {
      botConnected: true,
      botName: 'Balacopapo Utilidades',
      status: 'playing',
      positionSec: 42,
      currentTrack: {
        id: 't-new',
        title: 'New Track',
        source: 'navidrome',
        url: 'https://navidrome.local/rest/stream?id=1',
        requestedByUserId: 'u2',
        requestedByName: 'Bob',
        addedAt: Date.now(),
      },
    }, 3);
    expect(updated.botConnected).toBe(true);
    expect(updated.positionSec).toBe(42);
    expect(updated.skipVotes).toEqual([]);

    const paused = applyMusicControl('ch-3', 'u1', 'pause', undefined, 3);
    expect(paused.status).toBe('paused');
  });

  it('supports playNext enqueue at index 0 and passes playNext flag in bot play command', () => {
    enqueueMusicTrack('ch-next', {
      url: 'https://youtu.be/1',
      title: 'Now Playing',
      requestedByUserId: 'u1',
      requestedByName: 'Alice',
    }, 4);
    enqueueMusicTrack('ch-next', {
      url: 'https://youtu.be/2',
      title: 'Queued First',
      requestedByUserId: 'u1',
      requestedByName: 'Alice',
    }, 4);
    const afterPlayNext = enqueueMusicTrack('ch-next', {
      url: 'https://youtu.be/3',
      title: 'Urgent Next',
      playNext: true,
      requestedByUserId: 'dj',
      requestedByName: 'DJ',
    }, 4);

    expect(afterPlayNext.currentTrack?.title).toBe('Now Playing');
    expect(afterPlayNext.queue.map((t) => t.title)).toEqual(['Urgent Next', 'Queued First']);

    const cmds = drainBotCommands('ch-next');
    expect(cmds).toHaveLength(3);
    expect(cmds[1]!.payload?.playNext).toBe(false);
    expect(cmds[2]!.payload?.playNext).toBe(true);
  });

  it('handles play_next voting, toggling, promotion to index 0, deep-copy isolation, and pruning', () => {
    enqueueMusicTrack('ch-vote', { url: 'https://youtu.be/0', title: 'Playing', requestedByUserId: 'u1', requestedByName: 'A' }, 4);
    enqueueMusicTrack('ch-vote', { url: 'https://youtu.be/1', title: 'Q0', requestedByUserId: 'u1', requestedByName: 'A' }, 4);
    enqueueMusicTrack('ch-vote', { url: 'https://youtu.be/2', title: 'Q1', requestedByUserId: 'u1', requestedByName: 'A' }, 4);
    const initial = enqueueMusicTrack('ch-vote', { url: 'https://youtu.be/3', title: 'Q2', requestedByUserId: 'u1', requestedByName: 'A' }, 4);
    drainBotCommands('ch-vote');

    const [q0, q1, q2] = initial.queue;
    expect(initial.playNextVotes).toEqual({});

    // Index 0 and unknown track IDs cannot receive play_next votes
    const onIndex0 = toggleMusicVote('ch-vote', 'u1', 'play_next', 4, q0!.id);
    expect(onIndex0.triggered).toBe(false);
    expect(onIndex0.state.playNextVotes).toEqual({});

    const onUnknown = toggleMusicVote('ch-vote', 'u1', 'play_next', 4, 'missing-id');
    expect(onUnknown.triggered).toBe(false);

    // Vote on Q1 and Q2
    const vQ1 = toggleMusicVote('ch-vote', 'u1', 'play_next', 4, q1!.id);
    expect(vQ1.triggered).toBe(false);
    expect(vQ1.state.playNextVotes?.[q1!.id]).toEqual(['u1']);

    // Mutating returned playNextVotes must not mutate internal session state
    vQ1.state.playNextVotes![q1!.id]!.push('tampered');
    expect(getMusicState('ch-vote', 4).playNextVotes?.[q1!.id]).toEqual(['u1']);

    // Toggling same user off removes key completely
    const toggledOff = toggleMusicVote('ch-vote', 'u1', 'play_next', 4, q1!.id);
    expect(toggledOff.state.playNextVotes).toEqual({});

    // Re-cast vote on Q1 (stays) and reach threshold on Q2 (2 of 4 listeners at 50%)
    toggleMusicVote('ch-vote', 'u3', 'play_next', 4, q1!.id);
    toggleMusicVote('ch-vote', 'u1', 'play_next', 4, q2!.id);
    const promoted = toggleMusicVote('ch-vote', 'u2', 'play_next', 4, q2!.id);

    expect(promoted.triggered).toBe(true);
    expect(promoted.state.queue.map((t) => t.id)).toEqual([q2!.id, q0!.id, q1!.id]);
    // Q2 is now at index 0 so its votes were pruned, while Q1 (still at idx > 0) keeps its vote
    expect(promoted.state.playNextVotes).toEqual({ [q1!.id]: ['u3'] });

    const cmds = drainBotCommands('ch-vote');
    expect(cmds).toHaveLength(1);
    expect(cmds[0]!.type).toBe('queue_play_next');
    expect(cmds[0]!.payload).toEqual({ trackId: q2!.id, toIndex: 0 });

    // Moving Q1 to index 0 via queue_move prunes Q1's votes
    const moved = applyMusicControl('ch-vote', 'dj', 'queue_move', `${q1!.id}:0`, 4);
    expect(moved.queue[0]!.id).toBe(q1!.id);
    expect(moved.playNextVotes).toEqual({});
  });

  it('promotes qualifying playNextVotes when vote threshold is lowered via updateMusicSettings', () => {
    enqueueMusicTrack('ch-thresh', { url: 'https://youtu.be/0', title: 'Playing', requestedByUserId: 'u1', requestedByName: 'A' }, 4);
    enqueueMusicTrack('ch-thresh', { url: 'https://youtu.be/1', title: 'Q0', requestedByUserId: 'u1', requestedByName: 'A' }, 4);
    const state = enqueueMusicTrack('ch-thresh', { url: 'https://youtu.be/2', title: 'Q1', requestedByUserId: 'u1', requestedByName: 'A' }, 4);
    const q1 = state.queue[1]!;

    updateMusicSettings('ch-thresh', 75, 'dj', 4); // requires 3 of 4
    toggleMusicVote('ch-thresh', 'u1', 'play_next', 4, q1.id);
    toggleMusicVote('ch-thresh', 'u2', 'play_next', 4, q1.id);
    drainBotCommands('ch-thresh');
    expect(getMusicState('ch-thresh', 4).queue[1]!.id).toBe(q1.id);

    // Lowering to 50% (requires 2 of 4) promotes Q1 immediately
    const res = updateMusicSettings('ch-thresh', 50, 'dj', 4);
    expect(res.skipped).toBe(false);
    expect(res.state.queue[0]!.id).toBe(q1.id);
    expect(res.state.playNextVotes).toEqual({});

    const cmds = drainBotCommands('ch-thresh');
    expect(cmds).toHaveLength(1);
    expect(cmds[0]!.type).toBe('queue_play_next');
    expect(cmds[0]!.payload).toEqual({ trackId: q1.id, toIndex: 0 });
  });

  it('supports manager bypass controls queue_play_next, queue_jump (with and without queue loop), and queue_shuffle', () => {
    enqueueMusicTrack('ch-ctl', { url: 'https://youtu.be/0', title: 'T0', requestedByUserId: 'u1', requestedByName: 'A' }, 4);
    enqueueMusicTrack('ch-ctl', { url: 'https://youtu.be/1', title: 'T1', requestedByUserId: 'u1', requestedByName: 'A' }, 4);
    enqueueMusicTrack('ch-ctl', { url: 'https://youtu.be/2', title: 'T2', requestedByUserId: 'u1', requestedByName: 'A' }, 4);
    const s0 = enqueueMusicTrack('ch-ctl', { url: 'https://youtu.be/3', title: 'T3', requestedByUserId: 'u1', requestedByName: 'A' }, 4);
    const t0 = s0.currentTrack!;
    const [t1, t2, t3] = s0.queue;

    toggleMusicVote('ch-ctl', 'u1', 'play_next', 4, t3!.id);
    drainBotCommands('ch-ctl');

    // Bypass queue_play_next moves T3 to index 0 and prunes its playNextVotes
    const afterPlayNext = applyMusicControl('ch-ctl', 'dj', 'queue_play_next', t3!.id, 4);
    expect(afterPlayNext.queue.map((t) => t.id)).toEqual([t3!.id, t1!.id, t2!.id]);
    expect(afterPlayNext.playNextVotes).toEqual({});
    const playNextCmds = drainBotCommands('ch-ctl');
    expect(playNextCmds).toHaveLength(1);
    expect(playNextCmds[0]!.type).toBe('queue_play_next');
    expect(playNextCmds[0]!.payload).toEqual({ trackId: t3!.id, toIndex: 0 });

    // Enable queue loop, add votes, then queue_jump to T2
    applyMusicControl('ch-ctl', 'dj', 'loop', 'queue', 4);
    toggleMusicVote('ch-ctl', 'u1', 'skip', 4);
    toggleMusicVote('ch-ctl', 'u1', 'pause', 4);
    toggleMusicVote('ch-ctl', 'u1', 'play_next', 4, t2!.id);
    drainBotCommands('ch-ctl');

    const afterJump = applyMusicControl('ch-ctl', 'dj', 'queue_jump', t2!.id, 4);
    expect(afterJump.currentTrack?.id).toBe(t2!.id);
    expect(afterJump.status).toBe('playing');
    expect(afterJump.positionSec).toBe(0);
    expect(afterJump.skipVotes).toEqual([]);
    expect(afterJump.pauseVotes).toEqual([]);
    expect(afterJump.stopVotes).toEqual([]);
    expect(afterJump.playNextVotes).toEqual({});
    // Previous currentTrack (T0) moved to end of queue because loopMode === 'queue'
    expect(afterJump.queue.map((t) => t.id)).toEqual([t3!.id, t1!.id, t0.id]);

    const jumpCmds = drainBotCommands('ch-ctl');
    expect(jumpCmds).toHaveLength(1);
    expect(jumpCmds[0]!.type).toBe('queue_jump');
    expect(jumpCmds[0]!.payload).toEqual({
      trackId: t2!.id,
      nextTrackId: t2!.id,
      url: t2!.url,
    });

    // Add more tracks and shuffle
    for (let i = 4; i <= 8; i++) {
      enqueueMusicTrack('ch-ctl', {
        url: `https://youtu.be/${i}`,
        title: `T${i}`,
        requestedByUserId: 'u1',
        requestedByName: 'A',
      }, 4);
    }
    const beforeShuffle = getMusicState('ch-ctl', 4);
    for (const queuedTrack of beforeShuffle.queue.slice(1)) {
      toggleMusicVote('ch-ctl', 'u1', 'play_next', 4, queuedTrack.id);
    }
    drainBotCommands('ch-ctl');

    const afterShuffle = applyMusicControl('ch-ctl', 'dj', 'queue_shuffle', undefined, 4);
    expect(afterShuffle.queue).toHaveLength(beforeShuffle.queue.length);
    expect([...afterShuffle.queue.map((t) => t.id)].sort()).toEqual(
      [...beforeShuffle.queue.map((t) => t.id)].sort(),
    );
    // Whichever track landed at index 0 must not remain in playNextVotes
    expect(afterShuffle.playNextVotes?.[afterShuffle.queue[0]!.id]).toBeUndefined();

    const shuffleCmds = drainBotCommands('ch-ctl');
    expect(shuffleCmds).toHaveLength(1);
    expect(shuffleCmds[0]!.type).toBe('queue_shuffle');
    expect(shuffleCmds[0]!.payload).toEqual({
      orderIds: afterShuffle.queue.map((t) => t.id),
    });
  });

  it('prevents stale bot state reports from overwriting state while commands are pending', () => {
    enqueueMusicTrack('ch-race', { url: 'https://youtu.be/a', title: 'Track A', requestedByUserId: 'u1', requestedByName: 'A' }, 4);
    enqueueMusicTrack('ch-race', { url: 'https://youtu.be/b', title: 'Track B', requestedByUserId: 'u1', requestedByName: 'A' }, 4);
    const seeded = enqueueMusicTrack('ch-race', { url: 'https://youtu.be/c', title: 'Track C', requestedByUserId: 'u1', requestedByName: 'A' }, 4);
    drainBotCommands('ch-race');

    const trackA = seeded.currentTrack!;
    const [trackB, trackC] = seeded.queue;

    // User reorders queue, changes volume & loop — commands are now pending (not yet drained by bot)
    applyMusicControl('ch-race', 'dj', 'queue_play_next', trackC!.id, 4);
    applyMusicControl('ch-race', 'dj', 'volume', 45, 4);
    applyMusicControl('ch-race', 'dj', 'loop', 'queue', 4);

    // Stale periodic report arrives with old queue order, old volume, old loopMode, same currentTrack
    const duringPendingSameTrack = applyBotStateReport('ch-race', {
      botConnected: true,
      botName: 'Companion Bot',
      status: 'paused',
      currentTrack: trackA,
      positionSec: 33,
      volume: 80,
      loopMode: 'off',
      queue: [trackB!, trackC!],
    }, 4);

    expect(duringPendingSameTrack.botConnected).toBe(true);
    expect(duringPendingSameTrack.botName).toBe('Companion Bot');
    expect(duringPendingSameTrack.positionSec).toBe(33);
    expect(duringPendingSameTrack.status).toBe('playing');
    expect(duringPendingSameTrack.volume).toBe(45);
    expect(duringPendingSameTrack.loopMode).toBe('queue');
    expect(duringPendingSameTrack.queue.map((t) => t.id)).toEqual([trackC!.id, trackB!.id]);

    // Now user jumps to Track C (currentTrack changes while commands still pending)
    applyMusicControl('ch-race', 'dj', 'queue_jump', trackC!.id, 4);

    // Stale report still references Track A with positionSec 38 — must NOT overwrite positionSec or currentTrack
    const duringPendingDiffTrack = applyBotStateReport('ch-race', {
      botConnected: true,
      botName: 'Companion Bot',
      status: 'playing',
      currentTrack: trackA,
      positionSec: 38,
      queue: [trackB!, trackC!],
    }, 4);

    expect(duringPendingDiffTrack.currentTrack?.id).toBe(trackC!.id);
    expect(duringPendingDiffTrack.positionSec).toBe(0);

    // Once bot drains commands, state reports apply normally and prune playNextVotes
    drainBotCommands('ch-race');
    toggleMusicVote('ch-race', 'u1', 'play_next', 4, trackA.id);
    const afterDrain = applyBotStateReport('ch-race', {
      status: 'playing',
      currentTrack: trackB!,
      positionSec: 5,
      queue: [trackA],
    }, 4);

    expect(afterDrain.currentTrack?.id).toBe(trackB!.id);
    expect(afterDrain.positionSec).toBe(5);
    expect(afterDrain.queue.map((t) => t.id)).toEqual([trackA.id]);
    // trackA is now at index 0, so its playNextVotes must be pruned
    expect(afterDrain.playNextVotes).toEqual({});
  });
});

describe('musicState multi-bot locks, grace window, sub-roles & TTL pruning', () => {
  const botA: BotCallerIdentity = { ownerId: 'key:k-a', keyId: 'k-a', defaultName: 'Bot A' };
  const botB: BotCallerIdentity = { ownerId: 'key:k-b', keyId: 'k-b', defaultName: 'Bot B' };

  beforeEach(() => {
    resetMusicSessionsForTests();
  });

  it('does not claim a free channel during idle polling (verify_only) and claims only when commands exist', () => {
    const t0 = Date.now();
    const emptyPoll = drainBotCommandsForCaller('ch-free', botA, { now: t0 });
    expect(emptyPoll).toEqual({ ok: true, commands: [] });
    expect(getChannelActiveBotLock('ch-free', { now: t0 })).toBeNull();

    // Truly idle state patch also does not claim
    expect(isActiveBotStatePatch({ botConnected: false, status: 'idle', currentTrack: null, queue: [] })).toBe(false);
    const verifyCheck = claimOrVerifyBotSlot('ch-free', botA, { mode: 'verify_only', now: t0 });
    expect(verifyCheck).toEqual({ ok: true, claimed: false, lock: null });
    expect(getChannelActiveBotLock('ch-free', { now: t0 })).toBeNull();

    // Once a track is queued, draining commands claims the channel for Bot A
    enqueueMusicTrack('ch-free', {
      url: 'https://youtu.be/1',
      title: 'Track 1',
      requestedByUserId: 'u1',
      requestedByName: 'Alice',
    }, 2);
    const drained = drainBotCommandsForCaller('ch-free', botA, { now: t0 + 100 });
    expect(drained.ok).toBe(true);
    if (drained.ok) {
      expect(drained.commands).toHaveLength(1);
    }
    const lock = getChannelActiveBotLock('ch-free', { now: t0 + 100 });
    expect(lock?.ownerId).toBe('key:k-a');
    expect(lock?.music?.active).toBe(true);

    // Enqueue another command: Bot B gets occupied and MUST NOT drain it
    enqueueMusicTrack('ch-free', {
      url: 'https://youtu.be/2',
      title: 'Track 2',
      requestedByUserId: 'u1',
      requestedByName: 'Alice',
    }, 2);
    const botBAttempt = drainBotCommandsForCaller('ch-free', botB, { now: t0 + 200 });
    expect(botBAttempt.ok).toBe(false);
    const botADrain = drainBotCommandsForCaller('ch-free', botA, { now: t0 + 300 });
    expect(botADrain.ok).toBe(true);
    if (botADrain.ok) {
      expect(botADrain.commands).toHaveLength(1);
      expect(botADrain.commands[0]?.type).toBe('play');
    }
  });

  it('protects pre-connect window after livekit-token and clears music lock after connected or grace expiry', () => {
    const t0 = 1_700_000_000_000;
    const tokenClaim = claimOrVerifyBotSlot('ch-grace', botA, {
      mode: 'claim',
      claimRole: 'music',
      botName: 'Bot A',
      resetMusicGrace: true,
      now: t0,
    });
    expect(tokenClaim.ok).toBe(true);
    expect(getMusicState('ch-grace', 1, { now: t0 }).botKeyId).toBe('k-a');
    expect(getMusicState('ch-grace', 1, { now: t0 }).botParticipantId).toBe('bot-music-k-a-ch-grace');

    // Immediate botConnected: false during prepareTrack() within PRE_CONNECT_GRACE_MS keeps lock
    applyBotStateReport('ch-grace', { botConnected: false, status: 'playing' }, 1, botA, { now: t0 + 1_000 });
    expect(getChannelActiveBotLock('ch-grace', { now: t0 + 1_000 })?.music?.active).toBe(true);
    expect(claimOrVerifyBotSlot('ch-grace', botB, { mode: 'verify_only', now: t0 + 1_500 }).ok).toBe(false);

    // Once connected=true, subsequent botConnected=false releases the music lock immediately
    applyBotStateReport('ch-grace', { botConnected: true }, 1, botA, { now: t0 + 2_000 });
    expect(getChannelActiveBotLock('ch-grace', { now: t0 + 2_000 })?.music?.connected).toBe(true);
    const afterDisconnect = applyBotStateReport('ch-grace', { botConnected: false, status: 'idle', currentTrack: null }, 1, botA, { now: t0 + 3_000 });
    expect(afterDisconnect.botConnected).toBe(false);
    expect(afterDisconnect.botKeyId).toBeNull();
    expect(afterDisconnect.botParticipantId).toBeNull();
    expect(getChannelActiveBotLock('ch-grace', { now: t0 + 3_000 })).toBeNull();

    // If never connected, botConnected=false after PRE_CONNECT_GRACE_MS also clears lock
    claimOrVerifyBotSlot('ch-grace', botA, {
      mode: 'claim',
      claimRole: 'music',
      resetMusicGrace: true,
      now: t0 + 10_000,
    });
    applyBotStateReport('ch-grace', { botConnected: false }, 1, botA, { now: t0 + 10_000 + PRE_CONNECT_GRACE_MS + 1 });
    expect(getChannelActiveBotLock('ch-grace', { now: t0 + 10_000 + PRE_CONNECT_GRACE_MS + 1 })).toBeNull();
  });

  it('allows same key to hold music + voice_bridge independently without cross-release', () => {
    const t0 = 1_700_000_000_000;
    expect(claimOrVerifyBotSlot('ch-dual', botA, { mode: 'claim', claimRole: 'music', resetMusicGrace: true, now: t0 }).ok).toBe(true);
    expect(claimOrVerifyBotSlot('ch-dual', botA, { mode: 'claim', claimRole: 'voice_bridge', now: t0 + 100 }).ok).toBe(true);
    applyBotStateReport('ch-dual', { botConnected: true }, 2, botA, { now: t0 + 200 });

    const lockBoth = getChannelActiveBotLock('ch-dual', { now: t0 + 200 });
    expect(lockBoth?.music?.active).toBe(true);
    expect(lockBoth?.voiceBridge?.active).toBe(true);

    // Releasing music keeps voice_bridge active and still blocks Bot B
    const relMusic = releaseBotSlot('ch-dual', botA, 'music', { now: t0 + 300 });
    expect(relMusic.ok).toBe(true);
    if (relMusic.ok) {
      expect(relMusic.stateChanged).toBe(true);
      expect(relMusic.state.botConnected).toBe(false);
      expect(relMusic.state.botKeyId).toBeNull();
    }
    const lockAfterMusicRelease = getChannelActiveBotLock('ch-dual', { now: t0 + 300 });
    expect(lockAfterMusicRelease?.music).toBeNull();
    expect(lockAfterMusicRelease?.voiceBridge?.active).toBe(true);
    expect(claimOrVerifyBotSlot('ch-dual', botB, { mode: 'claim', claimRole: 'voice_bridge', now: t0 + 400 }).ok).toBe(false);

    // Releasing voice_bridge clears the entire channel lock
    const relBridge = releaseBotSlot('ch-dual', botA, 'voice_bridge', { now: t0 + 500 });
    expect(relBridge.ok).toBe(true);
    expect(getChannelActiveBotLock('ch-dual', { now: t0 + 500 })).toBeNull();
    expect(claimOrVerifyBotSlot('ch-dual', botB, { mode: 'claim', claimRole: 'music', now: t0 + 600 }).ok).toBe(true);
  });

  it('prunes expired leases across all read helpers and releases all locks on key revocation', () => {
    const t0 = 1_700_000_000_000;
    claimOrVerifyBotSlot('ch-ttl-1', botA, { mode: 'claim', claimRole: 'music', resetMusicGrace: true, now: t0 });
    applyBotStateReport('ch-ttl-1', { botConnected: true }, 1, botA, { now: t0 + 100 });

    claimOrVerifyBotSlot('ch-ttl-2', botA, { mode: 'claim', claimRole: 'music', resetMusicGrace: true, now: t0 });
    applyBotStateReport('ch-ttl-2', { botConnected: true }, 1, botA, { now: t0 + 100 });

    claimOrVerifyBotSlot('ch-ttl-3', botB, { mode: 'claim', claimRole: 'music', resetMusicGrace: true, now: t0 });
    applyBotStateReport('ch-ttl-3', { botConnected: true }, 1, botB, { now: t0 + 100 });

    // Revoking key k-a releases ch-ttl-1 and ch-ttl-2 without touching ch-ttl-3 (key k-b)
    const released = releaseBotLocksForKey('k-a', t0 + 500);
    expect(released.map((r) => r.channelId).sort()).toEqual(['ch-ttl-1', 'ch-ttl-2']);
    expect(getChannelActiveBotLock('ch-ttl-1', { now: t0 + 500 })).toBeNull();
    expect(getChannelActiveBotLock('ch-ttl-2', { now: t0 + 500 })).toBeNull();
    expect(getChannelActiveBotLock('ch-ttl-3', { now: t0 + 500 })?.keyId).toBe('k-b');

    // Lease expiration on ch-ttl-3 is pruned by getActiveMusicStateIfAny / getMusicState and triggers onExpired
    const expiredEvents: string[] = [];
    const expiredState = getActiveMusicStateIfAny('ch-ttl-3', 1, {
      now: t0 + 100 + BOT_LEASE_TTL_MS + 1,
      onExpired: (st) => expiredEvents.push(st.channelId),
    });
    expect(expiredEvents).toEqual(['ch-ttl-3']);
    expect(expiredState?.botConnected).toBe(false);
    expect(expiredState?.botKeyId).toBeNull();
    expect(expiredState?.botParticipantId).toBeNull();
    expect(getChannelActiveBotLock('ch-ttl-3', { now: t0 + 100 + BOT_LEASE_TTL_MS + 1 })).toBeNull();
  });

  it('keeps music lock held after draining a play command and reporting active pre-token state (tokenIssuedAt: null)', () => {
    const t0 = Date.now();
    enqueueMusicTrack('ch-pre-token', {
      url: 'https://youtu.be/prep',
      title: 'Preparing Track',
      requestedByUserId: 'u1',
      requestedByName: 'Alice',
    }, 2);

    const drained = drainBotCommandsForCaller('ch-pre-token', botA, { now: t0 });
    expect(drained.ok).toBe(true);
    const lockBefore = getChannelActiveBotLock('ch-pre-token', { now: t0 });
    expect(lockBefore?.music).toEqual({ active: true, connected: false, tokenIssuedAt: null });

    // prepareTrack() reports botConnected: false with status: 'playing' and currentTrack before calling /livekit-token
    const activeTrack = getMusicState('ch-pre-token', 2, { now: t0 }).currentTrack;
    applyBotStateReport(
      'ch-pre-token',
      { botConnected: false, status: 'playing', currentTrack: activeTrack },
      2,
      botA,
      { now: t0 + 20_000 },
    );

    const lockDuringPrep = getChannelActiveBotLock('ch-pre-token', { now: t0 + 20_000 });
    expect(lockDuringPrep?.ownerId).toBe('key:k-a');
    expect(lockDuringPrep?.music?.active).toBe(true);
    expect(claimOrVerifyBotSlot('ch-pre-token', botB, { mode: 'verify_only', now: t0 + 20_500 }).ok).toBe(false);

    // If bot goes completely idle before obtaining a token, lock is cleared
    applyBotStateReport(
      'ch-pre-token',
      { botConnected: false, status: 'idle', currentTrack: null, queue: [] },
      2,
      botA,
      { now: t0 + 21_000 },
    );
    expect(getChannelActiveBotLock('ch-pre-token', { now: t0 + 21_000 })).toBeNull();

    // releaseBotSlot on an unseen channel does not allocate an empty session
    const relUnseen = releaseBotSlot('ch-never-created', botA, undefined, { now: t0 });
    expect(relUnseen.ok).toBe(true);
    expect(getActiveMusicStateIfAny('ch-never-created', 0, { now: t0 })).toBeNull();
  });
});
