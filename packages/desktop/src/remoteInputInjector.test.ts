import { EventEmitter } from 'node:events';
import { Writable } from 'node:stream';
import type { ChildProcess, spawn } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import {
  computeVirtualDesktopBounds,
  DOM_CODE_TO_WIN32_VK,
  domCodeToLinuxEvdev,
  domCodeToX11Keysym,
  mapNormalizedToScreen,
  RemoteInputInjector,
} from './remoteInputInjector';

vi.mock('electron', () => ({
  screen: {
    getAllDisplays: () => [
      { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 },
      { id: 2, bounds: { x: 1920, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 },
    ],
    getPrimaryDisplay: () => ({ id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 }),
  },
}));

describe('remoteInputInjector (Phase 8C)', () => {
  it('maps normalized [0..1] coordinates across multi-monitor virtual desktop accurately', () => {
    const d1 = { x: 0, y: 0, width: 1920, height: 1080 };
    const d2 = { x: 1920, y: 0, width: 1920, height: 1080 };
    const vd = computeVirtualDesktopBounds([d1, d2]);
    expect(vd).toEqual({ x: 0, y: 0, width: 3840, height: 1080 });

    const topLeft = mapNormalizedToScreen(0, 0, d1, vd);
    expect(topLeft).toEqual({ pixelX: 0, pixelY: 0, absX: 0, absY: 0 });

    // Center of second monitor (~75% across virtual desktop X, 50% Y)
    const rightCenter = mapNormalizedToScreen(0.5, 0.5, d2, vd);
    expect(rightCenter.pixelX).toBe(2880);
    expect(rightCenter.pixelY).toBe(540);
    expect(rightCenter.absX).toBeGreaterThan(49000);
    expect(rightCenter.absX).toBeLessThan(49300);
    expect(rightCenter.absY).toBeGreaterThan(32700);
    expect(rightCenter.absY).toBeLessThan(32900);
  });

  it('maps common DOM key codes to Win32 VK and X11 keysyms', () => {
    expect(DOM_CODE_TO_WIN32_VK.KeyW).toBe(0x57);
    expect(DOM_CODE_TO_WIN32_VK.ShiftLeft).toBe(0xa0);
    expect(DOM_CODE_TO_WIN32_VK.Space).toBe(0x20);
    expect(DOM_CODE_TO_WIN32_VK.Escape).toBe(0x1b);
    expect(DOM_CODE_TO_WIN32_VK.F13).toBe(0x7c);
    expect(DOM_CODE_TO_WIN32_VK.F24).toBe(0x87);
    expect(DOM_CODE_TO_WIN32_VK.NumLock).toBe(0x90);
    expect(DOM_CODE_TO_WIN32_VK.ScrollLock).toBe(0x91);
    expect(DOM_CODE_TO_WIN32_VK.PrintScreen).toBe(0x2c);

    expect(domCodeToX11Keysym('KeyW')).toBe('w');
    expect(domCodeToX11Keysym('Digit5')).toBe('5');
    expect(domCodeToX11Keysym('F11')).toBe('F11');
    expect(domCodeToX11Keysym('Enter')).toBe('Return');
    expect(domCodeToX11Keysym('ShiftLeft')).toBe('Shift_L');

    // Wayland ydotool evdev keycodes
    expect(domCodeToLinuxEvdev('Escape')).toBe(1);
    expect(domCodeToLinuxEvdev('KeyW')).toBe(17);
    expect(domCodeToLinuxEvdev('Enter')).toBe(28);
    expect(domCodeToLinuxEvdev('Space')).toBe(57);
    expect(domCodeToLinuxEvdev('UnknownKey')).toBeNull();
  });

  it('strictly blocks all input injection when disarmed and flushes held keys on disarm', () => {
    const commands: string[] = [];
    const shutdown = vi.fn();
    const injector = new RemoteInputInjector({
      sendCommand: (line) => commands.push(line),
      shutdown,
    });

    // Default disarmed: must reject both mouse and keyboard
    expect(injector.isArmed()).toBe(false);
    expect(injector.injectMouse({ x: 0.5, y: 0.5, action: 'down', button: 0 })).toBe(false);
    expect(injector.injectKey({ code: 'KeyW', action: 'down' })).toBe(false);
    expect(commands).toHaveLength(0);

    // Arm: accepts mouse & key and tracks held keys
    injector.setArmed(true);
    expect(injector.injectMouse({ x: 0.5, y: 0.5, action: 'down', button: 0 })).toBe(true);
    expect(injector.injectKey({ code: 'ShiftLeft', action: 'down' })).toBe(true);
    expect(injector.injectKey({ code: 'KeyW', action: 'down' })).toBe(true);
    expect(injector.getHeldKeys()).toEqual(['ShiftLeft', 'KeyW']);

    // Disarm: must flush synthetic key-up for every held key and shut down backend
    injector.setArmed(false);
    expect(injector.isArmed()).toBe(false);
    expect(injector.getHeldKeys()).toEqual([]);
    expect(commands).toContain(`K ${DOM_CODE_TO_WIN32_VK.ShiftLeft} 0`);
    expect(commands).toContain(`K ${DOM_CODE_TO_WIN32_VK.KeyW} 0`);
    expect(shutdown).toHaveBeenCalledOnce();

    // Disarmed again: rejects further input
    const before = commands.length;
    expect(injector.injectKey({ code: 'Space', action: 'down' })).toBe(false);
    expect(commands).toHaveLength(before);
  });

  it('maps window-shared clicks via MW <hwnd> and supports 3D relative mouse deltas (MR)', () => {
    const commands: string[] = [];
    const injector = new RemoteInputInjector({
      sendCommand: (line) => commands.push(line),
      shutdown: () => {},
    });

    injector.setArmed(true, '1', 'window:987654:0');
    expect(injector.injectMouse({ x: 0.5, y: 0.25, action: 'down', button: 0 })).toBe(true);
    expect(commands[0]).toMatch(/^MW 987654 /);
    expect(commands[1]).toBe('B 0 1');

    expect(injector.injectMouse({ x: 0, y: 0, action: 'move_rel', dx: 18, dy: -7 })).toBe(true);
    expect(commands[2]).toBe('MR 18 -7');
  });

  it('automatically releases held keys via dead-man watchdog if packets stop arriving', () => {
    vi.useFakeTimers();
    try {
      const commands: string[] = [];
      const injector = new RemoteInputInjector(
        { sendCommand: (line) => commands.push(line), shutdown: () => {} },
        { watchdogMs: 1000 },
      );

      injector.setArmed(true);
      injector.injectKey({ code: 'KeyW', action: 'down' });
      expect(injector.getHeldKeys()).toEqual(['KeyW']);

      // Heartbeat keeps key alive
      vi.advanceTimersByTime(700);
      injector.heartbeat();
      vi.advanceTimersByTime(700);
      expect(injector.getHeldKeys()).toEqual(['KeyW']);

      // Silence beyond watchdogMs releases stuck key automatically
      vi.advanceTimersByTime(400);
      expect(injector.getHeldKeys()).toEqual([]);
      expect(commands).toContain(`K ${DOM_CODE_TO_WIN32_VK.KeyW} 0`);
    } finally {
      vi.useRealTimers();
    }
  });

  it('dispatches clamped virtual gamepad slots 1-4, unplugs cleanly, and resets on watchdog expiry', () => {
    vi.useFakeTimers();
    try {
      const commands: string[] = [];
      const injector = new RemoteInputInjector(
        { sendCommand: (line) => commands.push(line), shutdown: () => {} },
        { watchdogMs: 1000 },
      );

      // Rejected while disarmed
      expect(
        injector.injectGamepad({
          slot: 2,
          buttons: 0x1000,
          lt: 128,
          rt: 255,
          lx: -32768,
          ly: 32767,
          rx: 0,
          ry: 0,
        }),
      ).toBe(false);

      injector.setArmed(true);
      expect(
        injector.injectGamepad({
          slot: 2,
          buttons: 0x1000,
          lt: 300,
          rt: -10,
          lx: -40000,
          ly: 40000,
          rx: 120,
          ry: -240,
        }),
      ).toBe(true);
      expect(commands).toContain('GP 2 4096 255 0 -32768 32767 120 -240');
      expect(injector.getActiveGamepadSlots()).toEqual([2]);

      // Watchdog resets slot 2 to neutral when packets stop arriving
      vi.advanceTimersByTime(1100);
      expect(commands).toContain('GP 2 0 0 0 0 0 0 0');

      // Explicit per-slot unplug + disarm unplug all
      injector.unplugGamepad(2);
      expect(commands).toContain('GP_UNPLUG 2');
      expect(injector.getActiveGamepadSlots()).toEqual([]);

      injector.injectGamepad({ slot: 4, buttons: 0x2000, lt: 0, rt: 0, lx: 0, ly: 0, rx: 0, ry: 0 });
      injector.setArmed(false);
      expect(commands).toContain('GP_UNPLUG_ALL');
      expect(injector.getActiveGamepadSlots()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  function makeFakeWinChild(opts?: {
    shouldEpipe?: (text: string) => boolean;
  }) {
    const written: string[] = [];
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
    });
    const emitter = new EventEmitter();
    const kill = vi.fn(() => {
      fake.killed = true;
      return true;
    });
    const fake = Object.assign(emitter, {
      killed: false,
      stdin,
      kill,
    });
    return {
      child: fake as unknown as ChildProcess,
      stdin,
      written,
      kill,
      lines: () => written.join('').split('\n').filter((line) => line.length > 0),
    };
  }

  it('flushes held keys, GP_UNPLUG_ALL, and Q before 80ms grace kill when disarming Windows helper', () => {
    vi.useFakeTimers();
    try {
      const fake = makeFakeWinChild();
      const spawnFn = vi.fn(() => fake.child) as unknown as typeof spawn;
      const injector = new RemoteInputInjector(undefined, {
        platform: 'win32',
        spawnFn,
        findRustBinary: () => 'C:\\fake\\balacopapo-remote-input.exe',
      });

      injector.setArmed(true);
      injector.injectKey({ code: 'KeyW', action: 'down' });
      injector.injectGamepad({ slot: 1, buttons: 0x1000, lt: 0, rt: 0, lx: 0, ly: 0, rx: 0, ry: 0 });

      injector.setArmed(false);

      const lines = fake.lines();
      expect(lines[0]).toBe('READY');
      expect(lines).toContain(`K ${DOM_CODE_TO_WIN32_VK.KeyW} 0`);
      expect(lines).toContain('GP_UNPLUG_ALL');
      expect(lines[lines.length - 1]).toBe('Q');
      expect(lines.indexOf('GP_UNPLUG_ALL')).toBeLessThan(lines.indexOf('Q'));
      expect(fake.stdin.writableEnded).toBe(true);

      // Must NOT kill synchronously in the same tick; waits 80ms grace window
      expect(fake.kill).not.toHaveBeenCalled();
      vi.advanceTimersByTime(79);
      expect(fake.kill).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(fake.kill).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('cancels the 80ms grace kill timer if the Windows helper exits cleanly on Q', () => {
    vi.useFakeTimers();
    try {
      const fake = makeFakeWinChild();
      const spawnFn = vi.fn(() => fake.child) as unknown as typeof spawn;
      const injector = new RemoteInputInjector(undefined, {
        platform: 'win32',
        spawnFn,
        findRustBinary: () => 'C:\\fake\\balacopapo-remote-input.exe',
      });

      injector.setArmed(true);
      injector.injectGamepad({ slot: 1, buttons: 0x1000, lt: 0, rt: 0, lx: 0, ly: 0, rx: 0, ry: 0 });
      injector.setArmed(false);

      vi.advanceTimersByTime(20);
      fake.child.emit('exit', 0, null);
      vi.advanceTimersByTime(200);
      expect(fake.kill).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('never throws uncaught Error: write EPIPE on async stdin failure during unplugGamepad, setArmed(false), and destroy', async () => {
    const uncaught: Error[] = [];
    const onUncaught = (err: Error) => {
      uncaught.push(err);
    };
    process.on('uncaughtException', onUncaught);

    try {
      const children: ReturnType<typeof makeFakeWinChild>[] = [];
      const spawnFn = vi.fn(() => {
        const fake = makeFakeWinChild({
          shouldEpipe: (text) => text.includes('GP_UNPLUG') || text.includes('Q'),
        });
        children.push(fake);
        return fake.child;
      }) as unknown as typeof spawn;

      const injector = new RemoteInputInjector(undefined, {
        platform: 'win32',
        spawnFn,
        findRustBinary: () => 'C:\\fake\\balacopapo-remote-input.exe',
      });

      // Scenario 1: EPIPE during unplugGamepad() and setArmed(false)
      injector.setArmed(true);
      expect(children).toHaveLength(1);
      expect(children[0]!.stdin.listenerCount('error')).toBeGreaterThanOrEqual(1);

      injector.injectGamepad({ slot: 1, buttons: 0x1000, lt: 0, rt: 0, lx: 0, ly: 0, rx: 0, ry: 0 });
      injector.unplugGamepad(1);
      injector.injectGamepad({ slot: 2, buttons: 0x2000, lt: 0, rt: 0, lx: 0, ly: 0, rx: 0, ry: 0 });
      expect(() => injector.setArmed(false)).not.toThrow();

      // Simulate an out-of-band libuv EPIPE emitted after teardown
      children[0]!.stdin.emit(
        'error',
        Object.assign(new Error('write EPIPE'), { code: 'EPIPE', syscall: 'write' }),
      );

      // Scenario 2: EPIPE during destroy()
      injector.setArmed(true);
      expect(children).toHaveLength(2);
      injector.injectGamepad({ slot: 3, buttons: 0x4000, lt: 0, rt: 0, lx: 0, ly: 0, rx: 0, ry: 0 });
      expect(() => injector.destroy()).not.toThrow();
      children[1]!.stdin.emit(
        'error',
        Object.assign(new Error('write EPIPE'), { code: 'EPIPE', syscall: 'write' }),
      );

      await new Promise((resolve) => setTimeout(resolve, 100));

      expect(uncaught).toEqual([]);
      expect(injector.isArmed()).toBe(false);
      expect(children[0]!.kill).toHaveBeenCalledTimes(1);
      expect(children[1]!.kill).toHaveBeenCalledTimes(1);
    } finally {
      process.off('uncaughtException', onUncaught);
    }
  });

  it('guards PowerShell fallback stdin EPIPE and child error events, allowing clean respawn', async () => {
    const uncaught: Error[] = [];
    const onUncaught = (err: Error) => {
      uncaught.push(err);
    };
    process.on('uncaughtException', onUncaught);

    try {
      const children: ReturnType<typeof makeFakeWinChild>[] = [];
      const spawnFn = vi.fn(() => {
        const fake = makeFakeWinChild({
          shouldEpipe: (text) => children.length === 0 && text.includes('READY'),
        });
        children.push(fake);
        return fake.child;
      }) as unknown as typeof spawn;

      const injector = new RemoteInputInjector(undefined, {
        platform: 'win32',
        spawnFn,
        findRustBinary: () => null,
      });

      injector.setArmed(true);
      expect(children).toHaveLength(1);
      expect(children[0]!.child.listenerCount('error')).toBeGreaterThanOrEqual(1);
      expect(children[0]!.stdin.listenerCount('error')).toBeGreaterThanOrEqual(1);

      // Emit child spawn error -> must not crash and must reset internal helper reference
      children[0]!.child.emit('error', Object.assign(new Error('spawn powershell.exe ENOENT'), { code: 'ENOENT' }));

      // Subsequent input respawns cleanly
      expect(injector.injectKey({ code: 'KeyA', action: 'down' })).toBe(true);
      expect(children).toHaveLength(2);

      injector.destroy();
      await new Promise((resolve) => setTimeout(resolve, 100));

      expect(uncaught).toEqual([]);
    } finally {
      process.off('uncaughtException', onUncaught);
    }
  });

  it('probes Windows gamepad capability asynchronously with 60s cache and concurrent call coalescing', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-08T00:00:00Z'));

      const pendingCallbacks: Array<(error: Error | null, stdout: string, stderr: string) => void> = [];
      const execFileFn = vi.fn(
        (
          _file: string,
          _args: readonly string[],
          _opts: { timeout: number; windowsHide: boolean; encoding: 'utf8' },
          cb: (error: Error | null, stdout: string, stderr: string) => void,
        ) => {
          pendingCallbacks.push(cb);
        },
      );

      const injector = new RemoteInputInjector(undefined, {
        platform: 'win32',
        execFileFn,
        findRustBinary: () => 'C:\\fake\\balacopapo-remote-input.exe',
      });

      // Two concurrent calls must coalesce into a single async execFile('--probe')
      const p1 = injector.probeCapabilityAsync();
      const p2 = injector.probeCapabilityAsync();
      expect(execFileFn).toHaveBeenCalledTimes(1);
      expect(execFileFn).toHaveBeenCalledWith(
        'C:\\fake\\balacopapo-remote-input.exe',
        ['--probe'],
        { timeout: 1500, windowsHide: true, encoding: 'utf8' },
        expect.any(Function),
      );

      pendingCallbacks.shift()!(
        null,
        '{"mouseKeyboard":true,"gamepad":true,"gamepadBackend":"win32_vigem"}\n',
        '',
      );

      const [r1, r2] = await Promise.all([p1, p2]);
      expect(r1).toEqual({
        available: true,
        backend: 'win32_sendinput',
        gamepadAvailable: true,
        gamepadBackend: 'win32_vigem',
        helperBinaryFound: true,
        platform: 'win32',
      });
      expect(r2).toEqual(r1);

      // Within the 60s TTL, both async and sync probes reuse the cache without spawning
      vi.advanceTimersByTime(59_999);
      const cachedAsync = await injector.probeCapabilityAsync();
      const cachedSync = injector.probeCapability();
      expect(cachedAsync).toEqual(r1);
      expect(cachedSync).toEqual(r1);
      expect(execFileFn).toHaveBeenCalledTimes(1);

      // Once 60s elapse, async probe refreshes cleanly
      vi.advanceTimersByTime(2);
      const p3 = injector.probeCapabilityAsync();
      expect(execFileFn).toHaveBeenCalledTimes(2);
      pendingCallbacks.shift()!(
        null,
        '{"mouseKeyboard":true,"gamepad":false,"gamepadBackend":"none"}\n',
        '',
      );
      expect(await p3).toEqual({
        available: true,
        backend: 'win32_sendinput',
        gamepadAvailable: false,
        gamepadBackend: 'none',
        helperBinaryFound: true,
        platform: 'win32',
      });

      // forceRefresh bypasses the 60s cache immediately (used after driver installation)
      const p4 = injector.probeCapabilityAsync(true);
      expect(execFileFn).toHaveBeenCalledTimes(3);
      pendingCallbacks.shift()!(
        null,
        '{"mouseKeyboard":true,"gamepad":true,"gamepadBackend":"win32_vigem"}\n',
        '',
      );
      expect(await p4).toEqual({
        available: true,
        backend: 'win32_sendinput',
        gamepadAvailable: true,
        gamepadBackend: 'win32_vigem',
        helperBinaryFound: true,
        platform: 'win32',
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('accepts win32_winuhid and win32_winrt_injector backends from async --probe output', async () => {
    for (const expectedBackend of ['win32_winuhid', 'win32_winrt_injector'] as const) {
      const execFileFn = vi.fn(
        (
          _file: string,
          _args: readonly string[],
          _opts: { timeout: number; windowsHide: boolean; encoding: 'utf8' },
          cb: (err: Error | null, stdout: string, stderr: string) => void,
        ) => {
          cb(
            null,
            `{"mouseKeyboard":true,"gamepad":true,"gamepadBackend":"${expectedBackend}"}\n`,
            '',
          );
        },
      );
      const injector = new RemoteInputInjector(undefined, {
        platform: 'win32',
        execFileFn,
        findRustBinary: () => 'C:\\fake\\balacopapo-remote-input.exe',
      });
      await expect(injector.probeCapabilityAsync()).resolves.toEqual({
        available: true,
        backend: 'win32_sendinput',
        gamepadAvailable: true,
        gamepadBackend: expectedBackend,
        helperBinaryFound: true,
        platform: 'win32',
      });
    }
  });
});
