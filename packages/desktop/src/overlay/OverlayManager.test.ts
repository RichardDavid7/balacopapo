import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockState = vi.hoisted(() => {
  const displays = [
    { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 },
    { id: 2, bounds: { x: 1920, y: 0, width: 2560, height: 1440 }, scaleFactor: 1.25 },
  ];

  const windows: Array<{
    options: Record<string, unknown>;
    visible: boolean;
    destroyed: boolean;
    bounds: { x: number; y: number; width: number; height: number };
    executedJs: string[];
    listeners: Record<string, Array<(...args: unknown[]) => void>>;
    webContentsListeners: Record<string, Array<(...args: unknown[]) => void>>;
    showInactive: ReturnType<typeof vi.fn>;
    hide: ReturnType<typeof vi.fn>;
    setBounds: ReturnType<typeof vi.fn>;
    setAlwaysOnTop: ReturnType<typeof vi.fn>;
    setIgnoreMouseEvents: ReturnType<typeof vi.fn>;
    setFocusable: ReturnType<typeof vi.fn>;
    setVisibleOnAllWorkspaces: ReturnType<typeof vi.fn>;
    blur: ReturnType<typeof vi.fn>;
    destroy: ReturnType<typeof vi.fn>;
    loadURL: ReturnType<typeof vi.fn>;
    isVisible: () => boolean;
    isDestroyed: () => boolean;
    on: (ev: string, cb: (...args: unknown[]) => void) => void;
    webContents: {
      once: (ev: string, cb: (...args: unknown[]) => void) => void;
      executeJavaScript: ReturnType<typeof vi.fn>;
    };
    triggerReady: () => void;
  }> = [];

  const nativePointer = {
    available: true,
    updateState: vi.fn(),
    sendPing: vi.fn<(ping: unknown) => boolean>(() => true),
    clear: vi.fn(() => true),
    destroy: vi.fn(),
  };

  return { displays, windows, nativePointer };
});

vi.mock('electron', () => {
  class MockBrowserWindow {
    options: Record<string, unknown>;
    visible = false;
    destroyed = false;
    bounds: { x: number; y: number; width: number; height: number };
    executedJs: string[] = [];
    listeners: Record<string, Array<(...args: unknown[]) => void>> = {};
    webContentsListeners: Record<string, Array<(...args: unknown[]) => void>> = {};
    showInactive = vi.fn(() => {
      this.visible = true;
    });
    hide = vi.fn(() => {
      this.visible = false;
    });
    setBounds = vi.fn((next: { x: number; y: number; width: number; height: number }) => {
      this.bounds = { ...next };
    });
    setAlwaysOnTop = vi.fn();
    setIgnoreMouseEvents = vi.fn();
    setFocusable = vi.fn();
    setVisibleOnAllWorkspaces = vi.fn();
    blur = vi.fn();
    destroy = vi.fn(() => {
      this.destroyed = true;
    });
    loadURL = vi.fn(() => Promise.resolve());
    webContents = {
      once: (ev: string, cb: (...args: unknown[]) => void) => {
        if (!this.webContentsListeners[ev]) this.webContentsListeners[ev] = [];
        this.webContentsListeners[ev].push(cb);
      },
      executeJavaScript: vi.fn((js: string) => {
        this.executedJs.push(js);
        return Promise.resolve();
      }),
    };

    constructor(opts: Record<string, unknown>) {
      this.options = opts;
      this.bounds = {
        x: Number(opts.x ?? 0),
        y: Number(opts.y ?? 0),
        width: Number(opts.width ?? 0),
        height: Number(opts.height ?? 0),
      };
      mockState.windows.push(this);
    }

    isVisible(): boolean {
      return this.visible;
    }

    isDestroyed(): boolean {
      return this.destroyed;
    }

    on(ev: string, cb: (...args: unknown[]) => void): void {
      if (!this.listeners[ev]) this.listeners[ev] = [];
      this.listeners[ev].push(cb);
    }

    triggerReady(): void {
      const cbs = this.webContentsListeners['did-finish-load'] ?? [];
      for (const cb of cbs) cb();
    }
  }

  return {
    BrowserWindow: MockBrowserWindow,
    screen: {
      getAllDisplays: () => mockState.displays,
      getPrimaryDisplay: () => mockState.displays[0],
    },
  };
});

