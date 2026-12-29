import type { UiohookKeyboardEvent, UiohookMouseEvent } from 'uiohook-napi';
import { app, BrowserWindow, systemPreferences } from 'electron';
import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { GlobalShortcutsPortal } from './globalShortcutsPortal';
import { isWayland, PortalKeybindStatus } from './portalShortcut';
import { DOM_CODE_TO_WIN32_VK, findRemoteInputBinary } from './remoteInputInjector';

// ---------------------------------------------------------------------------
// Uiohook keycode → DOM event.code mapping
// ---------------------------------------------------------------------------
// The web UI records keybinds as djb2 hashes of DOM KeyboardEvent.code strings.
// Uiohook fires native keycodes (hardware scan codes). This table bridges the
// two so the main process can match keybinds against native events.

const UIOHOOK_TO_DOM_CODE: Record<number, string> = {
  // Letters
  30: 'KeyA', 48: 'KeyB', 46: 'KeyC', 32: 'KeyD', 18: 'KeyE',
  33: 'KeyF', 34: 'KeyG', 35: 'KeyH', 23: 'KeyI', 36: 'KeyJ',
  37: 'KeyK', 38: 'KeyL', 50: 'KeyM', 49: 'KeyN', 24: 'KeyO',
  25: 'KeyP', 16: 'KeyQ', 19: 'KeyR', 31: 'KeyS', 20: 'KeyT',
  22: 'KeyU', 47: 'KeyV', 17: 'KeyW', 45: 'KeyX', 21: 'KeyY',
  44: 'KeyZ',
  // Digits
  11: 'Digit0', 2: 'Digit1', 3: 'Digit2', 4: 'Digit3', 5: 'Digit4',
  6: 'Digit5', 7: 'Digit6', 8: 'Digit7', 9: 'Digit8', 10: 'Digit9',
  // Function keys
  59: 'F1', 60: 'F2', 61: 'F3', 62: 'F4', 63: 'F5', 64: 'F6',
  65: 'F7', 66: 'F8', 67: 'F9', 68: 'F10', 87: 'F11', 88: 'F12',
  91: 'F13', 92: 'F14', 93: 'F15', 99: 'F16', 100: 'F17', 101: 'F18',
  102: 'F19', 103: 'F20', 104: 'F21', 105: 'F22', 106: 'F23', 107: 'F24',
  // Modifiers
  29: 'ControlLeft', 3613: 'ControlRight',
  56: 'AltLeft', 3640: 'AltRight',
  42: 'ShiftLeft', 54: 'ShiftRight',
  3675: 'MetaLeft', 3676: 'MetaRight',
  // Special keys
  14: 'Backspace', 15: 'Tab', 28: 'Enter', 58: 'CapsLock', 1: 'Escape', 57: 'Space',
  // Navigation
  3657: 'PageUp', 3665: 'PageDown', 3663: 'End', 3655: 'Home',
  57419: 'ArrowLeft', 57416: 'ArrowUp', 57421: 'ArrowRight', 57424: 'ArrowDown',
  3666: 'Insert', 3667: 'Delete',
  // Punctuation
  39: 'Semicolon', 13: 'Equal', 51: 'Comma', 12: 'Minus', 52: 'Period',
  53: 'Slash', 41: 'Backquote', 26: 'BracketLeft', 43: 'Backslash',
  27: 'BracketRight', 40: 'Quote',
  // Numpad
  82: 'Numpad0', 79: 'Numpad1', 80: 'Numpad2', 81: 'Numpad3',
  75: 'Numpad4', 76: 'Numpad5', 77: 'Numpad6', 71: 'Numpad7',
  72: 'Numpad8', 73: 'Numpad9', 55: 'NumpadMultiply', 78: 'NumpadAdd',
  74: 'NumpadSubtract', 83: 'NumpadDecimal', 3637: 'NumpadDivide',
  // Locks
  69: 'NumLock', 70: 'ScrollLock', 3639: 'PrintScreen',
};

/** djb2 hash — must match codeToNumeric() in KeybindsPanel.tsx */
export function djb2(code: string): number {
  let hash = 5381;
  for (let i = 0; i < code.length; i++) {
    hash = ((hash << 5) + hash + code.charCodeAt(i)) | 0;
  }
  return hash >>> 0;
}

