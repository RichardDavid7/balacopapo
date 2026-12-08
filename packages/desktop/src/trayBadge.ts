import zlib from 'node:zlib';

export type TrayVoiceIndicator = 'none' | 'muted' | 'deafened';

export interface TrayIndicatorState {
  unreadCount: number;
  voiceState: TrayVoiceIndicator;
}

export interface TrayTooltipLabels {
  unread: string;
  muted: string;
  deafened: string;
}

interface RgbColor {
  r: number;
  g: number;
  b: number;
}

/** Notification Sky-Azure Blue (#38BDF8) — top-right unread/notification dot. */
export const NOTIFICATION_DOT_RGB: RgbColor = { r: 56, g: 189, b: 248 };
/** Vibrant Amber-Gold (#FBBF24) — bottom-right mic muted dot. */
export const MUTED_DOT_RGB: RgbColor = { r: 251, g: 191, b: 36 };
/** Deep Orange-Red (#F97316) — bottom-right deafened dot (paired with white minus bar). */
export const DEAFENED_DOT_RGB: RgbColor = { r: 249, g: 115, b: 22 };
/** Dark Obsidian cutout halo (#0B0B10) for crisp legibility on light & dark OS trays. */
const HALO_RGB: RgbColor = { r: 11, g: 11, b: 16 };
const WHITE_RGB: RgbColor = { r: 255, g: 255, b: 255 };

function clamp01(v: number): number {
  if (v <= 0) return 0;
  if (v >= 1) return 1;
  return v;
}

/**
 * Alpha-blends a straight-alpha `(rgb, srcAlpha)` pixel over a premultiplied
 * BGRA pixel in-place at byte offset `idx`.
 */
function blendOverPremultipliedBgra(
  buf: Uint8Array,
  idx: number,
  color: RgbColor,
  srcAlpha: number,
): void {
  const sa = clamp01(srcAlpha);
  if (sa <= 0) return;
  const invSa = 1 - sa;

  const dstB = buf[idx]! / 255;
  const dstG = buf[idx + 1]! / 255;
  const dstR = buf[idx + 2]! / 255;
  const dstA = buf[idx + 3]! / 255;

  const outA = sa + dstA * invSa;
  const outR = (color.r / 255) * sa + dstR * invSa;
  const outG = (color.g / 255) * sa + dstG * invSa;
  const outB = (color.b / 255) * sa + dstB * invSa;

  buf[idx] = Math.min(255, Math.round(outB * 255));
  buf[idx + 1] = Math.min(255, Math.round(outG * 255));
  buf[idx + 2] = Math.min(255, Math.round(outR * 255));
  buf[idx + 3] = Math.min(255, Math.round(outA * 255));
}

/**
 * Alpha-blends a straight-alpha `(rgb, srcAlpha)` pixel over a straight-alpha
 * RGBA pixel in-place at byte offset `idx`.
 */
function blendOverStraightRgba(
  buf: Uint8Array,
  idx: number,
  color: RgbColor,
  srcAlpha: number,
): void {
  const sa = clamp01(srcAlpha);
  if (sa <= 0) return;

  const dstA = buf[idx + 3]! / 255;
  const outA = sa + dstA * (1 - sa);
  if (outA <= 0) return;

  const dstFactor = dstA * (1 - sa);
  const outR = ((color.r / 255) * sa + (buf[idx]! / 255) * dstFactor) / outA;
  const outG = ((color.g / 255) * sa + (buf[idx + 1]! / 255) * dstFactor) / outA;
  const outB = ((color.b / 255) * sa + (buf[idx + 2]! / 255) * dstFactor) / outA;

  buf[idx] = Math.min(255, Math.round(outR * 255));
  buf[idx + 1] = Math.min(255, Math.round(outG * 255));
  buf[idx + 2] = Math.min(255, Math.round(outB * 255));
  buf[idx + 3] = Math.min(255, Math.round(outA * 255));
}

function drawAntiAliasedDot(
  buf: Uint8Array,
  width: number,
  height: number,
  cx: number,
  cy: number,
  dotRadius: number,
  haloWidth: number,
  color: RgbColor,
  drawMinusBar: boolean,
  format: 'bgra_premul' | 'rgba_straight',
): void {
  const outerR = dotRadius + haloWidth;
  const minX = Math.max(0, Math.floor(cx - outerR - 1));
  const maxX = Math.min(width - 1, Math.ceil(cx + outerR + 1));
  const minY = Math.max(0, Math.floor(cy - outerR - 1));
  const maxY = Math.min(height - 1, Math.ceil(cy + outerR + 1));
  const blend = format === 'bgra_premul' ? blendOverPremultipliedBgra : blendOverStraightRgba;

  const barHalfW = dotRadius * 0.52;
  const barHalfH = Math.max(0.85, dotRadius * 0.18);

  for (let py = minY; py <= maxY; py++) {
    const dy = py + 0.5 - cy;
    for (let px = minX; px <= maxX; px++) {
      const dx = px + 0.5 - cx;
      const dist = Math.hypot(dx, dy);
      if (dist >= outerR + 0.75) continue;

      const idx = (py * width + px) * 4;
      const haloCov = clamp01(outerR + 0.5 - dist) * 0.94;
      if (haloCov > 0) {
        blend(buf, idx, HALO_RGB, haloCov);
      }

      const dotCov = clamp01(dotRadius + 0.5 - dist);
      if (dotCov > 0) {
        blend(buf, idx, color, dotCov);
      }

      if (drawMinusBar && dotCov > 0.25) {
        // Horizontal rounded minus bar (⊖) so deafened is distinct even without color.
        const capDx = Math.max(0, Math.abs(dx) - Math.max(0, barHalfW - barHalfH));
        const barDist = Math.hypot(capDx, dy);
        const barCov = clamp01(barHalfH + 0.45 - barDist);
        if (barCov > 0) {
          blend(buf, idx, WHITE_RGB, barCov * 0.95);
        }
      }
    }
  }
}

