import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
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
const TEMP_UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'backspace-sb-test-'));

type TestDb = ReturnType<typeof drizzle<typeof schema>>;
let sqlite: Database.Database;
let testDb: TestDb;
let currentUserId = 'member';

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
  const files = fs.readdirSync(MIGRATIONS_DIR).filter(f => f.endsWith('.sql')).sort();
  for (const f of files) {
    const sqlText = fs.readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8');
    for (const stmt of sqlText.split(/-->\s*statement-breakpoint/)) {
      const clean = stmt.trim();
      if (clean) db.exec(clean);
    }
  }
}

function buildUploadPayload(spaceId: string): { payload: Buffer; boundary: string } {
  const boundary = '----BackspaceTestBoundary';
  const parts = [
    `--${boundary}\r\nContent-Disposition: form-data; name="name"\r\n\r\nAirhorn\r\n`,
    `--${boundary}\r\nContent-Disposition: form-data; name="emoji"\r\n\r\n📯\r\n`,
    `--${boundary}\r\nContent-Disposition: form-data; name="scopeType"\r\n\r\nspace\r\n`,
    `--${boundary}\r\nContent-Disposition: form-data; name="scopeId"\r\n\r\n${spaceId}\r\n`,
    `--${boundary}\r\nContent-Disposition: form-data; name="durationMs"\r\n\r\n1200\r\n`,
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="horn.wav"\r\nContent-Type: audio/wav\r\n\r\nRIFFDATA\r\n`,
    `--${boundary}--\r\n`,
  ];
  return { payload: Buffer.from(parts.join('')), boundary };
}

const SPACE_ID = 'space-1';
const DJ_ROLE_ID = 'role-dj';
const now = 1_700_000_000_000;

let app: FastifyInstance;

beforeEach(async () => {
  currentUserId = 'member';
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

afterAll(() => {
  fs.rmSync(TEMP_UPLOAD_DIR, { recursive: true, force: true });
});

describe('soundboard MANAGE_SOUNDBOARD role permission', () => {
  it('denies upload and reports canManageScope=false for a regular member', async () => {
    currentUserId = 'member';
    const listRes = await app.inject({ method: 'GET', url: `/api/soundboard?spaceId=${SPACE_ID}` });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().canManageScope).toBe(false);

    const { payload, boundary } = buildUploadPayload(SPACE_ID);
    const uploadRes = await app.inject({
      method: 'POST',
      url: '/api/soundboard',
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload,
    });
    expect(uploadRes.statusCode).toBe(403);
  });

  it('allows upload and reports canManageScope=true for a member whose role grants MANAGE_SOUNDBOARD', async () => {
    currentUserId = 'dj';
    const listRes = await app.inject({ method: 'GET', url: `/api/soundboard?spaceId=${SPACE_ID}` });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().canManageScope).toBe(true);

    const { payload, boundary } = buildUploadPayload(SPACE_ID);
    const uploadRes = await app.inject({
      method: 'POST',
      url: '/api/soundboard',
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload,
    });
    expect(uploadRes.statusCode).toBe(201);
  });

  it('always allows the space owner to manage soundboard clips', async () => {
    currentUserId = 'owner';
    const listRes = await app.inject({ method: 'GET', url: `/api/soundboard?spaceId=${SPACE_ID}` });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().canManageScope).toBe(true);
  });

  it('renames a folder only for members with MANAGE_SOUNDBOARD', async () => {
    testDb.insert(schema.soundboardSounds).values({
      id: 'snd-1',
      scopeType: 'space',
      scopeId: SPACE_ID,
      name: 'Clip',
      emoji: '🔊',
      folder: 'Memes',
      fileName: 'clip.wav',
      mimeType: 'audio/wav',
      durationMs: 1000,
      position: 0,
      uploadedBy: 'owner',
      createdAt: now,
    }).run();

    currentUserId = 'member';
    const denied = await app.inject({
      method: 'PUT',
      url: '/api/soundboard/folder',
      payload: { scopeType: 'space', scopeId: SPACE_ID, oldName: 'Memes', newName: 'Clássicos' },
    });
    expect(denied.statusCode).toBe(403);

    currentUserId = 'dj';
    const ok = await app.inject({
      method: 'PUT',
      url: '/api/soundboard/folder',
      payload: { scopeType: 'space', scopeId: SPACE_ID, oldName: 'Memes', newName: 'Clássicos' },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().sounds[0].folder).toBe('Clássicos');
  });
});

describe('POST /api/soundboard/:id/promote', () => {
  function seedSoundFile(fileName: string, content = 'RIFF_AUDIO_DATA'): string {
    const dir = path.join(TEMP_UPLOAD_DIR, 'soundboard');
    fs.mkdirSync(dir, { recursive: true });
    const fullPath = path.join(dir, fileName);
    fs.writeFileSync(fullPath, content);
    return fullPath;
  }

  it('returns 403 for non-instance-admin users (member, dj, and space owner)', async () => {
    seedSoundFile('space-clip-403.wav');
    testDb.insert(schema.soundboardSounds).values({
      id: 'snd-space-403',
      scopeType: 'space',
      scopeId: SPACE_ID,
      name: 'Horn',
      emoji: '📯',
      folder: 'Memes',
      fileName: 'space-clip-403.wav',
      mimeType: 'audio/wav',
      durationMs: 1200,
      position: 0,
      uploadedBy: 'dj',
      createdAt: now,
    }).run();

    for (const userId of ['member', 'dj', 'owner']) {
      currentUserId = userId;
      const res = await app.inject({
        method: 'POST',
        url: '/api/soundboard/snd-space-403/promote',
      });
      expect(res.statusCode).toBe(403);
    }
  });

  it('returns 404 when the sound does not exist or its audio file is missing on disk', async () => {
    currentUserId = 'admin';

    const missingRowRes = await app.inject({
      method: 'POST',
      url: '/api/soundboard/non-existent-id/promote',
    });
    expect(missingRowRes.statusCode).toBe(404);

    testDb.insert(schema.soundboardSounds).values({
      id: 'snd-missing-file',
      scopeType: 'space',
      scopeId: SPACE_ID,
      name: 'Ghost',
      emoji: '👻',
      folder: null,
      fileName: 'missing-on-disk.wav',
      mimeType: 'audio/wav',
      durationMs: 800,
      position: 0,
      uploadedBy: 'dj',
      createdAt: now,
    }).run();

    const missingFileRes = await app.inject({
      method: 'POST',
      url: '/api/soundboard/snd-missing-file/promote',
    });
    expect(missingFileRes.statusCode).toBe(404);
  });

  it('returns 400 when trying to promote a non-space sound', async () => {
    seedSoundFile('inst-existing.wav');
    testDb.insert(schema.soundboardSounds).values({
      id: 'snd-inst-1',
      scopeType: 'instance',
      scopeId: 'instance',
      name: 'Instance Clip',
      emoji: '🔔',
      folder: null,
      fileName: 'inst-existing.wav',
      mimeType: 'audio/wav',
      durationMs: 500,
      position: 0,
      uploadedBy: 'admin',
      createdAt: now,
    }).run();

    currentUserId = 'admin';
    const res = await app.inject({
      method: 'POST',
      url: '/api/soundboard/snd-inst-1/promote',
    });
    expect(res.statusCode).toBe(400);
  });

  it('promotes a space sound to the instance without a folder, copies to a unique file, and survives deleting the original space sound', async () => {
    seedSoundFile('inst-pos2.wav', 'EXISTING');
    testDb.insert(schema.soundboardSounds).values({
      id: 'snd-inst-pos2',
      scopeType: 'instance',
      scopeId: 'instance',
      name: 'Existing Instance',
      emoji: '⭐',
      folder: null,
      fileName: 'inst-pos2.wav',
      mimeType: 'audio/wav',
      durationMs: 400,
      position: 2,
      uploadedBy: 'admin',
      createdAt: now,
    }).run();

    const spaceFilePath = seedSoundFile('space-horn-orig.wav', 'RIFF_PROMOTE_BYTES');
    testDb.insert(schema.soundboardSounds).values({
      id: 'snd-space-promote',
      scopeType: 'space',
      scopeId: SPACE_ID,
      name: 'Airhorn',
      emoji: '📯',
      folder: 'Memes',
      fileName: 'space-horn-orig.wav',
      mimeType: 'audio/wav',
      durationMs: 1200,
      position: 0,
      uploadedBy: 'dj',
      createdAt: now,
    }).run();

    currentUserId = 'admin';
    const res = await app.inject({
      method: 'POST',
      url: '/api/soundboard/snd-space-promote/promote',
    });
    expect(res.statusCode).toBe(201);
    const promoted = res.json();
    expect(promoted).toMatchObject({
      scopeType: 'instance',
      scopeId: 'instance',
      name: 'Airhorn',
      emoji: '📯',
      folder: null,
      durationMs: 1200,
      position: 3,
      uploadedBy: 'admin',
    });
    expect(promoted.id).not.toBe('snd-space-promote');
    expect(promoted.fileUrl).toMatch(/^\/api\/soundboard\/files\/[a-zA-Z0-9_-]+\.wav$/);
    const promotedFileName = promoted.fileUrl.split('/').pop()!;
    expect(promotedFileName).not.toBe('space-horn-orig.wav');

    const promotedFilePath = path.join(TEMP_UPLOAD_DIR, 'soundboard', promotedFileName);
    expect(fs.existsSync(spaceFilePath)).toBe(true);
    expect(fs.existsSync(promotedFilePath)).toBe(true);
    expect(fs.readFileSync(promotedFilePath, 'utf8')).toBe('RIFF_PROMOTE_BYTES');

    // Deleting the original space sound unlinks only the space file, leaving the instance copy intact.
    currentUserId = 'dj';
    const delRes = await app.inject({
      method: 'DELETE',
      url: '/api/soundboard/snd-space-promote',
    });
    expect(delRes.statusCode).toBe(200);
    expect(fs.existsSync(spaceFilePath)).toBe(false);
    expect(fs.existsSync(promotedFilePath)).toBe(true);
    expect(fs.readFileSync(promotedFilePath, 'utf8')).toBe('RIFF_PROMOTE_BYTES');

    const serveRes = await app.inject({
      method: 'GET',
      url: promoted.fileUrl,
    });
    expect(serveRes.statusCode).toBe(200);
    expect(serveRes.body).toBe('RIFF_PROMOTE_BYTES');

    const listRes = await app.inject({
      method: 'GET',
      url: `/api/soundboard?spaceId=${SPACE_ID}`,
    });
    expect(listRes.statusCode).toBe(200);
    const listBody = listRes.json();
    expect(listBody.scopedSounds).toEqual([]);
    expect(listBody.instanceSounds.some((s: { id: string; folder: string | null }) => s.id === promoted.id && s.folder === null)).toBe(true);
  });

  it('normalizes legacy filenames with uppercase extensions, accepts empty-body POST with application/json, and returns detailed validation_failed errors', async () => {
    seedSoundFile('Legacy Clip.WAV', 'LEGACY_WAV_BYTES');
    testDb.insert(schema.soundboardSounds).values({
      id: 'snd-legacy-upper',
      scopeType: 'space',
      scopeId: SPACE_ID,
      name: 'Legacy Horn',
      emoji: '🎺',
      folder: 'Classic',
      fileName: 'Legacy Clip.WAV',
      mimeType: 'audio/x-wav',
      durationMs: 900,
      position: 0,
      uploadedBy: 'dj',
      createdAt: now,
    }).run();

    currentUserId = 'admin';
    const promotedRes = await app.inject({
      method: 'POST',
      url: '/api/soundboard/snd-legacy-upper/promote',
      headers: { 'content-type': 'application/json' },
    });
    expect(promotedRes.statusCode).toBe(201);
    const promoted = promotedRes.json();
    expect(promoted.fileUrl).toMatch(/^\/api\/soundboard\/files\/[a-zA-Z0-9_-]+\.wav$/);
    expect(promoted.folder).toBeNull();

    // Non-space scope returns validation_failed with { field: 'scopeType', reason }
    const nonSpaceRes = await app.inject({
      method: 'POST',
      url: `/api/soundboard/${promoted.id}/promote`,
    });
    expect(nonSpaceRes.statusCode).toBe(400);
    expect(nonSpaceRes.json()).toMatchObject({
      code: 'validation_failed',
      details: { field: 'scopeType', reason: expect.any(String) },
    });

    // Traversal / unsupported extension returns validation_failed with { field: 'fileName', reason }
    testDb.insert(schema.soundboardSounds).values({
      id: 'snd-bad-path',
      scopeType: 'space',
      scopeId: SPACE_ID,
      name: 'Bad Path',
      emoji: '⚠️',
      folder: null,
      fileName: '../secret.wav',
      mimeType: 'audio/wav',
      durationMs: 100,
      position: 1,
      uploadedBy: 'dj',
      createdAt: now,
    }).run();

    const badPathRes = await app.inject({
      method: 'POST',
      url: '/api/soundboard/snd-bad-path/promote',
    });
    expect(badPathRes.statusCode).toBe(400);
    expect(badPathRes.json()).toMatchObject({
      code: 'validation_failed',
      details: { field: 'fileName', reason: expect.any(String) },
    });
  });

  it('resolves common browser audio MIME aliases when uploading without a file extension', async () => {
    currentUserId = 'dj';
    const aliases: Array<{ mime: string; expectedExt: string }> = [
      { mime: 'audio/mp3', expectedExt: 'mp3' },
      { mime: 'audio/x-m4a', expectedExt: 'm4a' },
      { mime: 'audio/x-wav', expectedExt: 'wav' },
      { mime: 'video/webm', expectedExt: 'webm' },
      { mime: 'audio/aac', expectedExt: 'aac' },
    ];

    for (const { mime, expectedExt } of aliases) {
      const boundary = `----BackspaceAliasBoundary-${expectedExt}`;
      const payload = Buffer.from([
        `--${boundary}\r\nContent-Disposition: form-data; name="name"\r\n\r\nAlias ${expectedExt}\r\n`,
        `--${boundary}\r\nContent-Disposition: form-data; name="emoji"\r\n\r\n🎵\r\n`,
        `--${boundary}\r\nContent-Disposition: form-data; name="scopeType"\r\n\r\nspace\r\n`,
        `--${boundary}\r\nContent-Disposition: form-data; name="scopeId"\r\n\r\n${SPACE_ID}\r\n`,
        `--${boundary}\r\nContent-Disposition: form-data; name="durationMs"\r\n\r\n500\r\n`,
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="blob"\r\nContent-Type: ${mime}\r\n\r\nAUDIODATA\r\n`,
        `--${boundary}--\r\n`,
      ].join(''));

      const uploadRes = await app.inject({
        method: 'POST',
        url: '/api/soundboard',
        headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
        payload,
      });
      expect(uploadRes.statusCode).toBe(201);
      expect(uploadRes.json().fileUrl).toMatch(new RegExp(`\\.${expectedExt}$`));
    }
  });

  it('supports promoting a space sound via JSON POST /api/soundboard { sourceSoundId } and preserves shared files until last reference is deleted', async () => {
    const srcPath = seedSoundFile('shared-clip.wav', 'SHARED_AUDIO_BYTES');
    testDb.insert(schema.soundboardSounds).values({
      id: 'snd-space-json-clone',
      scopeType: 'space',
      scopeId: SPACE_ID,
      name: 'Clone Via JSON',
      emoji: '📣',
      folder: 'Effects',
      fileName: 'shared-clip.wav',
      mimeType: 'audio/wav',
      durationMs: 1100,
      position: 0,
      uploadedBy: 'dj',
      createdAt: now,
    }).run();

    currentUserId = 'admin';
    const cloneRes = await app.inject({
      method: 'POST',
      url: '/api/soundboard',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        sourceSoundId: 'snd-space-json-clone',
        scopeType: 'instance',
      }),
    });
    expect(cloneRes.statusCode).toBe(201);
    const cloned = cloneRes.json();
    expect(cloned).toMatchObject({
      scopeType: 'instance',
      scopeId: 'instance',
      name: 'Clone Via JSON',
      emoji: '📣',
      folder: null,
      durationMs: 1100,
    });
    const clonedServe = await app.inject({ method: 'GET', url: cloned.fileUrl });
    expect(clonedServe.statusCode).toBe(200);
    expect(clonedServe.body).toBe('SHARED_AUDIO_BYTES');

    // Reference-counted unlink: when two rows point to the same fileName, deleting
    // the first keeps the file on disk until the second is deleted too.
    testDb.insert(schema.soundboardSounds).values({
      id: 'snd-inst-shared-ref',
      scopeType: 'instance',
      scopeId: 'instance',
      name: 'Shared Ref Copy',
      emoji: '🔁',
      folder: null,
      fileName: 'shared-clip.wav',
      mimeType: 'audio/wav',
      durationMs: 1100,
      position: 1,
      uploadedBy: 'admin',
      createdAt: now,
    }).run();

    currentUserId = 'dj';
    const delSpace = await app.inject({ method: 'DELETE', url: '/api/soundboard/snd-space-json-clone' });
    expect(delSpace.statusCode).toBe(200);
    expect(fs.existsSync(srcPath)).toBe(true);

    currentUserId = 'admin';
    const delSharedRef = await app.inject({ method: 'DELETE', url: '/api/soundboard/snd-inst-shared-ref' });
    expect(delSharedRef.statusCode).toBe(200);
    expect(fs.existsSync(srcPath)).toBe(false);
  });
});