// Pre-compute: uiohook keycode → djb2 hash (same values the web UI stores)
const UIOHOOK_TO_HASH = new Map<number, number>();
for (const [keycode, domCode] of Object.entries(UIOHOOK_TO_DOM_CODE)) {
  UIOHOOK_TO_HASH.set(Number(keycode), djb2(domCode));
}

// Pre-compute: Win32 VK ↔ djb2 hash (used on Windows instead of uiohook-napi
// so we NEVER install a synchronous WH_MOUSE_LL hook that stalls the cursor).
const HASH_TO_WIN32_VK = new Map<number, number>();
const WIN32_VK_TO_HASHES = new Map<number, number[]>();
for (const [domCode, vk] of Object.entries(DOM_CODE_TO_WIN32_VK)) {
  const hash = djb2(domCode);
  HASH_TO_WIN32_VK.set(hash, vk);
  const existing = WIN32_VK_TO_HASHES.get(vk);
  if (existing) {
    if (!existing.includes(hash)) existing.push(hash);
  } else {
    WIN32_VK_TO_HASHES.set(vk, [hash]);
  }
}

// Aligned with useKeybinds.ts ({ 1: 3, 3: 4, 4: 5 } browser → uiohook button ids)
const MOUSE_BUTTON_TO_WIN32_VK: Record<number, number> = {
  3: 0x04, // VK_MBUTTON
  4: 0x05, // VK_XBUTTON1
  5: 0x06, // VK_XBUTTON2
};
const WIN32_VK_TO_MOUSE_BUTTON: Record<number, number> = {
  0x04: 3,
  0x05: 4,
  0x06: 5,
};

// Panic kill-switch VKs always watched when active on Windows:
// ControlLeft (0xa2), ControlRight (0xa3), AltLeft (0xa4), AltRight (0xa5), Escape (0x1b)
const WIN32_PANIC_VKS: readonly number[] = [0xa2, 0xa3, 0xa4, 0xa5, 0x1b];

const WIN32_KEYWATCH_PS_SCRIPT = `
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Threading;

public static class BpKeywatch {
  [DllImport("user32.dll")]
  public static extern short GetAsyncKeyState(int vKey);

  private static readonly object Sync = new object();
  private static int[] Watched = new int[0];
  private static volatile bool StopFlag = false;

  private static int[] ParseWatch(string line) {
    var parts = line.Split(new[] { ' ', '\\t' }, StringSplitOptions.RemoveEmptyEntries);
    if (parts.Length == 0 || parts[0] != "WATCH") return null;
    var seen = new bool[256];
    var list = new List<int>();
    for (int i = 1; i < parts.Length && list.Count < 16; i++) {
      int vk;
      var tok = parts[i];
      bool ok = tok.StartsWith("0x", StringComparison.OrdinalIgnoreCase)
        ? int.TryParse(tok.Substring(2), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out vk)
        : int.TryParse(tok, NumberStyles.Integer, CultureInfo.InvariantCulture, out vk);
      if (ok && vk >= 1 && vk <= 254 && !seen[vk]) {
        seen[vk] = true;
        list.Add(vk);
      }
    }
    return list.ToArray();
  }

  public static void Run() {
    var reader = new Thread(() => {
      try {
        string line;
        while ((line = Console.In.ReadLine()) != null) {
          var trimmed = line.Trim();
          if (trimmed == "Q") { StopFlag = true; break; }
          var next = ParseWatch(trimmed);
          if (next != null) {
            lock (Sync) { Watched = next; }
          }
        }
      } catch { }
      StopFlag = true;
    });
    reader.IsBackground = true;
    reader.Start();

    var down = new bool[256];
    var active = new bool[256];
    while (!StopFlag) {
      int[] current;
      lock (Sync) { current = Watched; }
      Array.Clear(active, 0, 256);
      for (int i = 0; i < current.Length; i++) active[current[i]] = true;
      for (int vk = 1; vk <= 254; vk++) {
        if (!active[vk]) down[vk] = false;
      }
      bool wrote = false;
      for (int i = 0; i < current.Length; i++) {
        int vk = current[i];
        bool isDown = (GetAsyncKeyState(vk) & 0x8000) != 0;
        if (isDown != down[vk]) {
          down[vk] = isDown;
          Console.Out.WriteLine((isDown ? "KD " : "KU ") + vk);
          wrote = true;
        }
      }
      if (wrote) Console.Out.Flush();
      Thread.Sleep(15);
    }
  }
}
"@
[BpKeywatch]::Run()
`;

