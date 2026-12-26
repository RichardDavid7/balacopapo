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

type UnoColor = 'red' | 'yellow' | 'green' | 'blue';
type UnoCardColor = UnoColor | 'wild';
type UnoValue = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | 'skip' | 'reverse' | '+2' | 'wild' | '+4';

interface UnoCard {
  id: string;
  color: UnoCardColor;
  value: UnoValue;
}

interface UnoPlayer {
  id: string;
  name: string;
  isBot?: boolean;
  team: 'A' | 'B';
  hand: UnoCard[];
}

interface UnoState {
  deck: UnoCard[];
  discard: UnoCard[];
  activeColor: UnoColor;
  players: UnoPlayer[];
  turnIndex: number;
  direction: 1 | -1;
  teamsMode: boolean;
  unoCalledBy: string | null;
  winnerId: string | null;
}

const COLORS: readonly UnoColor[] = ['red', 'yellow', 'green', 'blue'];
const FALLBACK_TOP_CARD: UnoCard = { id: 'top', color: 'red', value: '0' };

const COLOR_STYLES: Record<UnoCardColor, { bg: string; border: string; label: string }> = {
  red: { bg: 'bg-rose-600', border: 'border-rose-300', label: '🔴' },
  yellow: { bg: 'bg-amber-400 text-zinc-950', border: 'border-amber-200', label: '🟡' },
  green: { bg: 'bg-emerald-600', border: 'border-emerald-300', label: '🟢' },
  blue: { bg: 'bg-sky-600', border: 'border-sky-300', label: '🔵' },
  wild: { bg: 'bg-zinc-900', border: 'border-purple-400', label: '🌈' },
};

function cardSymbol(v: UnoValue): string {
  switch (v) {
    case 'skip': return '⊘';
    case 'reverse': return '⇄';
    case 'wild': return '🌈';
    default: return v;
  }
}

function buildUnoDeck(): UnoCard[] {
  const deck: UnoCard[] = [];
  let seq = 0;
  for (const color of COLORS) {
    const values: UnoValue[] = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'skip', 'reverse', '+2'];
    for (const value of values) {
      deck.push({ id: `c${seq++}`, color, value });
      if (value !== '0') deck.push({ id: `c${seq++}`, color, value });
    }
  }
  for (let i = 0; i < 4; i++) {
    deck.push({ id: `w${seq++}`, color: 'wild', value: 'wild' });
    deck.push({ id: `w4${seq++}`, color: 'wild', value: '+4' });
  }
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const a = deck[i];
    const b = deck[j];
    if (a && b) {
      deck[i] = b;
      deck[j] = a;
    }
  }
  return deck;
}

function createInitialUno(roster: SessionPlayer[], isSolo: boolean, botLabel: string, teamsMode: boolean): UnoState {
  const deck = buildUnoDeck();
  const baseList: Array<{ id: string; name: string; isBot?: boolean }> = isSolo
    ? [
        { id: roster[0]?.userId ?? 'local', name: roster[0]?.userName ?? 'Player' },
        { id: 'bot-1', name: `${botLabel} 1`, isBot: true },
        { id: 'bot-2', name: `${botLabel} 2`, isBot: true },
      ]
    : roster.slice(0, 6).map((p) => ({ id: p.userId, name: p.userName }));

  const players: UnoPlayer[] = baseList.map((p, idx) => ({
    ...p,
    team: idx % 2 === 0 ? 'A' : 'B',
    hand: deck.slice(idx * 7, (idx + 1) * 7),
  }));

  let rest = deck.slice(players.length * 7);
  let firstIdx = rest.findIndex((c) => c.color !== 'wild');
  if (firstIdx < 0) firstIdx = 0;
  const starter = rest[firstIdx] ?? { id: 'start', color: 'red' as const, value: '5' as const };
  rest = [...rest.slice(0, firstIdx), ...rest.slice(firstIdx + 1)];

  return {
    deck: rest,
    discard: [starter],
    activeColor: starter.color === 'wild' ? 'red' : starter.color,
    players,
    turnIndex: 0,
    direction: 1,
    teamsMode: teamsMode && players.length >= 4 && players.length % 2 === 0,
    unoCalledBy: null,
    winnerId: null,
  };
}

function canPlayUnoCard(card: UnoCard, top: UnoCard, activeColor: UnoColor): boolean {
  if (card.color === 'wild') return true;
  return card.color === activeColor || card.value === top.value;
}

