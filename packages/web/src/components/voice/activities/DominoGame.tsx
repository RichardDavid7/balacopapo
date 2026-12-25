import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  subscribeActivityMove,
  subscribeActivityReset,
  useActivityGameStore,
} from '../../../stores/activityGameStore';
import { useAuthStore } from '../../../stores/authStore';
import { PlayerAvatarCard } from './PlayerAvatarBadge';

interface Tile {
  id: string;
  a: number;
  b: number;
}

interface PlacedTile {
  id: string;
  left: number;
  right: number;
}

interface DominoState {
  chain: PlacedTile[];
  hostHand: Tile[];
  guestHand: Tile[];
  boneyard: Tile[];
  turn: 'host' | 'guest';
  passes: number;
  winner: 'host' | 'guest' | 'draw' | null;
}

function createShuffledDeck(): Tile[] {
  const deck: Tile[] = [];
  for (let a = 0; a <= 6; a++) {
    for (let b = a; b <= 6; b++) {
      deck.push({ id: `${a}-${b}`, a, b });
    }
  }
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = deck[i];
    const swap = deck[j];
    if (tmp && swap) {
      deck[i] = swap;
      deck[j] = tmp;
    }
  }
  return deck;
}

function createInitialState(): DominoState {
  const deck = createShuffledDeck();
  return {
    chain: [],
    hostHand: deck.slice(0, 7),
    guestHand: deck.slice(7, 14),
    boneyard: deck.slice(14),
    turn: 'host',
    passes: 0,
    winner: null,
  };
}

function handPoints(hand: Tile[]): number {
  return hand.reduce((sum, t) => sum + t.a + t.b, 0);
}

function canPlayOn(tile: Tile, chain: PlacedTile[]): { left: boolean; right: boolean } {
  if (chain.length === 0) return { left: true, right: false };
  const leftEnd = chain[0]?.left ?? -1;
  const rightEnd = chain[chain.length - 1]?.right ?? -1;
  return {
    left: tile.a === leftEnd || tile.b === leftEnd,
    right: tile.a === rightEnd || tile.b === rightEnd,
  };
}

function playTileOnState(
  state: DominoState,
  who: 'host' | 'guest',
  tileId: string,
  side: 'left' | 'right',
): DominoState {
  const hand = who === 'host' ? state.hostHand : state.guestHand;
  const idx = hand.findIndex((t) => t.id === tileId);
  if (idx < 0) return state;
  const tile = hand[idx];
  if (!tile) return state;

  const nextHand = [...hand.slice(0, idx), ...hand.slice(idx + 1)];
  let nextChain: PlacedTile[];

  if (state.chain.length === 0) {
    nextChain = [{ id: tile.id, left: tile.a, right: tile.b }];
  } else if (side === 'left') {
    const leftEnd = state.chain[0]?.left ?? -1;
    const placed: PlacedTile =
      tile.b === leftEnd
        ? { id: tile.id, left: tile.a, right: tile.b }
        : { id: tile.id, left: tile.b, right: tile.a };
    nextChain = [placed, ...state.chain];
  } else {
    const rightEnd = state.chain[state.chain.length - 1]?.right ?? -1;
    const placed: PlacedTile =
      tile.a === rightEnd
        ? { id: tile.id, left: tile.a, right: tile.b }
        : { id: tile.id, left: tile.b, right: tile.a };
    nextChain = [...state.chain, placed];
  }

  const winner = nextHand.length === 0 ? who : null;
  return {
    ...state,
    chain: nextChain,
    hostHand: who === 'host' ? nextHand : state.hostHand,
    guestHand: who === 'guest' ? nextHand : state.guestHand,
    turn: who === 'host' ? 'guest' : 'host',
    passes: 0,
    winner,
  };
}

