import { useEffect, useRef, useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useActivityGameStore,
  subscribeActivityMove,
  subscribeActivityReset,
} from '../../../stores/activityGameStore';
import { useAuthStore } from '../../../stores/authStore';
import { TouchDPad } from './TouchDPad';
import { PlayerAvatarCard } from './PlayerAvatarBadge';

const GRID = 13;
const TILE = 28;
const SIZE = GRID * TILE;

type Difficulty = 'normal' | 'hard' | 'insane';

const DIFF_CONFIG: Record<Difficulty, { maxEnemies: number; enemySpeed: number; enemyFireChance: number }> = {
  normal: { maxEnemies: 4, enemySpeed: 1.0, enemyFireChance: 0.015 },
  hard: { maxEnemies: 5, enemySpeed: 1.25, enemyFireChance: 0.025 },
  insane: { maxEnemies: 7, enemySpeed: 1.5, enemyFireChance: 0.04 },
};

function createStageMap(stage: number): number[][] {
  const m = Array.from({ length: GRID }, () => Array<number>(GRID).fill(0));
  const layoutIdx = (stage - 1) % 3;
  const bricks: [number, number][] = layoutIdx === 0
    ? [
        [1, 1], [2, 1], [3, 1], [1, 3], [2, 3], [3, 3],
        [1, 5], [2, 5], [1, 7], [2, 7], [1, 9], [2, 9], [3, 9], [1, 11], [2, 11], [3, 11],
        [5, 2], [5, 3], [5, 9], [5, 10],
        [6, 5], [6, 7], [7, 2], [7, 3], [7, 6], [7, 9], [7, 10],
        [9, 1], [9, 2], [9, 10], [9, 11],
      ]
    : layoutIdx === 1
      ? [
          [1, 2], [2, 2], [3, 2], [1, 10], [2, 10], [3, 10],
          [2, 5], [2, 6], [2, 7], [4, 4], [4, 8],
          [6, 1], [6, 2], [6, 10], [6, 11], [6, 6],
          [8, 3], [8, 4], [8, 8], [8, 9], [9, 6],
        ]
      : [
          [1, 1], [1, 2], [1, 10], [1, 11],
          [3, 3], [3, 4], [3, 8], [3, 9],
          [5, 1], [5, 5], [5, 6], [5, 7], [5, 11],
          [7, 3], [7, 4], [7, 8], [7, 9],
          [9, 2], [9, 10],
        ];
  // Base brick fortress
  bricks.push([11, 5], [11, 6], [11, 7], [12, 5], [12, 7]);
  for (const [r, c] of bricks) {
    const row = m[r];
    if (row) row[c] = 1;
  }
  const steel: [number, number][] = layoutIdx === 0
    ? [[4, 6], [6, 0], [6, 12], [8, 5], [8, 7]]
    : layoutIdx === 1
      ? [[4, 6], [5, 3], [5, 9], [8, 1], [8, 11]]
      : [[2, 6], [6, 2], [6, 10], [9, 5], [9, 7]];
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
  kind: 'player' | 'basic' | 'fast' | 'heavy';
  hp: number;
  cd: number;
  turnTimer: number;
}

interface Shell {
  x: number;
  y: number;
  dir: Dir;
  enemy: boolean;
  power: number;
}

interface TankPowerUp {
  x: number;
  y: number;
  kind: 'star' | 'shield' | 'freeze' | 'life';
  expiresAt: number;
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
  const [stage, setStage] = useState(1);
  const [difficulty, setDifficulty] = useState<Difficulty>('hard');
  const [gameOver, setGameOver] = useState(false);
  const [runId, setRunId] = useState(0);

  const session = useActivityGameStore((s) => s.session);
  const sendMove = useActivityGameStore((s) => s.sendMove);
  const reportScore = useActivityGameStore((s) => s.reportScore);
  const userId = useAuthStore((s) => s.user?.id ?? 'local');
  const userName = useAuthStore((s) => s.user?.displayName || s.user?.username || 'Player');
  const isOnline = Boolean(session && session.role !== 'solo');
  const roster = session?.players?.length ? session.players : [{ userId, userName }];
  const alliesRef = useRef<Map<string, AllyTank>>(new Map());
  const allyShotQueueRef = useRef<Array<{ x: number; y: number; dir: Dir }>>([]);
  const diffRef = useRef<Difficulty>(difficulty);
  diffRef.current = difficulty;

  const restart = useCallback(() => {
    setScore(0);
    setLives(3);
    setStage(1);
    setGameOver(false);
    setRunId((r) => r + 1);
  }, []);

