import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  subscribeActivityMove,
  subscribeActivityReset,
  useActivityGameStore,
} from '../../../stores/activityGameStore';
import { useAuthStore } from '../../../stores/authStore';
import { PlayerAvatarCard } from './PlayerAvatarBadge';

const SIZE = 9;
type CellShot = 0 | 2 | 3; // 0 unknown, 2 miss, 3 hit
type Rotation = 0 | 1 | 2 | 3;

type ShipId = 'carrier' | 'battleship' | 'cruiser' | 'corvette' | 'submarine';

interface ShipDef {
  id: ShipId;
  /** Relative [row, col] cells at rotation 0 */
  shape: readonly (readonly [number, number])[];
  color: string;
  accent: string;
}

interface PlacedShip {
  id: ShipId;
  cells: number[]; // flattened r * SIZE + c
  rotation: Rotation;
}

const FLEET_DEFS: readonly ShipDef[] = [
  // Porta-Aviões (formato assimétrico com pista + ilha lateral, 5 células)
  {
    id: 'carrier',
    shape: [[0, 0], [0, 1], [0, 2], [0, 3], [1, 1]],
    color: '#38bdf8',
    accent: '#bae6fd',
  },
  // Encouraçado (reto 4 células)
  {
    id: 'battleship',
    shape: [[0, 0], [0, 1], [0, 2], [0, 3]],
    color: '#6366f1',
    accent: '#c7d2fe',
  },
  // Cruzador em L (4 células angulares)
  {
    id: 'cruiser',
    shape: [[0, 0], [0, 1], [0, 2], [1, 0]],
    color: '#10b981',
    accent: '#a7f3d0',
  },
  // Corveta em L pequeno (3 células)
  {
    id: 'corvette',
    shape: [[0, 0], [0, 1], [1, 0]],
    color: '#f59e0b',
    accent: '#fde68a',
  },
  // Submarino (2 células)
  {
    id: 'submarine',
    shape: [[0, 0], [0, 1]],
    color: '#a855f7',
    accent: '#e9d5ff',
  },
];

function rotateShape(
  shape: readonly (readonly [number, number])[],
  rotation: Rotation,
): Array<[number, number]> {
  let pts: Array<[number, number]> = shape.map(([r, c]) => [r, c]);
  for (let i = 0; i < rotation; i++) {
    pts = pts.map(([r, c]) => [c, -r]);
  }
  const minR = Math.min(...pts.map(([r]) => r));
  const minC = Math.min(...pts.map(([, c]) => c));
  return pts.map(([r, c]) => [r - minR, c - minC]);
}

function getPlacementCells(
  def: ShipDef,
  anchorRow: number,
  anchorCol: number,
  rotation: Rotation,
): number[] | null {
  const rotated = rotateShape(def.shape, rotation);
  const cells: number[] = [];
  for (const [dr, dc] of rotated) {
    const r = anchorRow + dr;
    const c = anchorCol + dc;
    if (r < 0 || r >= SIZE || c < 0 || c >= SIZE) return null;
    cells.push(r * SIZE + c);
  }
  return cells;
}

function generateFleet(): PlacedShip[] {
  const occupied = new Set<number>();
  const placed: PlacedShip[] = [];
  for (const def of FLEET_DEFS) {
    let ok = false;
    for (let attempt = 0; attempt < 250 && !ok; attempt++) {
      const rot = Math.floor(Math.random() * 4) as Rotation;
      const r = Math.floor(Math.random() * SIZE);
      const c = Math.floor(Math.random() * SIZE);
      const cells = getPlacementCells(def, r, c, rot);
      if (!cells) continue;
      if (cells.some((idx) => occupied.has(idx))) continue;
      for (const idx of cells) occupied.add(idx);
      placed.push({ id: def.id, cells, rotation: rot });
      ok = true;
    }
  }
  return placed;
}

/**
 * Renders one continuous SVG ship silhouette occupying the exact cells of `ship`
 * across the 9x9 grid — no repeated emojis per cell!
 */
