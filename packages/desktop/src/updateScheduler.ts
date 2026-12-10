import type { UpdateStatus } from './updateStatus';

export const DEFAULT_STARTUP_CHECK_DELAY_MS = 3_000;
export const DEFAULT_PERIODIC_CHECK_INTERVAL_MS = 30 * 60_000; // 30 minutes
export const DEFAULT_RESUME_CHECK_DELAY_MS = 8_000;
export const DEFAULT_MIN_TRIGGER_GAP_MS = 60_000;
export const DEFAULT_RETRY_DELAYS_MS: readonly number[] = [
  15_000,
  60_000,
  5 * 60_000,
  15 * 60_000,
];

export type UpdateCheckTriggerSource =
  | 'startup'
  | 'window-loaded'
  | 'resume'
  | 'retry'
  | 'periodic';

export interface UpdateCheckSchedulerOptions {
  getPhase: () => UpdateStatus['phase'];
  runCheck: () => void;
  startupDelayMs?: number;
  periodicIntervalMs?: number;
  resumeDelayMs?: number;
  minTriggerGapMs?: number;
  retryDelaysMs?: readonly number[];
  now?: () => number;
}

export interface UpdateCheckScheduler {
  start(): void;
  onWindowLoaded(): void;
  onSystemResume(): void;
  onCheckSucceeded(): void;
  onCheckFailed(): void;
  onManualCheck(): void;
  dispose(): void;
}

function isBusyOrReady(phase: UpdateStatus['phase']): boolean {
  return phase === 'checking' || phase === 'downloading' || phase === 'ready';
}

/**
 * Coordinates automatic desktop update checks so releases published while the
 * app was closed are reliably detected and downloaded even if the initial
 * startup check raced Windows boot networking, DNS, or wake-from-sleep.
 */
export function createUpdateCheckScheduler(
  options: UpdateCheckSchedulerOptions,
): UpdateCheckScheduler {
  const startupDelayMs = options.startupDelayMs ?? DEFAULT_STARTUP_CHECK_DELAY_MS;
  const periodicIntervalMs = options.periodicIntervalMs ?? DEFAULT_PERIODIC_CHECK_INTERVAL_MS;
  const resumeDelayMs = options.resumeDelayMs ?? DEFAULT_RESUME_CHECK_DELAY_MS;
  const minTriggerGapMs = options.minTriggerGapMs ?? DEFAULT_MIN_TRIGGER_GAP_MS;
  const retryDelaysMs = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  const now = options.now ?? (() => Date.now());

  let startupTimer: ReturnType<typeof setTimeout> | null = null;
  let periodicTimer: ReturnType<typeof setInterval> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let resumeTimer: ReturnType<typeof setTimeout> | null = null;

  let started = false;
  let disposed = false;
  let hasSucceededCheck = false;
  let retryAttempt = 0;
  let lastAttemptAt = 0;

  const clearRetryTimer = () => {
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  };

  const trigger = (source: UpdateCheckTriggerSource): void => {
    if (disposed || !started) return;
    const phase = options.getPhase();
    if (isBusyOrReady(phase)) return;

    const ts = now();
    if (source === 'window-loaded') {
      // If the initial check already succeeded recently, avoid duplicating work;
      // if it hasn't succeeded yet (or failed during boot), run right away now
      // that the renderer actually reached the network.
      if (hasSucceededCheck && phase !== 'failed' && ts - lastAttemptAt < minTriggerGapMs) {
        return;
      }
    } else if (source === 'resume') {
      if (hasSucceededCheck && phase !== 'failed' && ts - lastAttemptAt < minTriggerGapMs) {
        return;
      }
    }

    clearRetryTimer();
    lastAttemptAt = ts;
    options.runCheck();
  };

  return {
    start(): void {
      if (started || disposed) return;
      started = true;

      startupTimer = setTimeout(() => {
        startupTimer = null;
        trigger('startup');
      }, startupDelayMs);

      periodicTimer = setInterval(() => {
        trigger('periodic');
      }, periodicIntervalMs);
    },

    onWindowLoaded(): void {
      if (disposed || !started) return;
      if (startupTimer !== null) {
        clearTimeout(startupTimer);
        startupTimer = null;
      }
      trigger('window-loaded');
    },

    onSystemResume(): void {
      if (disposed || !started) return;
      if (resumeTimer !== null) {
        clearTimeout(resumeTimer);
      }
      resumeTimer = setTimeout(() => {
        resumeTimer = null;
        trigger('resume');
      }, resumeDelayMs);
    },

    onCheckSucceeded(): void {
      hasSucceededCheck = true;
      retryAttempt = 0;
      clearRetryTimer();
    },

    onCheckFailed(): void {
      if (disposed || !started || retryDelaysMs.length === 0) return;
      if (isBusyOrReady(options.getPhase())) return;
      clearRetryTimer();
      const idx = Math.min(retryAttempt, retryDelaysMs.length - 1);
      const delay = retryDelaysMs[idx] ?? 60_000;
      retryAttempt += 1;
      retryTimer = setTimeout(() => {
        retryTimer = null;
        trigger('retry');
      }, delay);
    },

    onManualCheck(): void {
      retryAttempt = 0;
      clearRetryTimer();
      lastAttemptAt = now();
    },

    dispose(): void {
      disposed = true;
      if (startupTimer !== null) {
        clearTimeout(startupTimer);
        startupTimer = null;
      }
      if (periodicTimer !== null) {
        clearInterval(periodicTimer);
        periodicTimer = null;
      }
      if (resumeTimer !== null) {
        clearTimeout(resumeTimer);
        resumeTimer = null;
      }
      clearRetryTimer();
    },
  };
}