  useEffect(() => {
    const unsubMove = subscribeActivityMove((msg) => {
      if (msg.gameId !== 'tank1990' || msg.senderId === userId) return;
      if (msg.payload.kind === 'difficulty') {
        const d = msg.payload.difficulty;
        if (d === 'normal' || d === 'hard' || d === 'insane') {
          setDifficulty(d);
          restart();
        }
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
          allyShotQueueRef.current.push({ x, y, dir });
        }
      }
    });
    const unsubReset = subscribeActivityReset((msg) => {
      if (msg.gameId !== 'tank1990') return;
      restart();
    });
    return () => {
      unsubMove();
      unsubReset();
    };
  }, [restart, userId]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const cfg = DIFF_CONFIG[diffRef.current];
    let curStage = 1;
    let map = createStageMap(curStage);
    const keys = new Set<string>();
    const spawnCol = session?.role === 'guest' ? 8 : 4;
    const player: Tank = {
      x: spawnCol * TILE + 4,
      y: 12 * TILE + 4,
      dir: 0,
      enemy: false,
      kind: 'player',
      hp: 1,
      cd: 0,
      turnTimer: 0,
    };
    const enemies: Tank[] = [];
    const shells: Shell[] = [];
    const sparks: Spark[] = [];
    const powerUps: TankPowerUp[] = [];
    let curScore = 0;
    let curLives = 3;
    let killsInStage = 0;
    let starUntil = 0;
    let shieldUntil = performance.now() + 2500;
    let freezeUntil = 0;
    let stageBannerUntil = performance.now() + 1800;
    let over = false;
    let spawnTimer = 30;
    let lastSync = 0;
    let rafId = 0;

    const TANK_SIZE = 20;

    const boom = (x: number, y: number, color: string, count = 12) => {
      for (let i = 0; i < count; i++) {
        const a = Math.random() * Math.PI * 2;
        const sp = 1 + Math.random() * 2.8;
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
        const pSpeed = now < starUntil ? 2.7 : 2.25;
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
          const powered = now < starUntil;
          player.cd = powered ? 10 : 15;
          fired = true;
          shells.push({
            x: player.x + TANK_SIZE / 2 + DX[player.dir] * 12,
            y: player.y + TANK_SIZE / 2 + DY[player.dir] * 12,
            dir: player.dir,
            enemy: false,
            power: powered ? 2 : 1,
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
              enemy: false,
              power: 1,
            });
          }
        }

        // Spawn varied enemy tanks (basic, fast, heavy armored)
        spawnTimer--;
        if (spawnTimer <= 0 && enemies.length < cfg.maxEnemies) {
          spawnTimer = Math.max(55, 110 - curStage * 10);
          const spCols = [0, 6, 12];
          const c = spCols[Math.floor(Math.random() * spCols.length)] ?? 0;
          const roll = Math.random();
          const kind: Tank['kind'] = roll < 0.25 ? 'heavy' : roll < 0.58 ? 'fast' : 'basic';
          enemies.push({
            x: c * TILE + 4,
            y: 4,
            dir: 2,
            enemy: true,
            kind,
            hp: kind === 'heavy' ? 3 : 1,
            cd: 40,
            turnTimer: 35,
          });
        }

        // Move & fire enemies (unless frozen)
        const frozen = now < freezeUntil;
        for (const en of enemies) {
          if (frozen) continue;
          const sp = (en.kind === 'fast' ? 1.85 : en.kind === 'heavy' ? 0.95 : 1.25) * cfg.enemySpeed;
          en.turnTimer--;
          const nx = en.x + DX[en.dir] * sp;
          const ny = en.y + DY[en.dir] * sp;
          if (!blocked(nx, ny) && en.turnTimer > 0) {
            en.x = nx;
            en.y = ny;
          } else {
            // Bias slightly downward toward the player's base
            const dirs: Dir[] = Math.random() < 0.45 ? [2, 1, 3, 0] : [0, 1, 2, 3];
            en.dir = dirs[Math.floor(Math.random() * dirs.length)] ?? 2;
            en.turnTimer = 25 + Math.floor(Math.random() * 55);
          }
          if (en.cd > 0) en.cd--;
          if (en.cd <= 0 && Math.random() < cfg.enemyFireChance) {
            en.cd = 45;
            shells.push({
              x: en.x + TANK_SIZE / 2 + DX[en.dir] * 12,
              y: en.y + TANK_SIZE / 2 + DY[en.dir] * 12,
              dir: en.dir,
              enemy: true,
              power: 1,
            });
          }
        }

