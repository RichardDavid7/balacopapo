import { useTranslation } from 'react-i18next';
import type { VoiceDevicePayload } from '@backspace/shared';
import { Avatar } from '../ui/Avatar';
import { voiceDeviceKind } from '../../utils/voiceDevice';

export interface VoiceUserRowProps {
  userId: string;
  displayName: string;
  avatar: string | null;
  avatarColor?: string;
  isMuted?: boolean;
  isDeafened?: boolean;
  isAfk?: boolean;
  isCameraOn?: boolean;
  isUnwatchedCamera?: boolean;
  isScreenSharing?: boolean;
  isServerMuted?: boolean;
  isServerDeafened?: boolean;
  isPermissionMuted?: boolean;
  isLocallyMuted?: boolean;
  isSpeaking?: boolean;
  activeSoundboard?: { emoji: string; name: string } | null;
  activeGame?: { name: string } | null;
  /** Present when this user is connected to the call from 2+ devices simultaneously. */
  devices?: VoiceDevicePayload[];
  micDeviceTag?: string | null;
  connectionWarning?: string | null;
  size?: 'compact' | 'default';
  className?: string;
  onNameClick?: (e: React.MouseEvent<HTMLElement> | React.KeyboardEvent<HTMLElement>) => void;
  onWatchStream?: () => void;
}

