import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { eq } from 'drizzle-orm';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import * as schema from '../db/schema.js';
import { setWorkerId } from '../utils/snowflake.js';

setWorkerId(1);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, '../../drizzle');
const TEMP_UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'backspace-oidc-avatar-test-'));

type TestDb = ReturnType<typeof drizzle<typeof schema>>;
let sqlite: Database.Database;
let testDb: TestDb;
let currentUserId = 'user-1';

const oidcConfig = {
  enabled: true,
  issuerUrl: 'https://id.example.com',
  clientId: 'balacopapo',
  clientSecret: 'secret',
  displayName: 'Pocket ID',
  scopes: 'openid profile email',
  autoRegister: true,
  syncAvatar: true,
  groupsClaim: 'groups',
  adminGroups: [] as string[],
  disablePasswordLogin: false,
  publicOrigin: null as string | null,
};

vi.mock('../db/index.js', () => ({
  getDb: () => testDb,
  getRawDb: () => sqlite,
  schema,
}));

vi.mock('../config.js', () => ({
  config: {
    uploadDir: TEMP_UPLOAD_DIR,
    oidc: oidcConfig,
    federation: { enabled: false },
  },
}));

vi.mock('../utils/auth.js', () => ({
  authenticate: async (req: { userId?: string }) => {
    req.userId = currentUserId;
  },
  requireAdmin: async () => {},
  signJwt: () => 'fake-jwt',
  verifyPassword: async () => true,
  hashPassword: async () => 'fake-hash',
}));

function applyMigrations(db: Database.Database): void {
  const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) {
    const sqlText = fs.readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8');
    for (const stmt of sqlText.split(/-->\s*statement-breakpoint/)) {
      const trimmed = stmt.trim();
      if (!trimmed) continue;
      db.exec(trimmed);
    }
  }
}

const { oidcRoutes } = await import('./oidc.js');
const { userRoutes } = await import('./users.js');
const { syncOidcAvatar } = await import('../utils/oidc.js');

async function makePngBuffer(r: number, g: number, b: number): Promise<Buffer> {
  return sharp({
    create: { width: 32, height: 32, channels: 3, background: { r, g, b } },
  })
    .png()
    .toBuffer();
}

describe('OIDC per-user avatar sync toggle & manual sync', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    vi.restoreAllMocks();
    oidcConfig.syncAvatar = true;
    currentUserId = 'user-1';
    sqlite = new Database(':memory:');
    sqlite.pragma('foreign_keys = ON');
    applyMigrations(sqlite);
    testDb = drizzle(sqlite, { schema });

    const now = Date.now();
    testDb.insert(schema.users).values({
      id: 'user-1',
      username: 'alice',
      displayName: 'Alice',
      passwordHash: '!oidc-managed',
      avatar: 'custom-photo.webp',
      status: 'online',
      chosenStatus: 'online',
      oidcAvatarSyncEnabled: 1,
      createdAt: now,
    }).run();

    testDb.insert(schema.userOidcLinks).values({
      id: 'link-1',
      userId: 'user-1',
      issuer: 'https://id.example.com',
      subject: 'sub-alice',
      email: 'alice@example.com',
      preferredUsername: 'alice',
      lastAvatarSourceUrl: 'https://id.example.com/api/users/sub-alice/profile-picture.png',
      linkedAt: now,
      lastLoginAt: now,
    }).run();

    app = Fastify();
    await app.register(oidcRoutes);
    await app.register(userRoutes);
    await app.ready();
  });

  afterAll(() => {
    fs.rmSync(TEMP_UPLOAD_DIR, { recursive: true, force: true });
  });

  it('returns OIDC link status and updates oidcAvatarSyncEnabled via PATCH /api/users/@me', async () => {
    const initial = await app.inject({ method: 'GET', url: '/api/users/@me/oidc' });
    expect(initial.statusCode).toBe(200);
    expect(initial.json()).toEqual({
      oidcEnabled: true,
      providerName: 'Pocket ID',
      serverSyncEnabled: true,
      linked: true,
      hasAvatarSource: true,
      syncAvatarEnabled: true,
    });

    const patch = await app.inject({
      method: 'PATCH',
      url: '/api/users/@me',
      payload: { oidcAvatarSyncEnabled: false },
    });
    expect(patch.statusCode).toBe(200);
    expect(patch.json().oidcAvatarSyncEnabled).toBe(false);

    const after = await app.inject({ method: 'GET', url: '/api/users/@me/oidc' });
    expect(after.statusCode).toBe(200);
    expect(after.json().syncAvatarEnabled).toBe(false);
  });

  it('skips automatic sync when userSyncEnabled is false, while preserving picture URL and allowing manual sync', async () => {
    const png = await makePngBuffer(64, 180, 220);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(new Uint8Array(png), {
      status: 200,
      headers: { 'content-type': 'image/png' },
    }));

    const skipped = await syncOidcAvatar({
      userId: 'user-1',
      pictureUrl: 'https://id.example.com/api/users/sub-alice/profile-picture.png',
      currentAvatar: 'custom-photo.webp',
      lastSourceUrl: null,
      issuerUrl: 'https://id.example.com',
      userSyncEnabled: false,
    });
    expect(skipped.updated).toBe(false);
    expect(skipped.reason).toBe('disabled');
    expect(skipped.avatar).toBe('custom-photo.webp');
    expect(skipped.lastAvatarSourceUrl).toBe('https://id.example.com/api/users/sub-alice/profile-picture.png');
    expect(fetchSpy).not.toHaveBeenCalled();

    // Even when auto-sync is disabled on the user row, manual sync updates the avatar
    testDb.update(schema.users)
      .set({ oidcAvatarSyncEnabled: 0 })
      .where(eq(schema.users.id, 'user-1'))
      .run();

    const firstManual = await app.inject({ method: 'POST', url: '/api/users/@me/oidc/sync-avatar' });
    expect(firstManual.statusCode).toBe(200);
    const firstBody = firstManual.json();
    expect(firstBody.synced).toBe(true);
    expect(firstBody.updated).toBe(true);
    expect(firstBody.user.avatar).toMatch(/^oidc-avatar-user-1-[a-f0-9]{12}\.webp$/);

    // Repeating manual sync with identical bytes reports unchanged
    const secondManual = await app.inject({ method: 'POST', url: '/api/users/@me/oidc/sync-avatar' });
    expect(secondManual.statusCode).toBe(200);
    expect(secondManual.json()).toMatchObject({
      synced: true,
      updated: false,
      reason: 'unchanged',
    });
  });

  it('reports auth_required when IdP avatar endpoint rejects unauthenticated requests', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('Unauthorized', { status: 401 }));

    const res = await app.inject({ method: 'POST', url: '/api/users/@me/oidc/sync-avatar' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      synced: false,
      updated: false,
      reason: 'auth_required',
    });
  });
});
