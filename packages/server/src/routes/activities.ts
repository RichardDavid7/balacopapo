import type { FastifyInstance } from 'fastify';
import crypto from 'crypto';
import type Database from 'better-sqlite3';
import { getRawDb } from '../db/index.js';
import { config } from '../config.js';
import { authenticate } from '../utils/auth.js';
import { sendError } from '../utils/httpErrors.js';

interface ScoreLimit {
  maxPerSecond: number;
  grace: number;
  maxScore: number;
  minDurationSec: number;
}

const GAME_SCORE_LIMITS: ReadonlyMap<string, ScoreLimit> = new Map<string, ScoreLimit>([
  ['snake', { maxPerSecond: 20, grace: 60, maxScore: 50_000, minDurationSec: 1.5 }],
  ['tetris', { maxPerSecond: 140, grace: 600, maxScore: 500_000, minDurationSec: 2 }],
  ['plane1943', { maxPerSecond: 180, grace: 400, maxScore: 500_000, minDurationSec: 1.5 }],
  ['tank1990', { maxPerSecond: 120, grace: 400, maxScore: 300_000, minDurationSec: 1.5 }],
  ['tictactoe', { maxPerSecond: 30, grace: 100, maxScore: 10_000, minDurationSec: 1 }],
  ['battleship', { maxPerSecond: 30, grace: 100, maxScore: 10_000, minDurationSec: 1 }],
  ['checkers', { maxPerSecond: 30, grace: 100, maxScore: 10_000, minDurationSec: 1 }],
  ['chess', { maxPerSecond: 30, grace: 100, maxScore: 10_000, minDurationSec: 1 }],
  ['domino', { maxPerSecond: 30, grace: 100, maxScore: 10_000, minDurationSec: 1 }],
  ['uno', { maxPerSecond: 30, grace: 100, maxScore: 10_000, minDurationSec: 1 }],
  ['blackjack', { maxPerSecond: 200, grace: 3_000, maxScore: 1_000_000, minDurationSec: 1 }],
  ['gartic', { maxPerSecond: 30, grace: 100, maxScore: 10_000, minDurationSec: 1 }],
  ['garticphone', { maxPerSecond: 30, grace: 100, maxScore: 10_000, minDurationSec: 1 }],
  ['whiteboard', { maxPerSecond: 30, grace: 100, maxScore: 10_000, minDurationSec: 1 }],
]);

const MAX_ACTIVE_RUNS = 5000;

interface ActiveRun {
  runId: string;
  userId: string;
  gameId: string;
  startedAt: number;
  lastScore: number;
  lastSubmitAt: number;
}

const RUN_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const activeRuns = new Map<string, ActiveRun>();

