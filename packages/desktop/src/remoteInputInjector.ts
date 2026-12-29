import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { app, screen } from 'electron';
import { parseHwndFromSourceId } from './winProcessAudio';

export const DEFAULT_KEY_HOLD_WATCHDOG_MS = 3_500;
export const GAMEPAD_PROBE_CACHE_TTL_MS = 60_000;

export type ExecFileProbeFn = (
  file: string,
  args: readonly string[],
  options: { timeout: number; windowsHide: boolean; encoding: 'utf8' },
  callback: (error: Error | null, stdout: string, stderr: string) => void,
) => unknown;

export interface RemoteMouseInputEvent {
  x: number;
  y: number;
  action: 'move' | 'move_rel' | 'down' | 'up' | 'wheel';
  button?: number;
  deltaY?: number;
  dx?: number;
  dy?: number;
  relative?: boolean;
}

export interface RemoteKeyInputEvent {
  code: string;
  action: 'down' | 'up';
}

export type GamepadSlot = 1 | 2 | 3 | 4;

export interface RemoteGamepadInputEvent {
  slot: GamepadSlot;
  buttons: number;
  lt: number;
  rt: number;
  lx: number;
  ly: number;
  rx: number;
  ry: number;
}

export type GamepadBackendKind = 'win32_winuhid' | 'win32_vigem' | 'win32_winrt_injector' | 'none';

export interface RemoteInputCapability {
  available: boolean;
  backend: 'win32_sendinput' | 'linux_xdotool' | 'linux_ydotool' | 'none';
  gamepadAvailable?: boolean;
  gamepadBackend?: GamepadBackendKind;
  helperBinaryFound?: boolean;
  platform?: NodeJS.Platform;
}

export interface DisplayRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

/**
 * Maps normalized `[0..1]` video coordinates to absolute desktop pixel coordinates
 * on `targetDisplay`, and to Windows `MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK`
 * `[0..65535]` coordinates across `virtualDesktop`.
 */
export function mapNormalizedToScreen(
  x: number,
  y: number,
  targetDisplay: DisplayRect,
  virtualDesktop: DisplayRect,
): { pixelX: number; pixelY: number; absX: number; absY: number } {
  const nx = clamp01(x);
  const ny = clamp01(y);
  const pixelX = Math.round(targetDisplay.x + nx * Math.max(1, targetDisplay.width - 1));
  const pixelY = Math.round(targetDisplay.y + ny * Math.max(1, targetDisplay.height - 1));

  const vdW = Math.max(1, virtualDesktop.width - 1);
  const vdH = Math.max(1, virtualDesktop.height - 1);
  const absX = Math.max(0, Math.min(65535, Math.round(((pixelX - virtualDesktop.x) * 65535) / vdW)));
  const absY = Math.max(0, Math.min(65535, Math.round(((pixelY - virtualDesktop.y) * 65535) / vdH)));

  return { pixelX, pixelY, absX, absY };
}

export function computeVirtualDesktopBounds(displays: DisplayRect[]): DisplayRect {
  if (displays.length === 0) return { x: 0, y: 0, width: 1920, height: 1080 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const d of displays) {
    if (d.x < minX) minX = d.x;
    if (d.y < minY) minY = d.y;
    if (d.x + d.width > maxX) maxX = d.x + d.width;
    if (d.y + d.height > maxY) maxY = d.y + d.height;
  }
  return { x: minX, y: minY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) };
}

/** DOM KeyboardEvent.code → Windows Virtual-Key (VK_*) mapping. */
export const DOM_CODE_TO_WIN32_VK: Record<string, number> = {
  // Letters A–Z
  KeyA: 0x41, KeyB: 0x42, KeyC: 0x43, KeyD: 0x44, KeyE: 0x45, KeyF: 0x46, KeyG: 0x47,
  KeyH: 0x48, KeyI: 0x49, KeyJ: 0x4a, KeyK: 0x4b, KeyL: 0x4c, KeyM: 0x4d, KeyN: 0x4e,
  KeyO: 0x4f, KeyP: 0x50, KeyQ: 0x51, KeyR: 0x52, KeyS: 0x53, KeyT: 0x54, KeyU: 0x55,
  KeyV: 0x56, KeyW: 0x57, KeyX: 0x58, KeyY: 0x59, KeyZ: 0x5a,
  // Digits 0–9
  Digit0: 0x30, Digit1: 0x31, Digit2: 0x32, Digit3: 0x33, Digit4: 0x34,
  Digit5: 0x35, Digit6: 0x36, Digit7: 0x37, Digit8: 0x38, Digit9: 0x39,
  // Function keys
  F1: 0x70, F2: 0x71, F3: 0x72, F4: 0x73, F5: 0x74, F6: 0x75,
  F7: 0x76, F8: 0x77, F9: 0x78, F10: 0x79, F11: 0x7a, F12: 0x7b,
  F13: 0x7c, F14: 0x7d, F15: 0x7e, F16: 0x7f, F17: 0x80, F18: 0x81,
  F19: 0x82, F20: 0x83, F21: 0x84, F22: 0x85, F23: 0x86, F24: 0x87,
  // Modifiers
  ShiftLeft: 0xa0, ShiftRight: 0xa1,
  ControlLeft: 0xa2, ControlRight: 0xa3,
  AltLeft: 0xa4, AltRight: 0xa5,
  MetaLeft: 0x5b, MetaRight: 0x5c,
  // Special / Navigation
  Backspace: 0x08, Tab: 0x09, Enter: 0x0d, NumpadEnter: 0x0d,
  CapsLock: 0x14, Escape: 0x1b, Space: 0x20,
  PageUp: 0x21, PageDown: 0x22, End: 0x23, Home: 0x24,
  ArrowLeft: 0x25, ArrowUp: 0x26, ArrowRight: 0x27, ArrowDown: 0x28,
  Insert: 0x2d, Delete: 0x2e,
  // Punctuation
  Semicolon: 0xba, Equal: 0xbb, Comma: 0xbc, Minus: 0xbd, Period: 0xbe,
  Slash: 0xbf, Backquote: 0xc0, BracketLeft: 0xdb, Backslash: 0xdc,
  BracketRight: 0xdd, Quote: 0xde,
  // Numpad
  Numpad0: 0x60, Numpad1: 0x61, Numpad2: 0x62, Numpad3: 0x63, Numpad4: 0x64,
  Numpad5: 0x65, Numpad6: 0x66, Numpad7: 0x67, Numpad8: 0x68, Numpad9: 0x69,
  NumpadMultiply: 0x6a, NumpadAdd: 0x6b, NumpadSubtract: 0x6d,
  NumpadDecimal: 0x6e, NumpadDivide: 0x6f,
  // Locks / Print
  NumLock: 0x90, ScrollLock: 0x91, PrintScreen: 0x2c,
};

