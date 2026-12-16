import type { FastifyInstance } from 'fastify';
import { config } from '../config.js';
import { sendError } from '../utils/httpErrors.js';
import { getDb, schema } from '../db/index.js';
import { thumbFilename, finalizeProfileImage } from '../utils/thumbnail.js';
import { eq } from 'drizzle-orm';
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

export async function uploadRoutes(app: FastifyInstance): Promise<void> {
  // Ensure upload directory exists
  if (!fs.existsSync(config.uploadDir)) {
    fs.mkdirSync(config.uploadDir, { recursive: true });
  }

  // GET /api/uploads/:filename - Serve uploaded file
  app.get<{ Params: { filename: string } }>('/api/uploads/:filename', async (request, reply) => {
    const { filename } = request.params;

    // Prevent directory traversal
    const safeName = path.basename(filename);
    const filepath = path.join(config.uploadDir, safeName);

    if (!fs.existsSync(filepath)) {
      return sendError(reply, 404, 'file_not_found');
    }

    // Get mimetype from DB, falling back to extension-based lookup for thumbnails/orphans
    const db = getDb();
    const attachment = db.select().from(schema.attachments).where(eq(schema.attachments.filename, safeName)).get();
    const originalName = attachment?.originalName ?? safeName;
    const extMime = EXT_MIMETYPES[path.extname(safeName).toLowerCase()];
    const mimetype = (
      attachment?.mimetype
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
        const compatPath = path.join(config.uploadDir, thumbFilename(safeName));
        if (!fs.existsSync(compatPath)) {
          await finalizeProfileImage(safeName, 'banner', config.uploadDir).catch(() => { /* non-fatal */ });
        }
        if (fs.existsSync(compatPath)) {
          servePath = compatPath;
          serveMimetype = 'image/webp';
        }
      }
    }

    // Set caching and security headers
    reply.header('Cache-Control', 'public, max-age=31536000, immutable');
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
