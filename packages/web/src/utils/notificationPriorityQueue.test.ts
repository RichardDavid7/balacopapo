import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cancelDeferredAlertForMessage,
  cancelDeferredAlertsForChannel,
  clearAllDeferredAlerts,
  flushDeferredAlertsForOrigin,
  getPendingDeferredAlertCount,
  isMessageIdAtLeast,
  scheduleDeferredAlert,
} from './notificationPriorityQueue';

describe('notificationPriorityQueue', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    clearAllDeferredAlerts();
  });

  afterEach(() => {
    clearAllDeferredAlerts();
    vi.useRealTimers();
  });

  it('fires immediately when delayMs is 0', () => {
    const onFire = vi.fn();
    scheduleDeferredAlert({
      kind: 'os',
      origin: '',
      channelId: 'ch-1',
      messageId: '100',
      delayMs: 0,
      onFire,
    });
    expect(onFire).toHaveBeenCalledOnce();
    expect(getPendingDeferredAlertCount()).toBe(0);
  });

  it('defers alert by delayMs and fires if still unread', () => {
    const onFire = vi.fn();
    scheduleDeferredAlert({
      kind: 'os',
      origin: '',
      channelId: 'ch-1',
      messageId: '100',
      delayMs: 60_000,
      onFire,
    });
    expect(onFire).not.toHaveBeenCalled();
    vi.advanceTimersByTime(59_999);
    expect(onFire).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onFire).toHaveBeenCalledOnce();
    expect(getPendingDeferredAlertCount()).toBe(0);
  });

  it('cancels pending alert when channel_ack arrives for >= messageId', () => {
    const onOs = vi.fn();
    const onSound = vi.fn();
    scheduleDeferredAlert({
      kind: 'os',
      origin: '',
      channelId: 'ch-1',
      messageId: '200',
      delayMs: 60_000,
      onFire: onOs,
    });
    scheduleDeferredAlert({
      kind: 'sound',
      origin: '',
      channelId: 'ch-1',
      messageId: '200',
      delayMs: 60_000,
      onFire: onSound,
    });

    // Older ack must NOT cancel
    cancelDeferredAlertsForChannel('ch-1', '150');
    expect(getPendingDeferredAlertCount()).toBe(2);

    // Equal or newer ack cancels both
    cancelDeferredAlertsForChannel('ch-1', '200');
    expect(getPendingDeferredAlertCount()).toBe(0);

    vi.advanceTimersByTime(120_000);
    expect(onOs).not.toHaveBeenCalled();
    expect(onSound).not.toHaveBeenCalled();
  });

  it('keeps the first countdown ticking on burst messages while updating payload to the latest message', () => {
    const first = vi.fn();
    const second = vi.fn();
    scheduleDeferredAlert({
      kind: 'os',
      origin: '',
      channelId: 'ch-1',
      messageId: '100',
      delayMs: 60_000,
      onFire: first,
    });

    vi.advanceTimersByTime(40_000);

    scheduleDeferredAlert({
      kind: 'os',
      origin: '',
      channelId: 'ch-1',
      messageId: '105',
      delayMs: 60_000,
      onFire: second,
    });

    // Should fire 20s later (60s from first), using the latest callback
    vi.advanceTimersByTime(20_000);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();
  });

  it('flushes deferred alerts for an origin immediately when promoted to primary', () => {
    const homeFire = vi.fn();
    const remoteFire = vi.fn();
    scheduleDeferredAlert({
      kind: 'os',
      origin: '',
      channelId: 'ch-home',
      messageId: '100',
      delayMs: 60_000,
      onFire: homeFire,
    });
    scheduleDeferredAlert({
      kind: 'os',
      origin: 'https://remote.example',
      channelId: 'ch-remote',
      messageId: '200',
      delayMs: 60_000,
      onFire: remoteFire,
    });

    flushDeferredAlertsForOrigin('');
    expect(homeFire).toHaveBeenCalledOnce();
    expect(remoteFire).not.toHaveBeenCalled();
  });

  it('cancels pending alert if the pending message is deleted', () => {
    const onFire = vi.fn();
    scheduleDeferredAlert({
      kind: 'os',
      origin: '',
      channelId: 'ch-1',
      messageId: '300',
      delayMs: 60_000,
      onFire,
    });
    cancelDeferredAlertForMessage('ch-1', '300');
    vi.advanceTimersByTime(60_000);
    expect(onFire).not.toHaveBeenCalled();
  });

  it('compares snowflake and non-numeric IDs accurately', () => {
    expect(isMessageIdAtLeast('200', '100')).toBe(true);
    expect(isMessageIdAtLeast('100', '200')).toBe(false);
    expect(isMessageIdAtLeast('m1', 'm1')).toBe(true);
    expect(isMessageIdAtLeast(undefined, '100')).toBe(false);
  });
});
