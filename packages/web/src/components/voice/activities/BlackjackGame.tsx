import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  subscribeActivityMove,
  useActivityGameStore,
} from '../../../stores/activityGameStore';
import { useAuthStore } from '../../../stores/authStore';
import { PlayerAvatarCard } from './PlayerAvatarBadge';

type Suit = '♠' | '♥' | '♦' | '♣';
type Rank = 'A' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '10' | 'J' | 'Q' | 'K';

interface PlayingCard {
  suit: Suit;
  rank: Rank;
  hidden?: boolean;
}

interface SeatSnapshot {
  userId: string;
  name: string;
  chips: number;
  bet: number;
  hand: PlayingCard[];
  outcome: 'playing' | 'blackjack' | 'win' | 'lose' | 'push' | 'bust' | 'betting';
}

const SUITS: readonly Suit[] = ['♠', '♥', '♦', '♣'];
const RANKS: readonly Rank[] = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const BET_CHIPS = [10, 25, 50, 100] as const;

function createShoe(): PlayingCard[] {
  const deck: PlayingCard[] = [];
  // 2-deck shoe for authentic casino feel
  for (let d = 0; d < 2; d++) {
    for (const suit of SUITS) {
      for (const rank of RANKS) {
        deck.push({ suit, rank });
      }
    }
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

function handValue(hand: readonly PlayingCard[]): number {
  let total = 0;
  let aces = 0;
  for (const c of hand) {
    if (c.hidden) continue;
    if (c.rank === 'A') {
      total += 11;
      aces++;
    } else if (c.rank === 'K' || c.rank === 'Q' || c.rank === 'J') {
      total += 10;
    } else {
      total += Number(c.rank);
    }
  }
  while (total > 21 && aces > 0) {
    total -= 10;
    aces--;
  }
  return total;
}

function CardView({ card }: { card: PlayingCard }) {
  if (card.hidden) {
    return (
      <div className="w-16 h-24 rounded-xl bg-gradient-to-br from-indigo-900 to-slate-900 border-2 border-indigo-400/50 shadow-lg flex items-center justify-center select-none">
        <span className="text-xl text-indigo-300/70" aria-hidden="true">❖</span>
      </div>
    );
  }
  const isRed = card.suit === '♥' || card.suit === '♦';
  return (
    <div
      className={`w-16 h-24 rounded-xl bg-zinc-50 border-2 border-zinc-300 shadow-lg flex flex-col justify-between p-1.5 select-none ${
        isRed ? 'text-rose-600' : 'text-zinc-900'
      }`}
    >
      <div className="text-xs font-black leading-none flex items-center justify-between">
        <span>{card.rank}</span>
        <span>{card.suit}</span>
      </div>
      <div className="text-2xl leading-none text-center" aria-hidden="true">
        {card.suit}
      </div>
      <div className="text-xs font-black leading-none flex items-center justify-between rotate-180">
        <span>{card.rank}</span>
        <span>{card.suit}</span>
      </div>
    </div>
  );
}

export function BlackjackGame() {
  const { t } = useTranslation('voice');
  const session = useActivityGameStore((s) => s.session);
  const sendMove = useActivityGameStore((s) => s.sendMove);
  const reportScore = useActivityGameStore((s) => s.reportScore);
  const user = useAuthStore((s) => s.user);
  const userId = user?.id ?? 'local';
  const myName = user?.displayName || user?.username || 'Player';
  const isSpectator = session?.role === 'spectator';

  const [shoe, setShoe] = useState<PlayingCard[]>(() => createShoe());
  const [chips, setChips] = useState(1000);
  const [bet, setBet] = useState(50);
  const [phase, setPhase] = useState<'betting' | 'playing' | 'result'>('betting');
  const [playerHand, setPlayerHand] = useState<PlayingCard[]>([]);
  const [dealerHand, setDealerHand] = useState<PlayingCard[]>([]);
  const [outcome, setOutcome] = useState<SeatSnapshot['outcome']>('betting');
  const [otherSeats, setOtherSeats] = useState<Record<string, SeatSnapshot>>({});

  const drawCards = useCallback((count: number, currentShoe: PlayingCard[]): { drawn: PlayingCard[]; nextShoe: PlayingCard[] } => {
    let pool = currentShoe.length < count + 12 ? createShoe() : [...currentShoe];
    const drawn = pool.slice(0, count);
    pool = pool.slice(count);
    return { drawn, nextShoe: pool };
  }, []);

  const broadcastSeat = useCallback(
    (snap: SeatSnapshot) => {
      if (session && session.role !== 'solo' && session.role !== 'spectator') {
        sendMove({ kind: 'seat', seat: snap }, userId);
      }
    },
    [sendMove, session, userId],
  );

  useEffect(() => {
    const unsub = subscribeActivityMove((msg) => {
      if (msg.gameId !== 'blackjack' || msg.senderId === userId) return;
      if (msg.payload.kind === 'seat' && msg.payload.seat && typeof msg.payload.seat === 'object') {
        const seat = msg.payload.seat as SeatSnapshot;
        if (typeof seat.userId === 'string') {
          setOtherSeats((prev) => ({ ...prev, [seat.userId]: seat }));
        }
      }
    });
    return unsub;
  }, [userId]);

  const finishDealerAndResolve = useCallback(
    (pHand: PlayingCard[], dHand: PlayingCard[], curShoe: PlayingCard[], curBet: number, curChips: number) => {
      const revealedDealer: PlayingCard[] = dHand.map((c) => ({ ...c, hidden: false }));
      let workingShoe = curShoe;
      // Casino Dealer Bot rule: hit until 17+
      while (handValue(revealedDealer) < 17) {
        const res = drawCards(1, workingShoe);
        if (res.drawn[0]) revealedDealer.push(res.drawn[0]);
        workingShoe = res.nextShoe;
      }

      const pv = handValue(pHand);
      const dv = handValue(revealedDealer);
      let nextOutcome: SeatSnapshot['outcome'] = 'lose';
      let nextChips = curChips;

      if (pv > 21) {
        nextOutcome = 'bust';
      } else if (dv > 21 || pv > dv) {
        nextOutcome = 'win';
        nextChips = curChips + curBet * 2;
      } else if (pv === dv) {
        nextOutcome = 'push';
        nextChips = curChips + curBet;
      } else {
        nextOutcome = 'lose';
      }

      setShoe(workingShoe);
      setDealerHand(revealedDealer);
      setChips(nextChips);
      setOutcome(nextOutcome);
      setPhase('result');
      if (nextChips > 1000) {
        reportScore('blackjack', userId, myName, nextChips);
      }
      broadcastSeat({
        userId,
        name: myName,
        chips: nextChips,
        bet: curBet,
        hand: pHand,
        outcome: nextOutcome,
      });
    },
    [broadcastSeat, drawCards, myName, reportScore, userId],
  );

  const handleDeal = () => {
    if (isSpectator) return;
    const effectiveChips = chips < 10 ? 1000 : chips;
    const effectiveBet = Math.min(bet, effectiveChips);
    const remainingChips = effectiveChips - effectiveBet;

    const { drawn, nextShoe } = drawCards(4, shoe);
    const pHand: PlayingCard[] = [drawn[0]!, drawn[2]!];
    const dHand: PlayingCard[] = [drawn[1]!, { ...drawn[3]!, hidden: true }];

    setShoe(nextShoe);
    setBet(effectiveBet);
    setChips(remainingChips);
    setPlayerHand(pHand);
    setDealerHand(dHand);

    // Check natural Blackjack (21 on first 2 cards -> pays 2.5x!)
    if (handValue(pHand) === 21) {
      const revealed = dHand.map((c) => ({ ...c, hidden: false }));
      const dealerNatural = handValue(revealed) === 21;
      const nextOutcome: SeatSnapshot['outcome'] = dealerNatural ? 'push' : 'blackjack';
      const payout = dealerNatural ? effectiveBet : Math.floor(effectiveBet * 2.5);
      const nextChips = remainingChips + payout;
      setDealerHand(revealed);
      setChips(nextChips);
      setOutcome(nextOutcome);
      setPhase('result');
      if (nextChips > 1000) reportScore('blackjack', userId, myName, nextChips);
      broadcastSeat({ userId, name: myName, chips: nextChips, bet: effectiveBet, hand: pHand, outcome: nextOutcome });
      return;
    }

    setOutcome('playing');
    setPhase('playing');
    broadcastSeat({ userId, name: myName, chips: remainingChips, bet: effectiveBet, hand: pHand, outcome: 'playing' });
  };

  const handleHit = () => {
    if (phase !== 'playing' || isSpectator) return;
    const { drawn, nextShoe } = drawCards(1, shoe);
    const nextHand = drawn[0] ? [...playerHand, drawn[0]] : playerHand;
    setPlayerHand(nextHand);
    setShoe(nextShoe);

    const val = handValue(nextHand);
    if (val >= 21) {
      finishDealerAndResolve(nextHand, dealerHand, nextShoe, bet, chips);
    } else {
      broadcastSeat({ userId, name: myName, chips, bet, hand: nextHand, outcome: 'playing' });
    }
  };

  const handleStand = () => {
    if (phase !== 'playing' || isSpectator) return;
    finishDealerAndResolve(playerHand, dealerHand, shoe, bet, chips);
  };

  const handleDouble = () => {
    if (phase !== 'playing' || isSpectator || playerHand.length !== 2 || chips < bet) return;
    const nextBet = bet * 2;
    const nextChips = chips - bet;
    const { drawn, nextShoe } = drawCards(1, shoe);
    const nextHand = drawn[0] ? [...playerHand, drawn[0]] : playerHand;
    setBet(nextBet);
    setChips(nextChips);
    setPlayerHand(nextHand);
    finishDealerAndResolve(nextHand, dealerHand, nextShoe, nextBet, nextChips);
  };

  const playerTotal = handValue(playerHand);
  const dealerTotal = handValue(dealerHand);
  const peerSeats = Object.values(otherSeats);

  return (
    <div className="flex flex-col items-center gap-4 py-1 w-full max-w-[840px]">
      {/* Table players bar (You + anyone else in the call seated at the casino table) */}
      <div className="flex flex-wrap items-center gap-2 w-full">
        <PlayerAvatarCard
          userId={userId}
          name={myName}
          active={phase === 'playing'}
          className="flex-1 min-w-[180px]"
          roleBadge={
            <span className="w-4 h-4 rounded-full bg-amber-400 text-zinc-950 text-[9px] font-black flex items-center justify-center ring-2 ring-surface-channel" aria-hidden="true">
              🪙
            </span>
          }
          subtitle={t('activities.blackjack.chips', { n: chips })}
          trailing={
            phase !== 'betting' ? (
              <span className="text-xs font-bold text-accent-amber tabular-nums">
                {t('activities.blackjack.betValue', { n: bet })}
              </span>
            ) : undefined
          }
        />
        {peerSeats.map((seat) => (
          <PlayerAvatarCard
            key={seat.userId}
            userId={seat.userId}
            name={seat.name}
            active={seat.outcome === 'playing'}
            accentClass="bg-emerald-500/15 border-emerald-400/60"
            className="flex-1 min-w-[180px]"
            subtitle={`${t('activities.blackjack.chips', { n: seat.chips })} · ${handValue(seat.hand)} pts`}
            trailing={
              <span className="text-[11px] font-bold text-accent-amber">
                {seat.outcome !== 'playing' && seat.outcome !== 'betting'
                  ? t(`activities.blackjack.outcomes.${seat.outcome}`)
                  : t('activities.blackjack.betValue', { n: seat.bet })}
              </span>
            }
          />
        ))}
      </div>

      {/* Green casino felt table */}
      <div className="w-full rounded-2xl bg-gradient-to-b from-emerald-950 to-emerald-900/80 border-2 border-emerald-600/40 shadow-2xl p-6 space-y-6">
        {/* Dealer Bot area */}
        <div className="flex flex-col items-center gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-emerald-200">
            <span aria-hidden="true">🤖</span>
            <span>{t('activities.blackjack.dealer')}</span>
            {dealerHand.length > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-black/40 text-white font-bold tabular-nums">
                {dealerTotal}
              </span>
            )}
          </div>
          <div className="flex items-center justify-center gap-2 min-h-[96px]">
            {dealerHand.length === 0 ? (
              <span className="text-xs text-emerald-200/60">{t('activities.blackjack.dealerWaiting')}</span>
            ) : (
              dealerHand.map((c, i) => <CardView key={`d-${i}`} card={c} />)
            )}
          </div>
        </div>

        {/* Center outcome banner */}
        {phase === 'result' && outcome !== 'playing' && outcome !== 'betting' && (
          <div
            className={`text-center py-2 px-4 rounded-xl font-bold text-sm border ${
              outcome === 'blackjack' || outcome === 'win'
                ? 'bg-status-online/20 border-status-online/50 text-status-online'
                : outcome === 'push'
                  ? 'bg-accent-amber/20 border-accent-amber/50 text-accent-amber'
                  : 'bg-accent-rose/20 border-accent-rose/50 text-accent-rose'
            }`}
          >
            {t(`activities.blackjack.outcomes.${outcome}`)}
          </div>
        )}

        {/* Player hand */}
        <div className="flex flex-col items-center gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-white">
            <span>{myName}</span>
            {playerHand.length > 0 && (
              <span
                className={`px-2 py-0.5 rounded-full font-bold tabular-nums ${
                  playerTotal === 21
                    ? 'bg-amber-400 text-zinc-950'
                    : playerTotal > 21
                      ? 'bg-rose-600 text-white'
                      : 'bg-black/40 text-white'
                }`}
              >
                {playerTotal}
              </span>
            )}
          </div>
          <div className="flex items-center justify-center gap-2 flex-wrap min-h-[96px]">
            {playerHand.length === 0 ? (
              <span className="text-xs text-emerald-200/70">{t('activities.blackjack.placeBetHint')}</span>
            ) : (
              playerHand.map((c, i) => <CardView key={`p-${i}`} card={c} />)
            )}
          </div>
        </div>
      </div>

      {/* Controls */}
      {!isSpectator && (
        <div className="flex flex-wrap items-center justify-center gap-2 w-full">
          {phase !== 'playing' ? (
            <>
              <div className="flex items-center gap-1.5">
                {BET_CHIPS.map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setBet(amt)}
                    className={`px-3 py-2 rounded-full text-xs font-extrabold border-2 transition-transform ${
                      bet === amt
                        ? 'bg-amber-400 text-zinc-950 border-white scale-105'
                        : 'bg-surface-base text-txt-primary border-white/15 hover:border-amber-400/60'
                    }`}
                  >
                    {amt}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={handleDeal}
                className="px-5 py-2.5 rounded-xl bg-status-online hover:opacity-90 text-zinc-950 text-sm font-extrabold shadow-lg"
              >
                {chips < 10 ? t('activities.blackjack.refillAndDeal') : t('activities.blackjack.deal')}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={handleHit}
                className="px-5 py-2.5 rounded-xl bg-accent-primary hover:bg-accent-primary-hover text-white text-sm font-bold shadow-lg"
              >
                {t('activities.blackjack.hit')}
              </button>
              <button
                type="button"
                onClick={handleStand}
                className="px-5 py-2.5 rounded-xl bg-accent-amber hover:opacity-90 text-zinc-950 text-sm font-bold shadow-lg"
              >
                {t('activities.blackjack.stand')}
              </button>
              {playerHand.length === 2 && chips >= bet && (
                <button
                  type="button"
                  onClick={handleDouble}
                  className="px-4 py-2.5 rounded-xl bg-surface-base hover:bg-interactive-hover border border-white/15 text-txt-primary text-sm font-bold"
                >
                  {t('activities.blackjack.double')}
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
