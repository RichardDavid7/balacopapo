import { useEffect, useState, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useActivityGameStore,
  subscribeActivityMove,
  subscribeActivityReset,
} from '../../../stores/activityGameStore';
import { useAuthStore } from '../../../stores/authStore';

// Uppercase = White (bottom, host), Lowercase = Black (top, guest/bot)
type ChessPiece = 'P' | 'R' | 'N' | 'B' | 'Q' | 'K' | 'p' | 'r' | 'n' | 'b' | 'q' | 'k' | null;
type ChessSide = 'w' | 'b';

interface ChessMove {
  from: number;
  to: number;
}

const PIECE_GLYPHS: Record<Exclude<ChessPiece, null>, string> = {
  K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘', P: '♙',
  k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟',
};

const PIECE_VALUES: Record<string, number> = {
  p: 1, n: 3, b: 3, r: 5, q: 9, k: 100,
};

function initialChessBoard(): ChessPiece[] {
  return [
    'r', 'n', 'b', 'q', 'k', 'b', 'n', 'r',
    'p', 'p', 'p', 'p', 'p', 'p', 'p', 'p',
    null, null, null, null, null, null, null, null,
    null, null, null, null, null, null, null, null,
    null, null, null, null, null, null, null, null,
    null, null, null, null, null, null, null, null,
    'P', 'P', 'P', 'P', 'P', 'P', 'P', 'P',
    'R', 'N', 'B', 'Q', 'K', 'B', 'N', 'R',
  ];
}

function sideOf(p: ChessPiece): ChessSide | null {
  if (!p) return null;
  return p === p.toUpperCase() ? 'w' : 'b';
}

