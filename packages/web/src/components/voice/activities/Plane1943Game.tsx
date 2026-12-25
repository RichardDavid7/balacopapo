import { useEffect, useRef, useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useActivityGameStore,
  subscribeActivityMove,
} from '../../../stores/activityGameStore';
import { useAuthStore } from '../../../stores/authStore';
import { TouchDPad } from './TouchDPad';
import { PlayerAvatarCard } from './PlayerAvatarBadge';

const W = 360;
const H = 440;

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
  vy: number;
  hp: number;
  maxHp: number;
  big: boolean;
  fireCd: number;
}

interface PowerUp {
  x: number;
  y: number;
  kind: 'spread' | 'heal';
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
  const wingmenRef = useRef<Map<string, Wingman>>(new Map());
  const allyFireQueueRef = useRef<Array<{ x: number; y: number; enemy: boolean }>>([]);
  const versusRef = useRef(versusMode);
  versusRef.current = versusMode;

  const restart = useCallback(() => {
    setScore(0);
    setHp(5);
    setGameOver(false);
    setRunId((r) => r + 1);
  }, []);

  useEffect(() => {
    const unsub = subscribeActivityMove((msg) => {
      if (msg.gameId !== 'plane1943' || msg.senderId === userId) return;
      if (msg.payload.kind === 'mode' && typeof msg.payload.versus === 'boolean') {
        setVersusMode(msg.payload.versus);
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
          allyFireQueueRef.current.push({ x, y, enemy: versusRef.current });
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

    const keys = new Set<string>();
    const player = {
      x: session?.role === 'guest' ? W * 0.65 : W * 0.35,
      y: H - 56,
      hp: 5,
      spreadUntil: 0,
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
    let over = false;
    let lastShot = 0;
    let lastSpawn = 0;
    let lastSync = 0;
    let scrollY = 0;
    let rafId = 0;

    const spawnExplosion = (x: number, y: number, color: string, count = 12) => {
      for (let i = 0; i < count; i++) {
        const a = Math.random() * Math.PI * 2;
        const sp = 1 + Math.random() * 3.2;
        particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 22, color });
      }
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
      scrollY = (scrollY + 1.5) % 40;

      if (!over) {
        const speed = 4.0;
        if (keys.has('arrowleft') || keys.has('a')) player.x = Math.max(18, player.x - speed);
        if (keys.has('arrowright') || keys.has('d')) player.x = Math.min(W - 18, player.x + speed);
        if (keys.has('arrowup') || keys.has('w')) player.y = Math.max(24, player.y - speed);
        if (keys.has('arrowdown') || keys.has('s')) player.y = Math.min(H - 22, player.y + speed);

        let firedThisTick = false;
        if (now - lastShot > 150) {
          lastShot = now;
          firedThisTick = true;
          if (now < player.spreadUntil) {
            bullets.push({ x: player.x, y: player.y - 14, vx: 0, vy: -8 });
            bullets.push({ x: player.x - 6, y: player.y - 10, vx: -1.7, vy: -7.5 });
            bullets.push({ x: player.x + 6, y: player.y - 10, vx: 1.7, vy: -7.5 });
          } else {
            bullets.push({ x: player.x - 5, y: player.y - 12, vx: 0, vy: -8 });
            bullets.push({ x: player.x + 5, y: player.y - 12, vx: 0, vy: -8 });
          }
        }

        if (isOnline && (now - lastSync > 85 || firedThisTick)) {
          lastSync = now;
          sendMove({ x: Math.round(player.x), y: Math.round(player.y), name: userName, fired: firedThisTick }, userId);
        }

        // Drain ally co-op / versus bullets
        while (allyFireQueueRef.current.length > 0) {
          const pos = allyFireQueueRef.current.shift();
          if (pos) {
            if (pos.enemy) {
              bullets.push({ x: pos.x, y: pos.y + 12, vx: 0, vy: 5.5, enemy: true });
            } else {
              bullets.push({ x: pos.x - 5, y: pos.y - 12, vx: 0, vy: -8, ally: true });
              bullets.push({ x: pos.x + 5, y: pos.y - 12, vx: 0, vy: -8, ally: true });
            }
          }
        }

        const spawnEvery = Math.max(400, 920 - Math.floor(curScore / 200) * 40);
        if (now - lastSpawn > spawnEvery) {
          lastSpawn = now;
          const big = Math.random() < 0.24;
          const maxHp = big ? 4 : 1;
          enemies.push({
            x: 24 + Math.random() * (W - 48),
            y: -24,
            vy: big ? 1.25 : 2.1 + Math.random() * 1.1,
            hp: maxHp,
            maxHp,
            big,
            fireCd: 40 + Math.floor(Math.random() * 60),
          });
        }

        for (let i = bullets.length - 1; i >= 0; i--) {
          const b = bullets[i];
          if (!b) continue;
          b.x += b.vx;
          b.y += b.vy;
          if (b.y < -10 || b.y > H + 10 || b.x < -10 || b.x > W + 10) {
            bullets.splice(i, 1);
            continue;
          }
          if (b.enemy) {
            if (now > player.invulnUntil && Math.hypot(b.x - player.x, b.y - player.y) < 14) {
              bullets.splice(i, 1);
              player.hp--;
              player.invulnUntil = now + 900;
              setHp(player.hp);
              spawnExplosion(player.x, player.y, '#4fc3f7', 10);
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
              const hitR = en.big ? 22 : 14;
              if (Math.hypot(b.x - en.x, b.y - en.y) < hitR) {
                bullets.splice(i, 1);
                en.hp--;
                if (en.hp <= 0) {
                  curScore += en.big ? 150 : 50;
                  setScore(curScore);
                  reportScore('plane1943', userId, userName, curScore);
                  spawnExplosion(en.x, en.y, en.big ? '#ff5252' : '#ffab40', en.big ? 18 : 10);
                  if (en.big || Math.random() < 0.14) {
                    powerUps.push({
                      x: en.x,
                      y: en.y,
                      kind: Math.random() < 0.65 ? 'spread' : 'heal',
                    });
                  }
                  enemies.splice(j, 1);
                }
                break;
              }
            }
            if (!b.ally && versusRef.current) {
              for (const wm of wingmenRef.current.values()) {
                if (Date.now() - wm.updatedAt < 4000 && Math.hypot(b.x - wm.x, b.y - wm.y) < 18) {
                  spawnExplosion(wm.x, wm.y, '#fbbf24', 10);
                  curScore += 150;
                  setScore(curScore);
                  reportScore('plane1943', userId, userName, curScore);
                  bullets.splice(i, 1);
                  break;
                }
              }
            }
          }
        }

        for (let i = enemies.length - 1; i >= 0; i--) {
          const en = enemies[i];
          if (!en) continue;
          en.y += en.vy;
          en.fireCd--;
          if (en.fireCd <= 0) {
            en.fireCd = en.big ? 55 : 95;
            const dx = player.x - en.x;
            const dy = player.y - en.y;
            const d = Math.max(1, Math.hypot(dx, dy));
            bullets.push({ x: en.x, y: en.y + 12, vx: (dx / d) * 3.1, vy: (dy / d) * 3.1, enemy: true });
          }
          if (now > player.invulnUntil && Math.hypot(en.x - player.x, en.y - player.y) < (en.big ? 24 : 16)) {
            enemies.splice(i, 1);
            player.hp--;
            player.invulnUntil = now + 900;
            setHp(player.hp);
            spawnExplosion(player.x, player.y, '#ff5252', 14);
            if (player.hp <= 0) {
              over = true;
              setGameOver(true);
              if (curScore > 0) reportScore('plane1943', userId, userName, curScore);
            }
            continue;
          }
          if (en.y > H + 30) enemies.splice(i, 1);
        }

        for (let i = powerUps.length - 1; i >= 0; i--) {
          const p = powerUps[i];
          if (!p) continue;
          p.y += 1.6;
          if (Math.hypot(p.x - player.x, p.y - player.y) < 18) {
            if (p.kind === 'spread') player.spreadUntil = now + 7500;
            else {
              player.hp = Math.min(5, player.hp + 1);
              setHp(player.hp);
            }
            powerUps.splice(i, 1);
            continue;
          }
          if (p.y > H + 15) powerUps.splice(i, 1);
        }
      }

      // Draw ocean
      ctx.fillStyle = '#092c4d';
      ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = 'rgba(255,255,255,0.06)';
      for (let y = scrollY; y < H; y += 40) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(W, y);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      for (const cl of clouds) {
        cl.y = (cl.y + cl.speed) % (H + 60);
        ctx.beginPath();
        ctx.arc(cl.x, cl.y - 30, cl.r, 0, Math.PI * 2);
        ctx.fill();
      }

      for (const p of powerUps) {
        ctx.fillStyle = p.kind === 'spread' ? '#ffd600' : '#00e676';
        ctx.beginPath();
        ctx.arc(p.x, p.y, 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#09090b';
        ctx.font = 'bold 10px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(p.kind === 'spread' ? 'S' : '+', p.x, p.y + 3.5);
      }

      for (const en of enemies) {
        drawPlane(en.x, en.y, en.big ? '#ef5350' : '#ff9800', true, en.big ? 1.35 : 0.9);
      }

      // Multi-player wingmen / versus rivals!
      for (const wm of wingmenRef.current.values()) {
        if (Date.now() - wm.updatedAt < 4000) {
          drawPlane(wm.x, wm.y, versusRef.current ? '#ef5350' : wm.color, versusRef.current, 1, wm.name);
        }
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
        ctx.globalAlpha = Math.max(0, pt.life / 22);
        ctx.fillStyle = pt.color;
        ctx.fillRect(pt.x - 2, pt.y - 2, 4, 4);
        ctx.globalAlpha = 1;
        if (pt.life <= 0) particles.splice(i, 1);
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
      <div className="flex items-center justify-between w-full text-xs gap-2">
        <span className="font-semibold text-txt-primary tabular-nums">
          {t('activities.arcade.score', { value: score })}
        </span>
        <span className="text-accent-rose font-semibold tabular-nums">
          {/* i18n-check: allow-literal universal heart HP icons */}
          {'♥'.repeat(Math.max(0, hp))}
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
