/**
 * Software-rendering ("no GPU") mode for the desktop shell.
 *
 * Chromium's GPU process keeps compositor surfaces, raster tiles, shader caches
 * and video textures in VRAM. On 2–4 GB cards (or when a game needs every
 * megabyte) the user can move all of that to the CPU/RAM instead. The switch has
 * to be applied before `app.whenReady()` (`app.disableHardwareAcceleration()`),
 * so the preference lives in a tiny JSON file that is read synchronously at boot.
 *
 * The module is Electron-free so every decision is unit-tested.
 */
import fs from 'fs';
import path from 'path';

export type RenderingPreference = 'auto' | 'hardware' | 'software';
export type RenderingReason = 'default' | 'user' | 'env' | 'cli' | 'gpu-crashes';

export interface RenderingState {
  preference: RenderingPreference;
  /** Set once repeated GPU process crashes were seen while `preference === 'auto'`. */
  autoSoftware: boolean;
  /** Timestamps (ms) of recent GPU process crashes, pruned to `GPU_CRASH_WINDOW_MS`. */
  gpuCrashes: number[];
}

export interface RenderingDecision {
  software: boolean;
  reason: RenderingReason;
}

export interface RenderingInfo {
  preference: RenderingPreference;
  /** What the running process is actually using. */
  active: 'hardware' | 'software';
  activeReason: RenderingReason;
  /** What the next launch will use. */
  next: 'hardware' | 'software';
  restartRequired: boolean;
  /** True when software mode was chosen automatically after GPU crashes. */
  autoFallback: boolean;
}

export const GPU_CRASH_WINDOW_MS = 10 * 60_000;
export const GPU_CRASH_THRESHOLD = 2;
const MAX_TRACKED_CRASHES = 16;

const GPU_CRASH_REASONS: ReadonlySet<string> = new Set([
  'crashed',
  'abnormal-exit',
  'launch-failed',
  'oom',
  'integrity-failure',
]);

export function defaultRenderingState(): RenderingState {
  return { preference: 'auto', autoSoftware: false, gpuCrashes: [] };
}

function isPreference(value: unknown): value is RenderingPreference {
  return value === 'auto' || value === 'hardware' || value === 'software';
}

export function normalizeRenderingState(raw: unknown): RenderingState {
  if (!raw || typeof raw !== 'object') return defaultRenderingState();
  const obj = raw as Partial<RenderingState>;
  const crashes = Array.isArray(obj.gpuCrashes)
    ? obj.gpuCrashes.filter((n): n is number => typeof n === 'number' && Number.isFinite(n)).slice(-MAX_TRACKED_CRASHES)
    : [];
  return {
    preference: isPreference(obj.preference) ? obj.preference : 'auto',
    autoSoftware: obj.autoSoftware === true,
    gpuCrashes: crashes,
  };
}

/** Chromium reports `clean-exit` and `killed` for ordinary shutdowns; only real faults count. */
export function isGpuCrashReason(reason: string | undefined): boolean {
  return typeof reason === 'string' && GPU_CRASH_REASONS.has(reason);
}

export function resolveRenderingMode(
  state: RenderingState,
  env: NodeJS.ProcessEnv = process.env,
  argv: readonly string[] = process.argv,
): RenderingDecision {
  if (argv.includes('--software-rendering')) return { software: true, reason: 'cli' };
  const envValue = env.BALACOPAPO_SOFTWARE_RENDERING;
  if (envValue === '1') return { software: true, reason: 'env' };
  if (envValue === '0') return { software: false, reason: 'env' };
  if (state.preference === 'software') return { software: true, reason: 'user' };
  if (state.preference === 'hardware') return { software: false, reason: 'user' };
  if (state.autoSoftware) return { software: true, reason: 'gpu-crashes' };
  return { software: false, reason: 'default' };
}

/** Records a GPU crash; flips `autoSoftware` after repeated crashes in a short window. */
export function recordGpuCrash(
  state: RenderingState,
  now: number,
): { state: RenderingState; triggeredFallback: boolean } {
  const recent = [...state.gpuCrashes, now].filter((t) => now - t <= GPU_CRASH_WINDOW_MS);
  const next: RenderingState = { ...state, gpuCrashes: recent.slice(-MAX_TRACKED_CRASHES) };
  const shouldFallback =
    state.preference === 'auto' && !state.autoSoftware && recent.length >= GPU_CRASH_THRESHOLD;
  if (shouldFallback) next.autoSoftware = true;
  return { state: next, triggeredFallback: shouldFallback };
}

/** An explicit choice wipes the automatic fallback and the crash history. */
export function withPreference(preference: RenderingPreference): RenderingState {
  return { preference, autoSoftware: false, gpuCrashes: [] };
}

export function buildRenderingInfo(
  state: RenderingState,
  active: RenderingDecision,
  env: NodeJS.ProcessEnv = process.env,
  argv: readonly string[] = process.argv,
): RenderingInfo {
  const next = resolveRenderingMode(state, env, argv);
  return {
    preference: state.preference,
    active: active.software ? 'software' : 'hardware',
    activeReason: active.reason,
    next: next.software ? 'software' : 'hardware',
    restartRequired: next.software !== active.software,
    autoFallback: state.autoSoftware && state.preference === 'auto',
  };
}

export function loadRenderingState(filePath: string): RenderingState {
  try {
    return normalizeRenderingState(JSON.parse(fs.readFileSync(filePath, 'utf-8')));
  } catch {
    return defaultRenderingState();
  }
}

export function saveRenderingState(filePath: string, state: RenderingState): void {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state));
    fs.renameSync(tmp, filePath);
  } catch (err) {
    console.warn('[rendering] Failed to persist rendering mode:', err);
  }
}
