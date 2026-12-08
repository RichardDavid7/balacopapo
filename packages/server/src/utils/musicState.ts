import crypto from 'node:crypto';
import type {
  MusicBotCommand,
  MusicBotCommandType,
  MusicControlAction,
  MusicLoopMode,
  MusicPlaybackStatus,
  MusicPlayerState,
  MusicSourceKind,
  MusicTrack,
  MusicVoteAction,
} from '@backspace/shared';

export const PRE_CONNECT_GRACE_MS = 15_000;
export const BOT_LEASE_TTL_MS = 35_000;

export type BotLockRole = 'music' | 'voice_bridge';

export interface BotCallerIdentity {
  /** Stable slot owner identifier: `key:<keyId>`, `global`, or `user:<userId>`. */
  ownerId: string;
  keyId: string | null;
  defaultName: string;
}

export interface ChannelBotLock {
  ownerId: string;
  keyId: string | null;
  botName: string;
  lastSeenAt: number;
  music: { active: boolean; connected: boolean; tokenIssuedAt: number | null } | null;
  voiceBridge: { active: boolean; lastSeenAt: number } | null;
}

export type BotSlotCheckResult =
  | { ok: true; claimed: boolean; lock: ChannelBotLock | null }
  | { ok: false; occupiedBy: ChannelBotLock };

export type BotSlotReleaseResult =
  | { ok: true; stateChanged: boolean; state: MusicPlayerState }
  | { ok: false; occupiedBy: ChannelBotLock };

interface ChannelMusicSession {
  state: MusicPlayerState;
  commands: MusicBotCommand[];
  activeBotLock: ChannelBotLock | null;
}

const DEFAULT_VOTE_SKIP_PCT = 50;
const MAX_QUEUE_LENGTH = 100;
const MAX_HISTORY_LENGTH = 50;
const MAX_PENDING_COMMANDS = 100;

const sessions = new Map<string, ChannelMusicSession>();

export function clampVoteSkipPct(pct: number): number {
  if (!Number.isFinite(pct)) return DEFAULT_VOTE_SKIP_PCT;
  return Math.max(10, Math.min(100, Math.round(pct)));
}

export function requiredSkipVotes(listenerCount: number, thresholdPct: number): number {
  const listeners = Math.max(1, Math.floor(listenerCount));
  const pct = clampVoteSkipPct(thresholdPct);
  return Math.max(1, Math.ceil((listeners * pct) / 100));
}

function buildBotParticipantId(channelId: string, keyId: string | null): string {
  return keyId ? `bot-music-${keyId}-${channelId}` : `bot-music-${channelId}`;
}

function cloneBotLock(lock: ChannelBotLock): ChannelBotLock {
  return {
    ownerId: lock.ownerId,
    keyId: lock.keyId,
    botName: lock.botName,
    lastSeenAt: lock.lastSeenAt,
    music: lock.music ? { ...lock.music } : null,
    voiceBridge: lock.voiceBridge ? { ...lock.voiceBridge } : null,
  };
}

function cloneMusicState(state: MusicPlayerState): MusicPlayerState {
  const playNextVotes: Record<string, string[]> = {};
  for (const [trackId, voters] of Object.entries(state.playNextVotes ?? {})) {
    playNextVotes[trackId] = [...voters];
  }
  return {
    ...state,
    queue: [...state.queue],
    history: (state.history ?? []).map((t) => ({ ...t })),
    skipVotes: [...state.skipVotes],
    pauseVotes: [...(state.pauseVotes ?? [])],
    stopVotes: [...(state.stopVotes ?? [])],
    playNextVotes,
  };
}

function recordTrackInHistory(
  state: MusicPlayerState,
  track: MusicTrack | null | undefined,
  now = Date.now(),
): void {
  if (!track) return;
  state.history ??= [];
  if (state.history[0]?.id === track.id) {
    state.history[0] = { ...track, playedAt: state.history[0].playedAt ?? now };
    return;
  }
  state.history.unshift({ ...track, playedAt: now });
  if (state.history.length > MAX_HISTORY_LENGTH) {
    state.history.length = MAX_HISTORY_LENGTH;
  }
}

