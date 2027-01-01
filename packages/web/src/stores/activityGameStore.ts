import { create } from 'zustand';
import i18n from '../i18n';
import { getActiveRoom } from '../hooks/useLiveKit';
import { useActivityStore } from './activityStore';
import { useAuthStore } from './authStore';
import {
  encodeActivityMessage,
  type ActivityGameId,
  type ActivityMessage,
  type ActivityMoveMessage,
  type ActivityResetMessage,
  type ActivityVoteKind,
} from '../utils/activityProtocol';

export function getRequiredActivityVotes(playerCount: number): number {
  return Math.max(1, Math.ceil(Math.max(1, playerCount) * 0.6));
}

export interface ActiveGamePlayer {
  gameId: ActivityGameId;
  userName: string;
  startedAt: number;
}

let publishedCallActivityName: string | null = null;

function syncCallGameRichPresence(gameId: ActivityGameId | null): void {
  const activityStore = useActivityStore.getState();
  if (gameId) {
    const gameName = i18n.t(`voice:activities.games.${gameId}.name`, { defaultValue: gameId });
    const details = i18n.t('voice:activities.title', { defaultValue: 'Call Activities' });
    publishedCallActivityName = gameName;
    activityStore.pushActivities([
      {
        type: 'playing',
        name: gameName,
        details,
        timestamps: { start: Date.now() },
      },
    ]);
  } else if (publishedCallActivityName) {
    const current = activityStore.myActivities;
    const isStillOurGame =
      Array.isArray(current) &&
      current.length === 1 &&
      current[0]?.type === 'playing' &&
      current[0]?.name === publishedCallActivityName;
    publishedCallActivityName = null;
    if (isStillOurGame) {
      activityStore.pushActivities([]);
    }
  }
}

export interface SessionPlayer {
  userId: string;
  userName: string;
}

export const GAME_MAX_PLAYERS: Record<ActivityGameId, number> = {
  domino: 4,
  uno: 6,
  blackjack: 6,
  gartic: 8,
  garticphone: 8,
  whiteboard: 16,
  snake: 8,
  plane1943: 4,
  tank1990: 4,
  tictactoe: 2,
  battleship: 2,
  checkers: 2,
  chess: 2,
  tetris: 2,
};

function upsertPlayer(list: SessionPlayer[], player: SessionPlayer): SessionPlayer[] {
  if (list.some((p) => p.userId === player.userId)) {
    return list.map((p) => (p.userId === player.userId ? player : p));
  }
  return [...list, player];
}

export interface ActivitySession {
  sessionId: string;
  gameId: ActivityGameId;
  hostId: string;
  hostName: string;
  guestId: string | null;
  guestName: string | null;
  players: SessionPlayer[];
  role: 'host' | 'guest' | 'solo' | 'spectator';
}

export interface ActivityInvite {
  sessionId: string;
  gameId: ActivityGameId;
  hostId: string;
  hostName: string;
  players: SessionPlayer[];
  createdAt: number;
}

export interface LeaderboardEntry {
  userId: string;
  userName: string;
  avatar?: string | null;
  score: number;
  updatedAt: number;
}

const activeRunTokens: Partial<Record<ActivityGameId, string>> = {};
const lastSubmittedScore: Partial<Record<ActivityGameId, { score: number; at: number }>> = {};

interface PersistentLeaderboardRow {
  userId: string;
  userName: string;
  avatar?: string | null;
  score: number;
  achievedAt: number;
}

interface PersistentLeaderboardResponse {
  monthKey: string;
  monthly: Record<string, PersistentLeaderboardRow[]>;
  allTime: Record<string, PersistentLeaderboardRow[]>;
}

async function activityApiRequest<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T | null> {
  const token = useAuthStore.getState().token;
  if (!token) return null;
  const res = await fetch(path, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) return null;
  return (await res.json()) as T;
}

async function requestSignedRunToken(gameId: ActivityGameId): Promise<void> {
  try {
    const res = await activityApiRequest<{ runToken: string; startedAt: number }>(
      'POST',
      '/api/activities/runs/start',
      { gameId },
    );
    if (res?.runToken) {
      activeRunTokens[gameId] = res.runToken;
      lastSubmittedScore[gameId] = { score: 0, at: 0 };
    }
  } catch {
    // Offline or older server without /api/activities — graceful fallback to call-only leaderboard
  }
}

