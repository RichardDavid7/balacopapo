import { describe, it, expect } from 'vitest';
import {
  PROFILE_IMAGE_ACCEPT,
  detectDirectProfileMedia,
  normalizeProfileUploadFile,
  fileFromProfileBlob,
} from './profileMedia';

function asciiBytes(str: string): number[] {
  return Array.from(str, (ch) => ch.charCodeAt(0));
}

function makePngChunk(type: string, data: number[]): number[] {
  const len = data.length;
  return [
    (len >>> 24) & 0xff,
    (len >>> 16) & 0xff,
    (len >>> 8) & 0xff,
    len & 0xff,
    ...asciiBytes(type),
    ...data,
    0x00, 0x00, 0x00, 0x00, // dummy CRC
  ];
}

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

describe('PROFILE_IMAGE_ACCEPT', () => {
  it('includes standard images plus jxl, avif, gif, webp, and apng', () => {
    expect(PROFILE_IMAGE_ACCEPT).toBe('image/*,.jxl,.avif,.gif,.webp,.apng');
  });
});

describe('detectDirectProfileMedia', () => {
  it('detects naked JPEG XL codestream (0xFF 0x0A) even with empty MIME and generic name', async () => {
    const file = new File([new Uint8Array([0xff, 0x0a, 0x00, 0x01])], 'photo.bin', { type: '' });
    await expect(detectDirectProfileMedia(file)).resolves.toBe('jxl');
  });

  it('detects ISOBMFF JPEG XL container signature', async () => {
    const header = new Uint8Array([
      0x00, 0x00, 0x00, 0x0c, 0x4a, 0x58, 0x4c, 0x20, 0x0d, 0x0a, 0x87, 0x0a, 0x00, 0x00,
    ]);
    const file = new File([header], 'avatar', { type: '' });
    await expect(detectDirectProfileMedia(file)).resolves.toBe('jxl');
  });

  it('detects JPEG XL by MIME type or .jxl extension', async () => {
    const byExt = new File([new Uint8Array([0x00, 0x01])], 'banner.JXL', { type: '' });
    const byMime = new File([new Uint8Array([0x00, 0x01])], 'banner', { type: 'image/jxl' });
    await expect(detectDirectProfileMedia(byExt)).resolves.toBe('jxl');
    await expect(detectDirectProfileMedia(byMime)).resolves.toBe('jxl');
  });

  it('detects GIF89a and GIF87a by magic bytes or metadata', async () => {
    const gif89a = new File([new Uint8Array([...asciiBytes('GIF89a'), 0x01, 0x00])], 'anim.bin', { type: '' });
    const gif87a = new File([new Uint8Array([...asciiBytes('GIF87a'), 0x01, 0x00])], 'old.bin', { type: '' });
    const gifByExt = new File([new Uint8Array([0x00])], 'dance.gif', { type: '' });
    await expect(detectDirectProfileMedia(gif89a)).resolves.toBe('animated');
    await expect(detectDirectProfileMedia(gif87a)).resolves.toBe('animated');
    await expect(detectDirectProfileMedia(gifByExt)).resolves.toBe('animated');
  });

  it('detects animated WebP via VP8X animation flag (bit 0x02 at byte 20)', async () => {
    const bytes = new Uint8Array([
      ...asciiBytes('RIFF'),
      0x20, 0x00, 0x00, 0x00,
      ...asciiBytes('WEBP'),
      ...asciiBytes('VP8X'),
      0x0a, 0x00, 0x00, 0x00,
      0x02, // animation flag set
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    ]);
    const file = new File([bytes], 'sticker.webp', { type: 'image/webp' });
    await expect(detectDirectProfileMedia(file)).resolves.toBe('animated');
  });

  it('detects animated WebP via ANIM chunk signature', async () => {
    const bytes = new Uint8Array([
      ...asciiBytes('RIFF'),
      0x24, 0x00, 0x00, 0x00,
      ...asciiBytes('WEBP'),
      ...asciiBytes('VP8X'),
      0x0a, 0x00, 0x00, 0x00,
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
      ...asciiBytes('ANIM'),
      0x06, 0x00, 0x00, 0x00,
    ]);
    const file = new File([bytes], 'loop.webp', { type: 'image/webp' });
    await expect(detectDirectProfileMedia(file)).resolves.toBe('animated');
  });

  it('returns false for static WebP (VP8X without animation bit or plain VP8)', async () => {
    const staticVp8x = new Uint8Array([
      ...asciiBytes('RIFF'),
      0x20, 0x00, 0x00, 0x00,
      ...asciiBytes('WEBP'),
      ...asciiBytes('VP8X'),
      0x0a, 0x00, 0x00, 0x00,
      0x10, // alpha bit only, animation bit clear
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    ]);
    const staticVp8 = new Uint8Array([
      ...asciiBytes('RIFF'),
      0x14, 0x00, 0x00, 0x00,
      ...asciiBytes('WEBP'),
      ...asciiBytes('VP8 '),
      0x08, 0x00, 0x00, 0x00,
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    ]);
    await expect(detectDirectProfileMedia(new File([staticVp8x], 'still.webp', { type: 'image/webp' }))).resolves.toBe(false);
    await expect(detectDirectProfileMedia(new File([staticVp8], 'still2.webp', { type: 'image/webp' }))).resolves.toBe(false);
  });

  it('detects APNG with acTL chunk before IDAT', async () => {
    const bytes = new Uint8Array([
      ...PNG_SIG,
      ...makePngChunk('IHDR', new Array<number>(13).fill(0)),
      ...makePngChunk('acTL', [0, 0, 0, 2, 0, 0, 0, 0]),
      ...makePngChunk('IDAT', [0x78, 0x9c]),
      ...makePngChunk('IEND', []),
    ]);
    const file = new File([bytes], 'animated.png', { type: 'image/png' });
    await expect(detectDirectProfileMedia(file)).resolves.toBe('animated');
  });

  it('detects APNG by .apng extension or image/apng MIME', async () => {
    const byExt = new File([new Uint8Array([0x00])], 'wave.apng', { type: '' });
    const byMime = new File([new Uint8Array([0x00])], 'wave.png', { type: 'image/apng' });
    await expect(detectDirectProfileMedia(byExt)).resolves.toBe('animated');
    await expect(detectDirectProfileMedia(byMime)).resolves.toBe('animated');
  });

  it('returns false for static PNG (including when acTL appears only inside metadata or after IDAT)', async () => {
    const staticPng = new Uint8Array([
      ...PNG_SIG,
      ...makePngChunk('IHDR', new Array<number>(13).fill(0)),
      ...makePngChunk('tEXt', asciiBytes('comment:acTL')),
      ...makePngChunk('IDAT', [0x78, 0x9c, ...asciiBytes('acTL')]),
      ...makePngChunk('IEND', []),
    ]);
    const file = new File([staticPng], 'portrait.png', { type: 'image/png' });
    await expect(detectDirectProfileMedia(file)).resolves.toBe(false);
  });

  it('returns false for static JPEG and AVIF', async () => {
    const jpeg = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])], 'photo.jpg', { type: 'image/jpeg' });
    const avif = new File([new Uint8Array([0x00, 0x00, 0x00, 0x1c, ...asciiBytes('ftypavif')])], 'photo.avif', { type: 'image/avif' });
    await expect(detectDirectProfileMedia(jpeg)).resolves.toBe(false);
    await expect(detectDirectProfileMedia(avif)).resolves.toBe(false);
  });

  it('falls back to metadata when file.slice fails', async () => {
    const fakeFile = {
      name: 'fallback.jxl',
      type: '',
      slice: () => {
        throw new Error('slice unavailable');
      },
    } as unknown as File;
    await expect(detectDirectProfileMedia(fakeFile)).resolves.toBe('jxl');
  });
});

