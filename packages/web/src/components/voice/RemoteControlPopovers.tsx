import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Toggle } from '../ui/Toggle';
import {
  GAMEPAD_SLOTS,
  hasAnyRemoteControlPermission,
  type GamepadSlot,
  type RemoteControlPermissions,
} from '../../p2p/p2pControlProtocol';
import { useRemoteControlStore } from '../../stores/remoteControlStore';
import { remoteControlManager } from '../../p2p/remoteControlManager';
import { useVoiceParticipantMeta } from '../../hooks/useVoiceParticipantMeta';
import type { ParticipantInfo } from '../../hooks/useLiveKit';

interface PermissionChipsSelectorProps {
  value: RemoteControlPermissions;
  onChange: (next: RemoteControlPermissions) => void;
  occupiedSlots?: GamepadSlot[];
  disabled?: boolean;
  /** Compact mode for dense inline controller rows. */
  compact?: boolean;
}

/**
 * Reusable device + Player 1–4 gamepad slot picker shared across:
 *  - Viewer request popover
 *  - Host incoming-request approval dialog
 *  - Host live active-controller management rows
 */
export function PermissionChipsSelector({
  value,
  onChange,
  occupiedSlots = [],
  disabled = false,
  compact = false,
}: PermissionChipsSelectorProps) {
  const { t } = useTranslation(['voice', 'common']);

  const firstAvailableSlot = (): GamepadSlot => {
    for (const s of GAMEPAD_SLOTS) {
      if (!occupiedSlots.includes(s)) return s;
    }
    return value.gamepadSlot ?? 1;
  };

  const toggleMouse = () => {
    onChange({ ...value, mouse: !value.mouse });
  };

  const toggleKeyboard = () => {
    onChange({ ...value, keyboard: !value.keyboard });
  };

  const toggleGamepad = () => {
    if (value.gamepad) {
      onChange({ ...value, gamepad: false, gamepadSlot: null });
    } else {
      onChange({
        ...value,
        gamepad: true,
        gamepadSlot: value.gamepadSlot ?? firstAvailableSlot(),
      });
    }
  };

  const selectSlot = (slot: GamepadSlot) => {
    onChange({ ...value, gamepad: true, gamepadSlot: slot });
  };

  const chipBase = compact
    ? 'inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold border transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed'
    : 'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold border transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';

  const activeChip = 'bg-accent-primary/20 border-accent-primary text-txt-primary';
  const inactiveChip = 'bg-surface-channel border-border-soft text-txt-secondary hover:bg-interactive-hover hover:text-txt-primary';

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          disabled={disabled}
          aria-pressed={value.mouse}
          onClick={toggleMouse}
          className={`${chipBase} ${value.mouse ? activeChip : inactiveChip}`}
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <rect x="6" y="3" width="12" height="18" rx="6" />
            <line x1="12" y1="7" x2="12" y2="11" />
          </svg>
          <span>{t('voice:remoteControl.device.mouse')}</span>
        </button>

        <button
          type="button"
          disabled={disabled}
          aria-pressed={value.keyboard}
          onClick={toggleKeyboard}
          className={`${chipBase} ${value.keyboard ? activeChip : inactiveChip}`}
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <rect x="2" y="5" width="20" height="14" rx="2" />
            <path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M7 13h10" strokeLinecap="round" />
          </svg>
          <span>{t('voice:remoteControl.device.keyboard')}</span>
        </button>

        <button
          type="button"
          disabled={disabled}
          aria-pressed={value.gamepad}
          onClick={toggleGamepad}
          className={`${chipBase} ${value.gamepad ? activeChip : inactiveChip}`}
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <rect x="2" y="6" width="20" height="12" rx="6" />
            <path d="M8 10v4M6 12h4M15 11h.01M17 13h.01" strokeLinecap="round" />
          </svg>
          <span>{t('voice:remoteControl.device.gamepad')}</span>
        </button>
      </div>

      {value.gamepad && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] font-semibold text-txt-tertiary">
            {t('voice:remoteControl.gamepadSlotLabel')}
          </span>
          <div className="inline-flex items-center gap-1" role="group" aria-label={t('voice:remoteControl.gamepadSlotLabel')}>
            {GAMEPAD_SLOTS.map((slot) => {
              const isSelected = value.gamepadSlot === slot;
              const isOccupied = occupiedSlots.includes(slot) && !isSelected;
              return (
                <button
                  key={slot}
                  type="button"
                  disabled={disabled}
                  aria-pressed={isSelected}
                  aria-label={t('voice:remoteControl.gamepadSlotNumber', { slot })}
                  title={
                    isOccupied
                      ? t('voice:remoteControl.gamepadSlotOccupied', { slot })
                      : t('voice:remoteControl.gamepadSlotNumber', { slot })
                  }
                  onClick={() => selectSlot(slot)}
                  className={`min-w-[26px] h-6 px-1.5 rounded text-[11px] font-bold tabular-nums border transition-colors cursor-pointer disabled:opacity-50 ${
                    isSelected
                      ? 'bg-accent-mint text-black border-accent-mint'
                      : isOccupied
                        ? 'bg-accent-amber/15 border-accent-amber/40 text-accent-amber hover:bg-accent-amber/25'
                        : 'bg-surface-channel border-border-soft text-txt-secondary hover:bg-interactive-hover hover:text-txt-primary'
                  }`}
                >
                  {/* i18n-check: allow-literal controller slot number 1..4 */}
                  {slot}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function detectFirstConnectedGamepadLabel(): string | null {
  if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return null;
  try {
    const pads = Array.from(navigator.getGamepads()).filter((g): g is Gamepad => g !== null && g.connected);
    return pads[0]?.id ?? null;
  } catch {
    return null;
  }
}

interface RemoteControlViewerPopoverProps {
  hostUserId: string;
  hostName: string;
  hostAllowRequests: boolean | undefined;
  occupiedSlots?: GamepadSlot[];
  placement?: 'top' | 'bottom';
  onClose: () => void;
}

export function RemoteControlViewerPopover({
  hostUserId,
  hostName,
  hostAllowRequests,
  occupiedSlots = [],
  placement = 'bottom',
  onClose,
}: RemoteControlViewerPopoverProps) {
  const { t } = useTranslation(['voice', 'common']);
  const [gamepadLabel, setGamepadLabel] = useState<string | null>(() => detectFirstConnectedGamepadLabel());
  const [draft, setDraft] = useState<RemoteControlPermissions>(() => ({
    mouse: false,
    keyboard: false,
    gamepad: false,
    gamepadSlot: null,
  }));

  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      const browserLabel = detectFirstConnectedGamepadLabel();
      if (browserLabel) {
        if (!cancelled) setGamepadLabel(browserLabel);
        return;
      }
      const listNative = window.backspace?.listLocalGamepads;
      if (typeof listNative === 'function') {
        void listNative()
          .then((pads) => {
            if (cancelled) return;
            const first = pads[0];
            setGamepadLabel(first ? first.name : detectFirstConnectedGamepadLabel());
          })
          .catch(() => {
            if (!cancelled) setGamepadLabel(detectFirstConnectedGamepadLabel());
          });
      } else if (!cancelled) {
        setGamepadLabel(null);
      }
    };

    refresh();
    window.addEventListener('gamepadconnected', refresh);
    window.addEventListener('gamepaddisconnected', refresh);
    // Chromium/Electron often only populates navigator.getGamepads() after a button press,
    // and on Windows native XInput/DirectInput hot-plugs are discovered via listLocalGamepads().
    const pollId = window.setInterval(refresh, 500);
    return () => {
      cancelled = true;
      window.removeEventListener('gamepadconnected', refresh);
      window.removeEventListener('gamepaddisconnected', refresh);
      window.clearInterval(pollId);
    };
  }, []);

  const disabledByHost = hostAllowRequests === false;
  const canSubmit = !disabledByHost && hasAnyRemoteControlPermission(draft);

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      role="dialog"
      aria-label={t('voice:remoteControl.viewerPopoverTitle', { name: hostName })}
      className={`absolute left-0 ${placement === 'top' ? 'bottom-full mb-1.5' : 'top-full mt-1.5'} z-30 w-72 max-w-[calc(100*var(--app-vw)-2rem)] rounded-xl bg-surface-elevated border border-border-soft shadow-2xl p-3 space-y-2.5 text-left`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs font-bold text-txt-primary truncate">
            {t('voice:remoteControl.viewerPopoverTitle', { name: hostName })}
          </div>
          {!disabledByHost && (
            <div className="text-[11px] text-txt-secondary mt-0.5">
              {t('voice:remoteControl.chooseDevices')}
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('common:actions.close')}
          className="text-txt-tertiary hover:text-txt-primary p-0.5 cursor-pointer"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M18.4 4L12 10.4L5.6 4L4 5.6L10.4 12L4 18.4L5.6 20L12 13.6L18.4 20L20 18.4L13.6 12L20 5.6L18.4 4Z" />
          </svg>
        </button>
      </div>

      {disabledByHost ? (
        <div className="text-[11px] text-txt-secondary leading-snug bg-surface-channel rounded-lg px-2.5 py-2 border border-border-soft">
          {t('voice:remoteControl.requestsDisabledHint', { name: hostName })}
        </div>
      ) : (
        <>
          <PermissionChipsSelector
            value={draft}
            onChange={setDraft}
            occupiedSlots={occupiedSlots}
          />

          {draft.gamepad && (
            <div className="text-[10px] text-txt-tertiary leading-snug">
              {gamepadLabel
                ? t('voice:remoteControl.gamepadDetected', { name: gamepadLabel })
                : t('voice:remoteControl.gamepadNoneDetected')}
            </div>
          )}

          {!hasAnyRemoteControlPermission(draft) && (
            <div className="text-[10px] text-accent-amber">
              {t('voice:remoteControl.selectAtLeastOne')}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1 border-t border-border-hard">
            <button
              type="button"
              onClick={onClose}
              className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-surface-channel hover:bg-interactive-hover border border-border-soft text-txt-primary transition-colors cursor-pointer"
            >
              {t('common:actions.cancel')}
            </button>
            <button
              type="button"
              disabled={!canSubmit}
              onClick={() => {
                remoteControlManager.requestControl(hostUserId, hostName, draft);
                onClose();
              }}
              className="px-3 py-1 rounded-lg text-[11px] font-semibold bg-accent-primary hover:bg-accent-primary/85 text-white transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {t('voice:remoteControl.sendRequest')}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

const EMPTY_REMOTE_CONTROL_PERMISSIONS: RemoteControlPermissions = {
  mouse: false,
  keyboard: false,
  gamepad: false,
  gamepadSlot: null,
};

function WatcherQuickGrantRow({
  participant,
  occupiedSlots,
  onGrant,
}: {
  participant: ParticipantInfo;
  occupiedSlots: GamepadSlot[];
  onGrant: (userId: string, displayName: string, permissions: RemoteControlPermissions) => void;
}) {
  const { t } = useTranslation(['voice', 'common']);
  const { displayName } = useVoiceParticipantMeta(participant);
  const [configuring, setConfiguring] = useState(false);
  const [draft, setDraft] = useState<RemoteControlPermissions>(() => ({
    ...EMPTY_REMOTE_CONTROL_PERMISSIONS,
  }));

  const canConfirm = hasAnyRemoteControlPermission(draft);

  return (
    <div className="py-1.5 px-2 rounded-lg bg-surface-channel/60 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-txt-primary truncate">{displayName}</span>
        {!configuring ? (
          <button
            type="button"
            onClick={() => {
              setDraft({ ...EMPTY_REMOTE_CONTROL_PERMISSIONS });
              setConfiguring(true);
            }}
            className="px-2 py-0.5 rounded text-[10px] font-semibold bg-accent-primary hover:bg-accent-primary/85 text-white transition-colors cursor-pointer shrink-0"
          >
            {t('voice:remoteControl.grantButton')}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              setConfiguring(false);
              setDraft({ ...EMPTY_REMOTE_CONTROL_PERMISSIONS });
            }}
            className="px-2 py-0.5 rounded text-[10px] font-semibold bg-surface-elevated hover:bg-interactive-hover border border-border-soft text-txt-secondary transition-colors cursor-pointer shrink-0"
          >
            {t('common:actions.cancel')}
          </button>
        )}
      </div>

      {configuring && (
        <div className="space-y-1.5 pt-1 border-t border-border-hard">
          <PermissionChipsSelector
            compact
            value={draft}
            onChange={setDraft}
            occupiedSlots={occupiedSlots}
          />
          {!canConfirm && (
            <div className="text-[10px] text-accent-amber">
              {t('voice:remoteControl.selectAtLeastOne')}
            </div>
          )}
          <div className="flex justify-end">
            <button
              type="button"
              disabled={!canConfirm}
              onClick={() => {
                onGrant(participant.userId, displayName, draft);
                setConfiguring(false);
                setDraft({ ...EMPTY_REMOTE_CONTROL_PERMISSIONS });
              }}
              className="px-2.5 py-1 rounded text-[10px] font-semibold bg-accent-primary hover:bg-accent-primary/85 text-white transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {t('voice:remoteControl.grantButton')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

interface RemoteControlHostPopoverProps {
  watchers: ParticipantInfo[];
  placement?: 'top' | 'bottom';
  onClose: () => void;
}

export function RemoteControlHostPopover({
  watchers,
  placement = 'bottom',
  onClose,
}: RemoteControlHostPopoverProps) {
  const { t } = useTranslation(['voice', 'common']);
  const allowRequests = useRemoteControlStore((s) => s.allowRequests);
  const activeControllersMap = useRemoteControlStore((s) => s.activeControllers);
  const activeControllers = Object.values(activeControllersMap);
  const [gamepadCap, setGamepadCap] = useState<{
    checked: boolean;
    available: boolean;
    canInstallDriver: boolean;
    isWindows: boolean;
    isElevated: boolean;
    canRelaunchAsAdmin: boolean;
  }>({
    checked: false,
    available: true,
    canInstallDriver: false,
    isWindows: false,
    isElevated: false,
    canRelaunchAsAdmin: false,
  });
  const [installingDriver, setInstallingDriver] = useState(false);
  const [relaunchingAdmin, setRelaunchingAdmin] = useState(false);
  const [driverNotice, setDriverNotice] = useState<string | null>(null);

  const probeGamepad = (forceRefresh = false) => {
    if (!window.backspace?.getRemoteInputCapability) return;
    void window.backspace
      .getRemoteInputCapability(forceRefresh ? { forceRefresh: true } : undefined)
      .then((cap) => {
        if (cap) {
          const isWindows = cap.platform === 'win32'
            || cap.backend === 'win32_sendinput'
            || (cap.platform === undefined && typeof window.backspace?.installVirtualGamepadDriver === 'function');
          setGamepadCap({
            checked: true,
            available: cap.gamepadAvailable !== false,
            canInstallDriver: isWindows && typeof window.backspace?.installVirtualGamepadDriver === 'function',
            isWindows,
            isElevated: cap.isElevated === true,
            canRelaunchAsAdmin: isWindows && typeof window.backspace?.relaunchAsAdmin === 'function',
          });
          if (cap.gamepadAvailable !== false) {
            setDriverNotice(null);
          }
        }
      })
      .catch(() => {});
  };

  useEffect(() => {
    let cancelled = false;
    if (!window.backspace?.getRemoteInputCapability) return;
    void window.backspace
      .getRemoteInputCapability()
      .then((cap) => {
        if (!cancelled && cap) {
          const isWindows = cap.platform === 'win32'
            || cap.backend === 'win32_sendinput'
            || (cap.platform === undefined && typeof window.backspace?.installVirtualGamepadDriver === 'function');
          setGamepadCap({
            checked: true,
            available: cap.gamepadAvailable !== false,
            canInstallDriver: isWindows && typeof window.backspace?.installVirtualGamepadDriver === 'function',
            isWindows,
            isElevated: cap.isElevated === true,
            canRelaunchAsAdmin: isWindows && typeof window.backspace?.relaunchAsAdmin === 'function',
          });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const handleInstallDriver = async () => {
    const fn = window.backspace?.installVirtualGamepadDriver;
    if (typeof fn !== 'function' || installingDriver) return;
    setInstallingDriver(true);
    setDriverNotice(null);
    try {
      const res = await fn();
      if (res.ok) {
        setDriverNotice(t('voice:remoteControl.driverInstallerLaunched'));
      } else {
        setDriverNotice(res.message || t('voice:remoteControl.driverInstallFailed'));
      }
    } catch {
      setDriverNotice(t('voice:remoteControl.driverInstallFailed'));
    } finally {
      setInstallingDriver(false);
    }
  };

  const grantableWatchers = watchers.filter(
    (w) => !w.isLocal && !(w.userId in activeControllersMap),
  );

  const occupiedSlots = useRemoteControlStore.getState().getOccupiedGamepadSlots();

  const handleQuickGrant = (
    viewerUserId: string,
    viewerName: string,
    permissions: RemoteControlPermissions,
  ) => {
    remoteControlManager.grantDirectControl(viewerUserId, viewerName, permissions);
  };

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      role="dialog"
      aria-label={t('voice:remoteControl.hostPopoverTitle')}
      className={`absolute left-0 ${placement === 'top' ? 'bottom-full mb-1.5' : 'top-full mt-1.5'} z-30 w-80 max-w-[calc(100*var(--app-vw)-2rem)] max-h-[calc(80*var(--app-vh))] overflow-y-auto scrollbar-thin rounded-xl bg-surface-elevated border border-border-soft shadow-2xl p-3 space-y-3 text-left`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="text-xs font-bold text-txt-primary">
          {t('voice:remoteControl.hostPopoverTitle')}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('common:actions.close')}
          className="text-txt-tertiary hover:text-txt-primary p-0.5 cursor-pointer"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M18.4 4L12 10.4L5.6 4L4 5.6L10.4 12L4 18.4L5.6 20L12 13.6L18.4 20L20 18.4L13.6 12L20 5.6L18.4 4Z" />
          </svg>
        </button>
      </div>

      {/* Master allow toggle */}
      <div className="flex items-start justify-between gap-3 pb-2 border-b border-border-hard">
        <div className="min-w-0 flex-1">
          <div className="text-[11px] font-semibold text-txt-primary">
            {t('voice:remoteControl.allowToggle.label')}
          </div>
          <div className="text-[10px] text-txt-tertiary mt-0.5 leading-snug">
            {t('voice:remoteControl.allowToggle.hint')}
          </div>
        </div>
        <Toggle
          enabled={allowRequests}
          onChange={(enabled) => remoteControlManager.setAllowRequests(enabled)}
          ariaLabel={t('voice:remoteControl.allowToggle.label')}
        />
      </div>

      {/* Windows Administrator elevation option (required by Windows UIPI to control elevated apps/games) */}
      {gamepadCap.checked && gamepadCap.canRelaunchAsAdmin && (
        <div className="flex items-center justify-between gap-2 rounded-lg bg-surface-channel border border-border-soft px-2.5 py-2">
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-semibold text-txt-primary flex items-center gap-1.5">
              <span aria-hidden="true">🛡️</span>
              <span>
                {gamepadCap.isElevated
                  ? t('voice:remoteControl.adminElevatedBadge')
                  : t('voice:remoteControl.runAsAdminTitle')}
              </span>
            </div>
            {!gamepadCap.isElevated && (
              <div className="text-[10px] text-txt-tertiary mt-0.5 leading-snug">
                {t('voice:remoteControl.runAsAdminHint')}
              </div>
            )}
          </div>
          {!gamepadCap.isElevated && (
            <button
              type="button"
              disabled={relaunchingAdmin}
              onClick={() => {
                const fn = window.backspace?.relaunchAsAdmin;
                if (!fn) return;
                setRelaunchingAdmin(true);
                void fn()
                  .then((res) => {
                    if (res?.alreadyElevated) {
                      setGamepadCap((prev) => ({ ...prev, isElevated: true }));
                    }
                  })
                  .finally(() => setRelaunchingAdmin(false));
              }}
              className="px-2.5 py-1 rounded-md text-[10px] font-semibold bg-accent-amber/20 hover:bg-accent-amber/30 text-accent-amber border border-accent-amber/40 transition-colors cursor-pointer shrink-0 disabled:opacity-50"
            >
              {t('voice:remoteControl.runAsAdminButton')}
            </button>
          )}
        </div>
      )}

      {gamepadCap.checked && !gamepadCap.available && (
        <div className="text-[10px] text-txt-secondary bg-surface-channel border border-border-soft rounded-lg px-2.5 py-2 leading-snug space-y-1.5">
          <div>{t('voice:remoteControl.vigemHint')}</div>
          {gamepadCap.canInstallDriver && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={installingDriver}
                onClick={() => { void handleInstallDriver(); }}
                className="px-2 py-0.5 rounded text-[10px] font-semibold bg-accent-primary hover:bg-accent-primary/85 text-white transition-colors disabled:opacity-50 cursor-pointer"
              >
                {installingDriver
                  ? t('voice:remoteControl.downloadingDriver')
                  : t('voice:remoteControl.installDriverButton')}
              </button>
              <button
                type="button"
                onClick={() => probeGamepad(true)}
                className="px-2 py-0.5 rounded text-[10px] font-semibold bg-surface-elevated hover:bg-interactive-hover border border-border-soft text-txt-secondary transition-colors cursor-pointer"
              >
                {t('voice:remoteControl.recheckDriverButton')}
              </button>
            </div>
          )}
          {driverNotice && (
            <div className="text-[10px] text-accent-mint leading-snug">{driverNotice}</div>
          )}
        </div>
      )}

      {/* Active controllers (1..4) */}
      <div className="space-y-2">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-txt-tertiary">
          {t('voice:remoteControl.activeControllersHeading', { n: activeControllers.length })}
        </div>

        {activeControllers.length === 0 ? (
          <div className="text-[11px] text-txt-tertiary">
            {t('voice:remoteControl.noActiveControllers')}
          </div>
        ) : (
          <div className="space-y-2">
            {activeControllers.map((ctrl) => {
              const otherOccupied = useRemoteControlStore
                .getState()
                .getOccupiedGamepadSlots(ctrl.userId);
              return (
                <div
                  key={ctrl.userId}
                  className="rounded-lg bg-surface-channel border border-border-soft p-2 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-txt-primary truncate">
                      {ctrl.displayName}
                    </span>
                    <button
                      type="button"
                      onClick={() => remoteControlManager.revokeController(ctrl.userId)}
                      className="px-2 py-0.5 rounded text-[10px] font-semibold bg-accent-rose/15 hover:bg-accent-rose/25 text-accent-rose border border-accent-rose/30 transition-colors cursor-pointer shrink-0"
                    >
                      {t('voice:remoteControl.revokeOne')}
                    </button>
                  </div>
                  <PermissionChipsSelector
                    compact
                    value={ctrl.permissions}
                    occupiedSlots={otherOccupied}
                    onChange={(next) => {
                      remoteControlManager.updateControllerPermissions(ctrl.userId, next);
                    }}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Quick-grant to current viewers */}
      {grantableWatchers.length > 0 && (
        <div className="space-y-1.5 pt-2 border-t border-border-hard">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-txt-tertiary">
            {t('voice:remoteControl.grantToViewersHeading')}
          </div>
          <div className="space-y-1 max-h-56 overflow-y-auto scrollbar-thin">
            {grantableWatchers.map((w) => (
              <WatcherQuickGrantRow
                key={w.identity}
                participant={w}
                occupiedSlots={occupiedSlots}
                onGrant={handleQuickGrant}
              />
            ))}
          </div>
        </div>
      )}

      {activeControllers.length > 0 && (
        <div className="pt-2 border-t border-border-hard">
          <button
            type="button"
            onClick={() => {
              remoteControlManager.triggerKillSwitch();
              onClose();
            }}
            className="w-full px-3 py-1.5 rounded-lg bg-accent-rose hover:bg-accent-rose/90 text-white text-xs font-bold transition-colors cursor-pointer"
          >
            {t('voice:remoteControl.stopAllButton')}
          </button>
        </div>
      )}
    </div>
  );
}
