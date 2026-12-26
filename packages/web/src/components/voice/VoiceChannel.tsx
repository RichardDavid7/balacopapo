import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useVoiceStore, type VoiceChannelElapsed } from '../../stores/voiceStore';
import { getActiveRoom, setStreamSubscription } from '../../hooks/useLiveKit';
import { useActivityGameStore } from '../../stores/activityGameStore';
import { activitiesFor, useActivityStore } from '../../stores/activityStore';
import { useMusicStore } from '../../stores/musicStore';
import { useSpaceStore, getChannelOrigin } from '../../stores/spaceStore';
import { useAuthStore } from '../../stores/authStore';
import { useUIStore } from '../../stores/uiStore';
import { useSelfIdInChannel } from '../../utils/channelUser';
import { useContextMenuStore, type ContextMenuItem } from '../../stores/contextMenuStore';
import { buildVoiceModMenuItems, VolumeSliderItem } from './voiceMenuItems';
import { friendshipMenuItems } from '../layout/memberMenu/memberSocialActions';
import { openReportModal } from '../modals/ReportModal';
import { VoiceUserRow } from './VoiceUserRow';
import { useTranslation } from 'react-i18next';
import { useFormatters } from '../../i18n/formatters';
import { useSharedSecondBeat } from '../../hooks/useSharedSecondBeat';

const EMPTY_VOICE_USERS: string[] = [];
const EMPTY_PARTICIPANTS: ReturnType<typeof useVoiceStore.getState>['participants'] = [];
const EMPTY_STRING_SET = new Set<string>();
const EMPTY_VOICE_USER_STATES: ReturnType<typeof useVoiceStore.getState>['voiceUserStates'] = new Map();
const EMPTY_PARTICIPANT_MUTES: ReturnType<typeof useVoiceStore.getState>['participantMutes'] = new Map();
const EMPTY_SOUNDBOARD_MAP: ReturnType<typeof useVoiceStore.getState>['activeSoundboardUsers'] = new Map();
const EMPTY_QUALITIES_MAP: ReturnType<typeof useVoiceStore.getState>['connectionQualities'] = new Map();

function VoiceChannelTimer({ observation }: { observation: VoiceChannelElapsed }) {
  const { t } = useTranslation('voice');
  const { formatDuration } = useFormatters();
  const now = useSharedSecondBeat();
  const elapsedSeconds = observation.elapsedSeconds
    + Math.floor(Math.max(0, now - observation.observedAt) / 1_000);
  const duration = formatDuration(elapsedSeconds);
  return (
    <span
      className="flex flex-shrink-0 items-center gap-1 text-[11px] leading-none tabular-nums text-txt-tertiary"
      title={t('channelDuration', { duration })}
      // The row is a button, and a label on a child becomes part of that
      // button's accessible name. A duration that ticks every second would
      // rewrite the name of the channel row once a second, so the timer stays
      // out of the name and keeps only its hover title.
      aria-hidden="true"
      data-testid="voice-channel-timer"
    >
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </svg>
      {duration}
    </span>
  );
}

interface VoiceChannelProps {
  channelId: string;
  channelName: string;
  topic?: string | null;
  onClick: () => void;
  locked?: boolean;
  canManage?: boolean;
  onSettingsClick?: () => void;
  headerDragProps?: {
    draggable: boolean;
    onDragStart: (e: React.DragEvent) => void;
  };
  voiceUserHandlers?: (userId: string, channelId: string) => {
    draggable: boolean;
    isBeingDragged: boolean;
    onDragStart: (e: React.DragEvent) => void;
    onDragEnd: (e: React.DragEvent) => void;
  };
  dropZone?: {
    onDragOver: (e: React.DragEvent) => void;
    onDragEnter: (e: React.DragEvent) => void;
    onDragLeave: (e: React.DragEvent) => void;
    onDrop: (e: React.DragEvent) => void;
    isDragOver: boolean;
    isValidTarget: boolean;
  };
}