describe('normalizeProfileUploadFile', () => {
  it('assigns image/jxl MIME type to empty-MIME .jxl files while keeping filename', () => {
    const raw = new File([new Uint8Array([0xff, 0x0a])], 'portrait.jxl', { type: '' });
    const normalized = normalizeProfileUploadFile(raw, 'jxl');
    expect(normalized).not.toBe(raw);
    expect(normalized.name).toBe('portrait.jxl');
    expect(normalized.type).toBe('image/jxl');
  });

  it('appends .jxl extension when JXL file lacks one', () => {
    const raw = new File([new Uint8Array([0xff, 0x0a])], 'portrait', { type: 'application/octet-stream' });
    const normalized = normalizeProfileUploadFile(raw, 'jxl');
    expect(normalized.name).toBe('portrait.jxl');
    expect(normalized.type).toBe('image/jxl');
  });

  it('returns original JXL file when MIME is already image/jxl', () => {
    const raw = new File([new Uint8Array([0xff, 0x0a])], 'portrait.jxl', { type: 'image/jxl' });
    expect(normalizeProfileUploadFile(raw, 'jxl')).toBe(raw);
  });

  it('infers MIME type for animated files when file.type is missing', () => {
    const gif = normalizeProfileUploadFile(new File(['gif'], 'party.gif', { type: '' }), 'animated');
    const webp = normalizeProfileUploadFile(new File(['webp'], 'party.webp', { type: '' }), 'animated');
    const apng = normalizeProfileUploadFile(new File(['apng'], 'party.apng', { type: '' }), 'animated');
    const png = normalizeProfileUploadFile(new File(['png'], 'party.png', { type: '' }), 'animated');
    expect(gif.type).toBe('image/gif');
    expect(webp.type).toBe('image/webp');
    expect(apng.type).toBe('image/png');
    expect(png.type).toBe('image/png');
  });

  it('keeps animated file unchanged when it already has an image/* MIME type', () => {
    const raw = new File(['gif'], 'party.gif', { type: 'image/gif' });
    expect(normalizeProfileUploadFile(raw, 'animated')).toBe(raw);
  });
});

