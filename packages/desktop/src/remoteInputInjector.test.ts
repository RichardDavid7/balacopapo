import { describe, expect, it, vi } from 'vitest';
import {
  computeVirtualDesktopBounds,
  DOM_CODE_TO_WIN32_VK,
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

    expect(domCodeToX11Keysym('KeyW')).toBe('w');
    expect(domCodeToX11Keysym('Digit5')).toBe('5');
    expect(domCodeToX11Keysym('F11')).toBe('F11');
    expect(domCodeToX11Keysym('Enter')).toBe('Return');
    expect(domCodeToX11Keysym('ShiftLeft')).toBe('Shift_L');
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
});