        // Update shells
        for (let i = shells.length - 1; i >= 0; i--) {
          const sh = shells[i];
          if (!sh) continue;
          const shSpeed = sh.power > 1 ? 5.6 : 4.4;
          sh.x += DX[sh.dir] * shSpeed;
          sh.y += DY[sh.dir] * shSpeed;
          if (sh.x < 0 || sh.y < 0 || sh.x >= SIZE || sh.y >= SIZE) {
            shells.splice(i, 1);
            continue;
          }
          const r = Math.floor(sh.y / TILE);
          const c = Math.floor(sh.x / TILE);
          const cell = map[r]?.[c] ?? 0;
          if (cell === 1) {
            const row = map[r];
            if (row) row[c] = 0;
            boom(sh.x, sh.y, '#d97706', 8);
            shells.splice(i, 1);
            continue;
          }
          if (cell === 2) {
            if (sh.power > 1 && !sh.enemy) {
              const row = map[r];
              if (row) row[c] = 0;
            }
            boom(sh.x, sh.y, '#94a3b8', 6);
            shells.splice(i, 1);
            continue;
          }
          if (cell === 3) {
            const row = map[r];
            if (row) row[c] = 0;
            boom(sh.x, sh.y, '#ef4444', 24);
            over = true;
            setGameOver(true);
            if (curScore > 0) reportScore('tank1990', userId, userName, curScore);
            shells.splice(i, 1);
            continue;
          }

          if (sh.enemy) {
            if (
              now > shieldUntil &&
              sh.x >= player.x && sh.x <= player.x + TANK_SIZE &&
              sh.y >= player.y && sh.y <= player.y + TANK_SIZE
            ) {
              shells.splice(i, 1);
              boom(player.x + 10, player.y + 10, '#fbbf24', 14);
              curLives--;
              setLives(curLives);
              if (curLives <= 0) {
                over = true;
                setGameOver(true);
                if (curScore > 0) reportScore('tank1990', userId, userName, curScore);
              } else {
                player.x = spawnCol * TILE + 4;
                player.y = 12 * TILE + 4;
                shieldUntil = now + 2500;
              }
            }
          } else {
            for (let j = enemies.length - 1; j >= 0; j--) {
              const en = enemies[j];
              if (!en) continue;
              if (
                sh.x >= en.x && sh.x <= en.x + TANK_SIZE &&
                sh.y >= en.y && sh.y <= en.y + TANK_SIZE
              ) {
                shells.splice(i, 1);
                en.hp -= sh.power;
                if (en.hp <= 0) {
                  enemies.splice(j, 1);
                  const pts = en.kind === 'heavy' ? 250 : en.kind === 'fast' ? 150 : 100;
                  curScore += pts;
                  killsInStage++;
                  setScore(curScore);
                  reportScore('tank1990', userId, userName, curScore);
                  boom(en.x + 10, en.y + 10, en.kind === 'heavy' ? '#c084fc' : '#f97316', 14);
                  if (Math.random() < 0.24) {
                    const pr = Math.random();
                    const kind: TankPowerUp['kind'] = pr < 0.35 ? 'star' : pr < 0.62 ? 'shield' : pr < 0.85 ? 'freeze' : 'life';
                    powerUps.push({ x: en.x + 10, y: en.y + 10, kind, expiresAt: now + 10_000 });
                  }
                  if (killsInStage >= 8 + curStage * 3) {
                    curStage++;
                    killsInStage = 0;
                    setStage(curStage);
                    map = createStageMap(curStage);
                    enemies.length = 0;
                    shells.length = 0;
                    player.x = spawnCol * TILE + 4;
                    player.y = 12 * TILE + 4;
                    shieldUntil = now + 2500;
                    stageBannerUntil = now + 2000;
                  }
                } else {
                  boom(sh.x, sh.y, '#e2e8f0', 6);
                }
                break;
              }
            }
          }
        }

