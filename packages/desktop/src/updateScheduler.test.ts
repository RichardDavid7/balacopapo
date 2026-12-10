import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { UpdateStatus } from './updateStatus';
import {
  createUpdateCheckScheduler,
  DEFAULT_PERIODIC_CHECK_INTERVAL_MS,
  DEFAULT_RESUME_CHECK_DELAY_MS,
  DEFAULT_RETRY_DELAYS_MS,
  DEFAULT_STARTUP_CHECK_DELAY_MS,
} from './updateScheduler';

describe('createUpdateCheckScheduler', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('retries with exponential backoff when the startup check fails offline and stops once it succeeds', () => {
    let phase: UpdateStatus['phase'] = 'idle';
    const runCheck = vi.fn(() => {
      phase = 'checking';
    });

    const scheduler = createUpdateCheckScheduler({
      getPhase: () => phase,
      runCheck,
    });
    scheduler.start();

    // Initial check fires at 3s
    vi.advanceTimersByTime(DEFAULT_STARTUP_CHECK_DELAY_MS);
    expect(runCheck).toHaveBeenCalledTimes(1);

    // Simulate boot-time offline failure
    phase = 'failed';
    scheduler.onCheckFailed();

    // First retry fires at 15s
    vi.advanceTimersByTime(DEFAULT_RETRY_DELAYS_MS[0]! - 1);
    expect(runCheck).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(runCheck).toHaveBeenCalledTimes(2);

    // Fail a second time -> second retry at 60s
    phase = 'failed';
    scheduler.onCheckFailed();
    vi.advanceTimersByTime(DEFAULT_RETRY_DELAYS_MS[1]!);
    expect(runCheck).toHaveBeenCalledTimes(3);

    // Now succeed -> no further retries until periodic interval
    phase = 'idle';
    scheduler.onCheckSucceeded();
    vi.advanceTimersByTime(DEFAULT_RETRY_DELAYS_MS[2]!);
    expect(runCheck).toHaveBeenCalledTimes(3);

    // Periodic check fires every 30 minutes
    vi.advanceTimersByTime(DEFAULT_PERIODIC_CHECK_INTERVAL_MS);
    expect(runCheck).toHaveBeenCalledTimes(4);

    scheduler.dispose();
  });

  it('triggers immediately on window load when initial check failed or has not yet succeeded', () => {
    let phase: UpdateStatus['phase'] = 'failed';
    const runCheck = vi.fn();

    const scheduler = createUpdateCheckScheduler({
      getPhase: () => phase,
      runCheck,
    });
    scheduler.start();

    // Window finishes loading before the 3s startup timer -> cancels startup timer and checks now
    scheduler.onWindowLoaded();
    expect(runCheck).toHaveBeenCalledTimes(1);

    // Startup timer must not double-fire
    vi.advanceTimersByTime(DEFAULT_STARTUP_CHECK_DELAY_MS);
    expect(runCheck).toHaveBeenCalledTimes(1);

    // Once a check has succeeded recently, another did-finish-load does not spam checks
    phase = 'idle';
    scheduler.onCheckSucceeded();
    scheduler.onWindowLoaded();
    expect(runCheck).toHaveBeenCalledTimes(1);

    scheduler.dispose();
  });

  it('re-checks after system resume but never clobbers an active download or ready update', () => {
    let phase: UpdateStatus['phase'] = 'idle';
    const runCheck = vi.fn();

    const scheduler = createUpdateCheckScheduler({
      getPhase: () => phase,
      runCheck,
    });
    scheduler.start();
    vi.advanceTimersByTime(DEFAULT_STARTUP_CHECK_DELAY_MS);
    scheduler.onCheckSucceeded();
    expect(runCheck).toHaveBeenCalledTimes(1);

    // Advance past min gap and resume from sleep
    vi.advanceTimersByTime(120_000);
    scheduler.onSystemResume();
    vi.advanceTimersByTime(DEFAULT_RESUME_CHECK_DELAY_MS);
    expect(runCheck).toHaveBeenCalledTimes(2);

    // Once downloading or ready, periodic/resume/window-loaded checks must be skipped
    phase = 'ready';
    scheduler.onSystemResume();
    scheduler.onWindowLoaded();
    vi.advanceTimersByTime(DEFAULT_PERIODIC_CHECK_INTERVAL_MS * 2);
    expect(runCheck).toHaveBeenCalledTimes(2);

    scheduler.dispose();
  });
});
