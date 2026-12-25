import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  subscribeActivityMove,
  subscribeActivityReset,
  useActivityGameStore,
} from '../../../stores/activityGameStore';
import { useAuthStore } from '../../../stores/authStore';
import { PlayerAvatarCard } from './PlayerAvatarBadge';

const WORDS_PT = [
  'capivara', 'coxinha', 'churrasco', 'brigadeiro', 'pao de queijo',
  'futebol', 'praia', 'violao', 'foguete', 'dinossauro',
  'bicicleta', 'hamburguer', 'sorvete', 'cachorro', 'gato',
  'aviao', 'castelo', 'fantasma', 'robo', 'abacaxi',
  'pirata', 'vulcao', 'submarino', 'tucano', 'cafe',
  'pizza', 'astronauta', 'unicornio', 'jacare', 'pipa',
];

const PALETTE = [
  '#111827', '#ef4444', '#f97316', '#eab308', '#22c55e',
  '#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899', '#ffffff',
];

interface GuessEntry {
  id: string;
  userId: string;
  userName: string;
  text: string;
  correct: boolean;
}

interface ScoreRow {
  userId: string;
  name: string;
  points: number;
}

function normalizeWord(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

function pickRandomWord(exclude?: string): string {
  const pool = WORDS_PT.filter((w) => w !== exclude);
  return pool[Math.floor(Math.random() * pool.length)] ?? 'capivara';
}

export function GarticGame() {
  const { t } = useTranslation('voice');
  const session = useActivityGameStore((s) => s.session);
  const sendMove = useActivityGameStore((s) => s.sendMove);
  const sendReset = useActivityGameStore((s) => s.sendReset);
  const user = useAuthStore((s) => s.user);
  const userId = user?.id ?? 'local';
  const myName = user?.displayName || user?.username || 'Player';

  const isSolo = !session || session.role === 'solo';
  const roster = session?.players?.length ? session.players : [{ userId, userName: myName }];
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const lastPtRef = useRef<{ x: number; y: number } | null>(null);

  const [teamsMode, setTeamsMode] = useState(false);
  const [drawerId, setDrawerId] = useState<string>(() => (isSolo ? userId : (session?.hostId ?? userId)));
  const [drawerName, setDrawerName] = useState<string>(() => (isSolo ? myName : (session?.hostName ?? myName)));
  const [secretWord, setSecretWord] = useState<string>(() => pickRandomWord());
  const [wordHint, setWordHint] = useState<string>('');
  const [brushColor, setBrushColor] = useState<string>('#111827');
  const [brushSize, setBrushSize] = useState<number>(4);
  const [guessInput, setGuessInput] = useState<string>('');
  const [guesses, setGuesses] = useState<GuessEntry[]>([]);
  const [solvedBy, setSolvedBy] = useState<string | null>(null);
  const [scores, setScores] = useState<Record<string, ScoreRow>>(() => ({
    [userId]: { userId, name: myName, points: 0 },
  }));

  const isDrawer = isSolo || drawerId === userId;

  const clearCanvasLocal = useCallback(() => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx || !canvasRef.current) return;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvasRef.current.width, canvasRef.current.height);
  }, []);

  const drawSegment = useCallback(
    (x0: number, y0: number, x1: number, y1: number, color: string, size: number) => {
      const ctx = canvasRef.current?.getContext('2d');
      if (!ctx) return;
      ctx.strokeStyle = color;
      ctx.lineWidth = size;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    },
    [],
  );

  useEffect(() => {
    clearCanvasLocal();
  }, [clearCanvasLocal]);

  // Announce initial round when guest joins
  useEffect(() => {
    if (!isSolo && session?.role === 'host' && session.guestId) {
      const masked = secretWord.replace(/[a-zA-ZÀ-ÿ]/g, '_');
      sendMove(
        { kind: 'round', drawerId: userId, drawerName: myName, hint: masked, wordLen: secretWord.length },
        userId,
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.guestId]);

  useEffect(() => {
    const unsubMove = subscribeActivityMove((msg) => {
      if (msg.gameId !== 'gartic') return;
      const p = msg.payload;
      if (p.kind === 'stroke') {
        const { x0, y0, x1, y1, color, size } = p;
        if (
          typeof x0 === 'number' && typeof y0 === 'number' &&
          typeof x1 === 'number' && typeof y1 === 'number' &&
          typeof color === 'string' && typeof size === 'number'
        ) {
          drawSegment(x0, y0, x1, y1, color, size);
        }
      } else if (p.kind === 'clear') {
        clearCanvasLocal();
      } else if (p.kind === 'round') {
        if (typeof p.drawerId === 'string' && typeof p.drawerName === 'string') {
          setDrawerId(p.drawerId);
          setDrawerName(p.drawerName);
          setWordHint(typeof p.hint === 'string' ? p.hint : '');
          setSolvedBy(null);
          setGuesses([]);
          clearCanvasLocal();
        }
      } else if (p.kind === 'guess') {
        const text = typeof p.text === 'string' ? p.text : '';
        const gUserId = typeof p.userId === 'string' ? p.userId : msg.senderId;
        const gUserName = typeof p.userName === 'string' ? p.userName : 'Player';
        if (!text) return;

        // Drawer checks correctness and broadcasts solved
        setSecretWord((curWord) => {
          const correct = isDrawer && !solvedBy && normalizeWord(text) === normalizeWord(curWord);
          setGuesses((prev) => [
            ...prev.slice(-30),
            { id: `${Date.now()}-${Math.random()}`, userId: gUserId, userName: gUserName, text, correct },
          ]);
          if (correct) {
            setSolvedBy(gUserName);
            setScores((prev) => ({
              ...prev,
              [gUserId]: { userId: gUserId, name: gUserName, points: (prev[gUserId]?.points ?? 0) + 10 },
              [userId]: { userId, name: myName, points: (prev[userId]?.points ?? 0) + 5 },
            }));
            sendMove({ kind: 'solved', winnerId: gUserId, winnerName: gUserName, word: curWord }, userId);
          }
          return curWord;
        });
      } else if (p.kind === 'solved') {
        const winnerName = typeof p.winnerName === 'string' ? p.winnerName : '';
        const winnerId = typeof p.winnerId === 'string' ? p.winnerId : '';
        const word = typeof p.word === 'string' ? p.word : '';
        setSolvedBy(winnerName);
        if (word) setWordHint(word);
        if (winnerId && winnerName) {
          setScores((prev) => ({
            ...prev,
            [winnerId]: { userId: winnerId, name: winnerName, points: (prev[winnerId]?.points ?? 0) + 10 },
          }));
        }
      }
    });
    const unsubReset = subscribeActivityReset((msg) => {
      if (msg.gameId !== 'gartic') return;
      clearCanvasLocal();
      setGuesses([]);
      setSolvedBy(null);
    });
    return () => {
      unsubMove();
      unsubReset();
    };
  }, [clearCanvasLocal, drawSegment, isDrawer, myName, sendMove, solvedBy, userId]);

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawer) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    const pt = getCanvasPoint(e);
    lastPtRef.current = pt;
    drawSegment(pt.x, pt.y, pt.x + 0.1, pt.y + 0.1, brushColor, brushSize);
    if (!isSolo) {
      sendMove({ kind: 'stroke', x0: pt.x, y0: pt.y, x1: pt.x + 0.1, y1: pt.y + 0.1, color: brushColor, size: brushSize }, userId);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawer || !drawingRef.current || !lastPtRef.current) return;
    const pt = getCanvasPoint(e);
    const prev = lastPtRef.current;
    drawSegment(prev.x, prev.y, pt.x, pt.y, brushColor, brushSize);
    if (!isSolo) {
      sendMove({ kind: 'stroke', x0: prev.x, y0: prev.y, x1: pt.x, y1: pt.y, color: brushColor, size: brushSize }, userId);
    }
    lastPtRef.current = pt;
  };

  const handlePointerUp = () => {
    drawingRef.current = false;
    lastPtRef.current = null;
  };

  const handleClear = () => {
    if (!isDrawer) return;
    clearCanvasLocal();
    if (!isSolo) sendMove({ kind: 'clear' }, userId);
  };

  const handleNewRound = (becomeDrawer: boolean) => {
    const nextWord = pickRandomWord(secretWord);
    setSecretWord(nextWord);
    const masked = nextWord.replace(/[a-zA-ZÀ-ÿ]/g, '_');
    setWordHint(masked);
    setSolvedBy(null);
    setGuesses([]);
    clearCanvasLocal();
    if (becomeDrawer) {
      setDrawerId(userId);
      setDrawerName(myName);
      if (!isSolo) {
        sendReset(userId);
        sendMove({ kind: 'round', drawerId: userId, drawerName: myName, hint: masked, wordLen: nextWord.length }, userId);
      }
    }
  };

  const handleSendGuess = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = guessInput.trim();
    if (!trimmed || isDrawer) return;
    setGuessInput('');
    setGuesses((prev) => [
      ...prev.slice(-30),
      { id: `${Date.now()}-${Math.random()}`, userId, userName: myName, text: trimmed, correct: false },
    ]);
    if (!isSolo) {
      sendMove({ kind: 'guess', text: trimmed, userId, userName: myName }, userId);
    }
  };

  const scoreList = Object.values(scores).sort((a, b) => b.points - a.points);

  return (
    <div className="flex flex-col gap-3 py-1 w-full max-w-[660px]">
      {/* Drawer card + secret word / hint */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PlayerAvatarCard
          userId={drawerId}
          name={drawerName}
          active
          className="flex-1 min-w-[180px]"
          roleBadge={
            <span className="w-4 h-4 rounded-full bg-accent-primary text-[9px] flex items-center justify-center ring-2 ring-surface-channel" aria-hidden="true">
              🎨
            </span>
          }
          subtitle={t('activities.gartic.drawingNow')}
          trailing={
            <div className="text-right">
              <div className="text-[10px] uppercase tracking-wider text-txt-tertiary">
                {isDrawer ? t('activities.gartic.yourWord') : t('activities.gartic.guessWord')}
              </div>
              <div className="text-sm font-black tracking-widest text-accent-amber uppercase">
                {isDrawer ? secretWord : (wordHint || '_ _ _ _ _')}
              </div>
            </div>
          }
        />

        <div className="flex items-center gap-1.5">
          {!isDrawer && (
            <button
              type="button"
              onClick={() => handleNewRound(true)}
              className="px-2.5 py-2 rounded-xl bg-accent-primary hover:bg-accent-primary-hover text-white text-xs font-semibold"
            >
              {t('activities.gartic.takeTurn')}
            </button>
          )}
          {isDrawer && (
            <button
              type="button"
              onClick={() => handleNewRound(true)}
              className="px-2.5 py-2 rounded-xl bg-surface-base hover:bg-interactive-hover border border-white/[0.08] text-xs font-medium text-txt-primary"
            >
              {t('activities.gartic.nextWord')}
            </button>
          )}
        </div>
      </div>

      {solvedBy && (
        <div className="px-3 py-2 rounded-xl bg-status-online/15 border border-status-online/40 text-xs font-semibold text-status-online text-center">
          {t('activities.gartic.solvedBanner', { name: solvedBy, word: isDrawer ? secretWord : wordHint })}
        </div>
      )}

      {/* Main layout: Canvas + Guess chat */}
      <div className="grid grid-cols-1 desktop:grid-cols-[1fr_210px] gap-3">
        <div className="space-y-2">
          <div className="rounded-xl overflow-hidden border-2 border-white/15 bg-white shadow-xl">
            <canvas
              ref={canvasRef}
              width={420}
              height={300}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerLeave={handlePointerUp}
              className={`w-full h-auto block touch-none ${isDrawer ? 'cursor-crosshair' : 'cursor-default'}`}
            />
          </div>

          {isDrawer && (
            <div className="flex flex-wrap items-center justify-between gap-2 p-2 rounded-xl bg-surface-base/80 border border-white/[0.08]">
              <div className="flex items-center gap-1.5 flex-wrap">
                {PALETTE.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setBrushColor(c)}
                    className={`w-5 h-5 rounded-full border-2 transition-transform ${
                      brushColor === c ? 'scale-125 border-accent-primary' : 'border-white/25'
                    }`}
                    style={{ backgroundColor: c }}
                    aria-label={c}
                  />
                ))}
              </div>
              <div className="flex items-center gap-1.5">
                {[3, 6, 12].map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    onClick={() => setBrushSize(sz)}
                    className={`w-6 h-6 rounded-md flex items-center justify-center border ${
                      brushSize === sz ? 'bg-accent-primary/25 border-accent-primary' : 'border-white/10'
                    }`}
                  >
                    <span
                      className="rounded-full bg-txt-primary"
                      style={{ width: Math.min(12, sz + 2), height: Math.min(12, sz + 2) }}
                    />
                  </button>
                ))}
                <button
                  type="button"
                  onClick={handleClear}
                  className="px-2 py-1 rounded-md bg-surface-channel hover:bg-interactive-hover text-[11px] text-txt-secondary hover:text-txt-primary border border-white/[0.08]"
                >
                  {t('activities.gartic.clear')}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Guesses + Scoreboard */}
        <div className="flex flex-col rounded-xl bg-surface-base/75 border border-white/[0.08] overflow-hidden h-[340px]">
          <div className="px-3 py-2 border-b border-white/[0.06] text-[11px] font-semibold uppercase tracking-wider text-txt-tertiary">
            {t('activities.gartic.guesses')}
          </div>
          <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5 text-xs">
            {guesses.length === 0 ? (
              <div className="text-txt-tertiary text-[11px] text-center py-4">
                {isDrawer ? t('activities.gartic.waitingGuesses') : t('activities.gartic.typeGuessHint')}
              </div>
            ) : (
              guesses.map((g) => (
                <div
                  key={g.id}
                  className={`px-2 py-1 rounded-lg ${
                    g.correct ? 'bg-status-online/15 text-status-online font-semibold' : 'bg-surface-channel/70 text-txt-primary'
                  }`}
                >
                  <span className="font-semibold text-accent-primary mr-1">{g.userName}:</span>
                  <span>{g.correct ? t('activities.gartic.gotIt') : g.text}</span>
                </div>
              ))
            )}
          </div>
          {!isDrawer && (
            <form onSubmit={handleSendGuess} className="p-2 border-t border-white/[0.06] flex gap-1.5">
              <input
                type="text"
                value={guessInput}
                onChange={(e) => setGuessInput(e.target.value)}
                placeholder={t('activities.gartic.guessPlaceholder')}
                className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-surface-channel border border-white/[0.08] text-xs text-txt-primary focus:outline-none focus:border-accent-primary"
              />
              <button
                type="submit"
                className="px-2.5 py-1.5 rounded-lg bg-accent-primary text-white text-xs font-semibold"
              >
                {t('activities.gartic.send')}
              </button>
            </form>
          )}
        </div>
      </div>

      {/* Scoreboard & Room Roster with avatars + optional Teams A vs B */}
      <div className="space-y-2">
        {!isSolo && roster.length >= 4 && (
          <div className="flex items-center justify-between text-xs">
            <div className="flex items-center gap-3">
              {teamsMode && (
                <>
                  <span className="font-bold text-accent-primary">
                    {t('activities.teamScore', {
                      team: 'A',
                      score: roster
                        .filter((_, i) => i % 2 === 0)
                        .reduce((s, p) => s + (scores[p.userId]?.points ?? 0), 0),
                    })}
                  </span>
                  <span className="font-bold text-accent-amber">
                    {t('activities.teamScore', {
                      team: 'B',
                      score: roster
                        .filter((_, i) => i % 2 === 1)
                        .reduce((s, p) => s + (scores[p.userId]?.points ?? 0), 0),
                    })}
                  </span>
                </>
              )}
            </div>
            <button
              type="button"
              onClick={() => setTeamsMode((v) => !v)}
              className={`px-2.5 py-1 rounded-lg border text-xs font-semibold ${
                teamsMode
                  ? 'bg-accent-primary/20 border-accent-primary text-accent-primary'
                  : 'bg-surface-base border-white/[0.08] text-txt-secondary'
              }`}
            >
              {teamsMode ? t('activities.modeTeams') : t('activities.modeFreeForAll')}
            </button>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {roster.map((p, idx) => {
            const pts = scores[p.userId]?.points ?? 0;
            const team = idx % 2 === 0 ? 'A' : 'B';
            return (
              <PlayerAvatarCard
                key={p.userId}
                userId={p.userId}
                name={p.userName}
                active={p.userId === drawerId}
                className="py-1.5 px-2.5"
                roleBadge={
                  teamsMode ? (
                    <span
                      className={`w-4 h-4 rounded-full text-[9px] font-black flex items-center justify-center ring-2 ring-surface-channel ${
                        team === 'A' ? 'bg-accent-primary text-white' : 'bg-accent-amber text-zinc-950'
                      }`}
                    >
                      {team}
                    </span>
                  ) : undefined
                }
                trailing={<span className="text-xs font-bold text-accent-amber tabular-nums">{pts}</span>}
              />
            );
          })}
          {scoreList
            .filter((row) => !roster.some((p) => p.userId === row.userId))
            .map((row) => (
              <PlayerAvatarCard
                key={row.userId}
                userId={row.userId}
                name={row.name}
                className="py-1.5 px-2.5"
                trailing={<span className="text-xs font-bold text-accent-amber tabular-nums">{row.points}</span>}
              />
            ))}
        </div>
      </div>
    </div>
  );
}
