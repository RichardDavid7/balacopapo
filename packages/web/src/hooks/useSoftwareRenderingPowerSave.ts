import { useEffect } from 'react';
import i18n from '../i18n';
import { useThemeStore } from '../stores/themeStore';
import { useUIStore } from '../stores/uiStore';

const APPLIED_KEY = 'balacopapo:software-rendering-low-power';

/**
 * Software rendering moves compositing to the CPU, so the glass/blur effects the
 * GPU used to absorb become the bottleneck. Entering software mode therefore turns
 * the low-power ("PC Batata") look on once. It is applied a single time per switch
 * so the user can still turn it back off afterwards, and re-armed when the app
 * returns to hardware rendering.
 */
export function applySoftwareRenderingPowerSave(info: RenderingModeInfo | null | undefined): void {
  if (!info) return;
  try {
    if (info.active === 'hardware' && !info.restartRequired) {
      localStorage.removeItem(APPLIED_KEY);
      return;
    }
    const goingSoftware = info.active === 'software' || info.next === 'software';
    if (!goingSoftware || localStorage.getItem(APPLIED_KEY) === 'true') return;
    localStorage.setItem(APPLIED_KEY, 'true');
  } catch {
    // Storage unavailable: still apply, worst case it re-applies on the next launch.
  }
  const theme = useThemeStore.getState();
  if (!theme.lowPowerMode) theme.setLowPowerMode(true);
}

/** Bridges the desktop rendering mode to the low-power appearance setting. */
export function useSoftwareRenderingPowerSave(): void {
  useEffect(() => {
    const api = window.backspace;
    if (!api?.getRenderingMode) return;
    let active = true;
    api.getRenderingMode()
      .then((info) => { if (active) applySoftwareRenderingPowerSave(info); })
      .catch(() => {});
    const unsubscribe = api.onRenderingModeChanged?.((info) => {
      applySoftwareRenderingPowerSave(info);
      if (info.autoFallback && info.restartRequired) {
        useUIStore.getState().addToast(i18n.t('settings:desktop.rendering.autoFallbackToast'), 'warning', 12_000);
      }
    });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, []);
}
