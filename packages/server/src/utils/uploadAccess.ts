import crypto from 'node:crypto';
import path from 'node:path';
import { config } from '../config.js';

const DEFAULT_UPLOAD_ACCESS_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

function signingSecret(): string {
  return config.jwtSecret || 'backspace-dev-upload-fallback';
}

function computeSignature(safeName: string, expMs: number): string {
  return crypto
    .createHmac('sha256', signingSecret())
    .update(`upload-access:v1:${safeName}:${expMs}`)
    .digest('hex');
}

/**
 * Generates query parameters (`exp=...&sig=...`) granting time-limited read access
 * to a single private attachment filename on `GET /api/uploads/:filename`.
 */
export function signUploadAccessQuery(filename: string, ttlMs = DEFAULT_UPLOAD_ACCESS_TTL_MS): string {
  const safeName = path.basename(filename);
  // Quantize expiry to 5-minute buckets so consecutive reads return identical URLs
  // (cache-friendly and deterministic across forward/backward pagination).
  const bucketMs = 5 * 60 * 1000;
  const exp = Math.ceil((Date.now() + ttlMs) / bucketMs) * bucketMs;
  const sig = computeSignature(safeName, exp);
  return `exp=${exp}&sig=${sig}`;
}

/**
 * Builds a signed `/api/uploads/<filename>?exp=...&sig=...` path for an attachment.
 */
export function signedUploadPath(filename: string, ttlMs = DEFAULT_UPLOAD_ACCESS_TTL_MS): string {
  const safeName = path.basename(filename);
  return `/api/uploads/${encodeURIComponent(safeName)}?${signUploadAccessQuery(safeName, ttlMs)}`;
}

/**
 * Verifies a signed upload access query pair (`exp`, `sig`) for a single filename.
 */
export function verifyUploadAccessQuery(
  filename: string,
  rawExp: unknown,
  rawSig: unknown,
): boolean {
  if (typeof rawSig !== 'string' || !/^[0-9a-f]{64}$/i.test(rawSig)) return false;
  const expNum = typeof rawExp === 'number'
    ? rawExp
    : typeof rawExp === 'string' && /^\d{10,16}$/.test(rawExp)
      ? Number.parseInt(rawExp, 10)
      : Number.NaN;
  if (!Number.isFinite(expNum) || expNum <= Date.now()) return false;

  const safeName = path.basename(filename);
  const expected = computeSignature(safeName, expNum);
  const expectedBuf = Buffer.from(expected, 'hex');
  const actualBuf = Buffer.from(rawSig.toLowerCase(), 'hex');
  if (expectedBuf.length !== actualBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

/**
 * Enriches a serialized attachment object with time-limited signed `url` and
 * `thumbnailUrl` fields so browsers/mobile clients can render private attachments
 * inline (`<img>`, `<video>`, `<audio>`) while `GET /api/uploads/:filename` stays
 * closed to unauthenticated / unauthorized callers (HIGH-S1).
 */
export function withSignedAttachmentUrls<T extends { filename: string; thumbnailFilename?: string | null }>(
  attachment: T,
): T & { url: string; thumbnailUrl: string | null } {
  return {
    ...attachment,
    url: signedUploadPath(attachment.filename),
    thumbnailUrl: attachment.thumbnailFilename ? signedUploadPath(attachment.thumbnailFilename) : null,
  };
}
