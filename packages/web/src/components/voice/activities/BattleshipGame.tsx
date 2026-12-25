import { useEffect, useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useActivityGameStore,
  subscribeActivityMove,
  subscribeActivityReset,
} from '../../../stores/activityGameStore';
import { useAuthStore } from '../../../stores/authStore';

const SIZE = 8;
const SHIP_LENGTHS = [4, 3, 3, 2, 2] as const;

type CellState = 0 | 1 | 2 | 3; // 0=empty, 1=ship, 2=miss, 3=hit

function createRandomFleet(): CellState[] {
  const grid = Array<CellState>(SIZE * SIZE).fill(0);
  for (const len of SHIP_LENGTHS) {
    let placed = false;
    for (let attempt = 0; attempt < 200 && !placed; attempt++) {
      const horiz = Math.random() < 0.5;
      const r = Math.floor(Math.random() * (horiz ? SIZE : SIZE - len + 1));
      const c = Math.floor(Math.random() * (horiz ? SIZE - len + 1 : SIZE));
      let ok = true;
      for (let i = 0; i < len; i++) {
        const idx = (r + (horiz ? 0 : i)) * SIZE + (c + (horiz ? i : 0));
        if (grid[idx] !== 0) {
          ok = false;
          break;
        }
      }
      if (ok) {
        for (let i = 0; i < len; i++) {
          const idx = (r + (horiz ? 0 : i)) * SIZE + (c + (horiz ? i : 0));
          grid[idx] = 1;
        }
        placed = true;
      }
    }
  }
  return grid;
}

function countRemainingShips(grid: CellState[]): number {
  return grid.filter((c) => c === 1).length;
}

