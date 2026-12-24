import React, { useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useFloatingPosition } from '../../hooks/useFloatingPosition';
import { usePortalContainer } from '../../hooks/usePortalContainer';
import { useVoiceStore } from '../../stores/voiceStore';
import { toggleScreenSharePauseAction } from '../../utils/voiceActions';
import { changeScreenShare } from '../../utils/screenShare';
import { StreamQualityControls, StreamSummary, StreamHostSubtitle } from './StreamQualityControls';

interface ScreenShareSettingsPopoverProps {
  open: boolean;
  onClose: () => void;
  anchorRef: React.RefObject<HTMLElement | null>;
  /**
   * When provided, the popover ends with a destructive "Stop Sharing" action.
   * The control bars pass this because the screen-share button is their only
   * entry point to these settings while a share is live; the stream-tile
   * context menu omits it because it already carries its own stop item.
   */
  onStopSharing?: () => void;
}

export function ScreenShareSettingsPopover({ open, onClose, anchorRef, onStopSharing }: ScreenShareSettingsPopoverProps) {
  const { t } = useTranslation(['voice', 'common']);
  const isScreenSharePaused = useVoiceStore((s) => s.isScreenSharePaused);
  const popoverRef = useRef<HTMLDivElement>(null);
  const portalContainer = usePortalContainer();

  const { style } = useFloatingPosition(anchorRef, popoverRef, {
    placement: 'top',
    offset: 12,
    enabled: open,
  });

  useEffect(() => {
    if (!open) return;
    const handleClick = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      // The anchor owns its own toggle: closing here on its mousedown would
      // make the following click re-open the popover instead of closing it.
      if (anchorRef.current?.contains(target)) return;
      if (popoverRef.current && !popoverRef.current.contains(target)) {
        onClose();
      }
    };
    document.addEventListener('mousedown', handleClick);
    document.addEventListener('touchstart', handleClick, { passive: true });
    return () => {
      document.removeEventListener('mousedown', handleClick);
      document.removeEventListener('touchstart', handleClick);
    };
  }, [open, onClose, anchorRef]);

  if (!open) return null;

  return createPortal(
    <div
      ref={popoverRef}
      style={style}
      className="w-[260px] max-h-[calc(100*var(--app-vh)-24px)] flex flex-col glass shadow-2xl rounded-lg overflow-hidden"
    >
      <div className="flex-shrink-0 px-3 py-2 border-b border-border-hard">
        <div className="text-[14px] font-bold text-txt-primary">{t('voice:streamSettings.title')}</div>
        <StreamHostSubtitle className="mt-0.5" />
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto scrollbar-thin px-3 py-2.5">
        <StreamQualityControls showAudioScope={false} />
      </div>

      {/* Footer — computed stats */}
      <div className="flex-shrink-0 px-3 py-2 border-t border-border-hard">
        <StreamSummary />
      </div>

      {/* Switch window, Pause/Resume & Stop sharing — only when the host surface has no other stop control */}
      {onStopSharing && (
        <div className="flex-shrink-0 px-3 pb-3 pt-1 space-y-1.5">
          <button
            type="button"
            onClick={() => {
              onClose();
              void changeScreenShare();
            }}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-surface-channel hover:bg-interactive-hover text-txt-primary border border-border-soft text-[13px] font-semibold transition-colors cursor-pointer"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="flex-shrink-0" aria-hidden="true">
              <rect x="2" y="3" width="20" height="14" rx="2" />
              <path strokeLinecap="round" strokeLinejoin="round" d="M8 21h8M12 17v4M9 10l3-3 3 3M15 10l-3 3-3-3" />
            </svg>
            {t('voice:stream.change')}
          </button>
          <button
            type="button"
            onClick={() => toggleScreenSharePauseAction()}
            className={`w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-[13px] font-semibold transition-colors cursor-pointer ${
              isScreenSharePaused
                ? 'bg-accent-amber/20 hover:bg-accent-amber/30 text-accent-amber border border-accent-amber/40'
                : 'bg-surface-channel hover:bg-interactive-hover text-txt-primary border border-border-soft'
            }`}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" className="flex-shrink-0" aria-hidden="true">
              {isScreenSharePaused
                ? <path d="M8 5v14l11-7z" />
                : <path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" />
              }
            </svg>
            {isScreenSharePaused ? t('voice:controls.resumeSharing') : t('voice:controls.pauseSharing')}
          </button>
          <button
            onClick={onStopSharing}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-accent-rose hover:bg-accent-rose/80 text-white text-[13px] font-semibold transition-colors"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" className="flex-shrink-0">
              <path d="M21 3H3c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h7v2H8v2h8v-2h-2v-2h7c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm0 14H3V5h18v12z" />
              <line x1="4" y1="4" x2="20" y2="20" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
            {t('voice:controls.stopSharing')}
          </button>
        </div>
      )}
    </div>,
    portalContainer,
  );
}
