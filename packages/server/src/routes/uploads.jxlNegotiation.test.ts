import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { eq } from 'drizzle-orm';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as schema from '../db/schema.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, '../../drizzle');

type TestDb = ReturnType<typeof drizzle<typeof schema>>;
let sqlite: Database.Database;
let testDb: TestDb;
let app: FastifyInstance;
let uploadDir: string;

const configState = vi.hoisted(() => ({ uploadDir: '' }));

vi.mock('../db/index.js', () => ({
  getDb: () => testDb,
  getRawDb: () => sqlite,
  schema,
}));

vi.mock('../config.js', () => ({
  config: configState,
}));

function applyMigrations(db: Database.Database): void {
  const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) {
    const sqlText = fs.readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8');
    for (const stmt of sqlText.split(/-->\s*statement-breakpoint/)) {
      const clean = stmt.trim();
      if (clean) db.exec(clean);
    }
  }
}

describe('GET /api/uploads/:filename — JXL Vary: Accept negotiation & companion protection', () => {
  const jxlBytes = Buffer.from([0xff, 0x0a, 0x10, 0x20, 0x30, 0x40, 0x50, 0x60]);
  const webpBytes = Buffer.from('RIFF_WEBP_COMPANION_BYTES');

  beforeEach(async () => {
    uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'backspace-jxl-neg-'));
    configState.uploadDir = uploadDir;

    sqlite = new Database(':memory:');
    sqlite.pragma('foreign_keys = ON');
    applyMigrations(sqlite);
    testDb = drizzle(sqlite, { schema });

    fs.writeFileSync(path.join(uploadDir, 'avatar123.jxl'), jxlBytes);
    fs.writeFileSync(path.join(uploadDir, 'avatar123_thumb.webp'), webpBytes);
    fs.writeFileSync(path.join(uploadDir, 'solo.jxl'), jxlBytes);

    const { uploadRoutes } = await import('./uploads.js');
    app = Fastify({ logger: false });
    await app.register(uploadRoutes);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    sqlite.close();
    fs.rmSync(uploadDir, { recursive: true, force: true });
  });

  it('serves genuine image/jxl with Vary: Accept when client advertises image/jxl', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/uploads/avatar123.jxl',
      headers: { accept: 'image/jxl,image/avif,image/webp,*/*;q=0.8' },
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/jxl');
    expect(res.headers['vary']).toBe('Accept');
    expect(res.rawPayload.equals(jxlBytes)).toBe(true);
  });

  it('serves genuine image/jxl for generic */* downloads and ?original=1 requests', async () => {
    const genericRes = await app.inject({
      method: 'GET',
      url: '/api/uploads/avatar123.jxl',
      headers: { accept: '*/*' },
    });
    expect(genericRes.statusCode).toBe(200);
    expect(genericRes.headers['content-type']).toBe('image/jxl');
    expect(genericRes.headers['vary']).toBe('Accept');
    expect(genericRes.rawPayload.equals(jxlBytes)).toBe(true);

    const originalRes = await app.inject({
      method: 'GET',
      url: '/api/uploads/avatar123.jxl?original=1',
      headers: { accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8' },
    });
    expect(originalRes.statusCode).toBe(200);
    expect(originalRes.headers['content-type']).toBe('image/jxl');
    expect(originalRes.headers['vary']).toBe('Accept');
    expect(originalRes.rawPayload.equals(jxlBytes)).toBe(true);
  });

  it('serves image/webp companion with Vary: Accept for Chromium Accept header (including Range)', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/uploads/avatar123.jxl',
      headers: { accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8' },
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/webp');
    expect(res.headers['vary']).toBe('Accept');
    expect(res.rawPayload.equals(webpBytes)).toBe(true);

    const rangeRes = await app.inject({
      method: 'GET',
      url: '/api/uploads/avatar123.jxl',
      headers: {
        accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        range: 'bytes=0-3',
      },
    });
    expect(rangeRes.statusCode).toBe(206);
    expect(rangeRes.headers['content-type']).toBe('image/webp');
    expect(rangeRes.headers['vary']).toBe('Accept');
    expect(rangeRes.body).toBe('RIFF');
  });

  it('falls back to serving image/jxl when no _thumb.webp companion exists', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/uploads/solo.jxl',
      headers: { accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8' },
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/jxl');
    expect(res.headers['vary']).toBe('Accept');
    expect(res.rawPayload.equals(jxlBytes)).toBe(true);
  });

  it('preserves _thumb.webp companion for .jxl in deleteAttachmentByFilename while deleting non-JXL thumbs', async () => {
    const { deleteAttachmentByFilename } = await import('../utils/fileCleanup.js');

    testDb.insert(schema.users).values({
      id: 'user-1',
      username: 'alice',
      passwordHash: 'x',
      createdAt: Date.now(),
    }).run();

    fs.writeFileSync(path.join(uploadDir, 'plain.png'), Buffer.from('PNG_BYTES'));
    fs.writeFileSync(path.join(uploadDir, 'plain_thumb.webp'), Buffer.from('PNG_THUMB'));

    testDb.insert(schema.attachments).values([
      {
        id: 'att-jxl',
        uploaderId: 'user-1',
        filename: 'avatar123.jxl',
        originalName: 'avatar.jxl',
        mimetype: 'image/jxl',
        size: jxlBytes.length,
        thumbnailFilename: 'avatar123_thumb.webp',
        createdAt: Date.now(),
      },
      {
        id: 'att-png',
        uploaderId: 'user-1',
        filename: 'plain.png',
        originalName: 'plain.png',
        mimetype: 'image/png',
        size: 9,
        thumbnailFilename: 'plain_thumb.webp',
        createdAt: Date.now(),
      },
    ]).run();

    deleteAttachmentByFilename('avatar123.jxl');
    expect(testDb.select().from(schema.attachments).where(eq(schema.attachments.id, 'att-jxl')).get()).toBeUndefined();
    expect(fs.existsSync(path.join(uploadDir, 'avatar123_thumb.webp'))).toBe(true);

    deleteAttachmentByFilename('plain.png');
    expect(testDb.select().from(schema.attachments).where(eq(schema.attachments.id, 'att-png')).get()).toBeUndefined();
    expect(fs.existsSync(path.join(uploadDir, 'plain_thumb.webp'))).toBe(false);
  });
});
