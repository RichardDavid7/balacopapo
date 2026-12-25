import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  subscribeActivityMove,
  subscribeActivityReset,
  useActivityGameStore,
} from '../../../stores/activityGameStore';
import { useAuthStore } from '../../../stores/authStore';
import { PlayerAvatarCard } from './PlayerAvatarBadge';

type Phase = 'write' | 'draw' | 'describe' | 'album';

interface BookStep {
  type: 'text' | 'drawing';
  authorId: string;
  authorName: string;
  content: string; // phrase or dataURL
}

const PALETTE = [
  '#111827', '#ef4444', '#f97316', '#eab308', '#22c55e',
  '#3b82f6', '#8b5cf6', '#ec4899', '#ffffff',
];

export function GarticPhoneGame() {
  const { t } = useTranslation('voice');
  const session = useActivityGameStore((s) => s.session);
  const sendMove = useActivityGameStore((s) => s.sendMove);
  const sendReset = useActivityGameStore((s) => s.sendReset);
  const user = useAuthStore((s) => s.user);
  const userId = user?.id ?? 'local';
  const myName = user?.displayName || user?.username || 'Player';

  const isSolo = !session || session.role === 'solo';
  const roster = session?.players?.length ? session.players : [{ userId, userName: myName }];
  const myRosterIdx = Math.max(0, roster.findIndex((p) => p.userId === userId));
  const nextRecipient = roster.length > 1 ? roster[(myRosterIdx + 1) % roster.length] : null;

  const [phase, setPhase] = useState<Phase>('write');
  const [promptInput, setPromptInput] = useState('');
  const [receivedPrompt, setReceivedPrompt] = useState<string | null>(null);
  const [receivedDrawing, setReceivedDrawing] = useState<string | null>(null);
  const [waitingPeer, setWaitingPeer] = useState(false);
  const [album, setAlbum] = useState<BookStep[]>([]);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const lastPtRef = useRef<{ x: number; y: number } | null>(null);
  const [brushColor, setBrushColor] = useState('#111827');
  const [brushSize, setBrushSize] = useState(5);

  const clearCanvas = useCallback(() => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx || !canvasRef.current) return;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvasRef.current.width, canvasRef.current.height);
  }, []);

  useEffect(() => {
    if (phase === 'draw') clearCanvas();
  }, [clearCanvas, phase]);

  useEffect(() => {
    const unsubMove = subscribeActivityMove((msg) => {
      if (msg.gameId !== 'garticphone') return;
      const p = msg.payload;
      if (p.kind === 'prompt' && typeof p.text === 'string' && typeof p.authorName === 'string') {
        // In multi-player rooms, only accept prompts routed to us (or broadcast when 2P)
        if (typeof p.targetId === 'string' && p.targetId !== userId) return;
        const step: BookStep = {
          type: 'text',
          authorId: msg.senderId,
          authorName: p.authorName,
          content: p.text,
        };
        setReceivedPrompt(p.text);
        setAlbum((prev) => [...prev, step]);
        setWaitingPeer(false);
        setPhase('draw');
      } else if (p.kind === 'drawing' && typeof p.image === 'string' && typeof p.authorName === 'string') {
        if (typeof p.targetId === 'string' && p.targetId !== userId) return;
        const step: BookStep = {
          type: 'drawing',
          authorId: msg.senderId,
          authorName: p.authorName,
          content: p.image,
        };
        setReceivedDrawing(p.image);
        setAlbum((prev) => [...prev, step]);
        setWaitingPeer(false);
        setPhase('describe');
      } else if (p.kind === 'describe' && typeof p.text === 'string' && typeof p.authorName === 'string') {
        const step: BookStep = {
          type: 'text',
          authorId: msg.senderId,
          authorName: p.authorName,
          content: p.text,
        };
        setAlbum((prev) => [...prev, step]);
        setWaitingPeer(false);
        setPhase('album');
      }
    });
    const unsubReset = subscribeActivityReset((msg) => {
      if (msg.gameId !== 'garticphone') return;
      setPhase('write');
      setPromptInput('');
      setReceivedPrompt(null);
      setReceivedDrawing(null);
      setWaitingPeer(false);
      setAlbum([]);
    });
    return () => {
      unsubMove();
      unsubReset();
    };
  }, [userId]);

  const handleSubmitPrompt = (e: React.FormEvent) => {
    e.preventDefault();
    const text = promptInput.trim();
    if (!text) return;
    const step: BookStep = { type: 'text', authorId: userId, authorName: myName, content: text };
    setAlbum([step]);
    setPromptInput('');

    if (isSolo) {
      setReceivedPrompt(text);
      setPhase('draw');
    } else {
      sendMove({ kind: 'prompt', text, authorName: myName, targetId: nextRecipient?.userId }, userId);
      setWaitingPeer(true);
    }
  };

  const handleSubmitDrawing = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    // Compact JPEG so it always fits comfortably inside LiveKit DataChannel
    const image = canvas.toDataURL('image/jpeg', 0.55);
    const step: BookStep = { type: 'drawing', authorId: userId, authorName: myName, content: image };
    setAlbum((prev) => [...prev, step]);

    if (isSolo) {
      setReceivedDrawing(image);
      setPhase('describe');
    } else {
      sendMove({ kind: 'drawing', image, authorName: myName, targetId: nextRecipient?.userId }, userId);
      setWaitingPeer(true);
    }
  };

  const handleSubmitDescribe = (e: React.FormEvent) => {
    e.preventDefault();
    const text = promptInput.trim();
    if (!text) return;
    const step: BookStep = { type: 'text', authorId: userId, authorName: myName, content: text };
    setAlbum((prev) => [...prev, step]);
    setPromptInput('');

    if (!isSolo) {
      sendMove({ kind: 'describe', text, authorName: myName }, userId);
    }
    setPhase('album');
  };

  const handleReset = () => {
    setPhase('write');
    setPromptInput('');
    setReceivedPrompt(null);
    setReceivedDrawing(null);
    setWaitingPeer(false);
    setAlbum([]);
    if (!isSolo) sendReset(userId);
  };

  const getPt = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    lastPtRef.current = getPt(e);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || !lastPtRef.current) return;
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    const pt = getPt(e);
    ctx.strokeStyle = brushColor;
    ctx.lineWidth = brushSize;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(lastPtRef.current.x, lastPtRef.current.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    lastPtRef.current = pt;
  };

  const onPointerUp = () => {
    drawingRef.current = false;
    lastPtRef.current = null;
  };

  return (
    <div className="flex flex-col items-center gap-3 py-1 w-full max-w-[580px]">
      {/* All players in room (2-8) */}
      <div className="flex items-start justify-between w-full gap-2">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
          {roster.map((p) => (
            <PlayerAvatarCard
              key={p.userId}
              userId={p.userId}
              name={p.userName}
              active={p.userId === userId ? !waitingPeer : waitingPeer}
              className="py-1.5 px-2.5"
            />
          ))}
        </div>
        <button
          type="button"
          onClick={handleReset}
          className="px-2.5 py-2 rounded-xl bg-surface-base hover:bg-interactive-hover border border-white/[0.08] text-xs font-medium text-txt-primary shrink-0"
        >
          {t('activities.restart')}
        </button>
      </div>

      {/* Phase stepper */}
      <div className="flex items-center gap-1.5 text-[11px] font-semibold">
        {(['write', 'draw', 'describe', 'album'] as const).map((p, idx) => (
          <span
            key={p}
            className={`px-2 py-0.5 rounded-full ${
              phase === p
                ? 'bg-accent-primary text-white'
                : 'bg-surface-base text-txt-tertiary border border-white/[0.06]'
            }`}
          >
            {idx + 1}. {t(`activities.garticphone.phases.${p}`)}
          </span>
        ))}
      </div>

      {waitingPeer ? (
        <div className="w-full py-12 rounded-2xl bg-surface-base/70 border border-white/[0.08] flex flex-col items-center justify-center gap-2 text-center px-4">
          <span className="text-3xl animate-bounce" aria-hidden="true">📞</span>
          <div className="text-sm font-semibold text-txt-primary">{t('activities.garticphone.waitingFriend')}</div>
          <div className="text-xs text-txt-tertiary">{t('activities.garticphone.waitingFriendDesc')}</div>
        </div>
      ) : phase === 'write' ? (
        <form onSubmit={handleSubmitPrompt} className="w-full p-4 rounded-2xl bg-surface-base/75 border border-white/[0.08] space-y-3">
          <div className="text-sm font-semibold text-txt-primary">{t('activities.garticphone.writeTitle')}</div>
          <input
            type="text"
            value={promptInput}
            onChange={(e) => setPromptInput(e.target.value)}
            placeholder={t('activities.garticphone.writePlaceholder')}
            maxLength={90}
            className="w-full px-3 py-2.5 rounded-xl bg-surface-channel border border-white/[0.1] text-sm text-txt-primary focus:outline-none focus:border-accent-primary"
          />
          <button
            type="submit"
            disabled={!promptInput.trim()}
            className="w-full py-2 rounded-xl bg-accent-primary hover:bg-accent-primary-hover disabled:opacity-45 text-white text-sm font-semibold"
          >
            {t('activities.garticphone.sendPhrase')}
          </button>
        </form>
      ) : phase === 'draw' ? (
        <div className="w-full space-y-2.5">
          <div className="p-3 rounded-xl bg-accent-amber/15 border border-accent-amber/40 text-center">
            <div className="text-[10px] uppercase tracking-wider text-txt-tertiary">{t('activities.garticphone.drawThis')}</div>
            <div className="text-sm font-bold text-txt-primary mt-0.5">&ldquo;{receivedPrompt}&rdquo;</div>
          </div>

          <div className="rounded-xl overflow-hidden border-2 border-white/15 bg-white shadow-xl">
            <canvas
              ref={canvasRef}
              width={400}
              height={260}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerLeave={onPointerUp}
              className="w-full h-auto block cursor-crosshair touch-none"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 p-2 rounded-xl bg-surface-base/80 border border-white/[0.08]">
            <div className="flex items-center gap-1.5">
              {PALETTE.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setBrushColor(c)}
                  className={`w-5 h-5 rounded-full border-2 ${brushColor === c ? 'scale-125 border-accent-primary' : 'border-white/25'}`}
                  style={{ backgroundColor: c }}
                  aria-label={c}
                />
              ))}
            </div>
            <div className="flex items-center gap-1.5">
              {[3, 6, 11].map((sz) => (
                <button
                  key={sz}
                  type="button"
                  onClick={() => setBrushSize(sz)}
                  className={`w-6 h-6 rounded-md flex items-center justify-center border ${
                    brushSize === sz ? 'bg-accent-primary/25 border-accent-primary' : 'border-white/10'
                  }`}
                >
                  <span className="rounded-full bg-txt-primary" style={{ width: sz + 2, height: sz + 2 }} />
                </button>
              ))}
              <button
                type="button"
                onClick={clearCanvas}
                className="px-2 py-1 rounded-md bg-surface-channel text-[11px] text-txt-secondary border border-white/[0.08]"
              >
                {t('activities.gartic.clear')}
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={handleSubmitDrawing}
            className="w-full py-2 rounded-xl bg-accent-primary hover:bg-accent-primary-hover text-white text-sm font-semibold"
          >
            {t('activities.garticphone.sendDrawing')}
          </button>
        </div>
      ) : phase === 'describe' ? (
        <form onSubmit={handleSubmitDescribe} className="w-full space-y-3">
          <div className="text-sm font-semibold text-txt-primary text-center">
            {t('activities.garticphone.describeTitle')}
          </div>
          {receivedDrawing && (
            <img
              src={receivedDrawing}
              alt=""
              className="w-full rounded-xl border-2 border-white/15 bg-white shadow-lg"
            />
          )}
          <input
            type="text"
            value={promptInput}
            onChange={(e) => setPromptInput(e.target.value)}
            placeholder={t('activities.garticphone.describePlaceholder')}
            maxLength={90}
            className="w-full px-3 py-2.5 rounded-xl bg-surface-channel border border-white/[0.1] text-sm text-txt-primary focus:outline-none focus:border-accent-primary"
          />
          <button
            type="submit"
            disabled={!promptInput.trim()}
            className="w-full py-2 rounded-xl bg-status-online text-zinc-950 disabled:opacity-45 text-sm font-bold"
          >
            {t('activities.garticphone.revealAlbum')}
          </button>
        </form>
      ) : (
        <div className="w-full space-y-3">
          <div className="text-sm font-bold text-accent-amber text-center">
            {t('activities.garticphone.albumTitle')}
          </div>
          <div className="space-y-2.5">
            {album.map((step, i) => (
              <div key={i} className="p-3 rounded-xl bg-surface-base/80 border border-white/[0.08] space-y-2">
                <PlayerAvatarCard
                  userId={step.authorId}
                  name={step.authorName}
                  className="py-1 px-2 border-0 bg-transparent"
                  subtitle={step.type === 'text' ? t('activities.garticphone.stepWrote') : t('activities.garticphone.stepDrew')}
                />
                {step.type === 'text' ? (
                  <div className="px-3 py-2 rounded-lg bg-surface-channel text-sm font-semibold text-txt-primary">
                    &ldquo;{step.content}&rdquo;
                  </div>
                ) : (
                  <img
                    src={step.content}
                    alt=""
                    className="w-full rounded-lg border border-white/10 bg-white"
                  />
                )}
              </div>
            ))}
          </div>
          <button
            type="button"
            onClick={handleReset}
            className="w-full py-2 rounded-xl bg-accent-primary hover:bg-accent-primary-hover text-white text-sm font-semibold"
          >
            {t('activities.garticphone.playAgain')}
          </button>
        </div>
      )}
    </div>
  );
}
