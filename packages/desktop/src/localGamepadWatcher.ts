import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { findRemoteInputBinary } from './remoteInputInjector';

export interface LocalGamepadDevice {
  index: number;
  name: string;
  backend: 'xinput' | 'winmm';
}

export interface LocalGamepadStateEvent {
  index: number;
  buttons: number;
  lt: number;
  rt: number;
  lx: number;
  ly: number;
  rx: number;
  ry: number;
}

export interface LocalGamepadWatcherCallbacks {
  onPads?: (pads: LocalGamepadDevice[]) => void;
  onState?: (state: LocalGamepadStateEvent) => void;
}

type ExecFileFn = (
  file: string,
  args: readonly string[],
  options: { timeout: number; windowsHide: boolean; encoding: 'utf8' },
  callback: (error: Error | null, stdout: string, stderr: string) => void,
) => unknown;

export function parseLocalPadsJson(rawJson: string): LocalGamepadDevice[] {
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    const arr = Array.isArray(parsed)
      ? parsed
      : (parsed && typeof parsed === 'object' && Array.isArray((parsed as { pads?: unknown }).pads)
          ? (parsed as { pads: unknown[] }).pads
          : []);
    const out: LocalGamepadDevice[] = [];
    for (const item of arr) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as { index?: unknown; name?: unknown; backend?: unknown };
      if (typeof obj.index !== 'number' || !Number.isInteger(obj.index) || obj.index < 0) continue;
      if (typeof obj.name !== 'string' || !obj.name.trim()) continue;
      const backend = obj.backend === 'winmm' ? 'winmm' : 'xinput';
      out.push({ index: obj.index, name: obj.name.trim(), backend });
    }
    return out;
  } catch {
    return [];
  }
}

export function parseLocalGamepadStateLine(line: string): LocalGamepadStateEvent | null {
  if (!line.startsWith('GP_STATE ')) return null;
  const parts = line.trim().split(/\s+/);
  if (parts.length !== 9) return null;
  const nums = parts.slice(1).map((p) => Number(p));
  if (nums.some((n) => !Number.isFinite(n))) return null;
  const [index, buttons, lt, rt, lx, ly, rx, ry] = nums as [
    number, number, number, number, number, number, number, number,
  ];
  return {
    index: Math.max(0, Math.trunc(index)),
    buttons: Math.max(0, Math.min(0xffff, Math.trunc(buttons))),
    lt: Math.max(0, Math.min(255, Math.trunc(lt))),
    rt: Math.max(0, Math.min(255, Math.trunc(rt))),
    lx: Math.max(-32768, Math.min(32767, Math.trunc(lx))),
    ly: Math.max(-32768, Math.min(32767, Math.trunc(ly))),
    rx: Math.max(-32768, Math.min(32767, Math.trunc(rx))),
    ry: Math.max(-32768, Math.min(32767, Math.trunc(ry))),
  };
}

/**
 * Native Windows physical gamepad watcher backed by `balacopapo-remote-input.exe`
 * (`XInputGetState` + `winmm` DirectInput fallback). Solves Chromium/Electron
 * `navigator.getGamepads()` blind spots on Windows (missing DirectInput pads,
 * sandboxed renderer gesture requirements, and unfocused window polling).
 */
export class LocalGamepadWatcher {
  private child: ChildProcess | null = null;
  private stdoutBuf = '';
  private callbacks: LocalGamepadWatcherCallbacks = {};
  private readonly platform: NodeJS.Platform;
  private readonly spawnFn: typeof spawn;
  private readonly execFileFn: ExecFileFn;
  private readonly findBinaryFn: () => string | null;

  constructor(opts?: {
    platform?: NodeJS.Platform;
    spawnFn?: typeof spawn;
    execFileFn?: ExecFileFn;
    findBinary?: () => string | null;
  }) {
    this.platform = opts?.platform ?? process.platform;
    this.spawnFn = opts?.spawnFn ?? spawn;
    this.execFileFn = opts?.execFileFn ?? execFile;
    this.findBinaryFn = opts?.findBinary ?? (() => findRemoteInputBinary(this.platform));
  }