const PANIC_CTRL_HASHES = [djb2('ControlLeft'), djb2('ControlRight')];
const PANIC_ALT_HASHES = [djb2('AltLeft'), djb2('AltRight')];
const PANIC_ESCAPE_HASH = djb2('Escape');

export function isPanicKillSwitchPressed(pressedKeys: ReadonlySet<number>): boolean {
  const hasCtrl = PANIC_CTRL_HASHES.some((h) => pressedKeys.has(h));
  const hasAlt = PANIC_ALT_HASHES.some((h) => pressedKeys.has(h));
  return hasCtrl && hasAlt && pressedKeys.has(PANIC_ESCAPE_HASH);
}

export interface KeybindConfig {
  actionId: string;
  keys: number[];
  mouseButton?: number;
}

export interface KeybindManagerOptions {
  platform?: NodeJS.Platform;
  spawnFn?: typeof spawn;
  findHelperBinary?: () => string | null;
}

// Security (CRIT-6): Strict allowlist of legitimate voice/overlay keybind actions
// and hard caps on bindings and watched virtual keys so a compromised renderer
// cannot turn keybinds-sync into an OS-wide keylogger.
const ALLOWED_KEYBIND_ACTIONS = new Set([
  'pushToTalk',
  'toggleMute',
  'toggleDeafen',
  'toggleCamera',
  'toggleScreenShare',
  'toggleStreamPointer',
  'toggleSoundboardMute',
  'disconnect',
  'remoteControlKillSwitch',
]);
const SOUNDBOARD_ACTION_RE = /^soundboard:[A-Za-z0-9_-]{1,64}$/;
const MAX_SOUNDBOARD_KEYBINDS = 8;
const MAX_KEYS_PER_COMBO = 4;
const MAX_WATCHED_NON_PANIC_VKS = 8;

// Security (CRIT-6): never allow bare single-key digits/Enter/Backspace/Tab on
// any action (prevents PIN/password-submit capture), and block bare letters on
// every action except a single deduplicated `pushToTalk` key so normal PTT keys
// (e.g. V/B) still work without allowing alphabet keylogging.
const NEVER_SINGLE_KEY_HASHES = new Set<number>([
  ...[
    'Digit0', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9',
    'Numpad0', 'Numpad1', 'Numpad2', 'Numpad3', 'Numpad4', 'Numpad5', 'Numpad6', 'Numpad7', 'Numpad8', 'Numpad9',
    'Enter', 'NumpadEnter', 'Backspace', 'Tab',
  ].map((code) => djb2(code)),
]);
const SINGLE_LETTER_KEY_HASHES = new Set<number>([
  ...[
    'KeyA', 'KeyB', 'KeyC', 'KeyD', 'KeyE', 'KeyF', 'KeyG', 'KeyH', 'KeyI', 'KeyJ', 'KeyK', 'KeyL', 'KeyM',
    'KeyN', 'KeyO', 'KeyP', 'KeyQ', 'KeyR', 'KeyS', 'KeyT', 'KeyU', 'KeyV', 'KeyW', 'KeyX', 'KeyY', 'KeyZ',
  ].map((code) => djb2(code)),
]);

function getAbsolutePowerShellExe(): string {
  const sysRoot = process.env.SystemRoot || process.env.windir || 'C:\\Windows';
  return join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

function sanitizeKeybinds(raw: unknown): KeybindConfig[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: KeybindConfig[] = [];
  let soundboardCount = 0;

  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const kb = entry as Partial<KeybindConfig>;
    if (typeof kb.actionId !== 'string') continue;
    const isStandard = ALLOWED_KEYBIND_ACTIONS.has(kb.actionId);
    const isSoundboard = !isStandard && SOUNDBOARD_ACTION_RE.test(kb.actionId);
    if (!isStandard && !isSoundboard) continue;
    if (seen.has(kb.actionId)) continue;
    if (isSoundboard) {
      if (soundboardCount >= MAX_SOUNDBOARD_KEYBINDS) continue;
      soundboardCount += 1;
    }

    const keys = Array.isArray(kb.keys)
      ? kb.keys.filter((k): k is number => typeof k === 'number' && Number.isInteger(k)).slice(0, MAX_KEYS_PER_COMBO)
      : [];
    const mouseButton =
      typeof kb.mouseButton === 'number' && Number.isInteger(kb.mouseButton) && kb.mouseButton >= 1 && kb.mouseButton <= 5
        ? kb.mouseButton
        : undefined;
    if (keys.length === 0 && mouseButton === undefined) continue;
    // Security (CRIT-6): reject single-key bindings on digits, Enter, Backspace,
    // or Tab everywhere, and reject bare letters on non-PTT actions.
    if (keys.length === 1 && mouseButton === undefined) {
      if (NEVER_SINGLE_KEY_HASHES.has(keys[0]!)) continue;
      if (kb.actionId !== 'pushToTalk' && SINGLE_LETTER_KEY_HASHES.has(keys[0]!)) continue;
    }

    seen.add(kb.actionId);
    out.push({ actionId: kb.actionId, keys, ...(mouseButton !== undefined ? { mouseButton } : {}) });
  }
  return out;
}