vi.mock('./NativePointerOverlay', () => ({
  toPhysicalDisplayBounds: (
    logical: { x: number; y: number; width: number; height: number },
    scaleFactor: number,
  ) => ({
    x: Math.round(logical.x * scaleFactor),
    y: Math.round(logical.y * scaleFactor),
    width: Math.round(logical.width * scaleFactor),
    height: Math.round(logical.height * scaleFactor),
    scaleFactor,
  }),
  NativePointerOverlay: class {
    isAvailable(): boolean {
      return mockState.nativePointer.available;
    }
    updateState(enabled: boolean, bounds: unknown): void {
      mockState.nativePointer.updateState(enabled, bounds);
    }
    sendPing(ping: unknown): boolean {
      return mockState.nativePointer.sendPing(ping);
    }
    clear(): boolean {
      return mockState.nativePointer.clear();
    }
    destroy(): void {
      mockState.nativePointer.destroy();
    }
  },
}));

import { OverlayManager, isNativeWaylandOverlayUnsupported } from './OverlayManager';
import { OVERLAY_SHELL_HTML } from './overlayHtml';
import type { OverlaySoundboardItem } from './types';

function makeClip(i: number): OverlaySoundboardItem {
  return {
    id: `clip-${i}`,
    soundId: `sound-${i}`,
    name: `Airhorn ${i}`,
    emoji: '📣',
    senderName: `User ${i}`,
  };
}

function lastDispatchedPayloads(executedJs: string[], fnName: '__overlaySetConfig' | '__overlayDispatch'): unknown[] {
  const prefix = `window.${fnName} && window.${fnName}(`;
  return executedJs
    .filter((code) => code.startsWith(prefix))
    .map((code) => JSON.parse(code.slice(prefix.length, -2)));
}

