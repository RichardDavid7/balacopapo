import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  subscribeActivityMove,
  subscribeActivityReset,
  useActivityGameStore,
  type SessionPlayer,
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

interface DominoPlayer {
  id: string;
  name: string;
  isBot?: boolean;
  team: 'A' | 'B';
  hand: Tile[];
}

interface DominoState {
  chain: PlacedTile[];
  players: DominoPlayer[];
  boneyard: Tile[];
  turnIndex: number;
  passes: number;
  teamsMode: boolean;
  winnerId: string | null; // playerId, 'team:A', 'team:B', or 'draw'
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

function createInitialState(roster: SessionPlayer[], isSolo: boolean, botLabel: string, teamsMode: boolean): DominoState {
  const deck = createShuffledDeck();
  const baseList: Array<{ id: string; name: string; isBot?: boolean }> = isSolo
    ? [
        { id: roster[0]?.userId ?? 'local', name: roster[0]?.userName ?? 'Player' },
        { id: 'bot-1', name: botLabel, isBot: true },
      ]
    : roster.slice(0, 4).map((p) => ({ id: p.userId, name: p.userName }));

  const players: DominoPlayer[] = baseList.map((p, idx) => ({
    ...p,
    team: idx % 2 === 0 ? 'A' : 'B',
    hand: deck.slice(idx * 7, (idx + 1) * 7),
  }));

  return {
    chain: [],
    players,
    boneyard: deck.slice(players.length * 7),
    turnIndex: 0,
    passes: 0,
    teamsMode: teamsMode && players.length === 4,
    winnerId: null,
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

function resolveLockedWinner(players: DominoPlayer[], teamsMode: boolean): string {
  if (teamsMode && players.length === 4) {
    const teamA = players.filter((p) => p.team === 'A').reduce((s, p) => s + handPoints(p.hand), 0);
    const teamB = players.filter((p) => p.team === 'B').reduce((s, p) => s + handPoints(p.hand), 0);
    if (teamA < teamB) return 'team:A';
    if (teamB < teamA) return 'team:B';
    return 'draw';
  }
  let best = players[0];
  let bestPts = best ? handPoints(best.hand) : Infinity;
  let tied = false;
  for (let i = 1; i < players.length; i++) {
    const p = players[i];
    if (!p) continue;
    const pts = handPoints(p.hand);
    if (pts < bestPts) {
      bestPts = pts;
      best = p;
      tied = false;
    } else if (pts === bestPts) {
      tied = true;
    }
  }
  return tied || !best ? 'draw' : best.id;
}

function playTileOnState(
  state: DominoState,
  playerIdx: number,
  tileId: string,
  side: 'left' | 'right',
): DominoState {
  const player = state.players[playerIdx];
  if (!player) return state;
  const idx = player.hand.findIndex((t) => t.id === tileId);
  if (idx < 0) return state;
  const tile = player.hand[idx];
  if (!tile) return state;

  const nextHand = [...player.hand.slice(0, idx), ...player.hand.slice(idx + 1)];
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

  const nextPlayers = state.players.map((p, i) => (i === playerIdx ? { ...p, hand: nextHand } : p));
  const winnerId =
    nextHand.length === 0
      ? (state.teamsMode ? `team:${player.team}` : player.id)
      : null;

  return {
    ...state,
    chain: nextChain,
    players: nextPlayers,
    turnIndex: (playerIdx + 1) % nextPlayers.length,
    passes: 0,
    winnerId,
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
  const roster = useMemo<SessionPlayer[]>(
    () => (session?.players?.length ? session.players : [{ userId, userName: myName }]),
    [myName, session?.players, userId],
  );
  const waitingForOpponent = !isSolo && roster.length < 2;

  const [teamsMode, setTeamsMode] = useState(false);
  const [state, setState] = useState<DominoState>(() =>
    createInitialState(roster, isSolo, t('activities.botLabel'), false),
  );
  const [pickingSideFor, setPickingSideFor] = useState<Tile | null>(null);

  const myIndex = state.players.findIndex((p) => p.id === userId);
  const myPlayer = myIndex >= 0 ? state.players[myIndex] : null;
  const myHand = useMemo(() => myPlayer?.hand ?? [], [myPlayer?.hand]);
  const isMyTurn = !state.winnerId && !waitingForOpponent && myIndex >= 0 && state.turnIndex === myIndex;

  const hasPlayable = useMemo(
    () =>
      myHand.some((tile) => {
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

  // Host deals fresh hands automatically when roster changes before first move
  useEffect(() => {
    if (!isSolo && session?.role === 'host' && roster.length >= 2) {
      if (state.chain.length === 0 && state.players.length !== Math.min(4, roster.length)) {
        const fresh = createInitialState(roster, false, t('activities.botLabel'), teamsMode);
        setState(fresh);
        sendMove({ kind: 'state', state: fresh }, userId);
      } else {
        sendMove({ kind: 'state', state }, userId);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roster.length]);

  useEffect(() => {
    const unsubMove = subscribeActivityMove((msg) => {
      if (msg.gameId !== 'domino') return;
      if (msg.payload.kind === 'state' && msg.payload.state && typeof msg.payload.state === 'object') {
        const incoming = msg.payload.state as DominoState;
        if (Array.isArray(incoming.players)) {
          setState(incoming);
          setTeamsMode(Boolean(incoming.teamsMode));
          setPickingSideFor(null);
        }
      }
    });
    const unsubReset = subscribeActivityReset((msg) => {
      if (msg.gameId !== 'domino') return;
      setPickingSideFor(null);
    });
    return () => {
      unsubMove();
      unsubReset();
    };
  }, []);

  // Solo Bot AI
  useEffect(() => {
    const active = state.players[state.turnIndex];
    if (!isSolo || state.winnerId || !active?.isBot) return;
    const timer = window.setTimeout(() => {
      setState((prev) => {
        const bot = prev.players[prev.turnIndex];
        if (prev.winnerId || !bot?.isBot) return prev;
        let bestTile: Tile | null = null;
        let bestSide: 'left' | 'right' = 'left';
        let bestScore = -1;
        for (const tile of bot.hand) {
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
          return playTileOnState(prev, prev.turnIndex, bestTile.id, bestSide);
        }
        if (prev.boneyard.length > 0) {
          const drawn = prev.boneyard[0];
          if (!drawn) return prev;
          const nextPlayers = prev.players.map((p, i) =>
            i === prev.turnIndex ? { ...p, hand: [...p.hand, drawn] } : p,
          );
          return { ...prev, players: nextPlayers, boneyard: prev.boneyard.slice(1) };
        }
        const nextPasses = prev.passes + 1;
        if (nextPasses >= prev.players.length) {
          return { ...prev, passes: nextPasses, winnerId: resolveLockedWinner(prev.players, prev.teamsMode) };
        }
        return { ...prev, turnIndex: (prev.turnIndex + 1) % prev.players.length, passes: nextPasses };
      });
    }, 520);
    return () => window.clearTimeout(timer);
  }, [isSolo, state.players, state.turnIndex, state.winnerId]);

  const handleTileClick = (tile: Tile) => {
    if (!isMyTurn || myIndex < 0) return;
    const fit = canPlayOn(tile, state.chain);
    if (!fit.left && !fit.right) return;
    if (
      state.chain.length > 0 &&
      fit.left &&
      fit.right &&
      state.chain[0]?.left !== state.chain[state.chain.length - 1]?.right
    ) {
      setPickingSideFor(tile);
      return;
    }
    const side: 'left' | 'right' = fit.left ? 'left' : 'right';
    const next = playTileOnState(state, myIndex, tile.id, side);
    setState(next);
    setPickingSideFor(null);
    broadcastState(next);
  };

  const handleChooseSide = (side: 'left' | 'right') => {
    if (!pickingSideFor || myIndex < 0) return;
    const next = playTileOnState(state, myIndex, pickingSideFor.id, side);
    setState(next);
    setPickingSideFor(null);
    broadcastState(next);
  };

  const handleDrawOrPass = () => {
    if (!isMyTurn || myIndex < 0) return;
    if (state.boneyard.length > 0) {
      const drawn = state.boneyard[0];
      if (!drawn) return;
      const nextPlayers = state.players.map((p, i) =>
        i === myIndex ? { ...p, hand: [...p.hand, drawn] } : p,
      );
      const next: DominoState = { ...state, players: nextPlayers, boneyard: state.boneyard.slice(1) };
      setState(next);
      broadcastState(next);
    } else {
      const nextPasses = state.passes + 1;
      const winnerId =
        nextPasses >= state.players.length ? resolveLockedWinner(state.players, state.teamsMode) : null;
      const next: DominoState = {
        ...state,
        turnIndex: (myIndex + 1) % state.players.length,
        passes: nextPasses,
        winnerId,
      };
      setState(next);
      broadcastState(next);
    }
  };

  const handleReset = (nextTeams = teamsMode) => {
    setTeamsMode(nextTeams);
    const fresh = createInitialState(roster, isSolo, t('activities.botLabel'), nextTeams);
    setState(fresh);
    setPickingSideFor(null);
    if (!isSolo) {
      sendReset(userId);
      sendMove({ kind: 'state', state: fresh }, userId);
    }
  };

  const iWon =
    state.winnerId === userId ||
    (state.teamsMode && myPlayer && state.winnerId === `team:${myPlayer.team}`);

  const statusText = waitingForOpponent
    ? t('activities.waitingForOpponent')
    : state.winnerId === 'draw'
      ? t('activities.status.draw')
      : state.winnerId
        ? (iWon ? t('activities.status.youWin') : t('activities.status.youLose'))
        : isMyTurn
          ? t('activities.status.yourTurn')
          : t('activities.status.opponentTurn');

  return (
    <div className="flex flex-col items-center gap-3 py-1 w-full max-w-[840px]">
      {/* All players in room (2-4) with avatars + team badge when 4P teams */}
      <div className={`grid gap-2 w-full ${state.players.length > 2 ? 'grid-cols-2 desktop:grid-cols-4' : 'grid-cols-2'}`}>
        {state.players.map((p, idx) => (
          <PlayerAvatarCard
            key={p.id}
            userId={p.isBot ? null : p.id}
            isBot={p.isBot}
            name={p.name}
            active={!state.winnerId && state.turnIndex === idx}
            accentClass={
              state.teamsMode
                ? (p.team === 'A' ? 'bg-accent-primary/15 border-accent-primary/60' : 'bg-accent-amber/15 border-accent-amber/60')
                : 'bg-accent-primary/15 border-accent-primary/60'
            }
            roleBadge={
              state.teamsMode ? (
                <span
                  className={`w-4 h-4 rounded-full text-[9px] font-black flex items-center justify-center ring-2 ring-surface-channel ${
                    p.team === 'A' ? 'bg-accent-primary text-white' : 'bg-accent-amber text-zinc-950'
                  }`}
                >
                  {p.team}
                </span>
              ) : undefined
            }
            subtitle={t('activities.domino.tilesCount', { n: p.hand.length })}
          />
        ))}
      </div>

      {/* Status + Teams toggle (when 4P) + Restart */}
      <div className="flex flex-wrap items-center justify-between w-full gap-2">
        <span className={`text-sm font-semibold ${iWon ? 'text-status-online' : state.winnerId && state.winnerId !== 'draw' ? 'text-accent-rose' : 'text-txt-primary'}`}>
          {statusText}
        </span>
        <div className="flex items-center gap-2">
          {!isSolo && roster.length === 4 && (
            <button
              type="button"
              onClick={() => handleReset(!teamsMode)}
              className={`px-2.5 py-1 rounded-lg border text-xs font-semibold transition-colors ${
                teamsMode
                  ? 'bg-accent-primary/20 border-accent-primary text-accent-primary'
                  : 'bg-surface-base border-white/[0.08] text-txt-secondary hover:text-txt-primary'
              }`}
            >
              {teamsMode ? t('activities.modeTeams') : t('activities.modeFreeForAll')}
            </button>
          )}
          <span className="text-xs text-txt-tertiary">
            {t('activities.domino.boneyard', { n: state.boneyard.length })}
          </span>
          <button
            type="button"
            onClick={() => handleReset(teamsMode)}
            className="px-2.5 py-1 rounded-lg bg-surface-base hover:bg-interactive-hover border border-white/[0.08] text-xs font-medium text-txt-primary"
          >
            {t('activities.restart')}
          </button>
        </div>
      </div>

      {/* Table chain */}
      <div className="w-full min-h-[160px] p-4 rounded-2xl bg-emerald-950/60 border-2 border-emerald-700/40 flex flex-wrap items-center justify-center gap-1.5 shadow-inner">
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
          <span>{t('activities.domino.tilesCount', { n: myHand.length })}</span>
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
