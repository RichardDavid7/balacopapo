import { create } from 'zustand';
import i18n from '../i18n';
import { getActiveRoom } from '../hooks/useLiveKit';
import { useActivityStore } from './activityStore';
import {
  encodeActivityMessage,
  type ActivityGameId,
  type ActivityMessage,
  type ActivityMoveMessage,
  type ActivityResetMessage,
} from '../utils/activityProtocol';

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

export interface ActivitySession {
  sessionId: string;
  gameId: ActivityGameId;
  hostId: string;
  hostName: string;
  guestId: string | null;
  guestName: string | null;
  role: 'host' | 'guest' | 'solo';
}

export interface ActivityInvite {
  sessionId: string;
  gameId: ActivityGameId;
  hostId: string;
  hostName: string;
  createdAt: number;
}

export interface LeaderboardEntry {
  userId: string;
  userName: string;
  score: number;
  updatedAt: number;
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
  activeGameId: ActivityGameId | null;
  session: ActivitySession | null;
  invites: Record<string, ActivityInvite>;
  activePlayers: Record<string, ActiveGamePlayer>;
  leaderboard: Partial<Record<ActivityGameId, LeaderboardEntry[]>>;

  setModalOpen: (open: boolean) => void;
  toggleModal: () => void;
  openSoloGame: (gameId: ActivityGameId, userId: string, userName: string) => void;
  hostMultiplayerGame: (gameId: ActivityGameId, userId: string, userName: string) => void;
  joinInvite: (sessionId: string, userId: string, userName: string) => void;
  sendMove: (payload: Record<string, unknown>, senderId: string) => void;
  sendReset: (senderId: string) => void;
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
  activeGameId: null,
  session: null,
  invites: {},
  activePlayers: {},
  leaderboard: {},

  setModalOpen: (open) => set({ modalOpen: open }),
  toggleModal: () => set((s) => ({ modalOpen: !s.modalOpen })),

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
        role: 'solo',
      },
    }));
    syncCallGameRichPresence(gameId);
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
    const sessionId = `${gameId}:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`;
    set((state) => ({
      modalOpen: true,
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
        role: 'host',
      },
    }));
    syncCallGameRichPresence(gameId);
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
    const prev = get().session;
    if (prev && prev.role !== 'solo' && prev.sessionId !== sessionId) {
      publishActivityMessage({
        type: 'activity_leave',
        gameId: prev.gameId,
        sessionId: prev.sessionId,
        senderId: userId,
      });
    }
    const nextInvites = { ...get().invites };
    delete nextInvites[sessionId];
    set((state) => ({
      modalOpen: true,
      activeGameId: invite.gameId,
      invites: nextInvites,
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
        role: 'guest',
      },
    }));
    syncCallGameRichPresence(invite.gameId);
    publishActivityMessage({
      type: 'activity_join',
      gameId: invite.gameId,
      sessionId: invite.sessionId,
      guestId: userId,
      guestName: userName,
    });
  },

  sendMove: (payload, senderId) => {
    const s = get().session;
    if (!s || s.role === 'solo') return;
    publishActivityMessage({
      type: 'activity_move',
      gameId: s.gameId,
      sessionId: s.sessionId,
      senderId,
      payload,
    });
  },

  sendReset: (senderId) => {
    const s = get().session;
    if (!s || s.role === 'solo') return;
    publishActivityMessage({
      type: 'activity_reset',
      gameId: s.gameId,
      sessionId: s.sessionId,
      senderId,
    });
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
  },

  leaveGame: (senderId) => {
    const s = get().session;
    if (s && s.role !== 'solo' && senderId) {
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
      return { activeGameId: null, session: null, activePlayers: nextPlayers };
    });
    syncCallGameRichPresence(null);
  },

  handleIncomingMessage: (msg, senderUserId, senderName) => {
    const state = get();
    switch (msg.type) {
      case 'activity_announce': {
        const hostUid = senderUserId || msg.hostId;
        const hostLabel = senderName || msg.hostName;
        const nextInvites = {
          ...state.invites,
          [msg.sessionId]: {
            sessionId: msg.sessionId,
            gameId: msg.gameId,
            hostId: hostUid,
            hostName: hostLabel,
            createdAt: Date.now(),
          },
        };
        set({
          invites: nextInvites,
          activePlayers: {
            ...state.activePlayers,
            [hostUid]: { gameId: msg.gameId, userName: hostLabel, startedAt: Date.now() },
          },
        });
        break;
      }
      case 'activity_join': {
        const guestUid = senderUserId || msg.guestId;
        const guestLabel = senderName || msg.guestName;
        const nextInvites = { ...state.invites };
        delete nextInvites[msg.sessionId];
        const nextPlayers = {
          ...state.activePlayers,
          [guestUid]: { gameId: msg.gameId, userName: guestLabel, startedAt: Date.now() },
        };
        if (state.session && state.session.sessionId === msg.sessionId && state.session.role === 'host') {
          set({
            invites: nextInvites,
            activePlayers: nextPlayers,
            session: {
              ...state.session,
              guestId: guestUid,
              guestName: guestLabel,
            },
          });
        } else {
          set({ invites: nextInvites, activePlayers: nextPlayers });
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
        if (state.session && state.session.sessionId === msg.sessionId) {
          for (const listener of moveListeners) listener(msg);
        }
        break;
      }
      case 'activity_reset': {
        if (state.session && state.session.sessionId === msg.sessionId) {
          for (const listener of resetListeners) listener(msg);
        }
        break;
      }
      case 'activity_leave': {
        const leaverId = senderUserId || msg.senderId;
        const nextInvites = { ...state.invites };
        delete nextInvites[msg.sessionId];
        const nextPlayers = { ...state.activePlayers };
        if (leaverId) delete nextPlayers[leaverId];
        if (state.session && state.session.sessionId === msg.sessionId) {
          // If opponent left, fall back to waiting (if host) or keep board visible
          if (state.session.role === 'host') {
            set({
              invites: nextInvites,
              activePlayers: nextPlayers,
              session: { ...state.session, guestId: null, guestName: null },
            });
          } else {
            set({
              invites: nextInvites,
              activePlayers: nextPlayers,
              session: { ...state.session, role: 'solo' },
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
    }
  },

  resetOnDisconnect: () => {
    syncCallGameRichPresence(null);
    set({
      modalOpen: false,
      activeGameId: null,
      session: null,
      invites: {},
      activePlayers: {},
      leaderboard: {},
    });
  },
}));