export class KeybindManager {
  private keybinds: KeybindConfig[] = [];
  private pressedKeys = new Set<number>();
  private activeActions = new Set<string>();
  private window: BrowserWindow | null = null;
  private started = false;
  private hook?: typeof import('uiohook-napi').uIOhook;
  private winWatcher: ChildProcess | null = null;
  private winStdoutBuf = '';
  private portal?: GlobalShortcutsPortal;
  private portalRegistered = false;
  private portalStatus: PortalKeybindStatus | null;
  private readonly platform: NodeJS.Platform;
  private readonly spawnFn: typeof spawn;
  private readonly findHelperBinary: () => string | null;

  getPortalStatus(): PortalKeybindStatus | null { return this.portalStatus; }
  isHookRunning(): boolean { return this.started; }

  retryPortal(): void {
    if (this.portalStatus && ['idle', 'unavailable'].includes(this.portalStatus.state)) this.startPortal();
  }

  refreshPortal(): void { void this.portal?.refresh(); }

  private sendPortalStatus = (status: PortalKeybindStatus): void => {
    if (status.state === 'ready' && !this.portalRegistered) {
      try {
        // Only remember opt-in; the desktop remains responsible for assignments.
        writeFileSync(join(app.getPath('userData'), 'global-shortcuts.json'), JSON.stringify({ registered: true }));
        this.portalRegistered = true;
      } catch (error) {
        console.warn('[KeybindManager] Could not persist portal registration:', error);
      }
    }
    this.portalStatus = status;
    if (this.window && !this.window.isDestroyed()) this.window.webContents.send('keybind-portal-status', status);
  };

  private startPortal(): void {
    this.portal?.stop();
    this.portal = undefined;
    this.sendPortalStatus({ state: 'pending', shortcuts: {} });
    this.portal = new GlobalShortcutsPortal((id, pressed) => this.sendAction(id, pressed), this.sendPortalStatus);
    void this.portal.start();
  }

  constructor(opts?: KeybindManagerOptions) {
    this.platform = opts?.platform ?? process.platform;
    this.spawnFn = opts?.spawnFn ?? spawn;
    this.findHelperBinary = opts?.findHelperBinary ?? (() => findRemoteInputBinary(this.platform));
    const waylandActive = opts?.platform !== undefined
      ? opts.platform === 'linux' && isWayland(opts.platform)
      : isWayland();
    this.portalStatus = waylandActive ? { state: 'idle', shortcuts: {} } : null;
    this.onKeyDown = this.onKeyDown.bind(this);
    this.onKeyUp = this.onKeyUp.bind(this);
    this.onMouseDown = this.onMouseDown.bind(this);
    this.onMouseUp = this.onMouseUp.bind(this);
  }

  setWindow(win: BrowserWindow): void {
    this.window = win;
    if (this.portalStatus) {
      if (!this.portal) {
        try {
          this.portalRegistered = JSON.parse(readFileSync(
            join(app.getPath('userData'), 'global-shortcuts.json'), 'utf8',
          ))?.registered === true;
        } catch { this.portalRegistered = false; }
        // First launch stays idle until Keybinds settings requests registration.
        // Once registered, always create AND bind a new session on relaunch.
        if (this.portalRegistered) this.startPortal();
      }
      win.on('focus', () => this.refreshPortal());
    }
  }

