import { useEffect, useRef, useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useActivityGameStore,
  subscribeActivityMove,
} from '../../../stores/activityGameStore';
import { useAuthStore } from '../../../stores/authStore';
import { TouchDPad } from './TouchDPad';
import { PlayerAvatarCard } from './PlayerAvatarBadge';

const GRID = 26;
const CELL = 16;
const CANVAS_SIZE = GRID * CELL;

const SNAKE_PALETTES = [
  { head: '#69f0ae', body: '#00e676', glow: 'rgba(0,230,118,0.45)' },   // Neon Lime
  { head: '#40c4ff', body: '#00b0ff', glow: 'rgba(0,176,255,0.45)' },   // Neon Cyan
  { head: '#ff80ab', body: '#f50057', glow: 'rgba(245,0,87,0.45)' },    // Neon Magenta
  { head: '#ffd740', body: '#ffab00', glow: 'rgba(255,171,0,0.45)' },   // Neon Amber
  { head: '#ea80fc', body: '#d500f9', glow: 'rgba(213,0,249,0.45)' },   // Neon Violet
  { head: '#ff9e80', body: '#ff3d00', glow: 'rgba(255,61,0,0.45)' },    // Neon Coral
] as const;

interface Pt {
  x: number;
  y: number;
}

interface RemoteSnake {
  userId: string;
  name: string;
  colorIdx: number;
  segments: Pt[];
  score: number;
  updatedAt: number;
}

function hashColorIdx(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h % SNAKE_PALETTES.length;
}

function spawnFood(occupied: Pt[]): Pt {
  for (let i = 0; i < 200; i++) {
    const pt = { x: Math.floor(Math.random() * GRID), y: Math.floor(Math.random() * GRID) };
    if (!occupied.some((s) => s.x === pt.x && s.y === pt.y)) return pt;
  }
  return { x: 13, y: 13 };
}