type MoveListener = (msg: ActivityMoveMessage) => void;
type ResetListener = (msg: ActivityResetMessage) => void;

const moveListeners = new Set<MoveListener>();
const resetListeners = new Set<ResetListener>();

export function subscribeActivityMove(fn: MoveListener): () => void {
  moveListeners.add(fn);
  return () => {
    moveListeners.delete(fn);
  };
}

export function subscribeActivityReset(fn: ResetListener): () => void {
  resetListeners.add(fn);
  return () => {
    resetListeners.delete(fn);
  };
}

export function publishActivityMessage(msg: ActivityMessage): void {
  const room = getActiveRoom();
  if (!room) return;
  try {
    const encoded = encodeActivityMessage(msg);
    const bytes = new Uint8Array(encoded.byteLength);
    bytes.set(encoded);
    void room.localParticipant.publishData(bytes, { reliable: true });
  } catch {
    // Best-effort DataChannel publish
  }
}

interface ActivityGameState {
  modalOpen: boolean;
  fullscreen: boolean;
  lobbyView: boolean;
  activeGameId: ActivityGameId | null;
  session: ActivitySession | null;
  votes: { restart: string[]; next_round: string[] };
  invites: Record<string, ActivityInvite>;
  queues: Partial<Record<ActivityGameId, SessionPlayer[]>>;
  activePlayers: Record<string, ActiveGamePlayer>;
  leaderboard: Partial<Record<ActivityGameId, LeaderboardEntry[]>>;
  monthlyLeaderboard: Partial<Record<ActivityGameId, LeaderboardEntry[]>>;
  allTimeLeaderboard: Partial<Record<ActivityGameId, LeaderboardEntry[]>>;
  leaderboardMonthKey: string | null;

  setModalOpen: (open: boolean) => void;
  setFullscreen: (fullscreen: boolean) => void;
  toggleFullscreen: () => void;
  setLobbyView: (lobby: boolean) => void;
  toggleModal: () => void;
  fetchPersistentLeaderboards: (gameId?: ActivityGameId) => Promise<void>;
  openSoloGame: (gameId: ActivityGameId, userId: string, userName: string) => void;
  hostMultiplayerGame: (gameId: ActivityGameId, userId: string, userName: string) => void;
  joinInvite: (sessionId: string, userId: string, userName: string) => void;
  watchRoom: (sessionId: string) => void;
  removePlayer: (userId: string) => void;
  joinQueue: (gameId: ActivityGameId, userId: string, userName: string) => void;
  leaveQueue: (gameId: ActivityGameId, userId: string) => void;
  sendMove: (payload: Record<string, unknown>, senderId: string) => void;
  sendReset: (senderId: string, kind?: ActivityVoteKind) => void;
  castVote: (kind: ActivityVoteKind, senderId: string) => void;
  reportScore: (gameId: ActivityGameId, userId: string, userName: string, score: number) => void;
  leaveGame: (senderId?: string) => void;
  handleIncomingMessage: (msg: ActivityMessage, senderUserId: string, senderName: string) => void;
  resetOnDisconnect: () => void;
}

function upsertScore(
  current: Partial<Record<ActivityGameId, LeaderboardEntry[]>>,
  gameId: ActivityGameId,
  entry: LeaderboardEntry,
): Partial<Record<ActivityGameId, LeaderboardEntry[]>> {
  const list = [...(current[gameId] ?? [])];
  const idx = list.findIndex((e) => e.userId === entry.userId);
  if (idx >= 0) {
    const existing = list[idx];
    if (existing && entry.score > existing.score) {
      list[idx] = entry;
    } else {
      return current;
    }
  } else {
    list.push(entry);
  }
  list.sort((a, b) => b.score - a.score);
  return { ...current, [gameId]: list.slice(0, 10) };
}

