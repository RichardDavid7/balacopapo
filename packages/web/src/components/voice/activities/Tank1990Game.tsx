import { useEffect, useRef, useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useActivityGameStore } from '../../../stores/activityGameStore';
import { useAuthStore } from '../../../stores/authStore';
import { TouchDPad } from './TouchDPad';

const GRID = 13;
const TILE = 28;
const SIZE = GRID * TILE;

// 0=empty, 1=brick (destructible), 2=steel (indestructible), 3=base eagle
function createArena(): number[][] {
  const m = Array.from({ length: GRID }, () => Array<number>(GRID).fill(0));
  const bricks: [number, number][] = [
    [1, 1], [2, 1], [3, 1], [1, 3], [2, 3], [3, 3],
    [1, 5], [2, 5], [1, 7], [2, 7], [1, 9], [2, 9], [3, 9], [1, 11], [2, 11], [3, 11],
    [5, 2], [5, 3], [5, 9], [5, 10],
    [6, 5], [6, 7], [7, 2], [7, 3], [7, 6], [7, 9], [7, 10],
    [9, 1], [9, 2], [9, 10], [9, 11],
    [11, 5], [11, 6], [11, 7], [12, 5], [12, 7],
  ];
  for (const [r, c] of bricks) {
    const row = m[r];
    if (row) row[c] = 1;
  }
  const steel: [number, number][] = [[4, 6], [6, 0], [6, 12], [8, 5], [8, 7]];
  for (const [r, c] of steel) {
    const row = m[r];
    if (row) row[c] = 2;
  }
  const baseRow = m[12];
  if (baseRow) baseRow[6] = 3; // Base eagle
  return m;
}

type Dir = 0 | 1 | 2 | 3; // 0=up, 1=right, 2=down, 3=left
const DX: Record<Dir, number> = { 0: 0, 1: 1, 2: 0, 3: -1 };
const DY: Record<Dir, number> = { 0: -1, 1: 0, 2: 1, 3: 0 };

interface Tank {
  x: number;
  y: number;
  dir: Dir;
  enemy: boolean;
  cd: number;
  turnTimer: number;
}

interface Shell {
  x: number;
  y: number;
  dir: Dir;
  enemy: boolean;
}

