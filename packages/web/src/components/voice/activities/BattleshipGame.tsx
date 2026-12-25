import { useEffect, useState, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useActivityGameStore,
  subscribeActivityMove,
  subscribeActivityReset,
} from '../../../stores/activityGameStore';
import { useAuthStore } from '../../../stores/authStore';
import { PlayerAvatarCard } from './PlayerAvatarBadge';

const SIZE = 8;

interface ShipDef {
  id: string;
  length: number;
  icon: string;
}

const FLEET_DEFS: readonly ShipDef[] = [
  { id: 'carrier', length: 4, icon: '🛳️' },
  { id: 'battleship', length: 3, icon: '🚢' },
  { id: 'cruiser', length: 3, icon: '⛴️' },
  { id: 'destroyer', length: 2, icon: '🚤' },
  { id: 'submarine', length: 2, icon: '🛥️' },
] as const;

interface PlacedShip {
  id: string;
  icon: string;
  length: number;
  cells: number[];
}

type CellShot = 0 | 2 | 3; // 0=unshot, 2=miss, 3=hit

function generateFleet(): PlacedShip[] {
  const occupied = new Set<number>();
  const ships: PlacedShip[] = [];
  for (const def of FLEET_DEFS) {
    let placed = false;
    for (let attempt = 0; attempt < 250 && !placed; attempt++) {
      const horiz = Math.random() < 0.5;
      const r = Math.floor(Math.random() * (horiz ? SIZE : SIZE - def.length + 1));
      const c = Math.floor(Math.random() * (horiz ? SIZE - def.length + 1 : SIZE));
      const cells: number[] = [];
      let ok = true;
      for (let i = 0; i < def.length; i++) {
        const idx = (r + (horiz ? 0 : i)) * SIZE + (c + (horiz ? i : 0));
        if (occupied.has(idx)) {
          ok = false;
          break;
        }
        cells.push(idx);
      }
      if (ok) {
        for (const idx of cells) occupied.add(idx);
        ships.push({ id: def.id, icon: def.icon, length: def.length, cells });
        placed = true;
      }
    }
  }
  return ships;
}