export function BattleshipGame() {
  const { t } = useTranslation('voice');
  const session = useActivityGameStore((s) => s.session);
  const sendMove = useActivityGameStore((s) => s.sendMove);
  const sendReset = useActivityGameStore((s) => s.sendReset);
  const userId = useAuthStore((s) => s.user?.id ?? 'local');

  const isSolo = !session || session.role === 'solo';
  const waitingForOpponent = session?.role === 'host' && !session.guestId;

  const [myBoard, setMyBoard] = useState<CellState[]>(() => createRandomFleet());
  const [enemyBoard, setEnemyBoard] = useState<CellState[]>(() =>
    isSolo ? createRandomFleet() : Array<CellState>(SIZE * SIZE).fill(0),
  );
  const [myTurn, setMyTurn] = useState<boolean>(() => session?.role !== 'guest');
  const [enemyHitsRemaining, setEnemyHitsRemaining] = useState<number>(
    SHIP_LENGTHS.reduce((a, b) => a + b, 0),
  );
  const [winner, setWinner] = useState<'me' | 'opponent' | null>(null);

  const myShipsLeft = countRemainingShips(myBoard);

  const resetGame = useCallback((broadcast: boolean) => {
    setMyBoard(createRandomFleet());
    setEnemyBoard(isSolo ? createRandomFleet() : Array<CellState>(SIZE * SIZE).fill(0));
    setMyTurn(session?.role !== 'guest');
    setEnemyHitsRemaining(SHIP_LENGTHS.reduce((a, b) => a + b, 0));
    setWinner(null);
    if (broadcast && !isSolo) sendReset(userId);
  }, [isSolo, sendReset, session?.role, userId]);

  useEffect(() => {
    const unsubMove = subscribeActivityMove((msg) => {
      if (msg.gameId !== 'battleship') return;
      const kind = msg.payload.kind;
      const idx = msg.payload.index;
      if (typeof idx !== 'number' || idx < 0 || idx >= SIZE * SIZE) return;

      if (kind === 'shot') {
        // Opponent fired at my board
        setMyBoard((prev) => {
          const hit = prev[idx] === 1;
          const next = [...prev];
          next[idx] = hit ? 3 : 2;
          const left = countRemainingShips(next);
          sendMove({ kind: 'result', index: idx, hit, defeated: left === 0 }, userId);
          if (left === 0) setWinner('opponent');
          return next;
        });
        setMyTurn(true);
      } else if (kind === 'result') {
        const hit = Boolean(msg.payload.hit);
        const defeated = Boolean(msg.payload.defeated);
        setEnemyBoard((prev) => {
          const next = [...prev];
          next[idx] = hit ? 3 : 2;
          return next;
        });
        if (hit) setEnemyHitsRemaining((r) => Math.max(0, r - 1));
        if (defeated) setWinner('me');
      }
    });

    const unsubReset = subscribeActivityReset((msg) => {
      if (msg.gameId !== 'battleship') return;
      setMyBoard(createRandomFleet());
      setEnemyBoard(Array<CellState>(SIZE * SIZE).fill(0));
      setMyTurn(session?.role !== 'guest');
      setEnemyHitsRemaining(SHIP_LENGTHS.reduce((a, b) => a + b, 0));
      setWinner(null);
    });

    return () => {
      unsubMove();
      unsubReset();
    };
  }, [sendMove, session?.role, userId]);

  // Bot turn in solo mode
  useEffect(() => {
    if (!isSolo || myTurn || winner) return;
    const timer = window.setTimeout(() => {
      setMyBoard((prev) => {
        const candidates: number[] = [];
        const adjacentToHit: number[] = [];
        for (let i = 0; i < prev.length; i++) {
          if (prev[i] === 0 || prev[i] === 1) {
            candidates.push(i);
            const r = Math.floor(i / SIZE);
            const c = i % SIZE;
            const neighbors = [
              r > 0 ? (r - 1) * SIZE + c : -1,
              r < SIZE - 1 ? (r + 1) * SIZE + c : -1,
              c > 0 ? r * SIZE + (c - 1) : -1,
              c < SIZE - 1 ? r * SIZE + (c + 1) : -1,
            ];
            if (neighbors.some((n) => n >= 0 && prev[n] === 3)) {
              adjacentToHit.push(i);
            }
          }
        }
        const pool = adjacentToHit.length > 0 ? adjacentToHit : candidates;
        if (pool.length === 0) return prev;
        const target = pool[Math.floor(Math.random() * pool.length)];
        if (target === undefined) return prev;
        const next = [...prev];
        next[target] = prev[target] === 1 ? 3 : 2;
        if (countRemainingShips(next) === 0) setWinner('opponent');
        return next;
      });
      setMyTurn(true);
    }, 360);
    return () => window.clearTimeout(timer);
  }, [isSolo, myTurn, winner]);

  const handleFire = (idx: number) => {
    if (winner || waitingForOpponent || !myTurn) return;
    const cur = enemyBoard[idx];
    if (cur === 2 || cur === 3) return;

    if (isSolo) {
      const hit = cur === 1;
      const next = [...enemyBoard];
      next[idx] = hit ? 3 : 2;
      setEnemyBoard(next);
      if (hit) {
        const left = countRemainingShips(next);
        setEnemyHitsRemaining(left);
        if (left === 0) {
          setWinner('me');
          return;
        }
      }
      setMyTurn(false);
    } else {
      setMyTurn(false);
      sendMove({ kind: 'shot', index: idx }, userId);
    }
  };

  const statusText = waitingForOpponent
    ? t('activities.waitingForOpponent')
    : winner === 'me'
      ? t('activities.status.youWin')
      : winner === 'opponent'
        ? t('activities.status.youLose')
        : myTurn
          ? t('activities.status.yourTurn')
          : t('activities.status.opponentTurn');

  return (
    <div className="flex flex-col items-center gap-3 py-1">
      <div className="flex items-center justify-between w-full max-w-[560px]">
        <span className="text-sm font-medium text-txt-primary">{statusText}</span>
        <button
          type="button"
          onClick={() => resetGame(true)}
          className="px-2.5 py-1 rounded-md bg-surface-base hover:bg-interactive-hover text-xs font-medium text-txt-primary transition-colors"
        >
          {t('activities.restart')}
        </button>
      </div>

      <div className="grid grid-cols-1 desktop:grid-cols-2 gap-4 w-full max-w-[560px]">
        {/* Enemy radar */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs text-txt-secondary">
            <span>{t('activities.battleship.enemyFleet')}</span>
            <span className="tabular-nums">{enemyHitsRemaining}</span>
          </div>
          <div className="grid grid-cols-8 gap-1 p-1.5 rounded-lg bg-surface-base border border-white/[0.08]">
            {enemyBoard.map((cell, i) => {
              const isHit = cell === 3;
              const isMiss = cell === 2;
              return (
                <button
                  key={i}
                  type="button"
                  onClick={() => handleFire(i)}
                  disabled={Boolean(winner) || waitingForOpponent || !myTurn || isHit || isMiss}
                  className={`aspect-square rounded text-xs font-bold flex items-center justify-center transition-colors ${
                    isHit
                      ? 'bg-accent-rose/80 text-white'
                      : isMiss
                        ? 'bg-white/10 text-txt-tertiary'
                        : 'bg-sky-950/70 hover:bg-accent-primary/40 border border-sky-400/15'
                  }`}
                >
                  {/* i18n-check: allow-literal universal hit/miss markers */}
                  {isHit ? '✕' : isMiss ? '•' : ''}
                </button>
              );
            })}
          </div>
        </div>

        {/* Own fleet */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs text-txt-secondary">
            <span>{t('activities.battleship.yourFleet')}</span>
            <span className="tabular-nums">{myShipsLeft}</span>
          </div>
          <div className="grid grid-cols-8 gap-1 p-1.5 rounded-lg bg-surface-base border border-white/[0.08]">
            {myBoard.map((cell, i) => {
              const isShip = cell === 1;
              const isHit = cell === 3;
              const isMiss = cell === 2;
              return (
                <div
                  key={i}
                  className={`aspect-square rounded text-xs font-bold flex items-center justify-center ${
                    isHit
                      ? 'bg-accent-rose/80 text-white'
                      : isShip
                        ? 'bg-accent-primary/60 border border-accent-primary'
                        : isMiss
                          ? 'bg-white/10 text-txt-tertiary'
                          : 'bg-sky-950/50 border border-sky-400/10'
                  }`}
                >
                  {/* i18n-check: allow-literal universal hit/miss markers */}
                  {isHit ? '✕' : isMiss ? '•' : ''}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