export function currentMonthKey(now = new Date()): string {
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function signRunPayload(payload: string): string {
  return crypto
    .createHmac('sha256', config.jwtSecret)
    .update(`activity-run:${payload}`)
    .digest('hex');
}

function createRunToken(runId: string, userId: string, gameId: string, startedAt: number): string {
  const payload = `${runId}.${userId}.${gameId}.${startedAt}`;
  const sig = signRunPayload(payload);
  return `${payload}.${sig}`;
}

function verifyRunToken(
  token: string,
): { runId: string; userId: string; gameId: string; startedAt: number } | null {
  const parts = token.split('.');
  if (parts.length !== 5) return null;
  const [runId, userId, gameId, startedAtRaw, providedSig] = parts;
  if (!runId || !userId || !gameId || !startedAtRaw || !providedSig) return null;
  const startedAt = Number(startedAtRaw);
  if (!Number.isFinite(startedAt) || startedAt <= 0) return null;

  const expectedSig = signRunPayload(`${runId}.${userId}.${gameId}.${startedAt}`);
  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  return { runId, userId, gameId, startedAt };
}

function pruneExpiredRuns(now: number): void {
  if (activeRuns.size >= 200) {
    for (const [id, run] of activeRuns) {
      if (now - run.startedAt > RUN_TTL_MS) activeRuns.delete(id);
    }
  }
  while (activeRuns.size >= MAX_ACTIVE_RUNS) {
    const oldestKey = activeRuns.keys().next().value;
    if (oldestKey === undefined) break;
    activeRuns.delete(oldestKey);
  }
}

export function ensureActivityScoreTables(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS activity_scores_alltime (
      game_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      best_score INTEGER NOT NULL,
      achieved_at INTEGER NOT NULL,
      PRIMARY KEY (game_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_activity_scores_alltime_rank
      ON activity_scores_alltime (game_id, best_score DESC, achieved_at ASC);

    CREATE TABLE IF NOT EXISTS activity_scores_monthly (
      game_id TEXT NOT NULL,
      month_key TEXT NOT NULL,
      user_id TEXT NOT NULL,
      best_score INTEGER NOT NULL,
      achieved_at INTEGER NOT NULL,
      PRIMARY KEY (game_id, month_key, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_activity_scores_monthly_rank
      ON activity_scores_monthly (game_id, month_key, best_score DESC, achieved_at ASC);

    CREATE TABLE IF NOT EXISTS activity_whiteboards (
      board_key TEXT PRIMARY KEY,
      strokes_json TEXT NOT NULL,
      notes_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_activity_whiteboards_expires
      ON activity_whiteboards (expires_at);
  `);
}

interface LeaderboardDbRow {
  gameId: string;
  userId: string;
  userName: string;
  avatar: string | null;
  score: number;
  achievedAt: number;
}

export async function activityRoutes(app: FastifyInstance): Promise<void> {
  const rawDb = getRawDb();
  if (rawDb) {
    ensureActivityScoreTables(rawDb);
  }

  // ─── Start a signed anti-cheat game run ───────────────────────────────────
  app.post<{ Body: { gameId?: unknown } }>(
    '/api/activities/runs/start',
    { preHandler: authenticate },
    async (request, reply) => {
      const gameId = typeof request.body?.gameId === 'string' ? request.body.gameId : '';
      if (!GAME_SCORE_LIMITS.has(gameId)) {
        return sendError(reply, 400, 'validation_failed');
      }

      const now = Date.now();
      pruneExpiredRuns(now);

      const userId = request.userId;
      const runId = crypto.randomUUID();
      activeRuns.set(runId, {
        runId,
        userId,
        gameId,
        startedAt: now,
        lastScore: 0,
        lastSubmitAt: now,
      });

      const runToken = createRunToken(runId, userId, gameId, now);
      return reply.code(200).send({ runToken, startedAt: now });
    },
  );

  // ─── Submit a validated score for monthly & all-time persistent leaderboards ──
  app.post<{ Body: { gameId?: unknown; score?: unknown; runToken?: unknown } }>(
    '/api/activities/scores',
    { preHandler: authenticate },
    async (request, reply) => {
      const gameId = typeof request.body?.gameId === 'string' ? request.body.gameId : '';
      const rawScore = request.body?.score;
      const runToken = typeof request.body?.runToken === 'string' ? request.body.runToken : '';

      const limit = GAME_SCORE_LIMITS.get(gameId);
      if (!limit || typeof rawScore !== 'number' || !Number.isInteger(rawScore) || rawScore <= 0) {
        return sendError(reply, 400, 'validation_failed');
      }

      const verified = verifyRunToken(runToken);
      if (!verified) {
        return sendError(reply, 400, 'validation_failed');
      }

      const userId = request.userId;
      if (verified.userId !== userId || verified.gameId !== gameId) {
        return sendError(reply, 403, 'forbidden');
      }

      const active = activeRuns.get(verified.runId);
      const now = Date.now();
      if (!active || now - active.startedAt > RUN_TTL_MS) {
        return sendError(reply, 400, 'validation_failed');
      }

      // Server-side physics / plausibility anti-cheat checks
      const elapsedSec = Math.max(0, (now - active.startedAt) / 1000);
      if (rawScore > limit.maxScore) {
        return sendError(reply, 400, 'validation_failed');
      }
      if (elapsedSec < limit.minDurationSec && rawScore > limit.grace) {
        return sendError(reply, 400, 'validation_failed');
      }
      const maxPlausibleTotal = Math.ceil(elapsedSec * limit.maxPerSecond) + limit.grace;
      if (rawScore > maxPlausibleTotal) {
        return sendError(reply, 400, 'validation_failed');
      }

      // Monotonic delta check since last submission on this run
      if (rawScore > active.lastScore) {
        const deltaSec = Math.max(0, (now - active.lastSubmitAt) / 1000);
        const maxPlausibleDelta = Math.ceil(deltaSec * limit.maxPerSecond) + limit.grace;
        if (rawScore - active.lastScore > maxPlausibleDelta) {
          return sendError(reply, 400, 'validation_failed');
        }
        active.lastScore = rawScore;
        active.lastSubmitAt = now;
      }

      const db = getRawDb();
      ensureActivityScoreTables(db);
      const monthKey = currentMonthKey();

      db.prepare(`
        INSERT INTO activity_scores_alltime (game_id, user_id, best_score, achieved_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(game_id, user_id) DO UPDATE SET
          best_score = CASE WHEN excluded.best_score > activity_scores_alltime.best_score THEN excluded.best_score ELSE activity_scores_alltime.best_score END,
          achieved_at = CASE WHEN excluded.best_score > activity_scores_alltime.best_score THEN excluded.achieved_at ELSE activity_scores_alltime.achieved_at END
      `).run(gameId, userId, rawScore, now);

      db.prepare(`
        INSERT INTO activity_scores_monthly (game_id, month_key, user_id, best_score, achieved_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(game_id, month_key, user_id) DO UPDATE SET
          best_score = CASE WHEN excluded.best_score > activity_scores_monthly.best_score THEN excluded.best_score ELSE activity_scores_monthly.best_score END,
          achieved_at = CASE WHEN excluded.best_score > activity_scores_monthly.best_score THEN excluded.achieved_at ELSE activity_scores_monthly.achieved_at END
      `).run(gameId, monthKey, userId, rawScore, now);

      const allTimeRow = db.prepare(
        'SELECT best_score FROM activity_scores_alltime WHERE game_id = ? AND user_id = ?',
      ).get(gameId, userId) as { best_score: number } | undefined;
      const monthlyRow = db.prepare(
        'SELECT best_score FROM activity_scores_monthly WHERE game_id = ? AND month_key = ? AND user_id = ?',
      ).get(gameId, monthKey, userId) as { best_score: number } | undefined;

      return reply.code(200).send({
        accepted: true,
        monthKey,
        allTimeBest: allTimeRow?.best_score ?? rawScore,
        monthlyBest: monthlyRow?.best_score ?? rawScore,
      });
    },
  );

  // ─── Persistent Monthly & All-Time Leaderboards ───────────────────────────
  app.get<{ Querystring: { gameId?: string } }>(
    '/api/activities/leaderboard',
    { preHandler: authenticate },
    async (request, reply) => {
      const db = getRawDb();
      ensureActivityScoreTables(db);
      const monthKey = currentMonthKey();
      const filterGameId =
        typeof request.query?.gameId === 'string' && GAME_SCORE_LIMITS.has(request.query.gameId)
          ? request.query.gameId
          : null;

      const allTimeRows = (
        filterGameId
          ? db.prepare(`
              SELECT a.game_id AS gameId, a.user_id AS userId,
                     COALESCE(u.display_name, u.username, a.user_id) AS userName,
                     u.avatar AS avatar, a.best_score AS score, a.achieved_at AS achievedAt
              FROM activity_scores_alltime a
              LEFT JOIN users u ON u.id = a.user_id
              WHERE a.game_id = ? AND (u.is_deleted IS NULL OR u.is_deleted = 0)
              ORDER BY a.best_score DESC, a.achieved_at ASC
              LIMIT 15
            `).all(filterGameId)
          : db.prepare(`
              SELECT a.game_id AS gameId, a.user_id AS userId,
                     COALESCE(u.display_name, u.username, a.user_id) AS userName,
                     u.avatar AS avatar, a.best_score AS score, a.achieved_at AS achievedAt
              FROM activity_scores_alltime a
              LEFT JOIN users u ON u.id = a.user_id
              WHERE (u.is_deleted IS NULL OR u.is_deleted = 0)
              ORDER BY a.game_id ASC, a.best_score DESC, a.achieved_at ASC
            `).all()
      ) as LeaderboardDbRow[];

      const monthlyRows = (
        filterGameId
          ? db.prepare(`
              SELECT m.game_id AS gameId, m.user_id AS userId,
                     COALESCE(u.display_name, u.username, m.user_id) AS userName,
                     u.avatar AS avatar, m.best_score AS score, m.achieved_at AS achievedAt
              FROM activity_scores_monthly m
              LEFT JOIN users u ON u.id = m.user_id
              WHERE m.game_id = ? AND m.month_key = ? AND (u.is_deleted IS NULL OR u.is_deleted = 0)
              ORDER BY m.best_score DESC, m.achieved_at ASC
              LIMIT 15
            `).all(filterGameId, monthKey)
          : db.prepare(`
              SELECT m.game_id AS gameId, m.user_id AS userId,
                     COALESCE(u.display_name, u.username, m.user_id) AS userName,
                     u.avatar AS avatar, m.best_score AS score, m.achieved_at AS achievedAt
              FROM activity_scores_monthly m
              LEFT JOIN users u ON u.id = m.user_id
              WHERE m.month_key = ? AND (u.is_deleted IS NULL OR u.is_deleted = 0)
              ORDER BY m.game_id ASC, m.best_score DESC, m.achieved_at ASC
            `).all(monthKey)
      ) as LeaderboardDbRow[];

      const groupByGame = (rows: LeaderboardDbRow[]) => {
        const out = Object.create(null) as Record<
          string,
          Array<{ userId: string; userName: string; avatar: string | null; score: number; achievedAt: number }>
        >;
        for (const r of rows) {
          if (!GAME_SCORE_LIMITS.has(r.gameId)) continue;
          const list = out[r.gameId] ?? [];
          if (list.length < 15) {
            list.push({
              userId: r.userId,
              userName: r.userName,
              avatar: r.avatar,
              score: r.score,
              achievedAt: r.achievedAt,
            });
            out[r.gameId] = list;
          }
        }
        return out;
      };

      return reply.code(200).send({
        monthKey,
        monthly: groupByGame(monthlyRows),
        allTime: groupByGame(allTimeRows),
      });
    },
  );

  // ─── Collaborative Whiteboard persistence (7-day sliding TTL per channel) ─
  const WHITEBOARD_TTL_MS = 7 * 24 * 60 * 60 * 1000;
  const WHITEBOARD_MAX_BYTES = 512 * 1024;
  const sanitizeBoardKey = (raw: string): string | null => {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > 120 || !/^[a-zA-Z0-9:_-]+$/.test(trimmed)) return null;
    return trimmed;
  };

  app.get<{ Params: { boardKey: string } }>(
    '/api/activities/whiteboard/:boardKey',
    { preHandler: authenticate },
    async (request, reply) => {
      const boardKey = sanitizeBoardKey(request.params.boardKey);
      if (!boardKey) return sendError(reply, 400, 'validation_failed');

      const db = getRawDb();
      if (!db) return reply.code(200).send({ strokes: [], notes: [], updatedAt: null, expiresAt: null });

      const now = Date.now();
      db.prepare('DELETE FROM activity_whiteboards WHERE expires_at < ?').run(now);
      const row = db
        .prepare('SELECT strokes_json, notes_json, updated_at, expires_at FROM activity_whiteboards WHERE board_key = ?')
        .get(boardKey) as { strokes_json: string; notes_json: string; updated_at: number; expires_at: number } | undefined;

      if (!row || row.expires_at < now) {
        return reply.code(200).send({ strokes: [], notes: [], updatedAt: null, expiresAt: null });
      }
      try {
        return reply.code(200).send({
          strokes: JSON.parse(row.strokes_json),
          notes: JSON.parse(row.notes_json),
          updatedAt: row.updated_at,
          expiresAt: row.expires_at,
        });
      } catch {
        return reply.code(200).send({ strokes: [], notes: [], updatedAt: null, expiresAt: null });
      }
    },
  );

  app.put<{ Params: { boardKey: string }; Body: { strokes?: unknown; notes?: unknown } }>(
    '/api/activities/whiteboard/:boardKey',
    { preHandler: authenticate },
    async (request, reply) => {
      const boardKey = sanitizeBoardKey(request.params.boardKey);
      if (!boardKey) return sendError(reply, 400, 'validation_failed');

      const strokes = Array.isArray(request.body?.strokes) ? request.body.strokes.slice(-600) : [];
      const notes = Array.isArray(request.body?.notes) ? request.body.notes.slice(-100) : [];
      const strokesJson = JSON.stringify(strokes);
      const notesJson = JSON.stringify(notes);
      if (Buffer.byteLength(strokesJson, 'utf8') + Buffer.byteLength(notesJson, 'utf8') > WHITEBOARD_MAX_BYTES) {
        return sendError(reply, 413, 'validation_failed');
      }

      const db = getRawDb();
      if (!db) return reply.code(200).send({ ok: true });

      const now = Date.now();
      const expiresAt = now + WHITEBOARD_TTL_MS;
      db.prepare(`
        INSERT INTO activity_whiteboards (board_key, strokes_json, notes_json, updated_at, expires_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(board_key) DO UPDATE SET
          strokes_json = excluded.strokes_json,
          notes_json = excluded.notes_json,
          updated_at = excluded.updated_at,
          expires_at = excluded.expires_at
      `).run(boardKey, strokesJson, notesJson, now, expiresAt);

      return reply.code(200).send({ ok: true, updatedAt: now, expiresAt });
    },
  );

  app.delete<{ Params: { boardKey: string } }>(
    '/api/activities/whiteboard/:boardKey',
    { preHandler: authenticate },
    async (request, reply) => {
      const boardKey = sanitizeBoardKey(request.params.boardKey);
      if (!boardKey) return sendError(reply, 400, 'validation_failed');

      const db = getRawDb();
      if (db) {
        db.prepare('DELETE FROM activity_whiteboards WHERE board_key = ?').run(boardKey);
      }
      return reply.code(200).send({ ok: true });
    },
  );
}
