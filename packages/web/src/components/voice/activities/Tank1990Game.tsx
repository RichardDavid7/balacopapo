import { useEffect, useRef, useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useActivityGameStore,
  subscribeActivityMove,
} from '../../../stores/activityGameStore';
import { useAuthStore } from '../../../stores/authStore';
import { TouchDPad } from './TouchDPad';
import { PlayerAvatarCard } from './PlayerAvatarBadge';

const GRID = 13;
const TILE = 28;
const SIZE = GRID * TILE;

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
  if (baseRow) baseRow[6] = 3;
  return m;
}

type Dir = 0 | 1 | 2 | 3;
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

interface AllyTank {
  userId: string;
  x: number;
  y: number;
  dir: Dir;
  name: string;
  color: string;
  updatedAt: number;
}

const ALLY_TANK_COLORS = ['#29b6f6', '#4ade80', '#f472b6', '#c084fc'];

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  color: string;
}

export function Tank1990Game() {
  const { t } = useTranslation('voice');
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [score, setScore] = useState(0);
  const [lives, setLives] = useState(3);
  const [gameOver, setGameOver] = useState(false);
  const [versusMode, setVersusMode] = useState(false);
  const [runId, setRunId] = useState(0);

  const session = useActivityGameStore((s) => s.session);
  const sendMove = useActivityGameStore((s) => s.sendMove);
  const reportScore = useActivityGameStore((s) => s.reportScore);
  const userId = useAuthStore((s) => s.user?.id ?? 'local');
  const userName = useAuthStore((s) => s.user?.displayName || s.user?.username || 'Player');
  const isOnline = Boolean(session && session.role !== 'solo');
  const roster = session?.players?.length ? session.players : [{ userId, userName }];
  const alliesRef = useRef<Map<string, AllyTank>>(new Map());
  const allyShotQueueRef = useRef<Array<{ x: number; y: number; dir: Dir; enemy: boolean }>>([]);
  const versusRef = useRef(versusMode);
  versusRef.current = versusMode;

  const restart = useCallback(() => {
    setScore(0);
    setLives(3);
    setGameOver(false);
    setRunId((r) => r + 1);
  }, []);

  useEffect(() => {
    const unsub = subscribeActivityMove((msg) => {
      if (msg.gameId !== 'tank1990' || msg.senderId === userId) return;
      if (msg.payload.kind === 'mode' && typeof msg.payload.versus === 'boolean') {
        setVersusMode(msg.payload.versus);
        return;
      }
      const x = msg.payload.x;
      const y = msg.payload.y;
      const dir = msg.payload.dir;
      if (typeof x === 'number' && typeof y === 'number' && (dir === 0 || dir === 1 || dir === 2 || dir === 3)) {
        const existing = alliesRef.current.get(msg.senderId);
        const color = existing?.color ?? ALLY_TANK_COLORS[alliesRef.current.size % ALLY_TANK_COLORS.length] ?? '#29b6f6';
        alliesRef.current.set(msg.senderId, {
          userId: msg.senderId,
          x,
          y,
          dir,
          name: typeof msg.payload.name === 'string' ? msg.payload.name : 'Ally',
          color,
          updatedAt: Date.now(),
        });
        if (msg.payload.fired) {
          allyShotQueueRef.current.push({ x, y, dir, enemy: versusRef.current });
        }
      }
    });
    return unsub;
  }, [userId]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const map = createArena();
    const keys = new Set<string>();
    const spawnCol = session?.role === 'guest' ? 8 : 4;
    const player: Tank = { x: spawnCol * TILE + 4, y: 12 * TILE + 4, dir: 0, enemy: false, cd: 0, turnTimer: 0 };
    const enemies: Tank[] = [];
    const shells: Shell[] = [];
    const sparks: Spark[] = [];
    let curScore = 0;
    let curLives = 3;
    let over = false;
    let spawnTimer = 30;
    let lastSync = 0;
    let rafId = 0;

    const TANK_SIZE = 20;

    const boom = (x: number, y: number, color: string) => {
      for (let i = 0; i < 10; i++) {
        const a = Math.random() * Math.PI * 2;
        const sp = 1 + Math.random() * 2.6;
        sparks.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 18, color });
      }
    };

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

    const drawTank = (x: number, y: number, dir: Dir, bodyColor: string, treadColor: string, turretColor: string, label?: string) => {
      ctx.save();
      ctx.translate(x + TANK_SIZE / 2, y + TANK_SIZE / 2);
      ctx.rotate((dir * Math.PI) / 2);
      ctx.fillStyle = bodyColor;
      ctx.fillRect(-9, -9, 18, 18);
      ctx.fillStyle = treadColor;
      ctx.fillRect(-10, -9, 3, 18);
      ctx.fillRect(7, -9, 3, 18);
      ctx.fillStyle = turretColor;
      ctx.fillRect(-4, -4, 8, 8);
      ctx.fillRect(-2, -13, 4, 10);
      ctx.restore();
      if (label) {
        ctx.font = 'bold 9px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#ffffff';
        ctx.fillText(label.slice(0, 10), x + TANK_SIZE / 2, y - 3);
      }
    };

    const loop = (now: number) => {
      if (!over) {
        const pSpeed = 2.2;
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
        let fired = false;
        if (keys.has(' ') && player.cd <= 0) {
          player.cd = 16;
          fired = true;
          shells.push({
            x: player.x + TANK_SIZE / 2 + DX[player.dir] * 12,
            y: player.y + TANK_SIZE / 2 + DY[player.dir] * 12,
            dir: player.dir,
            enemy: false,
          });
        }

        if (isOnline && (now - lastSync > 85 || fired)) {
          lastSync = now;
          sendMove({ x: Math.round(player.x), y: Math.round(player.y), dir: player.dir, name: userName, fired }, userId);
        }

        while (allyShotQueueRef.current.length > 0) {
          const s = allyShotQueueRef.current.shift();
          if (s) {
            shells.push({
              x: s.x + TANK_SIZE / 2 + DX[s.dir] * 12,
              y: s.y + TANK_SIZE / 2 + DY[s.dir] * 12,
              dir: s.dir,
              enemy: s.enemy,
            });
          }
        }

        spawnTimer--;
        if (spawnTimer <= 0 && enemies.length < 4) {
          spawnTimer = 105;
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

        for (let i = shells.length - 1; i >= 0; i--) {
          const sh = shells[i];
          if (!sh) continue;
          sh.x += DX[sh.dir] * 4.8;
          sh.y += DY[sh.dir] * 4.8;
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
            boom(sh.x, sh.y, '#d97706');
            shells.splice(i, 1);
            continue;
          } else if (tileVal === 2) {
            boom(sh.x, sh.y, '#cbd5e1');
            shells.splice(i, 1);
            continue;
          } else if (tileVal === 3 && mapRow) {
            mapRow[c] = 0;
            boom(sh.x, sh.y, '#ef4444');
            over = true;
            setGameOver(true);
            if (curScore > 0) reportScore('tank1990', userId, userName, curScore);
            shells.splice(i, 1);
            continue;
          }

          if (sh.enemy) {
            if (sh.x > player.x && sh.x < player.x + TANK_SIZE && sh.y > player.y && sh.y < player.y + TANK_SIZE) {
              shells.splice(i, 1);
              boom(player.x + 10, player.y + 10, '#fbc02d');
              curLives--;
              setLives(curLives);
              if (curLives <= 0) {
                over = true;
                setGameOver(true);
                if (curScore > 0) reportScore('tank1990', userId, userName, curScore);
              } else {
                player.x = spawnCol * TILE + 4;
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
                boom(en.x + 10, en.y + 10, '#ef5350');
                enemies.splice(j, 1);
                curScore += 100;
                setScore(curScore);
                reportScore('tank1990', userId, userName, curScore);
                break;
              }
            }
            if (versusRef.current) {
              for (const ally of alliesRef.current.values()) {
                if (
                  Date.now() - ally.updatedAt < 4000 &&
                  sh.x > ally.x && sh.x < ally.x + TANK_SIZE &&
                  sh.y > ally.y && sh.y < ally.y + TANK_SIZE
                ) {
                  boom(ally.x + TANK_SIZE / 2, ally.y + TANK_SIZE / 2, '#ff9800');
                  shells.splice(i, 1);
                  curScore += 150;
                  setScore(curScore);
                  reportScore('tank1990', userId, userName, curScore);
                  break;
                }
              }
            }
          }
        }
      }

      ctx.fillStyle = '#0d1016';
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

      for (const ally of alliesRef.current.values()) {
        if (Date.now() - ally.updatedAt < 4000) {
          const bodyColor = versusRef.current ? '#ef5350' : ally.color;
          drawTank(ally.x, ally.y, ally.dir, bodyColor, '#1e293b', '#e2e8f0', ally.name);
        }
      }

      drawTank(player.x, player.y, player.dir, '#fbc02d', '#f57f17', '#fff59d', isOnline ? userName : undefined);
      for (const en of enemies) drawTank(en.x, en.y, en.dir, '#e53935', '#b71c1c', '#ffcdd2');

      ctx.fillStyle = '#ffffff';
      for (const sh of shells) ctx.fillRect(sh.x - 2, sh.y - 2, 4, 4);

      for (let i = sparks.length - 1; i >= 0; i--) {
        const sp = sparks[i];
        if (!sp) continue;
        sp.x += sp.vx;
        sp.y += sp.vy;
        sp.life--;
        ctx.globalAlpha = Math.max(0, sp.life / 18);
        ctx.fillStyle = sp.color;
        ctx.fillRect(sp.x - 2, sp.y - 2, 4, 4);
        ctx.globalAlpha = 1;
        if (sp.life <= 0) sparks.splice(i, 1);
      }

      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      cancelAnimationFrame(rafId);
    };
  }, [isOnline, reportScore, runId, sendMove, session?.role, userId, userName]);

  const toggleVersus = () => {
    const next = !versusMode;
    setVersusMode(next);
    if (isOnline) sendMove({ kind: 'mode', versus: next }, userId);
  };

  return (
    <div className="flex flex-col items-center gap-3 py-1 w-full max-w-[540px]">
      {isOnline && (
        <div className="flex flex-wrap items-center gap-2 w-full">
          {roster.map((p, idx) => (
            <PlayerAvatarCard
              key={p.userId}
              userId={p.userId}
              name={p.userName}
              active={p.userId === userId ? !gameOver : true}
              accentClass="bg-accent-amber/15 border-accent-amber/60"
              className="flex-1 min-w-[130px] py-1.5 px-2.5"
              roleBadge={
                <span
                  className="w-3.5 h-3.5 rounded-full ring-2 ring-surface-channel"
                  style={{ backgroundColor: p.userId === userId ? '#fbbf24' : (ALLY_TANK_COLORS[idx % ALLY_TANK_COLORS.length] ?? '#29b6f6') }}
                />
              }
            />
          ))}
        </div>
      )}
      <div className="flex items-center justify-between w-full text-xs gap-2">
        <span className="font-semibold text-txt-primary tabular-nums">
          {t('activities.arcade.score', { value: score })}
        </span>
        <span className="text-accent-amber font-semibold tabular-nums">
          {/* i18n-check: allow-literal universal star life icons */}
          {'★'.repeat(Math.max(0, lives))}
        </span>
        <div className="flex items-center gap-1.5">
          {isOnline && (
            <button
              type="button"
              onClick={toggleVersus}
              className={`px-2 py-1 rounded-lg border text-xs font-semibold ${
                versusMode
                  ? 'bg-accent-rose/20 border-accent-rose text-accent-rose'
                  : 'bg-status-online/15 border-status-online/40 text-status-online'
              }`}
            >
              {versusMode ? t('activities.modeVersus') : t('activities.modeCoop')}
            </button>
          )}
          <button
            type="button"
            onClick={restart}
            className="px-2.5 py-1 rounded-lg bg-surface-base hover:bg-interactive-hover border border-white/[0.08] text-txt-primary font-medium"
          >
            {t('activities.restart')}
          </button>
        </div>
      </div>

      <div className="relative rounded-xl overflow-hidden border-2 border-white/15 shadow-2xl">
        <canvas ref={canvasRef} width={SIZE} height={SIZE} className="block w-[480px] max-w-full h-auto" />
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

      <TouchDPad showAction actionLabel="🔥" />

      <div className="text-[11px] text-txt-tertiary text-center">
        {t('activities.tank1990.controls')}
      </div>
    </div>
  );
}
