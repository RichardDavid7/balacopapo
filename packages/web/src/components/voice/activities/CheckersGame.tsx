import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useActivityGameStore,
  subscribeActivityMove,
  subscribeActivityReset,
} from '../../../stores/activityGameStore';
import { useAuthStore } from '../../../stores/authStore';
import { PlayerAvatarCard } from './PlayerAvatarBadge';

type Piece = 'r' | 'R' | 'b' | 'B' | null;
type Side = 'r' | 'b';

interface Move {
  from: number;
  to: number;
  capture?: number;
}

const TIME_CONTROLS = [
  { sec: 0, labelKey: 'activities.timeUnlimited' as const },
  { sec: 60, label: '1m' },
  { sec: 180, label: '3m' },
  { sec: 300, label: '5m' },
  { sec: 600, label: '10m' },
] as const;

function formatClock(ms: number): string {
  const clamped = Math.max(0, ms);
  const totalSec = Math.ceil(clamped / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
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
  const user = useAuthStore((s) => s.user);
  const userId = user?.id ?? 'local';
  const myDisplayName = user?.displayName || user?.username || 'You';

  const isSolo = !session || session.role === 'solo';
  const isSpectator = session?.role === 'spectator';
  const [roundOffset, setRoundOffset] = useState(0);
  const hostPlaysRed = roundOffset % 2 === 0;
  const mySide: Side = isSolo
    ? (hostPlaysRed ? 'r' : 'b')
    : (session?.role === 'guest' ? (hostPlaysRed ? 'b' : 'r') : (hostPlaysRed ? 'r' : 'b'));
  const botSide: Side = mySide === 'r' ? 'b' : 'r';
  const waitingForOpponent = session?.role === 'host' && !session.guestId;

  const [manualFlip, setManualFlip] = useState(false);
  const flipped = (isSpectator ? false : mySide === 'b') !== manualFlip;

  const redUserId = isSolo
    ? (hostPlaysRed ? userId : null)
    : (hostPlaysRed ? session?.hostId : session?.guestId);
  const blackUserId = isSolo
    ? (hostPlaysRed ? null : userId)
    : (hostPlaysRed ? session?.guestId : session?.hostId);
  const redName = isSolo
    ? (hostPlaysRed ? myDisplayName : t('activities.botLabel'))
    : (hostPlaysRed ? (session?.hostName ?? myDisplayName) : (session?.guestName ?? t('activities.waitingShort')));
  const blackName = isSolo
    ? (hostPlaysRed ? t('activities.botLabel') : myDisplayName)
    : (hostPlaysRed ? (session?.guestName ?? t('activities.waitingShort')) : (session?.hostName ?? myDisplayName));

  const [board, setBoard] = useState<Piece[]>(() => initialBoard());
  const [turn, setTurn] = useState<Side>('r');
  const [selected, setSelected] = useState<number | null>(null);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [lastMove, setLastMove] = useState<{ from: number; to: number } | null>(null);

  const [timeControlSec, setTimeControlSec] = useState<number>(300);
  const [redTimeMs, setRedTimeMs] = useState<number>(300_000);
  const [blackTimeMs, setBlackTimeMs] = useState<number>(300_000);
  const [timeoutWinner, setTimeoutWinner] = useState<Side | null>(null);
  const [moveCount, setMoveCount] = useState<number>(0);
  const timeControlRef = useRef(timeControlSec);
  timeControlRef.current = timeControlSec;

  const legalMoves = useMemo(() => getLegalMoves(board, turn), [board, turn]);
  const boardWinner: Side | null = legalMoves.length === 0 ? (turn === 'r' ? 'b' : 'r') : null;
  const winner: Side | null = timeoutWinner ?? boardWinner;
  const isMyTurn = !isSpectator && !winner && !waitingForOpponent && turn === mySide;

  const redCount = useMemo(() => board.filter((p) => pieceSide(p) === 'r').length, [board]);
  const blackCount = useMemo(() => board.filter((p) => pieceSide(p) === 'b').length, [board]);

  const activeSelection = dragFrom ?? selected;
  const selectedMoves = useMemo(
    () => (activeSelection !== null ? legalMoves.filter((m) => m.from === activeSelection) : []),
    [legalMoves, activeSelection],
  );

  const resetLocalBoard = useCallback((swapSides: boolean, nextTimeSec?: number) => {
    const sec = nextTimeSec ?? timeControlRef.current;
    if (swapSides) setRoundOffset((v) => 1 - v);
    if (nextTimeSec !== undefined) setTimeControlSec(nextTimeSec);
    setBoard(initialBoard());
    setTurn('r');
    setSelected(null);
    setDragFrom(null);
    setLastMove(null);
    setRedTimeMs(sec * 1000);
    setBlackTimeMs(sec * 1000);
    setTimeoutWinner(null);
    setMoveCount(0);
  }, []);

  useEffect(() => {
    if (timeControlSec <= 0 || winner || waitingForOpponent || moveCount === 0) return;
    let lastTick = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      const delta = now - lastTick;
      lastTick = now;
      if (turn === 'r') {
        setRedTimeMs((prev) => {
          const next = Math.max(0, prev - delta);
          if (next === 0) setTimeoutWinner('b');
          return next;
        });
      } else {
        setBlackTimeMs((prev) => {
          const next = Math.max(0, prev - delta);
          if (next === 0) setTimeoutWinner('r');
          return next;
        });
      }
    }, 200);
    return () => window.clearInterval(timer);
  }, [moveCount, timeControlSec, turn, waitingForOpponent, winner]);

  useEffect(() => {
    const unsubMove = subscribeActivityMove((msg) => {
      if (msg.gameId !== 'checkers') return;
      if (typeof msg.payload.timeControlSec === 'number') {
        resetLocalBoard(false, msg.payload.timeControlSec);
        return;
      }
      const from = msg.payload.from;
      const to = msg.payload.to;
      const capture = typeof msg.payload.capture === 'number' ? msg.payload.capture : undefined;
      if (typeof from !== 'number' || typeof to !== 'number') return;
      setBoard((prev) => applyMove(prev, { from, to, capture }));
      setTurn((prev) => (prev === 'r' ? 'b' : 'r'));
      setLastMove({ from, to });
      setSelected(null);
      setDragFrom(null);
      setMoveCount((c) => c + 1);
    });
    const unsubReset = subscribeActivityReset((msg) => {
      if (msg.gameId !== 'checkers') return;
      resetLocalBoard(msg.kind !== 'restart');
    });
    return () => {
      unsubMove();
      unsubReset();
    };
  }, [resetLocalBoard]);

  useEffect(() => {
    if (!isSolo || winner || turn !== botSide) return;
    const timer = window.setTimeout(() => {
      const moves = getLegalMoves(board, botSide);
      const choice = moves[Math.floor(Math.random() * moves.length)];
      if (!choice) return;
      setBoard((prev) => applyMove(prev, choice));
      setLastMove({ from: choice.from, to: choice.to });
      setTurn(mySide);
      setMoveCount((c) => c + 1);
    }, 360);
    return () => window.clearTimeout(timer);
  }, [board, botSide, isSolo, mySide, turn, winner]);

  const executePlayerMove = (targetMove: Move) => {
    setBoard((prev) => applyMove(prev, targetMove));
    setLastMove({ from: targetMove.from, to: targetMove.to });
    setTurn(turn === 'r' ? 'b' : 'r');
    setSelected(null);
    setDragFrom(null);
    setMoveCount((c) => c + 1);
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
  };

  const handleSquareClick = (idx: number) => {
    if (!isMyTurn) return;
    const targetMove = selectedMoves.find((m) => m.to === idx);
    if (targetMove) {
      executePlayerMove(targetMove);
      return;
    }
    if (pieceSide(board[idx] ?? null) === turn && legalMoves.some((m) => m.from === idx)) {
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

  const statusText = waitingForOpponent
    ? t('activities.waitingForOpponent')
    : timeoutWinner
      ? (timeoutWinner === mySide ? t('activities.status.timeoutWin') : t('activities.status.timeoutLose'))
      : winner
        ? (winner === mySide ? t('activities.status.youWin') : t('activities.status.youLose'))
        : isMyTurn
          ? t('activities.status.yourTurn')
          : t('activities.status.opponentTurn');

  const topSide: Side = flipped ? 'r' : 'b';
  const bottomSide: Side = flipped ? 'b' : 'r';

  const renderPlayerCard = (side: Side) => {
    const isRed = side === 'r';
    const ms = isRed ? redTimeMs : blackTimeMs;
    const isLow = timeControlSec > 0 && ms <= 15_000 && !winner && turn === side;
    const count = isRed ? redCount : blackCount;
    return (
      <PlayerAvatarCard
        userId={isRed ? redUserId : blackUserId}
        isBot={isSolo && (isRed ? !hostPlaysRed : hostPlaysRed)}
        name={isRed ? redName : blackName}
        active={!winner && turn === side}
        accentClass={isRed ? 'bg-accent-rose/15 border-accent-rose/60' : 'bg-accent-amber/15 border-accent-amber/60'}
        roleBadge={
          <span
            className={`w-4 h-4 rounded-full border-2 ring-2 ring-surface-channel ${
              isRed ? 'bg-rose-500 border-rose-200' : 'bg-zinc-900 border-zinc-400'
            }`}
          />
        }
        trailing={
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-txt-secondary tabular-nums">{count}</span>
            {timeControlSec > 0 && (
              <span
                className={`px-2 py-0.5 rounded font-mono text-xs font-bold tabular-nums border ${
                  isLow
                    ? 'bg-accent-rose/25 border-accent-rose/60 text-accent-rose animate-pulse'
                    : !winner && turn === side
                      ? 'bg-accent-primary/20 border-accent-primary/50 text-txt-primary'
                      : 'bg-surface-base/70 border-white/[0.08] text-txt-secondary'
                }`}
              >
                {formatClock(ms)}
              </span>
            )}
          </div>
        }
      />
    );
  };

  return (
    <div className="flex flex-col items-center gap-2.5 py-1 w-full max-w-[500px]">
      <div className="flex items-center justify-between gap-2 w-full flex-wrap px-0.5">
        <span className={`text-sm font-semibold ${winner === mySide ? 'text-status-online' : winner ? 'text-accent-rose' : 'text-txt-primary'}`}>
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

      {/* Opponent on top */}
      <div className="w-full">{renderPlayerCard(topSide)}</div>

      {/* Fixed 8x8 square board with perspective + drag & drop */}
      <div className="grid grid-cols-8 grid-rows-8 w-full aspect-square rounded-xl overflow-hidden border-2 border-white/15 shadow-xl select-none">
        {Array.from({ length: 64 }, (_, displayIdx) => {
          const i = flipped ? 63 - displayIdx : displayIdx;
          const piece = board[i] ?? null;
          const r = Math.floor(i / 8);
          const c = i % 8;
          const dark = (r + c) % 2 === 1;
          const isSelected = activeSelection === i;
          const isTarget = selectedMoves.some((m) => m.to === i);
          const isLastFrom = lastMove?.from === i;
          const isLastTo = lastMove?.to === i;
          const isKing = piece === 'R' || piece === 'B';
          const canDrag = isMyTurn && pieceSide(piece) === turn && legalMoves.some((m) => m.from === i);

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
                if (!isMyTurn || dragFrom === null) return;
                const dropMove = legalMoves.find((m) => m.from === dragFrom && m.to === i);
                setDragFrom(null);
                if (dropMove) {
                  executePlayerMove(dropMove);
                } else {
                  setSelected(null);
                }
              }}
              className={`relative aspect-square min-w-0 min-h-0 overflow-hidden flex items-center justify-center transition-colors ${
                dark ? 'bg-slate-800' : 'bg-slate-500/45'
              } ${
                isLastTo
                  ? 'bg-amber-400/45 ring-2 ring-inset ring-amber-300/85'
                  : isLastFrom
                    ? 'bg-amber-400/25 ring-1 ring-inset ring-amber-300/50'
                    : ''
              } ${
                isSelected ? 'ring-2 ring-inset ring-accent-primary bg-accent-primary/30' : ''
              } ${isTarget ? 'bg-status-online/35' : ''}`}
            >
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
                  className={`w-[78%] h-[78%] rounded-full flex items-center justify-center text-xs leading-none select-none font-bold shadow-lg border-2 ${
                    canDrag ? 'cursor-grab active:cursor-grabbing' : ''
                  } ${
                    pieceSide(piece) === 'r'
                      ? 'bg-gradient-to-br from-rose-400 to-rose-600 border-rose-200 text-white'
                      : 'bg-gradient-to-br from-zinc-700 to-zinc-950 border-zinc-400 text-amber-300'
                  }`}
                >
                  {/* i18n-check: allow-literal crown symbol for promoted king */}
                  {isKing ? '♛' : ''}
                </span>
              )}
              {!piece && isTarget && (
                <span className="w-3 h-3 rounded-full bg-status-online shadow pointer-events-none" />
              )}
            </button>
          );
        })}
      </div>

      {/* Your card on bottom */}
      <div className="w-full">{renderPlayerCard(bottomSide)}</div>
    </div>
  );
}