  updateKeybinds(keybinds: KeybindConfig[]): void {
    if (this.portalStatus) {
      // Local settings belong to the browser/X11 backend, never to the portal.
      // In particular renderer unmount or clearing local storage must not close
      // a Wayland session or pretend to delete persistent system assignments.
      this.sendPortalStatus(this.portalStatus);
      return;
    }
    const sanitized = sanitizeKeybinds(keybinds);
    this.keybinds = sanitized;
    for (const actionId of this.activeActions) {
      if (!sanitized.some((kb) => kb.actionId === actionId)) {
        this.sendAction(actionId, false);
        this.activeActions.delete(actionId);
      }
    }
    if (sanitized.length > 0 && !this.started) {
      this.start();
    } else if (sanitized.length > 0 && this.started && this.platform === 'win32') {
      this.syncWinWatchedKeys();
    }
    if (sanitized.length === 0 && this.started) {
      this.stop();
    }
  }

  private start(): void {
    if (this.started) return;
    if (this.platform === 'win32') {
      this.startWinKeywatch();
      return;
    }
    if (this.platform === 'darwin') {
      const trusted = systemPreferences.isTrustedAccessibilityClient(true);
      this.sendAccessibilityStatus(trusted);
      if (!trusted) return;
    }
    try {
      // Do not load the X11 native library at all on the Wayland portal path.
      const { uIOhook } = require('uiohook-napi') as typeof import('uiohook-napi');
      this.hook = uIOhook;
      uIOhook.on('keydown', this.onKeyDown);
      uIOhook.on('keyup', this.onKeyUp);
      uIOhook.on('mousedown', this.onMouseDown);
      uIOhook.on('mouseup', this.onMouseUp);
      uIOhook.start();
      this.started = true;
    } catch (err) {
      this.removeHookListeners();
      console.error('[KeybindManager] Failed to start uiohook:', err);
      if (this.window && !this.window.isDestroyed()) {
        this.window.webContents.send('keybind-hook-error', { message: String(err) });
      }
    }
  }

  private startWinKeywatch(): void {
    if (this.started) return;
    try {
      const rustBin = this.findHelperBinary();
      let child: ChildProcess;
      if (rustBin) {
        child = this.spawnFn(rustBin, ['--keywatch'], {
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'ignore'],
        });
      } else {
        const encoded = Buffer.from(WIN32_KEYWATCH_PS_SCRIPT, 'utf16le').toString('base64');
        child = this.spawnFn(
          getAbsolutePowerShellExe(),
          ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
          { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] },
        );
      }

      this.winWatcher = child;
      this.winStdoutBuf = '';

      child.stdin?.on('error', () => {
        // ignore async EPIPE/EOF errors on keywatch shutdown
      });
      child.stdout?.on('error', () => {
        // ignore stdout pipe errors on keywatch shutdown
      });
      child.stdout?.on('data', (chunk: Buffer | string) => {
        if (this.winWatcher !== child) return;
        this.winStdoutBuf += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
        let nlIdx = this.winStdoutBuf.indexOf('\n');
        while (nlIdx !== -1) {
          const line = this.winStdoutBuf.slice(0, nlIdx).trim();
          this.winStdoutBuf = this.winStdoutBuf.slice(nlIdx + 1);
          if (line.length > 0) {
            this.handleWinKeywatchLine(line);
          }
          nlIdx = this.winStdoutBuf.indexOf('\n');
        }
      });
      child.on('error', (err) => {
        if (this.winWatcher === child) {
          this.winWatcher = null;
          this.winStdoutBuf = '';
          this.started = false;
          console.error('[KeybindManager] Windows keywatch error:', err);
          if (this.window && !this.window.isDestroyed()) {
            this.window.webContents.send('keybind-hook-error', { message: String(err) });
          }
        }
      });
      child.on('exit', () => {
        if (this.winWatcher === child) {
          this.winWatcher = null;
          this.winStdoutBuf = '';
          this.started = false;
        }
      });