  isRunning(): boolean {
    return this.child !== null && !this.child.killed;
  }

  probeLocalGamepadsAsync(): Promise<LocalGamepadDevice[]> {
    if (this.platform !== 'win32') return Promise.resolve([]);
    const bin = this.findBinaryFn();
    if (!bin) return Promise.resolve([]);

    return new Promise((resolve) => {
      try {
        this.execFileFn(
          bin,
          ['--probe-local-gamepads'],
          { timeout: 1500, windowsHide: true, encoding: 'utf8' },
          (err, stdout) => {
            if (err || typeof stdout !== 'string') {
              resolve([]);
              return;
            }
            resolve(parseLocalPadsJson(stdout.trim()));
          },
        );
      } catch {
        resolve([]);
      }
    });
  }

  start(callbacks: LocalGamepadWatcherCallbacks, selectedIndex?: number | null): boolean {
    this.callbacks = callbacks;
    if (this.platform !== 'win32') return false;
    if (this.child && !this.child.killed) {
      if (selectedIndex !== undefined) {
        this.selectIndex(selectedIndex);
      }
      return true;
    }

    const bin = this.findBinaryFn();
    if (!bin) return false;

    try {
      const child = this.spawnFn(bin, ['--gamepad-watch'], {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'ignore'],
      });
      this.child = child;
      this.stdoutBuf = '';

      child.stdout?.setEncoding('utf8');
      child.stdout?.on('data', (chunk: string) => {
        if (this.child !== child) return;
        this.stdoutBuf += chunk;
        let nl = this.stdoutBuf.indexOf('\n');
        while (nl !== -1) {
          const line = this.stdoutBuf.slice(0, nl).trim();
          this.stdoutBuf = this.stdoutBuf.slice(nl + 1);
          this.handleLine(line);
          nl = this.stdoutBuf.indexOf('\n');
        }
      });

      child.stdin?.on('error', () => {
        // ignore broken pipe during teardown
      });
      child.on('error', () => {
        if (this.child === child) this.child = null;
      });
      child.on('exit', () => {
        if (this.child === child) this.child = null;
      });

      if (selectedIndex !== undefined && selectedIndex !== null) {
        this.selectIndex(selectedIndex);
      }
      return true;
    } catch {
      this.child = null;
      return false;
    }
  }

  selectIndex(index: number | null): void {
    const stdin = this.child?.stdin;
    if (!this.child || this.child.killed || !stdin || stdin.destroyed || stdin.writableEnded || !stdin.writable) {
      return;
    }
    const cmd = typeof index === 'number' && Number.isInteger(index) && index >= 0
      ? `SELECT ${index}\n`
      : 'SELECT_AUTO\n';
    try {
      stdin.write(cmd, () => { /* ignore EPIPE */ });
    } catch {
      // ignore
    }
  }

  stop(): void {
    const child = this.child;
    this.child = null;
    this.stdoutBuf = '';
    if (!child) return;

    try {
      const stdin = child.stdin;
      if (stdin && !stdin.destroyed && !stdin.writableEnded) {
        stdin.write('Q\n', () => { /* ignore */ });
        stdin.end(() => { /* ignore */ });
      }
    } catch {
      // ignore
    }

    const killTimer = setTimeout(() => {
      try {
        if (!child.killed) child.kill();
      } catch { /* ignore */ }
    }, 80);
    killTimer.unref?.();
    child.once('exit', () => clearTimeout(killTimer));
  }

  private handleLine(line: string): void {
    if (!line) return;
    if (line.startsWith('PADS ')) {
      const pads = parseLocalPadsJson(line.slice(5));
      this.callbacks.onPads?.(pads);
      return;
    }
    const state = parseLocalGamepadStateLine(line);
    if (state) {
      this.callbacks.onState?.(state);
    }
  }
}
