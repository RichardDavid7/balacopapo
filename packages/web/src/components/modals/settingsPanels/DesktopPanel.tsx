import { useState, useEffect } from 'react';
import { useTranslation, Trans } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Toggle } from '../../ui/Toggle';
import { useUpdateStore } from '../../../stores/updateStore';
import { useVoiceStore } from '../../../stores/voiceStore';
import { useThemeStore } from '../../../stores/themeStore';
import { useFormatters, type Formatters } from '../../../i18n/formatters';
import { applySoftwareRenderingPowerSave } from '../../../hooks/useSoftwareRenderingPowerSave';

type OverlayCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
type OverlayStyleVariant = 'pill' | 'solid' | 'minimal';

interface OverlayDisplayOption {
  id: string;
  label: string;
  isPrimary: boolean;
}

interface RemoteInputCapabilityState {
  available: boolean;
  backend: 'win32_sendinput' | 'linux_xdotool' | 'linux_ydotool' | 'none';
  gamepadAvailable?: boolean;
  gamepadBackend?: 'win32_winuhid' | 'win32_vigem' | 'win32_winrt_injector' | 'none';
  helperBinaryFound?: boolean;
  platform?: string;
}

interface DesktopHostCache {
  sandboxed?: boolean;
  autoLaunch?: { openAtLogin: boolean; startMinimized: boolean };
  backgroundUnload?: boolean;
  overlayDisplays?: OverlayDisplayOption[];
  remoteInputCapability?: RemoteInputCapabilityState;
}

// Per-bridge cache so revisiting the Desktop settings tab renders immediately
// without IPC waterfalls or layout shifts, while fresh test mocks stay isolated.
const desktopHostCache = new WeakMap<object, DesktopHostCache>();

function readDesktopCache(): DesktopHostCache | undefined {
  return window.backspace ? desktopHostCache.get(window.backspace) : undefined;
}

function writeDesktopCache(patch: Partial<DesktopHostCache>): void {
  const bridge = window.backspace;
  if (!bridge) return;
  desktopHostCache.set(bridge, { ...(desktopHostCache.get(bridge) ?? {}), ...patch });
}

interface PersistedOverlaySettings {
  enabled: boolean;
  compactMode: boolean;
  showSpeakers: boolean;
  showSoundboard: boolean;
  showJoinLeave: boolean;
  showStreamJoinLeave: boolean;
  showMoved: boolean;
  displayId: string | null;
  corner: OverlayCorner;
  opacity: number;
  styleVariant: OverlayStyleVariant;
  scale: number;
  alertDurationMs: number;
}

const OVERLAY_STORAGE_KEY = 'balacopapo_overlay_config';
const DEFAULT_OVERLAY_SETTINGS: PersistedOverlaySettings = {
  enabled: true,
  compactMode: false,
  showSpeakers: true,
  showSoundboard: true,
  showJoinLeave: true,
  showStreamJoinLeave: true,
  showMoved: true,
  displayId: null,
  corner: 'top-left',
  opacity: 0.95,
  styleVariant: 'pill',
  scale: 1,
  alertDurationMs: 3300,
};

function loadOverlaySettings(): PersistedOverlaySettings {
  try {
    const raw = localStorage.getItem(OVERLAY_STORAGE_KEY);
    if (!raw) return DEFAULT_OVERLAY_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<PersistedOverlaySettings>;
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : true,
      compactMode: typeof parsed.compactMode === 'boolean' ? parsed.compactMode : false,
      showSpeakers: typeof parsed.showSpeakers === 'boolean' ? parsed.showSpeakers : true,
      showSoundboard: typeof parsed.showSoundboard === 'boolean' ? parsed.showSoundboard : true,
      showJoinLeave: typeof parsed.showJoinLeave === 'boolean' ? parsed.showJoinLeave : true,
      showStreamJoinLeave: typeof parsed.showStreamJoinLeave === 'boolean' ? parsed.showStreamJoinLeave : true,
      showMoved: typeof parsed.showMoved === 'boolean' ? parsed.showMoved : true,
      displayId: typeof parsed.displayId === 'string' && parsed.displayId.trim() ? parsed.displayId.trim() : null,
      corner:
        parsed.corner === 'top-left'
        || parsed.corner === 'top-right'
        || parsed.corner === 'bottom-left'
        || parsed.corner === 'bottom-right'
          ? parsed.corner
          : 'top-left',
      opacity: typeof parsed.opacity === 'number' && Number.isFinite(parsed.opacity)
        ? Math.max(0.2, Math.min(1, parsed.opacity))
        : 0.95,
      styleVariant:
        parsed.styleVariant === 'pill'
        || parsed.styleVariant === 'solid'
        || parsed.styleVariant === 'minimal'
          ? parsed.styleVariant
          : 'pill',
      scale: typeof parsed.scale === 'number' && Number.isFinite(parsed.scale)
        ? Math.max(0.75, Math.min(1.5, parsed.scale))
        : 1,
      alertDurationMs: typeof parsed.alertDurationMs === 'number' && Number.isFinite(parsed.alertDurationMs)
        ? Math.round(Math.max(2000, Math.min(8000, parsed.alertDurationMs)))
        : 3300,
    };
  } catch {
    return DEFAULT_OVERLAY_SETTINGS;
  }
}

