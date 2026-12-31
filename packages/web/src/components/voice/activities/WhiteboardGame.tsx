import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  subscribeActivityMove,
  subscribeActivityReset,
  useActivityGameStore,
} from '../../../stores/activityGameStore';
import { useAuthStore } from '../../../stores/authStore';
import { useVoiceStore } from '../../../stores/voiceStore';
import { computeEffectiveBrushSize } from './canvasDrawing';

type WhiteboardTool =
  | 'pen'
  | 'highlighter'
  | 'eraser'
  | 'line'
  | 'arrow'
  | 'rect'
  | 'ellipse'
  | 'note'
  | 'pan';

type BoardTheme = 'light' | 'dark' | 'grid';

/** Compact world-space point: [x, y, pressure (0.05..1.0)] */
type InkPoint = [number, number, number];

interface WhiteboardStroke {
  id: string;
  authorId: string;
  tool: 'pen' | 'highlighter' | 'line' | 'arrow' | 'rect' | 'ellipse';
  color: string;
  size: number;
  pressureSensitive: boolean;
  points: InkPoint[];
}

interface StickyNote {
  id: string;
  authorId: string;
  authorName: string;
  x: number;
  y: number;
  text: string;
  color: string;
}

interface RemoteCursor {
  userId: string;
  userName: string;
  x: number;
  y: number;
  color: string;
  updatedAt: number;
}

interface Camera {
  x: number;
  y: number;
  zoom: number;
}

const WORLD_LIMIT = 50_000;
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 5.0;

const PEN_COLORS = [
  '#111827',
  '#ef4444',
  '#f97316',
  '#eab308',
  '#22c55e',
  '#06b6d4',
  '#3b82f6',
  '#8b5cf6',
  '#ec4899',
  '#ffffff',
] as const;

const NOTE_COLORS = ['#fef08a', '#bbf7d0', '#bfdbfe', '#fbcfe8', '#fed7aa'] as const;

const CURSOR_COLORS = [
  '#ef4444', '#f97316', '#22c55e', '#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899', '#eab308',
];