function pruneExpiredBotLock(session: ChannelMusicSession, now = Date.now()): boolean {
  const lock = session.activeBotLock;
  if (!lock) return false;
  if (now - lock.lastSeenAt <= BOT_LEASE_TTL_MS) return false;

  session.activeBotLock = null;
  const { state } = session;
  const changed =
    state.botConnected
    || (state.botKeyId ?? null) !== null
    || (state.botParticipantId ?? null) !== null;
  state.botConnected = false;
  state.botKeyId = null;
  state.botParticipantId = null;
  if (changed) {
    state.updatedAt = now;
  }
  return changed;
}

function getOrCreateSession(channelId: string, listenerCount: number): ChannelMusicSession {
  let session = sessions.get(channelId);
  if (!session) {
    session = {
      state: {
        channelId,
        botConnected: false,
        botName: 'Balacopapo Música',
        botKeyId: null,
        botParticipantId: null,
        status: 'idle',
        currentTrack: null,
        positionSec: 0,
        updatedAt: Date.now(),
        volume: 80,
        loopMode: 'off',
        queue: [],
        history: [],
        voteSkipThresholdPct: DEFAULT_VOTE_SKIP_PCT,
        skipVotes: [],
        pauseVotes: [],
        stopVotes: [],
        playNextVotes: {},
        listenerCount: Math.max(0, listenerCount),
      },
      commands: [],
      activeBotLock: null,
    };
    sessions.set(channelId, session);
  } else {
    session.state.listenerCount = Math.max(0, listenerCount);
  }
  return session;
}

function pushCommand(
  session: ChannelMusicSession,
  type: MusicBotCommandType,
  issuedByUserId: string,
  payload?: Record<string, unknown>,
): void {
  session.commands.push({
    id: crypto.randomBytes(8).toString('hex'),
    channelId: session.state.channelId,
    type,
    payload,
    issuedByUserId,
    createdAt: Date.now(),
  });
  if (session.commands.length > MAX_PENDING_COMMANDS) {
    session.commands.splice(0, session.commands.length - MAX_PENDING_COMMANDS);
  }
}

function prunePlayNextVotes(state: MusicPlayerState): void {
  if (!state.playNextVotes) {
    state.playNextVotes = {};
    return;
  }
  const firstId = state.queue[0]?.id ?? null;
  const eligibleIds = new Set<string>();
  for (let i = 1; i < state.queue.length; i++) {
    const track = state.queue[i];
    if (track && track.id !== firstId) {
      eligibleIds.add(track.id);
    }
  }
  for (const trackId of Object.keys(state.playNextVotes)) {
    const voters = state.playNextVotes[trackId];
    if (!eligibleIds.has(trackId) || !Array.isArray(voters) || voters.length === 0) {
      delete state.playNextVotes[trackId];
    }
  }
}

function advanceTrack(session: ChannelMusicSession, issuedByUserId: string): void {
  const { state } = session;
  const previous = state.currentTrack;
  const now = Date.now();
  recordTrackInHistory(state, previous, now);
  state.skipVotes = [];
  state.pauseVotes = [];
  state.stopVotes = [];
  state.positionSec = 0;

  if (state.loopMode === 'queue' && previous) {
    state.queue.push(previous);
  }

  const next = state.queue.shift() ?? null;
  state.currentTrack = next;
  state.status = next ? 'playing' : 'idle';
  prunePlayNextVotes(state);
  state.updatedAt = now;
  pushCommand(session, 'skip', issuedByUserId, next ? { nextTrackId: next.id, url: next.url } : undefined);
}

export function inferMusicSource(url: string, explicit?: MusicSourceKind): MusicSourceKind {
  if (explicit) return explicit;
  if (/^ytsearch\d*:/i.test(url)) {
    return 'youtube';
  }
  try {
    const parsed = new URL(url);
    const protocol = parsed.protocol.toLowerCase();
    const host = parsed.hostname.toLowerCase();
    if (host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'youtu.be') {
      return 'youtube';
    }
    if (host === 'navidrome' || host.endsWith('.navidrome') || parsed.pathname.toLowerCase().includes('/rest/stream')) {
      return 'navidrome';
    }
    if (protocol === 'dlna:' || parsed.port === '8200') {
      return 'dlna';
    }
  } catch {
    // Fallback for non-URL queries (e.g. plain search terms)
  }
  return 'url';
}

export function getMusicState(
  channelId: string,
  listenerCount: number,
  opts?: { now?: number; onExpired?: (state: MusicPlayerState) => void },
): MusicPlayerState {
  const session = getOrCreateSession(channelId, listenerCount);
  const transitioned = pruneExpiredBotLock(session, opts?.now ?? Date.now());
  const snapshot = cloneMusicState(session.state);
  if (transitioned && opts?.onExpired) {
    opts.onExpired(snapshot);
  }
  return snapshot;
}

