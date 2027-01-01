import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useActivityGameStore,
  subscribeActivityMove,
  subscribeActivityReset,
} from '../../../stores/activityGameStore';
import { useAuthStore } from '../../../stores/authStore';
import { PlayerAvatarCard } from './PlayerAvatarBadge';

export type ChessPiece = 'P' | 'R' | 'N' | 'B' | 'Q' | 'K' | 'p' | 'r' | 'n' | 'b' | 'q' | 'k' | null;
export type ChessSide = 'w' | 'b';
export type PromotionKind = 'q' | 'r' | 'b' | 'n';

export interface CastlingRights {
  wK: boolean;
  wQ: boolean;
  bK: boolean;
  bQ: boolean;
}

export interface ChessPosition {
  board: ChessPiece[];
  turn: ChessSide;
  castling: CastlingRights;
  enPassantTarget: number | null;
}

export interface ChessMove {
  from: number;
  to: number;
  promotion?: PromotionKind;
  castle?: 'K' | 'Q';
  enPassant?: boolean;
}

export interface ChessHistoryEntry {
  ply: number;
  side: ChessSide;
  san: string;
  from: number;
  to: number;
}

const TIME_CONTROLS = [
  { sec: 0, labelKey: 'activities.timeUnlimited' as const },
  { sec: 60, label: '1m' },
  { sec: 180, label: '3m' },
  { sec: 300, label: '5m' },
  { sec: 600, label: '10m' },
] as const;

const PIECE_GLYPHS: Record<Exclude<ChessPiece, null>, string> = {
  K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘', P: '♙',
  k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟',
};

const PIECE_VALUES: Record<string, number> = {
  p: 1, n: 3, b: 3, r: 5, q: 9, k: 100,
};

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;

function squareName(idx: number): string {
  const r = Math.floor(idx / 8);
  const c = idx % 8;
  return `${FILES[c] ?? 'a'}${8 - r}`;
}

function formatClock(ms: number): string {
  const clamped = Math.max(0, ms);
  const totalSec = Math.ceil(clamped / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function initialChessPosition(): ChessPosition {
  return {
    board: [
      'r', 'n', 'b', 'q', 'k', 'b', 'n', 'r',
      'p', 'p', 'p', 'p', 'p', 'p', 'p', 'p',
      null, null, null, null, null, null, null, null,
      null, null, null, null, null, null, null, null,
      null, null, null, null, null, null, null, null,
      null, null, null, null, null, null, null, null,
      'P', 'P', 'P', 'P', 'P', 'P', 'P', 'P',
      'R', 'N', 'B', 'Q', 'K', 'B', 'N', 'R',
    ],
    turn: 'w',
    castling: { wK: true, wQ: true, bK: true, bQ: true },
    enPassantTarget: null,
  };
}

function sideOf(p: ChessPiece): ChessSide | null {
  if (!p) return null;
  return p === p.toUpperCase() ? 'w' : 'b';
}

function isSquareAttacked(board: ChessPiece[], targetIdx: number, bySide: ChessSide): boolean {
  const tr = Math.floor(targetIdx / 8);
  const tc = targetIdx % 8;
  const inBounds = (r: number, c: number) => r >= 0 && r < 8 && c >= 0 && c < 8;

  // Pawn attacks
  const pawnFromRow = bySide === 'w' ? tr + 1 : tr - 1;
  const pawnChar: ChessPiece = bySide === 'w' ? 'P' : 'p';
  for (const dc of [-1, 1]) {
    const pc = tc + dc;
    if (inBounds(pawnFromRow, pc) && board[pawnFromRow * 8 + pc] === pawnChar) return true;
  }

  // Knight attacks
  const knightChar: ChessPiece = bySide === 'w' ? 'N' : 'n';
  const knightDirs: readonly [number, number][] = [
    [-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1],
  ];
  for (const [dr, dc] of knightDirs) {
    const nr = tr + dr;
    const nc = tc + dc;
    if (inBounds(nr, nc) && board[nr * 8 + nc] === knightChar) return true;
  }

  // King attacks
  const kingChar: ChessPiece = bySide === 'w' ? 'K' : 'k';
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (dr === 0 && dc === 0) continue;
      const nr = tr + dr;
      const nc = tc + dc;
      if (inBounds(nr, nc) && board[nr * 8 + nc] === kingChar) return true;
    }
  }

  // Sliding attacks: rook/queen
  const rookChar: ChessPiece = bySide === 'w' ? 'R' : 'r';
  const queenChar: ChessPiece = bySide === 'w' ? 'Q' : 'q';
  for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
    let nr = tr + dr;
    let nc = tc + dc;
    while (inBounds(nr, nc)) {
      const p = board[nr * 8 + nc] ?? null;
      if (p) {
        if (p === rookChar || p === queenChar) return true;
        break;
      }
      nr += dr;
      nc += dc;
    }
  }

  // Sliding attacks: bishop/queen
  const bishopChar: ChessPiece = bySide === 'w' ? 'B' : 'b';
  for (const [dr, dc] of [[-1, -1], [-1, 1], [1, -1], [1, 1]] as const) {
    let nr = tr + dr;
    let nc = tc + dc;
    while (inBounds(nr, nc)) {
      const p = board[nr * 8 + nc] ?? null;
      if (p) {
        if (p === bishopChar || p === queenChar) return true;
        break;
      }
      nr += dr;
      nc += dc;
    }
  }

  return false;
}

export function isKingInCheck(board: ChessPiece[], side: ChessSide): boolean {
  const kingChar: ChessPiece = side === 'w' ? 'K' : 'k';
  const kingIdx = board.indexOf(kingChar);
  if (kingIdx < 0) return true;
  return isSquareAttacked(board, kingIdx, side === 'w' ? 'b' : 'w');
}