const PIP_POSITIONS: Record<number, readonly [number, number][]> = {
  0: [],
  1: [[50, 50]],
  2: [[25, 25], [75, 75]],
  3: [[25, 25], [50, 50], [75, 75]],
  4: [[25, 25], [75, 25], [25, 75], [75, 75]],
  5: [[25, 25], [75, 25], [50, 50], [25, 75], [75, 75]],
  6: [[25, 22], [75, 22], [25, 50], [75, 50], [25, 78], [75, 78]],
};

function PipFace({ value, size = 24 }: { value: number; size?: number }) {
  const pips = PIP_POSITIONS[value] ?? [];
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
      {pips.map(([cx, cy], i) => (
        <circle key={i} cx={cx} cy={cy} r="10.5" fill="#18181b" />
      ))}
    </svg>
  );
}

export function DominoGame() {
  const { t } = useTranslation('voice');
  const session = useActivityGameStore((s) => s.session);
  const sendMove = useActivityGameStore((s) => s.sendMove);
  const sendReset = useActivityGameStore((s) => s.sendReset);
  const user = useAuthStore((s) => s.user);
  const userId = user?.id ?? 'local';
  const myName = user?.displayName || user?.username || 'Player';

  const isSolo = !session || session.role === 'solo';
  const myRole: 'host' | 'guest' = session?.role === 'guest' ? 'guest' : 'host';
  const waitingForOpponent = session?.role === 'host' && !session.guestId;

  const [state, setState] = useState<DominoState>(() => createInitialState());
  const [pickingSideFor, setPickingSideFor] = useState<Tile | null>(null);

  const myHand = myRole === 'host' ? state.hostHand : state.guestHand;
  const oppHandCount = myRole === 'host' ? state.guestHand.length : state.hostHand.length;
  const isMyTurn = !state.winner && !waitingForOpponent && state.turn === myRole;

  const hostName = isSolo ? myName : (session?.hostName ?? myName);
  const guestName = isSolo ? t('activities.botLabel') : (session?.guestName ?? t('activities.waitingShort'));

  const hasPlayable = useMemo(
    () => myHand.some((tile) => {
      const fit = canPlayOn(tile, state.chain);
      return fit.left || fit.right;
    }),
    [myHand, state.chain],
  );

  const broadcastState = useCallback(
    (next: DominoState) => {
      if (!isSolo) sendMove({ kind: 'state', state: next }, userId);
    },
    [isSolo, sendMove, userId],
  );

  // Host syncs initial deck when guest joins
  useEffect(() => {
    if (!isSolo && session?.role === 'host' && session.guestId) {
      sendMove({ kind: 'state', state }, userId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.guestId]);

  useEffect(() => {
    const unsubMove = subscribeActivityMove((msg) => {
      if (msg.gameId !== 'domino') return;
      if (msg.payload.kind === 'state' && msg.payload.state && typeof msg.payload.state === 'object') {
        setState(msg.payload.state as DominoState);
        setPickingSideFor(null);
      }
    });
    const unsubReset = subscribeActivityReset((msg) => {
      if (msg.gameId !== 'domino') return;
      setState(createInitialState());
      setPickingSideFor(null);
    });
    return () => {
      unsubMove();
      unsubReset();
    };
  }, []);

  // Solo Bot AI
  useEffect(() => {
    if (!isSolo || state.winner || state.turn !== 'guest') return;
    const timer = window.setTimeout(() => {
      setState((prev) => {
        if (prev.winner || prev.turn !== 'guest') return prev;
        // Pick highest-value playable tile
        let bestTile: Tile | null = null;
        let bestSide: 'left' | 'right' = 'left';
        let bestScore = -1;
        for (const tile of prev.guestHand) {
          const fit = canPlayOn(tile, prev.chain);
          if (fit.left || fit.right) {
            const val = tile.a + tile.b;
            if (val > bestScore) {
              bestScore = val;
              bestTile = tile;
              bestSide = fit.left ? 'left' : 'right';
            }
          }
        }
        if (bestTile) {
          return playTileOnState(prev, 'guest', bestTile.id, bestSide);
        }
        if (prev.boneyard.length > 0) {
          const drawn = prev.boneyard[0];
          if (!drawn) return prev;
          return {
            ...prev,
            guestHand: [...prev.guestHand, drawn],
            boneyard: prev.boneyard.slice(1),
          };
        }
        const nextPasses = prev.passes + 1;
        if (nextPasses >= 2) {
          const hp = handPoints(prev.hostHand);
          const gp = handPoints(prev.guestHand);
          return {
            ...prev,
            passes: nextPasses,
            winner: hp < gp ? 'host' : gp < hp ? 'guest' : 'draw',
          };
        }
        return { ...prev, turn: 'host', passes: nextPasses };
      });
    }, 520);
    return () => window.clearTimeout(timer);
  }, [isSolo, state.turn, state.winner, state.guestHand.length]);

  const handleTileClick = (tile: Tile) => {
    if (!isMyTurn) return;
    const fit = canPlayOn(tile, state.chain);
    if (!fit.left && !fit.right) return;
    if (state.chain.length > 0 && fit.left && fit.right && state.chain[0]?.left !== state.chain[state.chain.length - 1]?.right) {
      setPickingSideFor(tile);
      return;
    }
    const side: 'left' | 'right' = fit.left ? 'left' : 'right';
    const next = playTileOnState(state, myRole, tile.id, side);
    setState(next);
    setPickingSideFor(null);
    broadcastState(next);
  };

  const handleChooseSide = (side: 'left' | 'right') => {
    if (!pickingSideFor) return;
    const next = playTileOnState(state, myRole, pickingSideFor.id, side);
    setState(next);
    setPickingSideFor(null);
    broadcastState(next);
  };

  const handleDrawOrPass = () => {
    if (!isMyTurn) return;
    if (state.boneyard.length > 0) {
      const drawn = state.boneyard[0];
      if (!drawn) return;
      const next: DominoState = {
        ...state,
        hostHand: myRole === 'host' ? [...state.hostHand, drawn] : state.hostHand,
        guestHand: myRole === 'guest' ? [...state.guestHand, drawn] : state.guestHand,
        boneyard: state.boneyard.slice(1),
      };
      setState(next);
      broadcastState(next);
    } else {
      const nextPasses = state.passes + 1;
      let winner: DominoState['winner'] = null;
      if (nextPasses >= 2) {
        const hp = handPoints(state.hostHand);
        const gp = handPoints(state.guestHand);
        winner = hp < gp ? 'host' : gp < hp ? 'guest' : 'draw';
      }
      const next: DominoState = {
        ...state,
        turn: myRole === 'host' ? 'guest' : 'host',
        passes: nextPasses,
        winner,
      };
      setState(next);
      broadcastState(next);
    }
  };

  const handleReset = () => {
    const fresh = createInitialState();
    setState(fresh);
    setPickingSideFor(null);
    if (!isSolo) {
      sendReset(userId);
      sendMove({ kind: 'state', state: fresh }, userId);
    }
  };

  const statusText = waitingForOpponent
    ? t('activities.waitingForOpponent')
    : state.winner === 'draw'
      ? t('activities.status.draw')
      : state.winner
        ? (state.winner === myRole ? t('activities.status.youWin') : t('activities.status.youLose'))
        : isMyTurn
          ? t('activities.status.yourTurn')
          : t('activities.status.opponentTurn');

  return (
    <div className="flex flex-col items-center gap-3 py-1 w-full max-w-[600px]">
      {/* Players with avatars */}
      <div className="grid grid-cols-2 gap-2.5 w-full">
        <PlayerAvatarCard
          userId={isSolo ? userId : session?.hostId}
          name={hostName}
          active={!state.winner && state.turn === 'host'}
          subtitle={t('activities.domino.tilesCount', { n: state.hostHand.length })}
        />
        <PlayerAvatarCard
          userId={isSolo ? null : session?.guestId}
          isBot={isSolo}
          name={guestName}
          active={!state.winner && state.turn === 'guest'}
          accentClass="bg-accent-amber/15 border-accent-amber/60"
          subtitle={t('activities.domino.tilesCount', { n: state.guestHand.length })}
        />
      </div>

      {/* Status + actions */}
      <div className="flex items-center justify-between w-full gap-2">
        <span className={`text-sm font-semibold ${state.winner === myRole ? 'text-status-online' : state.winner && state.winner !== 'draw' ? 'text-accent-rose' : 'text-txt-primary'}`}>
          {statusText}
        </span>
        <div className="flex items-center gap-2">
          <span className="text-xs text-txt-tertiary">
            {t('activities.domino.boneyard', { n: state.boneyard.length })}
          </span>
          <button
            type="button"
            onClick={handleReset}
            className="px-2.5 py-1 rounded-lg bg-surface-base hover:bg-interactive-hover border border-white/[0.08] text-xs font-medium text-txt-primary"
          >
            {t('activities.restart')}
          </button>
        </div>
      </div>

      {/* Table chain */}
      <div className="w-full min-h-[120px] p-4 rounded-2xl bg-emerald-950/60 border-2 border-emerald-700/40 flex flex-wrap items-center justify-center gap-1.5 shadow-inner">
        {state.chain.length === 0 ? (
          <span className="text-xs text-emerald-200/70">{t('activities.domino.emptyTable')}</span>
        ) : (
          state.chain.map((pt, i) => (
            <div
              key={`${pt.id}-${i}`}
              className="inline-flex items-center bg-zinc-100 rounded-md border border-zinc-400 shadow-md px-0.5 py-0.5"
            >
              <PipFace value={pt.left} size={22} />
              <div className="w-px h-5 bg-zinc-400 mx-0.5" />
              <PipFace value={pt.right} size={22} />
            </div>
          ))
        )}
      </div>

      {/* Side chooser when tile fits both ends */}
      {pickingSideFor && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-accent-primary/15 border border-accent-primary/40 text-xs">
          <span className="text-txt-primary font-medium">{t('activities.domino.chooseSide')}</span>
          <button
            type="button"
            onClick={() => handleChooseSide('left')}
            className="px-2.5 py-1 rounded-lg bg-accent-primary text-white font-semibold"
          >
            {t('activities.domino.leftEnd', { value: state.chain[0]?.left ?? 0 })}
          </button>
          <button
            type="button"
            onClick={() => handleChooseSide('right')}
            className="px-2.5 py-1 rounded-lg bg-accent-primary text-white font-semibold"
          >
            {t('activities.domino.rightEnd', { value: state.chain[state.chain.length - 1]?.right ?? 0 })}
          </button>
        </div>
      )}

      {/* My hand */}
      <div className="w-full space-y-2">
        <div className="flex items-center justify-between text-xs text-txt-secondary">
          <span>{t('activities.domino.yourHand', { n: myHand.length, opp: oppHandCount })}</span>
          {isMyTurn && !hasPlayable && (
            <button
              type="button"
              onClick={handleDrawOrPass}
              className="px-3 py-1 rounded-lg bg-accent-amber text-zinc-950 font-semibold text-xs hover:opacity-90"
            >
              {state.boneyard.length > 0 ? t('activities.domino.draw') : t('activities.domino.pass')}
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2 p-2.5 rounded-xl bg-surface-base/70 border border-white/[0.06]">
          {myHand.map((tile) => {
            const fit = canPlayOn(tile, state.chain);
            const playable = isMyTurn && (fit.left || fit.right);
            return (
              <button
                key={tile.id}
                type="button"
                disabled={!playable}
                onClick={() => handleTileClick(tile)}
                className={`flex flex-col items-center bg-zinc-100 rounded-lg border-2 p-1 transition-all ${
                  playable
                    ? 'border-accent-primary hover:-translate-y-1.5 shadow-lg cursor-pointer'
                    : 'border-zinc-400/60 opacity-55 cursor-default'
                }`}
              >
                <PipFace value={tile.a} size={24} />
                <div className="h-px w-5 bg-zinc-400 my-0.5" />
                <PipFace value={tile.b} size={24} />
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