export function Tank1990Game() {
  const { t } = useTranslation('voice');
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [score, setScore] = useState(0);
  const [lives, setLives] = useState(3);
  const [gameOver, setGameOver] = useState(false);
  const [runId, setRunId] = useState(0);

  const reportScore = useActivityGameStore((s) => s.reportScore);
  const userId = useAuthStore((s) => s.user?.id ?? 'local');
  const userName = useAuthStore((s) => s.user?.displayName || s.user?.username || 'Player');

  const restart = useCallback(() => {
    setScore(0);
    setLives(3);
    setGameOver(false);
    setRunId((r) => r + 1);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const map = createArena();
    const keys = new Set<string>();
    const player: Tank = { x: 4 * TILE + 4, y: 12 * TILE + 4, dir: 0, enemy: false, cd: 0, turnTimer: 0 };
    const enemies: Tank[] = [];
    const shells: Shell[] = [];
    let curScore = 0;
    let curLives = 3;
    let over = false;
    let spawnTimer = 30;
    let rafId = 0;

    const TANK_SIZE = 20;

    const blocked = (x: number, y: number) => {
      if (x < 0 || y < 0 || x + TANK_SIZE > SIZE || y + TANK_SIZE > SIZE) return true;
      const pts: readonly [number, number][] = [
        [x + 1, y + 1],
        [x + TANK_SIZE - 1, y + 1],
        [x + 1, y + TANK_SIZE - 1],
        [x + TANK_SIZE - 1, y + TANK_SIZE - 1],
      ];
      for (const [px, py] of pts) {
        const r = Math.floor(py / TILE);
        const c = Math.floor(px / TILE);
        if (r < 0 || r >= GRID || c < 0 || c >= GRID) return true;
        if ((map[r]?.[c] ?? 0) !== 0) return true;
      }
      return false;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp', ' '].includes(e.key)) e.preventDefault();
      keys.add(e.key.toLowerCase());
    };
    const onKeyUp = (e: KeyboardEvent) => keys.delete(e.key.toLowerCase());
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    const drawTank = (tk: Tank) => {
      ctx.save();
      ctx.translate(tk.x + TANK_SIZE / 2, tk.y + TANK_SIZE / 2);
      ctx.rotate((tk.dir * Math.PI) / 2);
      ctx.fillStyle = tk.enemy ? '#e53935' : '#fbc02d';
      ctx.fillRect(-9, -9, 18, 18);
      ctx.fillStyle = tk.enemy ? '#b71c1c' : '#f57f17';
      ctx.fillRect(-10, -9, 3, 18);
      ctx.fillRect(7, -9, 3, 18);
      // Turret + barrel
      ctx.fillStyle = tk.enemy ? '#ffcdd2' : '#fff59d';
      ctx.fillRect(-4, -4, 8, 8);
      ctx.fillRect(-2, -13, 4, 10);
      ctx.restore();
    };

    const loop = () => {
      if (!over) {
        // Player movement
        const pSpeed = 2.0;
        let moveDir: Dir | null = null;
        if (keys.has('arrowup') || keys.has('w')) moveDir = 0;
        else if (keys.has('arrowright') || keys.has('d')) moveDir = 1;
        else if (keys.has('arrowdown') || keys.has('s')) moveDir = 2;
        else if (keys.has('arrowleft') || keys.has('a')) moveDir = 3;

        if (moveDir !== null) {
          player.dir = moveDir;
          const nx = player.x + DX[moveDir] * pSpeed;
          const ny = player.y + DY[moveDir] * pSpeed;
          if (!blocked(nx, ny)) {
            player.x = nx;
            player.y = ny;
          }
        }
        if (player.cd > 0) player.cd--;
        if (keys.has(' ') && player.cd <= 0) {
          player.cd = 18;
          shells.push({
            x: player.x + TANK_SIZE / 2 + DX[player.dir] * 12,
            y: player.y + TANK_SIZE / 2 + DY[player.dir] * 12,
            dir: player.dir,
            enemy: false,
          });
        }

        // Spawn enemy tanks (max 4 on field)
        spawnTimer--;
        if (spawnTimer <= 0 && enemies.length < 4) {
          spawnTimer = 110;
          const spawnCols = [0, 6, 12];
          const col = spawnCols[Math.floor(Math.random() * spawnCols.length)] ?? 0;
          enemies.push({
            x: col * TILE + 4,
            y: 4,
            dir: 2,
            enemy: true,
            cd: 50,
            turnTimer: 40,
          });
        }

        // Enemy AI
        for (const en of enemies) {
          const eSpeed = 1.25;
          const nx = en.x + DX[en.dir] * eSpeed;
          const ny = en.y + DY[en.dir] * eSpeed;
          en.turnTimer--;
          if (blocked(nx, ny) || en.turnTimer <= 0) {
            en.dir = Math.floor(Math.random() * 4) as Dir;
            en.turnTimer = 35 + Math.floor(Math.random() * 55);
          } else {
            en.x = nx;
            en.y = ny;
          }
          en.cd--;
          if (en.cd <= 0) {
            en.cd = 65 + Math.floor(Math.random() * 45);
            shells.push({
              x: en.x + TANK_SIZE / 2 + DX[en.dir] * 12,
              y: en.y + TANK_SIZE / 2 + DY[en.dir] * 12,
              dir: en.dir,
              enemy: true,
            });
          }
        }

        // Shells
        for (let i = shells.length - 1; i >= 0; i--) {
          const sh = shells[i];
          if (!sh) continue;
          sh.x += DX[sh.dir] * 4.5;
          sh.y += DY[sh.dir] * 4.5;
          if (sh.x < 0 || sh.x >= SIZE || sh.y < 0 || sh.y >= SIZE) {
            shells.splice(i, 1);
            continue;
          }
          const r = Math.floor(sh.y / TILE);
          const c = Math.floor(sh.x / TILE);
          const mapRow = map[r];
          const tileVal = mapRow?.[c] ?? 0;
          if (tileVal === 1 && mapRow) {
            mapRow[c] = 0;
            shells.splice(i, 1);
            continue;
          } else if (tileVal === 2) {
            shells.splice(i, 1);
            continue;
          } else if (tileVal === 3 && mapRow) {
            mapRow[c] = 0;
            over = true;
            setGameOver(true);
            if (curScore > 0) reportScore('tank1990', userId, userName, curScore);
            shells.splice(i, 1);
            continue;
          }

          if (sh.enemy) {
            if (
              sh.x > player.x &&
              sh.x < player.x + TANK_SIZE &&
              sh.y > player.y &&
              sh.y < player.y + TANK_SIZE
            ) {
              shells.splice(i, 1);
              curLives--;
              setLives(curLives);
              if (curLives <= 0) {
                over = true;
                setGameOver(true);
                if (curScore > 0) reportScore('tank1990', userId, userName, curScore);
              } else {
                player.x = 4 * TILE + 4;
                player.y = 12 * TILE + 4;
                player.dir = 0;
              }
            }
          } else {
            for (let j = enemies.length - 1; j >= 0; j--) {
              const en = enemies[j];
              if (!en) continue;
              if (sh.x > en.x && sh.x < en.x + TANK_SIZE && sh.y > en.y && sh.y < en.y + TANK_SIZE) {
                shells.splice(i, 1);
                enemies.splice(j, 1);
                curScore += 100;
                setScore(curScore);
                reportScore('tank1990', userId, userName, curScore);
                break;
              }
            }
          }
        }
      }

      // Render arena
      ctx.fillStyle = '#111318';
      ctx.fillRect(0, 0, SIZE, SIZE);

      for (let r = 0; r < GRID; r++) {
        const mapRow = map[r];
        if (!mapRow) continue;
        for (let c = 0; c < GRID; c++) {
          const cell = mapRow[c] ?? 0;
          if (cell === 1) {
            ctx.fillStyle = '#b8532a';
            ctx.fillRect(c * TILE + 1, r * TILE + 1, TILE - 2, TILE - 2);
            ctx.strokeStyle = '#6d2f15';
            ctx.strokeRect(c * TILE + 1, r * TILE + 1, TILE - 2, TILE / 2);
          } else if (cell === 2) {
            ctx.fillStyle = '#90a4ae';
            ctx.fillRect(c * TILE + 1, r * TILE + 1, TILE - 2, TILE - 2);
            ctx.fillStyle = '#cfd8dc';
            ctx.fillRect(c * TILE + 5, r * TILE + 5, TILE - 10, TILE - 10);
          } else if (cell === 3) {
            // Base eagle
            ctx.fillStyle = '#ffd54f';
            ctx.beginPath();
            ctx.moveTo(c * TILE + TILE / 2, r * TILE + 3);
            ctx.lineTo(c * TILE + TILE - 3, r * TILE + TILE - 4);
            ctx.lineTo(c * TILE + 3, r * TILE + TILE - 4);
            ctx.closePath();
            ctx.fill();
          }
        }
      }

      drawTank(player);
      for (const en of enemies) drawTank(en);

      ctx.fillStyle = '#ffffff';
      for (const sh of shells) {
        ctx.fillRect(sh.x - 2, sh.y - 2, 4, 4);
      }

      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      cancelAnimationFrame(rafId);
    };
  }, [reportScore, runId, userId, userName]);

  return (
    <div className="flex flex-col items-center gap-3 py-1">
      <div className="flex items-center justify-between w-full max-w-[364px] text-xs">
        <span className="font-semibold text-txt-primary tabular-nums">
          {t('activities.arcade.score', { value: score })}
        </span>
        <span className="text-accent-amber font-semibold tabular-nums">
          {/* i18n-check: allow-literal universal star life icons */}
          {'★'.repeat(Math.max(0, lives))}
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
        <canvas ref={canvasRef} width={SIZE} height={SIZE} className="block" />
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

      <TouchDPad showAction actionLabel="🔥" />

      <div className="text-[11px] text-txt-tertiary text-center">
        {t('activities.tank1990.controls')}
      </div>
    </div>
  );
}