describe('OverlayManager (M4a)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-06T00:00:00Z'));
    vi.stubEnv('XDG_SESSION_TYPE', '');
    vi.stubEnv('WAYLAND_DISPLAY', '');
    mockState.windows.length = 0;
    mockState.nativePointer.available = true;
    mockState.nativePointer.updateState.mockClear();
    mockState.nativePointer.sendPing.mockClear();
    mockState.nativePointer.clear.mockClear();
    mockState.nativePointer.destroy.mockClear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it('keeps overlay visible across long soundboard playback and hides only when clips become empty', () => {
    const mgr = new OverlayManager();
    mgr.dispatch({ kind: 'soundboard_update', clips: [makeClip(1)] });

    expect(mockState.windows).toHaveLength(1);
    const win = mockState.windows[0]!;
    win.triggerReady();

    expect(win.showInactive).toHaveBeenCalledTimes(1);
    expect(win.isVisible()).toBe(true);

    // Must remain visible far past the legacy 3.6s toast timeout
    vi.advanceTimersByTime(30_000);
    expect(win.hide).not.toHaveBeenCalled();
    expect(win.isVisible()).toBe(true);

    // Clearing clips hides the window cleanly
    mgr.dispatch({ kind: 'soundboard_update', clips: [] });
    expect(win.hide).toHaveBeenCalledTimes(1);
    expect(win.isVisible()).toBe(false);
    mgr.destroy();
  });

  it('sanitizes soundboard_update by capping at 10 clips and clamping field lengths', () => {
    const mgr = new OverlayManager();
    const clips: OverlaySoundboardItem[] = Array.from({ length: 14 }, (_, i) => ({
      id: `id-${i}-` + 'x'.repeat(80),
      soundId: `sid-${i}-` + 'y'.repeat(80),
      name: `name-${i}-` + 'n'.repeat(80),
      emoji: '🎵'.repeat(20),
      senderName: `sender-${i}-` + 's'.repeat(80),
    }));

    mgr.dispatch({ kind: 'soundboard_update', clips });
    const win = mockState.windows[0]!;
    win.triggerReady();

    const events = lastDispatchedPayloads(win.executedJs, '__overlayDispatch') as Array<{
      kind: string;
      clips: OverlaySoundboardItem[];
    }>;
    expect(events).toHaveLength(1);
    expect(events[0]!.clips).toHaveLength(10);
    expect(events[0]!.clips[0]!.id.length).toBe(64);
    expect(events[0]!.clips[0]!.soundId.length).toBe(64);
    expect(events[0]!.clips[0]!.name.length).toBe(48);
    expect(events[0]!.clips[0]!.emoji.length).toBe(16);
    expect(events[0]!.clips[0]!.senderName.length).toBe(48);
    mgr.destroy();
  });

  it('respects showSoundboard: false on dispatch and hides when disabled mid-playback', () => {
    const mgr = new OverlayManager();
    mgr.setConfig({ showSoundboard: false });
    mgr.dispatch({ kind: 'soundboard_update', clips: [makeClip(1)] });
    expect(mockState.windows).toHaveLength(0);

    // Re-enable, show clip, then disable while active
    mgr.setConfig({ showSoundboard: true });
    mgr.dispatch({ kind: 'soundboard_update', clips: [makeClip(1)] });
    const win = mockState.windows[0]!;
    win.triggerReady();
    expect(win.isVisible()).toBe(true);

    mgr.setConfig({ showSoundboard: false });
    expect(win.hide).toHaveBeenCalledTimes(1);
    expect(win.isVisible()).toBe(false);
    mgr.destroy();
  });

  it('suppresses toasts in compactMode while keeping soundboard_update visible', () => {
    const mgr = new OverlayManager();
    mgr.setConfig({ compactMode: true });

    mgr.dispatch({ kind: 'toast', title: 'Joined', category: 'join_leave' });
    expect(mockState.windows).toHaveLength(0);

    mgr.dispatch({ kind: 'soundboard_update', clips: [makeClip(1)] });
    expect(mockState.windows).toHaveLength(1);
    const win = mockState.windows[0]!;
    win.triggerReady();
    expect(win.isVisible()).toBe(true);

    const configs = lastDispatchedPayloads(win.executedJs, '__overlaySetConfig') as Array<Record<string, unknown>>;
    expect(configs.at(-1)).toMatchObject({ compactMode: true, showSoundboard: true });
    mgr.destroy();
  });

  it('clamps scale, alertDurationMs, and opacity, and validates styleVariant', () => {
    const mgr = new OverlayManager();
    mgr.setConfig({
      styleVariant: 'solid',
      scale: 2.5,
      alertDurationMs: 12000,
      opacity: 0.1,
    });
    mgr.dispatch({ kind: 'soundboard_update', clips: [makeClip(1)] });
    const win = mockState.windows[0]!;
    win.triggerReady();

    let configs = lastDispatchedPayloads(win.executedJs, '__overlaySetConfig') as Array<Record<string, unknown>>;
    expect(configs.at(-1)).toMatchObject({
      styleVariant: 'solid',
      scale: 1.5,
      alertDurationMs: 8000,
      opacity: 0.2,
    });

    // Lower bounds + invalid styleVariant ignored
    mgr.setConfig({
      styleVariant: 'bogus' as 'pill',
      scale: 0.2,
      alertDurationMs: 500,
      opacity: 1.5,
    });
    configs = lastDispatchedPayloads(win.executedJs, '__overlaySetConfig') as Array<Record<string, unknown>>;
    expect(configs.at(-1)).toMatchObject({
      styleVariant: 'solid',
      scale: 0.75,
      alertDurationMs: 2000,
      opacity: 1,
    });
    mgr.destroy();
  });

  it('uses Math.max toastHideDeadline and never hides while soundboard, speakers, or remote control are active', () => {
    const mgr = new OverlayManager();
    mockState.nativePointer.available = false; // Route pointer_ping through BrowserWindow
    mgr.setConfig({ alertDurationMs: 7000 });

    // Long toast sets deadline to +7300ms
    mgr.dispatch({ kind: 'toast', title: 'Moved', category: 'moved' });
    const win = mockState.windows[0]!;
    win.triggerReady();
    expect(win.isVisible()).toBe(true);

    // 100ms later, a shorter pointer_ping (+3600ms) must NOT shorten the 7300ms deadline
    vi.advanceTimersByTime(100);
    mgr.dispatch({ kind: 'pointer_ping', x: 0.5, y: 0.5, senderName: 'Ana', color: '#34d399' });

    vi.advanceTimersByTime(4000);
    expect(win.hide).not.toHaveBeenCalled();

    // Remaining ~3200ms passes -> now hides
    vi.advanceTimersByTime(3300);
    expect(win.hide).toHaveBeenCalledTimes(1);

    // Toast finishing while soundboard is active must NOT hide
    mgr.dispatch({ kind: 'soundboard_update', clips: [makeClip(2)] });
    mgr.dispatch({ kind: 'toast', title: 'Joined', category: 'join_leave' });
    vi.advanceTimersByTime(8000);
    expect(win.hide).toHaveBeenCalledTimes(1); // still 1, not hidden again
    expect(win.isVisible()).toBe(true);

    // Clearing soundboard now hides
    mgr.dispatch({ kind: 'soundboard_update', clips: [] });
    expect(win.hide).toHaveBeenCalledTimes(2);
    mgr.destroy();
  });

  it('separates userDisplayId and shareDisplayId for live setBounds and native pointer priority', () => {
    const mgr = new OverlayManager({ platform: 'win32' });

    // Screen share starts on display 2; userDisplayId is null -> compact corner HUD on display 2
    // (because nativePointer handles full-screen pings), while native pointer uses full display 2
    mgr.setTargetDisplayId('2');
    mgr.dispatch({ kind: 'soundboard_update', clips: [makeClip(1)] });
    const win = mockState.windows[0]!;
    win.triggerReady();

    expect(win.bounds).toEqual({ x: 1920, y: 0, width: 480, height: 440 });
    expect(mockState.nativePointer.updateState).toHaveBeenLastCalledWith(
      true,
      expect.objectContaining({ x: 2400, width: 3200, scaleFactor: 1.25 }),
    );

    // User pins HUD to display 1 via setConfig -> immediate setBounds to display 1 corner,
    // while native pointer stays on shareDisplayId (display 2)!
    mgr.setConfig({ displayId: '1', corner: 'bottom-right' });
    expect(win.setBounds).toHaveBeenLastCalledWith({ x: 1440, y: 639, width: 480, height: 440 });
    expect(mockState.nativePointer.updateState).toHaveBeenLastCalledWith(
      true,
      expect.objectContaining({ x: 2400, width: 3200, scaleFactor: 1.25 }),
    );

    // Subsequent screen share target update must NOT override userDisplayId on the HUD
    mgr.setTargetDisplayId('2');
    expect(win.bounds).toEqual({ x: 1440, y: 639, width: 480, height: 440 });

    // Setting displayId back to null falls back HUD to shareDisplayId (display 2)
    mgr.setConfig({ displayId: null, corner: 'top-left' });
    expect(win.setBounds).toHaveBeenLastCalledWith({ x: 1920, y: 0, width: 480, height: 440 });

    // Without native pointer helper, overlay uses full monitor bounds (1px shy of height)
    mockState.nativePointer.available = false;
    mgr.setConfig({ corner: 'top-right' });
    expect(win.setBounds).toHaveBeenLastCalledWith({ x: 1920, y: 0, width: 2560, height: 1439 });
    mgr.destroy();
  });

  it('suspends Chromium overlay window recreation during GPU TDR recovery grace window', () => {
    const mgr = new OverlayManager();
    mgr.dispatch({ kind: 'soundboard_update', clips: [makeClip(1)] });
    expect(mockState.windows).toHaveLength(1);
    const firstWin = mockState.windows[0]!;
    firstWin.triggerReady();

    mgr.suspendAfterGpuCrash(10_000);
    expect(firstWin.destroy).toHaveBeenCalledTimes(1);

    // Dispatches during the cooldown must not respawn a transparent BrowserWindow
    mgr.dispatch({ kind: 'soundboard_update', clips: [makeClip(2)] });
    expect(mockState.windows).toHaveLength(1);

    // After cooldown expires, overlay resumes normally
    vi.advanceTimersByTime(10_001);
    mgr.dispatch({ kind: 'soundboard_update', clips: [makeClip(3)] });
    expect(mockState.windows).toHaveLength(2);
    mgr.destroy();
  });

  it('ships soundboard layer, style variants, scale, and dynamic toast duration in overlayHtml', () => {
    const speakersIdx = OVERLAY_SHELL_HTML.indexOf('<div id="layer-speakers"></div>');
    const sbIdx = OVERLAY_SHELL_HTML.indexOf('<div id="layer-soundboard"></div>');
    const toastsIdx = OVERLAY_SHELL_HTML.indexOf('<div id="layer-toasts"></div>');

    expect(speakersIdx).toBeGreaterThan(-1);
    expect(sbIdx).toBeGreaterThan(speakersIdx);
    expect(toastsIdx).toBeGreaterThan(sbIdx);
    expect(OVERLAY_SHELL_HTML).toContain('data-style="solid"');
    expect(OVERLAY_SHELL_HTML).toContain('data-style="minimal"');
    expect(OVERLAY_SHELL_HTML).toContain('.soundboard-pill');
    expect(OVERLAY_SHELL_HTML).toContain('transform-origin: bottom right');
    expect(OVERLAY_SHELL_HTML).toContain("ev.kind === 'soundboard_update'");
    // Pointer ping retains fixed 3.2s CSS fadeout and 3300ms removal
    expect(OVERLAY_SHELL_HTML).toContain('animation: fadeout 3.2s ease-out forwards;');
    expect(OVERLAY_SHELL_HTML).toContain('setTimeout(function() { el.remove(); }, 3300);');
  });

  it('calls setIgnoreMouseEvents(true) without { forward: true } to avoid continuous Windows cursor polling', () => {
    const mgr = new OverlayManager();
    mgr.dispatch({ kind: 'soundboard_update', clips: [makeClip(1)] });

    expect(mockState.windows).toHaveLength(1);
    const win = mockState.windows[0]!;
    expect(win.setIgnoreMouseEvents).toHaveBeenCalledTimes(1);
    expect(win.setIgnoreMouseEvents).toHaveBeenCalledWith(true);
    expect(win.setIgnoreMouseEvents.mock.calls[0]).toEqual([true]);
    mgr.destroy();
  });

  it('suppresses broken xdg_toplevel overlay on native Wayland while keeping compact toolbar overlay on X11/XWayland', () => {
    mockState.nativePointer.available = false;

    expect(
      isNativeWaylandOverlayUnsupported('linux', { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0' }, []),
    ).toBe(true);
    expect(
      isNativeWaylandOverlayUnsupported(
        'linux',
        { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0', BALACOPAPO_DISABLE_WAYLAND: '1' },
        [],
      ),
    ).toBe(false);
    expect(
      isNativeWaylandOverlayUnsupported('linux', { XDG_SESSION_TYPE: 'x11', DISPLAY: ':0' }, []),
    ).toBe(false);

    const waylandMgr = new OverlayManager({
      platform: 'linux',
      env: { XDG_SESSION_TYPE: 'wayland', WAYLAND_DISPLAY: 'wayland-0' },
      argv: [],
    });
    waylandMgr.dispatch({ kind: 'soundboard_update', clips: [makeClip(1)] });
    expect(mockState.windows).toHaveLength(0);
    waylandMgr.destroy();

    const linuxMgr = new OverlayManager({
      platform: 'linux',
      env: { XDG_SESSION_TYPE: 'x11', DISPLAY: ':0' },
      argv: [],
    });
    linuxMgr.dispatch({ kind: 'soundboard_update', clips: [makeClip(1)] });
    expect(mockState.windows).toHaveLength(1);
    const linuxWin = mockState.windows[0]!;
    expect(linuxWin.options.type).toBe('toolbar');
    expect(linuxWin.options.skipTaskbar).toBe(true);
    expect(linuxWin.options.focusable).toBe(false);
    expect(linuxWin.options.width).toBe(480);
    expect(linuxWin.options.height).toBe(440);
    expect(linuxWin.setFocusable).toHaveBeenCalledWith(false);
    // Simulate a WM trying to focus the overlay: must blur immediately
    for (const cb of linuxWin.listeners['focus'] ?? []) cb();
    expect(linuxWin.blur).toHaveBeenCalledTimes(1);

    // On showInactive, Linux reapplies corner bounds so KWin smart-placement cannot center it
    linuxWin.triggerReady();
    expect(linuxWin.setBounds).toHaveBeenLastCalledWith({ x: 0, y: 0, width: 480, height: 440 });

    // Expanding to full monitor only when a pointer_ping needs full-screen coordinates,
    // and shrinking back to the compact corner box on pointer_clear.
    linuxMgr.dispatch({
      kind: 'pointer_ping',
      x: 0.5,
      y: 0.5,
      senderName: 'Alice',
      color: '#7c3aed',
    });
    expect(linuxWin.setBounds).toHaveBeenCalledWith({ x: 0, y: 0, width: 1920, height: 1079 });

    linuxMgr.dispatch({ kind: 'pointer_clear' });
    expect(linuxWin.setBounds).toHaveBeenLastCalledWith({ x: 0, y: 0, width: 480, height: 440 });
    linuxMgr.destroy();
  });
});
