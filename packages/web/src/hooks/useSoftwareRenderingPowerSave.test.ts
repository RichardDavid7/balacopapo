import { describe, it, expect, beforeEach, vi } from 'vitest';
import { applySoftwareRenderingPowerSave } from './useSoftwareRenderingPowerSave';
import { useThemeStore } from '../stores/themeStore';

const APPLIED_KEY = 'balacopapo:software-rendering-low-power';

function info(patch: Partial<RenderingModeInfo>): RenderingModeInfo {
  return {
    preference: 'auto',
    active: 'hardware',
    next: 'hardware',
    restartRequired: false,
    autoFallback: false,
    ...patch,
  };
}

describe('applySoftwareRenderingPowerSave', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    useThemeStore.setState({ lowPowerMode: false });
  });

  it('turns low-power on once when software rendering is active', () => {
    const spy = vi.spyOn(useThemeStore.getState(), 'setLowPowerMode');
    applySoftwareRenderingPowerSave(info({ preference: 'software', active: 'software', next: 'software' }));
    expect(spy).toHaveBeenCalledWith(true);
    expect(localStorage.getItem(APPLIED_KEY)).toBe('true');
  });

  it('does not force it again after the user turned it off', () => {
    const software = info({ preference: 'software', active: 'software', next: 'software' });
    applySoftwareRenderingPowerSave(software);
    useThemeStore.getState().setLowPowerMode(false);
    applySoftwareRenderingPowerSave(software);
    expect(useThemeStore.getState().lowPowerMode).toBe(false);
  });

  it('applies right away when software mode is only pending a restart', () => {
    applySoftwareRenderingPowerSave(info({ preference: 'software', next: 'software', restartRequired: true }));
    expect(useThemeStore.getState().lowPowerMode).toBe(true);
  });

  it('re-arms once the app is back on hardware rendering', () => {
    localStorage.setItem(APPLIED_KEY, 'true');
    applySoftwareRenderingPowerSave(info({}));
    expect(localStorage.getItem(APPLIED_KEY)).toBeNull();
  });

  it('ignores a missing bridge answer', () => {
    expect(() => applySoftwareRenderingPowerSave(null)).not.toThrow();
  });
});
