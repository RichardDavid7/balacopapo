import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createBackgroundUnloadController } from './backgroundUnload';

describe('createBackgroundUnloadController', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('does not unload when disabled', () => {
    const onUnload = vi.fn();
    const ctl = createBackgroundUnloadController({ initialEnabled: false, delayMs: 5000, onUnload });

    ctl.markHidden();
    vi.advanceTimersByTime(10_000);

    expect(onUnload).not.toHaveBeenCalled();
    expect(ctl.isUnloaded()).toBe(false);
  });

  it('unloads after delay when hidden and enabled', () => {
    const onUnload = vi.fn();
    const ctl = createBackgroundUnloadController({ initialEnabled: true, delayMs: 5000, onUnload });

    ctl.markHidden();
    vi.advanceTimersByTime(4999);
    expect(onUnload).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(onUnload).toHaveBeenCalledTimes(1);
    expect(ctl.isUnloaded()).toBe(true);

    ctl.markShown();
    expect(ctl.isUnloaded()).toBe(false);
  });

  it('cancels unload when window is shown before delay elapses', () => {
    const onUnload = vi.fn();
    const ctl = createBackgroundUnloadController({ initialEnabled: true, delayMs: 5000, onUnload });

    ctl.markHidden();
    vi.advanceTimersByTime(2500);
    ctl.markShown();
    vi.advanceTimersByTime(10_000);

    expect(onUnload).not.toHaveBeenCalled();
  });

  it('never unloads during an active voice call, then unloads after call ends if still hidden', () => {
    const onUnload = vi.fn();
    const ctl = createBackgroundUnloadController({ initialEnabled: true, delayMs: 5000, onUnload });

    ctl.setInVoiceCall(true);
    ctl.markHidden();
    vi.advanceTimersByTime(20_000);
    expect(onUnload).not.toHaveBeenCalled();

    ctl.setInVoiceCall(false);
    vi.advanceTimersByTime(5000);
    expect(onUnload).toHaveBeenCalledTimes(1);
    expect(ctl.isUnloaded()).toBe(true);
  });
});