/** Wrapper component for the volume slider so it can use hooks (useState). */
export const VoiceChannel = React.memo(function VoiceChannel({ channelId, channelName, topic, onClick, locked, canManage, onSettingsClick, headerDragProps, voiceUserHandlers, dropZone }: VoiceChannelProps) {
  const { t } = useTranslation(['voice', 'common']);
  const { t: tSocial } = useTranslation(['spaces', 'social', 'common']);
  const serverVoiceUsers = useVoiceStore((s) => s.voiceUsers.get(channelId)) ?? EMPTY_VOICE_USERS;
  const isActive = useVoiceStore((s) => s.currentVoiceChannelId === channelId);
  const activeGamePlayers = useActivityGameStore((s) => s.activePlayers);
  const userActivities = useActivityStore((s) => s.userActivities);
  const confirmVoiceJoin = useVoiceStore((s) => s.confirmVoiceJoin);
  const [confirmPending, setConfirmPending] = useState(false);
  const confirmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (confirmTimerRef.current) clearTimeout(confirmTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (isActive || !confirmVoiceJoin) {
      setConfirmPending(false);
    }
  }, [isActive, confirmVoiceJoin]);

  const handleRowClick = useCallback(() => {
    if (locked || isActive || !confirmVoiceJoin) {
      setConfirmPending(false);
      onClick();
      return;
    }
    if (!confirmPending) {
      setConfirmPending(true);
      if (confirmTimerRef.current) clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = setTimeout(() => {
        confirmTimerRef.current = null;
        setConfirmPending(false);
      }, 3000);
      return;
    }
    if (confirmTimerRef.current) {
      clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = null;
    }
    setConfirmPending(false);
    onClick();
  }, [locked, isActive, confirmVoiceJoin, confirmPending, onClick]);
  const hasAnyUsers = isActive || serverVoiceUsers.length > 0;
  const participants = useVoiceStore((s) => (isActive ? s.participants : EMPTY_PARTICIPANTS));
  const isSelfAfk = useVoiceStore((s) => s.isAfk);
  const isLiveKitConnected = useVoiceStore((s) => (isActive ? s.isLiveKitConnected : false));
  const channelElapsedSeconds = useVoiceStore((s) => s.voiceChannelElapsedSeconds.get(channelId) ?? null);
  const musicState = useMusicStore((s) => s.byChannel[channelId] ?? null);
  const hasActiveMusicBot = Boolean(musicState && (musicState.botConnected || musicState.currentTrack));

  // For OUR channel: LiveKit participants are the single source of truth.
  // For other channels: use server-provided voiceUsers (only available source).
  const voiceUsers = useMemo(() => {
    if (isActive && isLiveKitConnected && participants.length > 0) {
      return [...new Set(participants.map(p => p.userId))];
    }
    return serverVoiceUsers;
  }, [isActive, isLiveKitConnected, participants, serverVoiceUsers]);
  const showMusicBotRow = hasActiveMusicBot && !voiceUsers.some(
    (u) =>
      (musicState?.botParticipantId && u === musicState.botParticipantId)
      || u === `bot-music-${channelId}`
      || (u.startsWith('bot-music-') && u.endsWith(`-${channelId}`)),
  );
  const localIsDeafened = useVoiceStore((s) => (hasAnyUsers ? s.isDeafened : false));
  const localIsMuted = useVoiceStore((s) => (hasAnyUsers ? s.isMuted : false));
  const voiceUserStates = useVoiceStore((s) => (hasAnyUsers ? s.voiceUserStates : EMPTY_VOICE_USER_STATES));
  const spaceMutedUserIds = useVoiceStore((s) => (hasAnyUsers ? s.spaceMutedUserIds : EMPTY_STRING_SET));
  const spaceDeafenedUserIds = useVoiceStore((s) => (hasAnyUsers ? s.spaceDeafenedUserIds : EMPTY_STRING_SET));
  const permissionMutedUserIds = useVoiceStore((s) => (hasAnyUsers ? s.permissionMutedUserIds : EMPTY_STRING_SET));
  const participantMutes = useVoiceStore((s) => (hasAnyUsers ? s.participantMutes : EMPTY_PARTICIPANT_MUTES));
  const unwatchedCameras = useVoiceStore((s) => (hasAnyUsers ? s.unwatchedCameras : EMPTY_STRING_SET));
  const speakingUserIds = useVoiceStore((s) => (hasAnyUsers ? s.speakingUserIds : EMPTY_STRING_SET));
  const activeSoundboardUsers = useVoiceStore((s) => (hasAnyUsers ? s.activeSoundboardUsers : EMPTY_SOUNDBOARD_MAP));
  const localConnectionQuality = useVoiceStore((s) => (isActive ? s.connectionQuality : 'good'));
  const connectionQualities = useVoiceStore((s) => (isActive ? s.connectionQualities : EMPTY_QUALITIES_MAP));
  const voiceConnectionStatus = useVoiceStore((s) => (isActive ? s.voiceConnectionStatus : 'disconnected'));
  const currentUserId = useVoiceStore((s) => {
    if (!isActive) return null;
    const local = s.participants.find(p => p.isLocal);
    return local?.userId ?? null;
  });
  const members = useSpaceStore((s) => s.members);
  const channelToSpaceMap = useSpaceStore((s) => s.channelToSpaceMap);
  const selfAuthUser = useAuthStore((s) => s.user);
  // The user's row id on the channel's instance: the ids in `voiceUsers` are
  // that instance's.
  const myIdHere = useSelfIdInChannel(channelId);
  const spaceId = channelToSpaceMap.get(channelId);
  const channelOrigin = getChannelOrigin(channelId);

  const openContextMenu = useContextMenuStore((s) => s.open);
  const contextTargetKey = useContextMenuStore((s) => (s.menu !== null ? s.targetKey : null));

  const handleContextMenu = useCallback(
    (e: React.MouseEvent, userId: string) => {
      e.preventDefault();
      e.stopPropagation();

      const isSelf = userId === myIdHere;
      const stateMembers = useSpaceStore.getState().members;
      const currentSpaceId = useSpaceStore.getState().channelToSpaceMap.get(channelId);
      const origin = getChannelOrigin(channelId);
      const member = stateMembers.find((m) => m.userId === userId && (!currentSpaceId || m.spaceId === currentSpaceId))
        ?? stateMembers.find((m) => m.userId === userId);
      const participant = useVoiceStore.getState().participants.find((p) => p.userId === userId);
      const profileUser = member?.user
        ?? participant?.cachedUser
        ?? (isSelf && origin === '' ? useAuthStore.getState().user : null);
      const anchor = e.currentTarget.getBoundingClientRect();

      // Build profile + moderation items (self gets view-profile + space mute/deafen/move when permitted)
      const items: ContextMenuItem[] = buildVoiceModMenuItems(userId, channelId, {
        isSelf,
        onViewProfile: profileUser
          ? () => {
              useUIStore.getState().openUserProfile(
                profileUser,
                origin,
                anchor,
                'right',
                currentSpaceId ? { spaceId: currentSpaceId, userId } : undefined,
              );
            }
          : undefined,
      });

      if (!isSelf && profileUser && !profileUser.isDeleted) {
        const socialItems = friendshipMenuItems(profileUser, origin, tSocial);
        if (socialItems.length > 0) {
          if (items.length > 0) {
            items.push({ key: 'social-sep', type: 'separator' });
          }
          items.push(...socialItems);
        }
      }

      if (!isSelf) {
        if (items.length > 0) {
          items.push({ key: 'mod-end-sep', type: 'separator' });
        }

        // Mute User checkbox
        items.push({
          key: 'mute-user',
          type: 'checkbox',
          label: t('voice:participantMenu.muteUser'),
          subscribe: useVoiceStore.subscribe,
          getChecked: () => useVoiceStore.getState().participantMutes.get(userId) ?? false,
          onChange: (checked) => useVoiceStore.getState().setParticipantMute(userId, checked),
        });

        // Mute Soundboard checkbox (per-user)
        items.push({
          key: 'mute-soundboard-user',
          type: 'checkbox',
          label: t('voice:soundboard.muteUser'),
          subscribe: useVoiceStore.subscribe,
          getChecked: () => useVoiceStore.getState().soundboardMutedUserIds.has(userId),
          onChange: (checked) => useVoiceStore.getState().setUserSoundboardMuted(userId, checked),
        });

        items.push({ key: 'vol-sep', type: 'separator' });

        // Volume slider
        items.push({
          key: 'volume',
          type: 'custom',
          render: () => React.createElement(VolumeSliderItem, { userId }),
        });

        items.push({ key: 'report-sep', type: 'separator' });
        items.push({
          key: 'report-user',
          type: 'action',
          label: t('common:reports.reportUser'),
          danger: true,
          icon: React.createElement(
            'svg',
            { width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, className: 'flex-shrink-0' },
            React.createElement('path', { strokeLinecap: 'round', strokeLinejoin: 'round', d: 'M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1zM4 22v-7' }),
          ),
          onClick: () => {
            const label = member?.nickname || member?.user.displayName || member?.user.username || userId;
            openReportModal({
              targetType: 'user',
              targetUserId: userId,
              targetUserLabel: label,
              channelId,
            });
          },
        });
      }

      if (items.length === 0) return;
      openContextMenu({ x: e.clientX, y: e.clientY }, items, `voice-channel-user:${channelId}:${userId}`);
    },
    [myIdHere, channelId, openContextMenu, t, tSocial],
  );

  return (
    <div
      onDragOver={dropZone?.onDragOver}
      onDragEnter={dropZone?.onDragEnter}
      onDragLeave={dropZone?.onDragLeave}
      onDrop={dropZone?.onDrop}
      className={dropZone?.isDragOver && dropZone?.isValidTarget ? 'rounded-[8px] ring-1 ring-accent-mint/40' : ''}
    >
      <button
        draggable={headerDragProps?.draggable}
        onDragStart={headerDragProps?.onDragStart}
        onClick={handleRowClick}
        className={`relative w-full flex items-center gap-1.5 px-[10px] h-8 rounded-[6px] group transition-colors ${
          locked
            ? 'text-txt-tertiary/50 cursor-not-allowed'
            : confirmPending
              ? 'bg-accent-primary/20 text-txt-primary ring-1 ring-accent-primary/50'
              : isActive
                ? 'bg-surface-elevated text-txt-primary'
                : 'text-txt-tertiary hover:text-txt-secondary hover:bg-interactive-hover'
        }`}
        title={locked ? t('connectLocked') : confirmPending ? t('confirmJoinHint') : undefined}
      >
        {isActive && !locked && (
          <div
            className="absolute -left-[2px] top-1/2 -translate-y-1/2 w-[3px] bg-white rounded-r-full"
            style={{ height: '55%', opacity: 0.7 }}
          />
        )}
        {locked ? (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" className="flex-shrink-0 text-[#6e6e7a]/50">
            <path d="M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2zm-6 9c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zm3.1-9H8.9V6c0-1.71 1.39-3.1 3.1-3.1 1.71 0 3.1 1.39 3.1 3.1v2z" />
          </svg>
        ) : (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" className="flex-shrink-0 text-[#6e6e7a]">
            <path d="M11 5L6 9H2V15H6L11 19V5ZM15.54 8.46C16.48 9.4 17 10.67 17 12S16.48 14.6 15.54 15.54L14.12 14.12C14.69 13.55 15 12.79 15 12S14.69 10.45 14.12 9.88L15.54 8.46ZM19.07 4.93C20.91 6.77 22 9.28 22 12C22 14.72 20.91 17.23 19.07 19.07L17.66 17.66C19.11 16.21 20 14.21 20 12C20 9.79 19.11 7.79 17.66 6.34L19.07 4.93Z" />
          </svg>
        )}
        <span className="truncate text-[15px] font-medium flex-1 text-left">
          {confirmPending ? t('confirmJoinLabel', { channel: channelName }) : channelName}
        </span>
        <span className="relative flex flex-shrink-0 items-center gap-1.5">
          {canManage && (
            <svg
              data-testid="voice-channel-settings"
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="currentColor"
              aria-hidden="true"
              className="pointer-events-none absolute right-full mr-1 opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 text-txt-tertiary hover:text-txt-primary transition-opacity"
              onClick={(e) => {
                e.stopPropagation();
                onSettingsClick?.();
              }}
            >
              <path d="M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58c.18-.14.23-.41.12-.61l-1.92-3.32c-.12-.22-.37-.29-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54c-.04-.24-.24-.41-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.07.62-.07.94s.02.64.07.94l-2.03 1.58c-.18.14-.23.41-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z" />
            </svg>
          )}
          {voiceUsers.length > 0 && channelElapsedSeconds !== null && (
            <VoiceChannelTimer observation={channelElapsedSeconds} />
          )}
        </span>
      </button>

      {/* Optional voice call status message below the channel title */}
      {topic && (
        <div
          className="pl-[34px] pr-2 pb-1 text-[11px] leading-tight text-txt-tertiary truncate"
          title={topic}
        >
          {topic}
        </div>
      )}

      {/* Connected users & active music bot sub-row */}
      {(voiceUsers.length > 0 || showMusicBotRow) && (
        <div className="ml-9 mt-0.5 space-y-0.5">
          {showMusicBotRow && (
            <div
              data-testid="voice-channel-music-badge"
              className="flex items-center gap-2 px-[10px] py-1 rounded-[6px] text-[12px] text-txt-secondary min-w-0"
              title={
                musicState?.currentTrack
                  ? t('voice:music.channelActivePlayingTitle', {
                      botName: musicState.botName || t('voice:music.title'),
                      track: musicState.currentTrack.title,
                    })
                  : t('voice:music.channelActiveIdleTitle', {
                      botName: musicState?.botName || t('voice:music.title'),
                    })
              }
            >
              <span
                className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 ${
                  musicState?.currentTrack && musicState.status === 'playing'
                    ? 'bg-accent-mint/15 text-accent-mint'
                    : 'bg-white/[0.08] text-txt-secondary'
                }`}
              >
                <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z" />
                </svg>
              </span>
              <span className="min-w-0 flex-1 truncate">
                <span className="font-medium text-txt-secondary">
                  {musicState?.botName || t('voice:music.channelBotShort')}
                </span>
                {musicState?.currentTrack?.title && (
                  <span className="text-txt-tertiary text-[11px]">
                    {' · '}{musicState.currentTrack.title}
                  </span>
                )}
              </span>
              {musicState?.currentTrack && musicState.status === 'playing' && (
                <span
                  aria-hidden="true"
                  className="w-1.5 h-1.5 rounded-full bg-accent-mint animate-pulse shrink-0"
                />
              )}
            </div>
          )}
          {voiceUsers.map((userId) => {
            const member = members.find(m => m.userId === userId && (!spaceId || m.spaceId === spaceId))
              ?? members.find(m => m.userId === userId);
            const userParticipants = participants.filter(p => p.userId === userId);
            const participant = userParticipants[0];
            const sharerParticipant = userParticipants.find(p => p.isScreenSharing) ?? participant;
            const displayName = member?.nickname || member?.user.displayName || member?.user.username || participant?.username || userId;
            const avatar = member?.user.avatar ?? null;
            const avatarColor = member?.user.avatarColor;
            const wsStatus = voiceUserStates.get(userId);
            const hasMultiDevices = Boolean(wsStatus?.devices && wsStatus.devices.length > 1) || userParticipants.length > 1;
            const isParticipantDeafened = hasMultiDevices
              ? (wsStatus?.devices && wsStatus.devices.length > 1
                  ? Boolean(wsStatus.isDeafened)
                  : userParticipants.every((p) => p.isDeafened))
              : userId === currentUserId
                ? localIsDeafened
                : (participant?.isDeafened ?? wsStatus?.isDeafened ?? false);
            const isMuted = hasMultiDevices
              ? (wsStatus?.devices && wsStatus.devices.length > 1
                  ? Boolean(wsStatus.isMuted)
                  : userParticipants.every((p) => p.isMuted))
              : userId === currentUserId
                ? localIsMuted
                : (participant?.isMuted ?? wsStatus?.isMuted ?? false);
            const hasCamera = userParticipants.some((p) => p.isCameraOn) || Boolean(wsStatus?.isCameraOn);
            const isScreenSharing = userParticipants.some((p) => p.isScreenSharing) || Boolean(wsStatus?.isScreenSharing);
            const isSpaceMuted = spaceMutedUserIds.has(`${spaceId}:${userId}`);
            const isSpaceDeafened = spaceDeafenedUserIds.has(`${spaceId}:${userId}`);
            const isPermissionMuted = permissionMutedUserIds.has(`${spaceId}:${userId}`);
            const participantConnectionQuality = participant?.isLocal
              ? localConnectionQuality
              : participant
                ? connectionQualities.get(participant.identity) ?? 'unknown'
                : 'unknown';
            const connectionWarning = isActive && participant
              ? voiceConnectionStatus === 'reconnecting' && participant.isLocal
                ? t('voiceDiagnostics.reconnecting')
                : participantConnectionQuality === 'poor' || participantConnectionQuality === 'lost'
                  ? participant.isLocal
                    ? t('voiceDiagnostics.selfNetwork')
                    : t('voiceDiagnostics.participantNetwork', { name: displayName })
                  : null
              : null;

            const userDrag = voiceUserHandlers?.(userId, channelId);
            const isDraggable = Boolean(userDrag?.draggable);
            const isBeingDragged = userDrag?.isBeingDragged ?? false;
            const profileUser = member?.user
              ?? participant?.cachedUser
              ?? (userId === myIdHere && channelOrigin === '' ? selfAuthUser : null);
            const rowTargetKey = `voice-channel-user:${channelId}:${userId}`;
            const isContextHighlighted = contextTargetKey === rowTargetKey;

            const callGame = isActive && userParticipants.length > 0 ? activeGamePlayers[userId] : undefined;
            const presenceActs = profileUser
              ? activitiesFor(userActivities, profileUser, channelOrigin)
              : [];
            const playingPresence = presenceActs.find((a) => a.type === 'playing');
            // Only show the mini-game controller icon for an actual active call game
            // (not stale presence or unrelated desktop apps when not in a mini-game)
            const activeGame = callGame
              ? { name: t(`voice:activities.games.${callGame.gameId}.name`) }
              : playingPresence && playingPresence.details === t('voice:activities.title')
                ? { name: playingPresence.name }
                : null;

            return (
              <div
                key={userId}
                className={`px-[10px] py-1 rounded-[6px] transition-colors ${
                  isContextHighlighted
                    ? 'bg-interactive-hover ring-1 ring-accent-primary/40'
                    : 'hover:bg-interactive-hover'
                } ${
                  isDraggable ? 'cursor-grab active:cursor-grabbing' : ''
                } ${isBeingDragged ? 'opacity-50' : ''}`}
                draggable={isDraggable}
                onDragStart={isDraggable ? userDrag!.onDragStart : undefined}
                onDragEnd={isDraggable ? userDrag!.onDragEnd : undefined}
                onContextMenu={(e) => handleContextMenu(e, userId)}
              >
                <VoiceUserRow
                  userId={member?.user.homeUserId ?? userId}
                  displayName={displayName}
                  avatar={avatar}
                  avatarColor={avatarColor ?? undefined}
                  isMuted={isMuted}
                  isDeafened={isParticipantDeafened}
                  isAfk={userId === myIdHere ? isSelfAfk : Boolean(isParticipantDeafened && profileUser?.status === 'idle')}
                  isCameraOn={hasCamera}
                  isUnwatchedCamera={userId !== myIdHere && unwatchedCameras.has(userId)}
                  isScreenSharing={isScreenSharing}
                  isServerMuted={isSpaceMuted}
                  isServerDeafened={isSpaceDeafened}
                  isPermissionMuted={isPermissionMuted}
                  isLocallyMuted={userId !== myIdHere && (participantMutes.get(userId) ?? false)}
                  isSpeaking={speakingUserIds.has(userId)}
                  activeSoundboard={activeSoundboardUsers.get(userId) ?? null}
                  activeGame={activeGame}
                  devices={wsStatus?.devices}
                  micDeviceTag={wsStatus?.micDeviceTag}
                  connectionWarning={connectionWarning}
                  onWatchStream={
                    isScreenSharing && (userId !== myIdHere || Boolean(sharerParticipant && !sharerParticipant.isLocal))
                      ? () => {
                          onClick();
                          useVoiceStore.getState().watchStream(userId);
                          if (sharerParticipant) {
                            setStreamSubscription(getActiveRoom(), sharerParticipant.identity, true);
                            useVoiceStore.getState().setFocusedParticipant(`${sharerParticipant.identity}:stream`);
                          }
                        }
                      : undefined
                  }
                  onNameClick={profileUser ? (e) => {
                    useContextMenuStore.getState().close();
                    useUIStore.getState().openUserProfile(
                      profileUser,
                      channelOrigin,
                      e.currentTarget.getBoundingClientRect(),
                      'right',
                      spaceId ? { spaceId, userId } : undefined,
                    );
                  } : undefined}
                />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
});
