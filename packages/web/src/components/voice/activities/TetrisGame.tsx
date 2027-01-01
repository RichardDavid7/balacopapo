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

const COLS = 10;
const ROWS = 20;
const CELL = 20;
const OPP_CELL = 13;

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
const GARBAGE_COLOR = '#64748b';

interface Piece {
  idx: number;
  shape: number[][];
  color: string;
  x: number;
  y: number;
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  color: string;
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
  return { idx, shape, color: COLORS[idx] ?? '#00e5ff', x: Math.floor((COLS - width) / 2), y: 0 };
}

function drawBeveledCell(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, color: string) {
  ctx.fillStyle = color;
  ctx.fillRect(x + 1, y + 1, size - 2, size - 2);
  ctx.fillStyle = 'rgba(255,255,255,0.28)';
  ctx.fillRect(x + 1, y + 1, size - 2, Math.max(2, Math.floor(size * 0.15)));
  ctx.fillRect(x + 1, y + 1, Math.max(2, Math.floor(size * 0.15)), size - 2);
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.fillRect(x + 1, y + size - 3, size - 2, 2);
  ctx.fillRect(x + size - 3, y + 1, 2, size - 2);
}

function encodeGrid(board: (string | null)[][]): number[] {
  const out: number[] = [];
  for (let r = 0; r < ROWS; r++) {
    const row = board[r];
    for (let c = 0; c < COLS; c++) {
      const cell = row?.[c] ?? null;
      if (!cell) out.push(0);
      else if (cell === GARBAGE_COLOR) out.push(8);
      else {
        const idx = COLORS.indexOf(cell);
        out.push(idx >= 0 ? idx + 1 : 8);
      }
    }
  }
  return out;
}

