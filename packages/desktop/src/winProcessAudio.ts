import path from 'path';
import fs from 'fs';
import http from 'http';
import { spawn, type ChildProcess } from 'child_process';

/**
 * Windows per-window / process-excluded audio capture controller.
 *
 * Wraps the optional native Rust N-API addon (`wasapi_loopback.node`) built on
 * Windows 10 20348+ / Windows 11 WASAPI Process Loopback. When the addon is
 * present, it exposes a localhost HTTP stream of raw 48 kHz stereo f32le PCM
 * audio that the renderer reads into a Web Audio `MediaStreamAudioDestinationNode`.
 *
 * Outside Windows, or whenever the native binary is absent, every method
 * degrades gracefully without throwing so the renderer falls back to Chromium's
 * standard loopback capture.
 */

export interface WasapiLoopbackStartArgs {
  hwnd?: number;
  pid?: number;
  excludeSelf?: boolean;
}

export interface WasapiLoopbackModule {
  isSupported?: () => boolean;
  getPidFromHwnd?: (hwnd: number) => number | null | undefined;
  startCapture?: (opts: WasapiLoopbackStartArgs) => string | { url: string };
  start?: (opts: WasapiLoopbackStartArgs) => string | { url: string };
  stopCapture?: () => void;
  stop?: () => void;
}

export interface WinProcessAudioStartOptions {
  /** Electron desktopCapturer source id, e.g. `"window:12345:0"` or `"screen:0:0"`. */
  sourceId?: string | null;
  /** Exclude this Electron process tree from system loopback when no target window is isolated. */
  excludeSelf?: boolean;
  /** Desired channel count: 2 (Stereo), 6 (5.1), or 8 (7.1). Defaults to 2. */
  channels?: 2 | 6 | 8;
}

export type WinProcessAudioStartResult =
  | { ok: true; url: string; channels?: number; sampleRate?: number; transport?: 'ipc' | 'http' }
  | { ok: false; reason: string };

export interface WinProcessAudioController {
  isAvailable(): boolean;
  start(opts?: WinProcessAudioStartOptions): WinProcessAudioStartResult;
  startAsync(
    opts?: WinProcessAudioStartOptions,
    onPcmChunk?: (chunk: Uint8Array) => void,
  ): Promise<WinProcessAudioStartResult>;
  stop(): void;
}

export interface WinProcessAudioDeps {
  platform: NodeJS.Platform;
  resourcesPath: string;
  devResourcesDir: string;
  loadAddon: (addonPath: string) => WasapiLoopbackModule;
  log?: (message: string, ...args: unknown[]) => void;
}

const WINDOW_SOURCE_RE = /^window:(\d+):/;

/**
 * Extracts the Win32 window handle (HWND) from an Electron desktopCapturer
 * source id such as `"window:123456:0"`. Returns `null` for screens or
 * malformed ids.
 */
export function parseHwndFromSourceId(sourceId: string): number | null {
  if (typeof sourceId !== 'string') return null;
  const match = WINDOW_SOURCE_RE.exec(sourceId.trim());
  if (!match) return null;
  const parsed = Number(match[1]);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) return null;
  return parsed;
}

function defaultLoadAddon(addonPath: string): WasapiLoopbackModule {
  // Dynamic require for optional native binary placed alongside packaged resources or in dev.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require(addonPath) as WasapiLoopbackModule;
}