export function findRemoteInputBinary(platform: NodeJS.Platform = process.platform): string | null {
  if (platform !== 'win32') return null;
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath ?? '';
  const packaged = Boolean((app as { isPackaged?: boolean } | undefined)?.isPackaged);
  const candidates: string[] = [];
  if (resourcesPath) {
    candidates.push(path.join(resourcesPath, 'bin', 'balacopapo-remote-input.exe'));
  }
  if (!packaged) {
    candidates.push(path.resolve(__dirname, '..', 'resources', 'bin', 'balacopapo-remote-input.exe'));
    candidates.push(
      path.resolve(__dirname, '..', '..', '..', 'clients', 'remote-input-helper', 'target', 'release', 'balacopapo-remote-input.exe'),
    );
    candidates.push(
      path.resolve(__dirname, '..', '..', '..', 'clients', 'remote-input-helper', 'target', 'debug', 'balacopapo-remote-input.exe'),
    );
  }
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      // ignore fs errors
    }
  }
  return null;
}

/** DOM KeyboardEvent.code → X11 keysym name (for xdotool). */
export const DOM_CODE_TO_X11_KEYSYM: Record<string, string> = {
  Backspace: 'BackSpace', Tab: 'Tab', Enter: 'Return', NumpadEnter: 'KP_Enter',
  Escape: 'Escape', Space: 'space', CapsLock: 'Caps_Lock',
  ShiftLeft: 'Shift_L', ShiftRight: 'Shift_R',
  ControlLeft: 'Control_L', ControlRight: 'Control_R',
  AltLeft: 'Alt_L', AltRight: 'Alt_R',
  MetaLeft: 'Super_L', MetaRight: 'Super_R',
  PageUp: 'Prior', PageDown: 'Next', End: 'End', Home: 'Home',
  ArrowLeft: 'Left', ArrowUp: 'Up', ArrowRight: 'Right', ArrowDown: 'Down',
  Insert: 'Insert', Delete: 'Delete',
  Semicolon: 'semicolon', Equal: 'equal', Comma: 'comma', Minus: 'minus', Period: 'period',
  Slash: 'slash', Backquote: 'grave', BracketLeft: 'bracketleft', Backslash: 'backslash',
  BracketRight: 'bracketright', Quote: 'apostrophe',
};

export function domCodeToX11Keysym(code: string): string | null {
  if (code in DOM_CODE_TO_X11_KEYSYM) return DOM_CODE_TO_X11_KEYSYM[code]!;
  if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^F([1-9]|1[0-2])$/.test(code)) return code;
  return null;
}

/** DOM KeyboardEvent.code → Linux evdev keycode (for Wayland `ydotool key <code>:<1|0>`). */
export const DOM_CODE_TO_LINUX_EVDEV: Record<string, number> = {
  Escape: 1,
  Digit1: 2, Digit2: 3, Digit3: 4, Digit4: 5, Digit5: 6,
  Digit6: 7, Digit7: 8, Digit8: 9, Digit9: 10, Digit0: 11,
  Minus: 12, Equal: 13, Backspace: 14, Tab: 15,
  KeyQ: 16, KeyW: 17, KeyE: 18, KeyR: 19, KeyT: 20, KeyY: 21, KeyU: 22, KeyI: 23, KeyO: 24, KeyP: 25,
  BracketLeft: 26, BracketRight: 27, Enter: 28, ControlLeft: 29,
  KeyA: 30, KeyS: 31, KeyD: 32, KeyF: 33, KeyG: 34, KeyH: 35, KeyJ: 36, KeyK: 37, KeyL: 38,
  Semicolon: 39, Quote: 40, Backquote: 41, ShiftLeft: 42, Backslash: 43,
  KeyZ: 44, KeyX: 45, KeyC: 46, KeyV: 47, KeyB: 48, KeyN: 49, KeyM: 50,
  Comma: 51, Period: 52, Slash: 53, ShiftRight: 54, NumpadMultiply: 55,
  AltLeft: 56, Space: 57, CapsLock: 58,
  F1: 59, F2: 60, F3: 61, F4: 62, F5: 63, F6: 64, F7: 65, F8: 66, F9: 67, F10: 68,
  Numpad7: 71, Numpad8: 72, Numpad9: 73, NumpadSubtract: 74,
  Numpad4: 75, Numpad5: 76, Numpad6: 77, NumpadAdd: 78,
  Numpad1: 79, Numpad2: 80, Numpad3: 81, Numpad0: 82, NumpadDecimal: 83,
  F11: 87, F12: 88,
  NumpadEnter: 96, ControlRight: 97, NumpadDivide: 98, AltRight: 100,
  Home: 102, ArrowUp: 103, PageUp: 104, ArrowLeft: 105, ArrowRight: 106,
  End: 107, ArrowDown: 108, PageDown: 109, Insert: 110, Delete: 111,
  MetaLeft: 125, MetaRight: 126,
};