export function BattleshipGame() {
  const { t } = useTranslation('voice');
  const session = useActivityGameStore((s) => s.session);
  const sendMove = useActivityGameStore((s) => s.sendMove);
  const sendReset = useActivityGameStore((s) => s.sendReset);
  const userId = useAuthStore((s) => s.user?.id ?? 'local');

  const isSolo = !session || session.role === 'solo';
  const waitingForOpponent = session?.role === 'host' && !session.guestId;

  const [myShips, setMyShips] = useState<PlacedShip[]>(() => generateFleet());
  const [myReceivedShots, setMyReceivedShots] = useState<CellShot[]>(() => Array<CellShot>(SIZE * SIZE).fill(0));
  const [enemyShipsSolo, setEnemyShipsSolo] = useState<PlacedShip[]>(() => (isSolo ? generateFleet() : []));
  const [enemyShots, setEnemyShots] = useState<CellShot[]>(() => Array<CellShot>(SIZE * SIZE).fill(0));
  const [sunkEnemyShips, setSunkEnemyShips] = useState<PlacedShip[]>([]);
  const [myTurn, setMyTurn] = useState<boolean>(() => session?.role !== 'guest');
  const [winner, setWinner] = useState<'me' | 'opponent' | null>(null);
  const [shotsStarted, setShotsStarted] = useState(false);

  const myCellToShip = useMemo(() => {
    const m = new Map<number, PlacedShip>();
    for (const s of myShips) for (const c of s.cells) m.set(c, s);
    return m;
  }, [myShips]);

  const sunkMyShipIds = useMemo(() => {
    const set = new Set<string>();
    for (const s of myShips) {
      if (s.cells.every((c) => myReceivedShots[c] === 3)) set.add(s.id);
    }
    return set;
  }, [myShips, myReceivedShots]);

  const sunkEnemyCellToShip = useMemo(() => {
    const m = new Map<number, PlacedShip>();
    for (const s of sunkEnemyShips) for (const c of s.cells) m.set(c, s);
    return m;
  }, [sunkEnemyShips]);

  const sunkEnemyShipIds = useMemo(() => new Set(sunkEnemyShips.map((s) => s.id)), [sunkEnemyShips]);

  const resetGame = useCallback((broadcast: boolean) => {
    setMyShips(generateFleet());
    setMyReceivedShots(Array<CellShot>(SIZE * SIZE).fill(0));
    setEnemyShipsSolo(isSolo ? generateFleet() : []);
    setEnemyShots(Array<CellShot>(SIZE * SIZE).fill(0));
    setSunkEnemyShips([]);
    setMyTurn(session?.role !== 'guest');
    setWinner(null);
    setShotsStarted(false);
    if (broadcast && !isSolo) sendReset(userId);
  }, [isSolo, sendReset, session?.role, userId]);

  useEffect(() => {
    const unsubMove = subscribeActivityMove((msg) => {
      if (msg.gameId !== 'battleship') return;
      const kind = msg.payload.kind;
      const idx = msg.payload.index;
      if (typeof idx !== 'number' || idx < 0 || idx >= SIZE * SIZE) return;

      if (kind === 'shot') {
        setShotsStarted(true);
        setMyReceivedShots((prev) => {
          const hitShip = myCellToShip.get(idx);
          const hit = Boolean(hitShip);
          const next = [...prev];
          next[idx] = hit ? 3 : 2;
          const sunkNow = hitShip && hitShip.cells.every((c) => next[c] === 3) ? hitShip : null;
          const allSunk = myShips.every((s) => s.cells.every((c) => next[c] === 3));
          sendMove(
            {
              kind: 'result',
              index: idx,
              hit,
              defeated: allSunk,
              ...(sunkNow ? { sunkShip: { id: sunkNow.id, icon: sunkNow.icon, length: sunkNow.length, cells: sunkNow.cells } } : {}),
            },
            userId,
          );
          if (allSunk) setWinner('opponent');
          return next;
        });
        setMyTurn(true);
      } else if (kind === 'result') {
        const hit = Boolean(msg.payload.hit);
        const defeated = Boolean(msg.payload.defeated);
        setEnemyShots((prev) => {
          const next = [...prev];
          next[idx] = hit ? 3 : 2;
          return next;
        });
        const sunkRaw = msg.payload.sunkShip as PlacedShip | undefined;
        if (sunkRaw && typeof sunkRaw.id === 'string' && Array.isArray(sunkRaw.cells)) {
          setSunkEnemyShips((prev) => (prev.some((s) => s.id === sunkRaw.id) ? prev : [...prev, sunkRaw]));
        }
        if (defeated) setWinner('me');
      }
    });

    const unsubReset = subscribeActivityReset((msg) => {
      if (msg.gameId !== 'battleship') return;
      setMyShips(generateFleet());
      setMyReceivedShots(Array<CellShot>(SIZE * SIZE).fill(0));
      setEnemyShots(Array<CellShot>(SIZE * SIZE).fill(0));
      setSunkEnemyShips([]);
      setMyTurn(session?.role !== 'guest');
      setWinner(null);
      setShotsStarted(false);
    });

    return () => {
      unsubMove();
      unsubReset();
    };
  }, [myCellToShip, myShips, sendMove, session?.role, userId]);

  // Smart hunt-and-target bot in solo mode
  useEffect(() => {
    if (!isSolo || myTurn || winner) return;
    const timer = window.setTimeout(() => {
      setMyReceivedShots((prev) => {
        const candidates: number[] = [];
        const adjacentToUnsunkHit: number[] = [];
        for (let i = 0; i < prev.length; i++) {
          if (prev[i] === 0) {
            candidates.push(i);
            const r = Math.floor(i / SIZE);
            const c = i % SIZE;
            const neighbors = [
              r > 0 ? (r - 1) * SIZE + c : -1,
              r < SIZE - 1 ? (r + 1) * SIZE + c : -1,
              c > 0 ? r * SIZE + (c - 1) : -1,
              c < SIZE - 1 ? r * SIZE + (c + 1) : -1,
            ];
            if (
              neighbors.some((n) => {
                if (n < 0 || prev[n] !== 3) return false;
                const ship = myCellToShip.get(n);
                return ship ? !ship.cells.every((sc) => prev[sc] === 3) : false;
              })
            ) {
              adjacentToUnsunkHit.push(i);
            }
          }
        }
        const pool = adjacentToUnsunkHit.length > 0 ? adjacentToUnsunkHit : candidates;
        const target = pool[Math.floor(Math.random() * pool.length)];
        if (target === undefined) return prev;
        const next = [...prev];
        next[target] = myCellToShip.has(target) ? 3 : 2;
        if (myShips.every((s) => s.cells.every((c) => next[c] === 3))) {
          setWinner('opponent');
        }
        return next;
      });
      setMyTurn(true);
    }, 340);
    return () => window.clearTimeout(timer);
  }, [isSolo, myCellToShip, myShips, myTurn, winner]);

  const handleFire = (idx: number) => {
    if (winner || waitingForOpponent || !myTurn) return;
    if (enemyShots[idx] !== 0) return;
    setShotsStarted(true);

    if (isSolo) {
      const hitShip = enemyShipsSolo.find((s) => s.cells.includes(idx));
      const hit = Boolean(hitShip);
      const next = [...enemyShots];
      next[idx] = hit ? 3 : 2;
      setEnemyShots(next);
      if (hitShip && hitShip.cells.every((c) => next[c] === 3)) {
        setSunkEnemyShips((prev) => (prev.some((s) => s.id === hitShip.id) ? prev : [...prev, hitShip]));
      }
      if (enemyShipsSolo.every((s) => s.cells.every((c) => next[c] === 3))) {
        setWinner('me');
        return;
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

  const myDisplayName = useAuthStore((s) => s.user?.displayName || s.user?.username || 'You');
  const opponentId = isSolo ? null : (session?.role === 'host' ? session.guestId : session?.hostId);
  const opponentName = isSolo
    ? t('activities.botLabel')
    : (session?.role === 'host' ? (session.guestName ?? t('activities.waitingShort')) : (session?.hostName ?? t('activities.waitingShort')));

  return (
    <div className="flex flex-col items-center gap-3 py-1 w-full max-w-[600px]">
      {/* Player cards with avatar + name + remaining ships */}
      <div className="grid grid-cols-2 gap-2.5 w-full">
        <PlayerAvatarCard
          userId={userId}
          name={myDisplayName}
          active={!winner && myTurn}
          accentClass="bg-accent-primary/15 border-accent-primary/60"
          roleBadge={
            <span className="w-4 h-4 rounded-full bg-sky-500 text-[9px] flex items-center justify-center ring-2 ring-surface-channel" aria-hidden="true">
              🚢
            </span>
          }
          trailing={
            <span className="text-xs font-bold text-txt-secondary tabular-nums">
              {FLEET_DEFS.length - sunkMyShipIds.size}/{FLEET_DEFS.length}
            </span>
          }
        />
        <PlayerAvatarCard
          userId={opponentId}
          isBot={isSolo}
          name={opponentName}
          active={!winner && !myTurn}
          accentClass="bg-accent-amber/15 border-accent-amber/60"
          roleBadge={
            <span className="w-4 h-4 rounded-full bg-rose-500 text-[9px] flex items-center justify-center ring-2 ring-surface-channel" aria-hidden="true">
              🎯
            </span>
          }
          trailing={
            <span className="text-xs font-bold text-txt-secondary tabular-nums">
              {FLEET_DEFS.length - sunkEnemyShipIds.size}/{FLEET_DEFS.length}
            </span>
          }
        />
      </div>
      <div className="flex items-center justify-between w-full gap-2">
        <span
          className={`text-sm font-semibold ${
            winner === 'me' ? 'text-status-online' : winner === 'opponent' ? 'text-accent-rose' : 'text-txt-primary'
          }`}
        >
          {statusText}
        </span>
        <div className="flex items-center gap-1.5">
          {!shotsStarted && !winner && (
            <button
              type="button"
              onClick={() => setMyShips(generateFleet())}
              className="px-2.5 py-1 rounded-lg bg-surface-base hover:bg-interactive-hover border border-white/[0.08] text-xs font-medium text-txt-secondary hover:text-txt-primary transition-colors"
            >
              {t('activities.battleship.shuffleFleet')}
            </button>
          )}
          <button
            type="button"
            onClick={() => resetGame(true)}
            className="px-2.5 py-1 rounded-lg bg-surface-base hover:bg-interactive-hover border border-white/[0.08] text-xs font-medium text-txt-primary transition-colors"
          >
            {t('activities.restart')}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 desktop:grid-cols-2 gap-4 w-full">
        {/* Enemy radar */}
        <div className="space-y-2 p-2.5 rounded-xl bg-surface-base/70 border border-white/[0.07]">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-txt-primary">{t('activities.battleship.enemyFleet')}</span>
            <div className="flex items-center gap-1">
              {FLEET_DEFS.map((def) => {
                const sunk = sunkEnemyShipIds.has(def.id);
                return (
                  <span
                    key={def.id}
                    className={`inline-flex items-center px-1 py-0.5 rounded text-[11px] border ${
                      sunk
                        ? 'bg-accent-rose/20 border-accent-rose/50 line-through opacity-70'
                        : 'bg-sky-950/80 border-sky-400/20'
                    }`}
                  >
                    <span aria-hidden="true">{sunk ? '💥' : def.icon}</span>
                  </span>
                );
              })}
            </div>
          </div>
          <div className="grid grid-cols-8 gap-1">
            {enemyShots.map((cell, i) => {
              const isHit = cell === 3;
              const isMiss = cell === 2;
              const sunkShip = sunkEnemyCellToShip.get(i);
              return (
                <button
                  key={i}
                  type="button"
                  onClick={() => handleFire(i)}
                  disabled={Boolean(winner) || waitingForOpponent || !myTurn || isHit || isMiss}
                  className={`aspect-square rounded-md text-xs font-bold flex items-center justify-center transition-all ${
                    sunkShip
                      ? 'bg-accent-rose/90 text-white border border-rose-300/60 shadow-inner'
                      : isHit
                        ? 'bg-accent-amber/80 text-zinc-950 border border-amber-300/60'
                        : isMiss
                          ? 'bg-slate-800/80 text-sky-300/60 border border-white/[0.04]'
                          : 'bg-sky-950/75 hover:bg-accent-primary/40 border border-sky-400/20'
                  }`}
                >
                  {/* i18n-check: allow-literal ship & hit markers */}
                  {sunkShip ? sunkShip.icon : isHit ? '🔥' : isMiss ? '•' : ''}
                </button>
              );
            })}
          </div>
        </div>

        {/* Own fleet */}
        <div className="space-y-2 p-2.5 rounded-xl bg-surface-base/70 border border-white/[0.07]">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-txt-primary">{t('activities.battleship.yourFleet')}</span>
            <div className="flex items-center gap-1">
              {FLEET_DEFS.map((def) => {
                const sunk = sunkMyShipIds.has(def.id);
                return (
                  <span
                    key={def.id}
                    className={`inline-flex items-center px-1 py-0.5 rounded text-[11px] border ${
                      sunk
                        ? 'bg-accent-rose/20 border-accent-rose/50 opacity-60'
                        : 'bg-accent-primary/20 border-accent-primary/40'
                    }`}
                  >
                    <span aria-hidden="true">{sunk ? '💥' : def.icon}</span>
                  </span>
                );
              })}
            </div>
          </div>
          <div className="grid grid-cols-8 gap-1">
            {myReceivedShots.map((cell, i) => {
              const ship = myCellToShip.get(i);
              const isSunk = ship ? sunkMyShipIds.has(ship.id) : false;
              const isHit = cell === 3;
              const isMiss = cell === 2;
              return (
                <div
                  key={i}
                  className={`aspect-square rounded-md text-xs font-bold flex items-center justify-center ${
                    isSunk
                      ? 'bg-accent-rose/85 text-white border border-rose-300/50'
                      : isHit
                        ? 'bg-accent-amber/80 text-zinc-950 border border-amber-300/50'
                        : ship
                          ? 'bg-accent-primary/45 border border-accent-primary/70 text-white'
                          : isMiss
                            ? 'bg-slate-800/80 text-sky-300/60 border border-white/[0.04]'
                            : 'bg-sky-950/55 border border-sky-400/15'
                  }`}
                >
                  {/* i18n-check: allow-literal ship & hit markers */}
                  {isSunk ? '💀' : isHit ? '🔥' : ship ? ship.icon : isMiss ? '•' : ''}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