function drawFromDeck(deck: UnoCard[], discard: UnoCard[], count: number): { drawn: UnoCard[]; deck: UnoCard[]; discard: UnoCard[] } {
  let curDeck = [...deck];
  let curDiscard = [...discard];
  const drawn: UnoCard[] = [];
  for (let i = 0; i < count; i++) {
    if (curDeck.length === 0 && curDiscard.length > 1) {
      const top = curDiscard[curDiscard.length - 1];
      const recycled = curDiscard.slice(0, -1);
      for (let k = recycled.length - 1; k > 0; k--) {
        const j = Math.floor(Math.random() * (k + 1));
        const a = recycled[k];
        const b = recycled[j];
        if (a && b) {
          recycled[k] = b;
          recycled[j] = a;
        }
      }
      curDeck = recycled;
      curDiscard = top ? [top] : [];
    }
    const next = curDeck.shift();
    if (next) drawn.push(next);
  }
  return { drawn, deck: curDeck, discard: curDiscard };
}

function stepIndex(cur: number, delta: number, len: number): number {
  return ((cur + delta) % len + len) % len;
}

function applyUnoPlay(
  state: UnoState,
  playerIdx: number,
  cardId: string,
  chosenColor?: UnoColor,
): UnoState {
  const player = state.players[playerIdx];
  if (!player) return state;
  const idx = player.hand.findIndex((c) => c.id === cardId);
  if (idx < 0) return state;
  const card = player.hand[idx];
  if (!card) return state;

  const n = state.players.length;
  const nextHand = [...player.hand.slice(0, idx), ...player.hand.slice(idx + 1)];
  let nextDeck = state.deck;
  let nextDiscard = [...state.discard, card];
  let nextDirection: 1 | -1 = state.direction;
  let nextPlayers = state.players.map((p, i) => (i === playerIdx ? { ...p, hand: nextHand } : p));

  const activeColor: UnoColor = card.color === 'wild' ? (chosenColor ?? 'red') : card.color;
  let step = 1;

  if (card.value === 'reverse') {
    if (n === 2) {
      step = 2; // In 2P, reverse acts like skip
    } else {
      nextDirection = (state.direction === 1 ? -1 : 1);
    }
  } else if (card.value === 'skip') {
    step = 2;
  } else if (card.value === '+2' || card.value === '+4') {
    const victimIdx = stepIndex(playerIdx, nextDirection, n);
    const res = drawFromDeck(nextDeck, nextDiscard, card.value === '+4' ? 4 : 2);
    nextDeck = res.deck;
    nextDiscard = res.discard;
    nextPlayers = nextPlayers.map((p, i) =>
      i === victimIdx ? { ...p, hand: [...p.hand, ...res.drawn] } : p,
    );
    step = 2;
  }

  const nextTurnIndex = stepIndex(playerIdx, nextDirection * step, n);
  const winnerId =
    nextHand.length === 0
      ? (state.teamsMode ? `team:${player.team}` : player.id)
      : null;

  return {
    ...state,
    deck: nextDeck,
    discard: nextDiscard,
    activeColor,
    players: nextPlayers,
    turnIndex: nextTurnIndex,
    direction: nextDirection,
    // Automatically flag UNO! when a player drops to 1 card so it's never frustrating
    unoCalledBy: nextHand.length === 1 ? player.id : (state.unoCalledBy === player.id ? null : state.unoCalledBy),
    winnerId,
  };
}

function UnoCardView({
  card,
  playable = false,
  size = 'md',
  onClick,
}: {
  card: UnoCard;
  playable?: boolean;
  size?: 'md' | 'lg';
  onClick?: () => void;
}) {
  const style = COLOR_STYLES[card.color];
  const dims = size === 'lg' ? 'w-20 h-28 text-2xl' : 'w-14 h-20 text-lg';
  return (
    <button
      type="button"
      disabled={!onClick || !playable}
      onClick={onClick}
      className={`relative ${dims} rounded-xl ${style.bg} border-2 ${style.border} text-white font-black flex items-center justify-center shadow-lg transition-all select-none ${
        onClick
          ? playable
            ? 'hover:-translate-y-2 hover:shadow-xl cursor-pointer ring-2 ring-white/40'
            : 'opacity-50 cursor-default'
          : ''
      }`}
    >
      <span className="absolute top-1 left-1.5 text-[10px] font-bold leading-none opacity-90">
        {cardSymbol(card.value)}
      </span>
      <span className="w-[78%] h-[68%] rounded-full bg-white/15 flex items-center justify-center -rotate-12">
        <span className="rotate-12 drop-shadow">{cardSymbol(card.value)}</span>
      </span>
      <span className="absolute bottom-1 right-1.5 text-[10px] font-bold leading-none opacity-90">
        {cardSymbol(card.value)}
      </span>
    </button>
  );
}

