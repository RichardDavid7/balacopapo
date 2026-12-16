import { describe, it, expect, vi, afterEach } from 'vitest';
import { detectClientKind, getDesktopDeviceId } from './clientKind';

afterEach(() => {
  vi.unstubAllGlobals();
  delete (window as { backspace?: unknown }).backspace;
  window.localStorage.removeItem('balacopapo_desktop_device_id');
});

describe('detectClientKind', () => {
  it('reports desktop under the Electron bridge', () => {
    (window as { backspace?: unknown }).backspace = { platform: 'darwin' };
    expect(detectClientKind()).toBe('desktop');
  });
  it('reports mobile on a small viewport and web otherwise', () => {
    vi.stubGlobal('innerWidth', 500);
    expect(detectClientKind()).toBe('mobile');
    vi.stubGlobal('innerWidth', 1200);
    expect(detectClientKind()).toBe('web');
  });
});

describe('getDesktopDeviceId', () => {
  it('returns undefined outside Electron so browser tabs never evict each other', () => {
    expect(getDesktopDeviceId()).toBeUndefined();
  });

  it('generates and persists a stable deviceId under Electron', () => {
    (window as { backspace?: unknown }).backspace = { platform: 'win32' };
    const first = getDesktopDeviceId();
    const second = getDesktopDeviceId();
    expect(first).toBeTruthy();
    expect(first).toBe(second);
    expect(first).toMatch(/^[a-zA-Z0-9_-]{8,64}$/);
  });
});
