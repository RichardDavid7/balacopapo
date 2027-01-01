import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useActivityGameStore,
  subscribeActivityMove,
  subscribeActivityReset,
} from '../../../stores/activityGameStore';
import { useAuthStore } from '../../../stores/authStore';
import { PlayerAvatarCard } from './PlayerAvatarBadge';

type ChessPiece = 'P' | 'R' | 'N' | 'B' | 'Q' | 'K' | 'p' | 'r' | 'n' | 'b' | 'q' | 'k' | null;
type ChessSide = 'w' | 'b';

interface ChessMove {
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

function formatClock(ms: number): string {
  const clamped = Math.max(0, ms);
  const totalSec = Math.ceil(clamped / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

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

function pickBotChessMove(board: ChessPiece[], botSide: ChessSide): ChessMove | null {
  const oppSide: ChessSide = botSide === 'w' ? 'b' : 'w';
  const moves = getLegalChessMoves(board, botSide);
  if (moves.length === 0) return null;
  let bestScore = -9999;
  let bestMoves: ChessMove[] = [];
  for (const m of moves) {
    const captured = board[m.to];
    let score = captured ? (PIECE_VALUES[captured.toLowerCase()] ?? 0) * 10 : 0;
    const toRow = Math.floor(m.to / 8);
    const toCol = m.to % 8;
    if (toRow >= 2 && toRow <= 5 && toCol >= 2 && toCol <= 5) score += 1;
    const after = applyChessMove(board, m);
    if (isKingInCheck(after, oppSide)) score += 3;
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

  // Player always sees themselves at the bottom; optional manual flip for spectators or preference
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

  const [board, setBoard] = useState<ChessPiece[]>(() => initialChessBoard());
  const [turn, setTurn] = useState<ChessSide>('w');
  const [selected, setSelected] = useState<number | null>(null);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [lastMove, setLastMove] = useState<ChessMove | null>(null);
  const [capturedByWhite, setCapturedByWhite] = useState<Exclude<ChessPiece, null>[]>([]);
  const [capturedByBlack, setCapturedByBlack] = useState<Exclude<ChessPiece, null>[]>([]);

  // Time control (seconds per player; 0 = unlimited)
  const [timeControlSec, setTimeControlSec] = useState<number>(300);
  const [whiteTimeMs, setWhiteTimeMs] = useState<number>(300_000);
  const [blackTimeMs, setBlackTimeMs] = useState<number>(300_000);
  const [timeoutWinner, setTimeoutWinner] = useState<ChessSide | null>(null);
  const [moveCount, setMoveCount] = useState<number>(0);
  const timeControlRef = useRef(timeControlSec);
  timeControlRef.current = timeControlSec;

  const legalMoves = useMemo(() => getLegalChessMoves(board, turn), [board, turn]);
  const inCheck = useMemo(() => isKingInCheck(board, turn), [board, turn]);
  const kingInCheckIdx = useMemo(
    () => (inCheck ? board.indexOf(turn === 'w' ? 'K' : 'k') : -1),
    [board, inCheck, turn],
  );
  const boardResult: 'w' | 'b' | 'draw' | null =
    legalMoves.length === 0 ? (inCheck ? (turn === 'w' ? 'b' : 'w') : 'draw') : null;
  const gameResult: 'w' | 'b' | 'draw' | null = timeoutWinner ?? boardResult;

  const isMyTurn = !isSpectator && !gameResult && !waitingForOpponent && turn === mySide;
  const activeSelection = dragFrom ?? selected;
  const selectedMoves = useMemo(
    () => (activeSelection !== null ? legalMoves.filter((m) => m.from === activeSelection) : []),
    [legalMoves, activeSelection],
  );

  const resetLocalBoard = useCallback((swapSides: boolean, nextTimeSec?: number) => {
    const sec = nextTimeSec ?? timeControlRef.current;
    if (swapSides) setRoundOffset((v) => 1 - v);
    if (nextTimeSec !== undefined) setTimeControlSec(nextTimeSec);
    setBoard(initialChessBoard());
    setTurn('w');
    setSelected(null);
    setDragFrom(null);
    setLastMove(null);
    setCapturedByWhite([]);
    setCapturedByBlack([]);
    setWhiteTimeMs(sec * 1000);
    setBlackTimeMs(sec * 1000);
    setTimeoutWinner(null);
    setMoveCount(0);
  }, []);

  const commitMove = useCallback((move: ChessMove, movingSide: ChessSide) => {
    setBoard((prev) => {
      const cap = prev[move.to];
      if (cap) {
        if (movingSide === 'w') setCapturedByWhite((c) => [...c, cap]);
        else setCapturedByBlack((c) => [...c, cap]);
      }
      return applyChessMove(prev, move);
    });
    setLastMove(move);
    setTurn(movingSide === 'w' ? 'b' : 'w');
    setSelected(null);
    setDragFrom(null);
    setMoveCount((c) => c + 1);
  }, []);

  // Countdown clock (starts once first move is made or immediately in solo/multi once opponent is present)
  useEffect(() => {
    if (timeControlSec <= 0 || gameResult || waitingForOpponent || moveCount === 0) return;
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
  }, [gameResult, moveCount, timeControlSec, turn, waitingForOpponent]);

  useEffect(() => {
    const unsubMove = subscribeActivityMove((msg) => {
      if (msg.gameId !== 'chess') return;
      if (typeof msg.payload.timeControlSec === 'number') {
        resetLocalBoard(false, msg.payload.timeControlSec);
        return;
      }
      const from = msg.payload.from;
      const to = msg.payload.to;
      if (typeof from !== 'number' || typeof to !== 'number') return;
      setTurn((curTurn) => {
        commitMove({ from, to }, curTurn);
        return curTurn === 'w' ? 'b' : 'w';
      });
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
      const move = pickBotChessMove(board, botSide);
      if (!move) return;
      commitMove(move, botSide);
    }, 380);
    return () => window.clearTimeout(timer);
  }, [board, botSide, commitMove, gameResult, isSolo, turn]);

  const executePlayerMove = (move: ChessMove) => {
    commitMove(move, turn);
    if (!isSolo) sendMove({ from: move.from, to: move.to }, userId);
  };

  const handleSquareClick = (idx: number) => {
    if (!isMyTurn) return;
    const targetMove = selectedMoves.find((m) => m.to === idx);
    if (targetMove) {
      executePlayerMove(targetMove);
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

  const statusText = waitingForOpponent
    ? t('activities.waitingForOpponent')
    : timeoutWinner
      ? (timeoutWinner === mySide ? t('activities.status.timeoutWin') : t('activities.status.timeoutLose'))
      : gameResult === 'draw'
        ? t('activities.status.draw')
        : gameResult
          ? (gameResult === mySide ? t('activities.status.youWin') : t('activities.status.youLose'))
          : isMyTurn
            ? (inCheck ? t('activities.status.yourTurnCheck') : t('activities.status.yourTurn'))
            : t('activities.status.opponentTurn');

  const topSide: ChessSide = flipped ? 'w' : 'b';
  const bottomSide: ChessSide = flipped ? 'b' : 'w';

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
    <div className="flex flex-col items-center gap-2.5 py-1 w-full max-w-[520px]">
      {/* Controls bar: status + time control + flip */}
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

      {/* Opponent card on top */}
      <div className="w-full">{renderPlayerCard(topSide)}</div>

      {/* Fixed 8x8 square board with perspective + drag & drop */}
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
          const isLast = lastMove && (lastMove.from === i || lastMove.to === i);
          const isCheckedKing = i === kingInCheckIdx;
          const isWhitePiece = sideOf(piece) === 'w';
          const canDrag = isMyTurn && sideOf(piece) === turn && legalMoves.some((m) => m.from === i);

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
              className={`relative aspect-square min-w-0 min-h-0 overflow-hidden flex items-center justify-center text-2xl desktop:text-3xl leading-none transition-colors ${
                dark ? 'bg-slate-700' : 'bg-slate-400/75'
              } ${isLast ? 'bg-accent-amber/30' : ''} ${
                isCheckedKing ? 'bg-accent-rose/65 ring-2 ring-inset ring-rose-300' : ''
              } ${isSelected ? 'ring-2 ring-inset ring-accent-primary bg-accent-primary/40' : ''} ${
                isTarget ? 'bg-status-online/40' : ''
              }`}
            >
              {dispC === 0 && (
                <span className={`absolute top-0.5 left-1 text-[9px] font-bold pointer-events-none opacity-65 ${dark ? 'text-slate-200' : 'text-slate-800'}`}>
                  {8 - r}
                </span>
              )}
              {dispR === 7 && (
                <span className={`absolute bottom-0.5 right-1 text-[9px] font-bold pointer-events-none opacity-65 ${dark ? 'text-slate-200' : 'text-slate-800'}`}>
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
                      ? 'text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]'
                      : 'text-zinc-950 drop-shadow-[0_1px_1px_rgba(255,255,255,0.45)]'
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

      {/* Your card on bottom */}
      <div className="w-full">{renderPlayerCard(bottomSide)}</div>
    </div>
  );
}
