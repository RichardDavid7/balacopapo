import { useEffect, useState, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useActivityGameStore,
  subscribeActivityMove,
  subscribeActivityReset,
} from '../../../stores/activityGameStore';
import { useAuthStore } from '../../../stores/authStore';

type Piece = 'r' | 'R' | 'b' | 'B' | null; // r/R = red (bottom, host), b/B = black (top, guest/bot)
type Side = 'r' | 'b';

interface Move {
  from: number;
  to: number;
  capture?: number;
}

function initialBoard(): Piece[] {
  const b = Array<Piece>(64).fill(null);
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if ((r + c) % 2 === 1) {
        if (r < 3) b[r * 8 + c] = 'b';
        else if (r > 4) b[r * 8 + c] = 'r';
      }
    }
  }
  return b;
}

function pieceSide(p: Piece): Side | null {
  if (!p) return null;
  return p === 'r' || p === 'R' ? 'r' : 'b';
}

function getLegalMoves(board: Piece[], side: Side): Move[] {
  const captures: Move[] = [];
  const normals: Move[] = [];
  for (let i = 0; i < 64; i++) {
    const p = board[i] ?? null;
    if (pieceSide(p) !== side) continue;
    const r = Math.floor(i / 8);
    const c = i % 8;
    const isKing = p === 'R' || p === 'B';
    const dirs: readonly [number, number][] = isKing
      ? [[-1, -1], [-1, 1], [1, -1], [1, 1]]
      : side === 'r'
        ? [[-1, -1], [-1, 1]]
        : [[1, -1], [1, 1]];

    for (const [dr, dc] of dirs) {
      const nr = r + dr;
      const nc = c + dc;
      if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
        const nIdx = nr * 8 + nc;
        const nPiece = board[nIdx] ?? null;
        if (nPiece === null) {
          normals.push({ from: i, to: nIdx });
        } else if (pieceSide(nPiece) !== side) {
          const jr = nr + dr;
          const jc = nc + dc;
          if (jr >= 0 && jr < 8 && jc >= 0 && jc < 8) {
            const jIdx = jr * 8 + jc;
            if ((board[jIdx] ?? null) === null) {
              captures.push({ from: i, to: jIdx, capture: nIdx });
            }
          }
        }
      }
    }
  }
  return captures.length > 0 ? captures : normals;
}

function applyMove(board: Piece[], move: Move): Piece[] {
  const next = [...board];
  let piece: Piece = next[move.from] ?? null;
  next[move.from] = null;
  if (move.capture !== undefined) next[move.capture] = null;
  const toRow = Math.floor(move.to / 8);
  if (piece === 'r' && toRow === 0) piece = 'R';
  if (piece === 'b' && toRow === 7) piece = 'B';
  next[move.to] = piece;
  return next;
}