/**
 * Composites up to two non-overlapping indicator dots onto a premultiplied BGRA
 * tray icon bitmap (`Electron.NativeImage.toBitmap()` format):
 *  - Top-Right: Sky-Azure Blue notification dot when `unreadCount > 0`.
 *  - Bottom-Right: Amber dot when `voiceState === 'muted'`, or Orange-Red dot
 *    with crisp white horizontal bar (`⊖`) when `voiceState === 'deafened'`.
 */
export function compositeBgraStatusDots(
  baseBgra: Uint8Array,
  width: number,
  height: number,
  state: TrayIndicatorState,
): Buffer {
  const expectedLen = width * height * 4;
  if (width <= 0 || height <= 0 || baseBgra.length < expectedLen) {
    return Buffer.from(baseBgra);
  }
  const out = Buffer.from(baseBgra.subarray(0, expectedLen));
  const hasUnread = state.unreadCount > 0;
  const hasVoice = state.voiceState !== 'none';
  if (!hasUnread && !hasVoice) return out;

  const size = Math.min(width, height);
  const dotRadius = Math.max(2.4, size * 0.175);
  const haloWidth = Math.max(1.0, size * 0.048);
  const inset = dotRadius + haloWidth * 0.5;

  if (hasUnread) {
    drawAntiAliasedDot(
      out,
      width,
      height,
      width - inset,
      inset,
      dotRadius,
      haloWidth,
      NOTIFICATION_DOT_RGB,
      false,
      'bgra_premul',
    );
  }

  if (state.voiceState === 'muted') {
    drawAntiAliasedDot(
      out,
      width,
      height,
      width - inset,
      height - inset,
      dotRadius,
      haloWidth,
      MUTED_DOT_RGB,
      false,
      'bgra_premul',
    );
  } else if (state.voiceState === 'deafened') {
    drawAntiAliasedDot(
      out,
      width,
      height,
      width - inset,
      height - inset,
      dotRadius,
      haloWidth,
      DEAFENED_DOT_RGB,
      true,
      'bgra_premul',
    );
  }

  return out;
}

// ─── Minimal dependency-free RGBA PNG encoder (for Windows Taskbar overlay) ──

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Buffer {
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, crcInput, crcBuf]);
}

export function encodeRgbaToPng(rgba: Uint8Array, width: number, height: number): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter type None
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), rowStart + 1);
  }
  const compressed = zlib.deflateSync(raw);

  return Buffer.concat([
    signature,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * Generates an RGBA PNG buffer suitable for Windows `BrowserWindow.setOverlayIcon()`.
 * Returns `null` when both notification and voice mute/deafen indicators are clear.
 */
export function buildTaskbarOverlayPng(state: TrayIndicatorState, size = 32): Buffer | null {
  const hasUnread = state.unreadCount > 0;
  const hasVoice = state.voiceState !== 'none';
  if (!hasUnread && !hasVoice) return null;

  const rgba = new Uint8Array(size * size * 4);
  const voiceColor = state.voiceState === 'deafened' ? DEAFENED_DOT_RGB : MUTED_DOT_RGB;
  const isDeafened = state.voiceState === 'deafened';

  if (hasUnread && hasVoice) {
    // Diagonal twin dots so both indicators remain unmistakable inside the taskbar overlay slot.
    const r = size * 0.24;
    const halo = Math.max(1.5, size * 0.065);
    drawAntiAliasedDot(rgba, size, size, size * 0.31, size * 0.31, r, halo, NOTIFICATION_DOT_RGB, false, 'rgba_straight');
    drawAntiAliasedDot(rgba, size, size, size * 0.69, size * 0.69, r, halo, voiceColor, isDeafened, 'rgba_straight');
  } else if (hasUnread) {
    const r = size * 0.36;
    const halo = Math.max(1.8, size * 0.08);
    drawAntiAliasedDot(rgba, size, size, size * 0.5, size * 0.5, r, halo, NOTIFICATION_DOT_RGB, false, 'rgba_straight');
  } else {
    const r = size * 0.36;
    const halo = Math.max(1.8, size * 0.08);
    drawAntiAliasedDot(rgba, size, size, size * 0.5, size * 0.5, r, halo, voiceColor, isDeafened, 'rgba_straight');
  }

  return encodeRgbaToPng(rgba, size, size);
}

export function formatTrayTooltip(
  appName: string,
  state: TrayIndicatorState,
  labels: TrayTooltipLabels,
): string {
  const parts = [appName];
  if (state.unreadCount > 0) parts.push(labels.unread);
  if (state.voiceState === 'deafened') parts.push(labels.deafened);
  else if (state.voiceState === 'muted') parts.push(labels.muted);
  return parts.join(' • ');
}
