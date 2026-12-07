import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { config } from '../config.js';

const ENC_PREFIX = 'enc:v1:';
const HKDF_SALT = 'backspace-user-secrets-v1';
const HKDF_INFO = 'lastfm-credentials';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const HEX_RE = /^[0-9a-fA-F]+$/;

function deriveKey(): Buffer {
  return Buffer.from(hkdfSync('sha256', config.jwtSecret, HKDF_SALT, HKDF_INFO, 32));
}

export function encryptSecret(plaintext: string | null | undefined): string | null {
  if (typeof plaintext !== 'string') return null;
  const trimmed = plaintext.trim();
  if (!trimmed) return null;

  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', deriveKey(), iv);
  const encrypted = Buffer.concat([cipher.update(trimmed, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENC_PREFIX}${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(stored: string | null | undefined): string | null {
  if (typeof stored !== 'string') return null;
  const trimmed = stored.trim();
  if (!trimmed) return null;

  if (!trimmed.startsWith(ENC_PREFIX)) {
    return trimmed;
  }

  const rest = trimmed.slice(ENC_PREFIX.length);
  const parts = rest.split(':');
  if (parts.length !== 3) return null;

  const [ivHex, tagHex, cipherHex] = parts;
  if (
    !ivHex ||
    !tagHex ||
    !cipherHex ||
    ivHex.length !== IV_BYTES * 2 ||
    tagHex.length !== TAG_BYTES * 2 ||
    cipherHex.length % 2 !== 0 ||
    !HEX_RE.test(ivHex) ||
    !HEX_RE.test(tagHex) ||
    !HEX_RE.test(cipherHex)
  ) {
    return null;
  }

  try {
    const decipher = createDecipheriv('aes-256-gcm', deriveKey(), Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(cipherHex, 'hex')),
      decipher.final(),
    ]).toString('utf8').trim();
    return decrypted || null;
  } catch {
    return null;
  }
}
