import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import {
  PROFILE_LIMITS,
  finalizeProfileImage,
  resizeProfileImage,
  thumbFilename,
} from './thumbnail.js';

async function createTwoFrameGif(width: number, height: number): Promise<Buffer> {
  const frameBytes = width * height * 4;
  const stacked = Buffer.alloc(frameBytes * 2, 255);
  stacked.fill(0, frameBytes);
  return sharp(stacked, {
    raw: { width, height: height * 2, channels: 4, pageHeight: height },
  })
    .gif({ delay: [100, 150], loop: 0 })
    .toBuffer();
}

describe('profileImage (HD limits, animated preservation & JXL finalization)', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'backspace-profile-img-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('exports HD PROFILE_LIMITS (1024 for avatar/icon, 1920 for banner)', () => {
    expect(PROFILE_LIMITS).toEqual({
      avatar: 1024,
      icon: 1024,
      banner: 1920,
    });
  });

  it('preserves all animation frames and center-crops non-square animated avatars without upscaling', async () => {
    const gifPath = path.join(tmpDir, 'animated-wide.gif');
    fs.writeFileSync(gifPath, await createTwoFrameGif(120, 80));

    await resizeProfileImage(gifPath, 'avatar');

    const meta = await sharp(fs.readFileSync(gifPath), { animated: true }).metadata();
    expect(meta.pages).toBe(2);
    expect(meta.width).toBe(80);
    expect(meta.pageHeight).toBe(80);
  });

  it('keeps square animated GIFs within limits untouched with all frames intact', async () => {
    const gifPath = path.join(tmpDir, 'animated-square.gif');
    fs.writeFileSync(gifPath, await createTwoFrameGif(64, 64));

    await resizeProfileImage(gifPath, 'icon');

    const meta = await sharp(fs.readFileSync(gifPath), { animated: true }).metadata();
    expect(meta.pages).toBe(2);
    expect(meta.width).toBe(64);
    expect(meta.pageHeight).toBe(64);
  });

  it('resizes oversized static avatars to 1024px and banners to 1920px while keeping sub-limit images intact', async () => {
    const avatarPath = path.join(tmpDir, 'big-avatar.png');
    await sharp({ create: { width: 1600, height: 1600, channels: 4, background: { r: 60, g: 120, b: 220, alpha: 1 } } })
      .png()
      .toFile(avatarPath);

    await resizeProfileImage(avatarPath, 'avatar');
    const avatarMeta = await sharp(fs.readFileSync(avatarPath)).metadata();
    expect(avatarMeta.width).toBe(1024);
    expect(avatarMeta.height).toBe(1024);

    const smallAvatarPath = path.join(tmpDir, 'hd-avatar.png');
    await sharp({ create: { width: 800, height: 800, channels: 4, background: { r: 20, g: 180, b: 120, alpha: 1 } } })
      .png()
      .toFile(smallAvatarPath);

    await resizeProfileImage(smallAvatarPath, 'avatar');
    const smallMeta = await sharp(fs.readFileSync(smallAvatarPath)).metadata();
    expect(smallMeta.width).toBe(800);
    expect(smallMeta.height).toBe(800);

    const bannerPath = path.join(tmpDir, 'big-banner.png');
    await sharp({ create: { width: 2560, height: 1024, channels: 4, background: { r: 10, g: 40, b: 90, alpha: 1 } } })
      .png()
      .toFile(bannerPath);

    await resizeProfileImage(bannerPath, 'banner');
    const bannerMeta = await sharp(fs.readFileSync(bannerPath)).metadata();
    expect(bannerMeta.width).toBe(1920);
    expect(bannerMeta.height).toBeLessThanOrEqual(768);
  });

  it('returns filename unchanged immediately when the source file is missing on disk', async () => {
    const result = await finalizeProfileImage('db-only-fixture.png', 'icon', tmpDir);
    expect(result).toBe('db-only-fixture.png');
  });

  it('preserves 2-frame animated GIF through finalizeProfileImage', async () => {
    const filename = 'party.gif';
    fs.writeFileSync(path.join(tmpDir, filename), await createTwoFrameGif(96, 64));

    const finalName = await finalizeProfileImage(filename, 'avatar', tmpDir);

    if (finalName.endsWith('.jxl')) {
      expect(fs.existsSync(path.join(tmpDir, finalName))).toBe(true);
      const companionPath = path.join(tmpDir, thumbFilename(finalName));
      expect(fs.existsSync(companionPath)).toBe(true);
      const companionMeta = await sharp(fs.readFileSync(companionPath), { animated: true }).metadata();
      expect(companionMeta.pages).toBe(2);
      expect(companionMeta.width).toBe(64);
      expect(companionMeta.pageHeight).toBe(64);
    } else {
      expect(finalName).toBe(filename);
      const meta = await sharp(fs.readFileSync(path.join(tmpDir, finalName)), { animated: true }).metadata();
      expect(meta.pages).toBe(2);
      expect(meta.width).toBe(64);
      expect(meta.pageHeight).toBe(64);
    }
  });

  it('finalizes static high-res avatars to <=1024px (either JXL+WebP companion or HD PNG)', async () => {
    const filename = 'portrait.png';
    await sharp({ create: { width: 1500, height: 1500, channels: 4, background: { r: 200, g: 80, b: 90, alpha: 1 } } })
      .png()
      .toFile(path.join(tmpDir, filename));

    const finalName = await finalizeProfileImage(filename, 'avatar', tmpDir);

    if (finalName.endsWith('.jxl')) {
      expect(fs.existsSync(path.join(tmpDir, finalName))).toBe(true);
      const companionPath = path.join(tmpDir, thumbFilename(finalName));
      expect(fs.existsSync(companionPath)).toBe(true);
      const companionMeta = await sharp(fs.readFileSync(companionPath)).metadata();
      expect(companionMeta.width).toBe(1024);
      expect(companionMeta.height).toBe(1024);
    } else {
      expect(finalName).toBe(filename);
      const meta = await sharp(fs.readFileSync(path.join(tmpDir, finalName))).metadata();
      expect(meta.width).toBe(1024);
      expect(meta.height).toBe(1024);
    }
  });
});
