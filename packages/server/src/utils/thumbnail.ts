import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { execFile as execFileCb } from 'child_process';
import { promisify } from 'util';
import { parseJxlDimensions } from './jxlHeader.js';

const execFile = promisify(execFileCb);
const FFMPEG_TIMEOUT = 10_000; // 10 seconds
const JXL_FFMPEG_TIMEOUT = 15_000;
const JXL_HEAD_READ_BYTES = 4096;
const SHARP_LIMIT_INPUT_PIXELS = 50_000_000; // 50 MP cap against decompression bombs
const SHARP_MAX_ANIMATED_PAGES = 150; // Cap animated frames decoded by sharp (MED-9)

let ffmpegAvailable: boolean | null = null;

export interface FfmpegCodecs {
  hasLibJxl: boolean;
  hasLibJxlAnim: boolean;
  hasLibWebpAnim: boolean;
}

let ffmpegCodecsCache: FfmpegCodecs | null = null;

export const PROFILE_LIMITS = { avatar: 1024, icon: 1024, banner: 1920 } as const;

/**
 * Resolve display dimensions accounting for EXIF Orientation tags 5–8, which swap
 * width and height (90° / 270° rotations and transposed/transverse mirrors).
 */
export function getOrientedDimensions(
  metadata: { width?: number; height?: number; pageHeight?: number; orientation?: number },
): { width: number; height: number } | null {
  const rawW = metadata.width;
  const rawH = metadata.pageHeight ?? metadata.height;
  if (!rawW || !rawH) return null;
  const swapsAxes = typeof metadata.orientation === 'number'
    && metadata.orientation >= 5
    && metadata.orientation <= 8;
  return swapsAxes ? { width: rawH, height: rawW } : { width: rawW, height: rawH };
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Detect whether a PNG file is an animated PNG (contains an `acTL` chunk before `IDAT`). */
async function isAnimatedPngFile(filepath: string): Promise<boolean> {
  try {
    const head = await readHeadBytes(filepath, 65_536);
    if (head.length < 24 || !head.subarray(0, 8).equals(PNG_SIGNATURE)) return false;
    let offset = 8;
    while (offset + 12 <= head.length) {
      const length = head.readUInt32BE(offset);
      const chunkType = head.subarray(offset + 4, offset + 8).toString('ascii');
      if (chunkType === 'acTL') return true;
      if (chunkType === 'IDAT' || chunkType === 'IEND') return false;
      const nextOffset = offset + 12 + length;
      if (nextOffset <= offset || nextOffset > head.length) break;
      offset = nextOffset;
    }
  } catch {
    // Non-fatal
  }
  return false;
}

/**
 * Probe available ffmpeg image/animation encoders once and cache the result.
 * Never throws.
 */
export async function checkFfmpegCodecs(): Promise<FfmpegCodecs> {
  if (ffmpegCodecsCache !== null) return ffmpegCodecsCache;
  const fallback: FfmpegCodecs = {
    hasLibJxl: false,
    hasLibJxlAnim: false,
    hasLibWebpAnim: false,
  };
  if (!(await checkFfmpeg())) {
    ffmpegCodecsCache = fallback;
    return fallback;
  }
  try {
    const { stdout } = await execFile('ffmpeg', ['-hide_banner', '-encoders'], { timeout: 5000 });
    ffmpegCodecsCache = {
      hasLibJxl: /\blibjxl\b/.test(stdout),
      hasLibJxlAnim: /\blibjxl_anim\b/.test(stdout),
      hasLibWebpAnim: /\blibwebp_anim\b/.test(stdout),
    };
  } catch {
    ffmpegCodecsCache = fallback;
  }
  return ffmpegCodecsCache;
}

/**
 * Resize a profile image (avatar, icon, or banner) to the target max dimension.
 * Preserves animated GIF/WebP frames (center-cropping non-square animated avatars/icons
 * without upscaling). No-op if the image is already within limits.
 * Writes to a temp file then atomically renames to avoid corruption.
 */
export async function resizeProfileImage(
  filepath: string,
  type: 'avatar' | 'icon' | 'banner',
): Promise<void> {
  const maxDim = PROFILE_LIMITS[type];
  const parsed = path.parse(filepath);
  const tmpPath = path.join(parsed.dir, `${parsed.name}.tmp${parsed.ext}`);

  try {
    const inputBuf = await fs.promises.readFile(filepath);
    const metadata = await sharp(inputBuf, { animated: true, limitInputPixels: SHARP_LIMIT_INPUT_PIXELS }).metadata();
    const width = metadata.width;
    const frameHeight = metadata.pageHeight ?? metadata.height;
    if (!width || !frameHeight) return;

    const pages = metadata.pages ?? 1;
    const boundedPages = Math.min(pages, SHARP_MAX_ANIMATED_PAGES);

    if (pages > 1) {
      let pipeline;
      if (type === 'avatar' || type === 'icon') {
        if (width <= maxDim && frameHeight <= maxDim && width === frameHeight && pages <= SHARP_MAX_ANIMATED_PAGES) return;
        const target = Math.min(maxDim, Math.min(width, frameHeight));
        pipeline = sharp(inputBuf, { animated: true, pages: boundedPages, limitInputPixels: SHARP_LIMIT_INPUT_PIXELS }).resize({
          width: target,
          height: target,
          fit: 'cover',
          withoutEnlargement: true,
        });
      } else {
        if (width <= maxDim && pages <= SHARP_MAX_ANIMATED_PAGES) return;
        pipeline = sharp(inputBuf, { animated: true, pages: boundedPages, limitInputPixels: SHARP_LIMIT_INPUT_PIXELS }).resize({
          width: maxDim,
          withoutEnlargement: true,
        });
      }

      if (metadata.format === 'gif') {
        await pipeline.gif().toFile(tmpPath);
      } else if (metadata.format === 'webp') {
        await pipeline.webp({ quality: 92, effort: 4, loop: 0 }).toFile(tmpPath);
      } else {
        await pipeline.toFile(tmpPath);
      }
      fs.renameSync(tmpPath, filepath);
      return;
    }

    const oriented = getOrientedDimensions(metadata) ?? { width, height: frameHeight };
    const hasExifRotation = typeof metadata.orientation === 'number' && metadata.orientation > 1;
    const needsResize = type === 'banner'
      ? oriented.width > maxDim
      : (oriented.width > maxDim || oriented.height > maxDim);
    if (!needsResize && !hasExifRotation) return;

    const staticPipeline = type === 'banner'
      ? sharp(inputBuf, { limitInputPixels: SHARP_LIMIT_INPUT_PIXELS }).rotate().resize({ width: maxDim, withoutEnlargement: true })
      : sharp(inputBuf, { limitInputPixels: SHARP_LIMIT_INPUT_PIXELS }).rotate().resize({
        width: maxDim,
        height: maxDim,
        fit: 'inside',
        withoutEnlargement: true,
      });

    if (metadata.format === 'webp') {
      await staticPipeline.webp({ quality: 93, effort: 5, smartSubsample: true }).toFile(tmpPath);
    } else if (metadata.format === 'jpeg') {
      await staticPipeline.jpeg({ quality: 93, mozjpeg: true }).toFile(tmpPath);
    } else if (metadata.format === 'png') {
      await staticPipeline.png().toFile(tmpPath);
    } else {
      await staticPipeline.toFile(tmpPath);
    }
    fs.renameSync(tmpPath, filepath);
  } catch (err) {
    // Non-fatal — the original file is still intact
    console.error('Profile image resize failed (non-fatal) for %s:', path.basename(filepath), err);
    // Clean up temp file if it was partially written
    try { fs.unlinkSync(tmpPath); } catch { /* ignore */ }
  }
}

/**
 * Finalize a local profile image (avatar, icon, or banner):
 * - Resizes to HD profile limits (`1024` avatar/icon, `1920` banner) while preserving animations.
 * - For `.jxl` uploads, ensures a compatible `_thumb.webp` companion (animated when possible)
 *   exists for HTTP `Vary: Accept` negotiation on stock Electron/Chromium.
 * - For static or animated non-JXL uploads, converts to `.jxl` + `_thumb.webp` companion when
 *   `ffmpeg` provides `libjxl` / `libjxl_anim`, falling back cleanly to the original file otherwise.
 * - Returns `filename` unchanged immediately when the file is absent on disk (non-fatal / DB-only tests).
 */
export async function finalizeProfileImage(
  filename: string,
  type: 'avatar' | 'icon' | 'banner',
  uploadDir: string,
): Promise<string> {
  const safeName = path.basename(filename);
  const srcPath = path.join(uploadDir, safeName);
  if (!fs.existsSync(srcPath)) {
    return filename;
  }

  const maxDim = PROFILE_LIMITS[type];
  const parsed = path.parse(safeName);
  const ext = parsed.ext.toLowerCase();
  const jxlName = `${parsed.name}.jxl`;
  const jxlPath = path.join(uploadDir, jxlName);
  const compatThumbPath = path.join(uploadDir, thumbFilename(jxlName));

  // Branch A: Direct JPEG XL upload (static or animated)
  if (ext === '.jxl') {
    if (await checkFfmpeg()) {
      const codecs = await checkFfmpegCodecs();
      const tmpCompatPath = `${compatThumbPath}.tmp.webp`;
      let compatReady = false;

      if (codecs.hasLibWebpAnim) {
        const vf = type === 'banner'
          ? `scale='min(${maxDim},iw)':-2`
          : `crop='min(iw,ih)':'min(iw,ih)',scale='min(${maxDim},iw)':-2`;
        try {
          await execFile('ffmpeg', [
            '-v', 'error',
            '-y',
            '-i', jxlPath,
            '-vf', vf,
            '-loop', '0',
            '-c:v', 'libwebp_anim',
            '-lossless', '0',
            '-compression_level', '5',
            '-q:v', '92',
            tmpCompatPath,
          ], { timeout: JXL_FFMPEG_TIMEOUT });
          if (fs.existsSync(tmpCompatPath) && fs.statSync(tmpCompatPath).size > 0) {
            fs.renameSync(tmpCompatPath, compatThumbPath);
            compatReady = true;
          }
        } catch {
          try { fs.unlinkSync(tmpCompatPath); } catch { /* ignore */ }
        }
      }

      if (!compatReady) {
        try {
          const { stdout } = await execFile('ffmpeg', [
            '-v', 'error',
            '-i', jxlPath,
            '-frames:v', '1',
            '-f', 'image2pipe',
            '-vcodec', 'png',
            '-',
          ], { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024, timeout: JXL_FFMPEG_TIMEOUT });
          const pngBuf = stdout as unknown as Buffer;
          if (pngBuf && pngBuf.length > 0) {
            const resizeOpts = type === 'banner'
              ? { width: maxDim, withoutEnlargement: true }
              : { width: maxDim, height: maxDim, fit: 'cover' as const, withoutEnlargement: true };
            await sharp(pngBuf, { limitInputPixels: SHARP_LIMIT_INPUT_PIXELS })
              .rotate()
              .resize(resizeOpts)
              .webp({ quality: 92, effort: 5, smartSubsample: true })
              .toFile(tmpCompatPath);
            fs.renameSync(tmpCompatPath, compatThumbPath);
          }
        } catch (err) {
          console.error('JXL profile companion generation failed (non-fatal) for %s:', safeName, err);
          try { fs.unlinkSync(tmpCompatPath); } catch { /* ignore */ }
        }
      }
    }
    return jxlName;
  }

  try {
    const initialBuf = await fs.promises.readFile(srcPath);
    const meta = await sharp(initialBuf, { animated: true, limitInputPixels: SHARP_LIMIT_INPUT_PIXELS }).metadata();
    const isMultiPage = (meta.pages ?? 1) > 1;
    const isApng = !isMultiPage && (ext === '.png' || ext === '.apng') && await isAnimatedPngFile(srcPath);

    // Branch B: Animated GIF / Animated WebP / APNG
    if (isMultiPage || isApng) {
      if (isMultiPage) {
        await resizeProfileImage(srcPath, type);
      }

      const codecs = await checkFfmpegCodecs();
      if (codecs.hasLibJxlAnim) {
        const tmpJxlPath = `${jxlPath}.tmp.jxl`;
        const tmpCompatPath = `${compatThumbPath}.tmp.webp`;
        try {
          await execFile('ffmpeg', [
            '-v', 'error',
            '-y',
            '-i', srcPath,
            '-c:v', 'libjxl_anim',
            '-distance', '1.0',
            '-effort', '7',
            '-f', 'image2pipe',
            tmpJxlPath,
          ], { timeout: JXL_FFMPEG_TIMEOUT });

          if (isMultiPage) {
            const resizedBuf = await fs.promises.readFile(srcPath);
            await sharp(resizedBuf, { animated: true, pages: SHARP_MAX_ANIMATED_PAGES, limitInputPixels: SHARP_LIMIT_INPUT_PIXELS })
              .webp({ quality: 92, effort: 4, loop: 0 })
              .toFile(tmpCompatPath);
          } else if (codecs.hasLibWebpAnim) {
            await execFile('ffmpeg', [
              '-v', 'error',
              '-y',
              '-i', srcPath,
              '-loop', '0',
              '-c:v', 'libwebp_anim',
              '-lossless', '0',
              '-compression_level', '5',
              '-q:v', '92',
              tmpCompatPath,
            ], { timeout: JXL_FFMPEG_TIMEOUT });
          }

          if (
            fs.existsSync(tmpJxlPath) && fs.statSync(tmpJxlPath).size > 0
            && fs.existsSync(tmpCompatPath) && fs.statSync(tmpCompatPath).size > 0
          ) {
            fs.renameSync(tmpCompatPath, compatThumbPath);
            fs.renameSync(tmpJxlPath, jxlPath);
            if (srcPath !== jxlPath) {
              try { fs.unlinkSync(srcPath); } catch { /* ignore */ }
            }
            return jxlName;
          }
        } catch (err) {
          console.error('Animated profile JXL conversion failed (non-fatal) for %s:', safeName, err);
        } finally {
          try { fs.unlinkSync(tmpJxlPath); } catch { /* ignore */ }
          try { fs.unlinkSync(tmpCompatPath); } catch { /* ignore */ }
        }
      }

      return safeName;
    }

    // Branch C: Static PNG / JPEG / WebP / AVIF
    await resizeProfileImage(srcPath, type);

    const codecs = await checkFfmpegCodecs();
    if (codecs.hasLibJxl) {
      const tmpJxlPath = `${jxlPath}.tmp.jxl`;
      const tmpCompatPath = `${compatThumbPath}.tmp.webp`;
      try {
        const resizedBuf = await fs.promises.readFile(srcPath);
        const resizeOpts = type === 'banner'
          ? { width: maxDim, withoutEnlargement: true }
          : { width: maxDim, height: maxDim, fit: 'inside' as const, withoutEnlargement: true };
        await sharp(resizedBuf, { limitInputPixels: SHARP_LIMIT_INPUT_PIXELS })
          .rotate()
          .resize(resizeOpts)
          .webp({ quality: 92, effort: 5, smartSubsample: true })
          .toFile(tmpCompatPath);

        await execFile('ffmpeg', [
          '-v', 'error',
          '-y',
          '-i', srcPath,
          '-frames:v', '1',
          '-c:v', 'libjxl',
          '-distance', '0.8',
          '-effort', '7',
          '-f', 'image2pipe',
          tmpJxlPath,
        ], { timeout: JXL_FFMPEG_TIMEOUT });

        if (
          fs.existsSync(tmpJxlPath) && fs.statSync(tmpJxlPath).size > 0
          && fs.existsSync(tmpCompatPath) && fs.statSync(tmpCompatPath).size > 0
        ) {
          fs.renameSync(tmpCompatPath, compatThumbPath);
          fs.renameSync(tmpJxlPath, jxlPath);
          if (srcPath !== jxlPath) {
            try { fs.unlinkSync(srcPath); } catch { /* ignore */ }
          }
          return jxlName;
        }
      } catch (err) {
        console.error('Static profile JXL conversion failed (non-fatal) for %s:', safeName, err);
      } finally {
        try { fs.unlinkSync(tmpJxlPath); } catch { /* ignore */ }
        try { fs.unlinkSync(tmpCompatPath); } catch { /* ignore */ }
      }
    }

    return safeName;
  } catch (err) {
    console.error('Profile image finalization failed (non-fatal) for %s:', safeName, err);
    return safeName;
  }
}

const RESIZABLE_MIMETYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'image/jxl',
  'image/tiff',
]);

