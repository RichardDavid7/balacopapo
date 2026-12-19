import { useEffect, useRef } from 'react';
import { useAuthStore } from '../stores/authStore';
import { useChatStore } from '../stores/chatStore';
import { isElectron } from '../platform/platform';
import { onHomeConnectionChange, wsSendAll } from './useWebSocket';
import { cancelDeferredAlertsForChannel } from '../utils/notificationPriorityQueue';

const ACTIVITY_EVENT_THROTTLE_MS = 15_000;
const HEARTBEAT_POLL_MS = 20_000;
const ACTIVE_KEEPALIVE_MS = 45_000;
/** Consider this device inactive after 60s without local/OS input. */
const ACTIVE_IDLE_THRESHOLD_SEC = 60;

/**
 * Reports this device's focus/activity state to every connected instance via
 * `client_activity` so the server can route notifications to the currently
 * in-use device first and escalate to secondary devices after the user's
 * configured priority delay (Discord-style).
 */
export function useClientActivityReporter(): void {
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const currentChannelId = useChatStore((s) => s.currentChannelId);
  const currentChannelRef = useRef<string | null>(currentChannelId);
  currentChannelRef.current = currentChannelId;

  const focusedRef = useRef<boolean>(
    typeof document !== 'undefined' ? document.visibilityState === 'visible' && document.hasFocus() : false,
  );
  const lastLocalInputRef = useRef<number>(Date.now());
  const lastSentRef = useRef<{
    focused: boolean;
    active: boolean;
    activeChannelId: string | null;
    sentAt: number;
  } | null>(null);

  useEffect(() => {
    if (!userId) {
      lastSentRef.current = null;
      return;
    }

    let lastInputEventAt = 0;
    let blurDebounceTimer: ReturnType<typeof setTimeout> | null = null;
    // On Linux Wayland/XWayland, Electron's `powerMonitor.getSystemIdleTime()`
    // can stay stuck at `0` even while the user is away from the PC. Track
    // consecutive zero-idle polls while unfocused so we fall back to real local
    // input age instead of continuously stealing notification priority.
    let consecutiveUnfocusedZeroIdle = 0;
    let lastLocalInputAtZeroCheck = lastLocalInputRef.current;

    const report = (
      focused: boolean,
      active: boolean,
      idleSeconds: number | undefined,
      force = false,
    ) => {
      const activeChannelId = focused ? currentChannelRef.current : null;
      const now = Date.now();
      const prev = lastSentRef.current;
      const changed =
        !prev
        || prev.focused !== focused
        || prev.active !== active
        || prev.activeChannelId !== activeChannelId;
      const keepAliveDue = active && (!prev || now - prev.sentAt >= ACTIVE_KEEPALIVE_MS);

      if (!force && !changed && !keepAliveDue) return;

      lastSentRef.current = { focused, active, activeChannelId, sentAt: now };
      wsSendAll({
        type: 'client_activity',
        focused,
        active,
        ...(idleSeconds !== undefined ? { idleSeconds } : {}),
        activeChannelId,
      });
    };

    const setFocused = (nextFocused: boolean) => {
      if (blurDebounceTimer !== null) {
        clearTimeout(blurDebounceTimer);
        blurDebounceTimer = null;
      }
      if (nextFocused) {
        consecutiveUnfocusedZeroIdle = 0;
        focusedRef.current = true;
        lastLocalInputRef.current = Date.now();
        if (currentChannelRef.current) {
          cancelDeferredAlertsForChannel(currentChannelRef.current);
        }
        report(true, true, 0);
      } else {
        // Short blur debounce prevents rapid priority flapping during context
        // menus, transient overlays, or quick Alt+Tab glances.
        blurDebounceTimer = setTimeout(() => {
          blurDebounceTimer = null;
          focusedRef.current = false;
          const idleSec = Math.max(0, Math.floor((Date.now() - lastLocalInputRef.current) / 1000));
          report(false, idleSec < ACTIVE_IDLE_THRESHOLD_SEC, idleSec);
        }, 400);
      }
    };

    const onLocalInput = () => {
      const now = Date.now();
      if (now - lastInputEventAt < ACTIVITY_EVENT_THROTTLE_MS) return;
      lastInputEventAt = now;
      lastLocalInputRef.current = now;
      consecutiveUnfocusedZeroIdle = 0;
      report(focusedRef.current, true, 0);
    };

    const onFocus = () => setFocused(true);
    const onBlur = () => setFocused(false);
    const onVisibility = () => {
      setFocused(document.visibilityState === 'visible' && document.hasFocus());
    };

    const unsubscribeElectronFocus = isElectron() && window.backspace?.onWindowFocusChange
      ? window.backspace.onWindowFocusChange((focused) => setFocused(focused))
      : undefined;

    const inputEvents: Array<keyof WindowEventMap> = [
      'mousemove',
      'mousedown',
      'keydown',
      'touchstart',
      'wheel',
    ];
    for (const ev of inputEvents) {
      window.addEventListener(ev, onLocalInput, { passive: true });
    }
    window.addEventListener('focus', onFocus);
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVisibility);

    // Re-report immediately whenever the home WebSocket (re)connects.
    const unsubscribeConn = onHomeConnectionChange((connected) => {
      if (!connected) return;
      const idleSec = Math.max(0, Math.floor((Date.now() - lastLocalInputRef.current) / 1000));
      report(focusedRef.current, focusedRef.current || idleSec < ACTIVE_IDLE_THRESHOLD_SEC, idleSec, true);
    });

    // Initial report
    const initialFocused = document.visibilityState === 'visible' && document.hasFocus();
    focusedRef.current = initialFocused;
    report(initialFocused, true, 0, true);

    const interval = setInterval(() => {
      const getSystemIdle = window.backspace?.getSystemIdleSeconds;
      if (typeof getSystemIdle === 'function') {
        void getSystemIdle()
          .then((idleSec) => {
            if (!Number.isFinite(idleSec) || idleSec < 0) return;
            if (!focusedRef.current && idleSec === 0) {
              if (lastLocalInputRef.current === lastLocalInputAtZeroCheck) {
                consecutiveUnfocusedZeroIdle++;
              } else {
                consecutiveUnfocusedZeroIdle = 1;
                lastLocalInputAtZeroCheck = lastLocalInputRef.current;
              }
              if (consecutiveUnfocusedZeroIdle >= 2) {
                const localIdle = Math.max(0, Math.floor((Date.now() - lastLocalInputRef.current) / 1000));
                report(false, localIdle < ACTIVE_IDLE_THRESHOLD_SEC, localIdle);
                return;
              }
            } else {
              consecutiveUnfocusedZeroIdle = 0;
              lastLocalInputAtZeroCheck = lastLocalInputRef.current;
            }
            const active = idleSec < ACTIVE_IDLE_THRESHOLD_SEC;
            if (active && focusedRef.current) {
              lastLocalInputRef.current = Date.now() - Math.round(idleSec * 1000);
            }
            report(focusedRef.current, active, Math.round(idleSec));
          })
          .catch(() => {
            const idleSec = Math.max(0, Math.floor((Date.now() - lastLocalInputRef.current) / 1000));
            report(focusedRef.current, idleSec < ACTIVE_IDLE_THRESHOLD_SEC, idleSec);
          });
        return;
      }

      const idleSec = Math.max(0, Math.floor((Date.now() - lastLocalInputRef.current) / 1000));
      report(focusedRef.current, idleSec < ACTIVE_IDLE_THRESHOLD_SEC, idleSec);
    }, HEARTBEAT_POLL_MS);

    return () => {
      clearInterval(interval);
      if (blurDebounceTimer !== null) clearTimeout(blurDebounceTimer);
      if (typeof unsubscribeElectronFocus === 'function') unsubscribeElectronFocus();
      unsubscribeConn();
      for (const ev of inputEvents) {
        window.removeEventListener(ev, onLocalInput);
      }
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [userId]);

  // Whenever the user switches channels while focused, cancel any deferred alert
  // for the opened channel and update the server's activeChannelId snapshot.
  useEffect(() => {
    if (!userId || !currentChannelId) return;
    if (focusedRef.current) {
      cancelDeferredAlertsForChannel(currentChannelId);
      const prev = lastSentRef.current;
      if (!prev || prev.activeChannelId !== currentChannelId) {
        lastSentRef.current = {
          focused: true,
          active: true,
          activeChannelId: currentChannelId,
          sentAt: Date.now(),
        };
        wsSendAll({
          type: 'client_activity',
          focused: true,
          active: true,
          idleSeconds: 0,
          activeChannelId: currentChannelId,
        });
      }
    }
  }, [userId, currentChannelId]);
}