export function VoiceUserRow({
  userId,
  displayName,
  avatar,
  avatarColor,
  isMuted,
  isDeafened,
  isAfk,
  isCameraOn,
  isUnwatchedCamera,
  isScreenSharing,
  isServerMuted,
  isServerDeafened,
  isPermissionMuted,
  isLocallyMuted,
  isSpeaking,
  activeSoundboard,
  activeGame,
  devices,
  micDeviceTag,
  connectionWarning,
  size = 'default',
  className = '',
  onNameClick,
  onWatchStream,
}: VoiceUserRowProps) {
  const { t } = useTranslation(['voice', 'common']);
  const avatarSize = size === 'compact' ? 20 : 24;

  // Mic icon priority: server muted/deafened/permission muted (amber) > self-muted (danger)
  const showServerMicIcon = isServerMuted || isServerDeafened || isPermissionMuted;
  const showSelfMicIcon = !showServerMicIcon && isMuted;

  // Deafen icon priority: server deafened (amber) > self-deafened (danger)
  const showServerDeafIcon = isServerDeafened;
  const showSelfDeafIcon = !isServerDeafened && isDeafened;

  return (
    <div className={`flex items-center gap-2 ${className}`}>
      <Avatar
        src={avatar}
        name={displayName}
        size={avatarSize}
        userId={userId}
        avatarColor={avatarColor}
        className={isSpeaking ? 'rounded-full ring-2 ring-status-online' : ''}
      />
      {onNameClick ? (
        <div className="flex-1 min-w-0 flex items-center">
          <span
            role="button"
            tabIndex={0}
            aria-label={t('voice:participantMenu.openUserProfile', { name: displayName })}
            onClick={(e) => {
              e.stopPropagation();
              onNameClick(e);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                e.stopPropagation();
                onNameClick(e);
              }
            }}
            className="text-[13px] text-txt-secondary hover:text-txt-primary hover:underline cursor-pointer truncate text-left"
          >
            {displayName}
          </span>
        </div>
      ) : (
        <span className="text-[13px] text-txt-secondary truncate flex-1 min-w-0">
          {displayName}
        </span>
      )}
      {/* Status badges */}
      <div className="flex items-center gap-1 flex-shrink-0">
        {devices && devices.length > 1 && (
          <span
            className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded bg-accent-sky/15 text-accent-sky text-[10px] font-semibold leading-none tabular-nums"
            title={t('voice:multiDevice.tooltip', {
              n: devices.length,
              summary: devices
                .map((d) => {
                  const kind = voiceDeviceKind(d.deviceTag);
                  const label = t(`voice:multiDevice.kind.${kind}`);
                  const state = d.isDeafened
                    ? t('voice:multiDevice.state.deafened')
                    : d.isMuted
                      ? t('voice:multiDevice.state.muted')
                      : d.deviceTag === micDeviceTag
                        ? t('voice:multiDevice.state.micActive')
                        : t('voice:multiDevice.state.open');
                  return `${label} (${state})`;
                })
                .join(' · '),
            })}
          >
            <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M4 6h18V4H4c-1.1 0-2 .9-2 2v11H0v3h14v-3H4V6zm19 2h-6c-.55 0-1 .45-1 1v10c0 .55.45 1 1 1h6c.55 0 1-.45 1-1V9c0-.55-.45-1-1-1zm-1 9h-4v-7h4v7z" />
            </svg>
            <span>{devices.length}</span>
          </span>
        )}
        {isAfk && (
          <span
            className="inline-flex items-center px-1 py-0.5 rounded bg-status-idle/20 text-status-idle text-[10px] font-bold leading-none tracking-tight"
            title={t('voice:controls.afk')}
          >
            {/* i18n-check: allow-literal "zZz" is the universal AFK/sleep glyph */}
            zZz
          </span>
        )}
        {activeGame && (
          <span
            className="inline-flex items-center justify-center w-4 h-4 rounded bg-accent-primary/20 text-accent-primary"
            title={activeGame.name}
            aria-label={activeGame.name}
          >
            <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M21 6H3c-1.1 0-2 .9-2 2v8c0 1.1.9 2 2 2h18c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2zm-10 7H8v3H6v-3H3v-2h3V8h2v3h3v2zm4.5 2c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zm4-3c-.83 0-1.5-.67-1.5-1.5S18.67 9 19.5 9s1.5.67 1.5 1.5-.67 1.5-1.5 1.5z" />
            </svg>
          </span>
        )}
        {activeSoundboard && (
          <span
            className="inline-flex items-center justify-center px-1.5 py-0.5 rounded-md bg-surface-elevated text-[16px] leading-none shadow-sm"
            title={activeSoundboard.name}
          >
            <span>{activeSoundboard.emoji}</span>
          </span>
        )}
        {connectionWarning && (
          <span
            className="w-4 h-4 rounded-full bg-status-idle/15 text-status-idle flex items-center justify-center"
            title={connectionWarning}
            aria-label={connectionWarning}
          >
            <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M12 2 1 21h22L12 2Zm1 16h-2v-2h2v2Zm0-4h-2v-4h2v4Z" />
            </svg>
          </span>
        )}
        {/* Server muted / space deafened / permission muted — amber mic with slash */}
        {showServerMicIcon && (
          <span
            title={
              isPermissionMuted
                ? t('voice:badges.mutedNoPermission')
                : isServerMuted
                  ? t('voice:badges.spaceMuted')
                  : t('voice:badges.mutedSpaceDeafened')
            }
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" className="text-accent-amber">
              <path d="M12 14c1.66 0 3-1.34 3-3V5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3z" />
              <path d="M17 11c0 2.76-2.24 5-5 5s-5-2.24-5-5H5c0 3.53 2.61 6.43 6 6.92V21h2v-3.08c3.39-.49 6-3.39 6-6.92h-2z" />
              <line x1="3" y1="3" x2="21" y2="21" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
            </svg>
          </span>
        )}
        {/* Server deafened — amber headphone with slash */}
        {showServerDeafIcon && (
          <span title={t('voice:badges.spaceDeafened')}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" className="text-accent-amber">
              <path d="M12 3c-4.97 0-9 4.03-9 9v7c0 1.1.9 2 2 2h2v-7H5v-2c0-3.87 3.13-7 7-7s7 3.13 7 7v2h-2v7h2c1.1 0 2-.9 2-2v-7c0-4.97-4.03-9-9-9z" />
              <line x1="3" y1="3" x2="21" y2="21" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
            </svg>
          </span>
        )}
        {/* Self-muted — danger mic with slash */}
        {showSelfMicIcon && (
          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" className="text-txt-danger">
            <path d="M12 14c1.66 0 3-1.34 3-3V5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3z" />
            <path d="M17 11c0 2.76-2.24 5-5 5s-5-2.24-5-5H5c0 3.53 2.61 6.43 6 6.92V21h2v-3.08c3.39-.49 6-3.39 6-6.92h-2z" />
            <line x1="3" y1="3" x2="21" y2="21" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
          </svg>
        )}
        {/* Self-deafened — danger headphone with slash */}
        {showSelfDeafIcon && (
          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" className="text-txt-danger">
            <path d="M12 3c-4.97 0-9 4.03-9 9v7c0 1.1.9 2 2 2h2v-7H5v-2c0-3.87 3.13-7 7-7s7 3.13 7 7v2h-2v7h2c1.1 0 2-.9 2-2v-7c0-4.97-4.03-9-9-9z" />
            <line x1="3" y1="3" x2="21" y2="21" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
          </svg>
        )}
        {/* Camera active */}
        {isCameraOn && (
          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" className="text-txt-tertiary">
            <path d="M17 10.5V7c0-.55-.45-1-1-1H4c-.55 0-1 .45-1 1v10c0 .55.45 1 1 1h12c.55 0 1-.45 1-1v-3.5l4 4v-11l-4 4z" />
            {isUnwatchedCamera && (
              <line x1="1" y1="1" x2="23" y2="23" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
            )}
          </svg>
        )}
        {/* Screen sharing LIVE badge (turns into "Watch" on hover when clickable) */}
        {isScreenSharing && (
          onWatchStream ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onWatchStream();
              }}
              title={t('voice:stream.watch')}
              className="group/live bg-accent-rose hover:bg-accent-primary text-white text-[9px] font-bold px-1.5 py-0.5 rounded leading-[12px] cursor-pointer transition-colors"
            >
              <span className="group-hover/live:hidden">{t('voice:badges.live')}</span>
              <span className="hidden group-hover/live:inline">{t('voice:stream.watchShort')}</span>
            </button>
          ) : (
            <span className="bg-accent-rose text-white text-[9px] font-bold px-1 rounded leading-[14px]">{t('voice:badges.live')}</span>
          )
        )}
        {/* Locally muted — volume X icon */}
        {isLocallyMuted && (
          <span title={t('voice:badges.locallyMuted')}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" className="text-txt-tertiary">
              <path d="M3 9v6h4l5 5V4L7 9H3z" />
              <line x1="17" y1="7" x2="23" y2="13" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
              <line x1="23" y1="7" x2="17" y2="13" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
            </svg>
          </span>
        )}
      </div>
    </div>
  );
}
