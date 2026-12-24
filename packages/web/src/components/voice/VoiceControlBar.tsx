import React, { useEffect, useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useFloatingPosition } from '../../hooks/useFloatingPosition';
import { usePortalContainer } from '../../hooks/usePortalContainer';
import { useVoiceStore } from '../../stores/voiceStore';
import { useVoicePopoutStore } from '../../stores/voicePopoutStore';
import { useUnreadCountStore } from '../../stores/unreadCountStore';
import { useUIStore } from '../../stores/uiStore';
import { useAuthStore } from '../../stores/authStore';
import { useStreamPointerStore } from '../../stores/streamPointerStore';
import { useRemoteControlStore } from '../../stores/remoteControlStore';
import { useSpaceStore, getChannelOrigin, getMyUserIdForOrigin } from '../../stores/spaceStore';
import { selectStreamingLimits, useSettingsStore } from '../../stores/settingsStore';
import { voiceSessionOrigin } from '../../utils/dmCall';
import { ScreenShareSettingsPopover } from './ScreenShareSettingsPopover';
import { SoundboardPopover } from './SoundboardPopover';
import { hasPermissionBit, PermissionBits } from '../../utils/permissions';
import { handleMuteAction, handleDeafenAction, requestCameraToggle, handleScreenShareAction, handleDisconnectAction, toggleAfkAction, toggleCameraPauseAction } from '../../utils/voiceActions';
import { VOICE_CHROME_ATTR } from '../../hooks/usePointerReveal';

const btnBase = 'w-10 h-10 shrink-0 flex items-center justify-center rounded-full transition-colors';
const btnDefault = `${btnBase} bg-surface-channel text-txt-secondary hover:bg-surface-elevated hover:text-txt-primary`;
const btnActive = (color: string) => `${btnBase} bg-${color}/20 text-${color} hover:bg-${color}/30`;
const btnGreen = `${btnBase} bg-surface-channel text-status-online hover:bg-surface-elevated`;

/**
 * `revealed` is the fullscreen idle state, owned by MainContent because it
 * watches the voice container the pointer actually moves over. It is ignored
 * while docked, where plain hover on the voice panel is the right model.
 */
