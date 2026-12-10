import { describe, expect, it } from 'vitest';
import { sanitizeImageSrc } from './safeUrl';

describe('sanitizeImageSrc', () => {
  it('accepts valid https and http URLs', () => {
    expect(sanitizeImageSrc('https://cdn.example.com/avatar.webp?v=2')).toBe(
      'https://cdn.example.com/avatar.webp?v=2',
    );
    expect(sanitizeImageSrc('http://localhost:3000/api/uploads/a.png')).toBe(
      'http://localhost:3000/api/uploads/a.png',
    );
  });

  it('accepts valid blob URLs by default and blocks them when allowBlob is false', () => {
    expect(sanitizeImageSrc('blob:http://localhost:5173/550e8400-e29b-41d4-a716-446655440000')).toBe(
      'blob:http://localhost:5173/550e8400-e29b-41d4-a716-446655440000',
    );
    expect(sanitizeImageSrc('blob:local-preview')).toBe('blob:local-preview');
    expect(sanitizeImageSrc('blob:local-preview', { allowBlob: false })).toBeUndefined();
  });

  it('accepts single-slash root-relative paths and rejects protocol-relative or traversal paths', () => {
    expect(sanitizeImageSrc('/api/uploads/foo.webp')).toBe('/api/uploads/foo.webp');
    expect(sanitizeImageSrc('/api/federation/media?u=abc')).toBe('/api/federation/media?u=abc');
    expect(sanitizeImageSrc('//evil.example/a.png')).toBeUndefined();
    expect(sanitizeImageSrc('/\\evil.example/a.png')).toBeUndefined();
    expect(sanitizeImageSrc('/api/uploads/../../etc/passwd')).toBeUndefined();
  });

  it('resolves safe bare upload filenames to /api/uploads/<encoded>', () => {
    expect(sanitizeImageSrc('avatar_123.jxl')).toBe('/api/uploads/avatar_123.jxl');
    expect(sanitizeImageSrc('1700000-uuid.gif')).toBe('/api/uploads/1700000-uuid.gif');
    expect(sanitizeImageSrc('../../etc/passwd')).toBeUndefined();
    expect(sanitizeImageSrc('.')).toBeUndefined();
    expect(sanitizeImageSrc('..')).toBeUndefined();
  });

  it('accepts strictly allowlisted raster base64 data URLs and rejects SVG/HTML/script vectors', () => {
    const validPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    expect(sanitizeImageSrc(validPng)).toBe(validPng);
    expect(sanitizeImageSrc('data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=')).toBe(
      'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
    );

    expect(sanitizeImageSrc('data:image/svg+xml,<svg onload=alert(1)>')).toBeUndefined();
    expect(sanitizeImageSrc('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=')).toBeUndefined();
    expect(sanitizeImageSrc('data:text/html,<script>alert(1)</script>')).toBeUndefined();
    expect(sanitizeImageSrc('data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==')).toBeUndefined();
  });

  it('rejects dangerous schemes, empty inputs, and control characters', () => {
    expect(sanitizeImageSrc(null)).toBeUndefined();
    expect(sanitizeImageSrc(undefined)).toBeUndefined();
    expect(sanitizeImageSrc('')).toBeUndefined();
    expect(sanitizeImageSrc('   ')).toBeUndefined();
    expect(sanitizeImageSrc('javascript:alert(1)')).toBeUndefined();
    expect(sanitizeImageSrc('JAVASCRIPT:alert(1)')).toBeUndefined();
    expect(sanitizeImageSrc('vbscript:msgbox(1)')).toBeUndefined();
    expect(sanitizeImageSrc('http:not-a-valid-url')).toBeUndefined();
    expect(sanitizeImageSrc('https://example.com/a\n.png')).toBeUndefined();
    expect(sanitizeImageSrc('avatar\x00.png')).toBeUndefined();
  });

  it('escapes HTML meta-characters in accepted URLs so raw <, >, ", \', and ` are never emitted', () => {
    const out = sanitizeImageSrc("https://cdn.example.com/img.png?q='\"<>`");
    expect(out).toBeDefined();
    expect(out).not.toMatch(/[<>"'`]/);
    const rel = sanitizeImageSrc("/api/federation/media?u='a'&x=`b`");
    expect(rel).toBeDefined();
    expect(rel).not.toMatch(/[<>"'`]/);
  });
});
