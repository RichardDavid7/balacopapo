import { useEffect, useRef, useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useActivityGameStore,
  subscribeActivityMove,
} from '../../../stores/activityGameStore';
import { useAuthStore } from '../../../stores/authStore';
import { TouchDPad } from './TouchDPad';
import { PlayerAvatarCard } from './PlayerAvatarBadge';

const COLS = 10;
const ROWS = 20;
const CELL = 20;

const SHAPES: readonly number[][][] = [
  [[1, 1, 1, 1]],
  [[1, 1], [1, 1]],
  [[0, 1, 0], [1, 1, 1]],
  [[1, 0, 0], [1, 1, 1]],
  [[0, 0, 1], [1, 1, 1]],
  [[0, 1, 1], [1, 1, 0]],
  [[1, 1, 0], [0, 1, 1]],
];

const COLORS = ['#00e5ff', '#ffd600', '#b388ff', '#ff9100', '#448aff', '#00e676', '#ff5252'];

interface Piece {
  shape: number[][];
  color: string;
  x: number;
  y: number;
}

function rotateMatrix(m: number[][]): number[][] {
  const firstRow = m[0];
  if (!firstRow) return m;
  return firstRow.map((_, c) => m.map((row) => row[c] ?? 0).reverse());
}

function createPiece(idx: number): Piece {
  const template = SHAPES[idx] ?? SHAPES[0]!;
  const shape = template.map((r) => [...r]);
  const width = shape[0]?.length ?? 1;
  return { shape, color: COLORS[idx] ?? '#00e5ff', x: Math.floor((COLS - width) / 2), y: 0 };
}

function drawBeveledCell(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, color: string) {
  ctx.fillStyle = color;
  ctx.fillRect(x + 1, y + 1, size - 2, size - 2);
  ctx.fillStyle = 'rgba(255,255,255,0.28)';
  ctx.fillRect(x + 1, y + 1, size - 2, 3);
  ctx.fillRect(x + 1, y + 1, 3, size - 2);
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.fillRect(x + 1, y + size - 4, size - 2, 3);
  ctx.fillRect(x + size - 4, y + 1, 3, size - 2);
}