export function SnakeGame() {
  const { t } = useTranslation('voice');
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [score, setScore] = useState(0);
  const [gameOver, setGameOver] = useState(false);
  const [runId, setRunId] = useState(0);
  const [peerCount, setPeerCount] = useState(0);

  const session = useActivityGameStore((s) => s.session);
  const sendMove = useActivityGameStore((s) => s.sendMove);
  const reportScore = useActivityGameStore((s) => s.reportScore);
  const userId = useAuthStore((s) => s.user?.id ?? 'local');
  const userName = useAuthStore((s) => s.user?.displayName || s.user?.username || 'Player');

  const isOnline = Boolean(session && session.role !== 'solo');
  const myColorIdx = hashColorIdx(userId);
  const myPalette = SNAKE_PALETTES[myColorIdx] ?? SNAKE_PALETTES[0];
  const remotesRef = useRef<Map<string, RemoteSnake>>(new Map());

  const restart = useCallback(() => {
    setScore(0);
    setGameOver(false);
    setRunId((r) => r + 1);
  }, []);

  useEffect(() => {
    const unsub = subscribeActivityMove((msg) => {
      if (msg.gameId !== 'snake' || msg.senderId === userId) return;
      const rawSegs = msg.payload.segments;
      if (!Array.isArray(rawSegs)) return;
      const segs: Pt[] = [];
      for (const item of rawSegs) {
        if (Array.isArray(item) && typeof item[0] === 'number' && typeof item[1] === 'number') {
          segs.push({ x: item[0], y: item[1] });
        }
      }
      const rName = typeof msg.payload.name === 'string' ? msg.payload.name : 'Peer';
      const rColor = typeof msg.payload.colorIdx === 'number'
        ? Math.abs(Math.floor(msg.payload.colorIdx)) % SNAKE_PALETTES.length
        : (myColorIdx + 1) % SNAKE_PALETTES.length;
      const rScore = typeof msg.payload.score === 'number' ? msg.payload.score : 0;
      // Ensure distinct color from local player
      const distinctColor = rColor === myColorIdx ? (rColor + 1) % SNAKE_PALETTES.length : rColor;
      remotesRef.current.set(msg.senderId, {
        userId: msg.senderId,
        name: rName,
        colorIdx: distinctColor,
        segments: segs,
        score: rScore,
        updatedAt: Date.now(),
      });
      setPeerCount(remotesRef.current.size);
    });
    return unsub;
  }, [myColorIdx, userId]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const startX = session?.role === 'guest' ? 20 : 6;
    const startDir: Pt = session?.role === 'guest' ? { x: -1, y: 0 } : { x: 1, y: 0 };
    let snake: Pt[] = [
      { x: startX, y: 13 },
      { x: startX - startDir.x, y: 13 },
      { x: startX - startDir.x * 2, y: 13 },
      { x: startX - startDir.x * 3, y: 13 },
    ];
    let dir: Pt = startDir;
    // Input queue buffers up to 2 rapid key presses so fast turns never get dropped!
    const dirQueue: Pt[] = [];
    let boosting = false;

    // Colorful AI bot snake in solo mode (VenomExtreme / Slither vibe!)
    let botSnake: Pt[] = !isOnline
      ? [{ x: 19, y: 6 }, { x: 20, y: 6 }, { x: 21, y: 6 }, { x: 22, y: 6 }]
      : [];
    let botDir: Pt = { x: -1, y: 0 };
    const botColorIdx = (myColorIdx + 2) % SNAKE_PALETTES.length;

    const foods: Pt[] = [spawnFood(snake), spawnFood(snake), spawnFood(snake)];
    let goldenFood: Pt | null = null;
    let curScore = 0;
    let over = false;
    let lastTick = performance.now();
    let rafId = 0;

    const queueDir = (nx: number, ny: number) => {
      const refDir = dirQueue[dirQueue.length - 1] ?? dir;
      if (refDir.x + nx === 0 && refDir.y + ny === 0) return; // no 180 reversal
      if (refDir.x === nx && refDir.y === ny) return;
      if (dirQueue.length < 2) dirQueue.push({ x: nx, y: ny });
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp', ' '].includes(e.key)) e.preventDefault();
      const k = e.key.toLowerCase();
      if (k === 'arrowup' || k === 'w') queueDir(0, -1);
      else if (k === 'arrowdown' || k === 's') queueDir(0, 1);
      else if (k === 'arrowleft' || k === 'a') queueDir(-1, 0);
      else if (k === 'arrowright' || k === 'd') queueDir(1, 0);
      else if (k === ' ' || k === 'shift') boosting = true;
    };
    const onKeyUp = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (k === ' ' || k === 'shift') boosting = false;
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    const drawSnake = (
      segs: Pt[],
      pal: { head: string; body: string; glow: string },
      label?: string,
    ) => {
      if (segs.length === 0) return;
      ctx.save();
      ctx.shadowColor = pal.glow;
      ctx.shadowBlur = 10;
      for (let i = segs.length - 1; i >= 0; i--) {
        const s = segs[i];
        if (!s) continue;
        const cx = s.x * CELL + CELL / 2;
        const cy = s.y * CELL + CELL / 2;
        const r = i === 0 ? CELL * 0.48 : CELL * 0.42;
        ctx.fillStyle = i === 0 ? pal.head : pal.body;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
      }
      // Eyes on head
      const h = segs[0];
      if (h) {
        ctx.shadowBlur = 0;
        ctx.fillStyle = '#09090b';
        ctx.beginPath();
        ctx.arc(h.x * CELL + CELL * 0.35, h.y * CELL + CELL * 0.38, 2.2, 0, Math.PI * 2);
        ctx.arc(h.x * CELL + CELL * 0.65, h.y * CELL + CELL * 0.38, 2.2, 0, Math.PI * 2);
        ctx.fill();
        if (label) {
          ctx.font = 'bold 10px system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillStyle = '#ffffff';
          ctx.fillText(label.slice(0, 12), h.x * CELL + CELL / 2, h.y * CELL - 4);
        }
      }
      ctx.restore();
    };

    const draw = () => {
      ctx.fillStyle = '#090d14';
      ctx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);

      // Subtle neon grid
      ctx.strokeStyle = 'rgba(255,255,255,0.035)';
      for (let i = 0; i <= GRID; i++) {
        ctx.beginPath();
        ctx.moveTo(i * CELL, 0);
        ctx.lineTo(i * CELL, CANVAS_SIZE);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, i * CELL);
        ctx.lineTo(CANVAS_SIZE, i * CELL);
        ctx.stroke();
      }

      // Apples
      for (const f of foods) {
        ctx.save();
        ctx.shadowColor = 'rgba(255,82,82,0.7)';
        ctx.shadowBlur = 8;
        ctx.fillStyle = '#ff5252';
        ctx.beginPath();
        ctx.arc(f.x * CELL + CELL / 2, f.y * CELL + CELL / 2, CELL * 0.34, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      if (goldenFood) {
        ctx.save();
        ctx.shadowColor = 'rgba(255,215,64,0.9)';
        ctx.shadowBlur = 12;
        ctx.fillStyle = '#ffd740';
        ctx.beginPath();
        ctx.arc(goldenFood.x * CELL + CELL / 2, goldenFood.y * CELL + CELL / 2, CELL * 0.42, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Remote multiplayer snakes (each in their own distinct neon color!)
      const now = Date.now();
      for (const [uid, rs] of remotesRef.current) {
        if (now - rs.updatedAt > 6000) {
          remotesRef.current.delete(uid);
          continue;
        }
        const pal = SNAKE_PALETTES[rs.colorIdx] ?? SNAKE_PALETTES[1];
        drawSnake(rs.segments, pal, rs.name);
      }

      // Solo AI rival snake
      if (!isOnline && botSnake.length > 0) {
        const botPal = SNAKE_PALETTES[botColorIdx] ?? SNAKE_PALETTES[2];
        drawSnake(botSnake, botPal, 'Bot');
      }

      // Local player snake
      drawSnake(snake, myPalette, userName);
    };

    const loop = (now: number) => {
      // Snappy responsive speed (faster than before + Space boost!)
      const baseMs = Math.max(58, 105 - Math.floor(curScore / 60) * 4);
      const speedMs = boosting ? Math.max(44, Math.floor(baseMs * 0.65)) : baseMs;

      if (!over && now - lastTick >= speedMs) {
        lastTick = now;
        const queued = dirQueue.shift();
        if (queued) dir = queued;

        const first = snake[0];
        if (!first) return;
        const head = { x: first.x + dir.x, y: first.y + dir.y };

        const hitWall = head.x < 0 || head.x >= GRID || head.y < 0 || head.y >= GRID;
        const hitSelf = snake.some((s) => s.x === head.x && s.y === head.y);
        const hitRemote = Array.from(remotesRef.current.values()).some((rs) =>
          rs.segments.some((s) => s.x === head.x && s.y === head.y),
        );
        const hitBot = !isOnline && botSnake.some((s) => s.x === head.x && s.y === head.y);

        if (hitWall || hitSelf || hitRemote || hitBot) {
          over = true;
          setGameOver(true);
          if (curScore > 0) reportScore('snake', userId, userName, curScore);
        } else {
          snake = [head, ...snake];
          const eatenIdx = foods.findIndex((f) => f.x === head.x && f.y === head.y);
          if (eatenIdx >= 0) {
            curScore += 10;
            setScore(curScore);
            reportScore('snake', userId, userName, curScore);
            foods[eatenIdx] = spawnFood([...snake, ...botSnake]);
            if (!goldenFood && Math.random() < 0.25) {
              goldenFood = spawnFood([...snake, ...botSnake, ...foods]);
            }
          } else if (goldenFood && head.x === goldenFood.x && head.y === goldenFood.y) {
            curScore += 30;
            setScore(curScore);
            reportScore('snake', userId, userName, curScore);
            goldenFood = null;
          } else {
            snake.pop();
          }

          if (isOnline) {
            sendMove(
              {
                name: userName,
                colorIdx: myColorIdx,
                score: curScore,
                segments: snake.slice(0, 60).map((s) => [s.x, s.y]),
              },
              userId,
            );
          }
        }

        // Move solo AI rival snake
        if (!isOnline && botSnake.length > 0) {
          const bh = botSnake[0];
          const targetFood = foods[0];
          if (bh && targetFood) {
            const possible: Pt[] = [
              { x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 },
            ].filter((d) => {
              if (d.x + botDir.x === 0 && d.y + botDir.y === 0) return false;
              const nx = bh.x + d.x;
              const ny = bh.y + d.y;
              if (nx < 0 || nx >= GRID || ny < 0 || ny >= GRID) return false;
              if (botSnake.some((s) => s.x === nx && s.y === ny)) return false;
              if (snake.some((s) => s.x === nx && s.y === ny)) return false;
              return true;
            });
            possible.sort(
              (a, b) =>
                Math.hypot(bh.x + a.x - targetFood.x, bh.y + a.y - targetFood.y) -
                Math.hypot(bh.x + b.x - targetFood.x, bh.y + b.y - targetFood.y),
            );
            const chosen = possible[0];
            if (chosen) {
              botDir = chosen;
              const nextBh = { x: bh.x + botDir.x, y: bh.y + botDir.y };
              botSnake = [nextBh, ...botSnake];
              const botAte = foods.findIndex((f) => f.x === nextBh.x && f.y === nextBh.y);
              if (botAte >= 0) {
                foods[botAte] = spawnFood([...snake, ...botSnake]);
              } else {
                botSnake.pop();
              }
            } else {
              // Bot crashed — respawn rival!
              botSnake = [{ x: 20, y: 5 }, { x: 21, y: 5 }, { x: 22, y: 5 }];
              botDir = { x: -1, y: 0 };
            }
          }
        }
      }

      draw();
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      cancelAnimationFrame(rafId);
    };
  }, [isOnline, myColorIdx, myPalette, reportScore, runId, sendMove, session?.role, userId, userName]);

  return (
    <div className="flex flex-col items-center gap-3 py-1 w-full max-w-[540px]">
      <div className="flex items-center gap-2 w-full">
        <PlayerAvatarCard
          userId={userId}
          name={userName}
          active={!gameOver}
          className="flex-1"
          roleBadge={
            <span
              className="w-3.5 h-3.5 rounded-full ring-2 ring-surface-channel"
              style={{ backgroundColor: myPalette.body }}
            />
          }
          subtitle={t('activities.arcade.score', { value: score })}
          trailing={
            isOnline ? (
              <span className="px-1.5 py-0.5 rounded bg-status-online/15 text-status-online text-[10px] font-semibold">
                {t('activities.onlineCount', { players: peerCount + 1 })}
              </span>
            ) : undefined
          }
        />
        <button
          type="button"
          onClick={restart}
          className="px-3 py-2 rounded-xl bg-surface-base hover:bg-interactive-hover border border-white/[0.08] text-xs text-txt-primary font-medium shrink-0"
        >
          {t('activities.restart')}
        </button>
      </div>

      <div className="relative rounded-xl overflow-hidden border-2 border-white/15 shadow-2xl">
        <canvas ref={canvasRef} width={CANVAS_SIZE} height={CANVAS_SIZE} className="block w-[500px] max-w-full h-auto" />
        {gameOver && (
          <div className="absolute inset-0 bg-black/75 flex flex-col items-center justify-center gap-2.5">
            <div className="text-lg font-bold text-white">{t('activities.arcade.gameOver')}</div>
            <div className="text-xs text-accent-amber font-semibold">
              {t('activities.arcade.score', { value: score })}
            </div>
            <button
              type="button"
              onClick={restart}
              className="px-4 py-1.5 rounded-lg bg-accent-primary hover:bg-accent-primary-hover text-white text-xs font-semibold"
            >
              {t('activities.restart')}
            </button>
          </div>
        )}
      </div>

      <TouchDPad showAction actionLabel="⚡" />

      <div className="text-[11px] text-txt-tertiary text-center">
        {t('activities.snake.controls')}
      </div>
    </div>
  );
}