describe('fileFromProfileBlob', () => {
  it('returns a File unchanged when it already has an extension', () => {
    const gifFile = new File(['gif'], 'dance.gif', { type: 'image/gif' });
    const jxlFile = new File(['jxl'], 'hd.jxl', { type: 'image/jxl' });
    const webpFile = new File(['webp'], 'anim.webp', { type: 'image/webp' });
    expect(fileFromProfileBlob(gifFile, 'avatar')).toBe(gifFile);
    expect(fileFromProfileBlob(jxlFile, 'banner')).toBe(jxlFile);
    expect(fileFromProfileBlob(webpFile, 'dm-icon')).toBe(webpFile);
  });

  it('derives extension from Blob MIME type and defaults unknown/empty MIME to webp', () => {
    expect(fileFromProfileBlob(new Blob(['a'], { type: 'image/gif' }), 'avatar').name).toBe('avatar.gif');
    expect(fileFromProfileBlob(new Blob(['a'], { type: 'image/jxl' }), 'banner').name).toBe('banner.jxl');
    expect(fileFromProfileBlob(new Blob(['a'], { type: 'image/png' }), 'icon').name).toBe('icon.png');
    expect(fileFromProfileBlob(new Blob(['a'], { type: 'image/jpeg' }), 'avatar').name).toBe('avatar.jpg');
    expect(fileFromProfileBlob(new Blob(['a'], { type: 'image/avif' }), 'avatar').name).toBe('avatar.avif');

    const fallback = fileFromProfileBlob(new Blob(['a']), 'dm-icon');
    expect(fallback.name).toBe('dm-icon.webp');
    expect(fallback.type).toBe('image/webp');
  });

  it('wraps a File without extension using derived extension', () => {
    const nameless = new File(['a'], 'blob', { type: 'image/png' });
    const result = fileFromProfileBlob(nameless, 'avatar');
    expect(result.name).toBe('avatar.png');
    expect(result.type).toBe('image/png');
  });
});