function generatePseudoMoves(pos: ChessPosition, side: ChessSide): ChessMove[] {
  const { board, castling, enPassantTarget } = pos;
  const moves: ChessMove[] = [];
  const inBounds = (r: number, c: number) => r >= 0 && r < 8 && c >= 0 && c < 8;
  const enemy: ChessSide = side === 'w' ? 'b' : 'w';

  for (let i = 0; i < 64; i++) {
    const p = board[i] ?? null;
    if (sideOf(p) !== side || !p) continue;
    const r = Math.floor(i / 8);
    const c = i % 8;
    const kind = p.toLowerCase();

    if (kind === 'p') {
      const dir = side === 'w' ? -1 : 1;
      const startRow = side === 'w' ? 6 : 1;
      const promoRow = side === 'w' ? 0 : 7;
      const nr = r + dir;
      if (inBounds(nr, c) && (board[nr * 8 + c] ?? null) === null) {
        const to = nr * 8 + c;
        if (nr === promoRow) {
          moves.push({ from: i, to, promotion: 'q' });
        } else {
          moves.push({ from: i, to });
          const nr2 = r + dir * 2;
          if (r === startRow && (board[nr2 * 8 + c] ?? null) === null) {
            moves.push({ from: i, to: nr2 * 8 + c });
          }
        }
      }
      for (const dc of [-1, 1]) {
        const nc = c + dc;
        if (!inBounds(nr, nc)) continue;
        const to = nr * 8 + nc;
        const target = board[to] ?? null;
        if (target && sideOf(target) !== side) {
          moves.push(nr === promoRow ? { from: i, to, promotion: 'q' } : { from: i, to });
        } else if (enPassantTarget !== null && to === enPassantTarget) {
          moves.push({ from: i, to, enPassant: true });
        }
      }
    } else if (kind === 'n') {
      const knightDirs: readonly [number, number][] = [
        [-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1],
      ];
      for (const [dr, dc] of knightDirs) {
        const nr = r + dr;
        const nc = c + dc;
        if (inBounds(nr, nc) && sideOf(board[nr * 8 + nc] ?? null) !== side) {
          moves.push({ from: i, to: nr * 8 + nc });
        }
      }
    } else if (kind === 'k') {
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if (dr === 0 && dc === 0) continue;
          const nr = r + dr;
          const nc = c + dc;
          if (inBounds(nr, nc) && sideOf(board[nr * 8 + nc] ?? null) !== side) {
            moves.push({ from: i, to: nr * 8 + nc });
          }
        }
      }
      // Castling (Roque): king & rook unmoved, path clear, king not in check and doesn't cross attacked squares
      const homeRow = side === 'w' ? 7 : 0;
      const kingHome = homeRow * 8 + 4;
      if (i === kingHome && !isSquareAttacked(board, kingHome, enemy)) {
        const canK = side === 'w' ? castling.wK : castling.bK;
        const canQ = side === 'w' ? castling.wQ : castling.bQ;
        const rookChar: ChessPiece = side === 'w' ? 'R' : 'r';
        if (
          canK &&
          board[homeRow * 8 + 7] === rookChar &&
          board[homeRow * 8 + 5] === null &&
          board[homeRow * 8 + 6] === null &&
          !isSquareAttacked(board, homeRow * 8 + 5, enemy) &&
          !isSquareAttacked(board, homeRow * 8 + 6, enemy)
        ) {
          moves.push({ from: kingHome, to: homeRow * 8 + 6, castle: 'K' });
        }
        if (
          canQ &&
          board[homeRow * 8 + 0] === rookChar &&
          board[homeRow * 8 + 1] === null &&
          board[homeRow * 8 + 2] === null &&
          board[homeRow * 8 + 3] === null &&
          !isSquareAttacked(board, homeRow * 8 + 3, enemy) &&
          !isSquareAttacked(board, homeRow * 8 + 2, enemy)
        ) {
          moves.push({ from: kingHome, to: homeRow * 8 + 2, castle: 'Q' });
        }
      }
    } else {
      const dirs: [number, number][] = [];
      if (kind === 'r' || kind === 'q') dirs.push([-1, 0], [1, 0], [0, -1], [0, 1]);
      if (kind === 'b' || kind === 'q') dirs.push([-1, -1], [-1, 1], [1, -1], [1, 1]);
      for (const [dr, dc] of dirs) {
        let nr = r + dr;
        let nc = c + dc;
        while (inBounds(nr, nc)) {
          const target = board[nr * 8 + nc] ?? null;
          if (!target) {
            moves.push({ from: i, to: nr * 8 + nc });
          } else {
            if (sideOf(target) !== side) moves.push({ from: i, to: nr * 8 + nc });
            break;
          }
          nr += dr;
          nc += dc;
        }
      }
    }
  }
  return moves;
}