function generatePseudoMoves(board: ChessPiece[], side: ChessSide): ChessMove[] {
  const moves: ChessMove[] = [];
  const inBounds = (r: number, c: number) => r >= 0 && r < 8 && c >= 0 && c < 8;

  for (let i = 0; i < 64; i++) {
    const p = board[i] ?? null;
    if (sideOf(p) !== side || !p) continue;
    const r = Math.floor(i / 8);
    const c = i % 8;
    const kind = p.toLowerCase();

    if (kind === 'p') {
      const dir = side === 'w' ? -1 : 1;
      const startRow = side === 'w' ? 6 : 1;
      const nr = r + dir;
      if (inBounds(nr, c) && (board[nr * 8 + c] ?? null) === null) {
        moves.push({ from: i, to: nr * 8 + c });
        const nr2 = r + dir * 2;
        if (r === startRow && (board[nr2 * 8 + c] ?? null) === null) {
          moves.push({ from: i, to: nr2 * 8 + c });
        }
      }
      for (const dc of [-1, 1]) {
        const nc = c + dc;
        if (inBounds(nr, nc)) {
          const target = board[nr * 8 + nc] ?? null;
          if (target && sideOf(target) !== side) {
            moves.push({ from: i, to: nr * 8 + nc });
          }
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

function applyChessMove(board: ChessPiece[], move: ChessMove): ChessPiece[] {
  const next = [...board];
  let piece: ChessPiece = next[move.from] ?? null;
  next[move.from] = null;
  const toRow = Math.floor(move.to / 8);
  if (piece === 'P' && toRow === 0) piece = 'Q';
  if (piece === 'p' && toRow === 7) piece = 'q';
  next[move.to] = piece;
  return next;
}

function isKingInCheck(board: ChessPiece[], side: ChessSide): boolean {
  const kingChar: ChessPiece = side === 'w' ? 'K' : 'k';
  const kingIdx = board.indexOf(kingChar);
  if (kingIdx < 0) return true;
  const enemy: ChessSide = side === 'w' ? 'b' : 'w';
  return generatePseudoMoves(board, enemy).some((m) => m.to === kingIdx);
}

function getLegalChessMoves(board: ChessPiece[], side: ChessSide): ChessMove[] {
  return generatePseudoMoves(board, side).filter((m) => !isKingInCheck(applyChessMove(board, m), side));
}

function pickBotChessMove(board: ChessPiece[]): ChessMove | null {
  const moves = getLegalChessMoves(board, 'b');
  if (moves.length === 0) return null;
  let bestScore = -9999;
  let bestMoves: ChessMove[] = [];
  for (const m of moves) {
    const captured = board[m.to];
    let score = captured ? (PIECE_VALUES[captured.toLowerCase()] ?? 0) * 10 : 0;
    const toRow = Math.floor(m.to / 8);
    const toCol = m.to % 8;
    // Slight center bonus
    if (toRow >= 2 && toRow <= 5 && toCol >= 2 && toCol <= 5) score += 1;
    const after = applyChessMove(board, m);
    if (isKingInCheck(after, 'w')) score += 3;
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
  const sendReset = useActivityGameStore((s) => s.sendReset);
  const userId = useAuthStore((s) => s.user?.id ?? 'local');

  const isSolo = !session || session.role === 'solo';
  const mySide: ChessSide = session?.role === 'guest' ? 'b' : 'w';
  const waitingForOpponent = session?.role === 'host' && !session.guestId;

  const [board, setBoard] = useState<ChessPiece[]>(() => initialChessBoard());
  const [turn, setTurn] = useState<ChessSide>('w');
  const [selected, setSelected] = useState<number | null>(null);

  const legalMoves = useMemo(() => getLegalChessMoves(board, turn), [board, turn]);
  const inCheck = useMemo(() => isKingInCheck(board, turn), [board, turn]);
  const gameResult: 'w' | 'b' | 'draw' | null =
    legalMoves.length === 0 ? (inCheck ? (turn === 'w' ? 'b' : 'w') : 'draw') : null;

  const isMyTurn = !gameResult && !waitingForOpponent && (isSolo ? turn === 'w' : turn === mySide);
  const selectedMoves = useMemo(
    () => (selected !== null ? legalMoves.filter((m) => m.from === selected) : []),
    [legalMoves, selected],
  );

  const resetGame = useCallback((broadcast: boolean) => {
    setBoard(initialChessBoard());
    setTurn('w');
    setSelected(null);
    if (broadcast && !isSolo) sendReset(userId);
  }, [isSolo, sendReset, userId]);

  useEffect(() => {
    const unsubMove = subscribeActivityMove((msg) => {
      if (msg.gameId !== 'chess') return;
      const from = msg.payload.from;
      const to = msg.payload.to;
      if (typeof from !== 'number' || typeof to !== 'number') return;
      setBoard((prev) => applyChessMove(prev, { from, to }));
      setTurn((prev) => (prev === 'w' ? 'b' : 'w'));
      setSelected(null);
    });
    const unsubReset = subscribeActivityReset((msg) => {
      if (msg.gameId !== 'chess') return;
      setBoard(initialChessBoard());
      setTurn('w');
      setSelected(null);
    });
    return () => {
      unsubMove();
      unsubReset();
    };
  }, []);

  useEffect(() => {
    if (!isSolo || gameResult || turn !== 'b') return;
    const timer = window.setTimeout(() => {
      const move = pickBotChessMove(board);
      if (!move) return;
      setBoard((prev) => applyChessMove(prev, move));
      setTurn('w');
    }, 380);
    return () => window.clearTimeout(timer);
  }, [board, gameResult, isSolo, turn]);

  const handleSquareClick = (idx: number) => {
    if (!isMyTurn) return;
    const targetMove = selectedMoves.find((m) => m.to === idx);
    if (targetMove) {
      setBoard((prev) => applyChessMove(prev, targetMove));
      setTurn(turn === 'w' ? 'b' : 'w');
      setSelected(null);
      if (!isSolo) sendMove({ from: targetMove.from, to: targetMove.to }, userId);
      return;
    }
    if (sideOf(board[idx] ?? null) === turn && legalMoves.some((m) => m.from === idx)) {
      setSelected(idx === selected ? null : idx);
    } else {
      setSelected(null);
    }
  };

  const statusText = waitingForOpponent
    ? t('activities.waitingForOpponent')
    : gameResult === 'draw'
      ? t('activities.status.draw')
      : gameResult
        ? (gameResult === mySide ? t('activities.status.youWin') : t('activities.status.youLose'))
        : isMyTurn
          ? (inCheck ? t('activities.status.yourTurnCheck') : t('activities.status.yourTurn'))
          : t('activities.status.opponentTurn');

  return (
    <div className="flex flex-col items-center gap-3 py-1">
      <div className="flex items-center justify-between w-full max-w-[380px]">
        <span className="text-sm font-medium text-txt-primary">{statusText}</span>
        <button
          type="button"
          onClick={() => resetGame(true)}
          className="px-2.5 py-1 rounded-md bg-surface-base hover:bg-interactive-hover text-xs font-medium text-txt-primary transition-colors"
        >
          {t('activities.restart')}
        </button>
      </div>

      <div className="grid grid-cols-8 w-full max-w-[380px] aspect-square rounded-lg overflow-hidden border border-white/10 select-none">
        {board.map((piece, i) => {
          const r = Math.floor(i / 8);
          const c = i % 8;
          const dark = (r + c) % 2 === 1;
          const isSelected = selected === i;
          const isTarget = selectedMoves.some((m) => m.to === i);
          const isWhitePiece = sideOf(piece) === 'w';
          return (
            <button
              key={i}
              type="button"
              onClick={() => handleSquareClick(i)}
              className={`relative flex items-center justify-center text-2xl desktop:text-3xl leading-none transition-colors ${
                dark ? 'bg-slate-700' : 'bg-slate-400/70'
              } ${isSelected ? 'ring-2 ring-inset ring-accent-primary bg-accent-primary/35' : ''} ${
                isTarget ? 'bg-status-online/40' : ''
              }`}
            >
              {piece && (
                <span
                  className={
                    isWhitePiece
                      ? 'text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]'
                      : 'text-zinc-950 drop-shadow-[0_1px_1px_rgba(255,255,255,0.4)]'
                  }
                >
                  {PIECE_GLYPHS[piece]}
                </span>
              )}
              {!piece && isTarget && (
                <span className="w-2.5 h-2.5 rounded-full bg-status-online/90" />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
