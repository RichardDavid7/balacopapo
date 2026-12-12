import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import {
  generateThumbnail,
  getOrientedDimensions,
  probeImageDimensions,
} from './thumbnail.js';

/**
 * Create a landscape raw JPEG (2000x1500) with a red band along the left edge
 * (x < 400) and blue elsewhere, tagged with the requested EXIF orientation.
 * - Orientation 6 (90° CW): becomes portrait 1500x2000 with red at the TOP.
 * - Orientation 8 (270° CW): becomes portrait 1500x2000 with red at the BOTTOM.
 * - Orientation 3 (180°): stays landscape 2000x1500 with red at the RIGHT.
 */
async function writeOrientedJpeg(filePath: string, orientation: number): Promise<void> {
  const width = 2000;
  const height = 1500;
  const raw = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 3;
      if (x < 400) {
        raw[offset] = 230;
        raw[offset + 1] = 20;
        raw[offset + 2] = 20;
      } else {
        raw[offset] = 20;
        raw[offset + 1] = 60;
        raw[offset + 2] = 230;
      }
    }
  }

  await sharp(raw, { raw: { width, height, channels: 3 } })
    .withMetadata({ orientation })
    .jpeg({ quality: 90 })
    .toFile(filePath);
}

describe('thumbnail EXIF orientation handling', () => {
  let tmpDir: string;

  beforeEach(() => {
    sharp.cache(false);
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'backspace-thumb-exif-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('swaps width/height in getOrientedDimensions only for orientations 5–8', () => {
    expect(getOrientedDimensions({ width: 4000, height: 3000, orientation: 1 })).toEqual({ width: 4000, height: 3000 });
    expect(getOrientedDimensions({ width: 4000, height: 3000, orientation: 3 })).toEqual({ width: 4000, height: 3000 });
    expect(getOrientedDimensions({ width: 4000, height: 3000, orientation: 6 })).toEqual({ width: 3000, height: 4000 });
    expect(getOrientedDimensions({ width: 4000, height: 3000, orientation: 8 })).toEqual({ width: 3000, height: 4000 });
  });

  it('auto-orients EXIF Orientation 6 (90° CW portrait) thumbnails and returns portrait dimensions', async () => {
    const srcPath = path.join(tmpDir, 'portrait-exif6.jpg');
    await writeOrientedJpeg(srcPath, 6);

    const dims = await probeImageDimensions(srcPath, 'image/jpeg');
    expect(dims).toEqual({ width: 1500, height: 2000 });

    const thumbName = await generateThumbnail(srcPath, 'image/jpeg', tmpDir);
    expect(thumbName).toBe('portrait-exif6_thumb.webp');

    const thumbPath = path.join(tmpDir, thumbName!);
    const thumbBuf = fs.readFileSync(thumbPath);
    const thumbMeta = await sharp(thumbBuf).metadata();
    expect(thumbMeta.width).toBe(1280);
    expect(thumbMeta.height).toBeGreaterThan(thumbMeta.width!);
    expect(thumbMeta.orientation ?? 1).toBe(1);

    // After 90° CW rotation, the left red band must now be at the TOP of the thumbnail.
    const { data, info } = await sharp(thumbBuf).raw().toBuffer({ resolveWithObject: true });
    const topCenter = (Math.floor(info.height * 0.05) * info.width + Math.floor(info.width / 2)) * info.channels;
    const bottomCenter = (Math.floor(info.height * 0.9) * info.width + Math.floor(info.width / 2)) * info.channels;
    expect(data[topCenter]!).toBeGreaterThan(180); // red R
    expect(data[topCenter + 2]!).toBeLessThan(80); // red B
    expect(data[bottomCenter + 2]!).toBeGreaterThan(180); // blue B
    expect(data[bottomCenter]!).toBeLessThan(80); // blue R
  });

  it('auto-orients EXIF Orientation 3 (180°) thumbnails so pixels are upright', async () => {
    const srcPath = path.join(tmpDir, 'upside-down-exif3.jpg');
    await writeOrientedJpeg(srcPath, 3);

    const dims = await probeImageDimensions(srcPath, 'image/jpeg');
    expect(dims).toEqual({ width: 2000, height: 1500 });

    const thumbName = await generateThumbnail(srcPath, 'image/jpeg', tmpDir);
    expect(thumbName).toBe('upside-down-exif3_thumb.webp');

    const thumbPath = path.join(tmpDir, thumbName!);
    const { data, info } = await sharp(fs.readFileSync(thumbPath)).raw().toBuffer({ resolveWithObject: true });
    const midY = Math.floor(info.height / 2);
    const rightPx = (midY * info.width + Math.floor(info.width * 0.92)) * info.channels;
    const leftPx = (midY * info.width + Math.floor(info.width * 0.08)) * info.channels;
    // After 180° rotation, the left red band must now be on the RIGHT.
    expect(data[rightPx]!).toBeGreaterThan(180);
    expect(data[rightPx + 2]!).toBeLessThan(80);
    expect(data[leftPx + 2]!).toBeGreaterThan(180);
    expect(data[leftPx]!).toBeLessThan(80);
  });
});