function ShipOverlaySvg({
  ship,
  sunk = false,
}: {
  ship: PlacedShip;
  sunk?: boolean;
}) {
  const def = FLEET_DEFS.find((d) => d.id === ship.id);
  const coords = ship.cells.map((idx) => [Math.floor(idx / SIZE), idx % SIZE] as const);
  const minR = Math.min(...coords.map(([r]) => r));
  const maxR = Math.max(...coords.map(([r]) => r));
  const minC = Math.min(...coords.map(([, c]) => c));
  const maxC = Math.max(...coords.map(([, c]) => c));
  const spanR = maxR - minR + 1;
  const spanC = maxC - minC + 1;

  const cellSet = new Set(ship.cells);
  const fill = sunk ? '#e11d48' : (def?.color ?? '#38bdf8');
  const stroke = sunk ? '#fda4af' : (def?.accent ?? '#bae6fd');

  // Unit size = 100 per grid cell in SVG viewBox
  const U = 100;
  const pad = 12;

  return (
    <svg
      viewBox={`0 0 ${spanC * U} ${spanR * U}`}
      className="absolute pointer-events-none z-10 transition-opacity"
      style={{
        left: `${(minC / SIZE) * 100}%`,
        top: `${(minR / SIZE) * 100}%`,
        width: `${(spanC / SIZE) * 100}%`,
        height: `${(spanR / SIZE) * 100}%`,
      }}
      aria-hidden="true"
    >
      {/* Connected metallic hull blocks */}
      {coords.map(([r, c], i) => {
        const x = (c - minC) * U;
        const y = (r - minR) * U;
        const hasUp = cellSet.has((r - 1) * SIZE + c);
        const hasDown = cellSet.has((r + 1) * SIZE + c);
        const hasLeft = c > 0 && cellSet.has(r * SIZE + (c - 1));
        const hasRight = c < SIZE - 1 && cellSet.has(r * SIZE + (c + 1));

        const rx = hasLeft ? 0 : pad;
        const ry = hasUp ? 0 : pad;
        const w = U - (hasLeft ? 0 : pad) - (hasRight ? 0 : pad);
        const h = U - (hasUp ? 0 : pad) - (hasDown ? 0 : pad);

        return (
          <g key={i}>
            <rect
              x={x + rx}
              y={y + ry}
              width={w}
              height={h}
              rx={hasLeft || hasRight || hasUp || hasDown ? 14 : 20}
              fill={fill}
              fillOpacity={sunk ? 0.55 : 0.72}
              stroke={stroke}
              strokeWidth={4}
            />
            {/* Deck detail: radar/turret dot or flight-deck stripe */}
            {i === 0 ? (
              <circle cx={x + U / 2} cy={y + U / 2} r={14} fill={stroke} fillOpacity={0.85} />
            ) : (
              <rect
                x={x + U / 2 - 14}
                y={y + U / 2 - 5}
                width={28}
                height={10}
                rx={4}
                fill={stroke}
                fillOpacity={0.55}
              />
            )}
          </g>
        );
      })}
      {/* Cross-out X when sunk */}
      {sunk && (
        <g stroke="#fff1f2" strokeWidth={8} strokeLinecap="round" opacity={0.85}>
          <line x1={18} y1={18} x2={spanC * U - 18} y2={spanR * U - 18} />
          <line x1={spanC * U - 18} y1={18} x2={18} y2={spanR * U - 18} />
        </g>
      )}
    </svg>
  );
}

/** Mini preview icon showing the ship's actual geometric shape in the fleet legend */
function MiniShapeIcon({ shape, color, sunk }: { shape: readonly (readonly [number, number])[]; color: string; sunk?: boolean }) {
  const maxR = Math.max(...shape.map(([r]) => r)) + 1;
  const maxC = Math.max(...shape.map(([, c]) => c)) + 1;
  return (
    <svg width={maxC * 7} height={maxR * 7} viewBox={`0 0 ${maxC * 10} ${maxR * 10}`} aria-hidden="true">
      {shape.map(([r, c], i) => (
        <rect
          key={i}
          x={c * 10 + 1}
          y={r * 10 + 1}
          width={8}
          height={8}
          rx={2}
          fill={sunk ? '#e11d48' : color}
        />
      ))}
    </svg>
  );
}