export function getActiveMusicStateIfAny(
  channelId: string,
  listenerCount: number,
  opts?: { now?: number; onExpired?: (state: MusicPlayerState) => void },
): MusicPlayerState | null {
  const session = sessions.get(channelId);
  if (!session) return null;
  session.state.listenerCount = Math.max(0, listenerCount);
  const transitioned = pruneExpiredBotLock(session, opts?.now ?? Date.now());
  const snapshot = cloneMusicState(session.state);
  if (transitioned && opts?.onExpired) {
    opts.onExpired(snapshot);
  }
  return snapshot;
}

export function getChannelActiveBotLock(
  channelId: string,
  opts?: { now?: number; onExpired?: (state: MusicPlayerState) => void },
): ChannelBotLock | null {
  const session = sessions.get(channelId);
  if (!session) return null;
  const transitioned = pruneExpiredBotLock(session, opts?.now ?? Date.now());
  if (transitioned && opts?.onExpired) {
    opts.onExpired(cloneMusicState(session.state));
  }
  return session.activeBotLock ? cloneBotLock(session.activeBotLock) : null;
}

export function isActiveBotStatePatch(
  patch: Partial<{
    botConnected: boolean;
    status: MusicPlaybackStatus;
    currentTrack: MusicTrack | null;
    queue: MusicTrack[];
  }>,
): boolean {
  return (
    patch.botConnected === true
    || (patch.status !== undefined && patch.status !== 'idle')
    || (patch.currentTrack !== undefined && patch.currentTrack !== null)
    || (Array.isArray(patch.queue) && patch.queue.length > 0)
  );
}

export function claimOrVerifyBotSlot(
  channelId: string,
  caller: BotCallerIdentity,
  opts: {
    mode: 'verify_only' | 'claim';
    claimRole?: BotLockRole;
    botName?: string;
    resetMusicGrace?: boolean;
    now?: number;
    listenerCount?: number;
    onExpired?: (state: MusicPlayerState) => void;
  },
): BotSlotCheckResult {
  const now = opts.now ?? Date.now();
  let session = sessions.get(channelId);

  if (session) {
    if (opts.listenerCount !== undefined) {
      session.state.listenerCount = Math.max(0, opts.listenerCount);
    }
    const transitioned = pruneExpiredBotLock(session, now);
    if (transitioned && opts.onExpired) {
      opts.onExpired(cloneMusicState(session.state));
    }
  }

  const existingLock = session?.activeBotLock ?? null;
  if (existingLock && existingLock.ownerId !== caller.ownerId) {
    return { ok: false, occupiedBy: cloneBotLock(existingLock) };
  }

  if (existingLock && existingLock.ownerId === caller.ownerId) {
    existingLock.lastSeenAt = now;
    if (opts.botName && opts.botName.trim()) {
      existingLock.botName = opts.botName.trim().slice(0, 64);
    }
    if (opts.mode === 'claim' && opts.claimRole) {
      if (opts.claimRole === 'music') {
        if (opts.resetMusicGrace) {
          existingLock.music = { active: true, connected: false, tokenIssuedAt: now };
        } else if (!existingLock.music) {
          existingLock.music = { active: true, connected: false, tokenIssuedAt: null };
        } else {
          existingLock.music.active = true;
        }
        if (opts.resetMusicGrace && session) {
          session.state.botKeyId = caller.keyId;
          session.state.botParticipantId = buildBotParticipantId(channelId, caller.keyId);
        }
      } else {
        existingLock.voiceBridge = { active: true, lastSeenAt: now };
      }
    }
    return {
      ok: true,
      claimed: opts.mode === 'claim',
      lock: cloneBotLock(existingLock),
    };
  }

  if (opts.mode === 'verify_only') {
    return { ok: true, claimed: false, lock: null };
  }

  session ??= getOrCreateSession(channelId, opts.listenerCount ?? 0);
  const botName = (opts.botName?.trim() || caller.defaultName || 'Balacopapo Música').slice(0, 64);
  const newLock: ChannelBotLock = {
    ownerId: caller.ownerId,
    keyId: caller.keyId,
    botName,
    lastSeenAt: now,
    music: opts.claimRole === 'music'
      ? { active: true, connected: false, tokenIssuedAt: opts.resetMusicGrace ? now : null }
      : null,
    voiceBridge: opts.claimRole === 'voice_bridge'
      ? { active: true, lastSeenAt: now }
      : null,
  };
  session.activeBotLock = newLock;
  if (opts.claimRole === 'music' && opts.resetMusicGrace) {
    session.state.botKeyId = caller.keyId;
    session.state.botParticipantId = buildBotParticipantId(channelId, caller.keyId);
  }
  return { ok: true, claimed: true, lock: cloneBotLock(newLock) };
}