        // Collect power-ups
        for (let i = powerUps.length - 1; i >= 0; i--) {
          const p = powerUps[i];
          if (!p) continue;
          if (now > p.expiresAt) {
            powerUps.splice(i, 1);
            continue;
          }
          if (Math.hypot(p.x - (player.x + 10), p.y - (player.y + 10)) < 18) {
            powerUps.splice(i, 1);
            if (p.kind === 'star') starUntil = now + 10_000;
            else if (p.kind === 'shield') shieldUntil = now + 7000;
            else if (p.kind === 'freeze') freezeUntil = now + 6000;
            else if (p.kind === 'life') {
              curLives = Math.min(5, curLives + 1);
              setLives(curLives);
            }
          }
        }
      }

      // Render arena
      ctx.fillStyle = '#0c0f16';
      ctx.fillRect(0, 0, SIZE, SIZE);

      for (let r = 0; r < GRID; r++) {
        const row = map[r];
        if (!row) continue;
        for (let c = 0; c < GRID; c++) {
          const cell = row[c] ?? 0;
          if (cell === 1) {
            ctx.fillStyle = '#b45309';
            ctx.fillRect(c * TILE + 1, r * TILE + 1, TILE - 2, TILE - 2);
            ctx.fillStyle = '#78350f';
            ctx.fillRect(c * TILE + 1, r * TILE + TILE / 2 - 1, TILE - 2, 2);
          } else if (cell === 2) {
            ctx.fillStyle = '#64748b';
            ctx.fillRect(c * TILE + 1, r * TILE + 1, TILE - 2, TILE - 2);
            ctx.fillStyle = '#94a3b8';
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

      for (const p of powerUps) {
        ctx.fillStyle =
          p.kind === 'star' ? '#fbbf24'
            : p.kind === 'shield' ? '#38bdf8'
              : p.kind === 'freeze' ? '#67e8f9'
                : '#4ade80';
        ctx.beginPath();
        ctx.arc(p.x, p.y, 9, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#09090b';
        ctx.font = 'bold 10px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(
          p.kind === 'star' ? '★' : p.kind === 'shield' ? 'E' : p.kind === 'freeze' ? '❄' : '+',
          p.x,
          p.y + 3.5,
        );
      }

      for (const ally of alliesRef.current.values()) {
        if (Date.now() - ally.updatedAt < 4000) {
          drawTank(ally.x, ally.y, ally.dir, ally.color, '#1e293b', '#e2e8f0', ally.name);
        }
      }

      if (now < shieldUntil) {
        ctx.strokeStyle = 'rgba(56,189,248,0.85)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(player.x + 10, player.y + 10, 15, 0, Math.PI * 2);
        ctx.stroke();
      }
      drawTank(player.x, player.y, player.dir, '#fbc02d', '#f57f17', '#fff59d', isOnline ? userName : undefined);

      for (const en of enemies) {
        const colors = en.kind === 'heavy'
          ? (en.hp >= 3 ? ['#a855f7', '#581c87', '#e9d5ff'] : en.hp === 2 ? ['#60a5fa', '#1e3a8a', '#dbeafe'] : ['#e53935', '#b71c1c', '#ffcdd2'])
          : en.kind === 'fast'
            ? ['#fb923c', '#9a3412', '#ffedd5']
            : ['#e53935', '#b71c1c', '#ffcdd2'];
        drawTank(en.x, en.y, en.dir, colors[0]!, colors[1]!, colors[2]!);
      }

      for (const sh of shells) {
        ctx.fillStyle = sh.power > 1 ? '#fde047' : '#ffffff';
        ctx.fillRect(sh.x - 2, sh.y - 2, 4, 4);
      }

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

      if (now < stageBannerUntil) {
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillRect(0, SIZE / 2 - 22, SIZE, 44);
        ctx.fillStyle = '#fde047';
        ctx.font = 'bold 20px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`STAGE ${curStage}`, SIZE / 2, SIZE / 2 + 7);
      }

      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      cancelAnimationFrame(rafId);
    };
  }, [difficulty, isOnline, reportScore, runId, sendMove, session?.role, userId, userName]);

  const changeDifficulty = (next: Difficulty) => {
    setDifficulty(next);
    restart();
    if (isOnline) sendMove({ kind: 'difficulty', difficulty: next }, userId);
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
      <div className="flex items-center justify-between w-full text-xs gap-2 flex-wrap">
        <div className="flex items-center gap-2.5">
          <span className="font-semibold text-txt-primary tabular-nums">
            {t('activities.arcade.score', { value: score })}
          </span>
          <span className="px-1.5 py-0.5 rounded bg-accent-amber/20 text-accent-amber font-semibold tabular-nums">
            {t('activities.arcade.stage', { value: stage })}
          </span>
          <span className="text-accent-amber font-semibold tabular-nums">
            {/* i18n-check: allow-literal universal star life icons */}
            {'★'.repeat(Math.max(0, lives))}
          </span>
        </div>
        <div className="flex items-center gap-0.5 rounded-lg bg-surface-base border border-white/[0.08] p-0.5">
          {(['normal', 'hard', 'insane'] as const).map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => changeDifficulty(d)}
              className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors ${
                difficulty === d
                  ? 'bg-accent-primary text-white'
                  : 'text-txt-tertiary hover:text-txt-primary'
              }`}
            >
              {t(`activities.difficulty.${d}`)}
            </button>
          ))}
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