export function TetrisGame() {
  const { t } = useTranslation('voice');
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const nextCanvasRef = useRef<HTMLCanvasElement>(null);
  const holdCanvasRef = useRef<HTMLCanvasElement>(null);
  const oppCanvasRef = useRef<HTMLCanvasElement>(null);

  const [score, setScore] = useState(0);
  const [lines, setLines] = useState(0);
  const [level, setLevel] = useState(1);
  const [gameOver, setGameOver] = useState(false);
  const [runId, setRunId] = useState(0);

  const session = useActivityGameStore((s) => s.session);
  const sendMove = useActivityGameStore((s) => s.sendMove);
  const reportScore = useActivityGameStore((s) => s.reportScore);
  const userId = useAuthStore((s) => s.user?.id ?? 'local');
  const userName = useAuthStore((s) => s.user?.displayName || s.user?.username || 'Player');
  const isBattle = Boolean(session && session.role !== 'solo');

  const [sideBySide, setSideBySide] = useState<boolean>(isBattle);
  const [opponentStatus, setOpponentStatus] = useState<{
    name: string;
    score: number;
    lines: number;
    grid?: number[];
  } | null>(null);
  const pendingGarbageRef = useRef(0);

  useEffect(() => {
    if (isBattle) setSideBySide(true);
  }, [isBattle]);

  const restart = useCallback(() => {
    setScore(0);
    setLines(0);
    setLevel(1);
    setGameOver(false);
    pendingGarbageRef.current = 0;
    setRunId((r) => r + 1);
  }, []);

  // Draw opponent mini-board whenever their grid updates
  useEffect(() => {
    if (!sideBySide) return;
    const oc = oppCanvasRef.current;
    if (!oc) return;
    const octx = oc.getContext('2d');
    if (!octx) return;
    octx.fillStyle = '#0f1219';
    octx.fillRect(0, 0, oc.width, oc.height);
    octx.strokeStyle = 'rgba(255,255,255,0.04)';
    for (let x = 0; x <= COLS; x++) {
      octx.beginPath();
      octx.moveTo(x * OPP_CELL, 0);
      octx.lineTo(x * OPP_CELL, ROWS * OPP_CELL);
      octx.stroke();
    }
    const grid = opponentStatus?.grid;
    if (!grid || grid.length !== COLS * ROWS) return;
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const val = grid[r * COLS + c] ?? 0;
        if (val > 0) {
          const color = val === 8 ? GARBAGE_COLOR : (COLORS[val - 1] ?? GARBAGE_COLOR);
          drawBeveledCell(octx, c * OPP_CELL, r * OPP_CELL, OPP_CELL, color);
        }
      }
    }
  }, [opponentStatus, sideBySide]);

  useEffect(() => {
    const unsubMove = subscribeActivityMove((msg) => {
      if (msg.gameId !== 'tetris' || msg.senderId === userId) return;
      const attack = typeof msg.payload.attack === 'number' ? msg.payload.attack : 0;
      if (attack > 0) {
        pendingGarbageRef.current += Math.min(4, Math.floor(attack));
      }
      if (typeof msg.payload.score === 'number') {
        const rawGrid = Array.isArray(msg.payload.grid)
          ? (msg.payload.grid as unknown[]).filter((v): v is number => typeof v === 'number')
          : undefined;
        setOpponentStatus({
          name: typeof msg.payload.name === 'string' ? msg.payload.name : 'Rival',
          score: msg.payload.score,
          lines: typeof msg.payload.lines === 'number' ? msg.payload.lines : 0,
          grid: rawGrid && rawGrid.length === COLS * ROWS ? rawGrid : undefined,
        });
      }
    });
    const unsubReset = subscribeActivityReset((msg) => {
      if (msg.gameId !== 'tetris') return;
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

    const board: (string | null)[][] = Array.from({ length: ROWS }, () => Array<string | null>(COLS).fill(null));
    let nextIdx = Math.floor(Math.random() * SHAPES.length);
    let holdIdx: number | null = null;
    let holdUsed = false;
    let current = createPiece(Math.floor(Math.random() * SHAPES.length));
    let curScore = 0;
    let curLines = 0;
    let lastWasTetris = false;
    let over = false;
    let lastDrop = performance.now();
    let rafId = 0;

    // Clear-line & TETRIS celebration state
    let flashRows: number[] = [];
    let flashUntil = 0;
    let bannerText = '';
    let bannerColor = '#00e5ff';
    let bannerUntil = 0;
    const sparks: Spark[] = [];

    const drawMiniPiece = (target: HTMLCanvasElement | null, pieceIdx: number | null) => {
      if (!target) return;
      const nctx = target.getContext('2d');
      if (!nctx) return;
      nctx.fillStyle = '#0f1219';
      nctx.fillRect(0, 0, target.width, target.height);
      if (pieceIdx === null) return;
      const preview = createPiece(pieceIdx);
      const cellSz = 15;
      const w = (preview.shape[0]?.length ?? 1) * cellSz;
      const h = preview.shape.length * cellSz;
      const ox = Math.floor((target.width - w) / 2);
      const oy = Math.floor((target.height - h) / 2);
      for (let r = 0; r < preview.shape.length; r++) {
        const row = preview.shape[r];
        if (!row) continue;
        for (let c = 0; c < row.length; c++) {
          if (row[c]) drawBeveledCell(nctx, ox + c * cellSz, oy + r * cellSz, cellSz, preview.color);
        }
      }
    };
    drawMiniPiece(nextCanvasRef.current, nextIdx);
    drawMiniPiece(holdCanvasRef.current, holdIdx);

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
        const garbageRow = Array<string | null>(COLS).fill(GARBAGE_COLOR);
        garbageRow[hole] = null;
        board.push(garbageRow);
      }
    };

    const spawnClearParticles = (rowsCleared: number[], isTetris: boolean) => {
      const countPerRow = isTetris ? 28 : 10;
      for (const r of rowsCleared) {
        for (let i = 0; i < countPerRow; i++) {
          const x = Math.random() * COLS * CELL;
          const y = r * CELL + CELL / 2;
          const a = Math.random() * Math.PI * 2;
          const sp = (isTetris ? 2.2 : 1.3) + Math.random() * 3.2;
          sparks.push({
            x,
            y,
            vx: Math.cos(a) * sp,
            vy: Math.sin(a) * sp - 1.2,
            life: isTetris ? 42 : 24,
            color: isTetris ? (COLORS[i % COLORS.length] ?? '#00e5ff') : '#fde047',
          });
        }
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

      const clearedIndices: number[] = [];
      for (let r = 0; r < ROWS; r++) {
        if (board[r]?.every((cell) => cell !== null)) clearedIndices.push(r);
      }
      const cleared = clearedIndices.length;
      if (cleared > 0) {
        const now = performance.now();
        flashRows = clearedIndices;
        flashUntil = now + (cleared >= 4 ? 320 : 180);
        spawnClearParticles(clearedIndices, cleared >= 4);

        for (let r = ROWS - 1; r >= 0; r--) {
          if (board[r]?.every((cell) => cell !== null)) {
            board.splice(r, 1);
            board.unshift(Array<string | null>(COLS).fill(null));
            r++;
          }
        }

        const isTetris = cleared >= 4;
        const b2bBonus = isTetris && lastWasTetris ? 400 : 0;
        lastWasTetris = isTetris;
        const basePts = [0, 100, 300, 500, 800][cleared] ?? cleared * 200;
        const pts = basePts + b2bBonus;
        curScore += pts;
        curLines += cleared;
        setScore(curScore);
        setLines(curLines);
        setLevel(1 + Math.floor(curLines / 5));
        reportScore('tetris', userId, userName, curScore);

        if (cleared >= 4) {
          bannerText = b2bBonus > 0 ? `🔥 B2B TETRIS! +${pts}` : `🔥 TETRIS! +${pts}`;
          bannerColor = '#00e5ff';
          bannerUntil = now + 1500;
        } else if (cleared === 3) {
          bannerText = `TRIPLE! +${pts}`;
          bannerColor = '#c084fc';
          bannerUntil = now + 1000;
        } else if (cleared === 2) {
          bannerText = `DOUBLE! +${pts}`;
          bannerColor = '#fde047';
          bannerUntil = now + 850;
        }

        if (isBattle) {
          const attack = cleared >= 4 ? 4 : cleared >= 2 ? cleared - 1 : 0;
          sendMove({ name: userName, score: curScore, lines: curLines, attack, grid: encodeGrid(board) }, userId);
        }
      } else if (isBattle) {
        sendMove({ name: userName, score: curScore, lines: curLines, attack: 0, grid: encodeGrid(board) }, userId);
      }

      if (pendingGarbageRef.current > 0) {
        pushGarbageRows(pendingGarbageRef.current);
        pendingGarbageRef.current = 0;
      }
      current = createPiece(nextIdx);
      nextIdx = Math.floor(Math.random() * SHAPES.length);
      holdUsed = false;
      drawMiniPiece(nextCanvasRef.current, nextIdx);
      if (collides(current)) {
        over = true;
        setGameOver(true);
        if (curScore > 0) reportScore('tetris', userId, userName, curScore);
      }
    };

    const triggerHold = () => {
      if (over || holdUsed) return;
      holdUsed = true;
      const curIdx = current.idx;
      if (holdIdx === null) {
        holdIdx = curIdx;
        current = createPiece(nextIdx);
        nextIdx = Math.floor(Math.random() * SHAPES.length);
        drawMiniPiece(nextCanvasRef.current, nextIdx);
      } else {
        const swap = holdIdx;
        holdIdx = curIdx;
        current = createPiece(swap);
      }
      drawMiniPiece(holdCanvasRef.current, holdIdx);
    };

    const draw = (now: number) => {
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

      // Flash rows when lines are cleared
      if (now < flashUntil) {
        const alpha = (flashUntil - now) / 320;
        ctx.fillStyle = `rgba(255,255,255,${Math.min(0.85, alpha)})`;
        for (const r of flashRows) {
          ctx.fillRect(0, r * CELL, COLS * CELL, CELL);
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

      // Celebration particles
      for (let i = sparks.length - 1; i >= 0; i--) {
        const sp = sparks[i];
        if (!sp) continue;
        sp.x += sp.vx;
        sp.y += sp.vy;
        sp.vy += 0.12;
        sp.life--;
        ctx.globalAlpha = Math.max(0, sp.life / 42);
        ctx.fillStyle = sp.color;
        ctx.fillRect(sp.x - 2, sp.y - 2, 4, 4);
        ctx.globalAlpha = 1;
        if (sp.life <= 0) sparks.splice(i, 1);
      }

      // Animated banner for Double / Triple / TETRIS!
      if (now < bannerUntil && bannerText) {
        const progress = 1 - (bannerUntil - now) / 1500;
        const yOff = Math.max(0, progress) * 28;
        ctx.save();
        ctx.fillStyle = 'rgba(9, 11, 18, 0.78)';
        ctx.fillRect(6, ROWS * CELL / 2 - 22 - yOff, COLS * CELL - 12, 34);
        ctx.strokeStyle = bannerColor;
        ctx.lineWidth = 2;
        ctx.strokeRect(6, ROWS * CELL / 2 - 22 - yOff, COLS * CELL - 12, 34);
        ctx.fillStyle = bannerColor;
        ctx.font = 'bold 14px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(bannerText, (COLS * CELL) / 2, ROWS * CELL / 2 - yOff);
        ctx.restore();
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
        else if (!collides(current, -2, 0, rot)) { current.x -= 2; current.shape = rot; }
        else if (!collides(current, 2, 0, rot)) { current.x += 2; current.shape = rot; }
      } else if (e.key === 'c' || e.key === 'C' || e.key === 'Shift') {
        triggerHold();
      } else if (e.key === ' ') {
        while (!collides(current, 0, 1)) current.y++;
        mergeAndSpawn();
      }
    };

    window.addEventListener('keydown', onKeyDown);

    const loop = (now: number) => {
      const interval = Math.max(90, 520 - Math.floor(curLines / 5) * 45);
      if (!over && now - lastDrop >= interval) {
        if (!collides(current, 0, 1)) current.y++;
        else mergeAndSpawn();
        lastDrop = now;
      }
      draw(now);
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
    : t('activities.waitingShort');

  return (
    <div className="flex flex-col items-center gap-3 py-1 w-full max-w-[660px]">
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
            name={opponentStatus?.name ?? opponentLabel}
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

      <div className="flex items-start justify-center gap-3.5 flex-wrap">
        {/* Main player board */}
        <div className="relative rounded-xl overflow-hidden border-2 border-white/15 shadow-2xl">
          <canvas ref={canvasRef} width={COLS * CELL} height={ROWS * CELL} className="block w-[260px] h-[520px]" />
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

        {/* Center HUD: Next + Hold + Stats + Side-by-side toggle */}
        <div className="flex flex-col gap-2.5 w-[112px]">
          <div className="p-2 rounded-xl bg-surface-base/80 border border-white/[0.08] flex flex-col items-center gap-1">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-txt-tertiary">
              {t('activities.tetris.next')}
            </span>
            <canvas ref={nextCanvasRef} width={84} height={56} className="rounded-md block" />
          </div>

          <div className="p-2 rounded-xl bg-surface-base/80 border border-white/[0.08] flex flex-col items-center gap-1">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-txt-tertiary">
              {t('activities.tetris.hold')}
            </span>
            <canvas ref={holdCanvasRef} width={84} height={56} className="rounded-md block" />
          </div>

          <div className="p-2.5 rounded-xl bg-surface-base/80 border border-white/[0.08] space-y-1 text-xs">
            <div className="font-bold text-txt-primary tabular-nums">{t('activities.arcade.score', { value: score })}</div>
            <div className="text-txt-secondary tabular-nums">{t('activities.tetris.lines', { value: lines })}</div>
            <div className="text-accent-primary font-semibold tabular-nums">{t('activities.tetris.level', { value: level })}</div>
          </div>

          {isBattle && (
            <button
              type="button"
              onClick={() => setSideBySide((v) => !v)}
              className={`w-full py-1.5 rounded-lg border text-[11px] font-medium transition-colors ${
                sideBySide
                  ? 'bg-accent-primary/20 border-accent-primary/50 text-accent-primary'
                  : 'bg-surface-base hover:bg-interactive-hover border-white/[0.08] text-txt-secondary'
              }`}
            >
              {t('activities.tetris.sideBySide')}
            </button>
          )}
        </div>

        {/* Live Opponent Side-by-Side Board */}
        {isBattle && sideBySide && (
          <div className="flex flex-col items-center gap-1.5 p-2 rounded-xl bg-surface-base/70 border border-accent-amber/30">
            <span className="text-[11px] font-semibold text-accent-amber truncate max-w-[130px]">
              {opponentStatus?.name ?? opponentLabel}
            </span>
            <canvas
              ref={oppCanvasRef}
              width={COLS * OPP_CELL}
              height={ROWS * OPP_CELL}
              className="rounded-lg border border-white/10 block w-[130px] h-[260px]"
            />
            <span className="text-[11px] font-mono text-txt-secondary tabular-nums">
              {opponentStatus
                ? `${opponentStatus.score} · ${t('activities.tetris.lines', { value: opponentStatus.lines })}`
                : '—'}
            </span>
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
