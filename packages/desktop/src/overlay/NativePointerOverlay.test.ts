import { describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'events';
import { Writable } from 'stream';
import type { ChildProcess } from 'child_process';
import {
  NativePointerOverlay,
  resolvePointerOverlayBinary,
  toPhysicalDisplayBounds,
} from './NativePointerOverlay';

function makeFakeChild(opts?: { shouldEpipe?: (chunk: string) => boolean }) {
  const emitter = new EventEmitter();
  const written: string[] = [];
  let ended = false;
  let killed = false;
  const stdin = new Writable({
    write(chunk, _encoding, callback) {
      const text = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
      written.push(text);
      if (opts?.shouldEpipe?.(text)) {
        const err = Object.assign(new Error('write EPIPE'), {
          code: 'EPIPE',
          errno: -4047,
          syscall: 'write',
        });
        process.nextTick(() => callback(err));
        return;
      }
      callback();
    },
    final(callback) {
      ended = true;
      callback();
    },
  });
  const fake = Object.assign(emitter, {
    killed: false,
    stdin,
    kill: () => {
      killed = true;
      fake.killed = true;
      return true;
    },
  });
  return {
    child: fake as unknown as ChildProcess,
    stdin,
    written,
    wasEnded: () => ended || stdin.writableEnded,
    wasKilled: () => killed,
  };
}

describe('NativePointerOverlay', () => {
  it('converts logical display bounds to physical pixels using DPI scaleFactor', () => {
    const physical = toPhysicalDisplayBounds({ x: 1920, y: 0, width: 1536, height: 864 }, 1.25);
    expect(physical).toEqual({
      x: 2400,
      y: 0,
      width: 1920,
      height: 1080,
      scaleFactor: 1.25,
    });
  });

  it('resolves explicit env override before fallback locations', () => {
    const found = resolvePointerOverlayBinary({
      envPath: 'C:\\custom\\balacopapo-pointer-overlay.exe',
      platform: 'win32',
      existsSync: (p) => p === 'C:\\custom\\balacopapo-pointer-overlay.exe',
    });
    expect(found).toBe('C:\\custom\\balacopapo-pointer-overlay.exe');
  });

  it('spawns lazily on first ping, sends overlay:state + pointer:ping, throttles rapid pings, and ends stdin on destroy', () => {
    const fake = makeFakeChild();
    let now = 1000;
    const spawnFn = vi.fn(() => fake.child);

    const overlay = new NativePointerOverlay({
      binPath: '/fake/balacopapo-pointer-overlay',
      spawnFn,
      nowFn: () => now,
      throttleMs: 80,
    });

    overlay.updateState(true, { x: 0, y: 0, width: 2560, height: 1440, scaleFactor: 1 });
    expect(spawnFn).not.toHaveBeenCalled();

    overlay.sendPing({ x: 0.42, y: 0.71, senderName: 'Biel', color: '#34d399' });
    expect(spawnFn).toHaveBeenCalledTimes(1);

    // Within 80ms throttle window for same sender -> dropped silently
    now += 30;
    overlay.sendPing({ x: 0.43, y: 0.72, senderName: 'Biel', color: '#34d399' });

    // After throttle window -> forwarded
    now += 90;
    overlay.sendPing({ x: 0.5, y: 0.5, senderName: 'Biel', color: '#34d399' });

    overlay.clear();

    const parsed = fake.written.map((line) => JSON.parse(line.trim()) as Record<string, unknown>);
    expect(parsed).toHaveLength(4);
    expect(parsed[0]).toMatchObject({ type: 'overlay:state', enabled: true, width: 2560, height: 1440 });
    expect(parsed[1]).toMatchObject({ type: 'pointer:ping', x: 0.42, y: 0.71, from: 'Biel' });
    expect(parsed[2]).toMatchObject({ type: 'pointer:ping', x: 0.5, y: 0.5, from: 'Biel' });
    expect(parsed[3]).toEqual({ type: 'pointer:clear' });

    overlay.destroy();
    expect(fake.wasEnded()).toBe(true);
    expect(fake.wasKilled()).toBe(true);
  });

  it('swallows async write EPIPE errors on overlay stdin during sendPing, clear, and destroy', async () => {
    const uncaught: Error[] = [];
    const onUncaught = (err: Error) => {
      uncaught.push(err);
    };
    process.on('uncaughtException', onUncaught);

    try {
      const fake = makeFakeChild({
        shouldEpipe: (chunk) => chunk.includes('pointer:ping') || chunk.includes('pointer:clear'),
      });
      let now = 1000;
      const overlay = new NativePointerOverlay({
        binPath: '/fake/balacopapo-pointer-overlay',
        spawnFn: () => fake.child,
        nowFn: () => now,
        throttleMs: 10,
      });

      expect(() =>
        overlay.sendPing({ x: 0.25, y: 0.75, senderName: 'Ana', color: '#60a5fa' }),
      ).not.toThrow();
      expect(fake.stdin.listenerCount('error')).toBeGreaterThanOrEqual(1);

      now += 20;
      expect(() => overlay.clear()).not.toThrow();
      expect(() => overlay.destroy()).not.toThrow();

      // Emit out-of-band EPIPE error after destroy
      fake.stdin.emit(
        'error',
        Object.assign(new Error('write EPIPE'), { code: 'EPIPE', syscall: 'write' }),
      );

      await new Promise((resolve) => setTimeout(resolve, 25));

      expect(uncaught).toEqual([]);
      expect(fake.wasKilled()).toBe(true);
      expect(overlay.clear()).toBe(false);
    } finally {
      process.off('uncaughtException', onUncaught);
    }
  });
});
