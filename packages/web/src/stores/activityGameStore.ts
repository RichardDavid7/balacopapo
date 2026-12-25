import { create } from 'zustand';
import { getActiveRoom } from '../hooks/useLiveKit';
import {
  encodeActivityMessage,
  type ActivityGameId,
  type ActivityMessage,
  type ActivityMoveMessage,
  type ActivityResetMessage,
} from '../utils/activityProtocol';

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
    set({
      modalOpen: true,
      activeGameId: gameId,
      session: {
        sessionId: `solo:${gameId}:${Date.now()}`,
        gameId,
        hostId: userId,
        hostName: userName,
        guestId: null,
        guestName: null,
        role: 'solo',
      },
    });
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
    set({
      modalOpen: true,
      activeGameId: gameId,
      session: {
        sessionId,
        gameId,
        hostId: userId,
        hostName: userName,
        guestId: null,
        guestName: null,
        role: 'host',
      },
    });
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
    set({
      modalOpen: true,
      activeGameId: invite.gameId,
      invites: nextInvites,
      session: {
        sessionId: invite.sessionId,
        gameId: invite.gameId,
        hostId: invite.hostId,
        hostName: invite.hostName,
        guestId: userId,
        guestName: userName,
        role: 'guest',
      },
    });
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
    set({ activeGameId: null, session: null });
  },

  handleIncomingMessage: (msg, senderUserId, senderName) => {
    const state = get();
    switch (msg.type) {
      case 'activity_announce': {
        const nextInvites = {
          ...state.invites,
          [msg.sessionId]: {
            sessionId: msg.sessionId,
            gameId: msg.gameId,
            hostId: senderUserId || msg.hostId,
            hostName: senderName || msg.hostName,
            createdAt: Date.now(),
          },
        };
        set({ invites: nextInvites });
        break;
      }
      case 'activity_join': {
        const nextInvites = { ...state.invites };
        delete nextInvites[msg.sessionId];
        if (state.session && state.session.sessionId === msg.sessionId && state.session.role === 'host') {
          set({
            invites: nextInvites,
            session: {
              ...state.session,
              guestId: senderUserId || msg.guestId,
              guestName: senderName || msg.guestName,
            },
          });
        } else {
          set({ invites: nextInvites });
        }
        break;
      }
      case 'activity_move': {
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
        const nextInvites = { ...state.invites };
        delete nextInvites[msg.sessionId];
        if (state.session && state.session.sessionId === msg.sessionId) {
          // If opponent left, fall back to waiting (if host) or keep board visible
          if (state.session.role === 'host') {
            set({
              invites: nextInvites,
              session: { ...state.session, guestId: null, guestName: null },
            });
          } else {
            set({ invites: nextInvites, session: { ...state.session, role: 'solo' } });
          }
        } else {
          set({ invites: nextInvites });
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
    set({
      modalOpen: false,
      activeGameId: null,
      session: null,
      invites: {},
      leaderboard: {},
    });
  },
}));
