import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as schema from '../db/schema.js';
import { setWorkerId } from '../utils/snowflake.js';
import { DEFAULT_EVERYONE_PERMISSIONS, PermissionBits, permissionsToString } from '@backspace/shared/src/permissions.js';

setWorkerId(1);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, '../../drizzle');
const TEMP_UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'backspace-sb-upload-test-'));

const MAX_SOUNDBOARD_BYTES = 5 * 1024 * 1024;
const SPACE_ID = 'space-1';
const DJ_ROLE_ID = 'role-dj';
const now = 1_700_000_000_000;

type TestDb = ReturnType<typeof drizzle<typeof schema>>;
let sqlite: Database.Database;
let testDb: TestDb;
let currentUserId = 'admin';
let app: FastifyInstance;

vi.mock('../db/index.js', () => ({
  getDb: () => testDb,
  getRawDb: () => sqlite,
  schema,
}));

vi.mock('../config.js', () => ({
  config: {
    uploadDir: TEMP_UPLOAD_DIR,
  },
}));

vi.mock('../utils/auth.js', () => ({
  authenticate: async (req: { userId?: string }) => {
    req.userId = currentUserId;
  },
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

function listSoundboardFiles(): string[] {
  const dir = path.join(TEMP_UPLOAD_DIR, 'soundboard');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir);
}

function buildMultipart(
  fields: Array<{ name: string; value: string }>,
  files: Array<{ name: string; filename?: string; contentType?: string; data: Buffer | string }> = [],
  boundary = '----BackspaceUploadTestBoundary',
): { payload: Buffer; boundary: string } {
  const chunks: Buffer[] = [];
  for (const field of fields) {
    chunks.push(Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${field.name}"\r\n\r\n${field.value}\r\n`,
    ));
  }
  for (const file of files) {
    const filenameAttr = file.filename !== undefined ? `; filename="${file.filename}"` : '';
    const contentTypeHeader = file.contentType !== undefined ? `Content-Type: ${file.contentType}\r\n` : '';
    chunks.push(Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${file.name}"${filenameAttr}\r\n${contentTypeHeader}\r\n`,
    ));
    chunks.push(Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data));
    chunks.push(Buffer.from('\r\n'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(chunks), boundary };
}

beforeEach(async () => {
  fs.rmSync(path.join(TEMP_UPLOAD_DIR, 'soundboard'), { recursive: true, force: true });
  currentUserId = 'admin';
  sqlite = new Database(':memory:');
  sqlite.pragma('foreign_keys = ON');
  applyMigrations(sqlite);
  testDb = drizzle(sqlite, { schema });

  for (const id of ['owner', 'member', 'dj']) {
    testDb.insert(schema.users).values({ id, username: id, passwordHash: 'x', createdAt: now }).run();
  }
  testDb.insert(schema.users).values({ id: 'admin', username: 'admin', passwordHash: 'x', isAdmin: 1, createdAt: now }).run();
  testDb.insert(schema.spaces).values({
    id: SPACE_ID, name: 'Space', ownerId: 'owner', inviteCode: 'code', visibility: 'public', createdAt: now,
  }).run();
  for (const userId of ['owner', 'member', 'dj']) {
    testDb.insert(schema.spaceMembers).values({ spaceId: SPACE_ID, userId, joinedAt: now }).run();
  }
  testDb.insert(schema.roles).values([
    {
      id: SPACE_ID,
      spaceId: SPACE_ID,
      name: '@everyone',
      position: 0,
      permissions: permissionsToString(DEFAULT_EVERYONE_PERMISSIONS),
      createdAt: now,
    },
    {
      id: DJ_ROLE_ID,
      spaceId: SPACE_ID,
      name: 'DJ',
      position: 1,
      permissions: permissionsToString(PermissionBits.MANAGE_SOUNDBOARD),
      createdAt: now,
    },
  ]).run();
  testDb.insert(schema.memberRoles).values({ spaceId: SPACE_ID, userId: 'dj', roleId: DJ_ROLE_ID }).run();

  const { soundboardRoutes } = await import('./soundboard.js');
  app = Fastify();
  await app.register(soundboardRoutes);
});

afterEach(async () => {
  await app.close();
  sqlite.close();
});

afterAll(() => {
  fs.rmSync(TEMP_UPLOAD_DIR, { recursive: true, force: true });
});

describe('Soundboard upload & multipart hardening (R2)', () => {
  it('uploads a valid instance sound (201) and serves it back', async () => {
    currentUserId = 'admin';
    const { payload, boundary } = buildMultipart(
      [
        { name: 'name', value: 'Fanfare' },
        { name: 'emoji', value: '🎺' },
        { name: 'scopeType', value: 'instance' },
        { name: 'durationMs', value: '1500' },
      ],
      [{ name: 'file', filename: 'fanfare.wav', contentType: 'audio/wav', data: 'RIFF_WAV_BYTES' }],
    );

    const res = await app.inject({
      method: 'POST',
      url: '/api/soundboard',
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload,
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body).toMatchObject({
      scopeType: 'instance',
      scopeId: 'instance',
      name: 'Fanfare',
      emoji: '🎺',
      durationMs: 1500,
    });
    expect(body.fileUrl).toMatch(/^\/api\/soundboard\/files\/[a-zA-Z0-9_-]+\.wav$/);

    const filesOnDisk = listSoundboardFiles();
    expect(filesOnDisk).toHaveLength(1);

    const serveRes = await app.inject({ method: 'GET', url: body.fileUrl });
    expect(serveRes.statusCode).toBe(200);
    expect(serveRes.body).toBe('RIFF_WAV_BYTES');
  });

  it('patches metadata and replaces audio file via multipart (200) while unlinking the old file', async () => {
    currentUserId = 'dj';
    const createPayload = buildMultipart(
      [
        { name: 'name', value: 'Old Clip' },
        { name: 'scopeType', value: 'space' },
        { name: 'scopeId', value: SPACE_ID },
        { name: 'durationMs', value: '800' },
      ],
      [{ name: 'file', filename: 'old.wav', contentType: 'audio/wav', data: 'OLD_BYTES' }],
    );

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/soundboard',
      headers: { 'content-type': `multipart/form-data; boundary=${createPayload.boundary}` },
      payload: createPayload.payload,
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json();
    const oldFileName = created.fileUrl.split('/').pop()!;
    expect(listSoundboardFiles()).toEqual([oldFileName]);

    const patchPayload = buildMultipart(
      [
        { name: 'name', value: 'New Clip' },
        { name: 'emoji', value: '🔥' },
        { name: 'folder', value: 'Hype' },
        { name: 'durationMs', value: '1200' },
      ],
      [{ name: 'file', filename: 'new.mp3', contentType: 'audio/mpeg', data: 'ID3_NEW_MP3' }],
    );

    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/soundboard/${created.id}`,
      headers: { 'content-type': `multipart/form-data; boundary=${patchPayload.boundary}` },
      payload: patchPayload.payload,
    });

    expect(patchRes.statusCode).toBe(200);
    const updated = patchRes.json();
    expect(updated).toMatchObject({
      id: created.id,
      name: 'New Clip',
      emoji: '🔥',
      folder: 'Hype',
      durationMs: 1200,
    });
    const newFileName = updated.fileUrl.split('/').pop()!;
    expect(newFileName).toMatch(/\.mp3$/);
    expect(newFileName).not.toBe(oldFileName);
    expect(listSoundboardFiles()).toEqual([newFileName]);
  });

  it('handles missing filename or mimetype gracefully without throwing 500', async () => {
    currentUserId = 'admin';

    // Empty filename + valid audio mimetype -> accepted (201)
    const mimeOnly = buildMultipart(
      [{ name: 'name', value: 'Mime Only' }, { name: 'scopeType', value: 'instance' }],
      [{ name: 'file', filename: '', contentType: 'audio/wav', data: 'RIFF_DATA' }],
    );
    const mimeOnlyRes = await app.inject({
      method: 'POST',
      url: '/api/soundboard',
      headers: { 'content-type': `multipart/form-data; boundary=${mimeOnly.boundary}` },
      payload: mimeOnly.payload,
    });
    expect(mimeOnlyRes.statusCode).toBe(201);
    expect(mimeOnlyRes.json().fileUrl).toMatch(/\.wav$/);

    // Valid filename + generic octet-stream mimetype -> accepted (201)
    const nameOnly = buildMultipart(
      [{ name: 'name', value: 'Name Only' }, { name: 'scopeType', value: 'instance' }],
      [{ name: 'file', filename: 'clip.ogg', contentType: 'application/octet-stream', data: 'OggS_DATA' }],
    );
    const nameOnlyRes = await app.inject({
      method: 'POST',
      url: '/api/soundboard',
      headers: { 'content-type': `multipart/form-data; boundary=${nameOnly.boundary}` },
      payload: nameOnly.payload,
    });
    expect(nameOnlyRes.statusCode).toBe(201);
    expect(nameOnlyRes.json().fileUrl).toMatch(/\.ogg$/);

    // Empty filename + generic mimetype -> structured 400 validation_failed (never 500)
    const neither = buildMultipart(
      [{ name: 'name', value: 'Neither' }, { name: 'scopeType', value: 'instance' }],
      [{ name: 'file', filename: '', contentType: 'application/octet-stream', data: 'RAW_BYTES' }],
    );
    const neitherRes = await app.inject({
      method: 'POST',
      url: '/api/soundboard',
      headers: { 'content-type': `multipart/form-data; boundary=${neither.boundary}` },
      payload: neither.payload,
    });
    expect(neitherRes.statusCode).toBe(400);
    expect(neitherRes.json()).toMatchObject({
      code: 'validation_failed',
      statusCode: 400,
    });

    // Omitted filename attribute in Content-Disposition (busboy treats as field, no file) -> 400 validation_failed
    const noFilenameAttr = buildMultipart(
      [{ name: 'name', value: 'No Filename' }, { name: 'scopeType', value: 'instance' }],
      [{ name: 'file', contentType: 'audio/wav', data: 'RIFF_DATA' }],
    );
    const noFilenameAttrRes = await app.inject({
      method: 'POST',
      url: '/api/soundboard',
      headers: { 'content-type': `multipart/form-data; boundary=${noFilenameAttr.boundary}` },
      payload: noFilenameAttr.payload,
    });
    expect(noFilenameAttrRes.statusCode).toBe(400);
    expect(noFilenameAttrRes.json()).toMatchObject({
      code: 'validation_failed',
      statusCode: 400,
    });
  });

  it('maps malformed, missing-boundary, non-multipart, and truncated multipart bodies to 400 validation_failed (never 500)', async () => {
    currentUserId = 'admin';

    // 1. Missing boundary in Content-Type header
    const missingBoundaryRes = await app.inject({
      method: 'POST',
      url: '/api/soundboard',
      headers: { 'content-type': 'multipart/form-data' },
      payload: 'not-multipart-data',
    });
    expect(missingBoundaryRes.statusCode).toBe(400);
    expect(missingBoundaryRes.json()).toMatchObject({
      code: 'validation_failed',
      statusCode: 400,
    });

    // 2. Truncated multipart body (cut off mid-file without closing boundary)
    const boundary = '----TruncatedBoundary';
    const truncatedBody = [
      `--${boundary}\r\nContent-Disposition: form-data; name="name"\r\n\r\nTruncated\r\n`,
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="clip.wav"\r\nContent-Type: audio/wav\r\n\r\nRIFF_INCOMPLETE`,
    ].join('');
    const truncatedRes = await app.inject({
      method: 'POST',
      url: '/api/soundboard',
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: truncatedBody,
    });
    expect(truncatedRes.statusCode).toBe(400);
    expect(truncatedRes.json()).toMatchObject({
      code: 'validation_failed',
      statusCode: 400,
    });

    // 3. Malformed part header
    const malformedHeadersBody = `--${boundary}\r\nBadHeaderWithoutColon\r\n\r\nbody\r\n--${boundary}--\r\n`;
    const malformedHeadersRes = await app.inject({
      method: 'POST',
      url: '/api/soundboard',
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: malformedHeadersBody,
    });
    expect(malformedHeadersRes.statusCode).toBe(400);
    expect(malformedHeadersRes.json()).toMatchObject({
      code: 'validation_failed',
      statusCode: 400,
    });

    // 4. Non-multipart Content-Type on POST /api/soundboard
    const nonMultipartRes = await app.inject({
      method: 'POST',
      url: '/api/soundboard',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ name: 'Test' }),
    });
    expect(nonMultipartRes.statusCode).toBe(400);
    expect(nonMultipartRes.json()).toMatchObject({
      code: 'validation_failed',
      statusCode: 400,
    });

    // 5. Truncated multipart body on PATCH /api/soundboard/:id
    testDb.insert(schema.soundboardSounds).values({
      id: 'snd-patch-malformed',
      scopeType: 'instance',
      scopeId: 'instance',
      name: 'Existing',
      emoji: '🔊',
      folder: null,
      fileName: 'existing.wav',
      mimeType: 'audio/wav',
      durationMs: 500,
      position: 0,
      uploadedBy: 'admin',
      createdAt: now,
    }).run();

    const patchTruncatedRes = await app.inject({
      method: 'PATCH',
      url: '/api/soundboard/snd-patch-malformed',
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: truncatedBody,
    });
    expect(patchTruncatedRes.statusCode).toBe(400);
    expect(patchTruncatedRes.json()).toMatchObject({
      code: 'validation_failed',
      statusCode: 400,
    });
  });

  it('returns 413 validation_failed for oversized uploads on POST and PATCH, and for multiple files', async () => {
    currentUserId = 'admin';
    const oversized = Buffer.alloc(MAX_SOUNDBOARD_BYTES + 128, 0x41);

    const postOversized = buildMultipart(
      [{ name: 'name', value: 'Too Big' }, { name: 'scopeType', value: 'instance' }],
      [{ name: 'file', filename: 'big.wav', contentType: 'audio/wav', data: oversized }],
    );
    const postRes = await app.inject({
      method: 'POST',
      url: '/api/soundboard',
      headers: { 'content-type': `multipart/form-data; boundary=${postOversized.boundary}` },
      payload: postOversized.payload,
    });
    expect(postRes.statusCode).toBe(413);
    expect(postRes.json()).toMatchObject({
      code: 'validation_failed',
      statusCode: 413,
    });
    expect(listSoundboardFiles()).toHaveLength(0);

    // Seed a valid sound to test PATCH > 5MB
    testDb.insert(schema.soundboardSounds).values({
      id: 'snd-patch-big',
      scopeType: 'instance',
      scopeId: 'instance',
      name: 'Small',
      emoji: '🔊',
      folder: null,
      fileName: 'small.wav',
      mimeType: 'audio/wav',
      durationMs: 500,
      position: 0,
      uploadedBy: 'admin',
      createdAt: now,
    }).run();

    const patchOversized = buildMultipart(
      [{ name: 'name', value: 'Still Small' }],
      [{ name: 'file', filename: 'big.wav', contentType: 'audio/wav', data: oversized }],
    );
    const patchRes = await app.inject({
      method: 'PATCH',
      url: '/api/soundboard/snd-patch-big',
      headers: { 'content-type': `multipart/form-data; boundary=${patchOversized.boundary}` },
      payload: patchOversized.payload,
    });
    expect(patchRes.statusCode).toBe(413);
    expect(patchRes.json()).toMatchObject({
      code: 'validation_failed',
      statusCode: 413,
    });

    // Multiple files in one request -> 413 validation_failed
    const multiFiles = buildMultipart(
      [{ name: 'name', value: 'Two Files' }, { name: 'scopeType', value: 'instance' }],
      [
        { name: 'file', filename: 'one.wav', contentType: 'audio/wav', data: 'RIFF_1' },
        { name: 'file', filename: 'two.wav', contentType: 'audio/wav', data: 'RIFF_2' },
      ],
    );
    const multiRes = await app.inject({
      method: 'POST',
      url: '/api/soundboard',
      headers: { 'content-type': `multipart/form-data; boundary=${multiFiles.boundary}` },
      payload: multiFiles.payload,
    });
    expect(multiRes.statusCode).toBe(413);
    expect(multiRes.json()).toMatchObject({
      code: 'validation_failed',
      statusCode: 413,
    });
  });

  it('rejects scopeType=space without a valid scopeId as 400 validation_failed', async () => {
    currentUserId = 'admin';

    const missingScopeId = buildMultipart(
      [{ name: 'name', value: 'Missing Scope' }, { name: 'scopeType', value: 'space' }],
      [{ name: 'file', filename: 'clip.wav', contentType: 'audio/wav', data: 'RIFF_DATA' }],
    );
    const missingRes = await app.inject({
      method: 'POST',
      url: '/api/soundboard',
      headers: { 'content-type': `multipart/form-data; boundary=${missingScopeId.boundary}` },
      payload: missingScopeId.payload,
    });
    expect(missingRes.statusCode).toBe(400);
    expect(missingRes.json()).toMatchObject({
      code: 'validation_failed',
      statusCode: 400,
      details: { field: 'scopeId' },
    });

    const reservedScopeId = buildMultipart(
      [
        { name: 'name', value: 'Reserved Scope' },
        { name: 'scopeType', value: 'space' },
        { name: 'scopeId', value: 'instance' },
      ],
      [{ name: 'file', filename: 'clip.wav', contentType: 'audio/wav', data: 'RIFF_DATA' }],
    );
    const reservedRes = await app.inject({
      method: 'POST',
      url: '/api/soundboard',
      headers: { 'content-type': `multipart/form-data; boundary=${reservedScopeId.boundary}` },
      payload: reservedScopeId.payload,
    });
    expect(reservedRes.statusCode).toBe(400);
    expect(reservedRes.json()).toMatchObject({
      code: 'validation_failed',
      statusCode: 400,
      details: { field: 'scopeId' },
    });
  });

  it('unlinks orphan file and returns structured 500 internal_error when DB insert/update fails', async () => {
    currentUserId = 'admin';

    // 1. POST DB insert failure rollback
    sqlite.exec(`
      CREATE TRIGGER fail_soundboard_insert
      BEFORE INSERT ON soundboard_sounds
      BEGIN
        SELECT RAISE(ABORT, 'simulated insert failure');
      END;
    `);

    const postPayload = buildMultipart(
      [{ name: 'name', value: 'Rollback Post' }, { name: 'scopeType', value: 'instance' }],
      [{ name: 'file', filename: 'clip.wav', contentType: 'audio/wav', data: 'RIFF_ROLLBACK' }],
    );
    const postRes = await app.inject({
      method: 'POST',
      url: '/api/soundboard',
      headers: { 'content-type': `multipart/form-data; boundary=${postPayload.boundary}` },
      payload: postPayload.payload,
    });
    expect(postRes.statusCode).toBe(500);
    expect(postRes.json()).toMatchObject({
      code: 'internal_error',
      statusCode: 500,
    });
    expect(listSoundboardFiles()).toEqual([]);

    // Drop insert trigger, insert a valid sound, and test PATCH DB update failure rollback
    sqlite.exec('DROP TRIGGER fail_soundboard_insert;');
    const seedRes = await app.inject({
      method: 'POST',
      url: '/api/soundboard',
      headers: { 'content-type': `multipart/form-data; boundary=${postPayload.boundary}` },
      payload: postPayload.payload,
    });
    expect(seedRes.statusCode).toBe(201);
    const seeded = seedRes.json();
    const origFile = seeded.fileUrl.split('/').pop()!;
    expect(listSoundboardFiles()).toEqual([origFile]);

    sqlite.exec(`
      CREATE TRIGGER fail_soundboard_update
      BEFORE UPDATE ON soundboard_sounds
      BEGIN
        SELECT RAISE(ABORT, 'simulated update failure');
      END;
    `);

    const patchPayload = buildMultipart(
      [{ name: 'name', value: 'Should Rollback' }],
      [{ name: 'file', filename: 'replacement.mp3', contentType: 'audio/mpeg', data: 'ID3_REPLACEMENT' }],
    );
    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/soundboard/${seeded.id}`,
      headers: { 'content-type': `multipart/form-data; boundary=${patchPayload.boundary}` },
      payload: patchPayload.payload,
    });
    expect(patchRes.statusCode).toBe(500);
    expect(patchRes.json()).toMatchObject({
      code: 'internal_error',
      statusCode: 500,
    });
    // Replacement file unlinked, original file preserved
    expect(listSoundboardFiles()).toEqual([origFile]);

    // 3. Promote DB failure rollback
    sqlite.exec('DROP TRIGGER fail_soundboard_update;');
    const dir = path.join(TEMP_UPLOAD_DIR, 'soundboard');
    fs.writeFileSync(path.join(dir, 'space-src.wav'), 'SPACE_SRC');
    testDb.insert(schema.soundboardSounds).values({
      id: 'snd-space-promote-fail',
      scopeType: 'space',
      scopeId: SPACE_ID,
      name: 'Space Src',
      emoji: '🔔',
      folder: null,
      fileName: 'space-src.wav',
      mimeType: 'audio/wav',
      durationMs: 500,
      position: 0,
      uploadedBy: 'dj',
      createdAt: now,
    }).run();

    sqlite.exec(`
      CREATE TRIGGER fail_soundboard_promote_insert
      BEFORE INSERT ON soundboard_sounds
      BEGIN
        SELECT RAISE(ABORT, 'simulated promote insert failure');
      END;
    `);

    const promoteRes = await app.inject({
      method: 'POST',
      url: '/api/soundboard/snd-space-promote-fail/promote',
    });
    expect(promoteRes.statusCode).toBe(500);
    expect(promoteRes.json()).toMatchObject({
      code: 'internal_error',
      statusCode: 500,
    });
    expect(listSoundboardFiles().sort()).toEqual([origFile, 'space-src.wav'].sort());
  });

  it('commits a staged TUS attachmentId via JSON (201), cleans up staging file/row, and blocks foreign or linked attachments (403)', async () => {
    currentUserId = 'admin';
    const wavBuf = Buffer.alloc(44);
    wavBuf.write('RIFF', 0, 'ascii');
    wavBuf.writeUInt32LE(36, 4);
    wavBuf.write('WAVE', 8, 'ascii');

    // 1. Valid unlinked TUS attachment owned by requester -> 201 + staging deleted
    const stagedFile = 'staged-tus-ok.wav';
    const stagedPath = path.join(TEMP_UPLOAD_DIR, stagedFile);
    fs.writeFileSync(stagedPath, wavBuf);
    testDb.insert(schema.attachments).values({
      id: 'att-sb-ok',
      messageId: null,
      dmMessageId: null,
      uploaderId: 'admin',
      filename: stagedFile,
      originalName: 'boom.wav',
      mimetype: 'audio/wav',
      size: wavBuf.length,
      createdAt: now,
    }).run();

    const okRes = await app.inject({
      method: 'POST',
      url: '/api/soundboard',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        attachmentId: 'att-sb-ok',
        name: 'Staged Boom',
        emoji: '💥',
        scopeType: 'instance',
        durationMs: 1200,
      }),
    });
    expect(okRes.statusCode).toBe(201);
    expect(okRes.json()).toMatchObject({
      name: 'Staged Boom',
      scopeType: 'instance',
      durationMs: 1200,
    });
    expect(fs.existsSync(stagedPath)).toBe(false);
    expect(sqlite.prepare('SELECT id FROM attachments WHERE id = ?').get('att-sb-ok')).toBeUndefined();

    // 2. Attachment owned by another user -> 403 forbidden
    const foreignFile = 'staged-tus-foreign.wav';
    fs.writeFileSync(path.join(TEMP_UPLOAD_DIR, foreignFile), wavBuf);
    testDb.insert(schema.attachments).values({
      id: 'att-sb-foreign',
      messageId: null,
      dmMessageId: null,
      uploaderId: 'member',
      filename: foreignFile,
      originalName: 'other.wav',
      mimetype: 'audio/wav',
      size: wavBuf.length,
      createdAt: now,
    }).run();

    const foreignRes = await app.inject({
      method: 'POST',
      url: '/api/soundboard',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        attachmentId: 'att-sb-foreign',
        name: 'Stolen',
        scopeType: 'instance',
      }),
    });
    expect(foreignRes.statusCode).toBe(403);
    expect(fs.existsSync(path.join(TEMP_UPLOAD_DIR, foreignFile))).toBe(true);

    // 3. Attachment already linked to a chat message -> 403 forbidden
    testDb.insert(schema.channels).values({
      id: 'ch-sb-link',
      spaceId: SPACE_ID,
      name: 'general',
      type: 'text',
      position: 0,
      createdAt: now,
    }).run();
    testDb.insert(schema.messages).values({
      id: 'msg-sb-link',
      channelId: 'ch-sb-link',
      userId: 'admin',
      content: 'hi',
      createdAt: now,
    }).run();
    const linkedFile = 'staged-tus-linked.wav';
    fs.writeFileSync(path.join(TEMP_UPLOAD_DIR, linkedFile), wavBuf);
    testDb.insert(schema.attachments).values({
      id: 'att-sb-linked',
      messageId: 'msg-sb-link',
      dmMessageId: null,
      uploaderId: 'admin',
      filename: linkedFile,
      originalName: 'linked.wav',
      mimetype: 'audio/wav',
      size: wavBuf.length,
      createdAt: now,
    }).run();

    const linkedRes = await app.inject({
      method: 'POST',
      url: '/api/soundboard',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        attachmentId: 'att-sb-linked',
        name: 'Already Linked',
        scopeType: 'instance',
      }),
    });
    expect(linkedRes.statusCode).toBe(403);
    expect(fs.existsSync(path.join(TEMP_UPLOAD_DIR, linkedFile))).toBe(true);
  });

  it('accepts JSON audioBase64 upload (201) with magic-byte sniffing and rejects promoting non-space sounds with 400', async () => {
    currentUserId = 'admin';
    const wavBuf = Buffer.alloc(44);
    wavBuf.write('RIFF', 0, 'ascii');
    wavBuf.writeUInt32LE(36, 4);
    wavBuf.write('WAVE', 8, 'ascii');

    const b64Res = await app.inject({
      method: 'POST',
      url: '/api/soundboard',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        audioBase64: wavBuf.toString('base64'),
        name: 'Base64 Horn',
        emoji: '📯',
        scopeType: 'instance',
        durationMs: 900,
      }),
    });
    expect(b64Res.statusCode).toBe(201);
    const created = b64Res.json() as { id: string; scopeType: string; name: string };
    expect(created).toMatchObject({ scopeType: 'instance', name: 'Base64 Horn' });

    // Promoting an already-instance sound preserves the 400 validation_failed contract
    const promoteAgain = await app.inject({
      method: 'POST',
      url: `/api/soundboard/${created.id}/promote`,
    });
    expect(promoteAgain.statusCode).toBe(400);
    expect(promoteAgain.json()).toMatchObject({
      code: 'validation_failed',
      details: { field: 'scopeType' },
    });
  });
});

describe('isRealUncompressedAudio', () => {
  it('rejects synthetic short WAV payloads like RIFF_WAV_BYTES and accepts valid 44-byte RIFF WAVE headers', async () => {
    const { isRealUncompressedAudio } = await import('./soundboard.js');

    expect(isRealUncompressedAudio(Buffer.from('RIFF_WAV_BYTES'), 'wav')).toBe(false);
    expect(isRealUncompressedAudio(Buffer.alloc(43), 'wav')).toBe(false);

    const validWav = Buffer.alloc(44);
    validWav.write('RIFF', 0, 'ascii');
    validWav.writeUInt32LE(36, 4);
    validWav.write('WAVE', 8, 'ascii');
    expect(isRealUncompressedAudio(validWav, 'wav')).toBe(true);

    // Wrong FourCC at offset 8 (e.g. RIFF AVI)
    const nonWaveRiff = Buffer.alloc(44);
    nonWaveRiff.write('RIFF', 0, 'ascii');
    nonWaveRiff.write('AVI ', 8, 'ascii');
    expect(isRealUncompressedAudio(nonWaveRiff, 'wav')).toBe(false);
  });

  it('accepts valid 42-byte fLaC headers and rejects non-uncompressed extensions', async () => {
    const { isRealUncompressedAudio } = await import('./soundboard.js');

    expect(isRealUncompressedAudio(Buffer.from('fLaC_SHORT'), 'flac')).toBe(false);

    const validFlac = Buffer.alloc(42);
    validFlac.write('fLaC', 0, 'ascii');
    expect(isRealUncompressedAudio(validFlac, 'flac')).toBe(true);
    expect(isRealUncompressedAudio(validFlac, 'ogg')).toBe(false);
    expect(isRealUncompressedAudio(validFlac, 'mp3')).toBe(false);
  });
});