export function VoiceControlBar({ revealed = false }: { revealed?: boolean }) {
  const { t } = useTranslation(['voice', 'common']);
  const isMuted = useVoiceStore((s) => s.isMuted);
  const isDeafened = useVoiceStore((s) => s.isDeafened);
  const isAfk = useVoiceStore((s) => s.isAfk);
  const isCameraOn = useVoiceStore((s) => s.isCameraOn);
  const isCameraPaused = useVoiceStore((s) => s.isCameraPaused);
  const isScreenSharing = useVoiceStore((s) => s.isScreenSharing);
  const isScreenSharePaused = useVoiceStore((s) => s.isScreenSharePaused);
  const hideNonVideoParticipants = useVoiceStore((s) => s.hideNonVideoParticipants);
  const toggleHideNonVideoParticipants = useVoiceStore((s) => s.toggleHideNonVideoParticipants);
  const hideSelfTile = useVoiceStore((s) => s.hideSelfTile);
  const toggleHideSelfTile = useVoiceStore((s) => s.toggleHideSelfTile);
  const hideOwnStream = useVoiceStore((s) => s.hideOwnStream);
  const toggleHideOwnStream = useVoiceStore((s) => s.toggleHideOwnStream);
  const customTileOrderEnabled = useVoiceStore((s) => s.customTileOrderEnabled);
  const setCustomTileOrderEnabled = useVoiceStore((s) => s.setCustomTileOrderEnabled);
  const customTileOrder = useVoiceStore((s) => s.customTileOrder);
  const resetCustomTileOrder = useVoiceStore((s) => s.resetCustomTileOrder);
  const hasActiveViewOptions = hideNonVideoParticipants || hideSelfTile || hideOwnStream || customTileOrderEnabled;
  const voiceChatOpen = useUIStore((s) => s.voiceChatOpen);
  const toggleVoiceChat = useUIStore((s) => s.toggleVoiceChat);
  const voiceFullscreen = useUIStore((s) => s.voiceFullscreen);
  const toggleVoiceFullscreen = useUIStore((s) => s.toggleVoiceFullscreen);
  const callPopoutOpen = useVoicePopoutStore((s) => s.callPopoutOpen);
  const openCallPopout = useVoicePopoutStore((s) => s.openCallPopout);
  const closeCallPopout = useVoicePopoutStore((s) => s.closeCallPopout);
  const currentVoiceChannelId = useVoiceStore((s) => s.currentVoiceChannelId);
  const myUser = useAuthStore((s) => s.user);
  const spaceId = useSpaceStore((s) => currentVoiceChannelId ? s.channelToSpaceMap.get(currentVoiceChannelId) : null);
  const myOriginId = useSpaceStore((s) => currentVoiceChannelId ? getMyUserIdForOrigin(getChannelOrigin(currentVoiceChannelId)) : s.members.find(m => m.userId === myUser?.id)?.userId ?? myUser?.id);
  const spaceMutedUserIds = useVoiceStore((s) => s.spaceMutedUserIds);
  const spaceDeafenedUserIds = useVoiceStore((s) => s.spaceDeafenedUserIds);
  const isSpaceMuted = !!(myOriginId && spaceId && spaceMutedUserIds.has(`${spaceId}:${myOriginId}`));
  const isSpaceDeafened = !!(myOriginId && spaceId && spaceDeafenedUserIds.has(`${spaceId}:${myOriginId}`));
  const activeDmCall = useVoiceStore((s) => s.activeDmCall);
  const channelPerms = useSpaceStore((s) => currentVoiceChannelId ? s.channelPermissions.get(currentVoiceChannelId) : undefined);
  const isDmCall = !!activeDmCall;
  const canSpeak = isDmCall || hasPermissionBit(channelPerms, PermissionBits.SPEAK);
  const canStream = isDmCall || hasPermissionBit(channelPerms, PermissionBits.STREAM);
  const voiceOrigin = useVoiceStore(voiceSessionOrigin);
  const voiceChatUnread = useUnreadCountStore((s) => (
    currentVoiceChannelId ? (s.counts[voiceOrigin]?.[currentVoiceChannelId] ?? 0) : 0
  ));
  const soundboardEnabled = useSettingsStore((s) => selectStreamingLimits(s, voiceOrigin)?.soundboardEnabled ?? true);
  const canUseSoundboard = soundboardEnabled && (isDmCall || hasPermissionBit(channelPerms, PermissionBits.USE_SOUNDBOARD));
  // The screen-share button is the single entry point to stream settings:
  // idle → opens the OS/Electron source picker; live → opens the settings
  // popover (quality controls + the red stop action).
  const [shareMenuOpen, setShareMenuOpen] = useState(false);
  const shareBtnRef = useRef<HTMLButtonElement>(null);
  const [soundboardOpen, setSoundboardOpen] = useState(false);
  const soundboardBtnRef = useRef<HTMLButtonElement>(null);
  const soundboardPopoverRef = useRef<HTMLDivElement>(null);
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const viewMenuBtnRef = useRef<HTMLButtonElement>(null);
  const viewMenuPopoverRef = useRef<HTMLDivElement>(null);
  const portalContainer = usePortalContainer();
  const { style: soundboardStyle } = useFloatingPosition(soundboardBtnRef, soundboardPopoverRef, {
    placement: 'top',
    offset: 12,
    enabled: soundboardOpen,
  });
  const { style: viewMenuStyle } = useFloatingPosition(viewMenuBtnRef, viewMenuPopoverRef, {
    placement: 'top',
    offset: 12,
    enabled: viewMenuOpen,
  });
  const soundboardMuted = useVoiceStore((s) => s.soundboardMuted);
  const pointMode = useStreamPointerStore((s) => s.pointMode);
  const isPointingGesture = useStreamPointerStore((s) => s.isPointingGesture);
  const rcControllingHost = useRemoteControlStore((s) => s.controllingHost);
  const isInteracting = Boolean(pointMode || isPointingGesture || rcControllingHost);

  useEffect(() => {
    if (!soundboardOpen) return;
    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (soundboardBtnRef.current?.contains(target)) return;
      if (soundboardPopoverRef.current?.contains(target)) return;
      setSoundboardOpen(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSoundboardOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown, { passive: true });
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [soundboardOpen]);

  useEffect(() => {
    if (!viewMenuOpen) return;
    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (viewMenuBtnRef.current?.contains(target)) return;
      if (viewMenuPopoverRef.current?.contains(target)) return;
      setViewMenuOpen(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setViewMenuOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown, { passive: true });
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [viewMenuOpen]);

  // An open share menu, soundboard, or view menu pins the bar: the popover hangs off it, so letting the
  // idle timer pull it away would take the menu with it.
  const suppressBarForInteraction = isInteracting && !shareMenuOpen && !soundboardOpen && !viewMenuOpen;
  const fullscreenVisibility = (revealed && !isInteracting) || shareMenuOpen || soundboardOpen || viewMenuOpen
    ? 'opacity-100'
    : suppressBarForInteraction
      ? 'opacity-0 pointer-events-none'
      : 'opacity-0 focus-within:opacity-100 [@media(hover:none)]:opacity-100 [@media(any-pointer:coarse)]:opacity-100';
  const containerClassName = voiceFullscreen
    ? `pointer-events-none absolute inset-x-0 bottom-0 z-20 h-24 px-2 flex items-end justify-center pb-6 transition-opacity duration-300 ease-out ${fullscreenVisibility}`
    : suppressBarForInteraction
      ? 'absolute bottom-6 left-1/2 -translate-x-1/2 z-20 max-w-[calc(100%-1rem)] opacity-0 translate-y-4 pointer-events-none transition-all duration-300 ease-out'
      : 'absolute bottom-6 left-1/2 -translate-x-1/2 z-20 max-w-[calc(100%-1rem)] opacity-0 translate-y-4 group-hover/voice:opacity-100 group-hover/voice:translate-y-0 transition-all duration-300 ease-out';

  const handleMute = React.useCallback(() => {
    handleMuteAction(isSpaceMuted, isSpaceDeafened);
  }, [isSpaceMuted, isSpaceDeafened]);

  const handleDeafen = React.useCallback(() => {
    handleDeafenAction(isSpaceDeafened);
  }, [isSpaceDeafened]);

  const handleAfk = React.useCallback(() => {
    toggleAfkAction(isSpaceMuted, isSpaceDeafened);
  }, [isSpaceMuted, isSpaceDeafened]);

  const handleCamera = () => requestCameraToggle();
  const handleCameraPause = () => toggleCameraPauseAction();

  const handleScreenShare = () => {
    if (isScreenSharing) {
      setShareMenuOpen((open) => !open);
      return;
    }
    handleScreenShareAction();
  };

  const handleStopSharing = () => {
    setShareMenuOpen(false);
    handleScreenShareAction();
  };

  // A share that ends outside the menu (OS "Stop sharing" bar, track loss,
  // keybind) must not leave a stale settings popover anchored to the button.
  useEffect(() => {
    if (!isScreenSharing) setShareMenuOpen(false);
  }, [isScreenSharing]);

  useEffect(() => {
    if (!voiceFullscreen) setSoundboardOpen(false);
  }, [voiceFullscreen]);

  const handleDisconnect = () => handleDisconnectAction();

  const handleFullscreen = (e: React.MouseEvent<HTMLButtonElement>) => {
    // Release click focus so `focus-within:opacity-100` does not pin the bar
    // open immediately after entering fullscreen via mouse click.
    if (e.detail > 0) e.currentTarget.blur();
    toggleVoiceFullscreen();
  };

  const handlePopoutToggle = () => {
    if (callPopoutOpen) {
      closeCallPopout();
      return;
    }
    const chName = currentVoiceChannelId
      ? useSpaceStore.getState().channels.find((c) => c.id === currentVoiceChannelId)?.name
      : null;
    const ok = openCallPopout(chName ? `${chName} — Balacopapo` : t('voice:popout.callTitle'));
    if (!ok) {
      useUIStore.getState().addToast(t('voice:popout.blocked'), 'warning');
    } else if (voiceFullscreen) {
      useUIStore.getState().setVoiceFullscreen(false);
    }
  };

  useEffect(() => {
    if (!voiceFullscreen && !pointMode) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (useStreamPointerStore.getState().pointMode) {
        e.preventDefault();
        useStreamPointerStore.getState().setPointMode(false);
        return;
      }
      if (voiceFullscreen) {
        useUIStore.getState().setVoiceFullscreen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [voiceFullscreen, pointMode]);

  return (
    <div
      data-testid="voice-control-overlay"
      className={containerClassName}
      {...(voiceFullscreen ? { [VOICE_CHROME_ATTR]: '' } : {})}
    >
      <div className={`${suppressBarForInteraction ? 'pointer-events-none' : 'pointer-events-auto'} flex items-center gap-1.5 max-w-full overflow-x-auto no-scrollbar rounded-full px-3 py-2 glass-bubble`}>
        {/* Mute */}
        <button
          onClick={handleMute}
          className={(isSpaceMuted || isSpaceDeafened)
            ? `${btnBase} bg-accent-amber/20 text-accent-amber cursor-not-allowed`
            : isMuted || isDeafened
              ? `${btnBase} bg-accent-rose/20 text-txt-danger hover:bg-accent-rose/30`
              : btnDefault
          }
          title={(isSpaceMuted || isSpaceDeafened)
            ? (isMuted ? t('voice:controls.spaceMutedSelfMuted') : t('voice:badges.spaceMuted'))
            : isMuted ? t('voice:controls.unmuteShortcut') : t('voice:controls.muteShortcut')}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
            <path d="M12 14c1.66 0 3-1.34 3-3V5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3z" />
            <path d="M17 11c0 2.76-2.24 5-5 5s-5-2.24-5-5H5c0 3.53 2.61 6.43 6 6.92V21h2v-3.08c3.39-.49 6-3.39 6-6.92h-2z" />
            {(isMuted || isDeafened || isSpaceMuted || isSpaceDeafened) && <line x1="3" y1="3" x2="21" y2="21" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />}
          </svg>
        </button>

        {/* Deafen */}
        <button
          onClick={handleDeafen}
          className={isSpaceDeafened
            ? `${btnBase} bg-accent-amber/20 text-accent-amber cursor-not-allowed`
            : isDeafened
              ? `${btnBase} bg-accent-rose/20 text-txt-danger hover:bg-accent-rose/30`
              : btnDefault
          }
          title={isSpaceDeafened ? t('voice:badges.spaceDeafened') : isDeafened ? t('voice:controls.undeafenShortcut') : t('voice:controls.deafenShortcut')}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
            <path d="M12 3c-4.97 0-9 4.03-9 9v7c0 1.1.9 2 2 2h2v-7H5v-2c0-3.87 3.13-7 7-7s7 3.13 7 7v2h-2v7h2c1.1 0 2-.9 2-2v-7c0-4.97-4.03-9-9-9z" />
            {(isDeafened || isSpaceDeafened) && <line x1="3" y1="3" x2="21" y2="21" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />}
          </svg>
        </button>

        {/* AFK Toggle */}
        <button
          type="button"
          onClick={handleAfk}
          aria-pressed={isAfk}
          className={isAfk
            ? `${btnBase} bg-accent-amber/20 text-accent-amber hover:bg-accent-amber/30`
            : btnDefault
          }
          title={isAfk ? t('voice:controls.exitAfk') : t('voice:controls.afk')}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
          </svg>
        </button>

        {/* Camera */}
        {canSpeak && (
          <>
            <button
              onClick={handleCamera}
              className={isCameraOn
                ? (isCameraPaused ? `${btnBase} bg-accent-amber/20 text-accent-amber hover:bg-accent-amber/30` : btnGreen)
                : btnDefault
              }
              title={isCameraOn ? t('voice:controls.cameraOff') : t('voice:controls.cameraOn')}
            >
              {isCameraOn ? (
                <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M17 10.5V7C17 6.45 16.55 6 16 6H4C3.45 6 3 6.45 3 7V17C3 17.55 3.45 18 4 18H16C16.55 18 17 17.55 17 17V13.5L21 17.5V6.5L17 10.5Z" />
                </svg>
              ) : (
                <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M17 10.5V7C17 6.45 16.55 6 16 6H4C3.45 6 3 6.45 3 7V17C3 17.55 3.45 18 4 18H16C16.55 18 17 17.55 17 17V13.5L21 17.5V6.5L17 10.5Z" />
                  <line x1="2" y1="2" x2="22" y2="22" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
                </svg>
              )}
            </button>
            {isCameraOn && (
              <button
                type="button"
                onClick={handleCameraPause}
                aria-pressed={isCameraPaused}
                className={isCameraPaused
                  ? `${btnBase} bg-accent-amber/20 text-accent-amber hover:bg-accent-amber/30`
                  : btnDefault
                }
                title={isCameraPaused ? t('voice:controls.resumeCamera') : t('voice:controls.pauseCamera')}
              >
                {isCameraPaused ? (
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M8 5v14l11-7z" />
                  </svg>
                ) : (
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" />
                  </svg>
                )}
              </button>
            )}
          </>
        )}

        {/* Screen Share — picker when idle, settings + stop menu when live */}
        {canStream && (
          <>
            <button
              ref={shareBtnRef}
              onClick={handleScreenShare}
              // Idle the button starts a share; live it toggles a menu, so it
              // only claims a popup in the state where it actually opens one.
              aria-haspopup={isScreenSharing ? 'dialog' : undefined}
              aria-expanded={isScreenSharing ? shareMenuOpen : undefined}
              className={isScreenSharing
                ? (isScreenSharePaused ? `${btnBase} bg-accent-amber/20 text-accent-amber hover:bg-accent-amber/30` : btnGreen)
                : btnDefault
              }
              title={isScreenSharing ? t('voice:controls.shareOptions') : t('voice:controls.shareScreen')}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                <path d="M20 18C21.1 18 22 17.1 22 16V6C22 4.9 21.1 4 20 4H4C2.9 4 2 4.9 2 6V16C2 17.1 2.9 18 4 18H0V20H24V18H20ZM4 6H20V16H4V6Z" />
                <path d="M15 11L11 14V12H9V10H11V8L15 11Z" />
              </svg>
            </button>
            <ScreenShareSettingsPopover
              open={shareMenuOpen && isScreenSharing}
              onClose={() => setShareMenuOpen(false)}
              anchorRef={shareBtnRef}
              onStopSharing={handleStopSharing}
            />
          </>
        )}

        {/* Separator */}
        <div className="w-[1px] h-6 bg-white/10 mx-0.5" />

        {/* Soundboard — portaled above the bar so overflow-x-auto never clips it */}
        {canUseSoundboard && (
          <button
            ref={soundboardBtnRef}
            onClick={() => setSoundboardOpen((open) => !open)}
            className={soundboardOpen
              ? `${btnBase} bg-accent-sky/20 text-accent-sky`
              : soundboardMuted
                ? `${btnBase} bg-surface-channel text-txt-tertiary hover:bg-surface-elevated hover:text-txt-primary`
                : btnDefault
            }
            title={t('voice:soundboard.title')}
            aria-haspopup="dialog"
            aria-expanded={soundboardOpen}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z" />
            </svg>
          </button>
        )}

        {canUseSoundboard && soundboardOpen && createPortal(
          <div ref={soundboardPopoverRef} style={soundboardStyle} className="z-[200]">
            <SoundboardPopover
              isOpen={soundboardOpen}
              onClose={() => setSoundboardOpen(false)}
            />
          </div>,
          portalContainer,
        )}

        {/* Chat Toggle */}
        <button
          onClick={toggleVoiceChat}
          className={`relative ${voiceChatOpen
            ? `${btnBase} bg-surface-channel text-txt-primary`
            : btnDefault
          }`}
          title={t('voice:controls.toggleChat')}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
            <path d="M20 2H4c-1.1 0-1.99.9-1.99 2L2 22l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zM6 9h12v2H6V9zm8 5H6v-2h8v2zm4-6H6V6h12v2z" />
          </svg>
          {!voiceChatOpen && voiceChatUnread > 0 && (
            <span
              data-testid="voice-chat-unread-dot"
              className="absolute top-1.5 right-1.5 w-2.5 h-2.5 rounded-full bg-accent-rose ring-2 ring-surface-channel"
            />
          )}
        </button>

        {/* View & Layout Options Menu (consolidated filters + custom tile ordering) */}
        <button
          ref={viewMenuBtnRef}
          type="button"
          data-hide-non-video-toggle=""
          onClick={() => setViewMenuOpen((open) => !open)}
          aria-haspopup="dialog"
          aria-expanded={viewMenuOpen}
          aria-label={t('voice:viewMenu.title')}
          className={`relative ${viewMenuOpen || hasActiveViewOptions
            ? `${btnBase} bg-surface-channel text-txt-primary`
            : btnDefault
          }`}
          title={t('voice:viewMenu.title')}
        >
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="3" width="7" height="7" rx="1" />
            <rect x="14" y="3" width="7" height="7" rx="1" />
            <rect x="3" y="14" width="7" height="7" rx="1" />
            <rect x="14" y="14" width="7" height="7" rx="1" />
          </svg>
          {hasActiveViewOptions && (
            <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-accent-primary ring-2 ring-surface-channel" />
          )}
        </button>

        {viewMenuOpen && createPortal(
          <div
            ref={viewMenuPopoverRef}
            style={viewMenuStyle}
            {...(voiceFullscreen ? { [VOICE_CHROME_ATTR]: '' } : {})}
            className="z-[200] w-[250px] glass shadow-2xl rounded-xl border border-border-soft p-2.5 space-y-2 text-txt-primary"
          >
            <div className="px-1 text-[11px] font-semibold uppercase tracking-wider text-txt-tertiary">
              {t('voice:viewMenu.title')}
            </div>

            <div className="space-y-1">
              <label className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg hover:bg-interactive-hover cursor-pointer text-xs">
                <span className="text-txt-primary">{t('voice:controls.hideNonVideo')}</span>
                <input
                  type="checkbox"
                  checked={hideNonVideoParticipants}
                  onChange={toggleHideNonVideoParticipants}
                  className="accent-accent-primary w-3.5 h-3.5 rounded cursor-pointer"
                />
              </label>

              <label className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg hover:bg-interactive-hover cursor-pointer text-xs">
                <span className="text-txt-primary">{t('voice:controls.hideSelfTile')}</span>
                <input
                  type="checkbox"
                  checked={hideSelfTile}
                  onChange={toggleHideSelfTile}
                  className="accent-accent-primary w-3.5 h-3.5 rounded cursor-pointer"
                />
              </label>

              <label className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg hover:bg-interactive-hover cursor-pointer text-xs">
                <span className="text-txt-primary">{t('voice:viewMenu.hideOwnStream')}</span>
                <input
                  type="checkbox"
                  checked={hideOwnStream}
                  onChange={toggleHideOwnStream}
                  className="accent-accent-primary w-3.5 h-3.5 rounded cursor-pointer"
                />
              </label>
            </div>

            <div className="border-t border-border-soft pt-2 space-y-1.5">
              <div className="px-1 text-[11px] font-semibold uppercase tracking-wider text-txt-tertiary">
                {t('voice:viewMenu.tileOrder')}
              </div>
              <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-surface-input">
                <button
                  type="button"
                  onClick={() => setCustomTileOrderEnabled(false)}
                  className={`py-1 px-2 rounded-md text-xs font-medium transition-colors ${
                    !customTileOrderEnabled
                      ? 'bg-accent-primary text-white'
                      : 'text-txt-secondary hover:text-txt-primary'
                  }`}
                >
                  {t('voice:viewMenu.orderDefault')}
                </button>
                <button
                  type="button"
                  onClick={() => setCustomTileOrderEnabled(true)}
                  className={`py-1 px-2 rounded-md text-xs font-medium transition-colors ${
                    customTileOrderEnabled
                      ? 'bg-accent-primary text-white'
                      : 'text-txt-secondary hover:text-txt-primary'
                  }`}
                >
                  {t('voice:viewMenu.orderCustom')}
                </button>
              </div>
              {customTileOrderEnabled && (
                <div className="px-1 flex items-center justify-between gap-2">
                  <span className="text-[11px] text-txt-tertiary">{t('voice:viewMenu.dragHint')}</span>
                  {customTileOrder.length > 0 && (
                    <button
                      type="button"
                      onClick={resetCustomTileOrder}
                      className="text-[11px] font-medium text-accent-primary hover:underline shrink-0"
                    >
                      {t('voice:viewMenu.resetOrder')}
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>,
          portalContainer,
        )}

        {/* Pop Out Call Window */}
        <button
          type="button"
          onClick={handlePopoutToggle}
          aria-pressed={callPopoutOpen}
          className={callPopoutOpen
            ? `${btnBase} bg-accent-primary/25 text-accent-primary hover:bg-accent-primary/35`
            : btnDefault
          }
          title={callPopoutOpen ? t('voice:popout.returnToMain') : t('voice:popout.popOutCall')}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
            <polyline points="15 3 21 3 21 9" />
            <line x1="10" y1="14" x2="21" y2="3" />
          </svg>
        </button>

        {/* Fullscreen Toggle */}
        <button
          onClick={handleFullscreen}
          className={voiceFullscreen
            ? `${btnBase} bg-surface-channel text-txt-primary`
            : btnDefault
          }
          title={voiceFullscreen ? t('voice:controls.exitFullscreen') : t('voice:controls.fullscreen')}
        >
          {voiceFullscreen ? (
            <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
              <path d="M5 16h3v3h2v-5H5v2zm3-8H5v2h5V5H8v3zm6 11h2v-3h3v-2h-5v5zm2-11V5h-2v5h5V8h-3z" />
            </svg>
          ) : (
            <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
              <path d="M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z" />
            </svg>
          )}
        </button>

        {/* Separator */}
        <div className="w-[1px] h-6 bg-white/10 mx-0.5" />

        {/* Disconnect */}
        <button
          onClick={handleDisconnect}
          className={`${btnBase} bg-accent-rose hover:bg-accent-rose/80 text-white`}
          title={t('voice:controls.disconnect')}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
            <path d="M12 9C10.4 9 8.85 9.25 7.4 9.72V12.82C7.4 13.22 7.17 13.56 6.84 13.72C5.86 14.21 4.97 14.84 4.18 15.57C4 15.75 3.75 15.85 3.48 15.85C3.2 15.85 2.95 15.74 2.77 15.56L0.29 13.08C0.11 12.9 0 12.65 0 12.38C0 12.1 0.11 11.85 0.29 11.67C3.34 8.78 7.46 7 12 7S20.66 8.78 23.71 11.67C23.89 11.85 24 12.1 24 12.38C24 12.65 23.89 12.9 23.71 13.08L21.23 15.56C21.05 15.74 20.8 15.85 20.52 15.85C20.25 15.85 20 15.75 19.82 15.57C19.03 14.84 18.14 14.21 17.16 13.72C16.83 13.56 16.6 13.22 16.6 12.82V9.72C15.15 9.25 13.6 9 12 9Z" />
          </svg>
        </button>
      </div>
    </div>
  );
}
