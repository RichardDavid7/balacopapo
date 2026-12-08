import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import multipart from '@fastify/multipart';
import { and, asc, eq } from 'drizzle-orm';
import { execFile as execFileCb } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  SoundboardScopeType,
  SoundboardSound,
  SpaceSoundboardSettings,
  SpaceSoundboardSoundOverride,
} from '@backspace/shared';
import { getDb, schema } from '../db/index.js';
import { config } from '../config.js';
import { authenticate } from '../utils/auth.js';
import { sendError } from '../utils/httpErrors.js';
import { hasPermission, PermissionBits } from '../utils/permissions.js';
import { generateSnowflake } from '../utils/snowflake.js';
import { checkFfmpeg } from '../utils/thumbnail.js';

const execFileAsync = promisify(execFileCb);

const MAX_SOUNDBOARD_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_SOUNDBOARD_NAME = 40;
const MAX_SOUNDBOARD_EMOJI = 16;
const MAX_SOUNDBOARD_FOLDER = 32;
const SAFE_FILE_NAME = /^[a-zA-Z0-9_-]+\.(wav|mp3|ogg|webm|m4a|aac|flac|opus)$/i;

const MIME_TO_EXT: Record<string, string> = {
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/vnd.wave': 'wav',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/mpeg3': 'mp3',
  'audio/x-mpeg-3': 'mp3',
  'audio/x-mpeg': 'mp3',
  'audio/ogg': 'ogg',
  'application/ogg': 'ogg',
  'audio/vorbis': 'ogg',
  'audio/opus': 'opus',
  'audio/webm': 'webm',
  'video/webm': 'webm',
  'audio/mp4': 'm4a',
  'audio/mp4a-latm': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/m4a': 'm4a',
  'video/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/x-aac': 'aac',
  'audio/aacp': 'aac',
  'audio/flac': 'flac',
  'audio/x-flac': 'flac',
};

const EXT_TO_MIME: Record<string, string> = {
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  opus: 'audio/opus',
  webm: 'audio/webm',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  flac: 'audio/flac',
};

function soundboardDir(): string {
  return path.join(config.uploadDir, 'soundboard');
}

function rowToSound(
  row: typeof schema.soundboardSounds.$inferSelect,
  override?: { hidden: boolean; volume: number | null },
): SoundboardSound {
  const sound: SoundboardSound = {
    id: row.id,
    scopeType: row.scopeType as SoundboardScopeType,
    scopeId: row.scopeId,
    name: row.name,
    emoji: row.emoji,
    folder: row.folder ?? null,
    fileUrl: `/api/soundboard/files/${row.fileName}`,
    durationMs: row.durationMs,
    position: row.position,
    uploadedBy: row.uploadedBy,
    createdAt: row.createdAt,
  };
  if (override) {
    sound.hiddenInSpace = override.hidden;
    sound.volumeOverride = override.volume;
  }
  return sound;
}

function getSpaceSoundboardSettings(spaceId: string): SpaceSoundboardSettings {
  const db = getDb();
  const row = db
    .select()
    .from(schema.spaceSoundboardSettings)
    .where(eq(schema.spaceSoundboardSettings.spaceId, spaceId))
    .get();
  return {
    soundboardEnabled: (row?.soundboardEnabled ?? 1) === 1,
    allowInstanceSounds: (row?.allowInstanceSounds ?? 1) === 1,
    maxConcurrentSounds: row?.maxConcurrentSounds ?? null,
  };
}

function getSpaceSoundboardOverridesMap(spaceId: string): Map<string, { hidden: boolean; volume: number | null }> {
  const db = getDb();
  const rows = db
    .select()
    .from(schema.spaceSoundboardOverrides)
    .where(eq(schema.spaceSoundboardOverrides.spaceId, spaceId))
    .all();
  const map = new Map<string, { hidden: boolean; volume: number | null }>();
  for (const r of rows) {
    map.set(r.soundId, {
      hidden: r.hidden === 1,
      volume: r.volume ?? null,
    });
  }
  return map;
}

function isInstanceAdmin(userId: string): boolean {
  const db = getDb();
  const u = db.select({ isAdmin: schema.users.isAdmin }).from(schema.users).where(eq(schema.users.id, userId)).get();
  return u?.isAdmin === 1;
}

function getSoundboardLimits(): { soundboardEnabled: boolean; maxSoundsPerScope: number; maxConcurrentSounds: number } {
  const db = getDb();
  const row = db
    .select({
      soundboardEnabled: schema.instanceSettings.soundboardEnabled,
      maxSoundboardSoundsPerScope: schema.instanceSettings.maxSoundboardSoundsPerScope,
      maxConcurrentSoundboardSounds: schema.instanceSettings.maxConcurrentSoundboardSounds,
    })
    .from(schema.instanceSettings)
    .where(eq(schema.instanceSettings.id, 1))
    .get();
  return {
    soundboardEnabled: (row?.soundboardEnabled ?? 1) === 1,
    maxSoundsPerScope: row?.maxSoundboardSoundsPerScope ?? 32,
    maxConcurrentSounds: row?.maxConcurrentSoundboardSounds ?? 3,
  };
}

