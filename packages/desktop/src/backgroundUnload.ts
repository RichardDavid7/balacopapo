import fs from 'fs';
import path from 'path';

export const DEFAULT_BACKGROUND_UNLOAD_DELAY_MS = 5 * 60_000;

export function loadBackgroundUnloadEnabled(userDataPath: string): boolean {
  try {
    const file = path.join(userDataPath, 'background-unload.json');
    if (!fs.existsSync(file)) return false;
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { enabled?: unknown };
    return parsed.enabled === true;
  } catch {
    return false;
  }
}

export function saveBackgroundUnloadEnabled(userDataPath: string, enabled: boolean): void {
  try {
    const file = path.join(userDataPath, 'background-unload.json');
    fs.writeFileSync(file, JSON.stringify({ enabled: Boolean(enabled) }, null, 2), 'utf8');
  } catch (err) {
    console.warn('[BackgroundUnload] Failed to save setting:', err);
  }
}

export interface BackgroundUnloadControllerOptions {
  initialEnabled: boolean;
  delayMs?: number;
  onUnload: () => void;
}

export interface BackgroundUnloadController {
  isEnabled(): boolean;
  isUnloaded(): boolean;
  isInVoiceCall(): boolean;
  setEnabled(enabled: boolean): void;
  setInVoiceCall(active: boolean): void;
  markHidden(): void;
  markShown(): void;
  dispose(): void;
}

/**
 * Coordinates safe destruction of the Electron BrowserWindow (releasing the
 * Chromium renderer & GPU compositor processes) after the window has been
 * hidden to the system tray for `delayMs`.
 *
 * Never unloads while a voice call is active (LiveKit WebRTC lives in the
 * renderer). Re-arms automatically if the call ends while still hidden.
 */
export function createBackgroundUnloadController(
  options: BackgroundUnloadControllerOptions,
): BackgroundUnloadController {
  const delayMs = options.delayMs ?? DEFAULT_BACKGROUND_UNLOAD_DELAY_MS;
  let enabled = options.initialEnabled;
  let inVoiceCall = false;
  let hidden = false;
  let unloaded = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  function clearTimer(): void {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function scheduleIfEligible(): void {
    clearTimer();
    if (!enabled || !hidden || inVoiceCall || unloaded) return;
    timer = setTimeout(() => {
      timer = null;
      if (!enabled || !hidden || inVoiceCall || unloaded) return;
      unloaded = true;
      options.onUnload();
    }, delayMs);
  }

  return {
    isEnabled(): boolean {
      return enabled;
    },
    isUnloaded(): boolean {
      return unloaded;
    },
    isInVoiceCall(): boolean {
      return inVoiceCall;
    },
    setEnabled(next: boolean): void {
      enabled = Boolean(next);
      if (!enabled) {
        clearTimer();
      } else {
        scheduleIfEligible();
      }
    },
    setInVoiceCall(active: boolean): void {
      inVoiceCall = Boolean(active);
      if (inVoiceCall) {
        clearTimer();
      } else {
        scheduleIfEligible();
      }
    },
    markHidden(): void {
      hidden = true;
      scheduleIfEligible();
    },
    markShown(): void {
      hidden = false;
      unloaded = false;
      clearTimer();
    },
    dispose(): void {
      clearTimer();
    },
  };
}