export function drainBotCommandsForCaller(
  channelId: string,
  caller: BotCallerIdentity,
  opts?: { now?: number; listenerCount?: number; onExpired?: (state: MusicPlayerState) => void },
): { ok: true; commands: MusicBotCommand[] } | { ok: false; occupiedBy: ChannelBotLock } {
  const now = opts?.now ?? Date.now();
  const check = claimOrVerifyBotSlot(channelId, caller, {
    mode: 'verify_only',
    now,
    listenerCount: opts?.listenerCount,
    onExpired: opts?.onExpired,
  });
  if (!check.ok) {
    return check;
  }

  const commands = drainBotCommands(channelId);
  if (commands.length > 0) {
    claimOrVerifyBotSlot(channelId, caller, {
      mode: 'claim',
      claimRole: 'music',
      now,
      listenerCount: opts?.listenerCount,
    });
  }
  return { ok: true, commands };
}

export function releaseBotSlot(
  channelId: string,
  caller: BotCallerIdentity,
  role?: BotLockRole,
  opts?: { now?: number; onExpired?: (state: MusicPlayerState) => void },
): BotSlotReleaseResult {
  const now = opts?.now ?? Date.now();
  const session = sessions.get(channelId);
  if (!session) {
    return {
      ok: true,
      stateChanged: false,
      state: {
        channelId,
        botConnected: false,
        botName: 'Balacopapo Música',
        botKeyId: null,
        botParticipantId: null,
        status: 'idle',
        currentTrack: null,
        positionSec: 0,
        updatedAt: now,
        volume: 80,
        loopMode: 'off',
        queue: [],
        history: [],
        voteSkipThresholdPct: DEFAULT_VOTE_SKIP_PCT,
        skipVotes: [],
        pauseVotes: [],
        stopVotes: [],
        playNextVotes: {},
        listenerCount: 0,
      },
    };
  }

  const expiredTransition = pruneExpiredBotLock(session, now);
  if (expiredTransition && opts?.onExpired) {
    opts.onExpired(cloneMusicState(session.state));
  }

  const lock = session.activeBotLock;
  if (lock && lock.ownerId !== caller.ownerId) {
    return { ok: false, occupiedBy: cloneBotLock(lock) };
  }

  let stateChanged = false;
  const clearMusic = !role || role === 'music';
  const clearBridge = !role || role === 'voice_bridge';

  if (lock) {
    if (clearMusic) {
      lock.music = null;
    }
    if (clearBridge) {
      lock.voiceBridge = null;
    }
    if (!lock.music?.active && !lock.voiceBridge?.active) {
      session.activeBotLock = null;
    }
  }

  if (clearMusic) {
    const { state } = session;
    const hadMusicState =
      state.botConnected
      || (state.botKeyId ?? null) !== null
      || (state.botParticipantId ?? null) !== null;
    state.botConnected = false;
    state.botKeyId = null;
    state.botParticipantId = null;
    if (hadMusicState) {
      state.updatedAt = now;
      stateChanged = true;
    }
  }

  return { ok: true, stateChanged, state: cloneMusicState(session.state) };
}

export function releaseBotLocksForKey(
  keyId: string,
  now = Date.now(),
): Array<{ channelId: string; state: MusicPlayerState }> {
  const released: Array<{ channelId: string; state: MusicPlayerState }> = [];
  for (const [channelId, session] of sessions.entries()) {
    const lock = session.activeBotLock;
    if (!lock || lock.keyId !== keyId) continue;

    session.activeBotLock = null;
    const { state } = session;
    const wasMusicActive =
      state.botConnected
      || (state.botKeyId ?? null) !== null
      || (state.botParticipantId ?? null) !== null;
    state.botConnected = false;
    state.botKeyId = null;
    state.botParticipantId = null;
    if (wasMusicActive) {
      state.updatedAt = now;
      released.push({ channelId, state: cloneMusicState(state) });
    }
  }
  return released;
}

