import { useEffect, useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useActivityGameStore,
  subscribeActivityMove,
  subscribeActivityReset,
} from '../../../stores/activityGameStore';
import { useAuthStore } from '../../../stores/authStore';

type Cell = 'X' | 'O' | null;

const WIN_LINES: readonly [number, number, number][] = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6],
];

function checkWinner(board: Cell[]): { winner: 'X' | 'O' | 'draw' | null; line: number[] | null } {
  for (const [a, b, c] of WIN_LINES) {
    if (board[a] && board[a] === board[b] && board[a] === board[c]) {
      return { winner: board[a], line: [a, b, c] };
    }
  }
  if (board.every((c) => c !== null)) return { winner: 'draw', line: null };
  return { winner: null, line: null };
}

function bestBotMove(board: Cell[]): number {
  const empty: number[] = [];
  for (let i = 0; i < 9; i++) if (!board[i]) empty.push(i);
  if (empty.length === 0) return -1;

  // Win if possible
  for (const idx of empty) {
    const next = [...board];
    next[idx] = 'O';
    if (checkWinner(next).winner === 'O') return idx;
  }
  // Block player win
  for (const idx of empty) {
    const next = [...board];
    next[idx] = 'X';
    if (checkWinner(next).winner === 'X') return idx;
  }
  if (board[4] === null) return 4;
  const corners = [0, 2, 6, 8].filter((i) => board[i] === null);
  if (corners.length > 0) return corners[Math.floor(Math.random() * corners.length)] ?? -1;
  return empty[Math.floor(Math.random() * empty.length)] ?? -1;
}

export function TicTacToeGame() {
  const { t } = useTranslation('voice');
  const session = useActivityGameStore((s) => s.session);
  const sendMove = useActivityGameStore((s) => s.sendMove);
  const sendReset = useActivityGameStore((s) => s.sendReset);
  const userId = useAuthStore((s) => s.user?.id ?? 'local');

  const [board, setBoard] = useState<Cell[]>(() => Array<Cell>(9).fill(null));
  const [turn, setTurn] = useState<'X' | 'O'>('X');

  const isSolo = !session || session.role === 'solo';
  const myMark: 'X' | 'O' = session?.role === 'guest' ? 'O' : 'X';
  const waitingForOpponent = session?.role === 'host' && !session.guestId;

  const { winner, line } = checkWinner(board);
  const isMyTurn = !winner && !waitingForOpponent && (isSolo ? turn === 'X' : turn === myMark);

  const resetBoard = useCallback((broadcast: boolean) => {
    setBoard(Array<Cell>(9).fill(null));
    setTurn('X');
    if (broadcast && !isSolo) sendReset(userId);
  }, [isSolo, sendReset, userId]);

  useEffect(() => {
    const unsubMove = subscribeActivityMove((msg) => {
      if (msg.gameId !== 'tictactoe') return;
      const idx = msg.payload.index;
      const mark = msg.payload.mark;
      if (typeof idx !== 'number' || idx < 0 || idx > 8 || (mark !== 'X' && mark !== 'O')) return;
      setBoard((prev) => {
        if (prev[idx] !== null) return prev;
        const next = [...prev];
        next[idx] = mark;
        return next;
      });
      setTurn(mark === 'X' ? 'O' : 'X');
    });
    const unsubReset = subscribeActivityReset((msg) => {
      if (msg.gameId !== 'tictactoe') return;
      setBoard(Array<Cell>(9).fill(null));
      setTurn('X');
    });
    return () => {
      unsubMove();
      unsubReset();
    };
  }, []);

  // Bot turn in solo mode
  useEffect(() => {
    if (!isSolo || winner || turn !== 'O') return;
    const timer = window.setTimeout(() => {
      setBoard((prev) => {
        const move = bestBotMove(prev);
        if (move < 0) return prev;
        const next = [...prev];
        next[move] = 'O';
        return next;
      });
      setTurn('X');
    }, 320);
    return () => window.clearTimeout(timer);
  }, [isSolo, winner, turn]);

  const handleCellClick = (idx: number) => {
    if (!isMyTurn || board[idx] !== null) return;
    const next = [...board];
    next[idx] = myMark;
    setBoard(next);
    setTurn(myMark === 'X' ? 'O' : 'X');
    if (!isSolo) {
      sendMove({ index: idx, mark: myMark }, userId);
    }
  };

  const statusText = waitingForOpponent
    ? t('activities.waitingForOpponent')
    : winner === 'draw'
      ? t('activities.status.draw')
      : winner
        ? (winner === myMark ? t('activities.status.youWin') : t('activities.status.youLose'))
        : isMyTurn
          ? t('activities.status.yourTurn')
          : t('activities.status.opponentTurn');

  return (
    <div className="flex flex-col items-center gap-4 py-2">
      <div className="flex items-center justify-between w-full max-w-[300px]">
        <span className="text-sm font-medium text-txt-primary">{statusText}</span>
        <button
          type="button"
          onClick={() => resetBoard(true)}
          className="px-2.5 py-1 rounded-md bg-surface-base hover:bg-interactive-hover text-xs font-medium text-txt-primary transition-colors"
        >
          {t('activities.restart')}
        </button>
      </div>

      <div className="grid grid-cols-3 gap-2 w-full max-w-[300px] aspect-square">
        {board.map((cell, i) => {
          const isWinCell = line?.includes(i) ?? false;
          return (
            <button
              key={i}
              type="button"
              onClick={() => handleCellClick(i)}
              disabled={!isMyTurn || cell !== null}
              className={`rounded-xl text-4xl font-bold flex items-center justify-center border transition-all ${
                isWinCell
                  ? 'bg-status-online/25 border-status-online text-status-online'
                  : 'bg-surface-base/90 border-white/[0.08] hover:bg-interactive-hover disabled:hover:bg-surface-base/90'
              } ${cell === 'X' ? 'text-accent-primary' : cell === 'O' ? 'text-accent-amber' : ''}`}
            >
              {cell ?? ''}
            </button>
          );
        })}
      </div>
    </div>
  );
}
