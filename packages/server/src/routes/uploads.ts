import type { FastifyInstance, FastifyRequest } from 'fastify';
import { config } from '../config.js';
import { sendError } from '../utils/httpErrors.js';
import { getDb, schema } from '../db/index.js';
import { thumbFilename, finalizeProfileImage } from '../utils/thumbnail.js';
import { verifyJwt } from '../utils/auth.js';
import { hasPermission, getChannelSpaceId, isDmMember, PermissionBits } from '../utils/permissions.js';
import { verifyUploadAccessQuery } from '../utils/uploadAccess.js';
import { parseFederationHeaders, verifyPeerSignature } from '../utils/federationAuth.js';
import { eq, or } from 'drizzle-orm';
import fs from 'fs';
import path from 'path';

const EXT_MIMETYPES: Record<string, string> = {
  '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.png': 'image/png', '.gif': 'image/gif', '.svg': 'image/svg+xml',
  '.avif': 'image/avif', '.jxl': 'image/jxl', '.tiff': 'image/tiff', '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav',
  '.flac': 'audio/flac', '.aac': 'audio/aac', '.opus': 'audio/opus', '.m4a': 'audio/mp4',
  '.pdf': 'application/pdf',
};

function authorizePrivateAttachment(
  request: FastifyRequest,
  safeName: string,
  attachment: typeof schema.attachments.$inferSelect,
): 'allowed' | 'unauthorized' | 'forbidden' {
  const db = getDb();

  // 1. Check Bearer JWT authorization against channel VIEW_CHANNEL / DM membership.
  const authHeader = request.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7);
    const payload = verifyJwt(token);
    if (!payload) return 'unauthorized';

    const user = db
      .select({
        id: schema.users.id,
        isAdmin: schema.users.isAdmin,
        isDeleted: schema.users.isDeleted,
        passwordChangedAt: schema.users.passwordChangedAt,
      })
      .from(schema.users)
      .where(eq(schema.users.id, payload.userId))
      .get();
    if (!user || user.isDeleted) return 'unauthorized';
    if (user.passwordChangedAt && payload.iat && payload.iat * 1000 < user.passwordChangedAt) {
      return 'unauthorized';
    }
    if (user.isAdmin === 1) return 'allowed';

    if (attachment.messageId) {
      const msg = db
        .select({ channelId: schema.messages.channelId })
        .from(schema.messages)
        .where(eq(schema.messages.id, attachment.messageId))
        .get();
      if (!msg) return 'forbidden';
      const spaceId = getChannelSpaceId(msg.channelId);
      if (!spaceId) return 'forbidden';
      return hasPermission(user.id, spaceId, PermissionBits.VIEW_CHANNEL, msg.channelId)
        ? 'allowed'
        : 'forbidden';
    }

    if (attachment.dmMessageId) {
      const dmMsg = db
        .select({ dmChannelId: schema.dmMessages.dmChannelId })
        .from(schema.dmMessages)
        .where(eq(schema.dmMessages.id, attachment.dmMessageId))
        .get();
      if (!dmMsg) return 'forbidden';
      return isDmMember(dmMsg.dmChannelId, user.id) ? 'allowed' : 'forbidden';
    }

    // Unattached/staged upload: only accessible by its uploader (or admin above).
    if (attachment.uploaderId && attachment.uploaderId === user.id) {
      return 'allowed';
    }
    return 'forbidden';
  }

  // 2. Check signed S2S federation headers from an active peer.
  const fedHeaders = parseFederationHeaders(
    request.headers as Record<string, string | string[] | undefined>,
  );
  if (fedHeaders) {
    const peer = db
      .select()
      .from(schema.federationPeers)
      .where(eq(schema.federationPeers.origin, fedHeaders.origin))
      .get();
    if (
      peer
      && peer.status === 'active'
      && verifyPeerSignature('', fedHeaders.signature, fedHeaders.timestamp, fedHeaders.nonce, peer)
    ) {
      return 'allowed';
    }
  }

  // 3. Check time-limited HMAC signed query token (`?exp=...&sig=...`) minted
  // for authorized viewers when messages/DMs were serialized.
  const query = (request.query ?? {}) as Record<string, unknown>;
  if (verifyUploadAccessQuery(safeName, query.exp, query.sig)) {
    return 'allowed';
  }

  return 'unauthorized';
}

