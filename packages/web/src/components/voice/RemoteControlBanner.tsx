import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useRemoteControlStore,
  type RemoteControlPendingRequest,
} from '../../stores/remoteControlStore';
import { remoteControlManager } from '../../p2p/remoteControlManager';
import {
  hasAnyRemoteControlPermission,
  type GamepadSlot,
  type RemoteControlPermissions,
} from '../../p2p/p2pControlProtocol';
import { PermissionChipsSelector } from './RemoteControlPopovers';

function PendingRequestCard({
  req,
  occupiedSlots,
  firstFreeSlot,
}: {
  req: RemoteControlPendingRequest;
  occupiedSlots: GamepadSlot[];
  firstFreeSlot: GamepadSlot;
}) {
  const { t } = useTranslation(['voice', 'common']);
  const [draft, setDraft] = useState<RemoteControlPermissions>(() => {
    const base = req.requestedPermissions;
    if (base.gamepad) {
      const preferred = base.gamepadSlot && !occupiedSlots.includes(base.gamepadSlot)
        ? base.gamepadSlot
        : firstFreeSlot;
      return { ...base, gamepadSlot: preferred };
    }
    return { ...base, gamepadSlot: null };
  });

  const canApprove = hasAnyRemoteControlPermission(draft);

  return (
    <div
      role="dialog"
      aria-label={t('voice:remoteControl.pendingTitle', { name: req.requesterName })}
      className="pointer-events-auto w-96 max-w-full rounded-xl bg-surface-elevated border border-accent-amber/40 shadow-2xl p-3 space-y-2.5"
    >
      <div>
        <div className="text-xs font-bold text-txt-primary">
          {t('voice:remoteControl.pendingTitle', { name: req.requesterName })}
        </div>
        <div className="text-[11px] text-txt-secondary mt-0.5">
          {t('voice:remoteControl.pendingSubtitle')}
        </div>
      </div>

      <PermissionChipsSelector
        value={draft}
        onChange={setDraft}
        occupiedSlots={occupiedSlots}
      />

      {!canApprove && (
        <div className="text-[10px] text-accent-amber">
          {t('voice:remoteControl.selectAtLeastOne')}
        </div>
      )}

      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={() => remoteControlManager.denyRequest(req.requesterUserId)}
          className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-surface-channel hover:bg-interactive-hover border border-border-soft text-txt-primary transition-colors cursor-pointer"
        >
          {t('voice:remoteControl.deny')}
        </button>
        <button
          type="button"
          disabled={!canApprove}
          onClick={() => remoteControlManager.approveRequest(req.requesterUserId, draft)}
          className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-accent-primary hover:bg-accent-primary/85 text-white transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {t('voice:remoteControl.approve')}
        </button>
      </div>
    </div>
  );
}

/**
 * Global security HUD for Phase 8B/8D Remote Control:
 *  - Registers an in-app `Ctrl+Alt+Escape` capture-phase panic listener.
 *  - Shows pending incoming requests with granular Mouse / Keyboard / Gamepad (1–4)
 *    selection and explicit Approve / Deny actions.
 *  - Shows an unmissable high-contrast panic banner whenever 1–4 remote users hold
 *    active control permissions, with a one-click Kill-Switch button.
 */
export function RemoteControlBanner() {
  const { t } = useTranslation(['voice', 'common']);
  const pendingRequests = useRemoteControlStore((s) => s.pendingRequests);
  const activeControllersMap = useRemoteControlStore((s) => s.activeControllers);
  const controllingHost = useRemoteControlStore((s) => s.controllingHost);
  const outgoingRequest = useRemoteControlStore((s) => s.outgoingRequest);
  const activeControllers = Object.values(activeControllersMap);

  const hasAnySession =
    activeControllers.length > 0
    || pendingRequests.length > 0
    || controllingHost !== null
    || outgoingRequest !== null;

  useEffect(() => {
    if (!hasAnySession) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.altKey && e.code === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        remoteControlManager.triggerKillSwitch();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [hasAnySession]);

  if (activeControllers.length === 0 && pendingRequests.length === 0) return null;

  const occupiedSlots = useRemoteControlStore.getState().getOccupiedGamepadSlots();
  const firstFreeSlot = useRemoteControlStore.getState().firstFreeGamepadSlot();

  const formatControllerSummary = (c: (typeof activeControllers)[number]) => {
    const parts: string[] = [];
    if (c.permissions.mouse) parts.push(t('voice:remoteControl.device.mouse'));
    if (c.permissions.keyboard) parts.push(t('voice:remoteControl.device.keyboard'));
    if (c.permissions.gamepad && c.permissions.gamepadSlot) {
      parts.push(t('voice:remoteControl.gamepadSlotShort', { slot: c.permissions.gamepadSlot }));
    }
    return parts.length > 0 ? `${c.displayName} (${parts.join(', ')})` : c.displayName;
  };

  return (
    <div className="fixed top-10 left-1/2 -translate-x-1/2 z-50 flex flex-col items-center gap-2 max-w-[calc(100*var(--app-vw)-2rem)] pointer-events-none">
      {activeControllers.length > 0 && (
        <div
          role="alert"
          className="pointer-events-auto flex flex-wrap items-center gap-3 px-4 py-2 rounded-xl bg-accent-rose text-white border border-white/25 shadow-2xl"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="shrink-0" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 3l7 4v5c0 4.5-3 8.5-7 9.5-4-1-7-5-7-9.5V7l7-4z" />
          </svg>
          <span className="text-xs font-semibold">
            {activeControllers.length === 1
              ? t('voice:remoteControl.activeBanner', { name: formatControllerSummary(activeControllers[0]!) })
              : t('voice:remoteControl.activeBannerMultiple', {
                  n: activeControllers.length,
                  names: activeControllers.map(formatControllerSummary).join(' · '),
                })}
          </span>
          <kbd className="px-1.5 py-0.5 rounded bg-black/30 text-[10px] font-mono">
            {/* i18n-check: allow-literal universal keyboard shortcut */}
            Ctrl+Alt+Esc
          </kbd>
          <button
            type="button"
            onClick={() => remoteControlManager.triggerKillSwitch()}
            className="px-2.5 py-1 rounded-lg bg-white text-black text-xs font-bold hover:bg-white/90 transition-colors cursor-pointer"
          >
            {t('voice:remoteControl.panicButton')}
          </button>
        </div>
      )}

      {pendingRequests.map((req) => (
        <PendingRequestCard
          key={req.requesterUserId}
          req={req}
          occupiedSlots={occupiedSlots}
          firstFreeSlot={firstFreeSlot}
        />
      ))}
    </div>
  );
}
