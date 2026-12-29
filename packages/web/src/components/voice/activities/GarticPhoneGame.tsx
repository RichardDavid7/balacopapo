import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  subscribeActivityMove,
  subscribeActivityReset,
  useActivityGameStore,
} from '../../../stores/activityGameStore';
import { useAuthStore } from '../../../stores/authStore';
import { PlayerAvatarCard } from './PlayerAvatarBadge';
import { computeEffectiveBrushSize, floodFillCanvas } from './canvasDrawing';

type Phase = 'write' | 'draw' | 'describe' | 'album';
type DrawTool = 'brush' | 'fill' | 'eraser';

type BookStep =
  | {
      type: 'text';
      authorId: string;
      authorName: string;
      text: string;
    }
  | {
      type: 'drawing';
      authorId: string;
      authorName: string;
      imageDataUrl: string;
    };

const CANVAS_DATA_URL_RE = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/;

function sanitizeCanvasDataUrl(raw: string): string | null {
  if (raw.length > 2_500_000 || !CANVAS_DATA_URL_RE.test(raw)) return null;
  return raw;
}

const PALETTE = [
  '#111827', '#6b7280', '#ef4444', '#f97316', '#eab308', '#22c55e',
  '#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899', '#92400e', '#ffffff',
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
  const undoStackRef = useRef<ImageData[]>([]);
  const [tool, setTool] = useState<DrawTool>('brush');
  const [brushColor, setBrushColor] = useState('#111827');
  const [brushSize, setBrushSize] = useState(5);

  const pushUndo = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    undoStackRef.current = [...undoStackRef.current.slice(-14), ctx.getImageData(0, 0, canvas.width, canvas.height)];
  }, []);

  const clearCanvas = useCallback(() => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx || !canvasRef.current) return;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvasRef.current.width, canvasRef.current.height);
    undoStackRef.current = [];
  }, []);

  useEffect(() => {
    if (phase === 'draw') clearCanvas();
  }, [clearCanvas, phase]);

  useEffect(() => {
    const unsubMove = subscribeActivityMove((msg) => {
      if (msg.gameId !== 'garticphone') return;
      const p = msg.payload;
      if (p.kind === 'prompt' && typeof p.text === 'string' && typeof p.authorName === 'string') {
        if (typeof p.targetId === 'string' && p.targetId !== userId) return;
        const step: BookStep = {
          type: 'text',
          authorId: msg.senderId,
          authorName: p.authorName,
          text: p.text,
        };
        setReceivedPrompt(p.text);
        setAlbum((prev) => [...prev, step]);
        setWaitingPeer(false);
        setPhase('draw');
      } else if (p.kind === 'drawing' && typeof p.image === 'string' && typeof p.authorName === 'string') {
        if (typeof p.targetId === 'string' && p.targetId !== userId) return;
        // Security (MED-14): accept only bounded base64 raster data URLs from DataChannel
        // so peers cannot force arbitrary external image requests (IP/referrer leak).
        const safeImage = sanitizeCanvasDataUrl(p.image);
        if (!safeImage) return;
        const step: BookStep = {
          type: 'drawing',
          authorId: msg.senderId,
          authorName: p.authorName,
          imageDataUrl: safeImage,
        };
        setReceivedDrawing(safeImage);
        setAlbum((prev) => [...prev, step]);
        setWaitingPeer(false);
        setPhase('describe');
      } else if (p.kind === 'describe' && typeof p.text === 'string' && typeof p.authorName === 'string') {
        const step: BookStep = {
          type: 'text',
          authorId: msg.senderId,
          authorName: p.authorName,
          text: p.text,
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
    const step: BookStep = { type: 'text', authorId: userId, authorName: myName, text };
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
    // Scale down to compact JPEG for reliable LiveKit DataChannel transmission
    const tmp = document.createElement('canvas');
    tmp.width = 480;
    tmp.height = 315;
    const tctx = tmp.getContext('2d');
    if (tctx) tctx.drawImage(canvas, 0, 0, tmp.width, tmp.height);
    const safeImage = sanitizeCanvasDataUrl(tmp.toDataURL('image/jpeg', 0.55));
    if (!safeImage) return;
    const step: BookStep = { type: 'drawing', authorId: userId, authorName: myName, imageDataUrl: safeImage };
    setAlbum((prev) => [...prev, step]);

    if (isSolo) {
      setReceivedDrawing(safeImage);
      setPhase('describe');
    } else {
      sendMove({ kind: 'drawing', image: safeImage, authorName: myName, targetId: nextRecipient?.userId }, userId);
      setWaitingPeer(true);
    }
  };

  const handleSubmitDescribe = (e: React.FormEvent) => {
    e.preventDefault();
    const text = promptInput.trim();
    if (!text) return;
    const step: BookStep = { type: 'text', authorId: userId, authorName: myName, text };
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

  const getPt = (e: { clientX: number; clientY: number }) => {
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
    const pt = getPt(e);
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;

    if (tool === 'fill') {
      pushUndo();
      floodFillCanvas(ctx, pt.x, pt.y, brushColor);
      return;
    }

    pushUndo();
    drawingRef.current = true;
    lastPtRef.current = pt;
    const effSize = computeEffectiveBrushSize(
      tool === 'eraser' ? brushSize * 2 : brushSize,
      e.pointerType,
      e.pressure,
    );
    ctx.strokeStyle = tool === 'eraser' ? '#ffffff' : brushColor;
    ctx.lineWidth = effSize;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y);
    ctx.lineTo(pt.x + 0.1, pt.y + 0.1);
    ctx.stroke();
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || !lastPtRef.current) return;
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    const nativeEvt = e.nativeEvent as PointerEvent;
    const samples = typeof nativeEvt.getCoalescedEvents === 'function'
      ? nativeEvt.getCoalescedEvents()
      : [nativeEvt];
    const list = samples.length > 0 ? samples : [nativeEvt];
    ctx.strokeStyle = tool === 'eraser' ? '#ffffff' : brushColor;
    ctx.lineCap = 'round';

    for (const sample of list) {
      const pt = getPt(sample);
      if (!lastPtRef.current) {
        lastPtRef.current = pt;
        continue;
      }
      ctx.lineWidth = computeEffectiveBrushSize(
        tool === 'eraser' ? brushSize * 2 : brushSize,
        sample.pointerType || e.pointerType,
        sample.pressure ?? e.pressure,
      );
      ctx.beginPath();
      ctx.moveTo(lastPtRef.current.x, lastPtRef.current.y);
      ctx.lineTo(pt.x, pt.y);
      ctx.stroke();
      lastPtRef.current = pt;
    }
  };

  const onPointerUp = () => {
    drawingRef.current = false;
    lastPtRef.current = null;
  };

  const handleUndo = () => {
    const ctx = canvasRef.current?.getContext('2d');
    const prev = undoStackRef.current.pop();
    if (ctx && prev) ctx.putImageData(prev, 0, 0);
  };

  return (
    <div className="flex flex-col items-center gap-3 py-1 w-full max-w-[880px]">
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
        <form onSubmit={handleSubmitPrompt} className="w-full max-w-[600px] p-5 rounded-2xl bg-surface-base/75 border border-white/[0.08] space-y-3">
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
            className="w-full py-2.5 rounded-xl bg-accent-primary hover:bg-accent-primary-hover disabled:opacity-45 text-white text-sm font-semibold"
          >
            {t('activities.garticphone.sendPhrase')}
          </button>
        </form>
      ) : phase === 'draw' ? (
        <div className="w-full space-y-2.5">
          <div className="p-3 rounded-xl bg-accent-amber/15 border border-accent-amber/40 text-center">
            <div className="text-[10px] uppercase tracking-wider text-txt-tertiary">{t('activities.garticphone.drawThis')}</div>
            <div className="text-base font-bold text-txt-primary mt-0.5">&ldquo;{receivedPrompt}&rdquo;</div>
          </div>

          <div className="rounded-xl overflow-hidden border-2 border-white/15 bg-white shadow-2xl">
            <canvas
              ref={canvasRef}
              width={700}
              height={460}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerLeave={onPointerUp}
              style={{ touchAction: 'none' }}
              className={`w-full h-auto block select-none ${tool === 'fill' ? 'cursor-cell' : 'cursor-crosshair'}`}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-surface-base/85 border border-white/[0.08]">
            <div className="flex items-center gap-1">
              {(['brush', 'fill', 'eraser'] as const).map((tl) => (
                <button
                  key={tl}
                  type="button"
                  onClick={() => setTool(tl)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border ${
                    tool === tl
                      ? 'bg-accent-primary text-white border-accent-primary'
                      : 'bg-surface-channel text-txt-secondary border-white/[0.08]'
                  }`}
                >
                  {tl === 'brush'
                    ? t('activities.gartic.toolBrush')
                    : tl === 'fill'
                      ? t('activities.gartic.toolFill')
                      : t('activities.gartic.toolEraser')}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1.5 flex-wrap">
              {PALETTE.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => {
                    setBrushColor(c);
                    if (tool === 'eraser') setTool('brush');
                  }}
                  className={`w-5 h-5 rounded-full border-2 ${
                    brushColor === c && tool !== 'eraser' ? 'scale-125 border-accent-primary' : 'border-white/25'
                  }`}
                  style={{ backgroundColor: c }}
                  aria-label={c}
                />
              ))}
            </div>
            <div className="flex items-center gap-1.5">
              {[3, 6, 12, 20].map((sz) => (
                <button
                  key={sz}
                  type="button"
                  onClick={() => setBrushSize(sz)}
                  className={`w-7 h-7 rounded-md flex items-center justify-center border ${
                    brushSize === sz ? 'bg-accent-primary/25 border-accent-primary' : 'border-white/10'
                  }`}
                >
                  <span className="rounded-full bg-txt-primary" style={{ width: Math.min(16, sz + 2), height: Math.min(16, sz + 2) }} />
                </button>
              ))}
              <button
                type="button"
                onClick={handleUndo}
                className="px-2 py-1.5 rounded-md bg-surface-channel text-[11px] text-txt-secondary border border-white/[0.08]"
              >
                {t('activities.gartic.undo')}
              </button>
              <button
                type="button"
                onClick={clearCanvas}
                className="px-2 py-1.5 rounded-md bg-surface-channel text-[11px] text-txt-secondary border border-white/[0.08]"
              >
                {t('activities.gartic.clear')}
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={handleSubmitDrawing}
            className="w-full py-2.5 rounded-xl bg-accent-primary hover:bg-accent-primary-hover text-white text-sm font-semibold"
          >
            {t('activities.garticphone.sendDrawing')}
          </button>
        </div>
      ) : phase === 'describe' ? (
        <form onSubmit={handleSubmitDescribe} className="w-full max-w-[660px] space-y-3">
          <div className="text-sm font-semibold text-txt-primary text-center">
            {t('activities.garticphone.describeTitle')}
          </div>
          {receivedDrawing && (
            <img
              src={receivedDrawing}
              alt=""
              referrerPolicy="no-referrer"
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
            className="w-full py-2.5 rounded-xl bg-status-online text-zinc-950 disabled:opacity-45 text-sm font-bold"
          >
            {t('activities.garticphone.revealAlbum')}
          </button>
        </form>
      ) : (
        <div className="w-full max-w-[680px] space-y-3">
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
                    &ldquo;{step.text}&rdquo;
                  </div>
                ) : (() => {
                  const safeSrc = sanitizeCanvasDataUrl(step.imageDataUrl);
                  return safeSrc ? (
                    <img
                      src={safeSrc}
                      alt=""
                      referrerPolicy="no-referrer"
                      className="w-full rounded-lg border border-white/10 bg-white"
                    />
                  ) : null;
                })()}
              </div>
            ))}
          </div>
          <button
            type="button"
            onClick={handleReset}
            className="w-full py-2.5 rounded-xl bg-accent-primary hover:bg-accent-primary-hover text-white text-sm font-semibold"
          >
            {t('activities.garticphone.playAgain')}
          </button>
        </div>
      )}
    </div>
  );
}