function canManageScope(userId: string, scopeType: SoundboardScopeType, scopeId: string): boolean {
  if (scopeType === 'instance') {
    return isInstanceAdmin(userId);
  }
  if (scopeType === 'space') {
    return hasPermission(userId, scopeId, PermissionBits.MANAGE_SOUNDBOARD);
  }
  return false;
}

function resolveExtension(mimeType: unknown, originalFileName: unknown): string | null {
  const safeMime = typeof mimeType === 'string' ? mimeType : '';
  const safeName = typeof originalFileName === 'string' ? originalFileName : '';
  const normalizedMime = safeMime.toLowerCase().split(';')[0]?.trim() ?? '';
  if (normalizedMime && MIME_TO_EXT[normalizedMime]) return MIME_TO_EXT[normalizedMime]!;
  const ext = safeName ? path.extname(safeName).toLowerCase().replace(/^\./, '') : '';
  if (ext && EXT_TO_MIME[ext]) return ext;
  return null;
}

/**
 * Verify whether an uploaded WAV or FLAC buffer has a genuine uncompressed container header
 * (44-byte RIFF WAVE or 42-byte fLaC) before attempting ffmpeg Opus compression.
 */
export function isRealUncompressedAudio(buf: Buffer, ext: string): boolean {
  if (ext === 'wav') {
    return buf.length >= 44
      && buf.subarray(0, 4).toString('ascii') === 'RIFF'
      && buf.subarray(8, 12).toString('ascii') === 'WAVE';
  }
  if (ext === 'flac') {
    return buf.length >= 42
      && buf.subarray(0, 4).toString('ascii') === 'fLaC';
  }
  return false;
}

/**
 * Transparently transcode soundboard clips to 96 kbps VBR Ogg/Opus (clamped to 10s)
 * when ffmpeg is available and the upload is uncompressed, a large compressed container,
 * or lacks a valid <=10s duration (e.g. raw client upload fallback).
 */
export async function tryTranscodeSoundboardToOpus(
  buf: Buffer,
  ext: string,
  durationMs = 0,
): Promise<{ buffer: Buffer; ext: string }> {
  const isUncompressed = isRealUncompressedAudio(buf, ext);
  const isLargeCompressed =
    (ext === 'm4a' || ext === 'aac' || ext === 'webm' || ext === 'mp3')
    && buf.length > 256 * 1024;
  const needsDurationClampOrProbe = durationMs <= 0 || durationMs > 10_500;

  if ((!isUncompressed && !isLargeCompressed && !needsDurationClampOrProbe) || !(await checkFfmpeg())) {
    return { buffer: buf, ext };
  }

  const base = path.join(os.tmpdir(), `backspace-sb-${randomUUID()}`);
  const inTmp = `${base}.${ext}`;
  const outTmp = `${base}.ogg`;
  try {
    await writeFile(inTmp, buf);
    await execFileAsync('ffmpeg', [
      '-v', 'error',
      '-y',
      '-i', inTmp,
      '-t', '10',
      '-vn',
      '-c:a', 'libopus',
      '-b:a', '96k',
      '-vbr', 'on',
      outTmp,
    ], { timeout: 10_000 });
    const outBuf = await readFile(outTmp);
    if (
      outBuf.length > 0
      && (isUncompressed || ext !== 'ogg' || isLargeCompressed || needsDurationClampOrProbe || outBuf.length < buf.length)
    ) {
      return { buffer: outBuf, ext: 'ogg' };
    }
    return { buffer: buf, ext };
  } catch {
    return { buffer: buf, ext };
  } finally {
    await unlink(inTmp).catch(() => {});
    await unlink(outTmp).catch(() => {});
  }
}

interface ParsedMultipartSoundboard {
  fileBuffer: Buffer | null;
  fileMime: string;
  originalName: string;
  name?: string;
  emoji?: string;
  folder?: string | null;
  scopeType?: SoundboardScopeType;
  scopeId?: string;
  durationMs?: number;
}

const MULTIPART_LIMIT_CODES = new Set([
  'FST_REQ_FILE_TOO_LARGE',
  'FST_FILES_LIMIT',
  'FST_PARTS_LIMIT',
  'FST_FIELDS_LIMIT',
]);

const MULTIPART_VALIDATION_CODES = new Set([
  'FST_INVALID_MULTIPART_CONTENT_TYPE',
  'FST_INVALID_JSON_FIELD_ERROR',
  'FST_PROTO_VIOLATION',
  'FST_MP_PREMATURE_CLOSE',
]);

function handleMultipartError(err: unknown, request: FastifyRequest, reply: FastifyReply): null {
  const errObj = err as { code?: unknown; statusCode?: unknown; message?: unknown } | null;
  const code = typeof errObj?.code === 'string' ? errObj.code : '';
  const statusCode = typeof errObj?.statusCode === 'number' ? errObj.statusCode : undefined;
  const message = typeof errObj?.message === 'string' ? errObj.message : '';

  if (MULTIPART_LIMIT_CODES.has(code) || statusCode === 413) {
    sendError(reply, 413, 'validation_failed');
    return null;
  }

  if (
    MULTIPART_VALIDATION_CODES.has(code)
    || statusCode === 400
    || statusCode === 406
    || /Unexpected end of multipart data|Multipart:|Malformed part|Part terminated early|Missing Content-Type/i.test(message)
  ) {
    sendError(reply, 400, 'validation_failed');
    return null;
  }

  if (statusCode !== undefined && statusCode >= 500) {
    request.log.error({ err }, 'soundboard multipart internal error');
    sendError(reply, 500, 'internal_error');
    return null;
  }

  sendError(reply, 400, 'validation_failed');
  return null;
}

