import { useEffect } from 'react';
import { useManualPresenceStore } from '../stores/manualPresenceStore';
import { useThemeStore } from '../stores/themeStore';

/**
 * Automatically enables the low-power ("PC Batata") appearance and background
 * throttling while a game is detected on the user's machine, and restores the
 * user's normal appearance as soon as the game closes.
 */
export function useAutoInGameLowPower(): void {
  const autoLowPowerInGame = useThemeStore((s) => s.autoLowPowerInGame);
  const isPlayingGame = useManualPresenceStore((s) =>
    s.detectedActivities.some((act) => act.type === 'playing'),
  );

  useEffect(() => {
    useThemeStore.getState().setInGameLowPowerActive(autoLowPowerInGame && isPlayingGame);
  }, [autoLowPowerInGame, isPlayingGame]);

  useEffect(() => {
    return () => {
      useThemeStore.getState().setInGameLowPowerActive(false);
    };
  }, []);
}
