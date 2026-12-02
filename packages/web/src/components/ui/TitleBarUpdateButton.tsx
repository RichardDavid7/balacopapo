import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useUpdateStore,
  canRestartToInstall,
  statusVersion,
} from '../../stores/updateStore';

/**
 * Discreet top-right auto-update button mounted inside the 32px Electron
 * titlebar via `position: absolute` so it NEVER shifts or repositions any
 * button in the channel header or window controls when an update appears.
 */
export function TitleBarUpdateButton() {
  const { t } = useTranslation(['desktop']);
  const initialize = useUpdateStore((s) => s.initialize);
  const snapshot = useUpdateStore((s) => s.snapshot);
  const install = useUpdateStore((s) => s.install);
  const openDownloadPage = useUpdateStore((s) => s.openDownloadPage);

  useEffect(() => initialize(), [initialize]);

  if (!snapshot || snapshot.capability === 'external') return null;

  const { status } = snapshot;
  const isMac = window.backspace?.platform === 'darwin';
  // On Windows/Linux, Electron's native titleBarOverlay occupies ~138px on the far right.
  const rightOffsetClass = isMac ? 'right-3' : 'right-[146px]';

  if (status.phase === 'downloading') {
    return (
      <div
        className={`absolute top-1/2 -translate-y-1/2 ${rightOffsetClass} titlebar-no-drag flex items-center gap-1.5 h-[22px] px-2 rounded-full text-[11px] font-medium text-txt-tertiary bg-white/[0.04] border border-white/[0.06] select-none`}
        title={t('desktop:update.ready.title')}
      >
        <svg className="w-3 h-3 text-accent-mint animate-pulse" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v12m0 0 4-4m-4 4-4-4M4 20h16" />
        </svg>
        <span className="tabular-nums">{status.percent}%</span>
      </div>
    );
  }

  if (status.phase !== 'ready' && status.phase !== 'available') {
    return null;
  }

  const version = statusVersion(status);
  const canRestart = canRestartToInstall(snapshot);
  const tooltip = canRestart
    ? t('desktop:update.ready.body', { version: version ?? '' })
    : t('desktop:update.available.title', { version: version ?? '' });

  return (
    <button
      type="button"
      onClick={canRestart ? install : openDownloadPage}
      title={tooltip}
      className={`absolute top-1/2 -translate-y-1/2 ${rightOffsetClass} titlebar-no-drag flex items-center gap-1.5 h-[22px] px-2.5 rounded-full text-[11px] font-medium bg-accent-mint/15 text-accent-mint border border-accent-mint/25 hover:bg-accent-mint/25 transition-colors cursor-pointer`}
    >
      <svg className="w-3 h-3 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v12m0 0 4-4m-4 4-4-4M4 20h16" />
      </svg>
      <span>{canRestart ? t('desktop:update.restartNow') : t('desktop:update.download')}</span>
    </button>
  );
}