export function enqueueMusicTrack(
  channelId: string,
  input: {
    url: string;
    title?: string;
    artist?: string | null;
    source?: MusicSourceKind;
    durationSec?: number | null;
    thumbnailUrl?: string | null;
    playNext?: boolean;
    requestedByUserId: string;
    requestedByName: string;
  },
  listenerCount: number,
): MusicPlayerState {
  const session = getOrCreateSession(channelId, listenerCount);
  const { state } = session;

  const trimmedUrl = input.url.trim();
  const track: MusicTrack = {
    id: crypto.randomBytes(8).toString('hex'),
    title: (input.title?.trim() || trimmedUrl).slice(0, 140),
    artist: input.artist?.trim() ? input.artist.trim().slice(0, 100) : null,
    source: inferMusicSource(trimmedUrl, input.source),
    url: trimmedUrl,
    durationSec: typeof input.durationSec === 'number' && Number.isFinite(input.durationSec) && input.durationSec > 0
      ? Math.round(input.durationSec)
      : null,
    thumbnailUrl: input.thumbnailUrl?.trim() || null,
    requestedByUserId: input.requestedByUserId,
    requestedByName: input.requestedByName.slice(0, 64),
    addedAt: Date.now(),
  };

  if (!state.currentTrack) {
    state.currentTrack = track;
    state.status = 'playing';
    state.positionSec = 0;
    state.skipVotes = [];
    state.pauseVotes = [];
    state.stopVotes = [];
  } else if (state.queue.length < MAX_QUEUE_LENGTH) {
    if (input.playNext) {
      state.queue.unshift(track);
    } else {
      state.queue.push(track);
    }
  }
  prunePlayNextVotes(state);
  state.updatedAt = Date.now();
  pushCommand(session, 'play', input.requestedByUserId, { track, playNext: Boolean(input.playNext) });

  return getMusicState(channelId, listenerCount);
}

export function toggleMusicVote(
  channelId: string,
  userId: string,
  action: MusicVoteAction,
  listenerCount: number,
  trackId?: string,
): { state: MusicPlayerState; triggered: boolean; requiredVotes: number } {
  const session = getOrCreateSession(channelId, listenerCount);
  const { state } = session;
  const required = requiredSkipVotes(listenerCount, state.voteSkipThresholdPct);

  if (action === 'play_next') {
    if (!trackId) {
      return { state: getMusicState(channelId, listenerCount), triggered: false, requiredVotes: required };
    }
    const queueIdx = state.queue.findIndex((t) => t.id === trackId);
    if (queueIdx <= 0) {
      return { state: getMusicState(channelId, listenerCount), triggered: false, requiredVotes: required };
    }

    state.playNextVotes ??= {};
    const voters = state.playNextVotes[trackId] ?? [];
    const voterIdx = voters.indexOf(userId);
    if (voterIdx >= 0) {
      voters.splice(voterIdx, 1);
    } else {
      voters.push(userId);
    }
    if (voters.length === 0) {
      delete state.playNextVotes[trackId];
    } else {
      state.playNextVotes[trackId] = voters;
    }
    state.updatedAt = Date.now();

    if (voters.length >= required) {
      const [promoted] = state.queue.splice(queueIdx, 1);
      if (promoted) {
        state.queue.unshift(promoted);
      }
      prunePlayNextVotes(state);
      state.updatedAt = Date.now();
      pushCommand(session, 'queue_play_next', userId, { trackId, toIndex: 0 });
      return { state: getMusicState(channelId, listenerCount), triggered: true, requiredVotes: required };
    }

    return { state: getMusicState(channelId, listenerCount), triggered: false, requiredVotes: required };
  }

  if (!state.currentTrack) {
    return { state: getMusicState(channelId, listenerCount), triggered: false, requiredVotes: required };
  }

  state.pauseVotes ??= [];
  state.stopVotes ??= [];

  const list = action === 'skip'
    ? state.skipVotes
    : action === 'pause'
      ? state.pauseVotes
      : state.stopVotes;

  const idx = list.indexOf(userId);
  if (idx >= 0) {
    list.splice(idx, 1);
  } else {
    list.push(userId);
  }
  state.updatedAt = Date.now();

  if (list.length >= required) {
    if (action === 'skip') {
      advanceTrack(session, userId);
    } else if (action === 'pause') {
      state.pauseVotes = [];
      if (state.status === 'playing') {
        state.status = 'paused';
        pushCommand(session, 'pause', userId);
      } else {
        state.status = 'playing';
        pushCommand(session, 'resume', userId);
      }
      state.updatedAt = Date.now();
    } else {
      recordTrackInHistory(state, state.currentTrack);
      state.currentTrack = null;
      state.queue = [];
      state.skipVotes = [];
      state.pauseVotes = [];
      state.stopVotes = [];
      state.playNextVotes = {};
      state.positionSec = 0;
      state.status = 'idle';
      state.updatedAt = Date.now();
      pushCommand(session, 'stop', userId);
    }
    return { state: getMusicState(channelId, listenerCount), triggered: true, requiredVotes: required };
  }

  return { state: getMusicState(channelId, listenerCount), triggered: false, requiredVotes: required };
}

