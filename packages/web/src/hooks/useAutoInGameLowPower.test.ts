import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useAutoInGameLowPower } from './useAutoInGameLowPower';
import { useThemeStore, isEffectiveLowPower } from '../stores/themeStore';
import { useManualPresenceStore } from '../stores/manualPresenceStore';

describe('useAutoInGameLowPower', () => {
  beforeEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset.lowPower;
    useThemeStore.setState({
      lowPowerMode: false,
      autoLowPowerInGame: false,
      inGameLowPowerActive: false,
    });
    useManualPresenceStore.setState({
      detectedActivities: [],
      detectedActivity: null,
    });
  });

  it('enables effective low-power mode while a game is detected and restores when it closes', () => {
    const setLowPowerSpy = vi.fn();
    (window as unknown as { backspace?: { setLowPowerMode?: (v: boolean) => void } }).backspace = {
      setLowPowerMode: setLowPowerSpy,
    };

    useThemeStore.getState().setAutoLowPowerInGame(true);
    const { unmount } = renderHook(() => useAutoInGameLowPower());

    expect(document.documentElement.dataset.lowPower).toBeUndefined();
    expect(isEffectiveLowPower(useThemeStore.getState())).toBe(false);

    act(() => {
      useManualPresenceStore.getState().setDetectedActivities([
        { type: 'playing', name: 'Cyberpunk 2077', startedAt: Date.now() },
      ]);
    });

    expect(useThemeStore.getState().inGameLowPowerActive).toBe(true);
    expect(useThemeStore.getState().lowPowerMode).toBe(false);
    expect(isEffectiveLowPower(useThemeStore.getState())).toBe(true);
    expect(document.documentElement.dataset.lowPower).toBe('true');
    expect(setLowPowerSpy).toHaveBeenLastCalledWith(true);

    act(() => {
      useManualPresenceStore.getState().setDetectedActivities([]);
    });

    expect(useThemeStore.getState().inGameLowPowerActive).toBe(false);
    expect(isEffectiveLowPower(useThemeStore.getState())).toBe(false);
    expect(document.documentElement.dataset.lowPower).toBeUndefined();
    expect(setLowPowerSpy).toHaveBeenLastCalledWith(false);

    unmount();
  });

  it('does not disable low-power mode on game exit if user enabled manual lowPowerMode', () => {
    useThemeStore.getState().setLowPowerMode(true);
    useThemeStore.getState().setAutoLowPowerInGame(true);
    renderHook(() => useAutoInGameLowPower());

    act(() => {
      useManualPresenceStore.getState().setDetectedActivities([
        { type: 'playing', name: 'Factorio', startedAt: Date.now() },
      ]);
    });
    expect(document.documentElement.dataset.lowPower).toBe('true');

    act(() => {
      useManualPresenceStore.getState().setDetectedActivities([]);
    });

    expect(useThemeStore.getState().lowPowerMode).toBe(true);
    expect(isEffectiveLowPower(useThemeStore.getState())).toBe(true);
    expect(document.documentElement.dataset.lowPower).toBe('true');
  });

  it('ignores non-playing activities like listening', () => {
    useThemeStore.getState().setAutoLowPowerInGame(true);
    renderHook(() => useAutoInGameLowPower());

    act(() => {
      useManualPresenceStore.getState().setDetectedActivities([
        { type: 'listening', name: 'Music Player', startedAt: Date.now() },
      ]);
    });

    expect(useThemeStore.getState().inGameLowPowerActive).toBe(false);
    expect(document.documentElement.dataset.lowPower).toBeUndefined();
  });

  it('immediately toggles low-power state when autoLowPowerInGame is switched mid-game', () => {
    renderHook(() => useAutoInGameLowPower());

    act(() => {
      useManualPresenceStore.getState().setDetectedActivities([
        { type: 'playing', name: 'Hollow Knight', startedAt: Date.now() },
      ]);
    });
    expect(document.documentElement.dataset.lowPower).toBeUndefined();

    act(() => {
      useThemeStore.getState().setAutoLowPowerInGame(true);
    });
    expect(document.documentElement.dataset.lowPower).toBe('true');

    act(() => {
      useThemeStore.getState().setAutoLowPowerInGame(false);
    });
    expect(document.documentElement.dataset.lowPower).toBeUndefined();
  });
});
