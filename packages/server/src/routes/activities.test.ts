import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { initDatabase, closeDatabase, getDb, schema } from '../db/index.js';
import { signJwt } from '../utils/auth.js';
import { activityRoutes } from './activities.js';

describe('activityRoutes — persistent monthly/all-time leaderboards & anti-cheat', () => {
  let app: FastifyInstance;
  let tokenA: string;
  let tokenB: string;

  beforeAll(async () => {
    initDatabase();
    const db = getDb();
    const now = Date.now();
    db.insert(schema.users).values([
      {
        id: 'act-user-a',
        username: 'alice_act',
        displayName: 'Alice',
        passwordHash: 'hash',
        createdAt: now,
      },
      {
        id: 'act-user-b',
        username: 'bob_act',
        displayName: 'Bob',
        passwordHash: 'hash',
        createdAt: now,
      },
    ]).onConflictDoNothing().run();

    tokenA = signJwt({ userId: 'act-user-a', username: 'alice_act' });
    tokenB = signJwt({ userId: 'act-user-b', username: 'bob_act' });

    app = Fastify();
    await app.register(activityRoutes);
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    closeDatabase();
  });

  it('rejects score submission without a valid server-signed run token', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/activities/scores',
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { gameId: 'snake', score: 100, runToken: 'forged.token.here.123.abc' },
    });
    expect(res.statusCode).toBe(400);
  });

  it('rejects absurdly high score submitted immediately (anti-cheat rate check)', async () => {
    const startRes = await app.inject({
      method: 'POST',
      url: '/api/activities/runs/start',
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { gameId: 'snake' },
    });
    expect(startRes.statusCode).toBe(200);
    const { runToken } = startRes.json() as { runToken: string };

    const cheatRes = await app.inject({
      method: 'POST',
      url: '/api/activities/scores',
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { gameId: 'snake', score: 9999, runToken },
    });
    expect(cheatRes.statusCode).toBe(400);
  });

  it('rejects using another user runToken (403 forbidden)', async () => {
    const startRes = await app.inject({
      method: 'POST',
      url: '/api/activities/runs/start',
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { gameId: 'snake' },
    });
    const { runToken } = startRes.json() as { runToken: string };

    const stealRes = await app.inject({
      method: 'POST',
      url: '/api/activities/scores',
      headers: { authorization: `Bearer ${tokenB}` },
      payload: { gameId: 'snake', score: 30, runToken },
    });
    expect(stealRes.statusCode).toBe(403);
  });

  it('persists plausible scores in both monthly and all-time leaderboards', async () => {
    const startRes = await app.inject({
      method: 'POST',
      url: '/api/activities/runs/start',
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { gameId: 'snake' },
    });
    const { runToken } = startRes.json() as { runToken: string };

    const subRes = await app.inject({
      method: 'POST',
      url: '/api/activities/scores',
      headers: { authorization: `Bearer ${tokenA}` },
      payload: { gameId: 'snake', score: 40, runToken },
    });
    expect(subRes.statusCode).toBe(200);
    const body = subRes.json() as { accepted: boolean; allTimeBest: number; monthlyBest: number };
    expect(body.accepted).toBe(true);
    expect(body.allTimeBest).toBeGreaterThanOrEqual(40);
    expect(body.monthlyBest).toBeGreaterThanOrEqual(40);

    const lbRes = await app.inject({
      method: 'GET',
      url: '/api/activities/leaderboard?gameId=snake',
      headers: { authorization: `Bearer ${tokenB}` },
    });
    expect(lbRes.statusCode).toBe(200);
    const lb = lbRes.json() as {
      monthKey: string;
      monthly: Record<string, Array<{ userId: string; userName: string; score: number }>>;
      allTime: Record<string, Array<{ userId: string; userName: string; score: number }>>;
    };
    expect(lb.monthKey).toMatch(/^\d{4}-\d{2}$/);
    expect(lb.monthly.snake?.some((e) => e.userId === 'act-user-a' && e.score >= 40)).toBe(true);
    expect(lb.allTime.snake?.some((e) => e.userId === 'act-user-a' && e.score >= 40)).toBe(true);
  });
});