      this.started = true;
      this.syncWinWatchedKeys();
    } catch (err) {
      this.winWatcher = null;
      this.winStdoutBuf = '';
      this.started = false;
      console.error('[KeybindManager] Failed to start Windows keywatch:', err);
      if (this.window && !this.window.isDestroyed()) {
        this.window.webContents.send('keybind-hook-error', { message: String(err) });
      }
    }
  }

  private computeWatchedWinVks(): number[] {
    const vks = new Set<number>(WIN32_PANIC_VKS);
    const nonPanicVks = new Set<number>();
    for (const kb of this.keybinds) {
      for (const keyHash of kb.keys) {
        const vk = HASH_TO_WIN32_VK.get(keyHash);
        if (vk !== undefined && !vks.has(vk) && nonPanicVks.size < MAX_WATCHED_NON_PANIC_VKS) {
          nonPanicVks.add(vk);
          vks.add(vk);
        }
      }
      if (kb.mouseButton !== undefined) {
        const mouseVk = MOUSE_BUTTON_TO_WIN32_VK[kb.mouseButton];
        if (mouseVk !== undefined && !vks.has(mouseVk) && nonPanicVks.size < MAX_WATCHED_NON_PANIC_VKS) {
          nonPanicVks.add(mouseVk);
          vks.add(mouseVk);
        }
      }
    }
    return Array.from(vks).sort((a, b) => a - b);
  }

  private syncWinWatchedKeys(): void {
    const vks = this.computeWatchedWinVks();
    const watchedSet = new Set(vks);
    for (const hash of this.pressedKeys) {
      const vk = HASH_TO_WIN32_VK.get(hash);
      if (vk === undefined || !watchedSet.has(vk)) {
        this.pressedKeys.delete(hash);
      }
    }
    this.checkReleases();
    this.writeWinWatchLine(`WATCH ${vks.join(' ')}`);
  }

  private writeWinWatchLine(line: string): void {
    const child = this.winWatcher;
    const stdin = child?.stdin;
    if (!child || child.killed || !stdin || stdin.destroyed || stdin.writableEnded || !stdin.writable) {
      return;
    }
    try {
      stdin.write(`${line}\n`, () => {
        // ignore async EPIPE/EOF on keywatch shutdown
      });
    } catch {
      // ignore broken pipe on keywatch shutdown
    }
  }

  private handleWinKeywatchLine(line: string): void {
    const parts = line.split(/\s+/);
    if (parts.length < 2) return;
    const cmd = parts[0];
    if (cmd !== 'KD' && cmd !== 'KU') return;
    const vk = Number.parseInt(parts[1]!, 10);
    if (!Number.isInteger(vk) || vk < 1 || vk > 254) return;
    const isDown = cmd === 'KD';

    const mouseButton = WIN32_VK_TO_MOUSE_BUTTON[vk];
    if (mouseButton !== undefined) {
      if (isDown) {
        this.evaluateKeybindsWithMouse(mouseButton);
      } else {
        this.checkMouseReleases(mouseButton);
      }
      return;
    }

    const hashes = WIN32_VK_TO_HASHES.get(vk);
    if (!hashes) return;
    if (isDown) {
      for (const hash of hashes) this.pressedKeys.add(hash);
      this.evaluateKeybinds();
    } else {
      for (const hash of hashes) this.pressedKeys.delete(hash);
      this.checkReleases();
    }
  }

  private teardownWinKeywatch(): void {
    const child = this.winWatcher;
    this.winWatcher = null;
    this.winStdoutBuf = '';
    if (!child) return;

    child.stdin?.on('error', () => {
      // ignore async EPIPE/EOF on keywatch teardown
    });

    try {
      const stdin = child.stdin;
      if (stdin && !stdin.destroyed && !stdin.writableEnded && stdin.writable) {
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

  stop(): void {
    this.portal?.stop();
    this.portal = undefined;
    this.keybinds = [];
    if (this.portalStatus) this.sendPortalStatus({ state: 'idle', shortcuts: {} });
    if (!this.started && !this.winWatcher) return;
    for (const actionId of this.activeActions) {
      this.sendAction(actionId, false);
    }
    this.activeActions.clear();
    this.pressedKeys.clear();
    this.teardownWinKeywatch();
    this.removeHookListeners();
    try { this.hook?.stop(); } catch { /* ignore */ }
    this.started = false;
  }

  private removeHookListeners(): void {
    this.hook?.removeListener('keydown', this.onKeyDown);
    this.hook?.removeListener('keyup', this.onKeyUp);
    this.hook?.removeListener('mousedown', this.onMouseDown);
    this.hook?.removeListener('mouseup', this.onMouseUp);
  }

  checkAccessibility(): boolean {
    if (this.platform !== 'darwin') return true;
    return systemPreferences.isTrustedAccessibilityClient(false);
  }

  private computeWatchedKeyHashes(): Set<number> {
    const allowed = new Set<number>([...PANIC_CTRL_HASHES, ...PANIC_ALT_HASHES, PANIC_ESCAPE_HASH]);
    let nonPanicCount = 0;
    for (const kb of this.keybinds) {
      for (const h of kb.keys) {
        if (!allowed.has(h)) {
          if (nonPanicCount >= MAX_WATCHED_NON_PANIC_VKS) break;
          allowed.add(h);
          nonPanicCount += 1;
        }
      }
    }
    return allowed;
  }

  private onKeyDown(e: UiohookKeyboardEvent): void {
    const hash = UIOHOOK_TO_HASH.get(e.keycode);
    if (hash === undefined) return; // unmapped key — ignore
    // Security (CRIT-6): enforce the exact same watched-key cap on Linux X11 / macOS
    // as on Windows so uiohook-napi never acts as an unbounded OS keylogger.
    if (!this.computeWatchedKeyHashes().has(hash)) return;
    this.pressedKeys.add(hash);
    this.evaluateKeybinds();
  }

  private onKeyUp(e: UiohookKeyboardEvent): void {
    const hash = UIOHOOK_TO_HASH.get(e.keycode);
    if (hash === undefined) return;
    if (!this.pressedKeys.has(hash)) return;
    this.pressedKeys.delete(hash);
    this.checkReleases();
  }

  private onMouseDown(e: UiohookMouseEvent): void {
    const button = e.button as number;
    if (button <= 2) return;
    this.evaluateKeybindsWithMouse(button);
  }

  private onMouseUp(e: UiohookMouseEvent): void {
    const button = e.button as number;
    if (button <= 2) return;
    this.checkMouseReleases(button);
  }

  private evaluateKeybinds(): void {
    // Always honor built-in Ctrl+Alt+Escape panic kill-switch when the hook is active.
    if (!this.activeActions.has('remoteControlKillSwitch') && isPanicKillSwitchPressed(this.pressedKeys)) {
      this.activeActions.add('remoteControlKillSwitch');
      this.sendAction('remoteControlKillSwitch', true);
    }
    for (const kb of this.keybinds) {
      if (this.activeActions.has(kb.actionId)) continue;
      if (kb.mouseButton) continue;
      if (kb.keys.length === 0) continue;
      if (kb.keys.every((k) => this.pressedKeys.has(k))) {
        this.activeActions.add(kb.actionId);
        this.sendAction(kb.actionId, true);
      }
    }
  }

  private evaluateKeybindsWithMouse(mouseButton: number): void {
    for (const kb of this.keybinds) {
      if (this.activeActions.has(kb.actionId)) continue;
      if (kb.mouseButton !== mouseButton) continue;
      if (kb.keys.every((k) => this.pressedKeys.has(k))) {
        this.activeActions.add(kb.actionId);
        this.sendAction(kb.actionId, true);
      }
    }
  }

  private checkReleases(): void {
    for (const actionId of this.activeActions) {
      if (actionId === 'remoteControlKillSwitch' && !this.keybinds.some((k) => k.actionId === actionId)) {
        if (!isPanicKillSwitchPressed(this.pressedKeys)) {
          this.activeActions.delete(actionId);
          this.sendAction(actionId, false);
        }
        continue;
      }
      const kb = this.keybinds.find((k) => k.actionId === actionId);
      if (!kb) continue;
      if (kb.mouseButton) continue;
      if (!kb.keys.every((k) => this.pressedKeys.has(k))) {
        this.activeActions.delete(actionId);
        this.sendAction(actionId, false);
      }
    }
  }

  private checkMouseReleases(mouseButton: number): void {
    for (const actionId of this.activeActions) {
      const kb = this.keybinds.find((k) => k.actionId === actionId);
      if (!kb || kb.mouseButton !== mouseButton) continue;
      this.activeActions.delete(actionId);
      this.sendAction(actionId, false);
    }
  }

  private sendAction(actionId: string, pressed: boolean): void {
    if (!this.window || this.window.isDestroyed()) return;
    this.window.webContents.send('keybind-action', { actionId, pressed });
  }

  private sendAccessibilityStatus(trusted: boolean): void {
    if (!this.window || this.window.isDestroyed()) return;
    this.window.webContents.send('accessibility-status', { trusted });
  }
}
