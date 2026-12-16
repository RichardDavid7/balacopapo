import type { ClientKind } from '@backspace/shared';
import { isElectron } from './platform';

const DESKTOP_DEVICE_ID_STORAGE_KEY = 'balacopapo_desktop_device_id';

/** Sent once per WebSocket auth so the server can count client kinds by day. Never stored client-side. */
export function detectClientKind(): ClientKind {
  if (isElectron()) return 'desktop';
  if (typeof window !== 'undefined' && window.innerWidth < 768) return 'mobile';
  return 'web';
}

/**
 * Stable per-installation identifier for the single-instance Electron Desktop app.
 * Sent in the WS `auth` frame so that after an abrupt PC power loss / reboot
 * the server immediately replaces the previous half-open zombie socket from
 * this same machine and drops its stale Rich Presence activities instead of
 * waiting up to 65s for the heartbeat sweep.
 *
 * Returns `undefined` in regular browsers where multiple tabs share storage.
 */
export function getDesktopDeviceId(): string | undefined {
  if (!isElectron() || typeof window === 'undefined') return undefined;
  try {
    const existing = window.localStorage.getItem(DESKTOP_DEVICE_ID_STORAGE_KEY)?.trim();
    if (existing && /^[a-zA-Z0-9_-]{8,64}$/.test(existing)) {
      return existing;
    }
    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `desk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
    window.localStorage.setItem(DESKTOP_DEVICE_ID_STORAGE_KEY, generated);
    return generated;
  } catch {
    return undefined;
  }
}
