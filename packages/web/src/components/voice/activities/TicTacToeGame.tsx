import { useEffect, useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useActivityGameStore,
  subscribeActivityMove,
  subscribeActivityReset,
} from '../../../stores/activityGameStore';
import { useAuthStore } from '../../../stores/authStore';
import { PlayerAvatarCard } from './PlayerAvatarBadge';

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

function bestBotMove(board: Cell[], botMark: 'X' | 'O'): number {
  const oppMark: 'X' | 'O' = botMark === 'X' ? 'O' : 'X';
  const empty: number[] = [];
  for (let i = 0; i < 9; i++) if (!board[i]) empty.push(i);
  if (empty.length === 0) return -1;

  for (const idx of empty) {
    const next = [...board];
    next[idx] = botMark;
    if (checkWinner(next).winner === botMark) return idx;
  }
  for (const idx of empty) {
    const next = [...board];
    next[idx] = oppMark;
    if (checkWinner(next).winner === oppMark) return idx;
  }
  if (board[4] === null) return 4;
  const corners = [0, 2, 6, 8].filter((i) => board[i] === null);
  if (corners.length > 0) return corners[Math.floor(Math.random() * corners.length)] ?? -1;
  return empty[Math.floor(Math.random() * empty.length)] ?? -1;
}

function MarkSvg({ mark }: { mark: 'X' | 'O' }) {
  if (mark === 'X') {
    return (
      <svg width="46" height="46" viewBox="0 0 48 48" fill="none" aria-hidden="true">
        <line x1="11" y1="11" x2="37" y2="37" stroke="currentColor" strokeWidth="6" strokeLinecap="round" />
        <line x1="37" y1="11" x2="11" y2="37" stroke="currentColor" strokeWidth="6" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg width="46" height="46" viewBox="0 0 48 48" fill="none" aria-hidden="true">
      <circle cx="24" cy="24" r="14" stroke="currentColor" strokeWidth="6" />
    </svg>
  );
}

export function TicTacToeGame() {
  const { t } = useTranslation('voice');
  const session = useActivityGameStore((s) => s.session);
  const sendMove = useActivityGameStore((s) => s.sendMove);
  const sendReset = useActivityGameStore((s) => s.sendReset);
  const user = useAuthStore((s) => s.user);
  const userId = user?.id ?? 'local';
  const myDisplayName = user?.displayName || user?.username || 'You';

  const [board, setBoard] = useState<Cell[]>(() => Array<Cell>(9).fill(null));
  const [turn, setTurn] = useState<'X' | 'O'>('X');
  const [roundOffset, setRoundOffset] = useState(0);
  const [scores, setScores] = useState({ X: 0, O: 0, draw: 0 });
  const [scoredThisRound, setScoredThisRound] = useState(false);

  const isSolo = !session || session.role === 'solo';
  const hostPlaysX = roundOffset % 2 === 0;
  const myMark: 'X' | 'O' = isSolo
    ? (hostPlaysX ? 'X' : 'O')
    : (session?.role === 'guest' ? (hostPlaysX ? 'O' : 'X') : (hostPlaysX ? 'X' : 'O'));
  const botMark: 'X' | 'O' = myMark === 'X' ? 'O' : 'X';
  const waitingForOpponent = session?.role === 'host' && !session.guestId;

  const playerXName = isSolo
    ? (hostPlaysX ? myDisplayName : t('activities.botLabel'))
    : (hostPlaysX ? (session?.hostName ?? myDisplayName) : (session?.guestName ?? t('activities.waitingShort')));
  const playerOName = isSolo
    ? (hostPlaysX ? t('activities.botLabel') : myDisplayName)
    : (hostPlaysX ? (session?.guestName ?? t('activities.waitingShort')) : (session?.hostName ?? myDisplayName));

  const { winner, line } = checkWinner(board);
  const isMyTurn = !winner && !waitingForOpponent && turn === myMark;

  useEffect(() => {
    if (winner && !scoredThisRound) {
      setScoredThisRound(true);
      setScores((prev) => ({
        ...prev,
        [winner]: prev[winner] + 1,
      }));
    }
  }, [winner, scoredThisRound]);

  const resetBoard = useCallback((broadcast: boolean) => {
    setRoundOffset((v) => 1 - v);
    setBoard(Array<Cell>(9).fill(null));
    setTurn('X');
    setScoredThisRound(false);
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
      setRoundOffset((v) => 1 - v);
      setBoard(Array<Cell>(9).fill(null));
      setTurn('X');
      setScoredThisRound(false);
    });
    return () => {
      unsubMove();
      unsubReset();
    };
  }, []);

  useEffect(() => {
    if (!isSolo || winner || turn !== botMark) return;
    const timer = window.setTimeout(() => {
      setBoard((prev) => {
        const move = bestBotMove(prev, botMark);
        if (move < 0) return prev;
        const next = [...prev];
        next[move] = botMark;
        return next;
      });
      setTurn(myMark);
    }, 320);
    return () => window.clearTimeout(timer);
  }, [botMark, isSolo, myMark, turn, winner]);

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
    <div className="flex flex-col items-center gap-4 py-1 w-full max-w-[440px]">
      {/* Player cards showing avatar + name + X vs O + score */}
      <div className="grid grid-cols-2 gap-2.5 w-full">
        <PlayerAvatarCard
          userId={isSolo ? (hostPlaysX ? userId : null) : (hostPlaysX ? session?.hostId : session?.guestId)}
          isBot={isSolo && !hostPlaysX}
          name={playerXName}
          active={!winner && turn === 'X'}
          accentClass="bg-accent-primary/15 border-accent-primary/60 shadow-sm"
          roleBadge={
            <span className="w-4 h-4 rounded-full bg-accent-primary text-white font-extrabold text-[10px] flex items-center justify-center ring-2 ring-surface-channel">
              {/* i18n-check: allow-literal tic-tac-toe X symbol */}
              X
            </span>
          }
          trailing={<span className="text-sm font-bold text-accent-primary tabular-nums">{scores.X}</span>}
        />

        <PlayerAvatarCard
          userId={isSolo ? (hostPlaysX ? null : userId) : (hostPlaysX ? session?.guestId : session?.hostId)}
          isBot={isSolo && hostPlaysX}
          name={playerOName}
          active={!winner && turn === 'O'}
          accentClass="bg-accent-amber/15 border-accent-amber/60 shadow-sm"
          roleBadge={
            <span className="w-4 h-4 rounded-full bg-accent-amber text-zinc-950 font-extrabold text-[10px] flex items-center justify-center ring-2 ring-surface-channel">
              {/* i18n-check: allow-literal tic-tac-toe O symbol */}
              O
            </span>
          }
          trailing={<span className="text-sm font-bold text-accent-amber tabular-nums">{scores.O}</span>}
        />
      </div>

      {/* Status + Restart */}
      <div className="flex items-center justify-between w-full px-1">
        <span
          className={`text-sm font-semibold ${
            winner === myMark
              ? 'text-status-online'
              : winner && winner !== 'draw'
                ? 'text-accent-rose'
                : 'text-txt-primary'
          }`}
        >
          {statusText}
        </span>
        <button
          type="button"
          onClick={() => resetBoard(true)}
          className="px-3 py-1 rounded-lg bg-surface-base hover:bg-interactive-hover border border-white/[0.08] text-xs font-medium text-txt-primary transition-colors"
        >
          {t('activities.restart')}
        </button>
      </div>

      {/* Fixed-size 3x3 grid — cells never shift or resize */}
      <div className="grid grid-cols-3 gap-2.5 p-2.5 rounded-2xl bg-surface-base/60 border border-white/[0.08]">
        {board.map((cell, i) => {
          const isWinCell = line?.includes(i) ?? false;
          return (
            <button
              key={i}
              type="button"
              onClick={() => handleCellClick(i)}
              disabled={!isMyTurn || cell !== null}
              className={`w-[88px] h-[88px] rounded-xl flex items-center justify-center border-2 transition-all select-none ${
                isWinCell
                  ? 'bg-status-online/20 border-status-online text-status-online scale-[1.02]'
                  : 'bg-surface-channel/90 border-white/[0.08] hover:border-accent-primary/40 hover:bg-interactive-hover disabled:hover:bg-surface-channel/90 disabled:hover:border-white/[0.08]'
              } ${
                !isWinCell && cell === 'X'
                  ? 'text-accent-primary'
                  : !isWinCell && cell === 'O'
                    ? 'text-accent-amber'
                    : ''
              }`}
            >
              {cell ? <MarkSvg mark={cell} /> : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
