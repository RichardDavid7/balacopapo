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

const W = 360;
const H = 440;

type Difficulty = 'normal' | 'hard' | 'insane';

const DIFF_CONFIG: Record<Difficulty, { spawnMult: number; enemySpeed: number; enemyFireRate: number; bossHp: number }> = {
  normal: { spawnMult: 1.0, enemySpeed: 1.0, enemyFireRate: 1.0, bossHp: 26 },
  hard: { spawnMult: 0.76, enemySpeed: 1.25, enemyFireRate: 1.35, bossHp: 40 },
  insane: { spawnMult: 0.56, enemySpeed: 1.5, enemyFireRate: 1.75, bossHp: 58 },
};

interface Bullet {
  x: number;
  y: number;
  vx: number;
  vy: number;
  enemy?: boolean;
  ally?: boolean;
}

interface Enemy {
  x: number;
  y: number;
  vx: number;
  vy: number;
  hp: number;
  maxHp: number;
  kind: 'scout' | 'zigzag' | 'heavy' | 'boss';
  fireCd: number;
  phase: number;
}

interface PowerUp {
  x: number;
  y: number;
  kind: 'spread' | 'heal' | 'shield' | 'bomb';
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  color: string;
}

interface Wingman {
  userId: string;
  x: number;
  y: number;
  name: string;
  color: string;
  updatedAt: number;
}

const WINGMAN_COLORS = ['#69f0ae', '#f472b6', '#fbbf24', '#a78bfa', '#fb7185'];