export function CheckersGame() {
  const { t } = useTranslation('voice');
  const session = useActivityGameStore((s) => s.session);
  const sendMove = useActivityGameStore((s) => s.sendMove);
  const sendReset = useActivityGameStore((s) => s.sendReset);
  const userId = useAuthStore((s) => s.user?.id ?? 'local');

  const isSolo = !session || session.role === 'solo';
  const mySide: Side = session?.role === 'guest' ? 'b' : 'r';
  const waitingForOpponent = session?.role === 'host' && !session.guestId;

  const [board, setBoard] = useState<Piece[]>(() => initialBoard());
  const [turn, setTurn] = useState<Side>('r');
  const [selected, setSelected] = useState<number | null>(null);

  const legalMoves = useMemo(() => getLegalMoves(board, turn), [board, turn]);
  const winner: Side | null = legalMoves.length === 0 ? (turn === 'r' ? 'b' : 'r') : null;
  const isMyTurn = !winner && !waitingForOpponent && (isSolo ? turn === 'r' : turn === mySide);

  const selectedMoves = useMemo(
    () => (selected !== null ? legalMoves.filter((m) => m.from === selected) : []),
    [legalMoves, selected],
  );

  const resetGame = useCallback((broadcast: boolean) => {
    setBoard(initialBoard());
    setTurn('r');
    setSelected(null);
    if (broadcast && !isSolo) sendReset(userId);
  }, [isSolo, sendReset, userId]);

  useEffect(() => {
    const unsubMove = subscribeActivityMove((msg) => {
      if (msg.gameId !== 'checkers') return;
      const from = msg.payload.from;
      const to = msg.payload.to;
      const capture = typeof msg.payload.capture === 'number' ? msg.payload.capture : undefined;
      if (typeof from !== 'number' || typeof to !== 'number') return;
      setBoard((prev) => applyMove(prev, { from, to, capture }));
      setTurn((prev) => (prev === 'r' ? 'b' : 'r'));
      setSelected(null);
    });
    const unsubReset = subscribeActivityReset((msg) => {
      if (msg.gameId !== 'checkers') return;
      setBoard(initialBoard());
      setTurn('r');
      setSelected(null);
    });
    return () => {
      unsubMove();
      unsubReset();
    };
  }, []);

  // Bot move in solo mode
  useEffect(() => {
    if (!isSolo || winner || turn !== 'b') return;
    const timer = window.setTimeout(() => {
      const moves = getLegalMoves(board, 'b');
      if (moves.length === 0) return;
      const choice = moves[Math.floor(Math.random() * moves.length)];
      if (!choice) return;
      setBoard((prev) => applyMove(prev, choice));
      setTurn('r');
    }, 360);
    return () => window.clearTimeout(timer);
  }, [board, isSolo, turn, winner]);

  const handleSquareClick = (idx: number) => {
    if (!isMyTurn) return;
    const targetMove = selectedMoves.find((m) => m.to === idx);
    if (targetMove) {
      setBoard((prev) => applyMove(prev, targetMove));
      setTurn(turn === 'r' ? 'b' : 'r');
      setSelected(null);
      if (!isSolo) {
        sendMove(
          {
            from: targetMove.from,
            to: targetMove.to,
            ...(targetMove.capture !== undefined ? { capture: targetMove.capture } : {}),
          },
          userId,
        );
      }
      return;
    }
    if (pieceSide(board[idx] ?? null) === turn && legalMoves.some((m) => m.from === idx)) {
      setSelected(idx === selected ? null : idx);
    } else {
      setSelected(null);
    }
  };

  const statusText = waitingForOpponent
    ? t('activities.waitingForOpponent')
    : winner
      ? (winner === mySide ? t('activities.status.youWin') : t('activities.status.youLose'))
      : isMyTurn
        ? t('activities.status.yourTurn')
        : t('activities.status.opponentTurn');

  return (
    <div className="flex flex-col items-center gap-3 py-1">
      <div className="flex items-center justify-between w-full max-w-[360px]">
        <span className="text-sm font-medium text-txt-primary">{statusText}</span>
        <button
          type="button"
          onClick={() => resetGame(true)}
          className="px-2.5 py-1 rounded-md bg-surface-base hover:bg-interactive-hover text-xs font-medium text-txt-primary transition-colors"
        >
          {t('activities.restart')}
        </button>
      </div>

      <div className="grid grid-cols-8 w-full max-w-[360px] aspect-square rounded-lg overflow-hidden border border-white/10">
        {board.map((piece, i) => {
          const r = Math.floor(i / 8);
          const c = i % 8;
          const dark = (r + c) % 2 === 1;
          const isSelected = selected === i;
          const isTarget = selectedMoves.some((m) => m.to === i);
          const isKing = piece === 'R' || piece === 'B';
          return (
            <button
              key={i}
              type="button"
              onClick={() => handleSquareClick(i)}
              className={`relative flex items-center justify-center transition-colors ${
                dark ? 'bg-slate-800' : 'bg-slate-600/40'
              } ${isSelected ? 'ring-2 ring-inset ring-accent-primary' : ''} ${
                isTarget ? 'bg-status-online/35' : ''
              }`}
            >
              {piece && (
                <span
                  className={`w-[76%] h-[76%] rounded-full flex items-center justify-center text-xs font-bold shadow-md border-2 ${
                    pieceSide(piece) === 'r'
                      ? 'bg-rose-500 border-rose-300 text-white'
                      : 'bg-zinc-900 border-zinc-500 text-amber-300'
                  }`}
                >
                  {/* i18n-check: allow-literal crown symbol for promoted king */}
                  {isKing ? '♛' : ''}
                </span>
              )}
              {!piece && isTarget && (
                <span className="w-2.5 h-2.5 rounded-full bg-status-online" />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