export function domCodeToLinuxEvdev(code: string): number | null {
  return code in DOM_CODE_TO_LINUX_EVDEV ? DOM_CODE_TO_LINUX_EVDEV[code]! : null;
}

const WIN32_HELPER_SCRIPT = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class BpSendInput {
  [StructLayout(LayoutKind.Sequential)]
  struct INPUT {
    public uint type;
    public InputUnion u;
  }

  [StructLayout(LayoutKind.Explicit)]
  struct InputUnion {
    [FieldOffset(0)] public MOUSEINPUT mi;
    [FieldOffset(0)] public KEYBDINPUT ki;
  }

  [StructLayout(LayoutKind.Sequential)]
  struct MOUSEINPUT {
    public int dx;
    public int dy;
    public uint mouseData;
    public uint dwFlags;
    public uint time;
    public IntPtr dwExtraInfo;
  }

  [StructLayout(LayoutKind.Sequential)]
  struct KEYBDINPUT {
    public ushort wVk;
    public ushort wScan;
    public uint dwFlags;
    public uint time;
    public IntPtr dwExtraInfo;
  }

  [DllImport("user32.dll", SetLastError = true)]
  static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

  [DllImport("user32.dll")]
  static extern uint MapVirtualKey(uint uCode, uint uMapType);

  public static void MouseMove(int absX, int absY) {
    var inp = new INPUT[1];
    inp[0].type = 0;
    inp[0].u.mi.dx = absX;
    inp[0].u.mi.dy = absY;
    inp[0].u.mi.dwFlags = 0x0001 | 0x8000 | 0x4000;
    SendInput(1, inp, Marshal.SizeOf(typeof(INPUT)));
  }

  public static void MouseButton(int btn, bool down) {
    uint flag = 0;
    if (btn == 0) flag = down ? 0x0002u : 0x0004u;
    else if (btn == 2) flag = down ? 0x0008u : 0x0010u;
    else if (btn == 1) flag = down ? 0x0020u : 0x0040u;
    if (flag == 0) return;
    var inp = new INPUT[1];
    inp[0].type = 0;
    inp[0].u.mi.dwFlags = flag;
    SendInput(1, inp, Marshal.SizeOf(typeof(INPUT)));
  }

  public static void MouseWheel(int delta) {
    var inp = new INPUT[1];
    inp[0].type = 0;
    inp[0].u.mi.mouseData = unchecked((uint)delta);
    inp[0].u.mi.dwFlags = 0x0800;
    SendInput(1, inp, Marshal.SizeOf(typeof(INPUT)));
  }

  public static void Key(ushort vk, bool down) {
    var inp = new INPUT[1];
    inp[0].type = 1;
    inp[0].u.ki.wVk = vk;
    inp[0].u.ki.wScan = (ushort)MapVirtualKey(vk, 0);
    uint flags = down ? 0u : 0x0002u;
    if (vk == 0x21 || vk == 0x22 || vk == 0x23 || vk == 0x24 || vk == 0x25 || vk == 0x26 || vk == 0x27 || vk == 0x28 || vk == 0x2d || vk == 0x2e || vk == 0x5b || vk == 0x5c || vk == 0xa3 || vk == 0xa5) {
      flags |= 0x0001u;
    }
    inp[0].u.ki.dwFlags = flags;
    SendInput(1, inp, Marshal.SizeOf(typeof(INPUT)));
  }
}
"@
[Console]::In.ReadLine() | Out-Null
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $parts = $line.Split(' ')
  if ($parts.Length -eq 0) { continue }
  switch ($parts[0]) {
    'M' { if ($parts.Length -ge 3) { [BpSendInput]::MouseMove([int]$parts[1], [int]$parts[2]) } }
    'B' { if ($parts.Length -ge 3) { [BpSendInput]::MouseButton([int]$parts[1], $parts[2] -eq '1') } }
    'W' { if ($parts.Length -ge 2) { [BpSendInput]::MouseWheel([int]$parts[1]) } }
    'K' { if ($parts.Length -ge 3) { [BpSendInput]::Key([uint16]$parts[1], $parts[2] -eq '1') } }
    'Q' { break }
  }
}
`;

export interface InputDispatchBackend {
  sendCommand(line: string): void;
  shutdown(): void;
}

/**
 * Phase 8C — Native OS Input Injector (Electron main process).
 *
 * Strictly gated by `armed` (OFF by default). Spawns a persistent Win32 `SendInput`
 * helper ONLY while armed on Windows (0% CPU/RAM when idle), or uses `xdotool` on
 * Linux X11. Tracks held keys and guarantees synthetic key-up flush on disarm/quit.
 */
export class RemoteInputInjector {
  private armed = false;
  private targetDisplayId: string | null = null;
  private targetWindowHwnd: number | null = null;
  private heldKeys = new Set<string>();
  private activeGamepadSlots = new Set<GamepadSlot>();
  private winHelper: ChildProcess | null = null;
  private winHelperSupportsWindowAndRel = false;
  private customBackend: InputDispatchBackend | null = null;
  private linuxTool: 'xdotool' | 'ydotool' | 'none' | null = null;
  private cachedGamepadProbe: { at: number; available: boolean; backend: GamepadBackendKind } | null = null;
  private inflightGamepadProbe: Promise<{ available: boolean; backend: GamepadBackendKind }> | null = null;
  private displayGeometryCache: {
    at: number;
    targetDisplayId: string | null;
    value: { target: DisplayRect; virtualDesktop: DisplayRect };
  } | null = null;
  private watchdogTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly watchdogMs: number;
  private readonly platform: NodeJS.Platform;
  private readonly spawnFn: typeof spawn;
  private readonly execFileFn: ExecFileProbeFn;
  private readonly findRustBinaryFn: () => string | null;

  constructor(
    backend?: InputDispatchBackend,
    opts?: {
      watchdogMs?: number;
      platform?: NodeJS.Platform;
      spawnFn?: typeof spawn;
      execFileFn?: ExecFileProbeFn;
      findRustBinary?: () => string | null;
    },
  ) {
    this.customBackend = backend ?? null;
    this.watchdogMs = opts?.watchdogMs ?? DEFAULT_KEY_HOLD_WATCHDOG_MS;
    this.platform = opts?.platform ?? process.platform;
    this.spawnFn = opts?.spawnFn ?? spawn;
    this.execFileFn = opts?.execFileFn ?? execFile;
    this.findRustBinaryFn = opts?.findRustBinary ?? (() => this.findRustInputBinary());
  }

  isArmed(): boolean {
    return this.armed;
  }

  getHeldKeys(): string[] {
    return Array.from(this.heldKeys);
  }

  getActiveGamepadSlots(): GamepadSlot[] {
    return Array.from(this.activeGamepadSlots).sort((a, b) => a - b);
  }

  setTargetCaptureSource(displayId?: string | null, sourceId?: string | null): void {
    if (displayId !== undefined) {
      this.targetDisplayId = displayId && displayId.trim() ? displayId.trim() : null;
      this.displayGeometryCache = null;
    }
    if (sourceId !== undefined) {
      this.targetWindowHwnd = sourceId ? parseHwndFromSourceId(sourceId) : null;
    }
  }

  invalidateDisplayCache(): void {
    this.displayGeometryCache = null;
  }

  invalidateGamepadProbeCache(): void {
    this.cachedGamepadProbe = null;
  }

  heartbeat(): void {
    if (!this.armed) return;
    this.refreshKeyWatchdog();
  }

  probeCapability(): RemoteInputCapability {
    if (this.customBackend) {
      return {
        available: true,
        backend: 'win32_sendinput',
        gamepadAvailable: true,
        gamepadBackend: 'win32_vigem',
      };
    }
    if (this.platform === 'win32') {
      const gp = this.probeWinGamepadCapability();
      return {
        available: true,
        backend: 'win32_sendinput',
        gamepadAvailable: gp.available,
        gamepadBackend: gp.backend,
        helperBinaryFound: this.findRustBinaryFn() !== null,
        platform: this.platform,
      };
    }
    if (this.platform === 'linux') {
      const tool = this.detectLinuxTool();
      if (tool === 'xdotool' || tool === 'ydotool') {
        return {
          available: true,
          backend: tool === 'ydotool' ? 'linux_ydotool' : 'linux_xdotool',
          gamepadAvailable: false,
          gamepadBackend: 'none',
          platform: this.platform,
        };
      }
    }
    return {
      available: false,
      backend: 'none',
      gamepadAvailable: false,
      gamepadBackend: 'none',
      platform: this.platform,
    };
  }

  async probeCapabilityAsync(forceRefresh = false): Promise<RemoteInputCapability> {
    if (forceRefresh) {
      this.cachedGamepadProbe = null;
    }
    if (this.customBackend) {
      return {
        available: true,
        backend: 'win32_sendinput',
        gamepadAvailable: true,
        gamepadBackend: 'win32_vigem',
        helperBinaryFound: true,
        platform: this.platform,
      };
    }
    if (this.platform === 'win32') {
      const gp = await this.probeWinGamepadCapabilityAsync();
      return {
        available: true,
        backend: 'win32_sendinput',
        gamepadAvailable: gp.available,
        gamepadBackend: gp.backend,
        helperBinaryFound: this.findRustBinaryFn() !== null,
        platform: this.platform,
      };
    }
    if (this.platform === 'linux') {
      const tool = this.detectLinuxTool();
      if (tool === 'xdotool' || tool === 'ydotool') {
        return {
          available: true,
          backend: tool === 'ydotool' ? 'linux_ydotool' : 'linux_xdotool',
          gamepadAvailable: false,
          gamepadBackend: 'none',
          platform: this.platform,
        };
      }
    }
    return {
      available: false,
      backend: 'none',
      gamepadAvailable: false,
      gamepadBackend: 'none',
      platform: this.platform,
    };
  }

  private parseGamepadProbeOutput(stdout: string): { available: boolean; backend: GamepadBackendKind } {
    try {
      const parsed = JSON.parse(stdout.trim()) as { gamepad?: unknown; gamepadBackend?: unknown };
      const available = parsed.gamepad === true;
      const rawBackend = parsed.gamepadBackend;
      const backend: GamepadBackendKind =
        available &&
        (rawBackend === 'win32_winuhid' || rawBackend === 'win32_vigem' || rawBackend === 'win32_winrt_injector')
          ? rawBackend
          : 'none';
      return { available: available && backend !== 'none', backend };
    } catch {
      return { available: false, backend: 'none' };
    }
  }

  private probeWinGamepadCapabilityAsync(): Promise<{ available: boolean; backend: GamepadBackendKind }> {
    const now = Date.now();
    if (this.cachedGamepadProbe && now - this.cachedGamepadProbe.at < GAMEPAD_PROBE_CACHE_TTL_MS) {
      return Promise.resolve({
        available: this.cachedGamepadProbe.available,
        backend: this.cachedGamepadProbe.backend,
      });
    }
    if (this.inflightGamepadProbe) {
      return this.inflightGamepadProbe;
    }
    const rustBin = this.findRustBinaryFn();
    if (!rustBin) {
      this.cachedGamepadProbe = { at: now, available: false, backend: 'none' };
      return Promise.resolve({ available: false, backend: 'none' });
    }

    let settled = false;
    const promise = new Promise<{ available: boolean; backend: GamepadBackendKind }>((resolve) => {
      const finish = (result: { available: boolean; backend: GamepadBackendKind }) => {
        settled = true;
        this.cachedGamepadProbe = { at: Date.now(), ...result };
        this.inflightGamepadProbe = null;
        resolve(result);
      };
      try {
        this.execFileFn(
          rustBin,
          ['--probe'],
          { timeout: 1500, windowsHide: true, encoding: 'utf8' },
          (err, stdout) => {
            const result =
              !err && typeof stdout === 'string'
                ? this.parseGamepadProbeOutput(stdout)
                : { available: false, backend: 'none' as const };
            finish(result);
          },
        );
      } catch {
        finish({ available: false, backend: 'none' });
      }
    });
    if (!settled) {
      this.inflightGamepadProbe = promise;
    }
    return promise;
  }

  private probeWinGamepadCapability(): { available: boolean; backend: GamepadBackendKind } {
    const now = Date.now();
    if (this.cachedGamepadProbe && now - this.cachedGamepadProbe.at < GAMEPAD_PROBE_CACHE_TTL_MS) {
      return { available: this.cachedGamepadProbe.available, backend: this.cachedGamepadProbe.backend };
    }
    const rustBin = this.findRustBinaryFn();
    if (!rustBin) {
      this.cachedGamepadProbe = { at: now, available: false, backend: 'none' };
      return { available: false, backend: 'none' };
    }
    try {
      const res = spawnSync(rustBin, ['--probe'], {
        timeout: 1500,
        windowsHide: true,
        encoding: 'utf8',
      });
      if (res.status === 0 && typeof res.stdout === 'string') {
        const result = this.parseGamepadProbeOutput(res.stdout);
        this.cachedGamepadProbe = { at: now, ...result };
        return result;
      }
    } catch {
      // ignore probe errors
    }
    this.cachedGamepadProbe = { at: now, available: false, backend: 'none' };
    return { available: false, backend: 'none' };
  }

  setArmed(armed: boolean, displayId?: string | null, sourceId?: string | null): void {
    if (displayId !== undefined) {
      this.targetDisplayId = displayId && displayId.trim() ? displayId.trim() : null;
    }
    if (sourceId !== undefined) {
      this.targetWindowHwnd = sourceId ? parseHwndFromSourceId(sourceId) : null;
    }

    if (!armed) {
      this.clearKeyWatchdog();
      this.releaseAllKeys();
      this.unplugGamepad();
      this.armed = false;
      this.teardownBackend();
      return;
    }

    this.armed = true;
    this.ensureBackend();
  }

  injectMouse(event: RemoteMouseInputEvent): boolean {
    if (!this.armed) return false;
    this.refreshKeyWatchdog();

    // Relative mouse delta mode (Pointer Lock for 3D games / FPS cameras)
    if (event.action === 'move_rel') {
      const dx = typeof event.dx === 'number' && Number.isFinite(event.dx) ? Math.round(event.dx) : 0;
      const dy = typeof event.dy === 'number' && Number.isFinite(event.dy) ? Math.round(event.dy) : 0;
      if (dx === 0 && dy === 0) return true;

      if (this.customBackend) {
        this.customBackend.sendCommand(`MR ${dx} ${dy}`);
        return true;
      }
      if (this.platform === 'win32') {
        this.ensureBackend();
        if (this.winHelperSupportsWindowAndRel) {
          this.writeWinLine(`MR ${dx} ${dy}`);
          return true;
        }
        return false;
      }
      if (this.platform === 'linux') {
        if (!this.canSpawnLinuxInput()) return false;
        const tool = this.detectLinuxTool();
        if (tool === 'xdotool') {
          const child = this.spawnFn('xdotool', ['mousemove_relative', '--', String(dx), String(dy)], { stdio: 'ignore' });
          child.on('error', () => { /* ignore missing xdotool */ });
          return true;
        }
        if (tool === 'ydotool') {
          const child = this.spawnFn('ydotool', ['mousemove', '-x', String(dx), '-y', String(dy)], { stdio: 'ignore' });
          child.on('error', () => { /* ignore missing ydotool */ });
          return true;
        }
      }
      return false;
    }

    if (
      typeof event.x !== 'number'
      || typeof event.y !== 'number'
      || !Number.isFinite(event.x)
      || !Number.isFinite(event.y)
    ) {
      return false;
    }
    const safeButton = event.button === undefined
      ? 0
      : (event.button === 0 || event.button === 1 || event.button === 2 ? event.button : null);
    if ((event.action === 'down' || event.action === 'up') && safeButton === null) {
      return false;
    }
    const { target, virtualDesktop } = this.resolveDisplayGeometry();
    const mapped = mapNormalizedToScreen(event.x, event.y, target, virtualDesktop);
    const normX65k = Math.round(clamp01(event.x) * 65535);
    const normY65k = Math.round(clamp01(event.y) * 65535);

    if (this.customBackend) {
      if (!event.relative) {
        if (this.targetWindowHwnd !== null) {
          this.customBackend.sendCommand(`MW ${this.targetWindowHwnd} ${normX65k} ${normY65k}`);
        } else {
          this.customBackend.sendCommand(`M ${mapped.absX} ${mapped.absY}`);
        }
      }
      if (event.action === 'down' || event.action === 'up') {
        this.customBackend.sendCommand(`B ${safeButton} ${event.action === 'down' ? 1 : 0}`);
      } else if (event.action === 'wheel' && typeof event.deltaY === 'number' && Number.isFinite(event.deltaY)) {
        const wheelDelta = event.deltaY > 0 ? -120 : 120;
        this.customBackend.sendCommand(`W ${wheelDelta}`);
      }
      return true;
    }

    if (this.platform === 'win32') {
      this.ensureBackend();
      if (!event.relative) {
        if (this.targetWindowHwnd !== null && this.winHelperSupportsWindowAndRel) {
          this.writeWinLine(`MW ${this.targetWindowHwnd} ${normX65k} ${normY65k}`);
        } else {
          this.writeWinLine(`M ${mapped.absX} ${mapped.absY}`);
        }
      }
      if (event.action === 'down' || event.action === 'up') {
        this.writeWinLine(`B ${safeButton} ${event.action === 'down' ? 1 : 0}`);
      } else if (event.action === 'wheel' && typeof event.deltaY === 'number' && Number.isFinite(event.deltaY) && event.deltaY !== 0) {
        const wheelDelta = event.deltaY > 0 ? -120 : 120;
        this.writeWinLine(`W ${wheelDelta}`);
      }
      return true;
    }

    if (this.platform === 'linux') {
      if (!this.canSpawnLinuxInput()) return false;
      const tool = this.detectLinuxTool();
      if (tool === 'xdotool') {
        const args: string[] = event.relative
          ? []
          : ['mousemove', '--sync', String(mapped.pixelX), String(mapped.pixelY)];
        if (event.action === 'down' || event.action === 'up') {
          const xBtn = safeButton === 2 ? '3' : safeButton === 1 ? '2' : '1';
          args.push(event.action === 'down' ? 'mousedown' : 'mouseup', xBtn);
        } else if (event.action === 'wheel' && typeof event.deltaY === 'number' && Number.isFinite(event.deltaY) && event.deltaY !== 0) {
          args.push('click', event.deltaY > 0 ? '5' : '4');
        }
        if (args.length > 0) {
          const child = this.spawnFn('xdotool', args, { stdio: 'ignore' });
          child.on('error', () => { /* ignore missing xdotool */ });
        }
        return true;
      }
      if (tool === 'ydotool') {
        if (!event.relative) {
          const moveChild = this.spawnFn(
            'ydotool',
            ['mousemove', '--absolute', '-x', String(mapped.pixelX), '-y', String(mapped.pixelY)],
            { stdio: 'ignore' },
          );
          moveChild.on('error', () => { /* ignore missing ydotool */ });
        }
        if (event.action === 'down' || event.action === 'up') {
          // ydotool click bitmask: 0x40 = down, 0x80 = up; low nibble 0x00=left, 0x01=right, 0x02=middle
          const btnBits = safeButton === 2 ? 0x01 : safeButton === 1 ? 0x02 : 0x00;
          const stateBit = event.action === 'down' ? 0x40 : 0x80;
          const codeHex = `0x${(stateBit | btnBits).toString(16).toUpperCase()}`;
          const clickChild = this.spawnFn('ydotool', ['click', codeHex], { stdio: 'ignore' });
          clickChild.on('error', () => { /* ignore missing ydotool */ });
        } else if (event.action === 'wheel' && typeof event.deltaY === 'number' && Number.isFinite(event.deltaY) && event.deltaY !== 0) {
          const wheelStep = event.deltaY > 0 ? '-1' : '1';
          const wheelChild = this.spawnFn('ydotool', ['mousemove', '-w', '--', '0', wheelStep], { stdio: 'ignore' });
          wheelChild.on('error', () => { /* ignore missing ydotool */ });
        }
        return true;
      }
    }

    return false;
  }

  private isBlockedOsShortcutDown(code: string): boolean {
    const hasMeta = this.heldKeys.has('MetaLeft') || this.heldKeys.has('MetaRight');
    const hasAlt = this.heldKeys.has('AltLeft') || this.heldKeys.has('AltRight');
    const hasCtrl = this.heldKeys.has('ControlLeft') || this.heldKeys.has('ControlRight');
    const hasShift = this.heldKeys.has('ShiftLeft') || this.heldKeys.has('ShiftRight');

    // Security (HIGH-W2): block OS-escape / privilege-elevation shortcuts
    // (Win+R, Win+X, Win+L, Alt+Tab, Alt+F4, Ctrl+Shift+Esc, Ctrl+Alt+Del).
    if (hasMeta && (code === 'KeyR' || code === 'KeyX' || code === 'KeyL')) return true;
    if (hasAlt && (code === 'Tab' || code === 'F4' || code === 'Escape')) return true;
    if (hasCtrl && hasShift && code === 'Escape') return true;
    if (hasCtrl && hasAlt && (code === 'Delete' || code === 'Escape')) return true;
    return false;
  }

  injectKey(event: RemoteKeyInputEvent): boolean {
    if (!this.armed) return false;
    if (!event.code || event.code.length > 64) return false;

    const isDown = event.action === 'down';
    if (isDown && this.isBlockedOsShortcutDown(event.code)) {
      return false;
    }
    if (isDown) this.heldKeys.add(event.code);
    else this.heldKeys.delete(event.code);

    this.refreshKeyWatchdog();
    return this.dispatchKeyToOs(event.code, isDown);
  }

  injectGamepad(event: RemoteGamepadInputEvent): boolean {
    if (!this.armed) return false;
    const slot = event.slot;
    if (slot !== 1 && slot !== 2 && slot !== 3 && slot !== 4) return false;

    const clampInt = (n: number, min: number, max: number): number => {
      if (typeof n !== 'number' || !Number.isFinite(n)) return 0;
      return Math.max(min, Math.min(max, Math.round(n)));
    };

    const buttons = clampInt(event.buttons, 0, 0xffff);
    const lt = clampInt(event.lt, 0, 255);
    const rt = clampInt(event.rt, 0, 255);
    const lx = clampInt(event.lx, -32768, 32767);
    const ly = clampInt(event.ly, -32768, 32767);
    const rx = clampInt(event.rx, -32768, 32767);
    const ry = clampInt(event.ry, -32768, 32767);

    const line = `GP ${slot} ${buttons} ${lt} ${rt} ${lx} ${ly} ${rx} ${ry}`;
    this.activeGamepadSlots.add(slot);
    this.refreshKeyWatchdog();

    if (this.customBackend) {
      this.customBackend.sendCommand(line);
      return true;
    }

    if (this.platform === 'win32') {
      this.ensureBackend();
      if (this.winHelperSupportsWindowAndRel) {
        this.writeWinLine(line);
        return true;
      }
      return false;
    }

    return false;
  }

  unplugGamepad(slot?: number): void {
    if (slot === 1 || slot === 2 || slot === 3 || slot === 4) {
      this.activeGamepadSlots.delete(slot);
      const line = `GP_UNPLUG ${slot}`;
      if (this.customBackend) {
        this.customBackend.sendCommand(line);
      } else if (this.platform === 'win32' && this.winHelperSupportsWindowAndRel) {
        this.writeWinLine(line);
      }
      return;
    }
    const hadSlots = this.activeGamepadSlots.size > 0;
    this.activeGamepadSlots.clear();
    if (!hadSlots && !this.armed) return;
    if (this.customBackend) {
      this.customBackend.sendCommand('GP_UNPLUG_ALL');
    } else if (this.platform === 'win32' && this.winHelperSupportsWindowAndRel) {
      this.writeWinLine('GP_UNPLUG_ALL');
    }
  }

  releaseAllKeys(extraCodes?: string[]): string[] {
    this.clearKeyWatchdog();
    const toRelease = new Set<string>(this.heldKeys);
    if (extraCodes) {
      for (const code of extraCodes) {
        if (code) toRelease.add(code);
      }
    }
    this.heldKeys.clear();
    const list = Array.from(toRelease);
    for (const code of list) {
      this.dispatchKeyToOs(code, false);
    }
    return list;
  }

  private resetAllActiveGamepadsNeutral(): void {
    for (const slot of this.activeGamepadSlots) {
      const line = `GP ${slot} 0 0 0 0 0 0 0`;
      if (this.customBackend) {
        this.customBackend.sendCommand(line);
      } else if (this.platform === 'win32' && this.winHelperSupportsWindowAndRel) {
        this.writeWinLine(line);
      }
    }
  }

  private clearKeyWatchdog(): void {
    if (this.watchdogTimer !== null) {
      clearTimeout(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  private refreshKeyWatchdog(): void {
    this.clearKeyWatchdog();
    if (!this.armed || (this.heldKeys.size === 0 && this.activeGamepadSlots.size === 0) || this.watchdogMs <= 0) return;
    this.watchdogTimer = setTimeout(() => {
      this.watchdogTimer = null;
      if (this.heldKeys.size > 0) {
        console.warn('[RemoteInputInjector] Key-hold watchdog expired — releasing held keys');
        this.releaseAllKeys();
      }
      if (this.activeGamepadSlots.size > 0) {
        console.warn('[RemoteInputInjector] Gamepad watchdog expired — resetting active slots to neutral');
        this.resetAllActiveGamepadsNeutral();
      }
    }, this.watchdogMs);
  }

  destroy(): void {
    this.setArmed(false);
  }

  private dispatchKeyToOs(code: string, down: boolean): boolean {
    if (this.customBackend) {
      const vk = DOM_CODE_TO_WIN32_VK[code];
      if (vk === undefined) return false;
      this.customBackend.sendCommand(`K ${vk} ${down ? 1 : 0}`);
      return true;
    }

    if (this.platform === 'win32') {
      const vk = DOM_CODE_TO_WIN32_VK[code];
      if (vk === undefined) return false;
      this.ensureBackend();
      this.writeWinLine(`K ${vk} ${down ? 1 : 0}`);
      return true;
    }

    if (this.platform === 'linux') {
      if (down && !this.canSpawnLinuxInput()) return false;
      const tool = this.detectLinuxTool();
      if (tool === 'xdotool') {
        const keysym = domCodeToX11Keysym(code);
        if (!keysym) return false;
        const child = this.spawnFn('xdotool', [down ? 'keydown' : 'keyup', keysym], { stdio: 'ignore' });
        child.on('error', () => { /* ignore missing xdotool */ });
        return true;
      }
      if (tool === 'ydotool') {
        const evdev = domCodeToLinuxEvdev(code);
        if (evdev === null) return false;
        const child = this.spawnFn('ydotool', ['key', `${evdev}:${down ? 1 : 0}`], { stdio: 'ignore' });
        child.on('error', () => { /* ignore missing ydotool */ });
        return true;
      }
    }

    return false;
  }

  private linuxSpawnWindowStart = 0;
  private linuxSpawnCount = 0;

  private canSpawnLinuxInput(): boolean {
    const now = Date.now();
    if (now - this.linuxSpawnWindowStart >= 1000) {
      this.linuxSpawnWindowStart = now;
      this.linuxSpawnCount = 0;
    }
    if (this.linuxSpawnCount >= 60) return false;
    this.linuxSpawnCount += 1;
    return true;
  }

  private resolveDisplayGeometry(): { target: DisplayRect; virtualDesktop: DisplayRect } {
    const now = Date.now();
    if (
      this.displayGeometryCache
      && this.displayGeometryCache.targetDisplayId === this.targetDisplayId
      && now - this.displayGeometryCache.at < 2_000
    ) {
      return this.displayGeometryCache.value;
    }
    try {
      const all = screen.getAllDisplays();
      const rects: DisplayRect[] = all.map((d) => ({
        x: Math.round(d.bounds.x * (d.scaleFactor || 1)),
        y: Math.round(d.bounds.y * (d.scaleFactor || 1)),
        width: Math.round(d.bounds.width * (d.scaleFactor || 1)),
        height: Math.round(d.bounds.height * (d.scaleFactor || 1)),
      }));
      const matchIdx = this.targetDisplayId
        ? all.findIndex((d) => String(d.id) === this.targetDisplayId)
        : -1;
      const primary = screen.getPrimaryDisplay();
      const primaryRect: DisplayRect = {
        x: Math.round(primary.bounds.x * (primary.scaleFactor || 1)),
        y: Math.round(primary.bounds.y * (primary.scaleFactor || 1)),
        width: Math.round(primary.bounds.width * (primary.scaleFactor || 1)),
        height: Math.round(primary.bounds.height * (primary.scaleFactor || 1)),
      };
      const target = matchIdx >= 0 ? rects[matchIdx]! : primaryRect;
      const virtualDesktop = computeVirtualDesktopBounds(rects.length > 0 ? rects : [primaryRect]);
      const value = { target, virtualDesktop };
      this.displayGeometryCache = { at: now, targetDisplayId: this.targetDisplayId, value };
      return value;
    } catch {
      const fallback = { x: 0, y: 0, width: 1920, height: 1080 };
      return { target: fallback, virtualDesktop: fallback };
    }
  }

  private detectLinuxTool(): 'xdotool' | 'ydotool' | 'none' {
    if (this.linuxTool !== null) return this.linuxTool;
    const isWayland = Boolean(process.env.WAYLAND_DISPLAY) || process.env.XDG_SESSION_TYPE === 'wayland';
    const order: Array<'xdotool' | 'ydotool'> = isWayland ? ['ydotool', 'xdotool'] : ['xdotool', 'ydotool'];
    for (const candidate of order) {
      try {
        const res = spawnSync('which', [candidate], { stdio: 'ignore' });
        if (res.status === 0) {
          this.linuxTool = candidate;
          return candidate;
        }
      } catch {
        // try next tool
      }
    }
    this.linuxTool = 'none';
    return 'none';
  }

  private findRustInputBinary(): string | null {
    return findRemoteInputBinary(this.platform);
  }

  private attachWinHelper(child: ChildProcess, supportsWindowAndRel: boolean): void {
    child.on('error', () => {
      if (this.winHelper === child) {
        this.winHelper = null;
        this.winHelperSupportsWindowAndRel = false;
      }
    });
    child.stdin?.on('error', () => {
      // ignore async EPIPE/EOF errors on helper shutdown
    });
    child.on('exit', () => {
      if (this.winHelper === child) {
        this.winHelper = null;
        this.winHelperSupportsWindowAndRel = false;
      }
    });
    this.winHelper = child;
    this.winHelperSupportsWindowAndRel = supportsWindowAndRel;

    const stdin = child.stdin;
    if (stdin && !stdin.destroyed && !stdin.writableEnded && stdin.writable) {
      try {
        stdin.write('READY\n', () => {
          // ignore async EPIPE/EOF on initial handshake
        });
      } catch {
        // ignore broken pipe on startup
      }
    }
  }

  private ensureBackend(): void {
    if (this.customBackend || this.platform !== 'win32') return;
    if (this.winHelper && !this.winHelper.killed) return;
    try {
      const rustBin = this.findRustBinaryFn();
      if (rustBin) {
        const child = this.spawnFn(rustBin, [], {
          windowsHide: true,
          stdio: ['pipe', 'ignore', 'ignore'],
        });
        this.attachWinHelper(child, true);
        return;
      }

      const encoded = Buffer.from(WIN32_HELPER_SCRIPT, 'utf16le').toString('base64');
      const psExe = path.join(
        process.env.SystemRoot || process.env.windir || 'C:\\Windows',
        'System32',
        'WindowsPowerShell',
        'v1.0',
        'powershell.exe',
      );
      const child = this.spawnFn(
        psExe,
        ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
        { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] },
      );
      // Initial handshake line consumed by `[Console]::In.ReadLine()`
      this.attachWinHelper(child, false);
    } catch {
      this.winHelper = null;
      this.winHelperSupportsWindowAndRel = false;
    }
  }

  private writeWinLine(line: string): void {
    const stdin = this.winHelper?.stdin;
    if (!this.winHelper || this.winHelper.killed || !stdin || stdin.destroyed || stdin.writableEnded || !stdin.writable) {
      return;
    }
    try {
      stdin.write(`${line}\n`, () => {
        // ignore async EPIPE/EOF on teardown
      });
    } catch {
      // ignore broken pipe on teardown
    }
  }

  private teardownBackend(): void {
    if (this.customBackend) {
      this.customBackend.shutdown();
      return;
    }
    const child = this.winHelper;
    this.winHelper = null;
    this.winHelperSupportsWindowAndRel = false;
    if (!child) return;

    child.stdin?.on('error', () => {
      // ignore async EPIPE/EOF on helper teardown
    });

    try {
      const stdin = child.stdin;
      if (stdin && !stdin.destroyed && !stdin.writableEnded) {
        stdin.write('Q\n', () => {
          // ignore async EPIPE/EOF on teardown
        });
        if (!stdin.destroyed && !stdin.writableEnded) {
          stdin.end(() => {
            // ignore async teardown finish
          });
        }
      }
    } catch { /* ignore */ }

    const killTimer = setTimeout(() => {
      try {
        if (!child.killed) child.kill();
      } catch { /* ignore */ }
    }, 80);
    killTimer.unref?.();
    child.once('exit', () => {
      clearTimeout(killTimer);
    });
  }
}
