import { useEffect, useRef } from 'react';
import { selectMyChosenStatus, useAuthStore } from '../stores/authStore';
import { useVoiceStore } from '../stores/voiceStore';
import { wsSendAll } from './useWebSocket';

const AUTO_IDLE_TIMEOUT_MS = 10 * 60_000; // 10 minutes
const ACTIVITY_THROTTLE_MS = 10_000;
const POLL_INTERVAL_MS = 15_000;

/**
 * Automatic idle: when the user's chosen status is `online` and there is no
 * activity for 10 minutes (and they aren't in a voice call), temporarily
 * broadcasts `idle`. Restores `online` automatically as soon as activity
 * resumes — including OS-level input (`powerMonitor.getSystemIdleTime()`) on
 * Desktop so playing games or using other apps never leaves the user stuck in
 * `idle` even if the server echoes `idle` back into `chosenStatus`.
 */
export function useAutoIdle(): void {
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const chosenStatus = useAuthStore(selectMyChosenStatus);
  const autoIdledRef = useRef(false);
  const lastActivityRef = useRef(Date.now());

  useEffect(() => {
    if (!userId) {
      autoIdledRef.current = false;
      return;
    }

    // Only step back when the user explicitly chose DND/Offline or non-auto Idle.
    // Note: if the server echoes our automatic 'idle' broadcast back into
    // `chosenStatus`, `autoIdledRef.current` is true, so we keep listeners
    // alive to restore 'online' when activity resumes!
    if (chosenStatus !== 'online' && !(chosenStatus === 'idle' && autoIdledRef.current)) {
      autoIdledRef.current = false;
      return;
    }

    lastActivityRef.current = Date.now();
    let lastSignalAt = 0;

    const restoreOnline = () => {
      if (!autoIdledRef.current) return;
      autoIdledRef.current = false;
      wsSendAll({ type: 'presence_update', status: 'online' });
    };

    const markActive = () => {
      const now = Date.now();
      if (now - lastSignalAt < ACTIVITY_THROTTLE_MS && !autoIdledRef.current) return;
      lastSignalAt = now;
      lastActivityRef.current = now;
      restoreOnline();
    };

    const events: Array<keyof WindowEventMap> = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'wheel'];
    for (const ev of events) {
      window.addEventListener(ev, markActive, { passive: true });
    }
    window.addEventListener('focus', markActive);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') markActive();
    };
    document.addEventListener('visibilitychange', onVisibility);

    const interval = setInterval(() => {
      const stateStatus = selectMyChosenStatus(useAuthStore.getState());
      if (stateStatus !== 'online' && !(stateStatus === 'idle' && autoIdledRef.current)) {
        autoIdledRef.current = false;
        return;
      }

      const voice = useVoiceStore.getState();
      if (voice.currentVoiceChannelId || voice.activeDmCall) {
        lastActivityRef.current = Date.now();
        restoreOnline();
        return;
      }

      const getSystemIdle = window.backspace?.getSystemIdleSeconds;
      if (typeof getSystemIdle === 'function') {
        void getSystemIdle()
          .then((idleSec) => {
            if (!Number.isFinite(idleSec)) return;
            if (idleSec < 60) {
              lastActivityRef.current = Date.now();
              restoreOnline();
            } else if (!autoIdledRef.current && stateStatus === 'online' && idleSec * 1000 >= AUTO_IDLE_TIMEOUT_MS) {
              autoIdledRef.current = true;
              wsSendAll({ type: 'presence_update', status: 'idle' });
            }
          })
          .catch(() => {
            // Fall back cleanly to window activity timestamps
          });
        return;
      }

      if (!autoIdledRef.current && stateStatus === 'online' && Date.now() - lastActivityRef.current >= AUTO_IDLE_TIMEOUT_MS) {
        autoIdledRef.current = true;
        wsSendAll({ type: 'presence_update', status: 'idle' });
      }
    }, POLL_INTERVAL_MS);

    return () => {
      clearInterval(interval);
      for (const ev of events) {
        window.removeEventListener(ev, markActive);
      }
      window.removeEventListener('focus', markActive);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [userId, chosenStatus]);
}