export function toggleVoteSkip(
  channelId: string,
  userId: string,
  listenerCount: number,
): { state: MusicPlayerState; skipped: boolean; requiredVotes: number } {
  const res = toggleMusicVote(channelId, userId, 'skip', listenerCount);
  return { state: res.state, skipped: res.triggered, requiredVotes: res.requiredVotes };
}

export function updateMusicSettings(
  channelId: string,
  voteSkipThresholdPct: number,
  issuedByUserId: string,
  listenerCount: number,
): { state: MusicPlayerState; skipped: boolean } {
  const session = getOrCreateSession(channelId, listenerCount);
  const { state } = session;
  state.voteSkipThresholdPct = clampVoteSkipPct(voteSkipThresholdPct);
  state.updatedAt = Date.now();

  const required = requiredSkipVotes(listenerCount, state.voteSkipThresholdPct);
  let skipped = false;
  if (state.currentTrack && state.skipVotes.length >= required) {
    advanceTrack(session, issuedByUserId);
    skipped = true;
  }

  prunePlayNextVotes(state);
  let bestTrackId: string | null = null;
  let bestCount = 0;
  for (const [trackId, voters] of Object.entries(state.playNextVotes ?? {})) {
    if (voters.length >= required && voters.length > bestCount) {
      const idx = state.queue.findIndex((t) => t.id === trackId);
      if (idx > 0) {
        bestTrackId = trackId;
        bestCount = voters.length;
      }
    }
  }
  if (bestTrackId) {
    const idx = state.queue.findIndex((t) => t.id === bestTrackId);
    if (idx > 0) {
      const [promoted] = state.queue.splice(idx, 1);
      if (promoted) {
        state.queue.unshift(promoted);
      }
      prunePlayNextVotes(state);
      state.updatedAt = Date.now();
      pushCommand(session, 'queue_play_next', issuedByUserId, { trackId: bestTrackId, toIndex: 0 });
    }
  }

  return { state: getMusicState(channelId, listenerCount), skipped };
}

