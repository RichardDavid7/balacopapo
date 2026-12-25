import { useEffect, useRef, useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useActivityGameStore } from '../../../stores/activityGameStore';
import { useAuthStore } from '../../../stores/authStore';
import { TouchDPad } from './TouchDPad';

const W = 340;
const H = 440;

interface Bullet {
  x: number;
  y: number;
  vx: number;
  vy: number;
  enemy?: boolean;
}

interface Enemy {
  x: number;
  y: number;
  vy: number;
  hp: number;
  big: boolean;
  fireCd: number;
}

interface PowerUp {
  x: number;
  y: number;
  kind: 'spread' | 'heal';
}

export function Plane1943Game() {
  const { t } = useTranslation('voice');
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [score, setScore] = useState(0);
  const [hp, setHp] = useState(5);
  const [gameOver, setGameOver] = useState(false);
  const [runId, setRunId] = useState(0);

  const reportScore = useActivityGameStore((s) => s.reportScore);
  const userId = useAuthStore((s) => s.user?.id ?? 'local');
  const userName = useAuthStore((s) => s.user?.displayName || s.user?.username || 'Player');

  const restart = useCallback(() => {
    setScore(0);
    setHp(5);
    setGameOver(false);
    setRunId((r) => r + 1);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const keys = new Set<string>();
    const player = { x: W / 2, y: H - 56, hp: 5, spreadUntil: 0, invulnUntil: 0 };
    const bullets: Bullet[] = [];
    const enemies: Enemy[] = [];
    const powerUps: PowerUp[] = [];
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
    let scrollY = 0;
    let rafId = 0;

    const onKeyDown = (e: KeyboardEvent) => {
      if (['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp', ' '].includes(e.key)) e.preventDefault();
      keys.add(e.key.toLowerCase());
    };
    const onKeyUp = (e: KeyboardEvent) => keys.delete(e.key.toLowerCase());
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    const drawPlane = (x: number, y: number, color: string, facingDown: boolean, scale = 1) => {
      ctx.save();
      ctx.translate(x, y);
      if (facingDown) ctx.rotate(Math.PI);
      ctx.scale(scale, scale);
      ctx.fillStyle = color;
      // Fuselage
      ctx.fillRect(-3, -14, 6, 26);
      // Wings
      ctx.fillRect(-16, -2, 32, 6);
      // Tail
      ctx.fillRect(-7, 9, 14, 4);
      // Cockpit
      ctx.fillStyle = '#e0f7fa';
      ctx.fillRect(-2, -6, 4, 6);
      ctx.restore();
    };

    const loop = (now: number) => {
      scrollY = (scrollY + 1.4) % 40;

      if (!over) {
        const speed = 3.6;
        if (keys.has('arrowleft') || keys.has('a')) player.x = Math.max(18, player.x - speed);
        if (keys.has('arrowright') || keys.has('d')) player.x = Math.min(W - 18, player.x + speed);
        if (keys.has('arrowup') || keys.has('w')) player.y = Math.max(24, player.y - speed);
        if (keys.has('arrowdown') || keys.has('s')) player.y = Math.min(H - 22, player.y + speed);

        // Auto-fire or Space
        const firing = keys.has(' ') || keys.has('j') || true;
        if (firing && now - lastShot > 155) {
          lastShot = now;
          if (now < player.spreadUntil) {
            bullets.push({ x: player.x, y: player.y - 14, vx: 0, vy: -7.5 });
            bullets.push({ x: player.x - 6, y: player.y - 10, vx: -1.6, vy: -7.2 });
            bullets.push({ x: player.x + 6, y: player.y - 10, vx: 1.6, vy: -7.2 });
          } else {
            bullets.push({ x: player.x - 5, y: player.y - 12, vx: 0, vy: -7.5 });
            bullets.push({ x: player.x + 5, y: player.y - 12, vx: 0, vy: -7.5 });
          }
        }

        const spawnEvery = Math.max(420, 980 - Math.floor(curScore / 200) * 40);
        if (now - lastSpawn > spawnEvery) {
          lastSpawn = now;
          const big = Math.random() < 0.22;
          enemies.push({
            x: 24 + Math.random() * (W - 48),
            y: -24,
            vy: big ? 1.25 : 2.1 + Math.random() * 1.1,
            hp: big ? 4 : 1,
            big,
            fireCd: 40 + Math.floor(Math.random() * 60),
          });
        }

        // Update bullets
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
                  if (en.big || Math.random() < 0.12) {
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
          }
        }

        // Update enemies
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
            if (player.hp <= 0) {
              over = true;
              setGameOver(true);
              if (curScore > 0) reportScore('plane1943', userId, userName, curScore);
            }
            continue;
          }
          if (en.y > H + 30) enemies.splice(i, 1);
        }

        // Power-ups
        for (let i = powerUps.length - 1; i >= 0; i--) {
          const p = powerUps[i];
          if (!p) continue;
          p.y += 1.6;
          if (Math.hypot(p.x - player.x, p.y - player.y) < 18) {
            if (p.kind === 'spread') player.spreadUntil = now + 7000;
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

      // Draw ocean background
      ctx.fillStyle = '#0c3559';
      ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = 'rgba(255,255,255,0.06)';
      for (let y = scrollY; y < H; y += 40) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(W, y);
        ctx.stroke();
      }
      // Clouds
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      for (const cl of clouds) {
        cl.y = (cl.y + cl.speed) % (H + 60);
        ctx.beginPath();
        ctx.arc(cl.x, cl.y - 30, cl.r, 0, Math.PI * 2);
        ctx.fill();
      }

      // Power-ups
      for (const p of powerUps) {
        ctx.fillStyle = p.kind === 'spread' ? '#ffd600' : '#00e676';
        ctx.beginPath();
        ctx.arc(p.x, p.y, 7, 0, Math.PI * 2);
        ctx.fill();
      }

      // Enemies
      for (const en of enemies) {
        drawPlane(en.x, en.y, en.big ? '#ef5350' : '#ff9800', true, en.big ? 1.35 : 0.9);
      }

      // Player
      if (now > player.invulnUntil || Math.floor(now / 80) % 2 === 0) {
        drawPlane(player.x, player.y, '#4fc3f7', false, 1);
      }

      // Bullets
      for (const b of bullets) {
        ctx.fillStyle = b.enemy ? '#ff5252' : '#fff176';
        ctx.fillRect(b.x - 2, b.y - 4, 4, 8);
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
      <div className="flex items-center justify-between w-full max-w-[340px] text-xs">
        <span className="font-semibold text-txt-primary tabular-nums">
          {t('activities.arcade.score', { value: score })}
        </span>
        <span className="text-accent-rose font-semibold tabular-nums">
          {/* i18n-check: allow-literal universal heart HP icons */}
          {'♥'.repeat(Math.max(0, hp))}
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
        <canvas ref={canvasRef} width={W} height={H} className="block" />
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
        {t('activities.plane1943.controls')}
      </div>
    </div>
  );
}