function isPublicAssetReference(db: ReturnType<typeof getDb>, safeName: string): boolean {
  const apiPath = `/api/uploads/${safeName}`;
  const inSpace = db
    .select({ id: schema.spaces.id })
    .from(schema.spaces)
    .where(or(
      eq(schema.spaces.icon, safeName),
      eq(schema.spaces.icon, apiPath),
      eq(schema.spaces.banner, safeName),
      eq(schema.spaces.banner, apiPath),
    ))
    .get();
  if (inSpace) return true;

  const inUser = db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(or(
      eq(schema.users.avatar, safeName),
      eq(schema.users.avatar, apiPath),
      eq(schema.users.banner, safeName),
      eq(schema.users.banner, apiPath),
    ))
    .get();
  if (inUser) return true;

  const inSoundboard = db
    .select({ id: schema.soundboardSounds.id })
    .from(schema.soundboardSounds)
    .where(or(
      eq(schema.soundboardSounds.fileName, safeName),
      eq(schema.soundboardSounds.fileName, apiPath),
    ))
    .get();
  return Boolean(inSoundboard);
}

/**
 * One-time background backfill at server startup: ensures every existing `.jxl`
 * space icon/banner or user avatar/banner has a pre-generated `_thumb.webp`
 * companion on disk so browsers/Electron without native JXL support render them
 * without ever spawning ffmpeg inside the public GET handler (MED-9).
 */
function scheduleProfileJxlBackfill(): void {
  if (process.env.NODE_ENV === 'test') return;
  setImmediate(async () => {
    try {
      const db = getDb();
      const jobs: Array<{ file: string; kind: 'icon' | 'avatar' | 'banner' }> = [];
      for (const s of db.select({ icon: schema.spaces.icon, banner: schema.spaces.banner }).from(schema.spaces).all()) {
        if (s.icon) jobs.push({ file: s.icon, kind: 'icon' });
        if (s.banner) jobs.push({ file: s.banner, kind: 'banner' });
      }
      for (const u of db.select({ avatar: schema.users.avatar, banner: schema.users.banner }).from(schema.users).all()) {
        if (u.avatar) jobs.push({ file: u.avatar, kind: 'avatar' });
        if (u.banner) jobs.push({ file: u.banner, kind: 'banner' });
      }
      const seen = new Set<string>();
      for (const job of jobs) {
        if (job.file.startsWith('http://') || job.file.startsWith('https://')) continue;
        const base = path.basename(job.file);
        if (!base.toLowerCase().endsWith('.jxl') || seen.has(base)) continue;
        seen.add(base);
        const fullPath = path.join(config.uploadDir, base);
        const compatPath = path.join(config.uploadDir, thumbFilename(base));
        if (fs.existsSync(fullPath) && !fs.existsSync(compatPath)) {
          await finalizeProfileImage(base, job.kind, config.uploadDir).catch(() => undefined);
        }
      }
    } catch {
      // Best-effort startup backfill
    }
  });
}