function OverlaySettings() {
  const { t } = useTranslation('settings');
  const formatters = useFormatters();
  const [cfg, setCfg] = useState<PersistedOverlaySettings>(loadOverlaySettings);
  const [displays, setDisplays] = useState<OverlayDisplayOption[]>(() => readDesktopCache()?.overlayDisplays ?? []);
  const streamPointerOverlayEnabled = useVoiceStore((s) => s.streamPointerOverlayEnabled);
  const setStreamPointerOverlayEnabled = useVoiceStore((s) => s.setStreamPointerOverlayEnabled);
  const lowPowerMode = useThemeStore((s) => s.lowPowerMode);
  const setLowPowerMode = useThemeStore((s) => s.setLowPowerMode);
  const autoLowPowerInGame = useThemeStore((s) => s.autoLowPowerInGame);
  const setAutoLowPowerInGame = useThemeStore((s) => s.setAutoLowPowerInGame);
  const inGameLowPowerActive = useThemeStore((s) => s.inGameLowPowerActive);

  useEffect(() => {
    let active = true;
    window.backspace?.getOverlayDisplays?.()
      .then((list) => {
        if (Array.isArray(list)) {
          writeDesktopCache({ overlayDisplays: list });
          if (active) setDisplays(list);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const updateCfg = (patch: Partial<PersistedOverlaySettings>) => {
    setCfg((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(OVERLAY_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      window.backspace?.setOverlayConfig?.(next);
      return next;
    });
  };

  const corners = [
    { id: 'top-left' as const, labelKey: 'desktop.overlay.corners.topLeft' as const },
    { id: 'top-right' as const, labelKey: 'desktop.overlay.corners.topRight' as const },
    { id: 'bottom-left' as const, labelKey: 'desktop.overlay.corners.bottomLeft' as const },
    { id: 'bottom-right' as const, labelKey: 'desktop.overlay.corners.bottomRight' as const },
  ];

  const styleVariants = [
    { id: 'pill' as const, labelKey: 'desktop.overlay.styles.pill' as const },
    { id: 'solid' as const, labelKey: 'desktop.overlay.styles.solid' as const },
    { id: 'minimal' as const, labelKey: 'desktop.overlay.styles.minimal' as const },
  ];

  return (
    <div className="rounded-lg bg-white/[0.03] border border-white/[0.04] p-3.5 space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <div className="text-sm font-medium text-txt-primary">{t('desktop.overlay.title')}</div>
          <div className="text-xs text-txt-tertiary mt-0.5">{t('desktop.overlay.description')}</div>
        </div>
        <button
          type="button"
          disabled={!cfg.enabled}
          onClick={() => {
            window.backspace?.dispatchOverlayEvent?.({
              kind: 'pointer_ping',
              x: 0.5,
              y: 0.5,
              senderName: t('desktop.overlay.testSender'),
              color: '#86EFAC',
            });
          }}
          className="px-3 py-1.5 text-xs font-medium text-txt-secondary hover:text-txt-primary bg-white/[0.04] hover:bg-white/[0.08] rounded-lg transition-colors disabled:opacity-40"
        >
          {t('desktop.overlay.testButton')}
        </button>
      </div>

      <div className="border-t border-white/[0.04]" />

      <div className="flex items-center justify-between py-0.5">
        <div className="flex-1 mr-4">
          <div className="text-sm text-txt-primary">{t('desktop.overlay.enabled.label')}</div>
          <div className="text-xs text-txt-tertiary mt-0.5">{t('desktop.overlay.enabled.description')}</div>
        </div>
        <Toggle enabled={cfg.enabled} onChange={(enabled) => updateCfg({ enabled })} />
      </div>

      <div className="flex items-center justify-between py-0.5">
        <div className="flex-1 mr-4">
          <div className={`text-sm ${cfg.enabled ? 'text-txt-primary' : 'text-txt-tertiary'}`}>
            {t('desktop.overlay.pointer.label')}
          </div>
          <div className="text-xs text-txt-tertiary mt-0.5">{t('desktop.overlay.pointer.description')}</div>
        </div>
        <Toggle
          enabled={streamPointerOverlayEnabled}
          onChange={setStreamPointerOverlayEnabled}
          disabled={!cfg.enabled}
        />
      </div>

      <div className="flex items-center justify-between py-0.5">
        <div className="flex-1 mr-4">
          <div className={`text-sm ${cfg.enabled ? 'text-txt-primary' : 'text-txt-tertiary'}`}>
            {t('desktop.overlay.speakers.label')}
          </div>
          <div className="text-xs text-txt-tertiary mt-0.5">{t('desktop.overlay.speakers.description')}</div>
        </div>
        <Toggle
          enabled={cfg.showSpeakers}
          onChange={(showSpeakers) => updateCfg({ showSpeakers })}
          disabled={!cfg.enabled}
        />
      </div>

      <div className="flex items-center justify-between py-0.5">
        <div className="flex-1 mr-4">
          <div className={`text-sm ${cfg.enabled ? 'text-txt-primary' : 'text-txt-tertiary'}`}>
            {t('desktop.overlay.soundboard.label')}
          </div>
          <div className="text-xs text-txt-tertiary mt-0.5">{t('desktop.overlay.soundboard.description')}</div>
        </div>
        <Toggle
          enabled={cfg.showSoundboard}
          onChange={(showSoundboard) => updateCfg({ showSoundboard })}
          disabled={!cfg.enabled}
        />
      </div>

      <div className="flex items-center justify-between py-0.5">
        <div className="flex-1 mr-4">
          <div className={`text-sm ${cfg.enabled ? 'text-txt-primary' : 'text-txt-tertiary'}`}>
            {t('desktop.overlay.compactMode.label')}
          </div>
          <div className="text-xs text-txt-tertiary mt-0.5">{t('desktop.overlay.compactMode.description')}</div>
        </div>
        <Toggle
          enabled={cfg.compactMode}
          onChange={(compactMode) => updateCfg({ compactMode })}
          disabled={!cfg.enabled}
        />
      </div>

      <div className="flex items-center justify-between py-0.5">
        <div className="flex-1 mr-4">
          <div className={`text-sm ${cfg.enabled ? 'text-txt-primary' : 'text-txt-tertiary'}`}>
            {t('desktop.overlay.joinLeave.label')}
          </div>
          <div className="text-xs text-txt-tertiary mt-0.5">{t('desktop.overlay.joinLeave.description')}</div>
        </div>
        <Toggle
          enabled={cfg.showJoinLeave}
          onChange={(showJoinLeave) => updateCfg({ showJoinLeave })}
          disabled={!cfg.enabled}
        />
      </div>

      <div className="flex items-center justify-between py-0.5">
        <div className="flex-1 mr-4">
          <div className={`text-sm ${cfg.enabled ? 'text-txt-primary' : 'text-txt-tertiary'}`}>
            {t('desktop.overlay.streamJoinLeave.label')}
          </div>
          <div className="text-xs text-txt-tertiary mt-0.5">{t('desktop.overlay.streamJoinLeave.description')}</div>
        </div>
        <Toggle
          enabled={cfg.showStreamJoinLeave}
          onChange={(showStreamJoinLeave) => updateCfg({ showStreamJoinLeave })}
          disabled={!cfg.enabled}
        />
      </div>

      <div className="flex items-center justify-between py-0.5">
        <div className="flex-1 mr-4">
          <div className={`text-sm ${cfg.enabled ? 'text-txt-primary' : 'text-txt-tertiary'}`}>
            {t('desktop.overlay.moved.label')}
          </div>
          <div className="text-xs text-txt-tertiary mt-0.5">{t('desktop.overlay.moved.description')}</div>
        </div>
        <Toggle
          enabled={cfg.showMoved}
          onChange={(showMoved) => updateCfg({ showMoved })}
          disabled={!cfg.enabled}
        />
      </div>

      <div className="flex items-center justify-between py-0.5 pt-2 border-t border-border-hard">
        <div className="flex-1 mr-4">
          <div className="text-sm text-txt-primary">
            {t('appearance.lowPower.title')}
          </div>
          <div className="text-xs text-txt-tertiary mt-0.5">{t('appearance.lowPower.description')}</div>
        </div>
        <Toggle
          enabled={lowPowerMode}
          onChange={setLowPowerMode}
          ariaLabel={t('appearance.lowPower.title')}
        />
      </div>

      <div className="flex items-center justify-between py-0.5">
        <div className="flex-1 mr-4">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="text-sm text-txt-primary">
              {t('appearance.lowPower.autoInGameTitle')}
            </div>
            {autoLowPowerInGame && inGameLowPowerActive && !lowPowerMode && (
              <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-accent-primary/15 text-accent-primary border border-accent-primary/30">
                {t('appearance.lowPower.autoInGameActive')}
              </span>
            )}
          </div>
          <div className="text-xs text-txt-tertiary mt-0.5">{t('appearance.lowPower.autoInGameDescription')}</div>
        </div>
        <Toggle
          enabled={autoLowPowerInGame}
          onChange={setAutoLowPowerInGame}
          ariaLabel={t('appearance.lowPower.autoInGameTitle')}
        />
      </div>

      {displays.length > 0 && (
        <div className="space-y-1.5 pt-1">
          <label
            htmlFor="overlay-display-select"
            className={`block text-xs font-medium ${cfg.enabled ? 'text-txt-secondary' : 'text-txt-tertiary'}`}
          >
            {t('desktop.overlay.displayLabel')}
          </label>
          <select
            id="overlay-display-select"
            disabled={!cfg.enabled}
            value={cfg.displayId ?? ''}
            onChange={(e) => updateCfg({ displayId: e.target.value || null })}
            className="w-full input-standard text-xs disabled:opacity-40"
          >
            <option value="">{t('desktop.overlay.displayAuto')}</option>
            {displays.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="space-y-1.5 pt-1">
        <div className={`text-xs font-medium ${cfg.enabled ? 'text-txt-secondary' : 'text-txt-tertiary'}`}>
          {t('desktop.overlay.styleLabel')}
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {styleVariants.map((variant) => {
            const active = cfg.styleVariant === variant.id;
            return (
              <button
                key={variant.id}
                type="button"
                disabled={!cfg.enabled}
                onClick={() => updateCfg({ styleVariant: variant.id })}
                className={`px-2.5 py-1.5 text-xs rounded-lg border transition-colors disabled:opacity-40 ${
                  active
                    ? 'bg-accent-primary/20 border-accent-primary text-txt-primary font-medium'
                    : 'bg-white/[0.03] border-white/[0.06] text-txt-secondary hover:bg-white/[0.06]'
                }`}
              >
                {t(variant.labelKey)}
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-1.5 pt-1">
        <div className={`text-xs font-medium ${cfg.enabled ? 'text-txt-secondary' : 'text-txt-tertiary'}`}>
          {t('desktop.overlay.cornerLabel')}
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {corners.map((c) => {
            const active = cfg.corner === c.id;
            return (
              <button
                key={c.id}
                type="button"
                disabled={!cfg.enabled}
                onClick={() => updateCfg({ corner: c.id })}
                className={`px-2.5 py-1.5 text-xs rounded-lg border transition-colors disabled:opacity-40 ${
                  active
                    ? 'bg-accent-primary/20 border-accent-primary text-txt-primary font-medium'
                    : 'bg-white/[0.03] border-white/[0.06] text-txt-secondary hover:bg-white/[0.06]'
                }`}
              >
                {t(c.labelKey)}
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-1 pt-1">
        <div className="flex items-center justify-between text-xs">
          <span className={cfg.enabled ? 'text-txt-secondary' : 'text-txt-tertiary'}>
            {t('desktop.overlay.opacityLabel')}
          </span>
          <span className="text-txt-secondary tabular-nums">
            {formatters.formatPercent(Math.round(cfg.opacity * 100))}
          </span>
        </div>
        <input
          type="range"
          min={20}
          max={100}
          step={5}
          disabled={!cfg.enabled}
          value={Math.round(cfg.opacity * 100)}
          onChange={(e) => updateCfg({ opacity: Number(e.target.value) / 100 })}
          className="w-full accent-accent-primary h-1 disabled:opacity-40"
        />
      </div>

      <div className="space-y-1 pt-1">
        <div className="flex items-center justify-between text-xs">
          <span className={cfg.enabled ? 'text-txt-secondary' : 'text-txt-tertiary'}>
            {t('desktop.overlay.scaleLabel')}
          </span>
          <span className="text-txt-secondary tabular-nums">
            {formatters.formatPercent(Math.round(cfg.scale * 100))}
          </span>
        </div>
        <input
          type="range"
          min={75}
          max={150}
          step={5}
          disabled={!cfg.enabled}
          value={Math.round(cfg.scale * 100)}
          onChange={(e) => updateCfg({ scale: Number(e.target.value) / 100 })}
          className="w-full accent-accent-primary h-1 disabled:opacity-40"
        />
      </div>

      <div className="space-y-1 pt-1">
        <div className="flex items-center justify-between text-xs">
          <span className={cfg.enabled ? 'text-txt-secondary' : 'text-txt-tertiary'}>
            {t('desktop.overlay.alertDurationLabel')}
          </span>
          <span className="text-txt-secondary tabular-nums">
            {t('desktop.overlay.alertDurationSeconds', {
              value: formatters.formatNumber(Math.round((cfg.alertDurationMs / 1000) * 10) / 10),
            })}
          </span>
        </div>
        <input
          type="range"
          min={2000}
          max={8000}
          step={500}
          disabled={!cfg.enabled}
          value={cfg.alertDurationMs}
          onChange={(e) => updateCfg({ alertDurationMs: Number(e.target.value) })}
          className="w-full accent-accent-primary h-1 disabled:opacity-40"
        />
      </div>
    </div>
  );
}

function AutoLaunchSettings() {
  const { t } = useTranslation('settings');
  const cached = readDesktopCache()?.autoLaunch;
  const [openAtLogin, setOpenAtLogin] = useState(() => cached?.openAtLogin ?? false);
  const [startMinimized, setStartMinimized] = useState(() => cached?.startMinimized ?? true);
  const [loading, setLoading] = useState(() => cached === undefined);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    window.backspace?.getAutoLaunchSettings().then((settings) => {
      writeDesktopCache({ autoLaunch: settings });
      if (!active) return;
      setOpenAtLogin(settings.openAtLogin);
      setStartMinimized(settings.startMinimized);
      setLoading(false);
    }).catch(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, []);

  const handleOpenAtLoginChange = async (enabled: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await window.backspace!.setAutoLaunchSettings({ openAtLogin: enabled });
      writeDesktopCache({ autoLaunch: result });
      setOpenAtLogin(result.openAtLogin);
      setStartMinimized(result.startMinimized);
    } catch (err) {
      console.error('[autoLaunch] setAutoLaunchSettings(openAtLogin) failed:', err);
    } finally {
      setBusy(false);
    }
  };

  const handleStartMinimizedChange = async (enabled: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await window.backspace!.setAutoLaunchSettings({ startMinimized: enabled });
      writeDesktopCache({ autoLaunch: result });
      setOpenAtLogin(result.openAtLogin);
      setStartMinimized(result.startMinimized);
    } catch (err) {
      console.error('[autoLaunch] setAutoLaunchSettings(startMinimized) failed:', err);
    } finally {
      setBusy(false);
    }
  };

  if (loading) return null;

  return (
    <>
      <div className="flex items-center justify-between py-1">
        <div className="flex-1 mr-4">
          <div className="text-sm text-txt-primary">{t('desktop.autoLaunch.openAtLogin.label')}</div>
          <div className="text-xs text-txt-tertiary mt-0.5">
            {t('desktop.autoLaunch.openAtLogin.description')}
          </div>
        </div>
        <Toggle enabled={openAtLogin} onChange={handleOpenAtLoginChange} disabled={busy} />
      </div>
      <div className="flex items-center justify-between py-1">
        <div className="flex-1 mr-4">
          <div className={`text-sm ${openAtLogin ? 'text-txt-primary' : 'text-txt-tertiary'}`}>{t('desktop.autoLaunch.startMinimized.label')}</div>
          <div className="text-xs text-txt-tertiary mt-0.5">
            {t('desktop.autoLaunch.startMinimized.description')}
          </div>
        </div>
        <Toggle enabled={startMinimized} onChange={handleStartMinimizedChange} disabled={busy || !openAtLogin} />
      </div>
    </>
  );
}

/**
 * Formats a byte-per-second rate for the download line. Deliberately coarse:
 * this is reassurance that something is happening, not a benchmark.
 */
function formatRate(t: TFunction<'settings'>, formatters: Formatters, bytesPerSecond: number): string {
  if (bytesPerSecond <= 0) return '';
  const mb = bytesPerSecond / 1_048_576;
  if (mb >= 1) return t('desktop.updates.rateMegabytes', { value: formatters.formatNumber(Math.round(mb * 10) / 10) });
  return t('desktop.updates.rateKilobytes', { value: formatters.formatNumber(Math.round(bytesPerSecond / 1024)) });
}

/**
 * Desktop version and update state.
 *
 * This panel deliberately ignores whether the user dismissed the update. It is
 * the place a dismissed update stays reachable, which is the thing that makes
 * "Later" safe to offer in the toast at all.
 *
 * Every state here comes from a real updater event. The previous version faked
 * a "Checking..." state with a five second timer and a comment claiming
 * electron-updater has no no-update callback. It emits `update-not-available`
 * and `download-progress`; both are now wired.
 */
function UpdateSettings() {
  const { t } = useTranslation('settings');
  const formatters = useFormatters();
  const initialize = useUpdateStore((s) => s.initialize);
  const snapshot = useUpdateStore((s) => s.snapshot);
  const currentVersion = useUpdateStore((s) => s.currentVersion);
  const checkNow = useUpdateStore((s) => s.checkNow);
  const install = useUpdateStore((s) => s.install);
  const openDownloadPage = useUpdateStore((s) => s.openDownloadPage);
  const setChannel = useUpdateStore((s) => s.setChannel);

  useEffect(() => initialize(), [initialize]);

  const status = snapshot?.status ?? { phase: 'idle' as const };
  const capability = snapshot?.capability ?? 'auto';
  const activeChannel = snapshot?.channel ?? (currentVersion && /-(alpha|beta|rc)/i.test(currentVersion) ? 'alpha' : 'stable');
  const canChooseChannel = capability !== 'external' && typeof window.backspace?.setUpdateChannel === 'function';
  const busy = status.phase === 'checking' || status.phase === 'downloading';

  let detail: string;
  let tone = 'text-txt-tertiary';
  let action: { label: string; onClick: () => void } | null = null;

  switch (status.phase) {
    case 'checking':
      detail = t('desktop.updates.checking');
      break;
    case 'downloading': {
      const percent = formatters.formatNumber(status.percent);
      detail = status.bytesPerSecond > 0
        ? t('desktop.updates.downloadingWithRate', {
            version: status.version,
            percent,
            rate: formatRate(t, formatters, status.bytesPerSecond),
          })
        : t('desktop.updates.downloading', { version: status.version, percent });
      action = { label: t('desktop.updates.download'), onClick: openDownloadPage };
      break;
    }
    case 'up-to-date':
      detail = t('desktop.updates.upToDate');
      tone = 'text-accent-mint';
      break;
    case 'available':
      detail = t('desktop.updates.available', { version: status.version });
      action = { label: t('desktop.updates.download'), onClick: openDownloadPage };
      break;
    case 'ready':
      if (capability === 'auto') {
        detail = t('desktop.updates.readyToInstall', { version: status.version });
        action = { label: t('desktop.updates.restart'), onClick: install };
      } else {
        detail = t('desktop.updates.available', { version: status.version });
        action = { label: t('desktop.updates.download'), onClick: openDownloadPage };
      }
      break;
    case 'failed':
      if (status.version) {
        detail = t('desktop.updates.installFailed', { version: status.version });
        tone = 'text-accent-rose';
        action = { label: t('desktop.updates.download'), onClick: openDownloadPage };
      } else {
        detail = t('desktop.updates.checkFailed');
        tone = 'text-accent-rose';
        action = { label: t('desktop.updates.download'), onClick: openDownloadPage };
      }
      break;
    default:
      detail = t('desktop.updates.idle');
  }

  if (capability === 'external') {
    detail = t('desktop.updates.external');
    tone = 'text-txt-tertiary';
    action = null;
  }

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between py-1">
        <div className="flex-1 mr-4 min-w-0">
          <div className="text-sm text-txt-primary">
            {currentVersion ? t('desktop.updates.versionLabel', { version: currentVersion }) : t('desktop.updates.appName')}
          </div>
          <div className={`text-xs mt-0.5 ${tone}`}>{detail}</div>
          {status.phase === 'failed' && status.message && (
            <div className="text-[11px] text-accent-rose/90 bg-accent-rose/[0.06] border border-accent-rose/20 rounded-lg px-2.5 py-1.5 mt-1.5 break-words font-mono">
              {status.message}
            </div>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {action && (
            <button
              onClick={action.onClick}
              className="px-3 py-1.5 text-sm font-medium text-white bg-accent-primary hover:bg-accent-primary/80 rounded-lg transition-colors"
            >
              {action.label}
            </button>
          )}
          {capability !== 'external' && (
            <button
              onClick={checkNow}
              disabled={busy}
              className="px-3 py-1.5 text-sm text-txt-secondary hover:text-txt-primary bg-white/[0.04] hover:bg-white/[0.08] rounded-lg transition-colors disabled:opacity-50"
            >
              {status.phase === 'checking' ? t('desktop.updates.checkingShort') : t('desktop.updates.checkNow')}
            </button>
          )}
        </div>
      </div>

      {status.phase === 'downloading' && (
        <div className="h-1 rounded-full bg-white/[0.06] overflow-hidden" role="progressbar" aria-valuenow={status.percent} aria-valuemin={0} aria-valuemax={100}>
          <div
            className="h-full bg-accent-primary transition-[width] duration-300"
            style={{ width: `${status.percent}%` }}
          />
        </div>
      )}

      {canChooseChannel && (
        <div className="rounded-lg bg-white/[0.03] border border-white/[0.04] p-3 space-y-2">
          <div>
            <div className="text-sm text-txt-primary">{t('desktop.updates.channel.label')}</div>
            <div className="text-xs text-txt-tertiary mt-0.5">
              {activeChannel === 'alpha'
                ? t('desktop.updates.channel.alphaDescription')
                : t('desktop.updates.channel.stableDescription')}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {(['stable', 'alpha'] as const).map((ch) => {
              const selected = activeChannel === ch;
              return (
                <button
                  key={ch}
                  type="button"
                  disabled={busy}
                  onClick={() => setChannel?.(ch)}
                  className={`px-2.5 py-1.5 text-xs rounded-lg border transition-colors disabled:opacity-40 ${
                    selected
                      ? 'bg-accent-primary/20 border-accent-primary text-txt-primary font-medium'
                      : 'bg-white/[0.03] border-white/[0.06] text-txt-secondary hover:bg-white/[0.06]'
                  }`}
                >
                  {ch === 'stable'
                    ? t('desktop.updates.channel.stable')
                    : t('desktop.updates.channel.alpha')}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {capability === 'manual' && (
        <p className="text-xs text-txt-tertiary leading-relaxed">
          {t('desktop.updates.manualNote')}
        </p>
      )}
      {capability === 'external' && (
        <p className="text-xs text-txt-tertiary leading-relaxed">
          <Trans t={t} i18nKey="desktop.updates.externalNote" components={{ code: <code /> }} />
        </p>
      )}
    </div>
  );
}

function RenderingSettings() {
  const { t } = useTranslation('settings');
  const supported = typeof window.backspace?.getRenderingMode === 'function';
  const [info, setInfo] = useState<RenderingModeInfo | null>(null);
  const [restarting, setRestarting] = useState(false);

  useEffect(() => {
    const bridge = window.backspace;
    if (!bridge?.getRenderingMode) return;
    let active = true;
    bridge.getRenderingMode().then((next) => { if (active) setInfo(next); }).catch(() => {});
    const unsubscribe = bridge.onRenderingModeChanged?.((next) => setInfo(next));
    return () => { active = false; unsubscribe?.(); };
  }, []);

  if (!supported || !info) return null;

  const handleChange = (preference: RenderingPreference) => {
    window.backspace?.setRenderingMode?.(preference)
      .then((next) => {
        if (!next) return;
        setInfo(next);
        applySoftwareRenderingPowerSave(next);
      })
      .catch(() => {});
  };

  const handleRestart = () => {
    setRestarting(true);
    window.backspace?.restartApp?.().catch(() => setRestarting(false));
  };

  return (
    <>
      <div className="space-y-1.5 py-1">
        <label htmlFor="rendering-mode-select" className="block text-sm text-txt-primary">
          {t('desktop.rendering.label')}
        </label>
        <div className="text-xs text-txt-tertiary leading-relaxed">{t('desktop.rendering.description')}</div>
        <select
          id="rendering-mode-select"
          value={info.preference}
          onChange={(e) => handleChange(e.target.value as RenderingPreference)}
          className="w-full input-standard text-xs"
        >
          <option value="auto">{t('desktop.rendering.options.auto')}</option>
          <option value="hardware">{t('desktop.rendering.options.hardware')}</option>
          <option value="software">{t('desktop.rendering.options.software')}</option>
        </select>
        <div className="text-xs text-txt-tertiary">
          {info.active === 'software'
            ? t('desktop.rendering.activeSoftware')
            : t('desktop.rendering.activeHardware')}
        </div>
        {info.autoFallback && (
          <div className="text-xs text-txt-secondary">{t('desktop.rendering.autoFallbackNote')}</div>
        )}
        {info.restartRequired && (
          <div className="flex items-center justify-between gap-3 pt-1">
            <div className="text-xs text-txt-secondary">{t('desktop.rendering.restartRequired')}</div>
            <button
              type="button"
              disabled={restarting}
              onClick={handleRestart}
              className="flex-shrink-0 px-3 py-1.5 text-sm text-txt-secondary hover:text-txt-primary bg-white/[0.04] hover:bg-white/[0.08] rounded-lg transition-colors disabled:opacity-50"
            >
              {t('desktop.rendering.restartNow')}
            </button>
          </div>
        )}
      </div>
      <div className="border-t border-white/[0.04]" />
    </>
  );
}

function BackgroundUnloadSettings() {
  const { t } = useTranslation('settings');
  const [enabled, setEnabled] = useState(() => readDesktopCache()?.backgroundUnload ?? false);
  const [supported, setSupported] = useState(() => typeof window.backspace?.getBackgroundUnload === 'function');

  useEffect(() => {
    const get = window.backspace?.getBackgroundUnload;
    if (typeof get !== 'function') return;
    let active = true;
    setSupported(true);
    get().then((val) => {
      writeDesktopCache({ backgroundUnload: val });
      if (active) setEnabled(val);
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  if (!supported) return null;

  const handleToggle = (next: boolean) => {
    setEnabled(next);
    writeDesktopCache({ backgroundUnload: next });
    window.backspace?.setBackgroundUnload?.(next).catch(() => {});
  };

  return (
    <>
      <div className="flex items-center justify-between py-1">
        <div className="flex-1 mr-4">
          <div className="text-sm text-txt-primary">{t('desktop.backgroundUnload.label')}</div>
          <div className="text-xs text-txt-tertiary mt-0.5 leading-relaxed">
            {t('desktop.backgroundUnload.description')}
          </div>
        </div>
        <Toggle enabled={enabled} onChange={handleToggle} />
      </div>
      <div className="border-t border-white/[0.04]" />
    </>
  );
}

function formatGamepadBackendName(
  backend: RemoteInputCapabilityState['gamepadBackend'],
): string {
  switch (backend) {
    case 'win32_vigem':
      return 'ViGEmBus';
    case 'win32_winuhid':
      return 'WinUHid';
    case 'win32_winrt_injector':
      return 'WinRT InputInjector';
    default:
      return '';
  }
}

function RemoteControlSettings() {
  const { t } = useTranslation('settings');
  const hasProbe = typeof window.backspace?.getRemoteInputCapability === 'function';
  const [cap, setCap] = useState<RemoteInputCapabilityState | null>(
    () => readDesktopCache()?.remoteInputCapability ?? null,
  );
  const [checking, setChecking] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [installNotice, setInstallNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const probe = async (forceRefresh = false) => {
    const fn = window.backspace?.getRemoteInputCapability;
    if (typeof fn !== 'function') return;
    setChecking(true);
    try {
      const next = await fn(forceRefresh ? { forceRefresh: true } : undefined);
      if (next) {
        writeDesktopCache({ remoteInputCapability: next });
        setCap(next);
        if (next.gamepadAvailable) {
          setInstallNotice(null);
        }
      }
    } catch {
      // ignore probe failure
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    if (!hasProbe) return;
    void probe(false);
  }, [hasProbe]);

  if (!hasProbe) return null;

  const isWindows = cap?.platform === 'win32'
    || cap?.backend === 'win32_sendinput'
    || (cap?.platform === undefined && typeof window.backspace?.installVirtualGamepadDriver === 'function');
  const canDownloadDriver = isWindows && typeof window.backspace?.installVirtualGamepadDriver === 'function';
  const canOpenReleasePage = typeof window.backspace?.openVirtualGamepadDriverPage === 'function';

  const handleInstallDriver = async () => {
    const fn = window.backspace?.installVirtualGamepadDriver;
    if (typeof fn !== 'function' || installing) return;
    setInstalling(true);
    setInstallNotice(null);
    try {
      const res = await fn();
      if (res.ok) {
        setInstallNotice({
          kind: 'success',
          text: t('desktop.remoteControl.installerLaunched'),
        });
      } else {
        const reason = res.errorCode === 'integrity_mismatch'
          ? t('desktop.remoteControl.errorIntegrity')
          : res.message || t('desktop.remoteControl.errorDownload');
        setInstallNotice({
          kind: 'error',
          text: t('desktop.remoteControl.installError', { reason }),
        });
      }
    } catch (err) {
      const reason = err instanceof Error ? err.message : t('desktop.remoteControl.errorDownload');
      setInstallNotice({
        kind: 'error',
        text: t('desktop.remoteControl.installError', { reason }),
      });
    } finally {
      setInstalling(false);
    }
  };

  const backendLabel = cap?.backend === 'win32_sendinput'
    ? 'Windows SendInput'
    : cap?.backend === 'linux_xdotool'
      ? 'Linux xdotool'
      : cap?.backend === 'linux_ydotool'
        ? 'Linux ydotool'
        : null;
  const gamepadBackendLabel = formatGamepadBackendName(cap?.gamepadBackend);

  return (
    <div className="rounded-lg bg-white/[0.03] border border-white/[0.04] p-3.5 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-sm font-medium text-txt-primary">{t('desktop.remoteControl.title')}</div>
          <div className="text-xs text-txt-tertiary mt-0.5">{t('desktop.remoteControl.description')}</div>
        </div>
        <button
          type="button"
          disabled={checking}
          onClick={() => { void probe(true); }}
          className="px-3 py-1.5 text-xs font-medium text-txt-secondary hover:text-txt-primary bg-white/[0.04] hover:bg-white/[0.08] rounded-lg transition-colors disabled:opacity-40 shrink-0 cursor-pointer"
        >
          {checking ? t('desktop.remoteControl.checking') : t('desktop.remoteControl.recheck')}
        </button>
      </div>

      <div className="border-t border-white/[0.04]" />

      {/* Mouse & Keyboard status */}
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-sm text-txt-primary">{t('desktop.remoteControl.mouseKeyboardLabel')}</div>
          {backendLabel && (
            <div className="text-xs text-txt-tertiary mt-0.5">{backendLabel}</div>
          )}
        </div>
        <span
          className={`px-2 py-0.5 rounded-full text-[11px] font-medium border ${
            cap === null
              ? 'bg-white/[0.04] border-white/[0.08] text-txt-tertiary'
              : cap.available
                ? 'bg-accent-mint/15 border-accent-mint/30 text-accent-mint'
                : 'bg-accent-amber/15 border-accent-amber/30 text-accent-amber'
          }`}
        >
          {cap === null
            ? t('desktop.remoteControl.checking')
            : cap.available
              ? t('desktop.remoteControl.statusReady')
              : t('desktop.remoteControl.statusUnavailable')}
        </span>
      </div>

      {/* Virtual Gamepad (1–4) status */}
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-sm text-txt-primary">{t('desktop.remoteControl.gamepadLabel')}</div>
          {cap?.gamepadAvailable && gamepadBackendLabel && (
            <div className="text-xs text-txt-tertiary mt-0.5">
              {t('desktop.remoteControl.activeDriver', { driver: gamepadBackendLabel })}
            </div>
          )}
        </div>
        <span
          className={`px-2 py-0.5 rounded-full text-[11px] font-medium border ${
            cap === null
              ? 'bg-white/[0.04] border-white/[0.08] text-txt-tertiary'
              : cap.gamepadAvailable
                ? 'bg-accent-mint/15 border-accent-mint/30 text-accent-mint'
                : 'bg-accent-amber/15 border-accent-amber/30 text-accent-amber'
          }`}
        >
          {cap === null
            ? t('desktop.remoteControl.checking')
            : cap.gamepadAvailable
              ? t('desktop.remoteControl.statusReady')
              : isWindows
                ? t('desktop.remoteControl.statusDriverRequired')
                : t('desktop.remoteControl.statusUnavailable')}
        </span>
      </div>

      {cap !== null && !cap.gamepadAvailable && (
        <div className="rounded-lg bg-surface-channel/70 border border-white/[0.06] p-3 space-y-2.5">
          <p className="text-xs text-txt-secondary leading-relaxed">
            {isWindows
              ? t('desktop.remoteControl.driverHintWindows')
              : t('desktop.remoteControl.driverHintOtherOs')}
          </p>

          {(canDownloadDriver || canOpenReleasePage) && (
            <div className="flex flex-wrap items-center gap-2">
              {canDownloadDriver && (
                <button
                  type="button"
                  disabled={installing}
                  onClick={() => { void handleInstallDriver(); }}
                  className="px-3 py-1.5 text-xs font-medium text-white bg-accent-primary hover:bg-accent-primary/85 rounded-lg transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {installing
                    ? t('desktop.remoteControl.downloadingDriver')
                    : t('desktop.remoteControl.installDriver')}
                </button>
              )}
              {canOpenReleasePage && (
                <button
                  type="button"
                  onClick={() => { void window.backspace?.openVirtualGamepadDriverPage?.(); }}
                  className="px-3 py-1.5 text-xs font-medium text-txt-secondary hover:text-txt-primary bg-white/[0.04] hover:bg-white/[0.08] rounded-lg transition-colors cursor-pointer"
                >
                  {t('desktop.remoteControl.openReleasePage')}
                </button>
              )}
            </div>
          )}

          {installNotice && (
            <p
              className={`text-xs leading-relaxed ${
                installNotice.kind === 'success' ? 'text-accent-mint' : 'text-accent-amber'
              }`}
            >
              {installNotice.text}
            </p>
          )}
        </div>
      )}

      {isWindows && (
        <p className="text-[11px] text-txt-tertiary leading-relaxed">
          {t('desktop.remoteControl.uacNote')}
        </p>
      )}
    </div>
  );
}

export function DesktopPanel() {
  const { t } = useTranslation('settings');
  const initialize = useUpdateStore((s) => s.initialize);
  const [sandboxed, setSandboxed] = useState<boolean | null>(() => readDesktopCache()?.sandboxed ?? null);

  useEffect(() => initialize(), [initialize]);
  useEffect(() => {
    const cached = readDesktopCache()?.sandboxed;
    if (cached !== undefined) {
      setSandboxed(cached);
      return;
    }
    const probe = window.backspace?.isSandboxed;
    if (!probe) {
      // Older desktop builds predate sandbox support and are ordinary native
      // packages, so preserving the existing controls is the compatible path.
      writeDesktopCache({ sandboxed: false });
      setSandboxed(false);
      return;
    }
    let active = true;
    probe().then((val) => {
      writeDesktopCache({ sandboxed: val });
      if (active) setSandboxed(val);
    }).catch(() => {
      writeDesktopCache({ sandboxed: false });
      if (active) setSandboxed(false);
    });
    return () => { active = false; };
  }, []);

  return (
    <div className="space-y-5">
      <h2 className="text-lg font-semibold text-txt-primary mb-6">{t('desktop.title')}</h2>

      <div className="rounded-lg bg-white/[0.03] border border-white/[0.04] p-3.5 space-y-3">
        {sandboxed === false && <AutoLaunchSettings />}
        <BackgroundUnloadSettings />
        <RenderingSettings />
        <UpdateSettings />

        <div className="border-t border-white/[0.04]" />

        <div className="flex items-center justify-between">
          <div>
            <div className="text-sm text-txt-primary font-medium">{window.location.origin}</div>
            <div className="text-xs text-txt-tertiary mt-0.5">{t('desktop.instance.current')}</div>
          </div>
          <button
            onClick={() => window.backspace?.clearInstanceUrl()}
            className="px-3 py-1.5 text-sm text-txt-secondary hover:text-txt-primary bg-white/[0.04] hover:bg-white/[0.08] rounded-lg transition-colors"
          >
            {t('desktop.instance.change')}
          </button>
        </div>
      </div>
      <RemoteControlSettings />
      <OverlaySettings />
    </div>
  );
}