export function TetrisGame() {
  const { t } = useTranslation('voice');
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const nextCanvasRef = useRef<HTMLCanvasElement>(null);
  const [score, setScore] = useState(0);
  const [lines, setLines] = useState(0);
  const [level, setLevel] = useState(1);
  const [gameOver, setGameOver] = useState(false);
  const [runId, setRunId] = useState(0);
  const [opponentStatus, setOpponentStatus] = useState<{ name: string; score: number; lines: number } | null>(null);
  const pendingGarbageRef = useRef(0);

  const session = useActivityGameStore((s) => s.session);
  const sendMove = useActivityGameStore((s) => s.sendMove);
  const reportScore = useActivityGameStore((s) => s.reportScore);
  const userId = useAuthStore((s) => s.user?.id ?? 'local');
  const userName = useAuthStore((s) => s.user?.displayName || s.user?.username || 'Player');
  const isBattle = Boolean(session && session.role !== 'solo');

  const restart = useCallback(() => {
    setScore(0);
    setLines(0);
    setLevel(1);
    setGameOver(false);
    pendingGarbageRef.current = 0;
    setRunId((r) => r + 1);
  }, []);

  useEffect(() => {
    const unsub = subscribeActivityMove((msg) => {
      if (msg.gameId !== 'tetris' || msg.senderId === userId) return;
      const attack = typeof msg.payload.attack === 'number' ? msg.payload.attack : 0;
      if (attack > 0) {
        pendingGarbageRef.current += Math.min(4, Math.floor(attack));
      }
      if (typeof msg.payload.score === 'number') {
        setOpponentStatus({
          name: typeof msg.payload.name === 'string' ? msg.payload.name : 'Rival',
          score: msg.payload.score,
          lines: typeof msg.payload.lines === 'number' ? msg.payload.lines : 0,
        });
      }
    });
    return unsub;
  }, [userId]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const board: (string | null)[][] = Array.from({ length: ROWS }, () => Array<string | null>(COLS).fill(null));
    let nextIdx = Math.floor(Math.random() * SHAPES.length);
    let current = createPiece(Math.floor(Math.random() * SHAPES.length));
    let curScore = 0;
    let curLines = 0;
    let over = false;
    let lastDrop = performance.now();
    let rafId = 0;

    const drawNextPreview = () => {
      const nc = nextCanvasRef.current;
      if (!nc) return;
      const nctx = nc.getContext('2d');
      if (!nctx) return;
      nctx.fillStyle = '#0f1219';
      nctx.fillRect(0, 0, nc.width, nc.height);
      const preview = createPiece(nextIdx);
      const cellSz = 16;
      const w = (preview.shape[0]?.length ?? 1) * cellSz;
      const h = preview.shape.length * cellSz;
      const ox = Math.floor((nc.width - w) / 2);
      const oy = Math.floor((nc.height - h) / 2);
      for (let r = 0; r < preview.shape.length; r++) {
        const row = preview.shape[r];
        if (!row) continue;
        for (let c = 0; c < row.length; c++) {
          if (row[c]) drawBeveledCell(nctx, ox + c * cellSz, oy + r * cellSz, cellSz, preview.color);
        }
      }
    };
    drawNextPreview();

    const collides = (p: Piece, dx = 0, dy = 0, shape = p.shape) => {
      for (let r = 0; r < shape.length; r++) {
        const row = shape[r];
        if (!row) continue;
        for (let c = 0; c < row.length; c++) {
          if (!row[c]) continue;
          const nx = p.x + c + dx;
          const ny = p.y + r + dy;
          if (nx < 0 || nx >= COLS || ny >= ROWS) return true;
          if (ny >= 0 && board[ny]?.[nx]) return true;
        }
      }
      return false;
    };

    const pushGarbageRows = (count: number) => {
      for (let i = 0; i < count; i++) {
        board.shift();
        const hole = Math.floor(Math.random() * COLS);
        const garbageRow = Array<string | null>(COLS).fill('#64748b');
        garbageRow[hole] = null;
        board.push(garbageRow);
      }
    };

    const mergeAndSpawn = () => {
      for (let r = 0; r < current.shape.length; r++) {
        const row = current.shape[r];
        if (!row) continue;
        for (let c = 0; c < row.length; c++) {
          const targetRow = board[current.y + r];
          if (row[c] && current.y + r >= 0 && targetRow) {
            targetRow[current.x + c] = current.color;
          }
        }
      }
      let cleared = 0;
      for (let r = ROWS - 1; r >= 0; r--) {
        const boardRow = board[r];
        if (boardRow && boardRow.every((cell) => cell !== null)) {
          board.splice(r, 1);
          board.unshift(Array<string | null>(COLS).fill(null));
          cleared++;
          r++;
        }
      }
      if (cleared > 0) {
        const pts = [0, 100, 300, 500, 800][cleared] ?? cleared * 200;
        curScore += pts;
        curLines += cleared;
        setScore(curScore);
        setLines(curLines);
        setLevel(1 + Math.floor(curLines / 5));
        reportScore('tetris', userId, userName, curScore);
        if (isBattle) {
          const attack = cleared >= 2 ? cleared - 1 : 0;
          sendMove({ name: userName, score: curScore, lines: curLines, attack }, userId);
        }
      }
      if (pendingGarbageRef.current > 0) {
        pushGarbageRows(pendingGarbageRef.current);
        pendingGarbageRef.current = 0;
      }
      current = createPiece(nextIdx);
      nextIdx = Math.floor(Math.random() * SHAPES.length);
      drawNextPreview();
      if (collides(current)) {
        over = true;
        setGameOver(true);
        if (curScore > 0) reportScore('tetris', userId, userName, curScore);
      }
    };

    const draw = () => {
      ctx.fillStyle = '#0f1219';
      ctx.fillRect(0, 0, COLS * CELL, ROWS * CELL);

      ctx.strokeStyle = 'rgba(255,255,255,0.045)';
      for (let x = 0; x <= COLS; x++) {
        ctx.beginPath();
        ctx.moveTo(x * CELL, 0);
        ctx.lineTo(x * CELL, ROWS * CELL);
        ctx.stroke();
      }
      for (let y = 0; y <= ROWS; y++) {
        ctx.beginPath();
        ctx.moveTo(0, y * CELL);
        ctx.lineTo(COLS * CELL, y * CELL);
        ctx.stroke();
      }

      for (let r = 0; r < ROWS; r++) {
        const boardRow = board[r];
        if (!boardRow) continue;
        for (let c = 0; c < COLS; c++) {
          const col = boardRow[c];
          if (col) drawBeveledCell(ctx, c * CELL, r * CELL, CELL, col);
        }
      }

      // Ghost piece
      let ghostDy = 0;
      while (!collides(current, 0, ghostDy + 1)) ghostDy++;
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      for (let r = 0; r < current.shape.length; r++) {
        const row = current.shape[r];
        if (!row) continue;
        for (let c = 0; c < row.length; c++) {
          if (row[c]) {
            ctx.fillRect((current.x + c) * CELL + 2, (current.y + r + ghostDy) * CELL + 2, CELL - 4, CELL - 4);
          }
        }
      }

      // Active piece
      for (let r = 0; r < current.shape.length; r++) {
        const row = current.shape[r];
        if (!row) continue;
        for (let c = 0; c < row.length; c++) {
          if (row[c]) drawBeveledCell(ctx, (current.x + c) * CELL, (current.y + r) * CELL, CELL, current.color);
        }
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (over) return;
      if (['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp', ' '].includes(e.key)) e.preventDefault();
      if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
        if (!collides(current, -1, 0)) current.x--;
      } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
        if (!collides(current, 1, 0)) current.x++;
      } else if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') {
        if (!collides(current, 0, 1)) current.y++;
        else mergeAndSpawn();
      } else if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') {
        const rot = rotateMatrix(current.shape);
        if (!collides(current, 0, 0, rot)) current.shape = rot;
        else if (!collides(current, -1, 0, rot)) { current.x--; current.shape = rot; }
        else if (!collides(current, 1, 0, rot)) { current.x++; current.shape = rot; }
      } else if (e.key === ' ') {
        while (!collides(current, 0, 1)) current.y++;
        mergeAndSpawn();
      }
    };

    window.addEventListener('keydown', onKeyDown);

    const loop = (now: number) => {
      const interval = Math.max(95, 520 - Math.floor(curLines / 5) * 45);
      if (!over && now - lastDrop >= interval) {
        if (!collides(current, 0, 1)) current.y++;
        else mergeAndSpawn();
        lastDrop = now;
      }
      draw();
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      cancelAnimationFrame(rafId);
    };
  }, [isBattle, reportScore, runId, sendMove, userId, userName]);

  const opponentId = isBattle ? (session?.role === 'host' ? session.guestId : session?.hostId) : null;
  const opponentLabel = isBattle
    ? (session?.role === 'host' ? (session.guestName ?? t('activities.waitingShort')) : (session?.hostName ?? t('activities.waitingShort')))
    : null;

  return (
    <div className="flex flex-col items-center gap-3 py-1 w-full max-w-[540px]">
      {isBattle && (
        <div className="grid grid-cols-2 gap-2 w-full">
          <PlayerAvatarCard
            userId={userId}
            name={userName}
            active={!gameOver}
            subtitle={t('activities.arcade.score', { value: score })}
          />
          <PlayerAvatarCard
            userId={opponentId}
            name={opponentStatus?.name ?? opponentLabel ?? t('activities.waitingShort')}
            active={Boolean(opponentStatus)}
            accentClass="bg-accent-amber/15 border-accent-amber/60"
            subtitle={
              opponentStatus
                ? `${t('activities.arcade.score', { value: opponentStatus.score })} · ${t('activities.tetris.lines', { value: opponentStatus.lines })}`
                : t('activities.waitingShort')
            }
          />
        </div>
      )}
      <div className="flex items-start gap-4">
        <div className="relative rounded-xl overflow-hidden border-2 border-white/15 shadow-2xl">
          <canvas ref={canvasRef} width={COLS * CELL} height={ROWS * CELL} className="block w-[280px] h-[560px]" />
          {gameOver && (
            <div className="absolute inset-0 bg-black/75 flex flex-col items-center justify-center gap-2">
              <div className="text-base font-bold text-white">{t('activities.arcade.gameOver')}</div>
              <button
                type="button"
                onClick={restart}
                className="px-3 py-1.5 rounded-lg bg-accent-primary hover:bg-accent-primary-hover text-white text-xs font-semibold"
              >
                {t('activities.restart')}
              </button>
            </div>
          )}
        </div>

        {/* Side HUD: Next piece + Stats + Rival Battle status */}
        <div className="flex flex-col gap-2.5 w-[112px]">
          <div className="p-2 rounded-xl bg-surface-base/80 border border-white/[0.08] flex flex-col items-center gap-1.5">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-txt-tertiary">
              {t('activities.tetris.next')}
            </span>
            <canvas ref={nextCanvasRef} width={84} height={64} className="rounded-md block" />
          </div>

          <div className="p-2.5 rounded-xl bg-surface-base/80 border border-white/[0.08] space-y-1 text-xs">
            <div className="font-bold text-txt-primary tabular-nums">{t('activities.arcade.score', { value: score })}</div>
            <div className="text-txt-secondary tabular-nums">{t('activities.tetris.lines', { value: lines })}</div>
            <div className="text-accent-primary font-semibold tabular-nums">{t('activities.tetris.level', { value: level })}</div>
          </div>

          {isBattle && opponentStatus && (
            <div className="p-2 rounded-xl bg-accent-rose/10 border border-accent-rose/35 space-y-0.5 text-[11px]">
              <div className="font-semibold text-accent-rose truncate">{opponentStatus.name}</div>
              <div className="text-txt-primary tabular-nums">{opponentStatus.score}</div>
            </div>
          )}

          <button
            type="button"
            onClick={restart}
            className="w-full py-1.5 rounded-lg bg-surface-base hover:bg-interactive-hover border border-white/[0.08] text-xs font-medium text-txt-primary"
          >
            {t('activities.restart')}
          </button>
        </div>
      </div>

      <TouchDPad showAction actionLabel="⤓" />

      <div className="text-[11px] text-txt-tertiary text-center">
        {t('activities.tetris.controls')}
      </div>
    </div>
  );
}