export function applyChessPositionMove(pos: ChessPosition, move: ChessMove): {
  next: ChessPosition;
  captured: Exclude<ChessPiece, null> | null;
} {
  const nextBoard = [...pos.board];
  let piece: ChessPiece = nextBoard[move.from] ?? null;
  const movingSide = sideOf(piece) ?? pos.turn;
  let captured: Exclude<ChessPiece, null> | null = (nextBoard[move.to] ?? null);

  nextBoard[move.from] = null;

  // En passant capture removes the passed pawn on the adjacent rank
  const isEnPassant = Boolean(move.enPassant) || (
    piece?.toLowerCase() === 'p' &&
    pos.enPassantTarget !== null &&
    move.to === pos.enPassantTarget &&
    captured === null
  );
  if (isEnPassant) {
    const capRow = Math.floor(move.from / 8);
    const capCol = move.to % 8;
    const capIdx = capRow * 8 + capCol;
    captured = nextBoard[capIdx] ?? null;
    nextBoard[capIdx] = null;
  }

  // Castling moves the rook alongside the king
  const isKingCastleK = move.castle === 'K' || (piece?.toLowerCase() === 'k' && move.to - move.from === 2);
  const isKingCastleQ = move.castle === 'Q' || (piece?.toLowerCase() === 'k' && move.from - move.to === 2);
  if (isKingCastleK) {
    const row = Math.floor(move.from / 8);
    nextBoard[row * 8 + 5] = nextBoard[row * 8 + 7] ?? null;
    nextBoard[row * 8 + 7] = null;
  } else if (isKingCastleQ) {
    const row = Math.floor(move.from / 8);
    nextBoard[row * 8 + 3] = nextBoard[row * 8 + 0] ?? null;
    nextBoard[row * 8 + 0] = null;
  }

  // Pawn promotion
  const toRow = Math.floor(move.to / 8);
  if (piece === 'P' && toRow === 0) {
    const promo = move.promotion ?? 'q';
    piece = promo.toUpperCase() as ChessPiece;
  } else if (piece === 'p' && toRow === 7) {
    piece = (move.promotion ?? 'q') as ChessPiece;
  }
  nextBoard[move.to] = piece;

  // Update castling rights
  const castling: CastlingRights = { ...pos.castling };
  if (move.from === 60 || move.to === 60) { castling.wK = false; castling.wQ = false; }
  if (move.from === 4 || move.to === 4) { castling.bK = false; castling.bQ = false; }
  if (move.from === 63 || move.to === 63) castling.wK = false;
  if (move.from === 56 || move.to === 56) castling.wQ = false;
  if (move.from === 7 || move.to === 7) castling.bK = false;
  if (move.from === 0 || move.to === 0) castling.bQ = false;

  // Update en passant target square if a pawn moved 2 squares
  let enPassantTarget: number | null = null;
  if ((pos.board[move.from] === 'P' || pos.board[move.from] === 'p') && Math.abs(move.to - move.from) === 16) {
    enPassantTarget = (move.from + move.to) / 2;
  }

  return {
    next: {
      board: nextBoard,
      turn: movingSide === 'w' ? 'b' : 'w',
      castling,
      enPassantTarget,
    },
    captured,
  };
}

export function isInsufficientMaterial(board: ChessPiece[]): boolean {
  const nonKings: Exclude<ChessPiece, null>[] = [];
  for (const p of board) {
    if (!p || p === 'K' || p === 'k') continue;
    nonKings.push(p);
  }
  if (nonKings.length === 0) return true;
  if (nonKings.length === 1) {
    const kind = nonKings[0]!.toLowerCase();
    return kind === 'b' || kind === 'n';
  }
  return false;
}

export function getLegalChessMoves(pos: ChessPosition, side: ChessSide = pos.turn): ChessMove[] {
  return generatePseudoMoves(pos, side).filter((m) => {
    const { next } = applyChessPositionMove(pos, m);
    return !isKingInCheck(next.board, side);
  });
}

export function formatMoveSan(
  pos: ChessPosition,
  move: ChessMove,
  nextPos: ChessPosition,
  captured: Exclude<ChessPiece, null> | null,
): string {
  const piece = pos.board[move.from];
  if (!piece) return `${squareName(move.from)}-${squareName(move.to)}`;

  const nextLegal = getLegalChessMoves(nextPos, nextPos.turn);
  const givesCheck = isKingInCheck(nextPos.board, nextPos.turn);
  const suffix = givesCheck ? (nextLegal.length === 0 ? '#' : '+') : '';

  const isCastleK = move.castle === 'K' || (piece.toLowerCase() === 'k' && move.to - move.from === 2);
  const isCastleQ = move.castle === 'Q' || (piece.toLowerCase() === 'k' && move.from - move.to === 2);
  if (isCastleK) return `O-O${suffix}`;
  if (isCastleQ) return `O-O-O${suffix}`;

  const kind = piece.toLowerCase();
  const dest = squareName(move.to);
  const isCapture = Boolean(captured);

  if (kind === 'p') {
    const fromFile = FILES[move.from % 8] ?? 'a';
    const promoRow = piece === 'P' ? 0 : 7;
    const promoStr = Math.floor(move.to / 8) === promoRow ? `=${(move.promotion ?? 'q').toUpperCase()}` : '';
    return `${isCapture ? `${fromFile}x` : ''}${dest}${promoStr}${suffix}`;
  }

  const pieceLetter = kind.toUpperCase();
  // Disambiguation if another identical piece can reach the same target
  const sameKindOthers = getLegalChessMoves(pos, pos.turn).filter(
    (m) => m.from !== move.from && m.to === move.to && pos.board[m.from] === piece,
  );
  let disambig = '';
  if (sameKindOthers.length > 0) {
    const fromFile = move.from % 8;
    const fromRank = Math.floor(move.from / 8);
    const sameFile = sameKindOthers.some((m) => m.from % 8 === fromFile);
    const sameRank = sameKindOthers.some((m) => Math.floor(m.from / 8) === fromRank);
    if (!sameFile) disambig = FILES[fromFile] ?? '';
    else if (!sameRank) disambig = String(8 - fromRank);
    else disambig = squareName(move.from);
  }

  return `${pieceLetter}${disambig}${isCapture ? 'x' : ''}${dest}${suffix}`;
}

