import { useEffect, useRef, useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useActivityGameStore } from '../../../stores/activityGameStore';
import { useAuthStore } from '../../../stores/authStore';
import { TouchDPad } from './TouchDPad';

const GRID = 20;
const CELL = 16;

interface Pt {
  x: number;
  y: number;
}

function spawnFood(snake: Pt[]): Pt {
  for (let i = 0; i < 200; i++) {
    const pt = { x: Math.floor(Math.random() * GRID), y: Math.floor(Math.random() * GRID) };
    if (!snake.some((s) => s.x === pt.x && s.y === pt.y)) return pt;
  }
  return { x: 0, y: 0 };
}

export function SnakeGame() {
  const { t } = useTranslation('voice');
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [score, setScore] = useState(0);
  const [gameOver, setGameOver] = useState(false);
  const [runId, setRunId] = useState(0);

  const reportScore = useActivityGameStore((s) => s.reportScore);
  const userId = useAuthStore((s) => s.user?.id ?? 'local');
  const userName = useAuthStore((s) => s.user?.displayName || s.user?.username || 'Player');

  const restart = useCallback(() => {
    setScore(0);
    setGameOver(false);
    setRunId((r) => r + 1);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let snake: Pt[] = [{ x: 10, y: 10 }, { x: 9, y: 10 }, { x: 8, y: 10 }];
    let dir: Pt = { x: 1, y: 0 };
    let nextDir: Pt = { x: 1, y: 0 };
    let food = spawnFood(snake);
    let curScore = 0;
    let over = false;
    let lastTick = performance.now();
    let rafId = 0;

    const onKeyDown = (e: KeyboardEvent) => {
      if (['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp'].includes(e.key)) {
        e.preventDefault();
      }
      if ((e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') && dir.y === 0) nextDir = { x: 0, y: -1 };
      else if ((e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') && dir.y === 0) nextDir = { x: 0, y: 1 };
      else if ((e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') && dir.x === 0) nextDir = { x: -1, y: 0 };
      else if ((e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') && dir.x === 0) nextDir = { x: 1, y: 0 };
    };
    window.addEventListener('keydown', onKeyDown);

    const draw = () => {
      ctx.fillStyle = '#0d1410';
      ctx.fillRect(0, 0, GRID * CELL, GRID * CELL);

      ctx.strokeStyle = 'rgba(255,255,255,0.04)';
      for (let i = 0; i <= GRID; i++) {
        ctx.beginPath();
        ctx.moveTo(i * CELL, 0);
        ctx.lineTo(i * CELL, GRID * CELL);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, i * CELL);
        ctx.lineTo(GRID * CELL, i * CELL);
        ctx.stroke();
      }

      // Apple
      ctx.fillStyle = '#ff5252';
      ctx.beginPath();
      ctx.arc(food.x * CELL + CELL / 2, food.y * CELL + CELL / 2, CELL * 0.38, 0, Math.PI * 2);
      ctx.fill();

      // Snake
      snake.forEach((seg, i) => {
        ctx.fillStyle = i === 0 ? '#69f0ae' : '#00c853';
        ctx.fillRect(seg.x * CELL + 1, seg.y * CELL + 1, CELL - 2, CELL - 2);
      });
    };

    const loop = (now: number) => {
      const speedMs = Math.max(60, 145 - Math.floor(curScore / 50) * 6);
      if (!over && now - lastTick >= speedMs) {
        lastTick = now;
        dir = nextDir;
        const first = snake[0];
        if (!first) return;
        const head = { x: first.x + dir.x, y: first.y + dir.y };
        if (
          head.x < 0 ||
          head.x >= GRID ||
          head.y < 0 ||
          head.y >= GRID ||
          snake.some((s) => s.x === head.x && s.y === head.y)
        ) {
          over = true;
          setGameOver(true);
          if (curScore > 0) reportScore('snake', userId, userName, curScore);
        } else {
          snake = [head, ...snake];
          if (head.x === food.x && head.y === food.y) {
            curScore += 10;
            setScore(curScore);
            reportScore('snake', userId, userName, curScore);
            food = spawnFood(snake);
          } else {
            snake.pop();
          }
        }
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
      <div className="flex items-center justify-between w-full max-w-[320px] text-xs">
        <span className="font-semibold text-txt-primary tabular-nums">
          {t('activities.arcade.score', { value: score })}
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
        <canvas ref={canvasRef} width={GRID * CELL} height={GRID * CELL} className="block" />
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

      <TouchDPad />

      <div className="text-[11px] text-txt-tertiary text-center">
        {t('activities.snake.controls')}
      </div>
    </div>
  );
}
