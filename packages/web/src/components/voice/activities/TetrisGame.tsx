import { useEffect, useRef, useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useActivityGameStore } from '../../../stores/activityGameStore';
import { useAuthStore } from '../../../stores/authStore';
import { TouchDPad } from './TouchDPad';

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

function randomPiece(): Piece {
  const idx = Math.floor(Math.random() * SHAPES.length);
  const template = SHAPES[idx] ?? SHAPES[0]!;
  const shape = template.map((r) => [...r]);
  const width = shape[0]?.length ?? 1;
  return { shape, color: COLORS[idx] ?? '#00e5ff', x: Math.floor((COLS - width) / 2), y: 0 };
}

export function TetrisGame() {
  const { t } = useTranslation('voice');
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [score, setScore] = useState(0);
  const [lines, setLines] = useState(0);
  const [gameOver, setGameOver] = useState(false);
  const [runId, setRunId] = useState(0);

  const reportScore = useActivityGameStore((s) => s.reportScore);
  const userId = useAuthStore((s) => s.user?.id ?? 'local');
  const userName = useAuthStore((s) => s.user?.displayName || s.user?.username || 'Player');

  const restart = useCallback(() => {
    setScore(0);
    setLines(0);
    setGameOver(false);
    setRunId((r) => r + 1);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const board: (string | null)[][] = Array.from({ length: ROWS }, () => Array<string | null>(COLS).fill(null));
    let current = randomPiece();
    let curScore = 0;
    let curLines = 0;
    let over = false;
    let lastDrop = performance.now();
    let rafId = 0;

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
        reportScore('tetris', userId, userName, curScore);
      }
      current = randomPiece();
      if (collides(current)) {
        over = true;
        setGameOver(true);
        if (curScore > 0) reportScore('tetris', userId, userName, curScore);
      }
    };

    const draw = () => {
      ctx.fillStyle = '#0f1219';
      ctx.fillRect(0, 0, COLS * CELL, ROWS * CELL);

      ctx.strokeStyle = 'rgba(255,255,255,0.05)';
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
          if (col) {
            ctx.fillStyle = col;
            ctx.fillRect(c * CELL + 1, r * CELL + 1, CELL - 2, CELL - 2);
          }
        }
      }

      // Ghost piece
      let ghostDy = 0;
      while (!collides(current, 0, ghostDy + 1)) ghostDy++;
      ctx.fillStyle = 'rgba(255,255,255,0.14)';
      for (let r = 0; r < current.shape.length; r++) {
        const row = current.shape[r];
        if (!row) continue;
        for (let c = 0; c < row.length; c++) {
          if (row[c]) {
            ctx.fillRect((current.x + c) * CELL + 1, (current.y + r + ghostDy) * CELL + 1, CELL - 2, CELL - 2);
          }
        }
      }

      // Active piece
      ctx.fillStyle = current.color;
      for (let r = 0; r < current.shape.length; r++) {
        const row = current.shape[r];
        if (!row) continue;
        for (let c = 0; c < row.length; c++) {
          if (row[c]) {
            ctx.fillRect((current.x + c) * CELL + 1, (current.y + r) * CELL + 1, CELL - 2, CELL - 2);
          }
        }
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (over) return;
      if (['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp', ' '].includes(e.key)) {
        e.preventDefault();
      }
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
      const interval = Math.max(110, 560 - Math.floor(curLines / 5) * 45);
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
  }, [reportScore, runId, userId, userName]);

  return (
    <div className="flex flex-col items-center gap-3 py-1">
      <div className="flex items-center justify-between w-full max-w-[260px] text-xs">
        <span className="font-semibold text-txt-primary tabular-nums">
          {t('activities.arcade.score', { value: score })}
        </span>
        <span className="text-txt-tertiary tabular-nums">
          {t('activities.tetris.lines', { value: lines })}
        </span>
        <button
          type="button"
          onClick={restart}
          className="px-2 py-1 rounded bg-surface-base hover:bg-interactive-hover text-txt-primary font-medium"
        >
          {t('activities.restart')}
        </button>
      </div>

      <div className="relative rounded-lg overflow-hidden border border-white/10 shadow-lg">
        <canvas ref={canvasRef} width={COLS * CELL} height={ROWS * CELL} className="block" />
        {gameOver && (
          <div className="absolute inset-0 bg-black/70 flex flex-col items-center justify-center gap-2">
            <div className="text-base font-bold text-white">{t('activities.arcade.gameOver')}</div>
            <button
              type="button"
              onClick={restart}
              className="px-3 py-1.5 rounded-md bg-accent-primary hover:bg-accent-primary-hover text-white text-xs font-medium"
            >
              {t('activities.restart')}
            </button>
          </div>
        )}
      </div>

      <TouchDPad showAction actionLabel="⤓" />

      <div className="text-[11px] text-txt-tertiary text-center">
        {t('activities.tetris.controls')}
      </div>
    </div>
  );
}