async function consumeMultipartSoundboard(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<ParsedMultipartSoundboard | null> {
  const result: ParsedMultipartSoundboard = {
    fileBuffer: null,
    fileMime: '',
    originalName: '',
  };

  try {
    const parts = request.parts({ limits: { fileSize: MAX_SOUNDBOARD_BYTES, files: 1 } });
    for await (const part of parts) {
      if (part.type === 'file') {
        if (result.fileBuffer !== null) {
          if (!part.file.destroyed && typeof part.file.destroy === 'function') {
            part.file.destroy();
          }
          sendError(reply, 413, 'validation_failed');
          return null;
        }

        const chunks: Buffer[] = [];
        let total = 0;
        let exceeded = false;

        for await (const chunk of part.file) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          total += buf.length;
          if (total > MAX_SOUNDBOARD_BYTES) {
            exceeded = true;
            chunks.length = 0;
            if (!part.file.destroyed && typeof part.file.destroy === 'function') {
              part.file.destroy();
            }
            break;
          }
          chunks.push(buf);
        }

        if (exceeded || part.file.truncated) {
          if (!part.file.destroyed && typeof part.file.destroy === 'function') {
            part.file.destroy();
          }
          sendError(reply, 413, 'validation_failed');
          return null;
        }

        result.fileBuffer = Buffer.concat(chunks);
        result.fileMime = typeof part.mimetype === 'string' ? part.mimetype : '';
        result.originalName = typeof part.filename === 'string' ? part.filename : '';
      } else {
        const val = typeof part.value === 'string' ? part.value : '';
        if (part.fieldname === 'name') {
          result.name = val.trim();
        } else if (part.fieldname === 'emoji' && val.trim()) {
          result.emoji = val.trim().slice(0, MAX_SOUNDBOARD_EMOJI);
        } else if (part.fieldname === 'folder') {
          const trimmed = val.trim().slice(0, MAX_SOUNDBOARD_FOLDER);
          result.folder = trimmed.length > 0 ? trimmed : null;
        } else if (part.fieldname === 'scopeType' && (val === 'instance' || val === 'space')) {
          result.scopeType = val;
        } else if (part.fieldname === 'scopeId' && val.trim()) {
          result.scopeId = val.trim();
        } else if (part.fieldname === 'durationMs') {
          const parsed = Number(val);
          if (Number.isFinite(parsed) && parsed >= 0) {
            result.durationMs = Math.round(parsed);
          }
        }
      }
    }
    return result;
  } catch (err) {
    return handleMultipartError(err, request, reply);
  }
}

