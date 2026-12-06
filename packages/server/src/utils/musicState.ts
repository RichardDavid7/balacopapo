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

interface ChannelMusicSession {
  state: MusicPlayerState;
  commands: MusicBotCommand[];
}

const DEFAULT_VOTE_SKIP_PCT = 50;
const MAX_QUEUE_LENGTH = 100;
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

function getOrCreateSession(channelId: string, listenerCount: number): ChannelMusicSession {
  let session = sessions.get(channelId);
  if (!session) {
    session = {
      state: {
        channelId,
        botConnected: false,
        botName: 'Balacopapo Música',
        status: 'idle',
        currentTrack: null,
        positionSec: 0,
        updatedAt: Date.now(),
        volume: 80,
        loopMode: 'off',
        queue: [],
        voteSkipThresholdPct: DEFAULT_VOTE_SKIP_PCT,
        skipVotes: [],
        pauseVotes: [],
        stopVotes: [],
        playNextVotes: {},
        listenerCount: Math.max(0, listenerCount),
      },
      commands: [],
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
  state.updatedAt = Date.now();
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

export function getMusicState(channelId: string, listenerCount: number): MusicPlayerState {
  const session = getOrCreateSession(channelId, listenerCount);
  const playNextVotes: Record<string, string[]> = {};
  for (const [trackId, voters] of Object.entries(session.state.playNextVotes ?? {})) {
    playNextVotes[trackId] = [...voters];
  }
  return {
    ...session.state,
    queue: [...session.state.queue],
    skipVotes: [...session.state.skipVotes],
    pauseVotes: [...(session.state.pauseVotes ?? [])],
    stopVotes: [...(session.state.stopVotes ?? [])],
    playNextVotes,
  };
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
): MusicPlayerState {
  const session = getOrCreateSession(channelId, listenerCount);
  const { state } = session;
  const prevTrackId = state.currentTrack?.id ?? null;
  const hasPendingCommands = session.commands.length > 0;

  if (typeof patch.botConnected === 'boolean') state.botConnected = patch.botConnected;
  if (typeof patch.botName === 'string' && patch.botName.trim()) state.botName = patch.botName.trim().slice(0, 64);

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

  // Clear track votes automatically whenever the current track changes.
  if ((state.currentTrack?.id ?? null) !== prevTrackId) {
    state.skipVotes = [];
    state.pauseVotes = [];
    state.stopVotes = [];
  }
  prunePlayNextVotes(state);
  state.updatedAt = Date.now();
  return getMusicState(channelId, listenerCount);
}

export function drainBotCommands(channelId: string): MusicBotCommand[] {
  const session = sessions.get(channelId);
  if (!session || session.commands.length === 0) return [];
  return session.commands.splice(0);
}

export function resetMusicSessionsForTests(): void {
  sessions.clear();
}
