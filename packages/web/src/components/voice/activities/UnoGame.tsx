import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  subscribeActivityMove,
  subscribeActivityReset,
  useActivityGameStore,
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

interface UnoState {
  deck: UnoCard[];
  discard: UnoCard[];
  activeColor: UnoColor;
  hostHand: UnoCard[];
  guestHand: UnoCard[];
  turn: 'host' | 'guest';
  unoCalledBy: 'host' | 'guest' | null;
  winner: 'host' | 'guest' | null;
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

function createInitialUno(): UnoState {
  const deck = buildUnoDeck();
  const hostHand = deck.slice(0, 7);
  const guestHand = deck.slice(7, 14);
  let rest = deck.slice(14);
  let firstIdx = rest.findIndex((c) => c.color !== 'wild');
  if (firstIdx < 0) firstIdx = 0;
  const starter = rest[firstIdx] ?? { id: 'start', color: 'red' as const, value: '5' as const };
  rest = [...rest.slice(0, firstIdx), ...rest.slice(firstIdx + 1)];
  return {
    deck: rest,
    discard: [starter],
    activeColor: starter.color === 'wild' ? 'red' : starter.color,
    hostHand,
    guestHand,
    turn: 'host',
    unoCalledBy: null,
    winner: null,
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

function applyUnoPlay(
  state: UnoState,
  who: 'host' | 'guest',
  cardId: string,
  chosenColor?: UnoColor,
): UnoState {
  const hand = who === 'host' ? state.hostHand : state.guestHand;
  const idx = hand.findIndex((c) => c.id === cardId);
  if (idx < 0) return state;
  const card = hand[idx];
  if (!card) return state;

  const nextHand = [...hand.slice(0, idx), ...hand.slice(idx + 1)];
  let nextDeck = state.deck;
  let nextDiscard = [...state.discard, card];
  let oppHand = who === 'host' ? state.guestHand : state.hostHand;

  const activeColor: UnoColor = card.color === 'wild' ? (chosenColor ?? 'red') : card.color;
  let nextTurn: 'host' | 'guest' = who === 'host' ? 'guest' : 'host';

  if (card.value === '+2') {
    const res = drawFromDeck(nextDeck, nextDiscard, 2);
    oppHand = [...oppHand, ...res.drawn];
    nextDeck = res.deck;
    nextDiscard = res.discard;
    nextTurn = who; // Skip opponent after +2 in 2-player UNO
  } else if (card.value === '+4') {
    const res = drawFromDeck(nextDeck, nextDiscard, 4);
    oppHand = [...oppHand, ...res.drawn];
    nextDeck = res.deck;
    nextDiscard = res.discard;
    nextTurn = who;
  } else if (card.value === 'skip' || card.value === 'reverse') {
    // In 2-player UNO, skip & reverse grant another turn
    nextTurn = who;
  }

  const winner = nextHand.length === 0 ? who : null;
  return {
    deck: nextDeck,
    discard: nextDiscard,
    activeColor,
    hostHand: who === 'host' ? nextHand : oppHand,
    guestHand: who === 'guest' ? nextHand : oppHand,
    turn: nextTurn,
    unoCalledBy: nextHand.length === 1 ? state.unoCalledBy : null,
    winner,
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
  const myRole: 'host' | 'guest' = session?.role === 'guest' ? 'guest' : 'host';
  const waitingForOpponent = session?.role === 'host' && !session.guestId;

  const [state, setState] = useState<UnoState>(() => createInitialUno());
  const [pickingWild, setPickingWild] = useState<UnoCard | null>(null);

  const topCard = state.discard[state.discard.length - 1] ?? FALLBACK_TOP_CARD;
  const myHand = myRole === 'host' ? state.hostHand : state.guestHand;
  const isMyTurn = !state.winner && !waitingForOpponent && state.turn === myRole;

  const hostName = isSolo ? myName : (session?.hostName ?? myName);
  const guestName = isSolo ? t('activities.botLabel') : (session?.guestName ?? t('activities.waitingShort'));

  const broadcastState = useCallback(
    (next: UnoState) => {
      if (!isSolo) sendMove({ kind: 'state', state: next }, userId);
    },
    [isSolo, sendMove, userId],
  );

  useEffect(() => {
    if (!isSolo && session?.role === 'host' && session.guestId) {
      sendMove({ kind: 'state', state }, userId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.guestId]);

  useEffect(() => {
    const unsubMove = subscribeActivityMove((msg) => {
      if (msg.gameId !== 'uno') return;
      if (msg.payload.kind === 'state' && msg.payload.state && typeof msg.payload.state === 'object') {
        setState(msg.payload.state as UnoState);
        setPickingWild(null);
      }
    });
    const unsubReset = subscribeActivityReset((msg) => {
      if (msg.gameId !== 'uno') return;
      setState(createInitialUno());
      setPickingWild(null);
    });
    return () => {
      unsubMove();
      unsubReset();
    };
  }, []);

  // Bot turn in solo mode
  useEffect(() => {
    if (!isSolo || state.winner || state.turn !== 'guest') return;
    const timer = window.setTimeout(() => {
      setState((prev) => {
        if (prev.winner || prev.turn !== 'guest') return prev;
        const top = prev.discard[prev.discard.length - 1];
        if (!top) return prev;
        const playable = prev.guestHand.find((c) => canPlayUnoCard(c, top, prev.activeColor));
        if (playable) {
          // Pick most common color in bot hand for wild
          const counts: Record<UnoColor, number> = { red: 0, yellow: 0, green: 0, blue: 0 };
          for (const c of prev.guestHand) {
            if (c.color !== 'wild') counts[c.color]++;
          }
          const bestColor = COLORS.reduce((best, c) => (counts[c] > counts[best] ? c : best), 'red' as UnoColor);
          return applyUnoPlay(prev, 'guest', playable.id, bestColor);
        }
        const res = drawFromDeck(prev.deck, prev.discard, 1);
        return {
          ...prev,
          deck: res.deck,
          discard: res.discard,
          guestHand: [...prev.guestHand, ...res.drawn],
          turn: 'host',
        };
      });
    }, 620);
    return () => window.clearTimeout(timer);
  }, [isSolo, state.turn, state.winner, state.guestHand.length, state.discard.length]);

  const handlePlayCard = (card: UnoCard) => {
    if (!isMyTurn || !canPlayUnoCard(card, topCard, state.activeColor)) return;
    if (card.color === 'wild') {
      setPickingWild(card);
      return;
    }
    const next = applyUnoPlay(state, myRole, card.id);
    setState(next);
    broadcastState(next);
  };

  const handlePickWildColor = (color: UnoColor) => {
    if (!pickingWild) return;
    const next = applyUnoPlay(state, myRole, pickingWild.id, color);
    setState(next);
    setPickingWild(null);
    broadcastState(next);
  };

  const handleDrawCard = () => {
    if (!isMyTurn) return;
    const res = drawFromDeck(state.deck, state.discard, 1);
    const next: UnoState = {
      ...state,
      deck: res.deck,
      discard: res.discard,
      hostHand: myRole === 'host' ? [...state.hostHand, ...res.drawn] : state.hostHand,
      guestHand: myRole === 'guest' ? [...state.guestHand, ...res.drawn] : state.guestHand,
      turn: myRole === 'host' ? 'guest' : 'host',
    };
    setState(next);
    broadcastState(next);
  };

  const handleCallUno = () => {
    const next: UnoState = { ...state, unoCalledBy: myRole };
    setState(next);
    broadcastState(next);
  };

  const handleReset = () => {
    const fresh = createInitialUno();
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

  const statusText = waitingForOpponent
    ? t('activities.waitingForOpponent')
    : state.winner
      ? (state.winner === myRole ? t('activities.status.youWin') : t('activities.status.youLose'))
      : isMyTurn
        ? t('activities.status.yourTurn')
        : t('activities.status.opponentTurn');

  return (
    <div className="flex flex-col items-center gap-3 py-1 w-full max-w-[600px]">
      <div className="grid grid-cols-2 gap-2.5 w-full">
        <PlayerAvatarCard
          userId={isSolo ? userId : session?.hostId}
          name={hostName}
          active={!state.winner && state.turn === 'host'}
          subtitle={t('activities.uno.cardsCount', { n: state.hostHand.length })}
          trailing={
            state.unoCalledBy === 'host' ? (
              <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-black">
                {/* i18n-check: allow-literal UNO brand callout */}
                UNO!
              </span>
            ) : undefined
          }
        />
        <PlayerAvatarCard
          userId={isSolo ? null : session?.guestId}
          isBot={isSolo}
          name={guestName}
          active={!state.winner && state.turn === 'guest'}
          accentClass="bg-accent-amber/15 border-accent-amber/60"
          subtitle={t('activities.uno.cardsCount', { n: state.guestHand.length })}
          trailing={
            state.unoCalledBy === 'guest' ? (
              <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-black">
                {/* i18n-check: allow-literal UNO brand callout */}
                UNO!
              </span>
            ) : undefined
          }
        />
      </div>

      <div className="flex items-center justify-between w-full gap-2">
        <span className={`text-sm font-semibold ${state.winner === myRole ? 'text-status-online' : state.winner ? 'text-accent-rose' : 'text-txt-primary'}`}>
          {statusText}
        </span>
        <div className="flex items-center gap-1.5">
          {myHand.length <= 2 && myHand.length > 0 && state.unoCalledBy !== myRole && (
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
            onClick={handleReset}
            className="px-2.5 py-1 rounded-lg bg-surface-base hover:bg-interactive-hover border border-white/[0.08] text-xs font-medium text-txt-primary"
          >
            {t('activities.restart')}
          </button>
        </div>
      </div>

      {/* Center table: Draw pile + Top discard + Active color */}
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

      {/* Wild color picker */}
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