export const useActivityGameStore = create<ActivityGameState>((set, get) => ({
  modalOpen: false,
  fullscreen: false,
  lobbyView: true,
  activeGameId: null,
  session: null,
  votes: { restart: [], next_round: [] },
  invites: {},
  queues: {},
  activePlayers: {},
  leaderboard: {},
  monthlyLeaderboard: {},
  allTimeLeaderboard: {},
  leaderboardMonthKey: null,

  setModalOpen: (open) => set(() => ({ modalOpen: open, ...(open ? {} : { fullscreen: false }) })),
  setFullscreen: (fullscreen) => set({ fullscreen }),
  toggleFullscreen: () => set((s) => ({ fullscreen: !s.fullscreen })),
  setLobbyView: (lobby) => set({ lobbyView: lobby }),
  toggleModal: () => set((s) => ({ modalOpen: !s.modalOpen, ...(s.modalOpen ? { fullscreen: false } : {}) })),

  fetchPersistentLeaderboards: async (gameId) => {
    try {
      const url = gameId
        ? `/api/activities/leaderboard?gameId=${encodeURIComponent(gameId)}`
        : '/api/activities/leaderboard';
      const data = await activityApiRequest<PersistentLeaderboardResponse>('GET', url);
      if (!data) return;
      const toEntries = (map: Record<string, PersistentLeaderboardRow[]> | undefined) => {
        const out: Partial<Record<ActivityGameId, LeaderboardEntry[]>> = {};
        for (const [gid, rows] of Object.entries(map ?? {})) {
          out[gid as ActivityGameId] = rows.map((r) => ({
            userId: r.userId,
            userName: r.userName,
            avatar: r.avatar ?? null,
            score: r.score,
            updatedAt: r.achievedAt,
          }));
        }
        return out;
      };
      set((state) => ({
        leaderboardMonthKey: data.monthKey,
        monthlyLeaderboard: gameId
          ? { ...state.monthlyLeaderboard, ...toEntries(data.monthly) }
          : toEntries(data.monthly),
        allTimeLeaderboard: gameId
          ? { ...state.allTimeLeaderboard, ...toEntries(data.allTime) }
          : toEntries(data.allTime),
      }));
    } catch {
      // Older server without persistent leaderboard route
    }
  },

  openSoloGame: (gameId, userId, userName) => {
    const prev = get().session;
    if (prev && prev.role !== 'solo') {
      publishActivityMessage({
        type: 'activity_leave',
        gameId: prev.gameId,
        sessionId: prev.sessionId,
        senderId: userId,
      });
    }
    set((state) => ({
      modalOpen: true,
      lobbyView: false,
      activeGameId: gameId,
      activePlayers: {
        ...state.activePlayers,
        [userId]: { gameId, userName, startedAt: Date.now() },
      },
      session: {
        sessionId: `solo:${gameId}:${Date.now()}`,
        gameId,
        hostId: userId,
        hostName: userName,
        guestId: null,
        guestName: null,
        players: [{ userId, userName }],
        role: 'solo',
      },
    }));
    syncCallGameRichPresence(gameId);
    void requestSignedRunToken(gameId);
  },

  hostMultiplayerGame: (gameId, userId, userName) => {
    const prev = get().session;
    if (prev && prev.role !== 'solo') {
      publishActivityMessage({
        type: 'activity_leave',
        gameId: prev.gameId,
        sessionId: prev.sessionId,
        senderId: userId,
      });
    }
    const randBytes = new Uint8Array(6);
    crypto.getRandomValues(randBytes);
    const randSuffix = Array.from(randBytes, (b) => b.toString(16).padStart(2, '0')).join('');
    const sessionId = `${gameId}:${Date.now()}:${randSuffix}`;
    set((state) => ({
      modalOpen: true,
      lobbyView: false,
      activeGameId: gameId,
      activePlayers: {
        ...state.activePlayers,
        [userId]: { gameId, userName, startedAt: Date.now() },
      },
      session: {
        sessionId,
        gameId,
        hostId: userId,
        hostName: userName,
        guestId: null,
        guestName: null,
        players: [{ userId, userName }],
        role: 'host',
      },
    }));
    syncCallGameRichPresence(gameId);
    void requestSignedRunToken(gameId);
    publishActivityMessage({
      type: 'activity_announce',
      gameId,
      sessionId,
      hostId: userId,
      hostName: userName,
    });
  },

  joinInvite: (sessionId, userId, userName) => {
    const invite = get().invites[sessionId];
    if (!invite) return;
    const maxPlayers = GAME_MAX_PLAYERS[invite.gameId] ?? 2;
    if (invite.players.length >= maxPlayers && !invite.players.some((p) => p.userId === userId)) return;
    const prev = get().session;
    if (prev && prev.role !== 'solo' && prev.sessionId !== sessionId) {
      publishActivityMessage({
        type: 'activity_leave',
        gameId: prev.gameId,
        sessionId: prev.sessionId,
        senderId: userId,
      });
    }
    const joinedPlayers = upsertPlayer(
      invite.players.length > 0 ? invite.players : [{ userId: invite.hostId, userName: invite.hostName }],
      { userId, userName },
    );
    const nextInvites = {
      ...get().invites,
      [sessionId]: { ...invite, players: joinedPlayers },
    };
    const nextQueues = { ...get().queues };
    if (nextQueues[invite.gameId]) {
      nextQueues[invite.gameId] = nextQueues[invite.gameId]!.filter((p) => p.userId !== userId);
    }
    set((state) => ({
      modalOpen: true,
      lobbyView: false,
      activeGameId: invite.gameId,
      invites: nextInvites,
      queues: nextQueues,
      activePlayers: {
        ...state.activePlayers,
        [userId]: { gameId: invite.gameId, userName, startedAt: Date.now() },
        [invite.hostId]: { gameId: invite.gameId, userName: invite.hostName, startedAt: invite.createdAt },
      },
      session: {
        sessionId: invite.sessionId,
        gameId: invite.gameId,
        hostId: invite.hostId,
        hostName: invite.hostName,
        guestId: userId,
        guestName: userName,
        players: joinedPlayers,
        role: 'guest',
      },
    }));
    syncCallGameRichPresence(invite.gameId);
    void requestSignedRunToken(invite.gameId);
    publishActivityMessage({
      type: 'activity_join',
      gameId: invite.gameId,
      sessionId: invite.sessionId,
      guestId: userId,
      guestName: userName,
    });
  },

  watchRoom: (sessionId) => {
    const invite = get().invites[sessionId];
    if (!invite) return;
    set({
      modalOpen: true,
      lobbyView: false,
      activeGameId: invite.gameId,
      session: {
        sessionId: invite.sessionId,
        gameId: invite.gameId,
        hostId: invite.hostId,
        hostName: invite.hostName,
        guestId: invite.players[1]?.userId ?? null,
        guestName: invite.players[1]?.userName ?? null,
        players: invite.players,
        role: 'spectator',
      },
    });
  },

  removePlayer: (userId) => {
    set((state) => {
      const nextPlayers = { ...state.activePlayers };
      delete nextPlayers[userId];
      const nextQueues: Partial<Record<ActivityGameId, SessionPlayer[]>> = {};
      for (const [gid, list] of Object.entries(state.queues)) {
        if (list) nextQueues[gid as ActivityGameId] = list.filter((p) => p.userId !== userId);
      }
      const nextInvites: Record<string, ActivityInvite> = {};
      for (const [sid, inv] of Object.entries(state.invites)) {
        if (inv.hostId === userId) continue;
        const rem = inv.players.filter((p) => p.userId !== userId);
        if (rem.length > 0) nextInvites[sid] = { ...inv, players: rem };
      }
      return { activePlayers: nextPlayers, queues: nextQueues, invites: nextInvites };
    });
  },

  joinQueue: (gameId, userId, userName) => {
    const state = get();
    const curQueue = state.queues[gameId] ?? [];
    const othersWaiting = curQueue.filter((p) => p.userId !== userId);
    if (othersWaiting.length > 0) {
      // Match found! Remove matched players from queue and host a fresh table immediately.
      const nextQueues = { ...state.queues, [gameId]: [] };
      set({ queues: nextQueues });
      publishActivityMessage({ type: 'activity_queue_leave', gameId, userId });
      get().hostMultiplayerGame(gameId, userId, userName);
      return;
    }
    const updated = upsertPlayer(curQueue, { userId, userName });
    set({ queues: { ...state.queues, [gameId]: updated } });
    publishActivityMessage({ type: 'activity_queue_join', gameId, userId, userName });
  },

  leaveQueue: (gameId, userId) => {
    const state = get();
    const curQueue = state.queues[gameId] ?? [];
    set({ queues: { ...state.queues, [gameId]: curQueue.filter((p) => p.userId !== userId) } });
    publishActivityMessage({ type: 'activity_queue_leave', gameId, userId });
  },

  sendMove: (payload, senderId) => {
    const s = get().session;
    if (!s || s.role === 'solo' || s.role === 'spectator') return;
    publishActivityMessage({
      type: 'activity_move',
      gameId: s.gameId,
      sessionId: s.sessionId,
      senderId,
      payload,
    });
  },

  sendReset: (senderId, kind = 'next_round') => {
    const s = get().session;
    set({ votes: { restart: [], next_round: [] } });
    if (!s || s.role === 'solo') return;
    publishActivityMessage({
      type: 'activity_reset',
      gameId: s.gameId,
      sessionId: s.sessionId,
      senderId,
      kind,
    });
  },

  castVote: (kind, senderId) => {
    const state = get();
    const s = state.session;
    if (!s || s.role === 'spectator') return;

    const triggerLocalReset = () => {
      const msg: ActivityResetMessage = {
        type: 'activity_reset',
        gameId: s.gameId,
        sessionId: s.sessionId,
        senderId,
        kind,
      };
      for (const listener of resetListeners) listener(msg);
    };

    if (s.role === 'solo' || s.players.length <= 1) {
      set({ votes: { restart: [], next_round: [] } });
      triggerLocalReset();
      return;
    }

    const currentVoters = state.votes[kind];
    if (currentVoters.includes(senderId)) return;
    const nextVoters = [...currentVoters, senderId];
    const required = getRequiredActivityVotes(s.players.length);

    publishActivityMessage({
      type: 'activity_vote',
      gameId: s.gameId,
      sessionId: s.sessionId,
      senderId,
      vote: kind,
    });

    if (nextVoters.length >= required) {
      set({ votes: { restart: [], next_round: [] } });
      publishActivityMessage({
        type: 'activity_reset',
        gameId: s.gameId,
        sessionId: s.sessionId,
        senderId,
        kind,
      });
      triggerLocalReset();
    } else {
      set({
        votes: {
          ...state.votes,
          [kind]: nextVoters,
        },
      });
    }
  },

  reportScore: (gameId, userId, userName, score) => {
    if (score <= 0) return;
    const cleanScore = Math.floor(score);
    set((state) => ({
      leaderboard: upsertScore(state.leaderboard, gameId, {
        userId,
        userName,
        score: cleanScore,
        updatedAt: Date.now(),
      }),
    }));
    publishActivityMessage({
      type: 'activity_score',
      gameId,
      userId,
      userName,
      score: cleanScore,
    });

    // Persist validated score to server (anti-cheat signed runToken, throttled to >=1.5s)
    const runToken = activeRunTokens[gameId];
    const prevSub = lastSubmittedScore[gameId];
    const now = Date.now();
    if (runToken && (!prevSub || (cleanScore > prevSub.score && now - prevSub.at >= 1500))) {
      lastSubmittedScore[gameId] = { score: cleanScore, at: now };
      void activityApiRequest<{ accepted: boolean }>('POST', '/api/activities/scores', {
        gameId,
        score: cleanScore,
        runToken,
      })
        .then((res) => {
          if (res?.accepted) {
            void get().fetchPersistentLeaderboards(gameId);
          }
        })
        .catch(() => {
          // Ignore network / rate rejection silently
        });
    }
  },

  leaveGame: (senderId) => {
    const s = get().session;
    if (s && s.role !== 'solo' && s.role !== 'spectator' && senderId) {
      publishActivityMessage({
        type: 'activity_leave',
        gameId: s.gameId,
        sessionId: s.sessionId,
        senderId,
      });
    }
    set((state) => {
      const nextPlayers = { ...state.activePlayers };
      if (senderId) delete nextPlayers[senderId];
      else if (s?.role === 'host') delete nextPlayers[s.hostId];
      else if (s?.role === 'guest' && s.guestId) delete nextPlayers[s.guestId];
      else if (s?.role === 'solo') delete nextPlayers[s.hostId];
      return {
        activeGameId: null,
        session: null,
        votes: { restart: [], next_round: [] },
        lobbyView: true,
        activePlayers: nextPlayers,
      };
    });
    syncCallGameRichPresence(null);
  },

  handleIncomingMessage: (msg, senderUserId, senderName) => {
    const state = get();
    switch (msg.type) {
      case 'activity_announce': {
        const hostUid = senderUserId || msg.hostId;
        const hostLabel = senderName || msg.hostName;
        const existing = state.invites[msg.sessionId];
        const nextInvites = {
          ...state.invites,
          [msg.sessionId]: {
            sessionId: msg.sessionId,
            gameId: msg.gameId,
            hostId: hostUid,
            hostName: hostLabel,
            players: existing ? upsertPlayer(existing.players, { userId: hostUid, userName: hostLabel }) : [{ userId: hostUid, userName: hostLabel }],
            createdAt: existing?.createdAt ?? Date.now(),
          },
        };
        const curQueue = state.queues[msg.gameId] ?? [];
        const localQueued = curQueue.find((p) => p.userId !== hostUid);
        const nextQueues = {
          ...state.queues,
          [msg.gameId]: curQueue.filter((p) => p.userId !== hostUid),
        };
        set({
          invites: nextInvites,
          queues: nextQueues,
          activePlayers: {
            ...state.activePlayers,
            [hostUid]: { gameId: msg.gameId, userName: hostLabel, startedAt: Date.now() },
          },
        });
        // If we were waiting in queue for this game and aren't already in a match, auto-join!
        if (localQueued && !state.activeGameId) {
          get().joinInvite(msg.sessionId, localQueued.userId, localQueued.userName);
        }
        break;
      }
      case 'activity_join': {
        const guestUid = senderUserId || msg.guestId;
        const guestLabel = senderName || msg.guestName;
        const nextInvites = { ...state.invites };
        const existingInvite = nextInvites[msg.sessionId];
        if (existingInvite) {
          const updatedPlayers = upsertPlayer(existingInvite.players, { userId: guestUid, userName: guestLabel });
          nextInvites[msg.sessionId] = { ...existingInvite, players: updatedPlayers };
        }
        const nextQueues = { ...state.queues };
        if (nextQueues[msg.gameId]) {
          nextQueues[msg.gameId] = nextQueues[msg.gameId]!.filter((p) => p.userId !== guestUid);
        }
        const nextPlayers = {
          ...state.activePlayers,
          [guestUid]: { gameId: msg.gameId, userName: guestLabel, startedAt: Date.now() },
        };
        if (state.session && state.session.sessionId === msg.sessionId) {
          const updatedRoster = upsertPlayer(state.session.players, { userId: guestUid, userName: guestLabel });
          set({
            invites: nextInvites,
            queues: nextQueues,
            activePlayers: nextPlayers,
            session: {
              ...state.session,
              guestId: state.session.guestId ?? guestUid,
              guestName: state.session.guestName ?? guestLabel,
              players: updatedRoster,
            },
          });
          // Host broadcasts full roster so late joiners see everyone in the room
          if (state.session.role === 'host') {
            publishActivityMessage({
              type: 'activity_move',
              gameId: state.session.gameId,
              sessionId: state.session.sessionId,
              senderId: state.session.hostId,
              payload: { kind: '__roster', players: updatedRoster },
            });
          }
        } else {
          set({ invites: nextInvites, queues: nextQueues, activePlayers: nextPlayers });
        }
        break;
      }
      case 'activity_move': {
        const moverId = senderUserId || msg.senderId;
        if (moverId && state.activePlayers[moverId]?.gameId !== msg.gameId) {
          set({
            activePlayers: {
              ...state.activePlayers,
              [moverId]: {
                gameId: msg.gameId,
                userName: senderName || moverId,
                startedAt: Date.now(),
              },
            },
          });
        }
        if (
          state.session &&
          state.session.sessionId === msg.sessionId &&
          msg.payload.kind === '__roster' &&
          Array.isArray(msg.payload.players)
        ) {
          const validRoster: SessionPlayer[] = [];
          for (const raw of msg.payload.players) {
            if (raw && typeof raw === 'object' && typeof (raw as SessionPlayer).userId === 'string' && typeof (raw as SessionPlayer).userName === 'string') {
              validRoster.push({ userId: (raw as SessionPlayer).userId, userName: (raw as SessionPlayer).userName });
            }
          }
          if (validRoster.length > 0) {
            set({ session: { ...state.session, players: validRoster } });
          }
          break;
        }
        if (state.session && state.session.sessionId === msg.sessionId) {
          for (const listener of moveListeners) listener(msg);
        }
        break;
      }
      case 'activity_reset': {
        if (state.session && state.session.sessionId === msg.sessionId) {
          set({ votes: { restart: [], next_round: [] } });
          for (const listener of resetListeners) listener(msg);
        }
        break;
      }
      case 'activity_vote': {
        if (!state.session || state.session.sessionId !== msg.sessionId) break;
        const voterId = senderUserId || msg.senderId;
        if (!voterId) break;
        const currentVoters = state.votes[msg.vote];
        if (currentVoters.includes(voterId)) break;
        const nextVoters = [...currentVoters, voterId];
        const required = getRequiredActivityVotes(state.session.players.length);
        if (nextVoters.length >= required) {
          set({ votes: { restart: [], next_round: [] } });
          const resetMsg: ActivityResetMessage = {
            type: 'activity_reset',
            gameId: msg.gameId,
            sessionId: msg.sessionId,
            senderId: voterId,
            kind: msg.vote,
          };
          for (const listener of resetListeners) listener(resetMsg);
        } else {
          set({
            votes: {
              ...state.votes,
              [msg.vote]: nextVoters,
            },
          });
        }
        break;
      }
      case 'activity_leave': {
        const leaverId = senderUserId || msg.senderId;
        const nextInvites = { ...state.invites };
        const inv = nextInvites[msg.sessionId];
        if (inv) {
          if (leaverId === inv.hostId) {
            delete nextInvites[msg.sessionId];
          } else {
            const rem = inv.players.filter((p) => p.userId !== leaverId);
            if (rem.length === 0) delete nextInvites[msg.sessionId];
            else nextInvites[msg.sessionId] = { ...inv, players: rem };
          }
        }
        const nextPlayers = { ...state.activePlayers };
        if (leaverId) delete nextPlayers[leaverId];
        if (state.session && state.session.sessionId === msg.sessionId) {
          const remaining = state.session.players.filter((p) => p.userId !== leaverId);
          if (state.session.role === 'host') {
            const firstGuest = remaining.find((p) => p.userId !== state.session?.hostId) ?? null;
            set({
              invites: nextInvites,
              activePlayers: nextPlayers,
              session: {
                ...state.session,
                guestId: firstGuest?.userId ?? null,
                guestName: firstGuest?.userName ?? null,
                players: remaining,
              },
            });
          } else if (leaverId === state.session.hostId) {
            set({
              invites: nextInvites,
              activePlayers: nextPlayers,
              session: { ...state.session, players: remaining, role: 'solo' },
            });
          } else {
            set({
              invites: nextInvites,
              activePlayers: nextPlayers,
              session: { ...state.session, players: remaining },
            });
          }
        } else {
          set({ invites: nextInvites, activePlayers: nextPlayers });
        }
        break;
      }
      case 'activity_score': {
        set({
          leaderboard: upsertScore(state.leaderboard, msg.gameId, {
            userId: senderUserId || msg.userId,
            userName: senderName || msg.userName,
            score: msg.score,
            updatedAt: Date.now(),
          }),
        });
        break;
      }
      case 'activity_queue_join': {
        const uid = senderUserId || msg.userId;
        const uname = senderName || msg.userName;
        const cur = state.queues[msg.gameId] ?? [];
        set({ queues: { ...state.queues, [msg.gameId]: upsertPlayer(cur, { userId: uid, userName: uname }) } });
        break;
      }
      case 'activity_queue_leave': {
        const uid = senderUserId || msg.userId;
        const cur = state.queues[msg.gameId] ?? [];
        set({ queues: { ...state.queues, [msg.gameId]: cur.filter((p) => p.userId !== uid) } });
        break;
      }
    }
  },

  resetOnDisconnect: () => {
    syncCallGameRichPresence(null);
    set({
      modalOpen: false,
      activeGameId: null,
      session: null,
      votes: { restart: [], next_round: [] },
      invites: {},
      queues: {},
      activePlayers: {},
      leaderboard: {},
    });
  },
}));
