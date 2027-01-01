/**
 * LiveKit DataChannel protocol for in-call mini-game Activities.
 * Compact UTF-8 JSON payloads mirroring `soundboardProtocol.ts`.
 */

export type ActivityGameId =
  | 'tictactoe'
  | 'battleship'
  | 'checkers'
  | 'chess'
  | 'domino'
  | 'uno'
  | 'blackjack'
  | 'gartic'
  | 'garticphone'
  | 'whiteboard'
  | 'tetris'
  | 'snake'
  | 'plane1943'
  | 'tank1990';

const VALID_GAME_IDS = new Set<string>([
  'tictactoe',
  'battleship',
  'checkers',
  'chess',
  'domino',
  'uno',
  'blackjack',
  'gartic',
  'garticphone',
  'whiteboard',
  'tetris',
  'snake',
  'plane1943',
  'tank1990',
]);

export interface ActivityAnnounceMessage {
  type: 'activity_announce';
  gameId: ActivityGameId;
  sessionId: string;
  hostId: string;
  hostName: string;
}

export interface ActivityJoinMessage {
  type: 'activity_join';
  gameId: ActivityGameId;
  sessionId: string;
  guestId: string;
  guestName: string;
}

export interface ActivityMoveMessage {
  type: 'activity_move';
  gameId: ActivityGameId;
  sessionId: string;
  senderId: string;
  payload: Record<string, unknown>;
}

export type ActivityVoteKind = 'restart' | 'next_round';

export interface ActivityResetMessage {
  type: 'activity_reset';
  gameId: ActivityGameId;
  sessionId: string;
  senderId: string;
  kind?: ActivityVoteKind;
}

export interface ActivityVoteMessage {
  type: 'activity_vote';
  gameId: ActivityGameId;
  sessionId: string;
  senderId: string;
  vote: ActivityVoteKind;
}

export interface ActivityLeaveMessage {
  type: 'activity_leave';
  gameId: ActivityGameId;
  sessionId: string;
  senderId: string;
}

export interface ActivityScoreMessage {
  type: 'activity_score';
  gameId: ActivityGameId;
  userId: string;
  userName: string;
  score: number;
}

export interface ActivityQueueJoinMessage {
  type: 'activity_queue_join';
  gameId: ActivityGameId;
  userId: string;
  userName: string;
}

export interface ActivityQueueLeaveMessage {
  type: 'activity_queue_leave';
  gameId: ActivityGameId;
  userId: string;
}

export type ActivityMessage =
  | ActivityAnnounceMessage
  | ActivityJoinMessage
  | ActivityMoveMessage
  | ActivityResetMessage
  | ActivityVoteMessage
  | ActivityLeaveMessage
  | ActivityScoreMessage
  | ActivityQueueJoinMessage
  | ActivityQueueLeaveMessage;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function encodeActivityMessage(msg: ActivityMessage): Uint8Array {
  return encoder.encode(JSON.stringify(msg));
}

function isNonEmptyStr(v: unknown, maxLen = 128): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= maxLen;
}

export function decodeActivityMessage(payload: Uint8Array): ActivityMessage | null {
  if (payload.byteLength > 65536) return null;
  try {
    const parsed: unknown = JSON.parse(decoder.decode(payload));
    if (!parsed || typeof parsed !== 'object') return null;
    const obj = parsed as Record<string, unknown>;
    if (typeof obj.type !== 'string' || !obj.type.startsWith('activity_')) return null;
    if (typeof obj.gameId !== 'string' || !VALID_GAME_IDS.has(obj.gameId)) return null;
    const gameId = obj.gameId as ActivityGameId;

    switch (obj.type) {
      case 'activity_announce':
        if (!isNonEmptyStr(obj.sessionId) || !isNonEmptyStr(obj.hostId) || !isNonEmptyStr(obj.hostName)) {
          return null;
        }
        return {
          type: 'activity_announce',
          gameId,
          sessionId: obj.sessionId,
          hostId: obj.hostId,
          hostName: obj.hostName,
        };
      case 'activity_join':
        if (!isNonEmptyStr(obj.sessionId) || !isNonEmptyStr(obj.guestId) || !isNonEmptyStr(obj.guestName)) {
          return null;
        }
        return {
          type: 'activity_join',
          gameId,
          sessionId: obj.sessionId,
          guestId: obj.guestId,
          guestName: obj.guestName,
        };
      case 'activity_move':
        if (
          !isNonEmptyStr(obj.sessionId) ||
          !isNonEmptyStr(obj.senderId) ||
          !obj.payload ||
          typeof obj.payload !== 'object' ||
          Array.isArray(obj.payload)
        ) {
          return null;
        }
        return {
          type: 'activity_move',
          gameId,
          sessionId: obj.sessionId,
          senderId: obj.senderId,
          payload: obj.payload as Record<string, unknown>,
        };
      case 'activity_reset': {
        if (!isNonEmptyStr(obj.sessionId) || !isNonEmptyStr(obj.senderId)) return null;
        const kind: ActivityVoteKind | undefined =
          obj.kind === 'restart' || obj.kind === 'next_round' ? obj.kind : undefined;
        return {
          type: 'activity_reset',
          gameId,
          sessionId: obj.sessionId,
          senderId: obj.senderId,
          ...(kind ? { kind } : {}),
        };
      }
      case 'activity_vote': {
        if (!isNonEmptyStr(obj.sessionId) || !isNonEmptyStr(obj.senderId)) return null;
        if (obj.vote !== 'restart' && obj.vote !== 'next_round') return null;
        return {
          type: 'activity_vote',
          gameId,
          sessionId: obj.sessionId,
          senderId: obj.senderId,
          vote: obj.vote,
        };
      }
      case 'activity_leave':
        if (!isNonEmptyStr(obj.sessionId) || !isNonEmptyStr(obj.senderId)) return null;
        return {
          type: 'activity_leave',
          gameId,
          sessionId: obj.sessionId,
          senderId: obj.senderId,
        };
      case 'activity_score':
        if (
          !isNonEmptyStr(obj.userId) ||
          !isNonEmptyStr(obj.userName) ||
          typeof obj.score !== 'number' ||
          !Number.isFinite(obj.score) ||
          obj.score < 0
        ) {
          return null;
        }
        return {
          type: 'activity_score',
          gameId,
          userId: obj.userId,
          userName: obj.userName,
          score: Math.floor(obj.score),
        };
      case 'activity_queue_join':
        if (!isNonEmptyStr(obj.userId) || !isNonEmptyStr(obj.userName)) return null;
        return {
          type: 'activity_queue_join',
          gameId,
          userId: obj.userId,
          userName: obj.userName,
        };
      case 'activity_queue_leave':
        if (!isNonEmptyStr(obj.userId)) return null;
        return {
          type: 'activity_queue_leave',
          gameId,
          userId: obj.userId,
        };
      default:
        return null;
    }
  } catch {
    return null;
  }
}