function secureId(prefix: string): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return `${prefix}-${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function colorForUser(userId: string): string {
  let hash = 0;
  for (let i = 0; i < userId.length; i++) {
    hash = ((hash << 5) - hash + userId.charCodeAt(i)) | 0;
  }
  return CURSOR_COLORS[Math.abs(hash) % CURSOR_COLORS.length] ?? '#3b82f6';
}

function distToSegmentSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) {
    const ex = px - ax;
    const ey = py - ay;
    return ex * ex + ey * ey;
  }
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / lenSq, 0, 1);
  const projX = ax + t * dx;
  const projY = ay + t * dy;
  const ex = px - projX;
  const ey = py - projY;
  return ex * ex + ey * ey;
}

function hitTestStroke(stroke: WhiteboardStroke, wx: number, wy: number, radius: number): boolean {
  const pts = stroke.points;
  if (pts.length === 0) return false;
  const hitR = radius + Math.max(stroke.size * 0.8, 6);
  const hitRSq = hitR * hitR;

  if (stroke.tool === 'rect' && pts.length >= 2) {
    const [x1, y1] = pts[0]!;
    const [x2, y2] = pts[pts.length - 1]!;
    const minX = Math.min(x1, x2);
    const maxX = Math.max(x1, x2);
    const minY = Math.min(y1, y2);
    const maxY = Math.max(y1, y2);
    if (wx < minX - hitR || wx > maxX + hitR || wy < minY - hitR || wy > maxY + hitR) return false;
    return (
      distToSegmentSq(wx, wy, minX, minY, maxX, minY) <= hitRSq ||
      distToSegmentSq(wx, wy, maxX, minY, maxX, maxY) <= hitRSq ||
      distToSegmentSq(wx, wy, maxX, maxY, minX, maxY) <= hitRSq ||
      distToSegmentSq(wx, wy, minX, maxY, minX, minY) <= hitRSq
    );
  }

  if (stroke.tool === 'ellipse' && pts.length >= 2) {
    const [x1, y1] = pts[0]!;
    const [x2, y2] = pts[pts.length - 1]!;
    const cx = (x1 + x2) / 2;
    const cy = (y1 + y2) / 2;
    const rx = Math.max(Math.abs(x2 - x1) / 2, 1);
    const ry = Math.max(Math.abs(y2 - y1) / 2, 1);
    const norm = Math.hypot((wx - cx) / rx, (wy - cy) / ry);
    const tol = hitR / Math.min(rx, ry);
    return Math.abs(norm - 1) <= Math.max(tol, 0.15);
  }

  if ((stroke.tool === 'line' || stroke.tool === 'arrow') && pts.length >= 2) {
    const [x1, y1] = pts[0]!;
    const [x2, y2] = pts[pts.length - 1]!;
    return distToSegmentSq(wx, wy, x1, y1, x2, y2) <= hitRSq;
  }

  if (pts.length === 1) {
    const [x0, y0] = pts[0]!;
    return (wx - x0) ** 2 + (wy - y0) ** 2 <= hitRSq;
  }

  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1]!;
    const [bx, by] = pts[i]!;
    if (distToSegmentSq(wx, wy, ax, ay, bx, by) <= hitRSq) return true;
  }
  return false;
}

function drawStrokeOnCtx(ctx: CanvasRenderingContext2D, stroke: WhiteboardStroke): void {
  const pts = stroke.points;
  if (pts.length === 0) return;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = stroke.color;
  ctx.fillStyle = stroke.color;
  if (stroke.tool === 'highlighter') {
    ctx.globalAlpha = 0.34;
  }

  if (stroke.tool === 'rect' && pts.length >= 2) {
    const [x1, y1] = pts[0]!;
    const [x2, y2] = pts[pts.length - 1]!;
    ctx.lineWidth = stroke.size;
    ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
    ctx.restore();
    return;
  }

  if (stroke.tool === 'ellipse' && pts.length >= 2) {
    const [x1, y1] = pts[0]!;
    const [x2, y2] = pts[pts.length - 1]!;
    const cx = (x1 + x2) / 2;
    const cy = (y1 + y2) / 2;
    const rx = Math.abs(x2 - x1) / 2;
    const ry = Math.abs(y2 - y1) / 2;
    ctx.lineWidth = stroke.size;
    ctx.beginPath();
    ctx.ellipse(cx, cy, Math.max(rx, 0.5), Math.max(ry, 0.5), 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if ((stroke.tool === 'line' || stroke.tool === 'arrow') && pts.length >= 2) {
    const [x1, y1] = pts[0]!;
    const [x2, y2] = pts[pts.length - 1]!;
    ctx.lineWidth = stroke.size;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    if (stroke.tool === 'arrow') {
      const angle = Math.atan2(y2 - y1, x2 - x1);
      const headLen = Math.max(12, stroke.size * 3.2);
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - headLen * Math.cos(angle - Math.PI / 6), y2 - headLen * Math.sin(angle - Math.PI / 6));
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - headLen * Math.cos(angle + Math.PI / 6), y2 - headLen * Math.sin(angle + Math.PI / 6));
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  const widthFor = (p: number) => {
    const base = stroke.tool === 'highlighter' ? stroke.size * 3.2 : stroke.size;
    return stroke.pressureSensitive ? computeEffectiveBrushSize(base, 'pen', p) : base;
  };

  if (pts.length === 1) {
    const [x0, y0, p0] = pts[0]!;
    ctx.beginPath();
    ctx.arc(x0, y0, Math.max(widthFor(p0) / 2, 0.8), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  // Smooth quadratic midpoint ink with per-segment pressure width
  let prevMidX = pts[0]![0];
  let prevMidY = pts[0]![1];
  for (let i = 1; i < pts.length; i++) {
    const prev = pts[i - 1]!;
    const curr = pts[i]!;
    const midX = (prev[0] + curr[0]) / 2;
    const midY = (prev[1] + curr[1]) / 2;
    const avgP = (prev[2] + curr[2]) / 2;

    ctx.lineWidth = widthFor(avgP);
    ctx.beginPath();
    ctx.moveTo(prevMidX, prevMidY);
    ctx.quadraticCurveTo(prev[0], prev[1], midX, midY);
    ctx.stroke();

    prevMidX = midX;
    prevMidY = midY;
  }

  const last = pts[pts.length - 1]!;
  ctx.lineWidth = widthFor(last[2]);
  ctx.beginPath();
  ctx.moveTo(prevMidX, prevMidY);
  ctx.lineTo(last[0], last[1]);
  ctx.stroke();

  ctx.restore();
}

function isValidPoint(v: unknown): v is InkPoint {
  return (
    Array.isArray(v) &&
    v.length === 3 &&
    typeof v[0] === 'number' &&
    typeof v[1] === 'number' &&
    typeof v[2] === 'number' &&
    Number.isFinite(v[0]) &&
    Number.isFinite(v[1]) &&
    Number.isFinite(v[2])
  );
}

function isValidStroke(v: unknown): v is WhiteboardStroke {
  if (!v || typeof v !== 'object') return false;
  const s = v as Record<string, unknown>;
  return (
    typeof s.id === 'string' &&
    typeof s.authorId === 'string' &&
    typeof s.tool === 'string' &&
    typeof s.color === 'string' &&
    typeof s.size === 'number' &&
    typeof s.pressureSensitive === 'boolean' &&
    Array.isArray(s.points) &&
    s.points.every(isValidPoint)
  );
}

function isValidNote(v: unknown): v is StickyNote {
  if (!v || typeof v !== 'object') return false;
  const n = v as Record<string, unknown>;
  return (
    typeof n.id === 'string' &&
    typeof n.authorId === 'string' &&
    typeof n.authorName === 'string' &&
    typeof n.x === 'number' &&
    typeof n.y === 'number' &&
    typeof n.text === 'string' &&
    typeof n.color === 'string'
  );
}

export function WhiteboardGame() {
  const { t } = useTranslation('voice');
  const session = useActivityGameStore((s) => s.session);
  const sendMove = useActivityGameStore((s) => s.sendMove);
  const sendReset = useActivityGameStore((s) => s.sendReset);
  const user = useAuthStore((s) => s.user);
  const authToken = useAuthStore((s) => s.token);
  const currentVoiceChannelId = useVoiceStore((s) => s.currentVoiceChannelId);
  const activeDmCallId = useVoiceStore((s) => s.activeDmCall?.dmChannelId ?? null);
  const boardKey = currentVoiceChannelId || activeDmCallId || 'global';
  const userId = user?.id ?? 'local';
  const userName = user?.displayName || user?.username || 'Player';
  const isSpectator = session?.role === 'spectator';

  const [tool, setTool] = useState<WhiteboardTool>('pen');
  const [color, setColor] = useState<string>('#111827');
  const [brushSize, setBrushSize] = useState<number>(4);
  const [noteColor, setNoteColor] = useState<string>(NOTE_COLORS[0]);
  const [boardTheme, setBoardTheme] = useState<BoardTheme>('light');
  const [zoomPercent, setZoomPercent] = useState<number>(100);
  const [spacePressed, setSpacePressed] = useState(false);
  const [penDetected, setPenDetected] = useState(false);
  const [notes, setNotes] = useState<StickyNote[]>([]);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [strokeCount, setStrokeCount] = useState(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // Mutable scene state for 60fps canvas rendering without React re-render overhead
  const cameraRef = useRef<Camera>({ x: 0, y: 0, zoom: 1 });
  const cameraAnimRef = useRef<number | null>(null);
  const strokesRef = useRef<Map<string, WhiteboardStroke>>(new Map());
  const strokeOrderRef = useRef<string[]>([]);
  const notesRef = useRef<StickyNote[]>([]);
  const remoteCursorsRef = useRef<Map<string, RemoteCursor>>(new Map());
  const myUndoStackRef = useRef<WhiteboardStroke[]>([]);
  const myRedoStackRef = useRef<WhiteboardStroke[]>([]);

  // Active gesture state
  const activeStrokeRef = useRef<WhiteboardStroke | null>(null);
  const unsentPointsRef = useRef<InkPoint[]>([]);
  const lastChunkSentAtRef = useRef<number>(0);
  const lastCursorSentAtRef = useRef<number>(0);
  const isPanningRef = useRef(false);
  const panStartRef = useRef<{ sx: number; sy: number; cx: number; cy: number } | null>(null);
  const isErasingRef = useRef(false);
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStartRef = useRef<{ dist: number; midX: number; midY: number; cam: Camera } | null>(null);
  const needsRenderRef = useRef(true);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const boardThemeRef = useRef<BoardTheme>(boardTheme);
  boardThemeRef.current = boardTheme;

  const scheduleRender = useCallback(() => {
    needsRenderRef.current = true;
  }, []);

  const persistBoardSoon = useCallback(() => {
    if (isSpectator) return;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      const strokes = strokeOrderRef.current
        .map((id) => strokesRef.current.get(id))
        .filter((s): s is WhiteboardStroke => Boolean(s))
        .slice(-600);
      const currentNotes = notesRef.current.slice(-100);
      try {
        localStorage.setItem(
          `balacopapo_wb_${boardKey}`,
          JSON.stringify({ strokes, notes: currentNotes, updatedAt: Date.now() }),
        );
      } catch {
        // Ignore storage quota errors
      }
      if (!authToken) return;
      void fetch(`/api/activities/whiteboard/${encodeURIComponent(boardKey)}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ strokes, notes: currentNotes }),
      }).catch(() => {});
    }, 1000);
  }, [authToken, boardKey, isSpectator]);

  const syncUndoFlags = useCallback(() => {
    setCanUndo(myUndoStackRef.current.length > 0);
    setCanRedo(myRedoStackRef.current.length > 0);
    setStrokeCount(strokeOrderRef.current.length);
  }, []);

  const upsertStroke = useCallback(
    (stroke: WhiteboardStroke) => {
      if (!strokesRef.current.has(stroke.id)) {
        strokeOrderRef.current.push(stroke.id);
      }
      strokesRef.current.set(stroke.id, stroke);
      setStrokeCount(strokeOrderRef.current.length);
      scheduleRender();
    },
    [scheduleRender],
  );

  const removeStrokeById = useCallback(
    (strokeId: string) => {
      if (!strokesRef.current.has(strokeId)) return;
      strokesRef.current.delete(strokeId);
      strokeOrderRef.current = strokeOrderRef.current.filter((id) => id !== strokeId);
      setStrokeCount(strokeOrderRef.current.length);
      scheduleRender();
    },
    [scheduleRender],
  );

  const screenToWorld = useCallback((sx: number, sy: number): { wx: number; wy: number } => {
    const canvas = canvasRef.current;
    const cam = cameraRef.current;
    const w = canvas ? canvas.clientWidth : 800;
    const h = canvas ? canvas.clientHeight : 500;
    return {
      wx: (sx - w / 2) / cam.zoom + cam.x,
      wy: (sy - h / 2) / cam.zoom + cam.y,
    };
  }, []);

  const worldToScreen = useCallback((wx: number, wy: number): { sx: number; sy: number } => {
    const canvas = canvasRef.current;
    const cam = cameraRef.current;
    const w = canvas ? canvas.clientWidth : 800;
    const h = canvas ? canvas.clientHeight : 500;
    return {
      sx: (wx - cam.x) * cam.zoom + w / 2,
      sy: (wy - cam.y) * cam.zoom + h / 2,
    };
  }, []);

  // Force React overlay (sticky notes) to track camera changes smoothly
  const [, setCameraTick] = useState(0);
  const bumpCameraUI = useCallback(() => {
    setZoomPercent(Math.round(cameraRef.current.zoom * 100));
    setCameraTick((v) => (v + 1) & 0x7fffffff);
    scheduleRender();
  }, [scheduleRender]);

  const animateCameraTo = useCallback(
    (target: Camera) => {
      if (cameraAnimRef.current !== null) {
        cancelAnimationFrame(cameraAnimRef.current);
      }
      const start: Camera = { ...cameraRef.current };
      const startAt = performance.now();
      const duration = 260;

      const step = (now: number) => {
        const progress = clamp((now - startAt) / duration, 0, 1);
        const eased = 1 - Math.pow(1 - progress, 3);
        cameraRef.current = {
          x: start.x + (target.x - start.x) * eased,
          y: start.y + (target.y - start.y) * eased,
          zoom: start.zoom + (target.zoom - start.zoom) * eased,
        };
        bumpCameraUI();
        if (progress < 1) {
          cameraAnimRef.current = requestAnimationFrame(step);
        } else {
          cameraAnimRef.current = null;
        }
      };
      cameraAnimRef.current = requestAnimationFrame(step);
    },
    [bumpCameraUI],
  );

  const zoomAtPoint = useCallback(
    (factor: number, pivotSx?: number, pivotSy?: number) => {
      const canvas = canvasRef.current;
      const w = canvas ? canvas.clientWidth : 800;
      const h = canvas ? canvas.clientHeight : 500;
      const sx = pivotSx ?? w / 2;
      const sy = pivotSy ?? h / 2;
      const cam = cameraRef.current;
      const nextZoom = clamp(cam.zoom * factor, MIN_ZOOM, MAX_ZOOM);
      if (nextZoom === cam.zoom) return;

      const wxBefore = (sx - w / 2) / cam.zoom + cam.x;
      const wyBefore = (sy - h / 2) / cam.zoom + cam.y;
      const nextX = clamp(wxBefore - (sx - w / 2) / nextZoom, -WORLD_LIMIT, WORLD_LIMIT);
      const nextY = clamp(wyBefore - (sy - h / 2) / nextZoom, -WORLD_LIMIT, WORLD_LIMIT);
      cameraRef.current = { x: nextX, y: nextY, zoom: nextZoom };
      bumpCameraUI();
    },
    [bumpCameraUI],
  );

  const centerOnOrigin = useCallback(() => {
    animateCameraTo({ x: 0, y: 0, zoom: 1 });
  }, [animateCameraTo]);

  // Spacebar temporary pan shortcut & Ctrl+Z / Ctrl+Y undo/redo
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT')) return;
      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        setSpacePressed(true);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        const last = myUndoStackRef.current.pop();
        if (last) {
          myRedoStackRef.current.push(last);
          removeStrokeById(last.id);
          sendMove({ kind: 'wb_erase', strokeId: last.id }, userId);
          syncUndoFlags();
        }
      } else if (
        (e.ctrlKey || e.metaKey) &&
        (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))
      ) {
        e.preventDefault();
        const redo = myRedoStackRef.current.pop();
        if (redo) {
          myUndoStackRef.current.push(redo);
          upsertStroke(redo);
          sendMove({ kind: 'wb_stroke', stroke: redo }, userId);
          syncUndoFlags();
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpacePressed(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [removeStrokeById, sendMove, syncUndoFlags, upsertStroke, userId]);

  // Main render loop (60fps dirty-checked + remote cursor fade)
  useEffect(() => {
    let rafId = 0;

    const renderFrame = () => {
      const canvas = canvasRef.current;
      const container = containerRef.current;
      if (canvas && container) {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const cssW = Math.max(1, container.clientWidth);
        const cssH = Math.max(1, container.clientHeight);
        const targetW = Math.round(cssW * dpr);
        const targetH = Math.round(cssH * dpr);
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
          needsRenderRef.current = true;
        }

        // Expire stale remote cursors (> 4s)
        const now = Date.now();
        for (const [cid, cur] of remoteCursorsRef.current) {
          if (now - cur.updatedAt > 4000) {
            remoteCursorsRef.current.delete(cid);
            needsRenderRef.current = true;
          }
        }

        if (needsRenderRef.current) {
          needsRenderRef.current = false;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            const cam = cameraRef.current;
            const theme = boardThemeRef.current;

            ctx.save();
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

            // Background fill
            ctx.fillStyle =
              theme === 'dark' ? '#18181b' : theme === 'grid' ? '#fffdf7' : '#f8fafc';
            ctx.fillRect(0, 0, cssW, cssH);

            // Adaptive infinite dot/grid pattern
            let step = 32;
            while (step * cam.zoom < 18) step *= 2;
            while (step * cam.zoom > 72) step /= 2;

            const leftW = -cssW / 2 / cam.zoom + cam.x;
            const rightW = cssW / 2 / cam.zoom + cam.x;
            const topW = -cssH / 2 / cam.zoom + cam.y;
            const bottomW = cssH / 2 / cam.zoom + cam.y;

            const startX = Math.floor(leftW / step) * step;
            const startY = Math.floor(topW / step) * step;

            if (theme === 'grid') {
              ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
              ctx.lineWidth = 1;
              ctx.beginPath();
              for (let x = startX; x <= rightW; x += step) {
                const sx = (x - cam.x) * cam.zoom + cssW / 2;
                ctx.moveTo(sx, 0);
                ctx.lineTo(sx, cssH);
              }
              for (let y = startY; y <= bottomW; y += step) {
                const sy = (y - cam.y) * cam.zoom + cssH / 2;
                ctx.moveTo(0, sy);
                ctx.lineTo(cssW, sy);
              }
              ctx.stroke();
            } else {
              ctx.fillStyle =
                theme === 'dark' ? 'rgba(255, 255, 255, 0.14)' : 'rgba(15, 23, 42, 0.16)';
              const dotR = clamp(1.2 * Math.sqrt(cam.zoom), 0.8, 2.2);
              for (let x = startX; x <= rightW; x += step) {
                const sx = (x - cam.x) * cam.zoom + cssW / 2;
                for (let y = startY; y <= bottomW; y += step) {
                  const sy = (y - cam.y) * cam.zoom + cssH / 2;
                  ctx.fillRect(sx - dotR / 2, sy - dotR / 2, dotR, dotR);
                }
              }
            }

            // World-space transform for origin marker and ink strokes
            ctx.save();
            ctx.translate(cssW / 2, cssH / 2);
            ctx.scale(cam.zoom, cam.zoom);
            ctx.translate(-cam.x, -cam.y);

            // Subtle origin (0, 0) home crosshair
            ctx.strokeStyle =
              theme === 'dark' ? 'rgba(99, 102, 241, 0.35)' : 'rgba(99, 102, 241, 0.28)';
            ctx.lineWidth = 1.5 / cam.zoom;
            const arm = 18 / cam.zoom;
            ctx.beginPath();
            ctx.moveTo(-arm, 0);
            ctx.lineTo(arm, 0);
            ctx.moveTo(0, -arm);
            ctx.lineTo(0, arm);
            ctx.stroke();

            // Render all committed + live strokes
            for (const id of strokeOrderRef.current) {
              const s = strokesRef.current.get(id);
              if (s) drawStrokeOnCtx(ctx, s);
            }
            ctx.restore();

            // Render remote collaborators' live cursors in screen space
            for (const cur of remoteCursorsRef.current.values()) {
              const sx = (cur.x - cam.x) * cam.zoom + cssW / 2;
              const sy = (cur.y - cam.y) * cam.zoom + cssH / 2;
              if (sx < -60 || sx > cssW + 60 || sy < -40 || sy > cssH + 40) continue;

              ctx.save();
              ctx.translate(sx, sy);
              // Pointer arrow
              ctx.fillStyle = cur.color;
              ctx.beginPath();
              ctx.moveTo(0, 0);
              ctx.lineTo(12, 6);
              ctx.lineTo(6, 8);
              ctx.lineTo(4, 14);
              ctx.closePath();
              ctx.fill();
              ctx.strokeStyle = '#ffffff';
              ctx.lineWidth = 1.2;
              ctx.stroke();

              // Name tag pill
              ctx.font = '600 11px system-ui, -apple-system, sans-serif';
              const labelW = ctx.measureText(cur.userName).width + 10;
              ctx.fillStyle = cur.color;
              ctx.beginPath();
              ctx.roundRect(10, 10, labelW, 18, 6);
              ctx.fill();
              ctx.fillStyle = '#ffffff';
              ctx.fillText(cur.userName, 15, 22.5);
              ctx.restore();
            }

            ctx.restore();
          }
        }
      }
      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);
    const ro = new ResizeObserver(() => scheduleRender());
    if (containerRef.current) ro.observe(containerRef.current);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      if (cameraAnimRef.current !== null) cancelAnimationFrame(cameraAnimRef.current);
    };
  }, [scheduleRender]);

  // Multiplayer sync via LiveKit DataChannel
  useEffect(() => {
    const unsubMove = subscribeActivityMove((msg) => {
      if (msg.gameId !== 'whiteboard') return;
      if (session && msg.sessionId !== session.sessionId) return;
      const p = msg.payload;
      const kind = p.kind;

      if (kind === 'wb_chunk') {
        const strokeId = typeof p.strokeId === 'string' ? p.strokeId : null;
        const rawPoints = Array.isArray(p.points) ? p.points.filter(isValidPoint) : [];
        if (!strokeId || rawPoints.length === 0) return;

        const existing = strokesRef.current.get(strokeId);
        if (existing) {
          existing.points.push(...rawPoints);
          scheduleRender();
        } else {
          const toolVal = p.tool;
          const validTool: WhiteboardStroke['tool'] =
            toolVal === 'highlighter' ||
            toolVal === 'line' ||
            toolVal === 'arrow' ||
            toolVal === 'rect' ||
            toolVal === 'ellipse'
              ? toolVal
              : 'pen';
          upsertStroke({
            id: strokeId,
            authorId: msg.senderId,
            tool: validTool,
            color: typeof p.color === 'string' ? p.color : '#111827',
            size: typeof p.size === 'number' ? p.size : 4,
            pressureSensitive: Boolean(p.pressureSensitive),
            points: rawPoints,
          });
        }
      } else if (kind === 'wb_stroke') {
        if (isValidStroke(p.stroke)) {
          upsertStroke(p.stroke);
        }
      } else if (kind === 'wb_erase') {
        if (typeof p.strokeId === 'string') {
          removeStrokeById(p.strokeId);
        }
      } else if (kind === 'wb_note_upsert') {
        if (isValidNote(p.note)) {
          const incoming = p.note;
          setNotes((prev) => {
            const exists = prev.some((n) => n.id === incoming.id);
            const next = exists
              ? prev.map((n) => (n.id === incoming.id ? incoming : n))
              : [...prev, incoming];
            notesRef.current = next;
            return next;
          });
        }
      } else if (kind === 'wb_note_delete') {
        if (typeof p.noteId === 'string') {
          const targetId = p.noteId;
          setNotes((prev) => {
            const next = prev.filter((n) => n.id !== targetId);
            notesRef.current = next;
            return next;
          });
        }
      } else if (kind === 'wb_cursor') {
        if (
          typeof p.x === 'number' &&
          typeof p.y === 'number' &&
          typeof p.userName === 'string'
        ) {
          remoteCursorsRef.current.set(msg.senderId, {
            userId: msg.senderId,
            userName: p.userName,
            x: p.x,
            y: p.y,
            color: typeof p.color === 'string' ? p.color : colorForUser(msg.senderId),
            updatedAt: Date.now(),
          });
          scheduleRender();
        }
      } else if (kind === 'wb_sync_req') {
        // Host (or anyone holding strokes when host isn't set) sends chunked state to late joiners
        const isHost = !session || session.role === 'host';
        if (!isHost) return;
        const allStrokes = strokeOrderRef.current
          .map((id) => strokesRef.current.get(id))
          .filter((s): s is WhiteboardStroke => Boolean(s));
        // Send in safe batches of up to 8 strokes (~< 32KB per message)
        for (let i = 0; i < allStrokes.length; i += 8) {
          sendMove({ kind: 'wb_sync_res', strokes: allStrokes.slice(i, i + 8) }, userId);
        }
        if (notesRef.current.length > 0) {
          sendMove({ kind: 'wb_sync_res', notes: notesRef.current }, userId);
        }
      } else if (kind === 'wb_sync_res') {
        if (Array.isArray(p.strokes)) {
          for (const raw of p.strokes) {
            if (isValidStroke(raw) && !strokesRef.current.has(raw.id)) {
              upsertStroke(raw);
            }
          }
        }
        if (Array.isArray(p.notes)) {
          const validNotes = p.notes.filter(isValidNote);
          if (validNotes.length > 0) {
            setNotes((prev) => {
              const map = new Map(prev.map((n) => [n.id, n]));
              for (const n of validNotes) map.set(n.id, n);
              const next = Array.from(map.values());
              notesRef.current = next;
              return next;
            });
          }
        }
      }
    });

    const unsubReset = subscribeActivityReset((msg) => {
      if (msg.gameId !== 'whiteboard') return;
      if (session && msg.sessionId !== session.sessionId) return;
      strokesRef.current.clear();
      strokeOrderRef.current = [];
      myUndoStackRef.current = [];
      myRedoStackRef.current = [];
      notesRef.current = [];
      setNotes([]);
      setEditingNoteId(null);
      syncUndoFlags();
      scheduleRender();
    });

    return () => {
      unsubMove();
      unsubReset();
    };
  }, [removeStrokeById, scheduleRender, sendMove, session, syncUndoFlags, upsertStroke, userId]);

  // Load saved board for this channel (local cache + server 7-day persistent board)
  useEffect(() => {
    let cancelled = false;
    const applyLoaded = (rawStrokes: unknown, rawNotes: unknown) => {
      if (cancelled) return;
      if (Array.isArray(rawStrokes)) {
        for (const raw of rawStrokes) {
          if (isValidStroke(raw) && !strokesRef.current.has(raw.id)) {
            upsertStroke(raw);
          }
        }
      }
      if (Array.isArray(rawNotes)) {
        const validNotes = rawNotes.filter(isValidNote);
        if (validNotes.length > 0) {
          setNotes((prev) => {
            const map = new Map(prev.map((n) => [n.id, n]));
            for (const n of validNotes) map.set(n.id, n);
            const next = Array.from(map.values());
            notesRef.current = next;
            return next;
          });
        }
      }
    };

    try {
      const cachedRaw = localStorage.getItem(`balacopapo_wb_${boardKey}`);
      if (cachedRaw) {
        const cached = JSON.parse(cachedRaw) as { strokes?: unknown; notes?: unknown; updatedAt?: number };
        if (!cached.updatedAt || Date.now() - cached.updatedAt < 7 * 24 * 60 * 60 * 1000) {
          applyLoaded(cached.strokes, cached.notes);
        }
      }
    } catch {
      // Ignore corrupt cache
    }

    if (authToken) {
      void fetch(`/api/activities/whiteboard/${encodeURIComponent(boardKey)}`, {
        headers: { Authorization: `Bearer ${authToken}` },
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data: { strokes?: unknown; notes?: unknown } | null) => {
          if (data) applyLoaded(data.strokes, data.notes);
        })
        .catch(() => {});
    }

    return () => {
      cancelled = true;
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    };
  }, [authToken, boardKey, upsertStroke]);

  // Ask peers for existing board state when joining an active room
  useEffect(() => {
    if (!session || session.role === 'host' || session.role === 'solo') return;
    const timer = setTimeout(() => {
      sendMove({ kind: 'wb_sync_req' }, userId);
    }, 250);
    return () => clearTimeout(timer);
  }, [sendMove, session, userId]);

  const flushStrokeChunk = useCallback(
    (force = false) => {
      const active = activeStrokeRef.current;
      if (!active) return;
      const now = performance.now();
      if (!force && now - lastChunkSentAtRef.current < 40) return;
      if (unsentPointsRef.current.length === 0) return;

      const batch = unsentPointsRef.current;
      unsentPointsRef.current = [];
      lastChunkSentAtRef.current = now;

      sendMove(
        {
          kind: 'wb_chunk',
          strokeId: active.id,
          tool: active.tool,
          color: active.color,
          size: active.size,
          pressureSensitive: active.pressureSensitive,
          points: batch,
        },
        userId,
      );
    },
    [sendMove, userId],
  );

  const eraseAtWorld = useCallback(
    (wx: number, wy: number) => {
      const eraseRadius = Math.max(12, brushSize * 2) / cameraRef.current.zoom;
      const toRemove: string[] = [];
      for (const id of strokeOrderRef.current) {
        const s = strokesRef.current.get(id);
        if (s && hitTestStroke(s, wx, wy, eraseRadius)) {
          toRemove.push(id);
        }
      }
      for (const id of toRemove) {
        removeStrokeById(id);
        sendMove({ kind: 'wb_erase', strokeId: id }, userId);
      }
      if (toRemove.length > 0) persistBoardSoon();
    },
    [brushSize, persistBoardSoon, removeStrokeById, sendMove, userId],
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(e.pointerId);

    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    activePointersRef.current.set(e.pointerId, { x: sx, y: sy });

    // Two-finger pinch-to-zoom + pan on touchscreens
    if (activePointersRef.current.size === 2) {
      activeStrokeRef.current = null;
      isErasingRef.current = false;
      isPanningRef.current = false;
      const pts = Array.from(activePointersRef.current.values());
      const p0 = pts[0]!;
      const p1 = pts[1]!;
      pinchStartRef.current = {
        dist: Math.max(1, Math.hypot(p1.x - p0.x, p1.y - p0.y)),
        midX: (p0.x + p1.x) / 2,
        midY: (p0.y + p1.y) / 2,
        cam: { ...cameraRef.current },
      };
      return;
    }

    if (e.pointerType === 'pen' && !penDetected) {
      setPenDetected(true);
    }

    // Pan with Hand tool, Spacebar, middle mouse, right mouse, or spectator mode
    const shouldPan =
      tool === 'pan' || spacePressed || e.button === 1 || e.button === 2 || isSpectator;
    if (shouldPan) {
      isPanningRef.current = true;
      panStartRef.current = {
        sx,
        sy,
        cx: cameraRef.current.x,
        cy: cameraRef.current.y,
      };
      return;
    }

    const { wx, wy } = screenToWorld(sx, sy);

    if (tool === 'note') {
      const newNote: StickyNote = {
        id: secureId('note'),
        authorId: userId,
        authorName: userName,
        x: round1(wx),
        y: round1(wy),
        text: '',
        color: noteColor,
      };
      setNotes((prev) => {
        const next = [...prev, newNote];
        notesRef.current = next;
        return next;
      });
      setEditingNoteId(newNote.id);
      sendMove({ kind: 'wb_note_upsert', note: newNote }, userId);
      setTool('pan');
      return;
    }

    if (tool === 'eraser') {
      isErasingRef.current = true;
      eraseAtWorld(wx, wy);
      return;
    }

    const pressure = e.pointerType === 'pen' && e.pressure > 0 ? round2(e.pressure) : 0.5;
    const startPt: InkPoint = [round1(wx), round1(wy), pressure];
    const stroke: WhiteboardStroke = {
      id: secureId('st'),
      authorId: userId,
      tool,
      color,
      size: brushSize,
      pressureSensitive: e.pointerType === 'pen',
      points: [startPt],
    };

    activeStrokeRef.current = stroke;
    unsentPointsRef.current = [startPt];
    lastChunkSentAtRef.current = 0;
    upsertStroke(stroke);

    if (tool === 'pen' || tool === 'highlighter') {
      flushStrokeChunk(true);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, { x: sx, y: sy });
    }

    // Two-finger pinch zoom & pan
    if (activePointersRef.current.size === 2 && pinchStartRef.current) {
      const pts = Array.from(activePointersRef.current.values());
      const p0 = pts[0]!;
      const p1 = pts[1]!;
      const dist = Math.max(1, Math.hypot(p1.x - p0.x, p1.y - p0.y));
      const midX = (p0.x + p1.x) / 2;
      const midY = (p0.y + p1.y) / 2;
      const start = pinchStartRef.current;
      const nextZoom = clamp(start.cam.zoom * (dist / start.dist), MIN_ZOOM, MAX_ZOOM);
      const dx = (midX - start.midX) / nextZoom;
      const dy = (midY - start.midY) / nextZoom;
      cameraRef.current = {
        x: clamp(start.cam.x - dx, -WORLD_LIMIT, WORLD_LIMIT),
        y: clamp(start.cam.y - dy, -WORLD_LIMIT, WORLD_LIMIT),
        zoom: nextZoom,
      };
      bumpCameraUI();
      return;
    }

    // Throttled live cursor broadcast
    const { wx, wy } = screenToWorld(sx, sy);
    const now = performance.now();
    if (now - lastCursorSentAtRef.current >= 70) {
      lastCursorSentAtRef.current = now;
      sendMove(
        {
          kind: 'wb_cursor',
          x: round1(wx),
          y: round1(wy),
          userName,
          color: colorForUser(userId),
        },
        userId,
      );
    }

    if (isPanningRef.current && panStartRef.current) {
      const cam = cameraRef.current;
      const dx = (sx - panStartRef.current.sx) / cam.zoom;
      const dy = (sy - panStartRef.current.sy) / cam.zoom;
      cameraRef.current = {
        ...cam,
        x: clamp(panStartRef.current.cx - dx, -WORLD_LIMIT, WORLD_LIMIT),
        y: clamp(panStartRef.current.cy - dy, -WORLD_LIMIT, WORLD_LIMIT),
      };
      bumpCameraUI();
      return;
    }

    if (isErasingRef.current) {
      eraseAtWorld(wx, wy);
      return;
    }

    const active = activeStrokeRef.current;
    if (!active) return;

    if (active.tool === 'pen' || active.tool === 'highlighter') {
      // Use getCoalescedEvents for silky-smooth high-refresh stylus input
      const nativeEvt = e.nativeEvent as PointerEvent;
      const coalesced =
        typeof nativeEvt.getCoalescedEvents === 'function'
          ? nativeEvt.getCoalescedEvents()
          : [nativeEvt];
      const eventsToProcess = coalesced.length > 0 ? coalesced : [nativeEvt];

      for (const ce of eventsToProcess) {
        const csx = ce.clientX - rect.left;
        const csy = ce.clientY - rect.top;
        const pos = screenToWorld(csx, csy);
        const lastPt = active.points[active.points.length - 1];
        const minDist = 1.2 / cameraRef.current.zoom;
        if (lastPt && Math.hypot(pos.wx - lastPt[0], pos.wy - lastPt[1]) < minDist) {
          continue;
        }
        const p = ce.pointerType === 'pen' && ce.pressure > 0 ? round2(ce.pressure) : 0.5;
        const pt: InkPoint = [round1(pos.wx), round1(pos.wy), p];
        active.points.push(pt);
        unsentPointsRef.current.push(pt);
      }
      scheduleRender();
      flushStrokeChunk(false);
    } else {
      // Shape preview: keep start point + live end point
      const endPt: InkPoint = [round1(wx), round1(wy), 0.5];
      if (active.points.length === 1) {
        active.points.push(endPt);
      } else {
        active.points[1] = endPt;
      }
      scheduleRender();
    }
  };

  const finishPointer = (e: React.PointerEvent<HTMLCanvasElement>) => {
    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size < 2) {
      pinchStartRef.current = null;
    }

    if (isPanningRef.current) {
      isPanningRef.current = false;
      panStartRef.current = null;
    }
    if (isErasingRef.current) {
      isErasingRef.current = false;
    }

    const active = activeStrokeRef.current;
    if (active) {
      if (active.tool === 'pen' || active.tool === 'highlighter') {
        flushStrokeChunk(true);
      } else if (active.points.length >= 2) {
        sendMove({ kind: 'wb_stroke', stroke: active }, userId);
      }
      myUndoStackRef.current.push({ ...active, points: [...active.points] });
      myRedoStackRef.current = [];
      activeStrokeRef.current = null;
      unsentPointsRef.current = [];
      syncUndoFlags();
      persistBoardSoon();
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    zoomAtPoint(factor, sx, sy);
  };

  const handleUndo = () => {
    const last = myUndoStackRef.current.pop();
    if (!last) return;
    myRedoStackRef.current.push(last);
    removeStrokeById(last.id);
    sendMove({ kind: 'wb_erase', strokeId: last.id }, userId);
    syncUndoFlags();
    persistBoardSoon();
  };

  const handleRedo = () => {
    const redo = myRedoStackRef.current.pop();
    if (!redo) return;
    myUndoStackRef.current.push(redo);
    upsertStroke(redo);
    sendMove({ kind: 'wb_stroke', stroke: redo }, userId);
    syncUndoFlags();
    persistBoardSoon();
  };

  const handleClearBoard = () => {
    strokesRef.current.clear();
    strokeOrderRef.current = [];
    myUndoStackRef.current = [];
    myRedoStackRef.current = [];
    notesRef.current = [];
    setNotes([]);
    setEditingNoteId(null);
    syncUndoFlags();
    scheduleRender();
    sendReset(userId);
    try {
      localStorage.removeItem(`balacopapo_wb_${boardKey}`);
    } catch {
      // Ignore
    }
    if (authToken) {
      void fetch(`/api/activities/whiteboard/${encodeURIComponent(boardKey)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` },
      }).catch(() => {});
    }
  };

  const handleExportPng = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const link = document.createElement('a');
    link.download = `whiteboard-${Date.now()}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  };

  const updateNoteText = (noteId: string, text: string) => {
    setNotes((prev) => {
      const next = prev.map((n) => (n.id === noteId ? { ...n, text } : n));
      notesRef.current = next;
      const updated = next.find((n) => n.id === noteId);
      if (updated) {
        sendMove({ kind: 'wb_note_upsert', note: updated }, userId);
        persistBoardSoon();
      }
      return next;
    });
  };

  const deleteNote = (noteId: string) => {
    setNotes((prev) => {
      const next = prev.filter((n) => n.id !== noteId);
      notesRef.current = next;
      return next;
    });
    if (editingNoteId === noteId) setEditingNoteId(null);
    sendMove({ kind: 'wb_note_delete', noteId }, userId);
    persistBoardSoon();
  };

  const canvasCursorClass =
    tool === 'pan' || spacePressed || isSpectator
      ? 'cursor-grab active:cursor-grabbing'
      : tool === 'eraser'
        ? 'cursor-cell'
        : 'cursor-crosshair';

  const toolButtons: ReadonlyArray<{ id: WhiteboardTool; icon: string; label: string }> = [
    { id: 'pen', icon: '✏️', label: t('activities.whiteboard.tools.pen') },
    { id: 'highlighter', icon: '🖍️', label: t('activities.whiteboard.tools.highlighter') },
    { id: 'eraser', icon: '🧽', label: t('activities.whiteboard.tools.eraser') },
    { id: 'line', icon: '╱', label: t('activities.whiteboard.tools.line') },
    { id: 'arrow', icon: '↗', label: t('activities.whiteboard.tools.arrow') },
    { id: 'rect', icon: '▭', label: t('activities.whiteboard.tools.rect') },
    { id: 'ellipse', icon: '◯', label: t('activities.whiteboard.tools.ellipse') },
    { id: 'note', icon: '🗒️', label: t('activities.whiteboard.tools.note') },
    { id: 'pan', icon: '✋', label: t('activities.whiteboard.tools.pan') },
  ];

  return (
    <div className="flex flex-col flex-1 min-h-0 h-full gap-2 select-none">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-surface-base/85 border border-border-soft">
        {/* Drawing Tools */}
        <div className="flex flex-wrap items-center gap-1">
          {toolButtons.map((tb) => (
            <button
              key={tb.id}
              type="button"
              disabled={isSpectator && tb.id !== 'pan'}
              onClick={() => setTool(tb.id)}
              title={tb.label}
              aria-label={tb.label}
              className={`px-2 py-1 rounded-lg text-xs font-medium transition-colors border ${
                tool === tb.id
                  ? 'bg-accent-primary text-white border-accent-primary shadow-sm'
                  : 'bg-surface-channel/80 text-txt-secondary hover:text-txt-primary hover:bg-interactive-hover border-white/[0.06]'
              } disabled:opacity-40`}
            >
              <span aria-hidden="true">{tb.icon}</span>
              <span className="hidden desktop:inline ml-1">{tb.label}</span>
            </button>
          ))}
        </div>

        {/* Colors & Brush Size */}
        {!isSpectator && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1">
              {(tool === 'note' ? NOTE_COLORS : PEN_COLORS).map((c) => {
                const active = tool === 'note' ? noteColor === c : color === c;
                return (
                  <button
                    key={c}
                    type="button"
                    onClick={() => (tool === 'note' ? setNoteColor(c) : setColor(c))}
                    aria-label={c}
                    className={`w-5 h-5 rounded-full border transition-transform ${
                      active ? 'scale-125 ring-2 ring-accent-primary border-white' : 'border-white/25 hover:scale-110'
                    }`}
                    style={{ backgroundColor: c }}
                  />
                );
              })}
            </div>

            <div className="flex items-center gap-1.5 pl-1 border-l border-white/[0.08]">
              <span className="text-[11px] text-txt-tertiary">{t('activities.whiteboard.size')}</span>
              <input
                type="range"
                min={1}
                max={24}
                value={brushSize}
                onChange={(e) => setBrushSize(Number(e.target.value))}
                className="w-16 accent-accent-primary cursor-pointer"
                aria-label={t('activities.whiteboard.size')}
              />
              <span className="text-[11px] text-txt-secondary tabular-nums w-5 text-right">{brushSize}</span>
            </div>
          </div>
        )}

        {/* Undo / Redo / Theme / Export / Clear */}
        <div className="flex items-center gap-1">
          {!isSpectator && (
            <>
              <button
                type="button"
                disabled={!canUndo}
                onClick={handleUndo}
                title={t('activities.whiteboard.undo')}
                aria-label={t('activities.whiteboard.undo')}
                className="px-2 py-1 rounded-lg bg-surface-channel/80 hover:bg-interactive-hover text-txt-secondary hover:text-txt-primary text-xs border border-white/[0.06] disabled:opacity-35"
              >
                ↩
              </button>
              <button
                type="button"
                disabled={!canRedo}
                onClick={handleRedo}
                title={t('activities.whiteboard.redo')}
                aria-label={t('activities.whiteboard.redo')}
                className="px-2 py-1 rounded-lg bg-surface-channel/80 hover:bg-interactive-hover text-txt-secondary hover:text-txt-primary text-xs border border-white/[0.06] disabled:opacity-35"
              >
                ↪
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() =>
              setBoardTheme((prev) => {
                const next = prev === 'light' ? 'dark' : prev === 'dark' ? 'grid' : 'light';
                if (next === 'dark' && color === '#111827') setColor('#ffffff');
                else if (next !== 'dark' && color === '#ffffff') setColor('#111827');
                return next;
              })
            }
            title={t('activities.whiteboard.toggleTheme')}
            className="px-2 py-1 rounded-lg bg-surface-channel/80 hover:bg-interactive-hover text-txt-secondary hover:text-txt-primary text-xs border border-white/[0.06]"
          >
            {boardTheme === 'light' ? '☀️' : boardTheme === 'dark' ? '🌙' : '▦'}
          </button>
          <button
            type="button"
            onClick={handleExportPng}
            title={t('activities.whiteboard.exportPng')}
            className="px-2 py-1 rounded-lg bg-surface-channel/80 hover:bg-interactive-hover text-txt-secondary hover:text-txt-primary text-xs border border-white/[0.06]"
          >
            💾
          </button>
          {!isSpectator && (
            <button
              type="button"
              onClick={handleClearBoard}
              title={t('activities.whiteboard.clearBoard')}
              className="px-2 py-1 rounded-lg bg-accent-rose/15 hover:bg-accent-rose/25 text-accent-rose text-xs font-medium border border-accent-rose/30"
            >
              {t('activities.whiteboard.clearBoard')}
            </button>
          )}
        </div>
      </div>

      {/* Infinite Canvas Viewport */}
      <div
        ref={containerRef}
        className="relative flex-1 min-h-0 w-full rounded-xl overflow-hidden border border-border-hard shadow-inner"
      >
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishPointer}
          onPointerCancel={finishPointer}
          onWheel={handleWheel}
          onContextMenu={(e) => e.preventDefault()}
          className={`w-full h-full block touch-none ${canvasCursorClass}`}
        />

        {/* World-anchored Sticky Notes Overlay */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          {notes.map((note) => {
            const { sx, sy } = worldToScreen(note.x, note.y);
            const scale = clamp(cameraRef.current.zoom, 0.35, 2.2);
            return (
              <div
                key={note.id}
                className="pointer-events-auto absolute w-44 rounded-lg shadow-lg border border-black/15 p-2 text-zinc-900"
                style={{
                  left: sx,
                  top: sy,
                  backgroundColor: note.color,
                  transform: `translate(-50%, -50%) scale(${scale})`,
                  transformOrigin: 'center center',
                }}
              >
                <div className="flex items-center justify-between gap-1 mb-1">
                  <span className="text-[10px] font-semibold text-zinc-700 truncate">
                    {note.authorName}
                  </span>
                  {!isSpectator && (
                    <button
                      type="button"
                      onClick={() => deleteNote(note.id)}
                      aria-label={t('activities.whiteboard.deleteNote')}
                      className="text-[11px] leading-none text-zinc-600 hover:text-zinc-950 px-1"
                    >
                      ✕
                    </button>
                  )}
                </div>
                <textarea
                  value={note.text}
                  readOnly={isSpectator}
                  autoFocus={editingNoteId === note.id}
                  onFocus={() => setEditingNoteId(note.id)}
                  onChange={(e) => updateNoteText(note.id, e.target.value)}
                  placeholder={t('activities.whiteboard.notePlaceholder')}
                  rows={3}
                  className="w-full bg-transparent text-xs text-zinc-900 placeholder:text-zinc-500 resize-none focus:outline-none"
                />
              </div>
            );
          })}
        </div>

        {/* Top-left subtle info badge (Stylus pressure + strokes count) */}
        <div className="pointer-events-none absolute top-2.5 left-2.5 flex items-center gap-1.5">
          {penDetected && (
            <span className="px-2 py-0.5 rounded-full bg-accent-primary/90 text-white text-[11px] font-medium shadow">
              {t('activities.whiteboard.penPressureActive')}
            </span>
          )}
          <span className="px-2 py-0.5 rounded-full bg-surface-elevated/90 border border-border-hard text-txt-secondary text-[11px] tabular-nums shadow-sm backdrop-blur-sm">
            {t('activities.whiteboard.hintControls')} · {strokeCount}
          </span>
        </div>

        {/* Bottom-right Microsoft Whiteboard style Zoom & Center Origin Controls */}
        <div className="absolute bottom-3 right-3 flex items-center gap-1 px-2 py-1 rounded-xl bg-surface-elevated/95 border border-border-hard shadow-lg backdrop-blur-md">
          <button
            type="button"
            onClick={() => zoomAtPoint(1 / 1.25)}
            title={t('activities.whiteboard.zoomOut')}
            aria-label={t('activities.whiteboard.zoomOut')}
            className="w-7 h-7 flex items-center justify-center rounded-lg text-txt-primary hover:bg-interactive-hover text-sm font-bold transition-colors"
          >
            −
          </button>
          <button
            type="button"
            onClick={() => zoomAtPoint(1 / cameraRef.current.zoom)}
            title={t('activities.whiteboard.resetZoom')}
            className="px-2 h-7 flex items-center justify-center rounded-lg text-xs font-semibold text-txt-primary hover:bg-interactive-hover tabular-nums min-w-[3.25rem] transition-colors"
          >
            {zoomPercent}%
          </button>
          <button
            type="button"
            onClick={() => zoomAtPoint(1.25)}
            title={t('activities.whiteboard.zoomIn')}
            aria-label={t('activities.whiteboard.zoomIn')}
            className="w-7 h-7 flex items-center justify-center rounded-lg text-txt-primary hover:bg-interactive-hover text-sm font-bold transition-colors"
          >
            +
          </button>
          <div className="w-px h-4 bg-white/[0.12] mx-0.5" />
          <button
            type="button"
            onClick={centerOnOrigin}
            title={t('activities.whiteboard.centerOrigin')}
            aria-label={t('activities.whiteboard.centerOrigin')}
            className="px-2.5 h-7 flex items-center gap-1 rounded-lg bg-accent-primary/15 hover:bg-accent-primary/25 text-accent-primary text-xs font-semibold transition-colors"
          >
            <span aria-hidden="true">⌖</span>
            <span>{t('activities.whiteboard.centerOrigin')}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
