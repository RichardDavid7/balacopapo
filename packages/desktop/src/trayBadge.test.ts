import { describe, expect, it } from 'vitest';
import {
  buildTaskbarOverlayPng,
  compositeBgraStatusDots,
  DEAFENED_DOT_RGB,
  formatTrayTooltip,
  MUTED_DOT_RGB,
  NOTIFICATION_DOT_RGB,
} from './trayBadge';

function readPixelBgra(buf: Uint8Array, width: number, x: number, y: number) {
  const idx = (y * width + x) * 4;
  return { b: buf[idx]!, g: buf[idx + 1]!, r: buf[idx + 2]!, a: buf[idx + 3]! };
}

describe('trayBadge (System Tray & Taskbar notification + mute/deafen dots)', () => {
  it('returns an unchanged copy when neither unread nor mute/deafen is active', () => {
    const base = Buffer.alloc(32 * 32 * 4, 0);
    const out = compositeBgraStatusDots(base, 32, 32, { unreadCount: 0, voiceState: 'none' });
    expect(out.equals(base)).toBe(true);
    expect(out).not.toBe(base);
    expect(buildTaskbarOverlayPng({ unreadCount: 0, voiceState: 'none' })).toBeNull();
  });

  it('draws a top-right Sky-Azure Blue notification dot and leaves bottom-right untouched when only unread', () => {
    const base = Buffer.alloc(32 * 32 * 4, 0);
    const out = compositeBgraStatusDots(base, 32, 32, { unreadCount: 3, voiceState: 'none' });

    const topRight = readPixelBgra(out, 32, 25, 6);
    expect(NOTIFICATION_DOT_RGB).toEqual({ r: 56, g: 189, b: 248 });
    expect(topRight.a).toBeGreaterThan(240);
    expect(topRight.b).toBeGreaterThan(220);
    expect(topRight.g).toBeGreaterThan(160);
    expect(topRight.r).toBeLessThan(90);

    const bottomRight = readPixelBgra(out, 32, 25, 25);
    expect(bottomRight.a).toBe(0);
  });

  it('draws a bottom-right Amber dot when muted and coexists with top-right notification dot', () => {
    const base = Buffer.alloc(32 * 32 * 4, 0);
    const out = compositeBgraStatusDots(base, 32, 32, { unreadCount: 2, voiceState: 'muted' });

    const topRight = readPixelBgra(out, 32, 25, 6);
    expect(topRight.b).toBeGreaterThan(220);
    expect(topRight.g).toBeGreaterThan(160);
    expect(topRight.r).toBeLessThan(90);

    const bottomRight = readPixelBgra(out, 32, 25, 25);
    expect(bottomRight.a).toBeGreaterThan(240);
    expect(bottomRight.r).toBeGreaterThan(MUTED_DOT_RGB.r - 15);
    expect(bottomRight.g).toBeGreaterThan(MUTED_DOT_RGB.g - 20);
    expect(bottomRight.b).toBeLessThan(MUTED_DOT_RGB.b + 25);

    // Clear vertical gap between the two dots (including their halos) so they never overlap
    const middleRight = readPixelBgra(out, 32, 25, 16);
    expect(middleRight.a).toBe(0);
  });

  it('draws a bottom-right Orange-Red dot with white horizontal bar when deafened', () => {
    const base = Buffer.alloc(32 * 32 * 4, 0);
    const out = compositeBgraStatusDots(base, 32, 32, { unreadCount: 0, voiceState: 'deafened' });

    // Center of bottom-right dot carries the crisp white minus bar
    const center = readPixelBgra(out, 32, 25, 25);
    expect(center.r).toBeGreaterThan(220);
    expect(center.g).toBeGreaterThan(220);
    expect(center.b).toBeGreaterThan(220);

    // Just below the center bar carries the Orange-Red deafened fill
    const body = readPixelBgra(out, 32, 25, 28);
    expect(body.a).toBeGreaterThan(220);
    expect(body.r).toBeGreaterThan(DEAFENED_DOT_RGB.r - 25);
    expect(body.g).toBeLessThan(150);
  });

  it('encodes valid PNG buffers for Windows Taskbar overlay icons in all active states', () => {
    const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    for (const state of [
      { unreadCount: 1, voiceState: 'none' as const },
      { unreadCount: 0, voiceState: 'muted' as const },
      { unreadCount: 0, voiceState: 'deafened' as const },
      { unreadCount: 5, voiceState: 'deafened' as const },
    ]) {
      const png = buildTaskbarOverlayPng(state, 32);
      expect(png).not.toBeNull();
      expect(png!.subarray(0, 8).equals(pngSig)).toBe(true);
      expect(png!.readUInt32BE(16)).toBe(32); // IHDR width
      expect(png!.readUInt32BE(20)).toBe(32); // IHDR height
      expect(png!.subarray(png!.length - 8, png!.length - 4).toString('ascii')).toBe('IEND');
    }
  });

  it('formats localized tray tooltip text cleanly', () => {
    const labels = { unread: '3 não lida(s)', muted: 'Mutado', deafened: 'Silenciado' };
    expect(formatTrayTooltip('Balacopapo', { unreadCount: 0, voiceState: 'none' }, labels)).toBe('Balacopapo');
    expect(formatTrayTooltip('Balacopapo', { unreadCount: 3, voiceState: 'none' }, labels)).toBe('Balacopapo • 3 não lida(s)');
    expect(formatTrayTooltip('Balacopapo', { unreadCount: 3, voiceState: 'muted' }, labels)).toBe('Balacopapo • 3 não lida(s) • Mutado');
    expect(formatTrayTooltip('Balacopapo', { unreadCount: 0, voiceState: 'deafened' }, labels)).toBe('Balacopapo • Silenciado');
  });
});
