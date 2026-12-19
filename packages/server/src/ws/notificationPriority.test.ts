import { describe, it, expect } from 'vitest';
import {
  ACTIVE_DEVICE_FRESHNESS_MS,
  FOCUSED_DEVICE_FRESHNESS_MS,
  PRIMARY_SWITCH_HYSTERESIS_MS,
  clampNotificationPriorityDelaySeconds,
  computeNotificationPriorities,
  selectPrimarySession,
  type SessionActivityEntry,
} from './notificationPriority.js';

describe('notificationPriority (Discord-style cross-device routing)', () => {
  const now = 1_700_000_000_000;

  function makeSession(
    id: string,
    overrides: Partial<SessionActivityEntry<string>> = {},
  ): SessionActivityEntry<string> {
    return {
      id,
      clientKind: 'desktop',
      focused: false,
      active: false,
      lastInteractionAt: now - 10_000,
      activeChannelId: null,
      inVoiceCall: false,
      ...overrides,
    };
  }

  it('never defers when only a single device is connected', () => {
    const mobile = makeSession('mob', { clientKind: 'mobile', focused: false, active: false });
    const map = computeNotificationPriorities([mobile], 60, now);
    expect(map.get('mob')).toEqual({
      isPrimary: true,
      delayMs: 0,
      primaryClient: null,
      activeSessions: 1,
    });
  });

  it('never defers when delaySeconds is 0 (feature disabled)', () => {
    const desktop = makeSession('desk', { clientKind: 'desktop', focused: true, active: true });
    const mobile = makeSession('mob', { clientKind: 'mobile', focused: false, active: false });
    const map = computeNotificationPriorities([desktop, mobile], 0, now);
    expect(map.get('desk')?.delayMs).toBe(0);
    expect(map.get('mob')?.delayMs).toBe(0);
    expect(map.get('mob')?.isPrimary).toBe(true);
  });

  it('prioritizes focused+active desktop and defers background mobile by configured delay', () => {
    const desktop = makeSession('desk', { clientKind: 'desktop', focused: true, active: true });
    const mobile = makeSession('mob', { clientKind: 'mobile', focused: false, active: false });
    const map = computeNotificationPriorities([desktop, mobile], 60, now);

    expect(map.get('desk')).toEqual({
      isPrimary: true,
      delayMs: 0,
      primaryClient: 'desktop',
      activeSessions: 2,
    });
    expect(map.get('mob')).toEqual({
      isPrimary: false,
      delayMs: 60_000,
      primaryClient: 'desktop',
      activeSessions: 2,
    });
  });

  it('switches primary to mobile when mobile is focused+active even if desktop is active in background', () => {
    const desktop = makeSession('desk', {
      clientKind: 'desktop',
      focused: false,
      active: true,
      lastInteractionAt: now - 1_000,
    });
    const mobile = makeSession('mob', {
      clientKind: 'mobile',
      focused: true,
      active: true,
      lastInteractionAt: now - 5_000,
    });
    const map = computeNotificationPriorities([desktop, mobile], 120, now);

    expect(map.get('mob')?.isPrimary).toBe(true);
    expect(map.get('mob')?.delayMs).toBe(0);
    expect(map.get('desk')?.isPrimary).toBe(false);
    expect(map.get('desk')?.delayMs).toBe(120_000);
    expect(map.get('desk')?.primaryClient).toBe('mobile');
  });

  it('keeps active minimized desktop as primary over idle background mobile', () => {
    const desktop = makeSession('desk', {
      clientKind: 'desktop',
      focused: false,
      active: true,
      lastInteractionAt: now - 30_000,
    });
    const mobile = makeSession('mob', {
      clientKind: 'mobile',
      focused: false,
      active: false,
      lastInteractionAt: now - 10 * 60_000,
    });
    const map = computeNotificationPriorities([desktop, mobile], 60, now);

    expect(map.get('desk')?.isPrimary).toBe(true);
    expect(map.get('mob')?.isPrimary).toBe(false);
    expect(map.get('mob')?.delayMs).toBe(60_000);
  });

  it('falls back to immediate notification on all devices once every device goes idle/stale', () => {
    const desktop = makeSession('desk', {
      clientKind: 'desktop',
      focused: false,
      active: true,
      lastInteractionAt: now - ACTIVE_DEVICE_FRESHNESS_MS - 1_000,
    });
    const mobile = makeSession('mob', {
      clientKind: 'mobile',
      focused: false,
      active: false,
      lastInteractionAt: now - 20 * 60_000,
    });
    const map = computeNotificationPriorities([desktop, mobile], 60, now);

    expect(map.get('desk')?.isPrimary).toBe(true);
    expect(map.get('desk')?.delayMs).toBe(0);
    expect(map.get('mob')?.isPrimary).toBe(true);
    expect(map.get('mob')?.delayMs).toBe(0);
  });

  it('does not treat a focused-but-inactive or frozen-tab session as primary', () => {
    const frozenFocused = makeSession('desk', {
      clientKind: 'desktop',
      focused: true,
      active: true,
      lastInteractionAt: now - FOCUSED_DEVICE_FRESHNESS_MS - 1_000,
    });
    const idleFocused = makeSession('web', {
      clientKind: 'web',
      focused: true,
      active: false,
      lastInteractionAt: now - 5_000,
    });
    expect(selectPrimarySession([frozenFocused, idleFocused], now)).toBeNull();
  });

  it('ranks device in active voice call above background-active device', () => {
    const web = makeSession('web', {
      clientKind: 'web',
      focused: false,
      active: true,
      lastInteractionAt: now - 1_000,
    });
    const desktopVoice = makeSession('desk', {
      clientKind: 'desktop',
      focused: false,
      active: false,
      inVoiceCall: true,
      lastInteractionAt: now - 10 * 60_000,
    });
    const winner = selectPrimarySession([web, desktopVoice], now);
    expect(winner?.id).toBe('desk');
  });

  it('clamps delay seconds safely to [0, 600]', () => {
    expect(clampNotificationPriorityDelaySeconds(-10)).toBe(0);
    expect(clampNotificationPriorityDelaySeconds(9999)).toBe(600);
    expect(clampNotificationPriorityDelaySeconds(60)).toBe(60);
    expect(clampNotificationPriorityDelaySeconds(undefined)).toBe(60);
  });

  it('holds the current primary within the hysteresis window to prevent same-tier flapping', () => {
    const desk = makeSession('desk', {
      clientKind: 'desktop',
      focused: false,
      active: true,
      lastInteractionAt: now - 10_000,
    });
    const mob = makeSession('mob', {
      clientKind: 'mobile',
      focused: false,
      active: true,
      lastInteractionAt: now - 2_000, // only 8s fresher (< 15s hysteresis)
    });
    expect(selectPrimarySession([desk, mob], now, 'desk')?.id).toBe('desk');

    // Once challenger leads by >= PRIMARY_SWITCH_HYSTERESIS_MS, it takes over.
    const mobClearlyFresher = makeSession('mob', {
      clientKind: 'mobile',
      focused: false,
      active: true,
      lastInteractionAt: desk.lastInteractionAt + PRIMARY_SWITCH_HYSTERESIS_MS,
    });
    expect(selectPrimarySession([desk, mobClearlyFresher], now, 'desk')?.id).toBe('mob');

    // A strictly higher tier (focused+active) always switches immediately regardless of hysteresis.
    const mobFocused = makeSession('mob', {
      clientKind: 'mobile',
      focused: true,
      active: true,
      lastInteractionAt: now - 12_000,
    });
    expect(selectPrimarySession([desk, mobFocused], now, 'desk')?.id).toBe('mob');
  });
});