export function UnoGame() {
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
  const [state, setState] = useState<UnoState>(() =>
    createInitialUno(roster, isSolo, t('activities.botLabel'), false),
  );
  const [pickingWild, setPickingWild] = useState<UnoCard | null>(null);

  const topCard = state.discard[state.discard.length - 1] ?? FALLBACK_TOP_CARD;
  const myIndex = state.players.findIndex((p) => p.id === userId);
  const myPlayer = myIndex >= 0 ? state.players[myIndex] : null;
  const myHand = useMemo(() => myPlayer?.hand ?? [], [myPlayer?.hand]);
  const isMyTurn = !state.winnerId && !waitingForOpponent && myIndex >= 0 && state.turnIndex === myIndex;

  const broadcastState = useCallback(
    (next: UnoState) => {
      if (!isSolo) sendMove({ kind: 'state', state: next }, userId);
    },
    [isSolo, sendMove, userId],
  );

  // Host deals fresh hands if new players join before any card is played, or syncs current state
  useEffect(() => {
    if (!isSolo && session?.role === 'host' && roster.length >= 2) {
      if (state.discard.length <= 1 && state.players.length !== Math.min(6, roster.length)) {
        const fresh = createInitialUno(roster, false, t('activities.botLabel'), teamsMode);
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
      if (msg.gameId !== 'uno') return;
      if (msg.payload.kind === 'state' && msg.payload.state && typeof msg.payload.state === 'object') {
        const incoming = msg.payload.state as UnoState;
        if (Array.isArray(incoming.players)) {
          setState(incoming);
          setTeamsMode(Boolean(incoming.teamsMode));
          setPickingWild(null);
        }
      }
    });
    const unsubReset = subscribeActivityReset((msg) => {
      if (msg.gameId !== 'uno') return;
      setPickingWild(null);
    });
    return () => {
      unsubMove();
      unsubReset();
    };
  }, []);

  // Bot turns in solo mode (supports 2+ bots!)
  useEffect(() => {
    const active = state.players[state.turnIndex];
    if (!isSolo || state.winnerId || !active?.isBot) return;
    const timer = window.setTimeout(() => {
      setState((prev) => {
        const bot = prev.players[prev.turnIndex];
        if (prev.winnerId || !bot?.isBot) return prev;
        const top = prev.discard[prev.discard.length - 1];
        if (!top) return prev;
        const playable = bot.hand.find((c) => canPlayUnoCard(c, top, prev.activeColor));
        if (playable) {
          const counts: Record<UnoColor, number> = { red: 0, yellow: 0, green: 0, blue: 0 };
          for (const c of bot.hand) {
            if (c.color !== 'wild') counts[c.color]++;
          }
          const bestColor = COLORS.reduce((best, c) => (counts[c] > counts[best] ? c : best), 'red' as UnoColor);
          return applyUnoPlay(prev, prev.turnIndex, playable.id, bestColor);
        }
        const res = drawFromDeck(prev.deck, prev.discard, 1);
        const nextPlayers = prev.players.map((p, i) =>
          i === prev.turnIndex ? { ...p, hand: [...p.hand, ...res.drawn] } : p,
        );
        return {
          ...prev,
          deck: res.deck,
          discard: res.discard,
          players: nextPlayers,
          turnIndex: stepIndex(prev.turnIndex, prev.direction, prev.players.length),
        };
      });
    }, 620);
    return () => window.clearTimeout(timer);
  }, [isSolo, state.discard.length, state.players, state.turnIndex, state.winnerId]);

  const handlePlayCard = (card: UnoCard) => {
    if (!isMyTurn || myIndex < 0 || !canPlayUnoCard(card, topCard, state.activeColor)) return;
    if (card.color === 'wild') {
      setPickingWild(card);
      return;
    }
    const next = applyUnoPlay(state, myIndex, card.id);
    setState(next);
    broadcastState(next);
  };

  const handlePickWildColor = (color: UnoColor) => {
    if (!pickingWild || myIndex < 0) return;
    const next = applyUnoPlay(state, myIndex, pickingWild.id, color);
    setState(next);
    setPickingWild(null);
    broadcastState(next);
  };

  const handleDrawCard = () => {
    if (!isMyTurn || myIndex < 0) return;
    const res = drawFromDeck(state.deck, state.discard, 1);
    const nextPlayers = state.players.map((p, i) =>
      i === myIndex ? { ...p, hand: [...p.hand, ...res.drawn] } : p,
    );
    const next: UnoState = {
      ...state,
      deck: res.deck,
      discard: res.discard,
      players: nextPlayers,
      turnIndex: stepIndex(myIndex, state.direction, state.players.length),
    };
    setState(next);
    broadcastState(next);
  };

  const handleCallUno = () => {
    const next: UnoState = { ...state, unoCalledBy: userId };
    setState(next);
    broadcastState(next);
  };

  const handleReset = (nextTeams = teamsMode) => {
    setTeamsMode(nextTeams);
    const fresh = createInitialUno(roster, isSolo, t('activities.botLabel'), nextTeams);
    setState(fresh);
    setPickingWild(null);
    if (!isSolo) {
      sendReset(userId);
      sendMove({ kind: 'state', state: fresh }, userId);
    }
  };

  const playableIds = useMemo(() => {
    const s = new Set<string>();
    if (!isMyTurn) return s;
    for (const c of myHand) {
      if (canPlayUnoCard(c, topCard, state.activeColor)) s.add(c.id);
    }
    return s;
  }, [isMyTurn, myHand, state.activeColor, topCard]);

  const iWon =
    state.winnerId === userId ||
    (state.teamsMode && myPlayer && state.winnerId === `team:${myPlayer.team}`);

  const canUseTeams = !isSolo && roster.length >= 4 && roster.length % 2 === 0;

  const statusText = waitingForOpponent
    ? t('activities.waitingForOpponent')
    : state.winnerId
      ? (iWon ? t('activities.status.youWin') : t('activities.status.youLose'))
      : isMyTurn
        ? t('activities.status.yourTurn')
        : t('activities.status.opponentTurn');

  return (
    <div className="flex flex-col items-center gap-3 py-1 w-full max-w-[840px]">
      {/* All players in the circle (2-6) with avatars + UNO badge */}
      <div className={`grid gap-2 w-full ${state.players.length >= 3 ? 'grid-cols-2 desktop:grid-cols-3' : 'grid-cols-2'}`}>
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
            subtitle={t('activities.uno.cardsCount', { n: p.hand.length })}
            trailing={
              state.unoCalledBy === p.id ? (
                <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-black">
                  {/* i18n-check: allow-literal UNO callout */}
                  UNO!
                </span>
              ) : undefined
            }
          />
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between w-full gap-2">
        <div className="flex items-center gap-2">
          <span className={`text-sm font-semibold ${iWon ? 'text-status-online' : state.winnerId ? 'text-accent-rose' : 'text-txt-primary'}`}>
            {statusText}
          </span>
          <span className="text-xs text-txt-tertiary" aria-hidden="true">
            {state.direction === 1 ? '↻' : '↺'}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          {canUseTeams && (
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
          {myHand.length <= 2 && myHand.length > 0 && state.unoCalledBy !== userId && (
            <button
              type="button"
              onClick={handleCallUno}
              className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-black animate-pulse"
            >
              {/* i18n-check: allow-literal UNO callout */}
              UNO!
            </button>
          )}
          <button
            type="button"
            onClick={() => handleReset(teamsMode)}
            className="px-2.5 py-1 rounded-lg bg-surface-base hover:bg-interactive-hover border border-white/[0.08] text-xs font-medium text-txt-primary"
          >
            {t('activities.restart')}
          </button>
        </div>
      </div>

      {/* Center table */}
      <div className="flex items-center justify-center gap-6 py-4 px-6 rounded-2xl bg-surface-base/75 border border-white/[0.08] w-full">
        <button
          type="button"
          disabled={!isMyTurn}
          onClick={handleDrawCard}
          className={`w-20 h-28 rounded-xl bg-zinc-900 border-2 border-white/20 flex flex-col items-center justify-center gap-1 shadow-lg transition-transform ${
            isMyTurn ? 'hover:-translate-y-1 cursor-pointer hover:border-accent-primary' : 'opacity-60 cursor-default'
          }`}
        >
          <span className="text-xs font-black text-rose-500 tracking-wider">
            {/* i18n-check: allow-literal UNO card back */}
            UNO
          </span>
          <span className="text-[10px] text-txt-tertiary">{t('activities.uno.drawCard')}</span>
        </button>

        <div className="flex flex-col items-center gap-2">
          <UnoCardView card={topCard} size="lg" />
          <div className="flex items-center gap-1.5 text-[11px] text-txt-secondary">
            <span aria-hidden="true">{COLOR_STYLES[state.activeColor].label}</span>
            <span>{t(`activities.uno.colors.${state.activeColor}`)}</span>
          </div>
        </div>
      </div>

      {pickingWild && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-surface-base border border-accent-primary/50">
          <span className="text-xs font-medium text-txt-primary">{t('activities.uno.pickColor')}</span>
          {COLORS.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => handlePickWildColor(c)}
              className={`w-7 h-7 rounded-full ${COLOR_STYLES[c].bg} border-2 border-white/60 hover:scale-110 transition-transform`}
              aria-label={t(`activities.uno.colors.${c}`)}
            />
          ))}
        </div>
      )}

      {/* Player hand */}
      <div className="w-full flex flex-wrap items-center justify-center gap-1.5 p-2.5 rounded-xl bg-surface-base/60 border border-white/[0.06]">
        {myHand.map((card) => (
          <UnoCardView
            key={card.id}
            card={card}
            playable={playableIds.has(card.id)}
            onClick={() => handlePlayCard(card)}
          />
        ))}
      </div>
    </div>
  );
}