export function Plane1943Game() {
  const { t } = useTranslation('voice');
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [score, setScore] = useState(0);
  const [hp, setHp] = useState(5);
  const [wave, setWave] = useState(1);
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
  const wingmenRef = useRef<Map<string, Wingman>>(new Map());
  const allyFireQueueRef = useRef<Array<{ x: number; y: number }>>([]);
  const diffRef = useRef<Difficulty>(difficulty);
  diffRef.current = difficulty;

  const restart = useCallback(() => {
    setScore(0);
    setHp(5);
    setWave(1);
    setGameOver(false);
    setRunId((r) => r + 1);
  }, []);

  useEffect(() => {
    const unsubMove = subscribeActivityMove((msg) => {
      if (msg.gameId !== 'plane1943' || msg.senderId === userId) return;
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
      if (typeof x === 'number' && typeof y === 'number') {
        const existing = wingmenRef.current.get(msg.senderId);
        const color = existing?.color ?? WINGMAN_COLORS[wingmenRef.current.size % WINGMAN_COLORS.length] ?? '#69f0ae';
        wingmenRef.current.set(msg.senderId, {
          userId: msg.senderId,
          x,
          y,
          name: typeof msg.payload.name === 'string' ? msg.payload.name : 'Ally',
          color,
          updatedAt: Date.now(),
        });
        if (msg.payload.fired) {
          allyFireQueueRef.current.push({ x, y });
        }
      }
    });
    const unsubReset = subscribeActivityReset((msg) => {
      if (msg.gameId !== 'plane1943') return;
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
    const keys = new Set<string>();
    const player = {
      x: session?.role === 'guest' ? W * 0.65 : W * 0.35,
      y: H - 56,
      hp: 5,
      spreadUntil: 0,
      shieldUntil: 0,
      invulnUntil: 0,
    };
    const bullets: Bullet[] = [];
    const enemies: Enemy[] = [];
    const powerUps: PowerUp[] = [];
    const particles: Particle[] = [];
    const clouds = Array.from({ length: 8 }, (_, i) => ({
      x: Math.random() * W,
      y: (i * H) / 8,
      r: 18 + Math.random() * 24,
      speed: 0.6 + Math.random() * 0.7,
    }));

    let curScore = 0;
    let curWave = 1;
    let killsThisWave = 0;
    let bossActive = false;
    let shakeFrames = 0;
    let waveBannerUntil = performance.now() + 1800;
    let over = false;
    let lastShot = 0;
    let lastSpawn = 0;
    let lastSync = 0;
    let scrollY = 0;
    let rafId = 0;

    const spawnExplosion = (x: number, y: number, color: string, count = 12) => {
      for (let i = 0; i < count; i++) {
        const a = Math.random() * Math.PI * 2;
        const sp = 1 + Math.random() * 3.6;
        particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 24, color });
      }
    };

    const spawnBoss = () => {
      bossActive = true;
      const maxHp = Math.round(cfg.bossHp * (1 + (curWave - 1) * 0.45));
      enemies.push({
        x: W / 2,
        y: -40,
        vx: 1.5 * cfg.enemySpeed,
        vy: 0.8,
        hp: maxHp,
        maxHp,
        kind: 'boss',
        fireCd: 40,
        phase: 0,
      });
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp', ' '].includes(e.key)) e.preventDefault();
      keys.add(e.key.toLowerCase());
    };
    const onKeyUp = (e: KeyboardEvent) => keys.delete(e.key.toLowerCase());
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    const drawPlane = (x: number, y: number, color: string, facingDown: boolean, scale = 1, label?: string) => {
      ctx.save();
      ctx.translate(x, y);
      if (facingDown) ctx.rotate(Math.PI);
      ctx.scale(scale, scale);
      ctx.fillStyle = color;
      ctx.fillRect(-3, -15, 6, 28);
      ctx.fillRect(-17, -2, 34, 6);
      ctx.fillRect(-8, 10, 16, 4);
      ctx.fillStyle = '#e0f7fa';
      ctx.fillRect(-2, -7, 4, 7);
      ctx.restore();
      if (label) {
        ctx.font = 'bold 10px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#ffffff';
        ctx.fillText(label.slice(0, 12), x, y + 26);
      }
    };

    const loop = (now: number) => {
      scrollY = (scrollY + 1.8) % 40;

      if (!over) {
        const speed = 4.2;
        if (keys.has('arrowleft') || keys.has('a')) player.x = Math.max(18, player.x - speed);
        if (keys.has('arrowright') || keys.has('d')) player.x = Math.min(W - 18, player.x + speed);
        if (keys.has('arrowup') || keys.has('w')) player.y = Math.max(24, player.y - speed);
        if (keys.has('arrowdown') || keys.has('s')) player.y = Math.min(H - 22, player.y + speed);

        let firedThisTick = false;
        if (now - lastShot > 140) {
          lastShot = now;
          firedThisTick = true;
          if (now < player.spreadUntil) {
            bullets.push({ x: player.x, y: player.y - 14, vx: 0, vy: -8.5 });
            bullets.push({ x: player.x - 6, y: player.y - 10, vx: -1.8, vy: -7.8 });
            bullets.push({ x: player.x + 6, y: player.y - 10, vx: 1.8, vy: -7.8 });
          } else {
            bullets.push({ x: player.x - 5, y: player.y - 12, vx: 0, vy: -8.5 });
            bullets.push({ x: player.x + 5, y: player.y - 12, vx: 0, vy: -8.5 });
          }
        }

        if (isOnline && (now - lastSync > 85 || firedThisTick)) {
          lastSync = now;
          sendMove({ x: Math.round(player.x), y: Math.round(player.y), name: userName, fired: firedThisTick }, userId);
        }

        while (allyFireQueueRef.current.length > 0) {
          const pos = allyFireQueueRef.current.shift();
          if (pos) {
            bullets.push({ x: pos.x - 5, y: pos.y - 12, vx: 0, vy: -8.5, ally: true });
            bullets.push({ x: pos.x + 5, y: pos.y - 12, vx: 0, vy: -8.5, ally: true });
          }
        }

        // Spawn enemies or wave Boss
        const killsNeededForBoss = 10 + curWave * 4;
        if (!bossActive && killsThisWave >= killsNeededForBoss) {
          spawnBoss();
        }
        const baseSpawn = Math.max(280, (820 - curWave * 55) * cfg.spawnMult);
        if (!bossActive && now - lastSpawn > baseSpawn) {
          lastSpawn = now;
          const roll = Math.random();
          const kind: Enemy['kind'] = roll < 0.22 ? 'heavy' : roll < 0.55 ? 'zigzag' : 'scout';
          const maxHp = kind === 'heavy' ? 4 + curWave : kind === 'zigzag' ? 2 : 1;
          enemies.push({
            x: 24 + Math.random() * (W - 48),
            y: -24,
            vx: kind === 'zigzag' ? (Math.random() < 0.5 ? -2.2 : 2.2) * cfg.enemySpeed : 0,
            vy: (kind === 'heavy' ? 1.15 : kind === 'zigzag' ? 2.1 : 2.4 + Math.random() * 0.9) * cfg.enemySpeed,
            hp: maxHp,
            maxHp,
            kind,
            fireCd: Math.max(20, Math.floor((35 + Math.random() * 45) / cfg.enemyFireRate)),
            phase: Math.random() * Math.PI * 2,
          });
        }

        for (let i = bullets.length - 1; i >= 0; i--) {
          const b = bullets[i];
          if (!b) continue;
          b.x += b.vx;
          b.y += b.vy;
          if (b.y < -12 || b.y > H + 12 || b.x < -12 || b.x > W + 12) {
            bullets.splice(i, 1);
            continue;
          }
          if (b.enemy) {
            if (now > player.invulnUntil && now > player.shieldUntil && Math.hypot(b.x - player.x, b.y - player.y) < 13) {
              bullets.splice(i, 1);
              player.hp--;
              player.invulnUntil = now + 950;
              shakeFrames = 10;
              setHp(player.hp);
              spawnExplosion(player.x, player.y, '#4fc3f7', 12);
              if (player.hp <= 0) {
                over = true;
                setGameOver(true);
                if (curScore > 0) reportScore('plane1943', userId, userName, curScore);
              }
            }
          } else {
            for (let j = enemies.length - 1; j >= 0; j--) {
              const en = enemies[j];
              if (!en) continue;
              const hitRadius = en.kind === 'boss' ? 34 : en.kind === 'heavy' ? 22 : 15;
              if (Math.hypot(b.x - en.x, b.y - en.y) < hitRadius) {
                bullets.splice(i, 1);
                en.hp--;
                if (en.hp <= 0) {
                  enemies.splice(j, 1);
                  const pts = en.kind === 'boss' ? 500 * curWave : en.kind === 'heavy' ? 120 : en.kind === 'zigzag' ? 60 : 35;
                  curScore += pts;
                  setScore(curScore);
                  reportScore('plane1943', userId, userName, curScore);
                  spawnExplosion(
                    en.x,
                    en.y,
                    en.kind === 'boss' ? '#f43f5e' : en.kind === 'heavy' ? '#fb923c' : '#fbbf24',
                    en.kind === 'boss' ? 36 : 14,
                  );
                  if (en.kind === 'boss') {
                    bossActive = false;
                    killsThisWave = 0;
                    curWave++;
                    setWave(curWave);
                    waveBannerUntil = now + 2200;
                    shakeFrames = 14;
                    powerUps.push({ x: en.x, y: en.y, kind: 'heal' });
                  } else {
                    killsThisWave++;
                    if (Math.random() < 0.16) {
                      const pr = Math.random();
                      const kind: PowerUp['kind'] = pr < 0.4 ? 'spread' : pr < 0.65 ? 'shield' : pr < 0.85 ? 'bomb' : 'heal';
                      powerUps.push({ x: en.x, y: en.y, kind });
                    }
                  }
                }
                break;
              }
            }
          }
        }

        for (let i = enemies.length - 1; i >= 0; i--) {
          const en = enemies[i];
          if (!en) continue;
          if (en.kind === 'boss') {
            if (en.y < 76) en.y += en.vy;
            else {
              en.x += en.vx;
              if (en.x < 46 || en.x > W - 46) en.vx = -en.vx;
            }
          } else {
            en.y += en.vy;
            if (en.kind === 'zigzag') {
              en.phase += 0.08;
              en.x = Math.max(20, Math.min(W - 20, en.x + Math.sin(en.phase) * 2.6 * cfg.enemySpeed));
            }
          }
          en.fireCd--;
          if (en.fireCd <= 0 && en.y > 10 && en.y < H - 80) {
            if (en.kind === 'boss') {
              en.fireCd = Math.max(22, Math.floor(46 / cfg.enemyFireRate));
              const fan = curWave >= 2 ? [-2.1, -1.05, 0, 1.05, 2.1] : [-1.6, 0, 1.6];
              for (const vx of fan) {
                bullets.push({ x: en.x, y: en.y + 24, vx, vy: 3.4 * cfg.enemySpeed, enemy: true });
              }
            } else {
              en.fireCd = Math.max(32, Math.floor((en.kind === 'heavy' ? 56 : 74) / cfg.enemyFireRate));
              const angle = Math.atan2(player.y - en.y, player.x - en.x);
              const sp = 3.2 * cfg.enemySpeed;
              bullets.push({ x: en.x, y: en.y + 12, vx: Math.cos(angle) * sp, vy: Math.sin(angle) * sp, enemy: true });
            }
          }
          const hitR = en.kind === 'boss' ? 36 : en.kind === 'heavy' ? 24 : 18;
          if (now > player.invulnUntil && now > player.shieldUntil && Math.hypot(en.x - player.x, en.y - player.y) < hitR) {
            if (en.kind !== 'boss') enemies.splice(i, 1);
            player.hp--;
            player.invulnUntil = now + 1000;
            shakeFrames = 10;
            setHp(player.hp);
            spawnExplosion(player.x, player.y, '#ef4444', 16);
            if (player.hp <= 0) {
              over = true;
              setGameOver(true);
              if (curScore > 0) reportScore('plane1943', userId, userName, curScore);
            }
            continue;
          }
          if (en.y > H + 40) enemies.splice(i, 1);
        }

        for (let i = powerUps.length - 1; i >= 0; i--) {
          const p = powerUps[i];
          if (!p) continue;
          p.y += 1.6;
          if (Math.hypot(p.x - player.x, p.y - player.y) < 20) {
            powerUps.splice(i, 1);
            if (p.kind === 'spread') player.spreadUntil = now + 9000;
            else if (p.kind === 'shield') player.shieldUntil = now + 7000;
            else if (p.kind === 'heal') {
              player.hp = Math.min(6, player.hp + 1);
              setHp(player.hp);
            } else if (p.kind === 'bomb') {
              // Clear all enemy bullets & damage all enemies on screen
              for (let bi = bullets.length - 1; bi >= 0; bi--) {
                if (bullets[bi]?.enemy) bullets.splice(bi, 1);
              }
              shakeFrames = 12;
              for (const en of enemies) {
                en.hp -= 5;
                spawnExplosion(en.x, en.y, '#38bdf8', 10);
              }
            }
          } else if (p.y > H + 20) {
            powerUps.splice(i, 1);
          }
        }
      }

      // Draw frame with optional subtle screen shake
      ctx.save();
      if (shakeFrames > 0) {
        shakeFrames--;
        ctx.translate((Math.random() - 0.5) * 6, (Math.random() - 0.5) * 6);
      }

      const grad = ctx.createLinearGradient(0, 0, 0, H);
      grad.addColorStop(0, '#071a2f');
      grad.addColorStop(1, '#0d3b66');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);

      ctx.strokeStyle = 'rgba(255,255,255,0.04)';
      for (let y = scrollY; y < H; y += 40) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(W, y);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      for (const cl of clouds) {
        cl.y += cl.speed;
        if (cl.y > H + cl.r) { cl.y = -cl.r; cl.x = Math.random() * W; }
        ctx.beginPath();
        ctx.arc(cl.x, cl.y, cl.r, 0, Math.PI * 2);
        ctx.fill();
      }

      for (const p of powerUps) {
        ctx.fillStyle =
          p.kind === 'spread' ? '#fbbf24'
            : p.kind === 'shield' ? '#38bdf8'
              : p.kind === 'bomb' ? '#a855f7'
                : '#4ade80';
        ctx.beginPath();
        ctx.arc(p.x, p.y, 9, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#09090b';
        ctx.font = 'bold 10px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(
          p.kind === 'spread' ? 'S' : p.kind === 'shield' ? 'E' : p.kind === 'bomb' ? 'B' : '+',
          p.x,
          p.y + 3.5,
        );
      }

      for (const en of enemies) {
        const color =
          en.kind === 'boss' ? '#e11d48'
            : en.kind === 'heavy' ? '#ef5350'
              : en.kind === 'zigzag' ? '#c084fc'
                : '#ff9800';
        const scale = en.kind === 'boss' ? 2.1 : en.kind === 'heavy' ? 1.35 : 0.92;
        drawPlane(en.x, en.y, color, true, scale);
        if (en.kind === 'boss') {
          const bw = 200;
          const bx = (W - bw) / 2;
          ctx.fillStyle = 'rgba(0,0,0,0.6)';
          ctx.fillRect(bx, 10, bw, 8);
          ctx.fillStyle = '#f43f5e';
          ctx.fillRect(bx, 10, bw * Math.max(0, en.hp / en.maxHp), 8);
          ctx.strokeStyle = 'rgba(255,255,255,0.4)';
          ctx.strokeRect(bx, 10, bw, 8);
        }
      }

      // Co-op wingmen
      for (const wm of wingmenRef.current.values()) {
        if (Date.now() - wm.updatedAt < 4000) {
          drawPlane(wm.x, wm.y, wm.color, false, 1, wm.name);
        }
      }

      if (now < player.shieldUntil) {
        ctx.strokeStyle = 'rgba(56,189,248,0.8)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(player.x, player.y, 22, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (now > player.invulnUntil || Math.floor(now / 80) % 2 === 0) {
        drawPlane(player.x, player.y, '#4fc3f7', false, 1, isOnline ? userName : undefined);
      }

      for (const b of bullets) {
        ctx.fillStyle = b.enemy ? '#ff5252' : b.ally ? '#69f0ae' : '#fff176';
        ctx.fillRect(b.x - 2, b.y - 4, 4, 8);
      }

      for (let i = particles.length - 1; i >= 0; i--) {
        const pt = particles[i];
        if (!pt) continue;
        pt.x += pt.vx;
        pt.y += pt.vy;
        pt.life--;
        ctx.globalAlpha = Math.max(0, pt.life / 24);
        ctx.fillStyle = pt.color;
        ctx.fillRect(pt.x - 2, pt.y - 2, 4, 4);
        ctx.globalAlpha = 1;
        if (pt.life <= 0) particles.splice(i, 1);
      }

      if (now < waveBannerUntil) {
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.fillRect(0, H / 2 - 22, W, 44);
        ctx.fillStyle = '#fde047';
        ctx.font = 'bold 20px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`WAVE ${curWave}`, W / 2, H / 2 + 7);
      }

      ctx.restore();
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
              className="flex-1 min-w-[130px] py-1.5 px-2.5"
              roleBadge={
                <span
                  className="w-3.5 h-3.5 rounded-full ring-2 ring-surface-channel"
                  style={{ backgroundColor: p.userId === userId ? '#38bdf8' : (WINGMAN_COLORS[idx % WINGMAN_COLORS.length] ?? '#69f0ae') }}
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
          <span className="px-1.5 py-0.5 rounded bg-accent-primary/20 text-accent-primary font-semibold tabular-nums">
            {t('activities.arcade.wave', { value: wave })}
          </span>
          <span className="text-accent-rose font-semibold tabular-nums">
            {/* i18n-check: allow-literal universal heart HP icons */}
            {'♥'.repeat(Math.max(0, hp))}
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
        <canvas ref={canvasRef} width={W} height={H} className="block w-[460px] max-w-full h-auto" />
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

      <TouchDPad />

      <div className="text-[11px] text-txt-tertiary text-center">
        {t('activities.plane1943.controls')}
      </div>
    </div>
  );
}
