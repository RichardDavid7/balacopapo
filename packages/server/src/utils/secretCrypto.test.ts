import { describe, it, expect } from 'vitest';
import { decryptSecret, encryptSecret } from './secretCrypto.js';

describe('secretCrypto', () => {
  it('encrypts and decrypts secrets using AES-256-GCM enc:v1 format', () => {
    const secret = '0123456789abcdef0123456789abcdef';
    const encrypted = encryptSecret(`  ${secret}  `);
    expect(encrypted).not.toBeNull();
    expect(encrypted).toMatch(/^enc:v1:[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/);
    expect(encrypted).not.toContain(secret);
    expect(decryptSecret(encrypted)).toBe(secret);
  });

  it('produces unique ciphertexts for identical plaintexts (random IV)', () => {
    const first = encryptSecret('same-secret-value-12345');
    const second = encryptSecret('same-secret-value-12345');
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    expect(first).not.toBe(second);
    expect(decryptSecret(first)).toBe('same-secret-value-12345');
    expect(decryptSecret(second)).toBe('same-secret-value-12345');
  });

  it('returns null for null, undefined, or whitespace-only inputs', () => {
    expect(encryptSecret(null)).toBeNull();
    expect(encryptSecret(undefined)).toBeNull();
    expect(encryptSecret('   ')).toBeNull();
    expect(decryptSecret(null)).toBeNull();
    expect(decryptSecret(undefined)).toBeNull();
    expect(decryptSecret('   ')).toBeNull();
  });

  it('returns null on tampered ciphertext, tag, IV, or malformed enc:v1 payloads', () => {
    const encrypted = encryptSecret('abcdef0123456789abcdef0123456789')!;
    const [, , ivHex, tagHex, cipherHex] = encrypted.split(':');

    // Flip last hex character in ciphertext
    const flippedCipher = cipherHex!.slice(0, -1) + (cipherHex!.endsWith('0') ? '1' : '0');
    expect(decryptSecret(`enc:v1:${ivHex}:${tagHex}:${flippedCipher}`)).toBeNull();

    // Flip last hex character in auth tag
    const flippedTag = tagHex!.slice(0, -1) + (tagHex!.endsWith('0') ? '1' : '0');
    expect(decryptSecret(`enc:v1:${ivHex}:${flippedTag}:${cipherHex}`)).toBeNull();

    // Flip last hex character in IV
    const flippedIv = ivHex!.slice(0, -1) + (ivHex!.endsWith('0') ? '1' : '0');
    expect(decryptSecret(`enc:v1:${flippedIv}:${tagHex}:${cipherHex}`)).toBeNull();

    // Malformed enc:v1 variants
    expect(decryptSecret('enc:v1:short:tag:cipher')).toBeNull();
    expect(decryptSecret('enc:v1:onlytwo')).toBeNull();
    expect(decryptSecret(`enc:v1:${ivHex}:${tagHex}:nothex!`)).toBeNull();
  });

  it('trims and returns legacy unprefixed plaintext values', () => {
    expect(decryptSecret('  legacy-plaintext-key  ')).toBe('legacy-plaintext-key');
  });
});