export function BattleshipGame() {
  const { t } = useTranslation('voice');
  const session = useActivityGameStore((s) => s.session);
  const sendMove = useActivityGameStore((s) => s.sendMove);
  const sendReset = useActivityGameStore((s) => s.sendReset);
  const user = useAuthStore((s) => s.user);
  const userId = user?.id ?? 'local';
  const myDisplayName = user?.displayName || user?.username || 'You';

  const isSolo = !session || session.role === 'solo';
  const waitingForOpponent = session?.role === 'host' && !session.guestId;

  const [phase, setPhase] = useState<'setup' | 'battle'>('setup');
  const [myReady, setMyReady] = useState(false);
  const [enemyReady, setEnemyReady] = useState(false);

  const [myShips, setMyShips] = useState<PlacedShip[]>(() => generateFleet());
  const [selectedShipId, setSelectedShipId] = useState<ShipId | null>(FLEET_DEFS[0]?.id ?? null);
  const [placementRot, setPlacementRot] = useState<Rotation>(0);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const [myReceivedShots, setMyReceivedShots] = useState<CellShot[]>(() => Array<CellShot>(SIZE * SIZE).fill(0));
  const [enemyShipsSolo, setEnemyShipsSolo] = useState<PlacedShip[]>(() => (isSolo ? generateFleet() : []));
  const [enemyShots, setEnemyShots] = useState<CellShot[]>(() => Array<CellShot>(SIZE * SIZE).fill(0));
  const [sunkEnemyShips, setSunkEnemyShips] = useState<PlacedShip[]>([]);
  const [roundOffset, setRoundOffset] = useState(0);
  const [myTurn, setMyTurn] = useState<boolean>(() => session?.role !== 'guest');
  const [winner, setWinner] = useState<'me' | 'opponent' | null>(null);

  // Keyboard 'R' to rotate during setup
  useEffect(() => {
    if (phase !== 'setup') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'r' || e.key === 'R') {
        setPlacementRot((r) => ((r + 1) % 4) as Rotation);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [phase]);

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

  const sunkEnemyShipIds = useMemo(() => new Set(sunkEnemyShips.map((s) => s.id)), [sunkEnemyShips]);

  // Preview cells while placing a ship in setup phase
  const previewPlacement = useMemo(() => {
    if (phase !== 'setup' || !selectedShipId || hoverIdx === null) return null;
    const def = FLEET_DEFS.find((d) => d.id === selectedShipId);
    if (!def) return null;
    const r = Math.floor(hoverIdx / SIZE);
    const c = hoverIdx % SIZE;
    const cells = getPlacementCells(def, r, c, placementRot);
    if (!cells) return { cells: [hoverIdx], valid: false };
    const otherOccupied = new Set<number>();
    for (const s of myShips) {
      if (s.id === selectedShipId) continue;
      for (const cell of s.cells) otherOccupied.add(cell);
    }
    const valid = !cells.some((idx) => otherOccupied.has(idx));
    return { cells, valid };
  }, [hoverIdx, myShips, phase, placementRot, selectedShipId]);

  const resetGame = useCallback(
    (broadcast: boolean) => {
      const nextOffset = 1 - roundOffset;
      const hostStarts = nextOffset % 2 === 0;
      setRoundOffset(nextOffset);
      setMyShips(generateFleet());
      setMyReceivedShots(Array<CellShot>(SIZE * SIZE).fill(0));
      setEnemyShipsSolo(isSolo ? generateFleet() : []);
      setEnemyShots(Array<CellShot>(SIZE * SIZE).fill(0));
      setSunkEnemyShips([]);
      setMyTurn(isSolo ? hostStarts : (session?.role === 'guest' ? !hostStarts : hostStarts));
      setWinner(null);
      setPhase('setup');
      setMyReady(false);
      setEnemyReady(false);
      setSelectedShipId(FLEET_DEFS[0]?.id ?? null);
      if (broadcast && !isSolo) sendReset(userId);
    },
    [isSolo, roundOffset, sendReset, session?.role, userId],
  );

  // Transition to battle when both ready in 1v1
  useEffect(() => {
    if (!isSolo && myReady && enemyReady && phase === 'setup') {
      setPhase('battle');
    }
  }, [enemyReady, isSolo, myReady, phase]);

  useEffect(() => {
    const unsubMove = subscribeActivityMove((msg) => {
      if (msg.gameId !== 'battleship') return;
      const kind = msg.payload.kind;
      if (kind === 'ready') {
        setEnemyReady(true);
        return;
      }
      const idx = msg.payload.index;
      if (typeof idx !== 'number' || idx < 0 || idx >= SIZE * SIZE) return;

      if (kind === 'shot') {
        setPhase('battle');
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
              allSunk,
              ...(sunkNow ? { sunkShip: sunkNow } : {}),
            },
            userId,
          );
          if (allSunk) setWinner('opponent');
          return next;
        });
        setMyTurn(true);
      } else if (kind === 'result') {
        const hit = Boolean(msg.payload.hit);
        const allSunk = Boolean(msg.payload.allSunk);
        setEnemyShots((prev) => {
          const next = [...prev];
          next[idx] = hit ? 3 : 2;
          return next;
        });
        const sunkShip = msg.payload.sunkShip as PlacedShip | undefined;
        if (sunkShip && typeof sunkShip.id === 'string' && Array.isArray(sunkShip.cells)) {
          setSunkEnemyShips((prev) => (prev.some((s) => s.id === sunkShip.id) ? prev : [...prev, sunkShip]));
        }
        if (allSunk) setWinner('me');
      }
    });
    const unsubReset = subscribeActivityReset((msg) => {
      if (msg.gameId !== 'battleship') return;
      resetGame(false);
    });
    return () => {
      unsubMove();
      unsubReset();
    };
  }, [myCellToShip, myShips, resetGame, sendMove, userId]);

  // Solo bot shooting
  useEffect(() => {
    if (!isSolo || phase !== 'battle' || winner || myTurn) return;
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
  }, [isSolo, myCellToShip, myShips, myTurn, phase, winner]);

  const handlePlaceClick = (idx: number) => {
    if (phase !== 'setup') return;
    if (!selectedShipId) {
      const existing = myCellToShip.get(idx);
      if (existing) {
        setSelectedShipId(existing.id);
        setPlacementRot(existing.rotation);
      }
      return;
    }
    if (!previewPlacement?.valid) return;
    const placed: PlacedShip = {
      id: selectedShipId,
      cells: previewPlacement.cells,
      rotation: placementRot,
    };
    setMyShips((prev) => [...prev.filter((s) => s.id !== selectedShipId), placed]);
    // Auto-select next ship for smooth placement
    const curIdx = FLEET_DEFS.findIndex((d) => d.id === selectedShipId);
    const nextDef = FLEET_DEFS[(curIdx + 1) % FLEET_DEFS.length];
    setSelectedShipId(nextDef?.id ?? null);
  };

  const handleStartBattle = () => {
    if (myShips.length < FLEET_DEFS.length) return;
    if (isSolo) {
      setEnemyShipsSolo(generateFleet());
      setPhase('battle');
    } else {
      setMyReady(true);
      sendMove({ kind: 'ready' }, userId);
    }
  };

  const handleFire = (idx: number) => {
    if (phase !== 'battle' || winner || waitingForOpponent || !myTurn) return;
    if (enemyShots[idx] !== 0) return;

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

  const opponentId = isSolo ? null : (session?.role === 'host' ? session.guestId : session?.hostId);
  const opponentName = isSolo
    ? t('activities.botLabel')
    : (session?.role === 'host' ? (session.guestName ?? t('activities.waitingShort')) : (session?.hostName ?? t('activities.waitingShort')));

  const statusText = waitingForOpponent
    ? t('activities.waitingForOpponent')
    : phase === 'setup'
      ? (myReady ? t('activities.battleship.waitingOpponentReady') : t('activities.battleship.setupHint'))
      : winner === 'me'
        ? t('activities.status.youWin')
        : winner === 'opponent'
          ? t('activities.status.youLose')
          : myTurn
            ? t('activities.status.yourTurn')
            : t('activities.status.opponentTurn');

  return (
    <div className="flex flex-col items-center gap-3 py-1 w-full max-w-[840px]">
      {/* Player cards with avatar + name + remaining ships */}
      <div className="grid grid-cols-2 gap-2.5 w-full">
        <PlayerAvatarCard
          userId={userId}
          name={myDisplayName}
          active={phase === 'battle' && !winner && myTurn}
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
          active={phase === 'battle' && !winner && !myTurn}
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

      {/* Status + Setup controls */}
      <div className="flex flex-wrap items-center justify-between w-full gap-2">
        <span
          className={`text-sm font-semibold ${
            winner === 'me' ? 'text-status-online' : winner === 'opponent' ? 'text-accent-rose' : 'text-txt-primary'
          }`}
        >
          {statusText}
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          {phase === 'setup' && !myReady && (
            <>
              <button
                type="button"
                onClick={() => setPlacementRot((r) => ((r + 1) % 4) as Rotation)}
                className="px-2.5 py-1 rounded-lg bg-surface-base hover:bg-interactive-hover border border-white/[0.08] text-xs font-medium text-txt-primary"
              >
                {t('activities.battleship.rotate')}
              </button>
              <button
                type="button"
                onClick={() => setMyShips(generateFleet())}
                className="px-2.5 py-1 rounded-lg bg-surface-base hover:bg-interactive-hover border border-white/[0.08] text-xs font-medium text-txt-secondary hover:text-txt-primary"
              >
                {t('activities.battleship.shuffleFleet')}
              </button>
              <button
                type="button"
                disabled={waitingForOpponent}
                onClick={handleStartBattle}
                className="px-3 py-1 rounded-lg bg-status-online hover:opacity-90 disabled:opacity-45 text-zinc-950 text-xs font-bold"
              >
                {t('activities.battleship.startBattle')}
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => resetGame(true)}
            className="px-2.5 py-1 rounded-lg bg-surface-base hover:bg-interactive-hover border border-white/[0.08] text-xs font-medium text-txt-primary"
          >
            {t('activities.restart')}
          </button>
        </div>
      </div>

      {/* Ship selector strip during setup */}
      {phase === 'setup' && !myReady && (
        <div className="flex flex-wrap items-center justify-center gap-2 w-full p-2 rounded-xl bg-surface-base/75 border border-white/[0.07]">
          {FLEET_DEFS.map((def) => {
            const active = selectedShipId === def.id;
            return (
              <button
                key={def.id}
                type="button"
                onClick={() => setSelectedShipId(def.id)}
                className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                  active
                    ? 'bg-accent-primary/20 border-accent-primary text-txt-primary'
                    : 'bg-surface-channel/70 border-white/[0.06] text-txt-secondary hover:text-txt-primary'
                }`}
              >
                <MiniShapeIcon shape={def.shape} color={def.color} />
                <span>{t(`activities.battleship.ships.${def.id}`)}</span>
              </button>
            );
          })}
        </div>
      )}

      <div className={`grid gap-4 w-full ${phase === 'setup' ? 'grid-cols-1 max-w-[440px]' : 'grid-cols-1 desktop:grid-cols-2'}`}>
        {/* Enemy radar (visible during battle) */}
        {phase === 'battle' && (
          <div className="space-y-2 p-3 rounded-xl bg-surface-base/70 border border-white/[0.07]">
            <div className="flex items-center justify-between text-xs gap-2">
              <span className="font-semibold text-txt-primary">{t('activities.battleship.enemyFleet')}</span>
              <div className="flex items-center gap-1.5 flex-wrap">
                {FLEET_DEFS.map((def) => {
                  const sunk = sunkEnemyShipIds.has(def.id);
                  return (
                    <span
                      key={def.id}
                      className={`inline-flex items-center px-1.5 py-1 rounded border ${
                        sunk
                          ? 'bg-accent-rose/20 border-accent-rose/50 opacity-75'
                          : 'bg-sky-950/80 border-sky-400/20'
                      }`}
                      title={t(`activities.battleship.ships.${def.id}`)}
                    >
                      <MiniShapeIcon shape={def.shape} color={def.color} sunk={sunk} />
                    </span>
                  );
                })}
              </div>
            </div>

            <div className="relative aspect-square w-full">
              <div className="grid grid-cols-9 grid-rows-9 gap-[2px] w-full h-full">
                {enemyShots.map((cell, i) => {
                  const isHit = cell === 3;
                  const isMiss = cell === 2;
                  return (
                    <button
                      key={i}
                      type="button"
                      disabled={Boolean(winner) || waitingForOpponent || !myTurn || cell !== 0}
                      onClick={() => handleFire(i)}
                      className={`aspect-square rounded-[4px] border flex items-center justify-center transition-colors ${
                        isHit
                          ? 'bg-rose-600/35 border-rose-400/60'
                          : isMiss
                            ? 'bg-sky-950/50 border-white/[0.05]'
                            : myTurn && !winner && !waitingForOpponent
                              ? 'bg-sky-950/85 hover:bg-sky-800/80 border-sky-400/20 cursor-crosshair'
                              : 'bg-sky-950/60 border-white/[0.06] cursor-default'
                      }`}
                    >
                      {isHit ? (
                        <span className="w-2.5 h-2.5 rounded-full bg-rose-400 shadow-[0_0_8px_#fb7185] relative z-20" />
                      ) : isMiss ? (
                        <span className="w-1.5 h-1.5 rounded-full bg-sky-300/60" />
                      ) : null}
                    </button>
                  );
                })}
              </div>
              {/* Continuous sunk enemy ship silhouettes */}
              {sunkEnemyShips.map((ship) => (
                <ShipOverlaySvg key={ship.id} ship={ship} sunk />
              ))}
            </div>
          </div>
        )}

        {/* Own fleet (placement during setup, defense during battle) */}
        <div className="space-y-2 p-3 rounded-xl bg-surface-base/70 border border-white/[0.07]">
          <div className="flex items-center justify-between text-xs gap-2">
            <span className="font-semibold text-txt-primary">{t('activities.battleship.yourFleet')}</span>
            <div className="flex items-center gap-1.5 flex-wrap">
              {FLEET_DEFS.map((def) => {
                const sunk = sunkMyShipIds.has(def.id);
                return (
                  <span
                    key={def.id}
                    className={`inline-flex items-center px-1.5 py-1 rounded border ${
                      sunk
                        ? 'bg-accent-rose/20 border-accent-rose/50 opacity-75'
                        : 'bg-sky-950/80 border-sky-400/20'
                    }`}
                    title={t(`activities.battleship.ships.${def.id}`)}
                  >
                    <MiniShapeIcon shape={def.shape} color={def.color} sunk={sunk} />
                  </span>
                );
              })}
            </div>
          </div>

          <div
            className="relative aspect-square w-full"
            onMouseLeave={() => setHoverIdx(null)}
            onContextMenu={(e) => {
              if (phase === 'setup') {
                e.preventDefault();
                setPlacementRot((r) => ((r + 1) % 4) as Rotation);
              }
            }}
          >
            <div className="grid grid-cols-9 grid-rows-9 gap-[2px] w-full h-full">
              {myReceivedShots.map((cell, i) => {
                const isHit = cell === 3;
                const isMiss = cell === 2;
                const inPreview = previewPlacement?.cells.includes(i) ?? false;
                return (
                  <button
                    key={i}
                    type="button"
                    disabled={phase !== 'setup' || myReady}
                    onMouseEnter={() => phase === 'setup' && setHoverIdx(i)}
                    onClick={() => handlePlaceClick(i)}
                    className={`aspect-square rounded-[4px] border flex items-center justify-center transition-colors ${
                      inPreview
                        ? (previewPlacement?.valid ? 'bg-emerald-500/45 border-emerald-300' : 'bg-rose-500/45 border-rose-300')
                        : isHit
                          ? 'bg-rose-600/35 border-rose-400/60'
                          : isMiss
                            ? 'bg-sky-950/40 border-white/[0.05]'
                            : 'bg-sky-950/75 border-sky-400/15'
                    } ${phase === 'setup' && !myReady ? 'cursor-pointer' : 'cursor-default'}`}
                  >
                    {isHit ? (
                      <span className="w-2.5 h-2.5 rounded-full bg-rose-400 shadow-[0_0_8px_#fb7185] relative z-20" />
                    ) : isMiss ? (
                      <span className="w-1.5 h-1.5 rounded-full bg-sky-300/60" />
                    ) : null}
                  </button>
                );
              })}
            </div>
            {/* Continuous single-silhouette SVG for each placed ship */}
            {myShips.map((ship) => (
              <ShipOverlaySvg
                key={ship.id}
                ship={ship}
                sunk={sunkMyShipIds.has(ship.id)}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