export function createWinProcessAudioController(
  overrides: Partial<WinProcessAudioDeps> = {},
): WinProcessAudioController {
  const isElectron = Boolean((process.versions as Record<string, string | undefined>).electron);
  const isPackaged = isElectron && !(process as NodeJS.Process & { defaultApp?: boolean }).defaultApp;

  const deps: WinProcessAudioDeps = {
    platform: process.platform,
    resourcesPath: (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath ?? '',
    devResourcesDir: isPackaged ? '' : path.join(__dirname, '..', 'resources'),
    loadAddon: defaultLoadAddon,
    log: (message, ...args) => console.warn('[Main:WinProcessAudio]', message, ...args),
    ...overrides,
  };

  const log = deps.log ?? (() => undefined);
  let cachedModule: WasapiLoopbackModule | null | undefined;
  let active = false;
  let helperChild: ChildProcess | null = null;
  let pcmReq: http.ClientRequest | null = null;

  function findHelperBinary(): string | null {
    if (deps.platform !== 'win32') return null;
    const candidates: string[] = [];
    if (deps.resourcesPath) {
      candidates.push(path.join(deps.resourcesPath, 'bin', 'balacopapo-wasapi-audio.exe'));
    }
    if (deps.devResourcesDir) {
      candidates.push(path.join(deps.devResourcesDir, 'bin', 'balacopapo-wasapi-audio.exe'));
      candidates.push(
        path.resolve(deps.devResourcesDir, '..', '..', '..', 'clients', 'wasapi-audio-helper', 'target', 'release', 'balacopapo-wasapi-audio.exe'),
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

  function loadModule(): WasapiLoopbackModule | null {
    if (cachedModule !== undefined) return cachedModule;
    if (deps.platform !== 'win32') {
      cachedModule = null;
      return null;
    }

    const candidates: string[] = [];
    if (deps.resourcesPath) {
      candidates.push(path.join(deps.resourcesPath, 'wasapi_loopback.node'));
    }
    if (deps.devResourcesDir) {
      const devPath = path.join(deps.devResourcesDir, 'wasapi_loopback.node');
      if (!candidates.includes(devPath)) candidates.push(devPath);
    }

    let lastErr: unknown;
    for (const candidate of candidates) {
      try {
        const mod = deps.loadAddon(candidate);
        if (mod && (typeof mod.startCapture === 'function' || typeof mod.start === 'function')) {
          cachedModule = mod;
          return mod;
        }
      } catch (err) {
        lastErr = err;
      }
    }

    if (lastErr) {
      log('wasapi_loopback.node could not be loaded (falling back to Chromium loopback):', lastErr);
    }
    cachedModule = null;
    return null;
  }

  function unavailableReason(): string | null {
    if (deps.platform !== 'win32') return 'unsupported-platform';
    const mod = loadModule();
    if (!mod) return 'module-missing';
    if (typeof mod.isSupported === 'function') {
      try {
        if (!mod.isSupported()) return 'unsupported-os';
      } catch (err) {
        log('isSupported probe failed:', err);
        return 'unsupported-os';
      }
    }
    return null;
  }

  function stopInternal(): void {
    if (pcmReq) {
      const req = pcmReq;
      pcmReq = null;
      try {
        req.destroy();
      } catch { /* ignore */ }
    }
    if (helperChild) {
      const child = helperChild;
      helperChild = null;
      child.stdin?.on('error', () => {
        // ignore async EPIPE/EOF errors on helper teardown
      });
      try {
        const stdin = child.stdin;
        if (stdin && !stdin.destroyed && !stdin.writableEnded) {
          stdin.end(() => {
            // ignore async teardown finish
          });
        }
      } catch { /* ignore */ }
      try {
        if (!child.killed) {
          child.kill();
        }
      } catch { /* ignore */ }
    }
    if (!active) return;
    active = false;
    const mod = cachedModule;
    if (!mod) return;
    try {
      if (typeof mod.stopCapture === 'function') {
        mod.stopCapture();
      } else if (typeof mod.stop === 'function') {
        mod.stop();
      }
    } catch (err) {
      log('stop failed:', err);
    }
  }

  function startHelperProcess(
    opts?: WinProcessAudioStartOptions,
    onPcmChunk?: (chunk: Uint8Array) => void,
  ): Promise<WinProcessAudioStartResult> {
    const binPath = findHelperBinary();
    if (!binPath) return Promise.resolve({ ok: false, reason: 'module-missing' });

    stopInternal();

    const hwnd = opts?.sourceId ? parseHwndFromSourceId(opts.sourceId) : null;
    const channels = opts?.channels === 8 ? 8 : opts?.channels === 6 ? 6 : 2;
    const cliArgs: string[] = ['--channels', String(channels)];
    if (hwnd !== null) {
      cliArgs.push('--hwnd', String(hwnd));
    } else {
      cliArgs.push('--exclude-pid', String(process.pid));
    }

    return new Promise<WinProcessAudioStartResult>((resolve) => {
      let settled = false;
      const finish = (res: WinProcessAudioStartResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(res);
      };

      let child: ChildProcess;
      try {
        child = spawn(binPath, cliArgs, {
          stdio: ['pipe', 'pipe', 'ignore'],
          windowsHide: true,
        });
      } catch (err) {
        log('failed to spawn balacopapo-wasapi-audio.exe:', err);
        finish({ ok: false, reason: 'spawn-failed' });
        return;
      }

      helperChild = child;
      child.stdin?.on('error', () => {
        // ignore async EPIPE/EOF errors on helper stdin
      });
      let stdoutBuf = '';

      const timer = setTimeout(() => {
        log('balacopapo-wasapi-audio.exe timed out before ready');
        stopInternal();
        finish({ ok: false, reason: 'timeout' });
      }, 6000);

      child.stdout?.on('data', (chunk: Buffer) => {
        if (settled) return;
        stdoutBuf += chunk.toString('utf8');
        const newlineIdx = stdoutBuf.indexOf('\n');
        if (newlineIdx === -1) return;
        const line = stdoutBuf.slice(0, newlineIdx).trim();
        try {
          const parsed = JSON.parse(line) as {
            ok?: boolean;
            url?: string;
            channels?: number;
            sampleRate?: number;
            reason?: string;
          };
          if (parsed.ok && typeof parsed.url === 'string' && parsed.url.length > 0) {
            active = true;
            const resolvedChannels = parsed.channels ?? channels;
            const resolvedSampleRate = parsed.sampleRate ?? 48000;
            if (onPcmChunk) {
              // Pipe the localhost PCM stream inside Electron's main process and forward
              // chunks over IPC so the HTTPS renderer is never blocked by CSP or Mixed Content.
              const req = http.get(parsed.url, (res) => {
                res.on('data', (buf: Buffer) => {
                  if (helperChild === child && active) {
                    onPcmChunk(buf);
                  }
                });
                res.on('error', (err) => {
                  if (active) log('PCM HTTP response error:', err);
                });
              });
              req.on('error', (err) => {
                if (active) log('PCM HTTP request error:', err);
              });
              pcmReq = req;
              finish({
                ok: true,
                url: parsed.url,
                channels: resolvedChannels,
                sampleRate: resolvedSampleRate,
                transport: 'ipc',
              });
            } else {
              finish({
                ok: true,
                url: parsed.url,
                channels: resolvedChannels,
                sampleRate: resolvedSampleRate,
                transport: 'http',
              });
            }
          } else {
            stopInternal();
            finish({ ok: false, reason: parsed.reason ?? 'helper-error' });
          }
        } catch {
          stopInternal();
          finish({ ok: false, reason: 'invalid-helper-output' });
        }
      });

      child.on('error', (err) => {
        log('helper process error:', err);
        if (helperChild === child) helperChild = null;
        finish({ ok: false, reason: 'spawn-error' });
      });

      child.on('exit', (code) => {
        if (helperChild === child) {
          helperChild = null;
          active = false;
        }
        finish({ ok: false, reason: `helper-exit-${code ?? 'null'}` });
      });
    });
  }

  return {
    isAvailable(): boolean {
      const reason = unavailableReason();
      if (reason === 'unsupported-platform' || reason === 'unsupported-os') {
        return false;
      }
      return reason === null || findHelperBinary() !== null;
    },

    start(opts?: WinProcessAudioStartOptions): WinProcessAudioStartResult {
      const reason = unavailableReason();
      if (reason) return { ok: false, reason };

      const mod = cachedModule as WasapiLoopbackModule;
      const startFn = mod.startCapture ?? mod.start;
      if (!startFn) return { ok: false, reason: 'module-missing' };

      // Ensure any previous session is torn down cleanly before starting a new one.
      stopInternal();

      const hwnd = opts?.sourceId ? parseHwndFromSourceId(opts.sourceId) : null;
      let pid: number | undefined;
      if (hwnd !== null && typeof mod.getPidFromHwnd === 'function') {
        try {
          const resolved = mod.getPidFromHwnd(hwnd);
          if (typeof resolved === 'number' && Number.isInteger(resolved) && resolved > 0) {
            pid = resolved;
          }
        } catch (err) {
          log('getPidFromHwnd failed:', err);
        }
      }

      const args: WasapiLoopbackStartArgs = {
        ...(hwnd !== null ? { hwnd } : {}),
        ...(pid !== undefined ? { pid } : {}),
        excludeSelf: opts?.excludeSelf ?? true,
      };

      try {
        const result = startFn(args);
        const url = typeof result === 'string' ? result : result?.url;
        if (typeof url !== 'string' || url.trim().length === 0) {
          return { ok: false, reason: 'invalid-url' };
        }
        active = true;
        return { ok: true, url };
      } catch (err) {
        log('start failed:', err);
        active = false;
        return { ok: false, reason: 'start-failed' };
      }
    },

    async startAsync(
      opts?: WinProcessAudioStartOptions,
      onPcmChunk?: (chunk: Uint8Array) => void,
    ): Promise<WinProcessAudioStartResult> {
      if (deps.platform !== 'win32') return { ok: false, reason: 'unsupported-platform' };
      // Prefer the native Rust WASAPI Process Loopback helper (supports 2.0 / 5.1 / 7.1 + per-app HWND)
      if (findHelperBinary() !== null) {
        return startHelperProcess(opts, onPcmChunk);
      }
      return this.start(opts);
    },

    stop(): void {
      stopInternal();
    },
  };
}