export function applyMusicControl(
  channelId: string,
  issuedByUserId: string,
  action: MusicControlAction,
  value: number | string | undefined,
  listenerCount: number,
): MusicPlayerState {
  const session = getOrCreateSession(channelId, listenerCount);
  const { state } = session;

  switch (action) {
    case 'pause':
      if (state.currentTrack) state.status = 'paused';
      pushCommand(session, 'pause', issuedByUserId);
      break;
    case 'resume':
      if (state.currentTrack) state.status = 'playing';
      pushCommand(session, 'resume', issuedByUserId);
      break;
    case 'skip':
      advanceTrack(session, issuedByUserId);
      return getMusicState(channelId, listenerCount);
    case 'stop':
      recordTrackInHistory(state, state.currentTrack);
      state.currentTrack = null;
      state.queue = [];
      state.skipVotes = [];
      state.pauseVotes = [];
      state.stopVotes = [];
      state.playNextVotes = {};
      state.positionSec = 0;
      state.status = 'idle';
      pushCommand(session, 'stop', issuedByUserId);
      break;
    case 'volume': {
      const vol = typeof value === 'number' && Number.isFinite(value)
        ? Math.max(0, Math.min(100, Math.round(value)))
        : state.volume;
      state.volume = vol;
      pushCommand(session, 'volume', issuedByUserId, { volume: vol });
      break;
    }
    case 'loop': {
      const mode: MusicLoopMode = value === 'track' || value === 'queue' || value === 'off' ? value : 'off';
      state.loopMode = mode;
      pushCommand(session, 'loop', issuedByUserId, { loopMode: mode });
      break;
    }
    case 'seek': {
      const sec = typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
      state.positionSec = sec;
      pushCommand(session, 'seek', issuedByUserId, { positionSec: sec });
      break;
    }
    case 'queue_remove': {
      if (typeof value === 'string') {
        state.queue = state.queue.filter((t) => t.id !== value);
        prunePlayNextVotes(state);
        pushCommand(session, 'queue_remove', issuedByUserId, { trackId: value });
      }
      break;
    }
    case 'queue_move': {
      if (typeof value === 'string') {
        const sep = value.lastIndexOf(':');
        if (sep > 0) {
          const trackId = value.slice(0, sep);
          const rawIndex = Number(value.slice(sep + 1));
          const fromIdx = state.queue.findIndex((t) => t.id === trackId);
          if (fromIdx >= 0 && Number.isInteger(rawIndex)) {
            const toIdx = Math.max(0, Math.min(state.queue.length - 1, rawIndex));
            if (fromIdx !== toIdx) {
              const [item] = state.queue.splice(fromIdx, 1);
              if (item) state.queue.splice(toIdx, 0, item);
              prunePlayNextVotes(state);
              pushCommand(session, 'queue_move', issuedByUserId, { trackId, toIndex: toIdx });
            }
          }
        }
      }
      break;
    }
    case 'queue_play_next': {
      if (typeof value === 'string') {
        const fromIdx = state.queue.findIndex((t) => t.id === value);
        if (fromIdx > 0) {
          const [item] = state.queue.splice(fromIdx, 1);
          if (item) state.queue.unshift(item);
          prunePlayNextVotes(state);
          pushCommand(session, 'queue_play_next', issuedByUserId, { trackId: value, toIndex: 0 });
        }
      }
      break;
    }
    case 'queue_jump': {
      if (typeof value === 'string') {
        const idx = state.queue.findIndex((t) => t.id === value);
        if (idx >= 0) {
          const [track] = state.queue.splice(idx, 1);
          if (track) {
            recordTrackInHistory(state, state.currentTrack);
            if (state.loopMode === 'queue' && state.currentTrack) {
              state.queue.push(state.currentTrack);
            }
            state.currentTrack = track;
            state.status = 'playing';
            state.positionSec = 0;
            state.skipVotes = [];
            state.pauseVotes = [];
            state.stopVotes = [];
            prunePlayNextVotes(state);
            pushCommand(session, 'queue_jump', issuedByUserId, {
              trackId: track.id,
              nextTrackId: track.id,
              url: track.url,
            });
          }
        }
      }
      break;
    }
    case 'queue_shuffle': {
      if (state.queue.length > 1) {
        for (let i = state.queue.length - 1; i > 0; i--) {
          const j = crypto.randomInt(0, i + 1);
          const tmp = state.queue[i]!;
          state.queue[i] = state.queue[j]!;
          state.queue[j] = tmp;
        }
        prunePlayNextVotes(state);
        pushCommand(session, 'queue_shuffle', issuedByUserId, {
          orderIds: state.queue.map((t) => t.id),
        });
      }
      break;
    }
    case 'queue_clear':
      state.queue = [];
      prunePlayNextVotes(state);
      pushCommand(session, 'queue_clear', issuedByUserId);
      break;
    case 'history_clear':
      state.history = [];
      pushCommand(session, 'history_clear', issuedByUserId);
      break;
  }

  state.updatedAt = Date.now();
  return getMusicState(channelId, listenerCount);
}