export async function soundboardRoutes(app: FastifyInstance): Promise<void> {
  await app.register(multipart, {
    limits: {
      fileSize: MAX_SOUNDBOARD_BYTES,
      files: 1,
    },
  });

  // GET /api/soundboard?spaceId=...&includeHidden=1
  app.get<{ Querystring: { spaceId?: string; includeHidden?: string } }>('/api/soundboard', {
    preHandler: authenticate,
  }, async (request, reply) => {
    const db = getDb();
    const { spaceId, includeHidden: includeHiddenParam } = request.query;

    const instanceRows = db.select()
      .from(schema.soundboardSounds)
      .where(and(
        eq(schema.soundboardSounds.scopeType, 'instance'),
        eq(schema.soundboardSounds.scopeId, 'instance'),
      ))
      .orderBy(asc(schema.soundboardSounds.position), asc(schema.soundboardSounds.createdAt))
      .all();

    let scopedRows: (typeof schema.soundboardSounds.$inferSelect)[] = [];
    let scopeManageable = false;
    let spaceSettings: SpaceSoundboardSettings | undefined;
    let overridesMap: Map<string, { hidden: boolean; volume: number | null }> | null = null;

    if (spaceId) {
      const member = db.select({ userId: schema.spaceMembers.userId })
        .from(schema.spaceMembers)
        .where(and(eq(schema.spaceMembers.spaceId, spaceId), eq(schema.spaceMembers.userId, request.userId)))
        .get();
      if (member) {
        scopedRows = db.select()
          .from(schema.soundboardSounds)
          .where(and(
            eq(schema.soundboardSounds.scopeType, 'space'),
            eq(schema.soundboardSounds.scopeId, spaceId),
          ))
          .orderBy(asc(schema.soundboardSounds.position), asc(schema.soundboardSounds.createdAt))
          .all();
        scopeManageable = canManageScope(request.userId, 'space', spaceId);
        spaceSettings = getSpaceSoundboardSettings(spaceId);
        overridesMap = getSpaceSoundboardOverridesMap(spaceId);
      }
    }

    const limits = getSoundboardLimits();
    const includeHidden = includeHiddenParam === '1' && scopeManageable;
    const effectiveEnabled = limits.soundboardEnabled && (spaceSettings ? spaceSettings.soundboardEnabled : true);
    const effectiveMaxConcurrent = spaceSettings?.maxConcurrentSounds != null
      ? Math.max(1, Math.min(spaceSettings.maxConcurrentSounds, limits.maxConcurrentSounds))
      : limits.maxConcurrentSounds;

    const mapWithOverride = (row: typeof schema.soundboardSounds.$inferSelect) =>
      rowToSound(row, overridesMap ? (overridesMap.get(row.id) ?? { hidden: false, volume: null }) : undefined);

    let instanceSounds: SoundboardSound[] = [];
    let scopedSounds: SoundboardSound[] = [];

    if (limits.soundboardEnabled && (effectiveEnabled || includeHidden)) {
      const allInstance = instanceRows.map(mapWithOverride);
      const allScoped = scopedRows.map(mapWithOverride);
      if (includeHidden) {
        instanceSounds = allInstance;
        scopedSounds = allScoped;
      } else {
        instanceSounds = (spaceSettings && !spaceSettings.allowInstanceSounds)
          ? []
          : allInstance.filter((s) => !s.hiddenInSpace);
        scopedSounds = allScoped.filter((s) => !s.hiddenInSpace);
      }
    }

    return reply.code(200).send({
      instanceSounds,
      scopedSounds,
      canManageInstance: isInstanceAdmin(request.userId),
      canManageScope: scopeManageable && limits.soundboardEnabled,
      soundboardEnabled: effectiveEnabled,
      maxSoundsPerScope: limits.maxSoundsPerScope,
      maxConcurrentSounds: effectiveMaxConcurrent,
      instanceMaxConcurrentSounds: limits.maxConcurrentSounds,
      ...(spaceSettings ? { spaceSettings } : {}),
    });
  });

  // POST /api/soundboard — multipart upload (file + name + emoji + scopeType + scopeId + durationMs)
  app.post('/api/soundboard', {
    preHandler: authenticate,
  }, async (request, reply) => {
    const parsed = await consumeMultipartSoundboard(request, reply);
    if (!parsed) return;

    const { fileBuffer, fileMime, originalName } = parsed;
    const name = parsed.name ?? '';
    const emoji = parsed.emoji ?? '🔊';
    const folder = parsed.folder ?? null;
    const scopeType: SoundboardScopeType = parsed.scopeType ?? 'instance';
    const scopeId = scopeType === 'instance' ? 'instance' : (parsed.scopeId ?? '');
    const durationMs = parsed.durationMs ?? 0;

    if (scopeType === 'space' && (!scopeId || scopeId === 'instance')) {
      return sendError(reply, 400, 'validation_failed', {
        field: 'scopeId',
        reason: 'scopeId is required for space scope',
      });
    }
    if (!canManageScope(request.userId, scopeType, scopeId)) {
      return sendError(reply, 403, 'forbidden');
    }
    if (!fileBuffer || fileBuffer.length === 0) {
      return sendError(reply, 400, 'validation_failed');
    }
    if (!name || name.length > MAX_SOUNDBOARD_NAME) {
      return sendError(reply, 400, 'validation_failed');
    }

    const ext = resolveExtension(fileMime, originalName);
    if (!ext) {
      return sendError(reply, 400, 'validation_failed');
    }

    const db = getDb();
    const id = generateSnowflake();
    const dir = soundboardDir();
    let destPath = '';
    let fileWritten = false;

    try {
      const existing = db.select({ position: schema.soundboardSounds.position })
        .from(schema.soundboardSounds)
        .where(and(
          eq(schema.soundboardSounds.scopeType, scopeType),
          eq(schema.soundboardSounds.scopeId, scopeId),
        ))
        .all();

      if (scopeType !== 'instance') {
        const { soundboardEnabled, maxSoundsPerScope } = getSoundboardLimits();
        if (!soundboardEnabled) {
          return sendError(reply, 403, 'forbidden');
        }
        if (existing.length >= maxSoundsPerScope) {
          return sendError(reply, 400, 'validation_failed');
        }
      }

      const finalAudio = await tryTranscodeSoundboardToOpus(fileBuffer, ext, durationMs);
      const fileName = `${randomUUID()}.${finalAudio.ext}`;
      destPath = path.join(dir, fileName);

      await mkdir(dir, { recursive: true });
      await writeFile(destPath, finalAudio.buffer);
      fileWritten = true;
      const nextPos = existing.length > 0 ? Math.max(...existing.map((r) => r.position)) + 1 : 0;

      const row: typeof schema.soundboardSounds.$inferInsert = {
        id,
        scopeType,
        scopeId,
        name,
        emoji,
        folder,
        fileName,
        mimeType: EXT_TO_MIME[finalAudio.ext] ?? 'audio/wav',
        durationMs,
        position: nextPos,
        uploadedBy: request.userId,
        createdAt: Date.now(),
      };
      db.insert(schema.soundboardSounds).values(row).run();

      const created = db.select().from(schema.soundboardSounds).where(eq(schema.soundboardSounds.id, id)).get();
      if (!created) {
        await unlink(destPath).catch(() => {});
        return sendError(reply, 500, 'internal_error');
      }
      return reply.code(201).send(rowToSound(created));
    } catch (err) {
      if (fileWritten) {
        await unlink(destPath).catch(() => {});
      }
      request.log.error({ err }, 'soundboard upload failed');
      return sendError(reply, 500, 'internal_error');
    }
  });

  // POST /api/soundboard/:id/promote — copy an existing space sound to the instance (without folder)
  app.post<{ Params: { id: string } }>('/api/soundboard/:id/promote', {
    onRequest: async (request) => {
      if (
        request.headers['content-type']?.toLowerCase().includes('application/json')
        && (!request.headers['content-length'] || request.headers['content-length'] === '0')
        && !request.headers['transfer-encoding']
      ) {
        delete request.headers['content-type'];
      }
    },
    preHandler: authenticate,
  }, async (request, reply) => {
    if (!isInstanceAdmin(request.userId)) {
      return sendError(reply, 403, 'forbidden');
    }

    const db = getDb();
    const source = db
      .select()
      .from(schema.soundboardSounds)
      .where(eq(schema.soundboardSounds.id, request.params.id))
      .get();
    if (!source) {
      return sendError(reply, 404, 'not_found');
    }
    if (source.scopeType !== 'space') {
      return sendError(reply, 400, 'validation_failed', {
        field: 'scopeType',
        reason: 'Only space sounds can be promoted to instance defaults',
      });
    }

    const rawFileName = typeof source.fileName === 'string' ? source.fileName.trim() : '';
    if (!rawFileName || rawFileName.includes('\0') || /[/\\]/.test(rawFileName)) {
      return sendError(reply, 400, 'validation_failed', {
        field: 'fileName',
        reason: 'Invalid source file name',
      });
    }

    const baseName = path.basename(rawFileName);
    if (!baseName || baseName === '.' || baseName === '..') {
      return sendError(reply, 400, 'validation_failed', {
        field: 'fileName',
        reason: 'Invalid source file name',
      });
    }

    const baseDir = path.resolve(soundboardDir());
    const srcPath = path.resolve(baseDir, baseName);
    if (!srcPath.startsWith(baseDir + path.sep)) {
      return sendError(reply, 400, 'validation_failed', {
        field: 'fileName',
        reason: 'Source file path outside soundboard directory',
      });
    }

    let ext = path.extname(baseName).toLowerCase().replace(/^\./, '');
    if ((!ext || !EXT_TO_MIME[ext]) && source.mimeType) {
      const normalizedMime = source.mimeType.toLowerCase().split(';')[0]!.trim();
      ext = MIME_TO_EXT[normalizedMime] ?? '';
    }
    if (!ext || !EXT_TO_MIME[ext]) {
      return sendError(reply, 400, 'validation_failed', {
        field: 'fileName',
        reason: 'Unsupported audio file extension',
      });
    }

    const newFileName = `${randomUUID()}.${ext}`;
    const destPath = path.join(baseDir, newFileName);

    try {
      await mkdir(baseDir, { recursive: true });
      try {
        await copyFile(srcPath, destPath);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
          return sendError(reply, 404, 'not_found');
        }
        throw err;
      }

      const existingInstance = db
        .select({ position: schema.soundboardSounds.position })
        .from(schema.soundboardSounds)
        .where(and(
          eq(schema.soundboardSounds.scopeType, 'instance'),
          eq(schema.soundboardSounds.scopeId, 'instance'),
        ))
        .all();
      const nextPos = existingInstance.length > 0
        ? Math.max(...existingInstance.map((r) => r.position)) + 1
        : 0;

      const id = generateSnowflake();
      const name = source.name.trim().slice(0, MAX_SOUNDBOARD_NAME) || 'Sound';
      db.insert(schema.soundboardSounds).values({
        id,
        scopeType: 'instance',
        scopeId: 'instance',
        name,
        emoji: source.emoji,
        folder: null,
        fileName: newFileName,
        mimeType: EXT_TO_MIME[ext] ?? source.mimeType,
        durationMs: source.durationMs,
        position: nextPos,
        uploadedBy: request.userId,
        createdAt: Date.now(),
      }).run();

      const created = db
        .select()
        .from(schema.soundboardSounds)
        .where(eq(schema.soundboardSounds.id, id))
        .get();
      if (!created) {
        await unlink(destPath).catch(() => {});
        return sendError(reply, 500, 'internal_error');
      }
      return reply.code(201).send(rowToSound(created));
    } catch (err) {
      await unlink(destPath).catch(() => {});
      request.log.error({ err }, 'soundboard promote failed');
      return sendError(reply, 500, 'internal_error');
    }
  });

  // PATCH /api/soundboard/:id — edit name, emoji, and/or replace audio file (JSON or multipart)
  app.patch<{ Params: { id: string } }>('/api/soundboard/:id', {
    preHandler: authenticate,
  }, async (request, reply) => {
    const db = getDb();
    const existing = db.select().from(schema.soundboardSounds).where(eq(schema.soundboardSounds.id, request.params.id)).get();
    if (!existing) return sendError(reply, 404, 'not_found');

    const scopeType = existing.scopeType as SoundboardScopeType;
    const isOwner = existing.uploadedBy === request.userId;
    if (!isOwner && !canManageScope(request.userId, scopeType, existing.scopeId)) {
      return sendError(reply, 403, 'forbidden');
    }

    const updates: Partial<typeof schema.soundboardSounds.$inferInsert> = {};
    let oldFileToRemove: string | null = null;
    let fileBufferToWrite: Buffer | null = null;
    let newDestPath: string | null = null;

    if (request.isMultipart()) {
      const parsed = await consumeMultipartSoundboard(request, reply);
      if (!parsed) return;

      if (parsed.name) {
        updates.name = parsed.name.slice(0, MAX_SOUNDBOARD_NAME);
      }
      if (parsed.emoji !== undefined) {
        updates.emoji = parsed.emoji;
      }
      if (parsed.folder !== undefined) {
        updates.folder = parsed.folder;
      }
      if (parsed.durationMs !== undefined) {
        updates.durationMs = parsed.durationMs;
      }

      if (parsed.fileBuffer && parsed.fileBuffer.length > 0) {
        const ext = resolveExtension(parsed.fileMime, parsed.originalName);
        if (!ext) return sendError(reply, 400, 'validation_failed');
        const finalAudio = await tryTranscodeSoundboardToOpus(
          parsed.fileBuffer,
          ext,
          parsed.durationMs ?? existing.durationMs ?? 0,
        );
        const newFileName = `${randomUUID()}.${finalAudio.ext}`;
        newDestPath = path.join(soundboardDir(), newFileName);
        fileBufferToWrite = finalAudio.buffer;
        oldFileToRemove = existing.fileName;
        updates.fileName = newFileName;
        updates.mimeType = EXT_TO_MIME[finalAudio.ext] ?? 'audio/wav';
      }
    } else {
      const body = request.body as { name?: unknown; emoji?: unknown; folder?: unknown } | null;
      if (body?.name !== undefined) {
        if (typeof body.name !== 'string') return sendError(reply, 400, 'validation_failed');
        const trimmed = body.name.trim();
        if (!trimmed || trimmed.length > MAX_SOUNDBOARD_NAME) return sendError(reply, 400, 'validation_failed');
        updates.name = trimmed;
      }
      if (body?.emoji !== undefined && typeof body.emoji === 'string' && body.emoji.trim()) {
        updates.emoji = body.emoji.trim().slice(0, MAX_SOUNDBOARD_EMOJI);
      }
      if (body?.folder !== undefined) {
        const trimmed = typeof body.folder === 'string' ? body.folder.trim().slice(0, MAX_SOUNDBOARD_FOLDER) : '';
        updates.folder = trimmed.length > 0 ? trimmed : null;
      }
    }

    if (Object.keys(updates).length === 0) {
      return reply.code(200).send(rowToSound(existing));
    }

    let fileWritten = false;
    try {
      if (fileBufferToWrite && newDestPath) {
        await mkdir(soundboardDir(), { recursive: true });
        await writeFile(newDestPath, fileBufferToWrite);
        fileWritten = true;
      }

      db.update(schema.soundboardSounds).set(updates).where(eq(schema.soundboardSounds.id, existing.id)).run();
      const updated = db.select().from(schema.soundboardSounds).where(eq(schema.soundboardSounds.id, existing.id)).get();
      if (!updated) {
        if (fileWritten && newDestPath) {
          await unlink(newDestPath).catch(() => {});
        }
        return sendError(reply, 500, 'internal_error');
      }
      if (oldFileToRemove) {
        await unlink(path.join(soundboardDir(), oldFileToRemove)).catch(() => {});
      }
      return reply.code(200).send(rowToSound(updated));
    } catch (err) {
      if (fileWritten && newDestPath) {
        await unlink(newDestPath).catch(() => {});
      }
      request.log.error({ err }, 'soundboard update failed');
      return sendError(reply, 500, 'internal_error');
    }
  });

  // PUT /api/soundboard/reorder — reorder sounds within a scope
  app.put<{ Body: { scopeType: SoundboardScopeType; scopeId: string; orderedIds: string[] } }>('/api/soundboard/reorder', {
    preHandler: authenticate,
  }, async (request, reply) => {
    const { scopeType, orderedIds } = request.body;
    const scopeId = scopeType === 'instance' ? 'instance' : request.body.scopeId;
    if (!Array.isArray(orderedIds) || !canManageScope(request.userId, scopeType, scopeId)) {
      return sendError(reply, 403, 'forbidden');
    }

    const db = getDb();
    orderedIds.forEach((soundId, idx) => {
      db.update(schema.soundboardSounds)
        .set({ position: idx })
        .where(and(
          eq(schema.soundboardSounds.id, soundId),
          eq(schema.soundboardSounds.scopeType, scopeType),
          eq(schema.soundboardSounds.scopeId, scopeId),
        ))
        .run();
    });

    const rows = db.select()
      .from(schema.soundboardSounds)
      .where(and(
        eq(schema.soundboardSounds.scopeType, scopeType),
        eq(schema.soundboardSounds.scopeId, scopeId),
      ))
      .orderBy(asc(schema.soundboardSounds.position), asc(schema.soundboardSounds.createdAt))
      .all();
    return reply.code(200).send({ sounds: rows.map((row) => rowToSound(row)) });
  });

  // PUT /api/soundboard/folder — rename a folder within a scope
  app.put<{ Body: { scopeType: SoundboardScopeType; scopeId: string; oldName: string; newName: string } }>('/api/soundboard/folder', {
    preHandler: authenticate,
  }, async (request, reply) => {
    const { scopeType, oldName, newName } = request.body;
    const scopeId = scopeType === 'instance' ? 'instance' : request.body.scopeId;
    if (!canManageScope(request.userId, scopeType, scopeId)) {
      return sendError(reply, 403, 'forbidden');
    }
    const trimmedOld = typeof oldName === 'string' ? oldName.trim() : '';
    const trimmedNew = typeof newName === 'string' ? newName.trim().slice(0, MAX_SOUNDBOARD_FOLDER) : '';
    if (!trimmedOld || !trimmedNew) {
      return sendError(reply, 400, 'validation_failed');
    }

    const db = getDb();
    db.update(schema.soundboardSounds)
      .set({ folder: trimmedNew })
      .where(and(
        eq(schema.soundboardSounds.scopeType, scopeType),
        eq(schema.soundboardSounds.scopeId, scopeId),
        eq(schema.soundboardSounds.folder, trimmedOld),
      ))
      .run();

    const rows = db.select()
      .from(schema.soundboardSounds)
      .where(and(
        eq(schema.soundboardSounds.scopeType, scopeType),
        eq(schema.soundboardSounds.scopeId, scopeId),
      ))
      .orderBy(asc(schema.soundboardSounds.position), asc(schema.soundboardSounds.createdAt))
      .all();
    const overridesMap = scopeType === 'space' ? getSpaceSoundboardOverridesMap(scopeId) : null;
    return reply.code(200).send({
      sounds: rows.map((row) =>
        rowToSound(row, overridesMap ? (overridesMap.get(row.id) ?? { hidden: false, volume: null }) : undefined),
      ),
    });
  });

  // PUT /api/soundboard/space-settings — space-level soundboard override settings
  app.put<{
    Body: {
      spaceId: string;
      soundboardEnabled?: boolean;
      allowInstanceSounds?: boolean;
      maxConcurrentSounds?: number | null;
    };
  }>('/api/soundboard/space-settings', {
    preHandler: authenticate,
  }, async (request, reply) => {
    const { spaceId, soundboardEnabled, allowInstanceSounds, maxConcurrentSounds } = request.body ?? {};
    if (!spaceId || typeof spaceId !== 'string') {
      return sendError(reply, 400, 'validation_failed');
    }
    if (!canManageScope(request.userId, 'space', spaceId)) {
      return sendError(reply, 403, 'forbidden');
    }
    const { soundboardEnabled: instanceEnabled } = getSoundboardLimits();
    if (!instanceEnabled) {
      return sendError(reply, 403, 'forbidden');
    }

    const current = getSpaceSoundboardSettings(spaceId);
    let nextMaxConcurrent = current.maxConcurrentSounds;
    if (maxConcurrentSounds !== undefined) {
      if (maxConcurrentSounds === null) {
        nextMaxConcurrent = null;
      } else if (typeof maxConcurrentSounds === 'number' && Number.isInteger(maxConcurrentSounds) && maxConcurrentSounds >= 1 && maxConcurrentSounds <= 10) {
        nextMaxConcurrent = maxConcurrentSounds;
      } else {
        return sendError(reply, 400, 'validation_failed');
      }
    }

    const nextSettings: SpaceSoundboardSettings = {
      soundboardEnabled: typeof soundboardEnabled === 'boolean' ? soundboardEnabled : current.soundboardEnabled,
      allowInstanceSounds: typeof allowInstanceSounds === 'boolean' ? allowInstanceSounds : current.allowInstanceSounds,
      maxConcurrentSounds: nextMaxConcurrent,
    };

    const db = getDb();
    db.insert(schema.spaceSoundboardSettings)
      .values({
        spaceId,
        soundboardEnabled: nextSettings.soundboardEnabled ? 1 : 0,
        allowInstanceSounds: nextSettings.allowInstanceSounds ? 1 : 0,
        maxConcurrentSounds: nextSettings.maxConcurrentSounds,
      })
      .onConflictDoUpdate({
        target: schema.spaceSoundboardSettings.spaceId,
        set: {
          soundboardEnabled: nextSettings.soundboardEnabled ? 1 : 0,
          allowInstanceSounds: nextSettings.allowInstanceSounds ? 1 : 0,
          maxConcurrentSounds: nextSettings.maxConcurrentSounds,
        },
      })
      .run();

    return reply.code(200).send({ spaceSettings: nextSettings });
  });

  // PUT /api/soundboard/space-overrides — per-sound override (hide/volume) within a space
  app.put<{
    Body: {
      spaceId: string;
      soundId: string;
      hidden?: boolean;
      volume?: number | null;
    };
  }>('/api/soundboard/space-overrides', {
    preHandler: authenticate,
  }, async (request, reply) => {
    const { spaceId, soundId, hidden, volume } = request.body ?? {};
    if (!spaceId || typeof spaceId !== 'string' || !soundId || typeof soundId !== 'string') {
      return sendError(reply, 400, 'validation_failed');
    }
    if (!canManageScope(request.userId, 'space', spaceId)) {
      return sendError(reply, 403, 'forbidden');
    }
    const { soundboardEnabled: instanceEnabled } = getSoundboardLimits();
    if (!instanceEnabled) {
      return sendError(reply, 403, 'forbidden');
    }

    const db = getDb();
    const sound = db
      .select({ id: schema.soundboardSounds.id, scopeType: schema.soundboardSounds.scopeType, scopeId: schema.soundboardSounds.scopeId })
      .from(schema.soundboardSounds)
      .where(eq(schema.soundboardSounds.id, soundId))
      .get();
    if (!sound) {
      return sendError(reply, 404, 'not_found');
    }
    const isEligible = sound.scopeType === 'instance' || (sound.scopeType === 'space' && sound.scopeId === spaceId);
    if (!isEligible) {
      return sendError(reply, 403, 'forbidden');
    }

    const existing = db
      .select()
      .from(schema.spaceSoundboardOverrides)
      .where(and(
        eq(schema.spaceSoundboardOverrides.spaceId, spaceId),
        eq(schema.spaceSoundboardOverrides.soundId, soundId),
      ))
      .get();

    const nextHidden = typeof hidden === 'boolean' ? hidden : (existing?.hidden === 1);
    let nextVolume: number | null = existing?.volume ?? null;
    if (volume !== undefined) {
      if (volume === null) {
        nextVolume = null;
      } else if (typeof volume === 'number' && Number.isFinite(volume) && volume >= 0 && volume <= 100) {
        const rounded = Math.round(volume);
        nextVolume = rounded === 100 ? null : rounded;
      } else {
        return sendError(reply, 400, 'validation_failed');
      }
    }

    if (!nextHidden && nextVolume === null) {
      db.delete(schema.spaceSoundboardOverrides)
        .where(and(
          eq(schema.spaceSoundboardOverrides.spaceId, spaceId),
          eq(schema.spaceSoundboardOverrides.soundId, soundId),
        ))
        .run();
    } else {
      db.insert(schema.spaceSoundboardOverrides)
        .values({
          spaceId,
          soundId,
          hidden: nextHidden ? 1 : 0,
          volume: nextVolume,
        })
        .onConflictDoUpdate({
          target: [schema.spaceSoundboardOverrides.spaceId, schema.spaceSoundboardOverrides.soundId],
          set: {
            hidden: nextHidden ? 1 : 0,
            volume: nextVolume,
          },
        })
        .run();
    }

    const override: SpaceSoundboardSoundOverride = {
      soundId,
      hidden: nextHidden,
      volume: nextVolume,
    };
    return reply.code(200).send({ override });
  });

  // DELETE /api/soundboard/:id
  app.delete<{ Params: { id: string } }>('/api/soundboard/:id', {
    preHandler: authenticate,
  }, async (request, reply) => {
    const db = getDb();
    const existing = db.select().from(schema.soundboardSounds).where(eq(schema.soundboardSounds.id, request.params.id)).get();
    if (!existing) return sendError(reply, 404, 'not_found');

    const scopeType = existing.scopeType as SoundboardScopeType;
    const isOwner = existing.uploadedBy === request.userId;
    if (!isOwner && !canManageScope(request.userId, scopeType, existing.scopeId)) {
      return sendError(reply, 403, 'forbidden');
    }

    db.delete(schema.soundboardSounds).where(eq(schema.soundboardSounds.id, existing.id)).run();
    const deleteBase = path.resolve(soundboardDir());
    const deleteTarget = path.resolve(deleteBase, path.basename(existing.fileName));
    if (deleteTarget.startsWith(deleteBase + path.sep)) {
      await unlink(deleteTarget).catch(() => {});
    }
    return reply.code(200).send({ ok: true });
  });

  // GET /api/soundboard/files/:fileName — serve audio clip
  app.get<{ Params: { fileName: string } }>('/api/soundboard/files/:fileName', async (request, reply) => {
    const { fileName } = request.params;
    if (!SAFE_FILE_NAME.test(fileName)) {
      return sendError(reply, 400, 'validation_failed');
    }
    const baseDir = path.resolve(soundboardDir());
    const filePath = path.resolve(baseDir, path.basename(fileName));
    if (!filePath.startsWith(baseDir + path.sep)) {
      return sendError(reply, 400, 'validation_failed');
    }
    const ext = path.extname(filePath).toLowerCase().replace(/^\./, '');
    try {
      const data = await readFile(filePath);
      return reply
        .header('Content-Type', EXT_TO_MIME[ext] ?? 'application/octet-stream')
        .header('Cache-Control', 'public, max-age=31536000, immutable')
        .send(data);
    } catch {
      return sendError(reply, 404, 'not_found');
    }
  });
}