export async function uploadRoutes(app: FastifyInstance): Promise<void> {
  // Ensure upload directory exists
  if (!fs.existsSync(config.uploadDir)) {
    fs.mkdirSync(config.uploadDir, { recursive: true });
  }
  scheduleProfileJxlBackfill();

  // GET /api/uploads/:filename - Serve uploaded file
  // Dedicated generous media bucket so avatars, space icons, stickers,
  // thumbnails, and chat attachments never starve the API rate-limit bucket
  // during login boot or fast chat scrolling.
  app.get<{ Params: { filename: string } }>(
    '/api/uploads/:filename',
    {
      config: {
        rateLimit: {
          max: 1500,
          timeWindow: '1 minute',
        },
      },
    },
    async (request, reply) => {
    const { filename } = request.params;

    // Prevent directory traversal
    const safeName = path.basename(filename);
    const filepath = path.join(config.uploadDir, safeName);

    if (!fs.existsSync(filepath)) {
      return sendError(reply, 404, 'file_not_found');
    }

    // Look up private attachment record (matching either the main file or its thumbnail)
    const db = getDb();
    const attachment = db
      .select()
      .from(schema.attachments)
      .where(or(
        eq(schema.attachments.filename, safeName),
        eq(schema.attachments.thumbnailFilename, safeName),
      ))
      .get();

    // Security (HIGH-S1): gate private channel/DM/staged attachments behind
    // VIEW_CHANNEL / isDmMember / signed time-limited access token.
    // Legacy rows in `attachments` with no messageId/dmMessageId that are
    // referenced as public space/profile/soundboard/sticker assets remain public.
    const isGatedPrivateAttachment = Boolean(
      attachment
      && (
        attachment.messageId !== null
        || attachment.dmMessageId !== null
        || !isPublicAssetReference(db, safeName)
      ),
    );
    if (attachment && isGatedPrivateAttachment) {
      const verdict = authorizePrivateAttachment(request, safeName, attachment);
      if (verdict === 'unauthorized') {
        return sendError(reply, 401, 'unauthorized');
      }
      if (verdict === 'forbidden') {
        return sendError(reply, 403, 'forbidden');
      }
    }

    const originalName = (attachment && attachment.filename === safeName) ? attachment.originalName : safeName;
    const extMime = EXT_MIMETYPES[path.extname(safeName).toLowerCase()];
    const mimetype = (
      attachment
      && attachment.filename === safeName
      && attachment.mimetype
      && !(attachment.mimetype === 'application/octet-stream' && extMime === 'image/jxl')
    )
      ? attachment.mimetype
      : (extMime ?? 'application/octet-stream');

    let servePath = filepath;
    let serveMimetype = mimetype;

    if (mimetype === 'image/jxl') {
      reply.header('Vary', 'Accept');
      const accept = String(request.headers.accept ?? '').toLowerCase();
      const query = (request.query ?? {}) as Record<string, unknown>;
      if (
        query.original !== '1'
        && accept.length > 0
        && !accept.includes('image/jxl')
        && (
          accept.includes('image/webp')
          || accept.includes('image/avif')
          || accept.includes('image/apng')
          || accept.includes('image/png')
        )
      ) {
        // Security (MED-9): NEVER invoke ffmpeg on-demand inside a GET handler.
        // Pre-generated `_thumb.webp` companions are created at upload time; if
        // absent, fall back directly to serving the original JXL file.
        const compatPath = path.join(config.uploadDir, thumbFilename(safeName));
        if (fs.existsSync(compatPath)) {
          servePath = compatPath;
          serveMimetype = 'image/webp';
        }
      }
    }

    // Set caching and security headers (private cache for gated attachments)
    reply.header(
      'Cache-Control',
      isGatedPrivateAttachment ? 'private, max-age=3600' : 'public, max-age=31536000, immutable',
    );
    reply.header('Content-Type', serveMimetype);
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'");
    reply.header('X-Frame-Options', 'DENY');

    // For non-media files and SVGs, force download instead of inline rendering
    const isSvg = serveMimetype === 'image/svg+xml';
    if (isSvg || (!serveMimetype.startsWith('image/') && !serveMimetype.startsWith('video/') && !serveMimetype.startsWith('audio/'))) {
      reply.header('Content-Disposition', `attachment; filename="${encodeURIComponent(originalName)}"`);
    }

    // Support Range requests for audio/video seeking
    const stat = fs.statSync(servePath);
    const fileSize = stat.size;
    const rangeHeader = request.headers.range;

    if (rangeHeader) {
      const match = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader.trim());
      if (!match || fileSize === 0) {
        reply.header('Content-Range', `bytes */${fileSize}`);
        return reply.code(416).send();
      }
      const start = Number.parseInt(match[1]!, 10);
      const rawEnd = match[2] ? Number.parseInt(match[2], 10) : fileSize - 1;
      if (!Number.isFinite(start) || !Number.isFinite(rawEnd) || start < 0 || start >= fileSize || rawEnd < start) {
        reply.header('Content-Range', `bytes */${fileSize}`);
        return reply.code(416).send();
      }
      const end = Math.min(rawEnd, fileSize - 1);
      const chunkSize = end - start + 1;

      reply.header('Content-Range', `bytes ${start}-${end}/${fileSize}`);
      reply.header('Accept-Ranges', 'bytes');
      reply.header('Content-Length', chunkSize);
      reply.code(206);

      const stream = fs.createReadStream(servePath, { start, end });
      return reply.send(stream);
    }

    reply.header('Accept-Ranges', 'bytes');
    reply.header('Content-Length', fileSize);
    const stream = fs.createReadStream(servePath);
    return reply.send(stream);
  });
}
