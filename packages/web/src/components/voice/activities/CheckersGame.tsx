import { useEffect, useState, useCallback, useMemo } from 'react';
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
  const user = useAuthStore((s) => s.user);
  const userId = user?.id ?? 'local';
  const myDisplayName = user?.displayName || user?.username || 'You';

  const isSolo = !session || session.role === 'solo';
  const [roundOffset, setRoundOffset] = useState(0);
  const hostPlaysRed = roundOffset % 2 === 0;
  const mySide: Side = isSolo
    ? (hostPlaysRed ? 'r' : 'b')
    : (session?.role === 'guest' ? (hostPlaysRed ? 'b' : 'r') : (hostPlaysRed ? 'r' : 'b'));
  const botSide: Side = mySide === 'r' ? 'b' : 'r';
  const waitingForOpponent = session?.role === 'host' && !session.guestId;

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
  const [lastMove, setLastMove] = useState<{ from: number; to: number } | null>(null);

  const legalMoves = useMemo(() => getLegalMoves(board, turn), [board, turn]);
  const winner: Side | null = legalMoves.length === 0 ? (turn === 'r' ? 'b' : 'r') : null;
  const isMyTurn = !winner && !waitingForOpponent && turn === mySide;

  const redCount = useMemo(() => board.filter((p) => pieceSide(p) === 'r').length, [board]);
  const blackCount = useMemo(() => board.filter((p) => pieceSide(p) === 'b').length, [board]);

  const selectedMoves = useMemo(
    () => (selected !== null ? legalMoves.filter((m) => m.from === selected) : []),
    [legalMoves, selected],
  );

  const resetGame = useCallback((broadcast: boolean) => {
    setRoundOffset((v) => 1 - v);
    setBoard(initialBoard());
    setTurn('r');
    setSelected(null);
    setLastMove(null);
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
      setLastMove({ from, to });
      setSelected(null);
    });
    const unsubReset = subscribeActivityReset((msg) => {
      if (msg.gameId !== 'checkers') return;
      setRoundOffset((v) => 1 - v);
      setBoard(initialBoard());
      setTurn('r');
      setLastMove(null);
      setSelected(null);
    });
    return () => {
      unsubMove();
      unsubReset();
    };
  }, []);

  useEffect(() => {
    if (!isSolo || winner || turn !== botSide) return;
    const timer = window.setTimeout(() => {
      const moves = getLegalMoves(board, botSide);
      const choice = moves[Math.floor(Math.random() * moves.length)];
      if (!choice) return;
      setBoard((prev) => applyMove(prev, choice));
      setLastMove({ from: choice.from, to: choice.to });
      setTurn(mySide);
    }, 360);
    return () => window.clearTimeout(timer);
  }, [board, botSide, isSolo, mySide, turn, winner]);

  const handleSquareClick = (idx: number) => {
    if (!isMyTurn) return;
    const targetMove = selectedMoves.find((m) => m.to === idx);
    if (targetMove) {
      setBoard((prev) => applyMove(prev, targetMove));
      setLastMove({ from: targetMove.from, to: targetMove.to });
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
    <div className="flex flex-col items-center gap-3 py-1 w-full max-w-[500px]">
      {/* Player cards with avatar + name */}
      <div className="grid grid-cols-2 gap-2 w-full">
        <PlayerAvatarCard
          userId={redUserId}
          isBot={isSolo && !hostPlaysRed}
          name={redName}
          active={!winner && turn === 'r'}
          accentClass="bg-accent-rose/15 border-accent-rose/60"
          roleBadge={
            <span className="w-4 h-4 rounded-full bg-rose-500 border-2 border-rose-200 ring-2 ring-surface-channel" />
          }
          trailing={<span className="text-xs font-bold text-txt-secondary tabular-nums">{redCount}</span>}
        />
        <PlayerAvatarCard
          userId={blackUserId}
          isBot={isSolo && hostPlaysRed}
          name={blackName}
          active={!winner && turn === 'b'}
          accentClass="bg-accent-amber/15 border-accent-amber/60"
          roleBadge={
            <span className="w-4 h-4 rounded-full bg-zinc-900 border-2 border-zinc-400 ring-2 ring-surface-channel" />
          }
          trailing={<span className="text-xs font-bold text-txt-secondary tabular-nums">{blackCount}</span>}
        />
      </div>

      <div className="flex items-center justify-between w-full px-0.5">
        <span className={`text-sm font-semibold ${winner === mySide ? 'text-status-online' : winner ? 'text-accent-rose' : 'text-txt-primary'}`}>
          {statusText}
        </span>
        <button
          type="button"
          onClick={() => resetGame(true)}
          className="px-2.5 py-1 rounded-lg bg-surface-base hover:bg-interactive-hover border border-white/[0.08] text-xs font-medium text-txt-primary transition-colors"
        >
          {t('activities.restart')}
        </button>
      </div>

      <div className="grid grid-cols-8 grid-rows-8 w-full aspect-square rounded-xl overflow-hidden border-2 border-white/15 shadow-xl">
        {board.map((piece, i) => {
          const r = Math.floor(i / 8);
          const c = i % 8;
          const dark = (r + c) % 2 === 1;
          const isSelected = selected === i;
          const isTarget = selectedMoves.some((m) => m.to === i);
          const isLast = lastMove && (lastMove.from === i || lastMove.to === i);
          const isKing = piece === 'R' || piece === 'B';
          return (
            <button
              key={i}
              type="button"
              onClick={() => handleSquareClick(i)}
              className={`relative aspect-square min-w-0 min-h-0 overflow-hidden flex items-center justify-center transition-colors ${
                dark ? 'bg-slate-800' : 'bg-slate-500/45'
              } ${isLast ? 'bg-accent-amber/20' : ''} ${
                isSelected ? 'ring-2 ring-inset ring-accent-primary bg-accent-primary/30' : ''
              } ${isTarget ? 'bg-status-online/35' : ''}`}
            >
              {piece && (
                <span
                  className={`w-[78%] h-[78%] rounded-full flex items-center justify-center text-xs leading-none select-none font-bold shadow-lg border-2 ${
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
                <span className="w-3 h-3 rounded-full bg-status-online shadow" />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