export function applyBotStateReport(
  channelId: string,
  patch: Partial<{
    botConnected: boolean;
    botName: string;
    status: MusicPlaybackStatus;
    currentTrack: MusicTrack | null;
    positionSec: number;
    volume: number;
    loopMode: MusicLoopMode;
    queue: MusicTrack[];
  }>,
  listenerCount: number,
  caller?: BotCallerIdentity,
  opts?: { now?: number },
): MusicPlayerState {
  const now = opts?.now ?? Date.now();
  const session = getOrCreateSession(channelId, listenerCount);
  pruneExpiredBotLock(session, now);
  const { state } = session;
  const prevTrack = state.currentTrack;
  const prevTrackId = prevTrack?.id ?? null;
  const hasPendingCommands = session.commands.length > 0;

  if (typeof patch.botConnected === 'boolean') state.botConnected = patch.botConnected;
  if (typeof patch.botName === 'string' && patch.botName.trim()) {
    state.botName = patch.botName.trim().slice(0, 64);
    if (session.activeBotLock && (!caller || session.activeBotLock.ownerId === caller.ownerId)) {
      session.activeBotLock.botName = state.botName;
    }
  }

  if (caller) {
    if (patch.botConnected === true) {
      if (!session.activeBotLock) {
        session.activeBotLock = {
          ownerId: caller.ownerId,
          keyId: caller.keyId,
          botName: state.botName || caller.defaultName || 'Balacopapo Música',
          lastSeenAt: now,
          music: { active: true, connected: true, tokenIssuedAt: null },
          voiceBridge: null,
        };
      } else if (session.activeBotLock.ownerId === caller.ownerId) {
        session.activeBotLock.lastSeenAt = now;
        session.activeBotLock.music = {
          active: true,
          connected: true,
          tokenIssuedAt: session.activeBotLock.music?.tokenIssuedAt ?? null,
        };
      }
      state.botKeyId = caller.keyId;
      state.botParticipantId = buildBotParticipantId(channelId, caller.keyId);
    } else if (patch.botConnected === false) {
      const lock = session.activeBotLock;
      if (lock && lock.ownerId === caller.ownerId) {
        const musicLock = lock.music;
        if (musicLock) {
          const activePatch = isActiveBotStatePatch(patch);
          const shouldClearMusic =
            musicLock.connected === true
            || (musicLock.tokenIssuedAt !== null
              ? now - musicLock.tokenIssuedAt > PRE_CONNECT_GRACE_MS
              : !activePatch);
          if (shouldClearMusic) {
            lock.music = null;
            state.botKeyId = null;
            state.botParticipantId = null;
            if (!lock.voiceBridge?.active) {
              session.activeBotLock = null;
            }
          } else {
            lock.lastSeenAt = now;
            state.botKeyId = caller.keyId;
            state.botParticipantId = buildBotParticipantId(channelId, caller.keyId);
          }
        } else {
          state.botKeyId = null;
          state.botParticipantId = null;
        }
      } else if (!lock) {
        state.botKeyId = null;
        state.botParticipantId = null;
      }
    } else if (session.activeBotLock && session.activeBotLock.ownerId === caller.ownerId) {
      session.activeBotLock.lastSeenAt = now;
    }
  }

  if (!hasPendingCommands) {
    if (patch.status === 'idle' || patch.status === 'playing' || patch.status === 'paused') state.status = patch.status;
    if (patch.currentTrack !== undefined) state.currentTrack = patch.currentTrack;
    if (typeof patch.positionSec === 'number' && Number.isFinite(patch.positionSec)) {
      state.positionSec = Math.max(0, Math.floor(patch.positionSec));
    }
    if (typeof patch.volume === 'number' && Number.isFinite(patch.volume)) {
      state.volume = Math.max(0, Math.min(100, Math.round(patch.volume)));
    }
    if (patch.loopMode === 'off' || patch.loopMode === 'track' || patch.loopMode === 'queue') {
      state.loopMode = patch.loopMode;
    }
    if (Array.isArray(patch.queue)) {
      state.queue = patch.queue.slice(0, MAX_QUEUE_LENGTH);
    }
  } else if (
    typeof patch.positionSec === 'number'
    && Number.isFinite(patch.positionSec)
    && state.currentTrack !== null
    && (patch.currentTrack === undefined || patch.currentTrack?.id === state.currentTrack.id)
  ) {
    state.positionSec = Math.max(0, Math.floor(patch.positionSec));
  }

  // Record finished track in history and clear track votes automatically whenever the current track changes.
  if ((state.currentTrack?.id ?? null) !== prevTrackId) {
    if (prevTrack) {
      recordTrackInHistory(state, prevTrack, now);
    }
    state.skipVotes = [];
    state.pauseVotes = [];
    state.stopVotes = [];
  }
  prunePlayNextVotes(state);
  state.updatedAt = now;
  return getMusicState(channelId, listenerCount, { now });
}

export function drainBotCommands(channelId: string): MusicBotCommand[] {
  const session = sessions.get(channelId);
  if (!session || session.commands.length === 0) return [];
  return session.commands.splice(0);
}

export function resetMusicSessionsForTests(): void {
  sessions.clear();
}