export function buildChessPgn(opts: {
  whiteName: string;
  blackName: string;
  history: readonly ChessHistoryEntry[];
  result: 'w' | 'b' | 'draw' | null;
  timeControlSec: number;
}): string {
  const resultTag = opts.result === 'w' ? '1-0' : opts.result === 'b' ? '0-1' : opts.result === 'draw' ? '1/2-1/2' : '*';
  const now = new Date();
  const dateStr = `${now.getFullYear()}.${String(now.getMonth() + 1).padStart(2, '0')}.${String(now.getDate()).padStart(2, '0')}`;
  const cleanHeader = (s: string) => s.replace(/["\r\n]/g, '');
  const headers = [
    `[Event "Balacopapo Call Chess"]`,
    `[Site "Balacopapo"]`,
    `[Date "${dateStr}"]`,
    `[White "${cleanHeader(opts.whiteName)}"]`,
    `[Black "${cleanHeader(opts.blackName)}"]`,
    `[TimeControl "${opts.timeControlSec > 0 ? String(opts.timeControlSec) : '-'}"]`,
    `[Result "${resultTag}"]`,
  ];
  const pairs: string[] = [];
  for (let i = 0; i < opts.history.length; i += 2) {
    const num = Math.floor(i / 2) + 1;
    const wMove = opts.history[i]?.san ?? '';
    const bMove = opts.history[i + 1]?.san;
    pairs.push(bMove ? `${num}. ${wMove} ${bMove}` : `${num}. ${wMove}`);
  }
  const body = pairs.length > 0 ? `${pairs.join(' ')} ${resultTag}` : resultTag;
  return `${headers.join('\n')}\n\n${body}\n`;
}

function pickBotChessMove(pos: ChessPosition, botSide: ChessSide): ChessMove | null {
  const oppSide: ChessSide = botSide === 'w' ? 'b' : 'w';
  const moves = getLegalChessMoves(pos, botSide);
  if (moves.length === 0) return null;
  let bestScore = -9999;
  let bestMoves: ChessMove[] = [];
  for (const m of moves) {
    const { next, captured } = applyChessPositionMove(pos, m);
    let score = captured ? (PIECE_VALUES[captured.toLowerCase()] ?? 0) * 10 : 0;
    if (m.castle) score += 4;
    const toRow = Math.floor(m.to / 8);
    const toCol = m.to % 8;
    if (toRow >= 2 && toRow <= 5 && toCol >= 2 && toCol <= 5) score += 1;
    if (isKingInCheck(next.board, oppSide)) score += 3;
    if (score > bestScore) {
      bestScore = score;
      bestMoves = [m];
    } else if (score === bestScore) {
      bestMoves.push(m);
    }
  }
  return bestMoves[Math.floor(Math.random() * bestMoves.length)] ?? null;
}

export function ChessGame() {
  const { t } = useTranslation('voice');
  const session = useActivityGameStore((s) => s.session);
  const sendMove = useActivityGameStore((s) => s.sendMove);
  const user = useAuthStore((s) => s.user);
  const userId = user?.id ?? 'local';
  const myDisplayName = user?.displayName || user?.username || 'You';

  const isSolo = !session || session.role === 'solo';
  const isSpectator = session?.role === 'spectator';
  const [roundOffset, setRoundOffset] = useState(0);
  const hostPlaysWhite = roundOffset % 2 === 0;
  const mySide: ChessSide = isSolo
    ? (hostPlaysWhite ? 'w' : 'b')
    : (session?.role === 'guest' ? (hostPlaysWhite ? 'b' : 'w') : (hostPlaysWhite ? 'w' : 'b'));
  const botSide: ChessSide = mySide === 'w' ? 'b' : 'w';
  const waitingForOpponent = session?.role === 'host' && !session.guestId;

  const [manualFlip, setManualFlip] = useState(false);
  const flipped = (isSpectator ? false : mySide === 'b') !== manualFlip;

  const whiteUserId = isSolo
    ? (hostPlaysWhite ? userId : null)
    : (hostPlaysWhite ? session?.hostId : session?.guestId);
  const blackUserId = isSolo
    ? (hostPlaysWhite ? null : userId)
    : (hostPlaysWhite ? session?.guestId : session?.hostId);
  const whiteName = isSolo
    ? (hostPlaysWhite ? myDisplayName : t('activities.botLabel'))
    : (hostPlaysWhite ? (session?.hostName ?? myDisplayName) : (session?.guestName ?? t('activities.waitingShort')));
  const blackName = isSolo
    ? (hostPlaysWhite ? t('activities.botLabel') : myDisplayName)
    : (hostPlaysWhite ? (session?.guestName ?? t('activities.waitingShort')) : (session?.hostName ?? myDisplayName));

  const [position, setPosition] = useState<ChessPosition>(() => initialChessPosition());
  const positionRef = useRef(position);
  positionRef.current = position;

  const [selected, setSelected] = useState<number | null>(null);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [pendingPromotion, setPendingPromotion] = useState<{ from: number; to: number } | null>(null);
  const [lastMove, setLastMove] = useState<{ from: number; to: number } | null>(null);
  const [history, setHistory] = useState<ChessHistoryEntry[]>([]);
  const [pgnCopied, setPgnCopied] = useState(false);
  const [capturedByWhite, setCapturedByWhite] = useState<Exclude<ChessPiece, null>[]>([]);
  const [capturedByBlack, setCapturedByBlack] = useState<Exclude<ChessPiece, null>[]>([]);
  const historyListRef = useRef<HTMLDivElement | null>(null);

  // Time control (seconds per player; 0 = unlimited)
  const [timeControlSec, setTimeControlSec] = useState<number>(300);
  const [whiteTimeMs, setWhiteTimeMs] = useState<number>(300_000);
  const [blackTimeMs, setBlackTimeMs] = useState<number>(300_000);
  const [timeoutWinner, setTimeoutWinner] = useState<ChessSide | null>(null);
  const [resignedSide, setResignedSide] = useState<ChessSide | null>(null);
  const [drawAgreed, setDrawAgreed] = useState(false);
  const [drawOfferBy, setDrawOfferBy] = useState<ChessSide | null>(null);
  const timeControlRef = useRef(timeControlSec);
  timeControlRef.current = timeControlSec;

  const { board, turn } = position;
  const legalMoves = useMemo(() => getLegalChessMoves(position, turn), [position, turn]);
  const inCheck = useMemo(() => isKingInCheck(board, turn), [board, turn]);
  const kingInCheckIdx = useMemo(
    () => (inCheck ? board.indexOf(turn === 'w' ? 'K' : 'k') : -1),
    [board, inCheck, turn],
  );
  const insufficientMaterial = useMemo(() => isInsufficientMaterial(board), [board]);
  const boardResult: 'w' | 'b' | 'draw' | null =
    legalMoves.length === 0
      ? (inCheck ? (turn === 'w' ? 'b' : 'w') : 'draw')
      : insufficientMaterial
        ? 'draw'
        : null;
  const resignedWinner: ChessSide | null = resignedSide ? (resignedSide === 'w' ? 'b' : 'w') : null;
  const gameResult: 'w' | 'b' | 'draw' | null =
    drawAgreed ? 'draw' : (resignedWinner ?? timeoutWinner ?? boardResult);

  const isMyTurn = !isSpectator && !gameResult && !waitingForOpponent && turn === mySide;
  const activeSelection = dragFrom ?? selected;
  const selectedMoves = useMemo(
    () => (activeSelection !== null ? legalMoves.filter((m) => m.from === activeSelection) : []),
    [legalMoves, activeSelection],
  );

  // Auto-scroll move history table when a new move is appended
  useEffect(() => {
    const el = historyListRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [history.length]);

  const resetLocalBoard = useCallback((swapSides: boolean, nextTimeSec?: number) => {
    const sec = nextTimeSec ?? timeControlRef.current;
    if (swapSides) setRoundOffset((v) => 1 - v);
    if (nextTimeSec !== undefined) setTimeControlSec(nextTimeSec);
    setPosition(initialChessPosition());
    setSelected(null);
    setDragFrom(null);
    setPendingPromotion(null);
    setLastMove(null);
    setHistory([]);
    setPgnCopied(false);
    setCapturedByWhite([]);
    setCapturedByBlack([]);
    setWhiteTimeMs(sec * 1000);
    setBlackTimeMs(sec * 1000);
    setTimeoutWinner(null);
    setResignedSide(null);
    setDrawAgreed(false);
    setDrawOfferBy(null);
  }, []);

  const commitMove = useCallback((move: ChessMove) => {
    const cur = positionRef.current;
    const movingSide = cur.turn;
    const { next, captured } = applyChessPositionMove(cur, move);
    const san = formatMoveSan(cur, move, next, captured);
    if (captured) {
      if (movingSide === 'w') setCapturedByWhite((c) => [...c, captured]);
      else setCapturedByBlack((c) => [...c, captured]);
    }
    setPosition(next);
    setLastMove({ from: move.from, to: move.to });
    setHistory((prev) => [
      ...prev,
      { ply: prev.length + 1, side: movingSide, san, from: move.from, to: move.to },
    ]);
    setSelected(null);
    setDragFrom(null);
    setPendingPromotion(null);
  }, []);

  // Countdown clock
  useEffect(() => {
    if (timeControlSec <= 0 || gameResult || waitingForOpponent || history.length === 0) return;
    let lastTick = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      const delta = now - lastTick;
      lastTick = now;
      if (turn === 'w') {
        setWhiteTimeMs((prev) => {
          const next = Math.max(0, prev - delta);
          if (next === 0) setTimeoutWinner('b');
          return next;
        });
      } else {
        setBlackTimeMs((prev) => {
          const next = Math.max(0, prev - delta);
          if (next === 0) setTimeoutWinner('w');
          return next;
        });
      }
    }, 200);
    return () => window.clearInterval(timer);
  }, [gameResult, history.length, timeControlSec, turn, waitingForOpponent]);

  useEffect(() => {
    const unsubMove = subscribeActivityMove((msg) => {
      if (msg.gameId !== 'chess') return;
      if (typeof msg.payload.timeControlSec === 'number') {
        resetLocalBoard(false, msg.payload.timeControlSec);
        return;
      }
      if (msg.payload.kind === 'resign' && (msg.payload.side === 'w' || msg.payload.side === 'b')) {
        setResignedSide(msg.payload.side);
        setDrawOfferBy(null);
        return;
      }
      if (msg.payload.kind === 'draw_offer' && (msg.payload.side === 'w' || msg.payload.side === 'b')) {
        setDrawOfferBy(msg.payload.side);
        return;
      }
      if (msg.payload.kind === 'draw_accept') {
        setDrawAgreed(true);
        setDrawOfferBy(null);
        return;
      }
      if (msg.payload.kind === 'draw_decline') {
        setDrawOfferBy(null);
        return;
      }
      const from = msg.payload.from;
      const to = msg.payload.to;
      if (typeof from !== 'number' || typeof to !== 'number') return;
      const rawPromo = msg.payload.promotion;
      const promotion: PromotionKind | undefined =
        rawPromo === 'q' || rawPromo === 'r' || rawPromo === 'b' || rawPromo === 'n' ? rawPromo : undefined;
      commitMove({ from, to, ...(promotion ? { promotion } : {}) });
    });
    const unsubReset = subscribeActivityReset((msg) => {
      if (msg.gameId !== 'chess') return;
      resetLocalBoard(msg.kind !== 'restart');
    });
    return () => {
      unsubMove();
      unsubReset();
    };
  }, [commitMove, resetLocalBoard]);

  useEffect(() => {
    if (!isSolo || gameResult || turn !== botSide) return;
    const timer = window.setTimeout(() => {
      const move = pickBotChessMove(positionRef.current, botSide);
      if (!move) return;
      commitMove(move);
    }, 380);
    return () => window.clearTimeout(timer);
  }, [botSide, commitMove, gameResult, isSolo, position, turn]);

  const finalizePlayerMove = (move: ChessMove) => {
    commitMove(move);
    if (!isSolo) {
      sendMove(
        {
          from: move.from,
          to: move.to,
          ...(move.promotion ? { promotion: move.promotion } : {}),
        },
        userId,
      );
    }
  };

  const tryPlayerMove = (move: ChessMove) => {
    const piece = board[move.from];
    const toRow = Math.floor(move.to / 8);
    if ((piece === 'P' && toRow === 0) || (piece === 'p' && toRow === 7)) {
      setPendingPromotion({ from: move.from, to: move.to });
      setSelected(null);
      setDragFrom(null);
      return;
    }
    finalizePlayerMove(move);
  };

  const handleSquareClick = (idx: number) => {
    if (!isMyTurn || pendingPromotion) return;
    const targetMove = selectedMoves.find((m) => m.to === idx);
    if (targetMove) {
      tryPlayerMove(targetMove);
      return;
    }
    if (sideOf(board[idx] ?? null) === turn && legalMoves.some((m) => m.from === idx)) {
      setSelected(idx === selected ? null : idx);
    } else {
      setSelected(null);
    }
  };

  const handleTimeControlChange = (sec: number) => {
    if (isSpectator) return;
    resetLocalBoard(false, sec);
    if (!isSolo) sendMove({ timeControlSec: sec }, userId);
  };

  const handleCopyPgn = () => {
    const pgn = buildChessPgn({ whiteName, blackName, history, result: gameResult, timeControlSec });
    navigator.clipboard?.writeText(pgn).then(() => {
      setPgnCopied(true);
      window.setTimeout(() => setPgnCopied(false), 2000);
    }).catch(() => {});
  };

  const handleExportPgn = () => {
    const pgn = buildChessPgn({ whiteName, blackName, history, result: gameResult, timeControlSec });
    const blob = new Blob([pgn], { type: 'application/x-chess-pgn;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const stamp = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `balacopapo-chess-${stamp}.pgn`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleResign = () => {
    if (isSpectator || gameResult || waitingForOpponent) return;
    setResignedSide(mySide);
    setDrawOfferBy(null);
    if (!isSolo) sendMove({ kind: 'resign', side: mySide }, userId);
  };

  const handleOfferDraw = () => {
    if (isSpectator || gameResult || waitingForOpponent) return;
    if (isSolo) {
      setDrawAgreed(true);
      return;
    }
    setDrawOfferBy(mySide);
    sendMove({ kind: 'draw_offer', side: mySide }, userId);
  };

  const handleRespondDraw = (accept: boolean) => {
    setDrawOfferBy(null);
    if (accept) {
      setDrawAgreed(true);
      if (!isSolo) sendMove({ kind: 'draw_accept' }, userId);
    } else if (!isSolo) {
      sendMove({ kind: 'draw_decline' }, userId);
    }
  };

  const statusText = waitingForOpponent
    ? t('activities.waitingForOpponent')
    : drawAgreed
      ? t('activities.status.drawAgreed')
      : resignedSide
        ? (resignedSide === mySide ? t('activities.status.resignedLose') : t('activities.status.resignedWin'))
        : timeoutWinner
          ? (timeoutWinner === mySide ? t('activities.status.timeoutWin') : t('activities.status.timeoutLose'))
          : insufficientMaterial
            ? t('activities.status.drawInsufficient')
            : gameResult === 'draw'
              ? t('activities.status.draw')
              : gameResult
                ? (gameResult === mySide ? t('activities.status.youWin') : t('activities.status.youLose'))
                : isMyTurn
                  ? (inCheck ? t('activities.status.yourTurnCheck') : t('activities.status.yourTurn'))
                  : t('activities.status.opponentTurn');

  const topSide: ChessSide = flipped ? 'w' : 'b';
  const bottomSide: ChessSide = flipped ? 'b' : 'w';

  const moveRows = useMemo(() => {
    const rows: Array<{ moveNumber: number; white?: ChessHistoryEntry; black?: ChessHistoryEntry }> = [];
    for (let i = 0; i < history.length; i += 2) {
      rows.push({
        moveNumber: Math.floor(i / 2) + 1,
        white: history[i],
        black: history[i + 1],
      });
    }
    return rows;
  }, [history]);

  const renderPlayerCard = (side: ChessSide) => {
    const isWhite = side === 'w';
    const ms = isWhite ? whiteTimeMs : blackTimeMs;
    const isLow = timeControlSec > 0 && ms <= 15_000 && !gameResult && turn === side;
    const captured = isWhite ? capturedByWhite : capturedByBlack;
    return (
      <PlayerAvatarCard
        userId={isWhite ? whiteUserId : blackUserId}
        isBot={isSolo && (isWhite ? !hostPlaysWhite : hostPlaysWhite)}
        name={isWhite ? whiteName : blackName}
        active={!gameResult && turn === side}
        accentClass={isWhite ? 'bg-accent-primary/15 border-accent-primary/60' : 'bg-accent-amber/15 border-accent-amber/60'}
        roleBadge={
          <span
            className={`w-4 h-4 rounded-full text-[10px] font-bold flex items-center justify-center ring-2 ring-surface-channel ${
              isWhite ? 'bg-zinc-100 text-zinc-900' : 'bg-zinc-900 text-zinc-200'
            }`}
            aria-hidden="true"
          >
            {isWhite ? '♔' : '♚'}
          </span>
        }
        subtitle={
          captured.length > 0
            ? captured.map((p) => PIECE_GLYPHS[p]).join('')
            : undefined
        }
        trailing={
          timeControlSec > 0 ? (
            <span
              className={`px-2 py-0.5 rounded font-mono text-xs font-bold tabular-nums border ${
                isLow
                  ? 'bg-accent-rose/25 border-accent-rose/60 text-accent-rose animate-pulse'
                  : !gameResult && turn === side
                    ? 'bg-accent-primary/20 border-accent-primary/50 text-txt-primary'
                    : 'bg-surface-base/70 border-white/[0.08] text-txt-secondary'
              }`}
            >
              {formatClock(ms)}
            </span>
          ) : undefined
        }
      />
    );
  };

  return (
    <div className="flex flex-col desktop:flex-row items-center desktop:items-start justify-center gap-4 py-1 w-full max-w-[820px]">
      {/* Left column: status, time controls, players, and fixed 8x8 board */}
      <div className="flex flex-col items-center gap-2.5 w-full max-w-[500px] shrink-0">
        <div className="flex items-center justify-between gap-2 w-full flex-wrap px-0.5">
          <span className={`text-sm font-semibold ${gameResult === mySide ? 'text-status-online' : gameResult && gameResult !== 'draw' ? 'text-accent-rose' : 'text-txt-primary'}`}>
            {statusText}
          </span>
          <div className="flex items-center gap-1.5">
            {!isSpectator && (
              <div className="flex items-center gap-0.5 rounded-lg bg-surface-base border border-white/[0.08] p-0.5" title={t('activities.timeControlLabel')}>
                {TIME_CONTROLS.map((tc) => (
                  <button
                    key={tc.sec}
                    type="button"
                    onClick={() => handleTimeControlChange(tc.sec)}
                    className={`px-1.5 py-0.5 rounded text-[11px] font-medium transition-colors ${
                      timeControlSec === tc.sec
                        ? 'bg-accent-primary text-white'
                        : 'text-txt-tertiary hover:text-txt-primary'
                    }`}
                  >
                    {'labelKey' in tc ? t(tc.labelKey) : tc.label}
                  </button>
                ))}
              </div>
            )}
            <button
              type="button"
              onClick={() => setManualFlip((v) => !v)}
              title={t('activities.flipBoard')}
              aria-label={t('activities.flipBoard')}
              className="px-2 py-1 rounded-lg bg-surface-base hover:bg-interactive-hover border border-white/[0.08] text-xs font-medium text-txt-secondary hover:text-txt-primary transition-colors"
            >
              ⇅
            </button>
          </div>
        </div>

        <div className="w-full">{renderPlayerCard(topSide)}</div>

        <div className="relative w-full">
          <div className="grid grid-cols-8 grid-rows-8 w-full aspect-square rounded-xl overflow-hidden border-2 border-white/15 shadow-xl select-none">
            {Array.from({ length: 64 }, (_, displayIdx) => {
              const i = flipped ? 63 - displayIdx : displayIdx;
              const piece = board[i] ?? null;
              const r = Math.floor(i / 8);
              const c = i % 8;
              const dispR = Math.floor(displayIdx / 8);
              const dispC = displayIdx % 8;
              const dark = (r + c) % 2 === 1;
              const isSelected = activeSelection === i;
              const isTarget = selectedMoves.some((m) => m.to === i);
              const isLastFrom = lastMove?.from === i;
              const isLastTo = lastMove?.to === i;
              const isCheckedKing = i === kingInCheckIdx;
              const isWhitePiece = sideOf(piece) === 'w';
              const canDrag = isMyTurn && !pendingPromotion && sideOf(piece) === turn && legalMoves.some((m) => m.from === i);

              const baseBg = dark ? 'bg-slate-700' : 'bg-slate-300/85';
              const lastMoveClass = isLastTo
                ? 'bg-amber-400/55 ring-2 ring-inset ring-amber-300/90'
                : isLastFrom
                  ? 'bg-amber-400/35 ring-1 ring-inset ring-amber-300/60'
                  : '';

              return (
                <button
                  key={displayIdx}
                  type="button"
                  onClick={() => handleSquareClick(i)}
                  onDragOver={(e) => {
                    if (dragFrom !== null) e.preventDefault();
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (!isMyTurn || pendingPromotion || dragFrom === null) return;
                    const dropMove = legalMoves.find((m) => m.from === dragFrom && m.to === i);
                    setDragFrom(null);
                    if (dropMove) {
                      tryPlayerMove(dropMove);
                    } else {
                      setSelected(null);
                    }
                  }}
                  className={`relative aspect-square min-w-0 min-h-0 overflow-hidden flex items-center justify-center text-2xl desktop:text-3xl leading-none transition-colors ${baseBg} ${lastMoveClass} ${
                    isCheckedKing ? 'bg-accent-rose/70 ring-2 ring-inset ring-rose-300' : ''
                  } ${isSelected ? 'ring-2 ring-inset ring-accent-primary bg-accent-primary/45' : ''} ${
                    isTarget ? 'bg-status-online/45' : ''
                  }`}
                >
                  {dispC === 0 && (
                    <span className={`absolute top-0.5 left-1 text-[9px] font-bold pointer-events-none opacity-70 ${dark ? 'text-slate-200' : 'text-slate-800'}`}>
                      {8 - r}
                    </span>
                  )}
                  {dispR === 7 && (
                    <span className={`absolute bottom-0.5 right-1 text-[9px] font-bold pointer-events-none opacity-70 ${dark ? 'text-slate-200' : 'text-slate-800'}`}>
                      {FILES[c]}
                    </span>
                  )}
                  {piece && (
                    <span
                      draggable={canDrag}
                      onDragStart={(e) => {
                        if (!canDrag) {
                          e.preventDefault();
                          return;
                        }
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('text/plain', String(i));
                        setDragFrom(i);
                        setSelected(i);
                      }}
                      onDragEnd={() => {
                        setDragFrom(null);
                      }}
                      className={`flex items-center justify-center w-full h-full ${
                        canDrag ? 'cursor-grab active:cursor-grabbing' : ''
                      } ${
                        isWhitePiece
                          ? 'text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.95)]'
                          : 'text-zinc-950 drop-shadow-[0_1px_1px_rgba(255,255,255,0.5)]'
                      }`}
                    >
                      {PIECE_GLYPHS[piece]}
                    </span>
                  )}
                  {!piece && isTarget && (
                    <span className="w-2.5 h-2.5 rounded-full bg-status-online shadow pointer-events-none" />
                  )}
                </button>
              );
            })}
          </div>

          {/* Pawn promotion picker overlay */}
          {pendingPromotion && (
            <div className="absolute inset-0 bg-black/60 backdrop-blur-[2px] rounded-xl flex items-center justify-center p-4 z-10">
              <div className="bg-surface-channel border border-border-hard rounded-xl p-4 shadow-2xl flex flex-col items-center gap-3">
                <span className="text-xs font-semibold text-txt-primary">
                  {t('activities.chess.choosePromotion')}
                </span>
                <div className="flex items-center gap-2">
                  {(['q', 'r', 'b', 'n'] as const).map((promo) => {
                    const glyphKey = (turn === 'w' ? promo.toUpperCase() : promo) as Exclude<ChessPiece, null>;
                    return (
                      <button
                        key={promo}
                        type="button"
                        onClick={() => finalizePlayerMove({ ...pendingPromotion, promotion: promo })}
                        className="w-12 h-12 rounded-lg bg-surface-base hover:bg-accent-primary/25 border border-white/15 text-3xl flex items-center justify-center transition-colors"
                      >
                        {PIECE_GLYPHS[glyphKey]}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="w-full">{renderPlayerCard(bottomSide)}</div>

        {/* Draw offer banner + Resign / Offer Draw buttons */}
        {!isSpectator && !gameResult && !waitingForOpponent && (
          <div className="w-full flex flex-col gap-1.5">
            {drawOfferBy && drawOfferBy !== mySide && (
              <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-accent-amber/15 border border-accent-amber/50 text-xs">
                <span className="font-medium text-amber-200">{t('activities.opponentOfferedDraw')}</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleRespondDraw(true)}
                    className="px-2.5 py-1 rounded bg-status-online text-zinc-950 font-semibold hover:opacity-90"
                  >
                    {t('activities.acceptDraw')}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRespondDraw(false)}
                    className="px-2.5 py-1 rounded bg-surface-base border border-white/10 text-txt-primary hover:bg-interactive-hover"
                  >
                    {t('activities.declineDraw')}
                  </button>
                </div>
              </div>
            )}
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={drawOfferBy === mySide}
                onClick={handleOfferDraw}
                className="px-2.5 py-1 rounded-lg bg-surface-base hover:bg-interactive-hover disabled:opacity-50 border border-white/[0.08] text-xs font-medium text-txt-secondary hover:text-txt-primary transition-colors"
              >
                {drawOfferBy === mySide ? t('activities.drawOfferedByYou') : t('activities.offerDraw')}
              </button>
              <button
                type="button"
                onClick={handleResign}
                className="px-2.5 py-1 rounded-lg bg-accent-rose/15 hover:bg-accent-rose/25 border border-accent-rose/40 text-xs font-medium text-accent-rose transition-colors"
              >
                {t('activities.resign')}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Right column: Move history table + Copy/Export PGN */}
      <div className="w-full max-w-[500px] desktop:w-[270px] bg-surface-base/70 border border-white/[0.08] rounded-xl p-3 flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-txt-secondary">
            {t('activities.chess.moveHistory')}
          </h3>
          <span className="text-[11px] font-mono text-txt-tertiary tabular-nums">
            {history.length}
          </span>
        </div>

        <div
          ref={historyListRef}
          className="h-[220px] desktop:h-[400px] overflow-y-auto rounded-lg bg-surface-chat/60 border border-white/[0.06] text-xs font-mono"
        >
          {moveRows.length === 0 ? (
            <div className="h-full flex items-center justify-center text-txt-tertiary text-xs font-sans">
              {t('activities.chess.noMovesYet')}
            </div>
          ) : (
            <table className="w-full border-collapse">
              <tbody>
                {moveRows.map((row) => {
                  const isLastWhite = row.white?.ply === history.length;
                  const isLastBlack = row.black?.ply === history.length;
                  return (
                    <tr key={row.moveNumber} className="border-b border-white/[0.04] last:border-b-0">
                      <td className="px-2 py-1 text-txt-tertiary w-9 tabular-nums select-none">
                        {row.moveNumber}.
                      </td>
                      <td className={`px-2 py-1 tabular-nums ${isLastWhite ? 'bg-amber-400/20 text-amber-200 font-bold' : 'text-txt-primary'}`}>
                        {row.white?.san ?? ''}
                      </td>
                      <td className={`px-2 py-1 tabular-nums ${isLastBlack ? 'bg-amber-400/20 text-amber-200 font-bold' : 'text-txt-primary'}`}>
                        {row.black?.san ?? ''}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            disabled={history.length === 0}
            onClick={handleCopyPgn}
            className="px-2.5 py-1.5 rounded-lg bg-surface-channel hover:bg-interactive-hover disabled:opacity-40 border border-white/[0.08] text-xs font-medium text-txt-primary transition-colors"
          >
            {pgnCopied ? t('activities.chess.copiedPgn') : t('activities.chess.copyPgn')}
          </button>
          <button
            type="button"
            disabled={history.length === 0}
            onClick={handleExportPgn}
            className="px-2.5 py-1.5 rounded-lg bg-accent-primary/20 hover:bg-accent-primary/30 disabled:opacity-40 border border-accent-primary/40 text-xs font-medium text-accent-primary transition-colors"
          >
            {t('activities.chess.exportPgn')}
          </button>
        </div>
      </div>
    </div>
  );
}