const THUMBNAIL_MAX_WIDTH = 1280;
const THUMBNAIL_QUALITY = 88;
const JXL_PREVIEW_MAX_WIDTH = 1600;
const JXL_PREVIEW_QUALITY = 90;
const WEBP_THUMBNAIL_OPTIONS = {
  quality: THUMBNAIL_QUALITY,
  effort: 5,
  smartSubsample: true,
} as const;

async function readHeadBytes(filepath: string, maxBytes: number): Promise<Buffer> {
  const handle = await fs.promises.open(filepath, 'r');
  try {
    const buf = Buffer.alloc(maxBytes);
    const { bytesRead } = await handle.read(buf, 0, maxBytes, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

/**
 * Derive a deterministic thumbnail filename from the original.
 * e.g. "123456789.png" → "123456789_thumb.webp"
 */
export function thumbFilename(original: string): string {
  const parsed = path.parse(original);
  return `${parsed.name}_thumb.webp`;
}

/** Check if the given mimetype is a resizable image format. */
export function isResizableImage(mimetype: string): boolean {
  return RESIZABLE_MIMETYPES.has(mimetype);
}

/**
 * Generate a WebP thumbnail for the given image file.
 * Returns the thumbnail filename on success, or null if:
 * - The image is already ≤ THUMBNAIL_MAX_WIDTH px wide
 * - An error occurs (upload still succeeds without thumbnail)
 */
export async function generateThumbnail(
  originalPath: string,
  mimetype: string,
  uploadDir: string,
): Promise<string | null> {
  if (!isResizableImage(mimetype)) return null;

  if (mimetype === 'image/jxl') {
    if (!(await checkFfmpeg())) return null;
    try {
      const { stdout } = await execFile('ffmpeg', [
        '-v', 'error',
        '-i', originalPath,
        '-frames:v', '1',
        '-f', 'image2pipe',
        '-vcodec', 'png',
        '-',
      ], { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024, timeout: JXL_FFMPEG_TIMEOUT });

      const pngBuf = stdout as unknown as Buffer;
      if (!pngBuf || pngBuf.length === 0) return null;

      const originalFilename = path.basename(originalPath);
      const thumbName = thumbFilename(originalFilename);
      const thumbPath = path.join(uploadDir, thumbName);

      // Always generate a universal WebP preview for JXL even when width <= 800,
      // because stock Electron/Chromium relies on _thumb.webp for inline & lightbox display.
      await sharp(pngBuf, { limitInputPixels: SHARP_LIMIT_INPUT_PIXELS })
        .rotate()
        .resize({ width: JXL_PREVIEW_MAX_WIDTH, withoutEnlargement: true })
        .webp({ quality: JXL_PREVIEW_QUALITY, effort: 5, smartSubsample: true })
        .toFile(thumbPath);

      return thumbName;
    } catch (err) {
      console.error('JXL thumbnail generation failed (non-fatal):', err);
      return null;
    }
  }

  try {
    const image = sharp(originalPath, { limitInputPixels: SHARP_LIMIT_INPUT_PIXELS });
    const metadata = await image.metadata();
    const oriented = getOrientedDimensions(metadata);

    // Skip if the original is already small enough
    if (!oriented || oriented.width <= THUMBNAIL_MAX_WIDTH) {
      return null;
    }

    // Skip animated images — Sharp would flatten to a single static frame
    if (metadata.pages && metadata.pages > 1) {
      return null;
    }

    const originalFilename = path.basename(originalPath);
    const thumbName = thumbFilename(originalFilename);
    const thumbPath = path.join(uploadDir, thumbName);

    // Auto-orient pixels from EXIF Orientation before resizing, because Sharp
    // strips EXIF metadata when writing WebP — without .rotate(), portrait
    // camera photos render sideways in chat previews until opened full-size.
    await sharp(originalPath, { limitInputPixels: SHARP_LIMIT_INPUT_PIXELS })
      .rotate()
      .resize({ width: THUMBNAIL_MAX_WIDTH, withoutEnlargement: true })
      .webp(WEBP_THUMBNAIL_OPTIONS)
      .toFile(thumbPath);

    return thumbName;
  } catch (err) {
    console.error('Thumbnail generation failed (non-fatal):', err);
    return null;
  }
}

/** Check if ffmpeg/ffprobe are available on the system PATH. Caches result. */
export async function checkFfmpeg(): Promise<boolean> {
  if (ffmpegAvailable !== null) return ffmpegAvailable;
  try {
    await execFile('ffprobe', ['-version'], { timeout: 5000 });
    ffmpegAvailable = true;
  } catch {
    console.warn('ffmpeg/ffprobe not found — video thumbnails and metadata extraction disabled');
    ffmpegAvailable = false;
  }
  return ffmpegAvailable;
}

/** Extract width/height from an image file using sharp (or ISO/IEC 18181-1 / ffprobe for JXL). */
export async function probeImageDimensions(
  filepath: string,
  mimetype?: string,
): Promise<{ width: number; height: number } | null> {
  if (mimetype === 'image/jxl' || filepath.toLowerCase().endsWith('.jxl')) {
    try {
      const headBuf = await readHeadBytes(filepath, JXL_HEAD_READ_BYTES);
      const parsed = parseJxlDimensions(headBuf);
      if (parsed) return parsed;
    } catch {
      // Fall through to ffprobe fallback if available
    }

    if (await checkFfmpeg()) {
      try {
        const { stdout } = await execFile('ffprobe', [
          '-v', 'error',
          '-select_streams', 'v:0',
          '-show_entries', 'stream=width,height',
          '-of', 'json',
          '-i', filepath,
        ], { timeout: FFMPEG_TIMEOUT });
        const data = JSON.parse(stdout);
        const stream = data?.streams?.[0];
        if (
          typeof stream?.width === 'number'
          && typeof stream?.height === 'number'
          && stream.width > 0
          && stream.height > 0
        ) {
          return { width: stream.width, height: stream.height };
        }
      } catch {
        // Non-fatal
      }
    }

    return null;
  }

  try {
    const metadata = await sharp(filepath, { limitInputPixels: SHARP_LIMIT_INPUT_PIXELS }).metadata();
    return getOrientedDimensions(metadata);
  } catch {
    return null;
  }
}

/** Extract dimensions and/or duration from a video or audio file using ffprobe. */
export async function probeMediaMeta(
  filepath: string,
  mimetype: string,
): Promise<{ width?: number; height?: number; duration?: number; codec?: string } | null> {
  if (!(await checkFfmpeg())) return null;

  try {
    const result: { width?: number; height?: number; duration?: number; codec?: string } = {};

    // Video dimensions + codec (stream-level). The codec drives web-playability
    // classification (see utils/mediaPlayable.ts) so the client can render a
    // download fallback for formats the browser can't decode (e.g. HEVC .mov).
    if (mimetype.startsWith('video/')) {
      try {
        const { stdout } = await execFile('ffprobe', [
          '-v', 'error',
          '-select_streams', 'v:0',
          '-show_entries', 'stream=width,height,codec_name',
          '-of', 'json',
          '-i', filepath,
        ], { timeout: FFMPEG_TIMEOUT });

        const data = JSON.parse(stdout);
        const stream = data?.streams?.[0];
        if (stream?.width && stream?.height) {
          result.width = stream.width;
          result.height = stream.height;
        }
        if (typeof stream?.codec_name === 'string' && stream.codec_name) {
          result.codec = stream.codec_name;
        }
      } catch { /* dimension/codec probe failed — continue for duration */ }
    }

    // Duration (format-level — works for video and audio)
    try {
      const { stdout } = await execFile('ffprobe', [
        '-v', 'error',
        '-show_entries', 'format=duration',
        '-of', 'json',
        '-i', filepath,
      ], { timeout: FFMPEG_TIMEOUT });

      const data = JSON.parse(stdout);
      const dur = parseFloat(data?.format?.duration);
      if (Number.isFinite(dur)) {
        result.duration = Math.round(dur * 100) / 100; // 2 decimal places
      }
    } catch { /* duration probe failed */ }

    return Object.keys(result).length > 0 ? result : null;
  } catch {
    return null;
  }
}

/**
 * Extract a single frame from a video and create a WebP thumbnail.
 * Returns thumbnail filename + rotation-corrected dimensions, or null on error.
 * Uses -ss before -i for fast keyframe seeking.
 * ffmpeg auto-rotation is on by default, so portrait mobile videos produce correctly oriented frames.
 */
export async function generateVideoThumbnail(
  filepath: string,
  uploadDir: string,
): Promise<{ thumbnailFilename: string; width: number; height: number } | null> {
  if (!(await checkFfmpeg())) return null;

  try {
    // Try extracting frame at 1 second, fall back to 0 for short videos
    let frameBuffer: Buffer | null = null;

    for (const seekTime of ['1', '0']) {
      try {
        const { stdout } = await execFile('ffmpeg', [
          '-ss', seekTime,
          '-i', filepath,
          '-frames:v', '1',
          '-f', 'image2pipe',
          '-vcodec', 'png',
          '-',
        ], { timeout: FFMPEG_TIMEOUT, encoding: 'buffer', maxBuffer: 50 * 1024 * 1024 });

        if (stdout && stdout.length > 0) {
          frameBuffer = stdout as unknown as Buffer;
          break;
        }
      } catch (err) {
        if (seekTime === '1') continue; // Try 0 next
        throw err;
      }
    }

    if (!frameBuffer) return null;

    // Read the frame's actual dimensions (rotation-corrected by ffmpeg)
    const frameImage = sharp(frameBuffer, { limitInputPixels: SHARP_LIMIT_INPUT_PIXELS });
    const frameMeta = await frameImage.metadata();
    if (!frameMeta.width || !frameMeta.height) return null;

    const originalWidth = frameMeta.width;
    const originalHeight = frameMeta.height;

    // Generate WebP thumbnail (same settings as image thumbnails)
    const originalFilename = path.basename(filepath);
    const thumbName = thumbFilename(originalFilename);
    const thumbPath = path.join(uploadDir, thumbName);

    await sharp(frameBuffer, { limitInputPixels: SHARP_LIMIT_INPUT_PIXELS })
      .resize({ width: THUMBNAIL_MAX_WIDTH, withoutEnlargement: true })
      .webp(WEBP_THUMBNAIL_OPTIONS)
      .toFile(thumbPath);

    return { thumbnailFilename: thumbName, width: originalWidth, height: originalHeight };
  } catch (err) {
    console.error('Video thumbnail generation failed (non-fatal):', err);
    return null;
  }
}
