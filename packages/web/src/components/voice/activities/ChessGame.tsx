import { useEffect, useState, useCallback, useMemo } from 'react';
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
  const sendReset = useActivityGameStore((s) => s.sendReset);
  const user = useAuthStore((s) => s.user);
  const userId = user?.id ?? 'local';
  const myDisplayName = user?.displayName || user?.username || 'You';

  const isSolo = !session || session.role === 'solo';
  const [roundOffset, setRoundOffset] = useState(0);
  const hostPlaysWhite = roundOffset % 2 === 0;
  const mySide: ChessSide = isSolo
    ? (hostPlaysWhite ? 'w' : 'b')
    : (session?.role === 'guest' ? (hostPlaysWhite ? 'b' : 'w') : (hostPlaysWhite ? 'w' : 'b'));
  const botSide: ChessSide = mySide === 'w' ? 'b' : 'w';
  const waitingForOpponent = session?.role === 'host' && !session.guestId;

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
  const [lastMove, setLastMove] = useState<ChessMove | null>(null);
  const [capturedByWhite, setCapturedByWhite] = useState<Exclude<ChessPiece, null>[]>([]);
  const [capturedByBlack, setCapturedByBlack] = useState<Exclude<ChessPiece, null>[]>([]);

  const legalMoves = useMemo(() => getLegalChessMoves(board, turn), [board, turn]);
  const inCheck = useMemo(() => isKingInCheck(board, turn), [board, turn]);
  const kingInCheckIdx = useMemo(
    () => (inCheck ? board.indexOf(turn === 'w' ? 'K' : 'k') : -1),
    [board, inCheck, turn],
  );
  const gameResult: 'w' | 'b' | 'draw' | null =
    legalMoves.length === 0 ? (inCheck ? (turn === 'w' ? 'b' : 'w') : 'draw') : null;

  const isMyTurn = !gameResult && !waitingForOpponent && turn === mySide;
  const selectedMoves = useMemo(
    () => (selected !== null ? legalMoves.filter((m) => m.from === selected) : []),
    [legalMoves, selected],
  );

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
  }, []);

  const resetGame = useCallback((broadcast: boolean) => {
    setRoundOffset((v) => 1 - v);
    setBoard(initialChessBoard());
    setTurn('w');
    setSelected(null);
    setLastMove(null);
    setCapturedByWhite([]);
    setCapturedByBlack([]);
    if (broadcast && !isSolo) sendReset(userId);
  }, [isSolo, sendReset, userId]);

  useEffect(() => {
    const unsubMove = subscribeActivityMove((msg) => {
      if (msg.gameId !== 'chess') return;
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
      setRoundOffset((v) => 1 - v);
      setBoard(initialChessBoard());
      setTurn('w');
      setSelected(null);
      setLastMove(null);
      setCapturedByWhite([]);
      setCapturedByBlack([]);
    });
    return () => {
      unsubMove();
      unsubReset();
    };
  }, [commitMove]);

  useEffect(() => {
    if (!isSolo || gameResult || turn !== botSide) return;
    const timer = window.setTimeout(() => {
      const move = pickBotChessMove(board, botSide);
      if (!move) return;
      commitMove(move, botSide);
    }, 380);
    return () => window.clearTimeout(timer);
  }, [board, botSide, commitMove, gameResult, isSolo, turn]);

  const handleSquareClick = (idx: number) => {
    if (!isMyTurn) return;
    const targetMove = selectedMoves.find((m) => m.to === idx);
    if (targetMove) {
      commitMove(targetMove, turn);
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
    <div className="flex flex-col items-center gap-3 py-1 w-full max-w-[520px]">
      {/* Player cards with avatar + name + captured pieces */}
      <div className="grid grid-cols-2 gap-2 w-full">
        <PlayerAvatarCard
          userId={whiteUserId}
          isBot={isSolo && !hostPlaysWhite}
          name={whiteName}
          active={!gameResult && turn === 'w'}
          accentClass="bg-accent-primary/15 border-accent-primary/60"
          roleBadge={
            <span className="w-4 h-4 rounded-full bg-zinc-100 text-zinc-900 text-[10px] font-bold flex items-center justify-center ring-2 ring-surface-channel" aria-hidden="true">
              ♔
            </span>
          }
          subtitle={
            capturedByWhite.length > 0
              ? capturedByWhite.map((p) => PIECE_GLYPHS[p]).join('')
              : undefined
          }
        />

        <PlayerAvatarCard
          userId={blackUserId}
          isBot={isSolo && hostPlaysWhite}
          name={blackName}
          active={!gameResult && turn === 'b'}
          accentClass="bg-accent-amber/15 border-accent-amber/60"
          roleBadge={
            <span className="w-4 h-4 rounded-full bg-zinc-900 text-zinc-200 text-[10px] font-bold flex items-center justify-center ring-2 ring-surface-channel" aria-hidden="true">
              ♚
            </span>
          }
          subtitle={
            capturedByBlack.length > 0
              ? capturedByBlack.map((p) => PIECE_GLYPHS[p]).join('')
              : undefined
          }
        />
      </div>

      <div className="flex items-center justify-between w-full px-0.5">
        <span className={`text-sm font-semibold ${gameResult === mySide ? 'text-status-online' : gameResult && gameResult !== 'draw' ? 'text-accent-rose' : 'text-txt-primary'}`}>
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

      <div className="grid grid-cols-8 w-full aspect-square rounded-xl overflow-hidden border-2 border-white/15 shadow-xl select-none">
        {board.map((piece, i) => {
          const r = Math.floor(i / 8);
          const c = i % 8;
          const dark = (r + c) % 2 === 1;
          const isSelected = selected === i;
          const isTarget = selectedMoves.some((m) => m.to === i);
          const isLast = lastMove && (lastMove.from === i || lastMove.to === i);
          const isCheckedKing = i === kingInCheckIdx;
          const isWhitePiece = sideOf(piece) === 'w';
          return (
            <button
              key={i}
              type="button"
              onClick={() => handleSquareClick(i)}
              className={`relative flex items-center justify-center text-2xl desktop:text-3xl leading-none transition-colors ${
                dark ? 'bg-slate-700' : 'bg-slate-400/75'
              } ${isLast ? 'bg-accent-amber/30' : ''} ${
                isCheckedKing ? 'bg-accent-rose/65 ring-2 ring-inset ring-rose-300' : ''
              } ${isSelected ? 'ring-2 ring-inset ring-accent-primary bg-accent-primary/40' : ''} ${
                isTarget ? 'bg-status-online/40' : ''
              }`}
            >
              {piece && (
                <span
                  className={
                    isWhitePiece
                      ? 'text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]'
                      : 'text-zinc-950 drop-shadow-[0_1px_1px_rgba(255,255,255,0.45)]'
                  }
                >
                  {PIECE_GLYPHS[piece]}
                </span>
              )}
              {!piece && isTarget && (
                <span className="w-2.5 h-2.5 rounded-full bg-status-online shadow" />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
