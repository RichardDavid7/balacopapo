import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { MusicControlAction, MusicTrack, MusicVoteAction } from '@backspace/shared';
import { useMusicStore } from '../../stores/musicStore';
import { useAuthStore } from '../../stores/authStore';
import { useVoiceStore } from '../../stores/voiceStore';
import { getApiForOrigin, getChannelOrigin, useSpaceStore } from '../../stores/spaceStore';
import { useUIStore } from '../../stores/uiStore';
import { hasPermissionBit, PermissionBits } from '../../utils/permissions';
import { useUnityVolumeSnap } from '../../utils/volumeSnap';

const VOTE_SKIP_PCT_OPTIONS = [25, 50, 60, 75, 100] as const;

function formatDuration(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const rem = safe % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

interface MusicMiniPlayerProps {
  channelId: string;
  /** When true (e.g. inside the voice header popover), renders expanded immediately without a collapse header toggle. */
  alwaysExpanded?: boolean;
}

export function MusicMiniPlayer({ channelId, alwaysExpanded = false }: MusicMiniPlayerProps) {
  const { t } = useTranslation(['voice', 'common']);
  const state = useMusicStore((s) => s.byChannel[channelId] ?? null);
  const setChannelState = useMusicStore((s) => s.setChannelState);
  const myUserId = useAuthStore((s) => s.user?.id ?? null);
  const isInstanceAdmin = Boolean(useAuthStore((s) => s.user?.isAdmin));
  const addToast = useUIStore((s) => s.addToast);
  const channelPerms = useSpaceStore((s) => s.channelPermissions.get(channelId));
  const spaceId = useSpaceStore((s) => s.channelToSpaceMap.get(channelId));
  const spacePerms = useSpaceStore((s) => (spaceId ? s.spacePermissions.get(spaceId) : undefined));
  const space = useSpaceStore((s) => (spaceId ? s.spaces.find((sp) => sp.id === spaceId) : undefined));
  const isSpaceOwner = Boolean(myUserId && space?.ownerId === myUserId);
  const canManageMusic =
    isInstanceAdmin
    || isSpaceOwner
    || hasPermissionBit(channelPerms, PermissionBits.ADMINISTRATOR)
    || hasPermissionBit(channelPerms, PermissionBits.MANAGE_MUSIC)
    || hasPermissionBit(spacePerms, PermissionBits.MANAGE_SPACE);

  const botUserId = useVoiceStore((s) => {
    const list = s.participants ?? [];
    const byStateId = state?.botParticipantId
      ? list.find((p) => p.userId === state.botParticipantId)
      : undefined;
    if (byStateId) return byStateId.userId;

    const byLegacyId = list.find((p) => p.userId === `bot-music-${channelId}`);
    if (byLegacyId) return byLegacyId.userId;

    const byChannelSuffix = list.find(
      (p) => p.userId.startsWith('bot-music-') && p.userId.endsWith(`-${channelId}`),
    );
    if (byChannelSuffix) return byChannelSuffix.userId;

    return state?.botParticipantId ?? `bot-music-${channelId}`;
  });
  const localBotVolume = useVoiceStore((s) => s.participantVolumes.get(botUserId) ?? 100);
  const localBotMuted = useVoiceStore((s) => s.participantMutes.get(botUserId) ?? false);
  const setParticipantVolume = useVoiceStore((s) => s.setParticipantVolume);
  const setParticipantMute = useVoiceStore((s) => s.setParticipantMute);
  const localVolumeSnap = useUnityVolumeSnap();

  const [expanded, setExpanded] = useState(alwaysExpanded);
  const [urlInput, setUrlInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [dragTrackId, setDragTrackId] = useState<string | null>(null);
  const [activeListTab, setActiveListTab] = useState<'queue' | 'history'>('queue');

  const origin = getChannelOrigin(channelId);
  const client = getApiForOrigin(origin);

  useEffect(() => {
    let cancelled = false;
    client.music?.getState?.(channelId)
      ?.then((s) => { if (!cancelled && s) setChannelState(s); })
      ?.catch(() => { /* Older server without music API */ });
    return () => { cancelled = true; };
  }, [channelId, client, setChannelState]);

  const isExpanded = alwaysExpanded || expanded;
  const currentTrack = state?.currentTrack ?? null;
  const listenerCount = Math.max(1, state?.listenerCount ?? 1);
  const thresholdPct = state?.voteSkipThresholdPct ?? 50;
  const requiredVotes = Math.max(1, Math.ceil((listenerCount * thresholdPct) / 100));
  const skipVotes = state?.skipVotes ?? [];
  const pauseVotes = state?.pauseVotes ?? [];
  const stopVotes = state?.stopVotes ?? [];
  const hasVotedSkip = Boolean(myUserId && skipVotes.includes(myUserId));
  const hasVotedPause = Boolean(myUserId && pauseVotes.includes(myUserId));
  const hasVotedStop = Boolean(myUserId && stopVotes.includes(myUserId));
  const loopMode = state?.loopMode ?? 'off';
  const history = state?.history ?? [];
  const totalQueueDurationSec = (state?.queue ?? []).reduce(
    (sum, track) => sum + (typeof track.durationSec === 'number' && track.durationSec > 0 ? track.durationSec : 0),
    0,
  );

  const submitEnqueue = async (playNext = false) => {
    const trimmed = urlInput.trim();
    if (!trimmed) return;
    setBusy(true);
    try {
      const payload = playNext ? { url: trimmed, playNext: true } : { url: trimmed };
      const updated = await client.music.enqueue(channelId, payload);
      setChannelState(updated);
      setUrlInput('');
    } catch {
      addToast(t('voice:music.actionFailed'), 'warning');
    } finally {
      setBusy(false);
    }
  };

  const handleEnqueue = (e: React.FormEvent) => {
    e.preventDefault();
    void submitEnqueue(false);
  };

  const handleVote = async (action: MusicVoteAction, trackId?: string) => {
    setBusy(true);
    try {
      const res = trackId !== undefined
        ? await client.music.vote(channelId, action, trackId)
        : await client.music.vote(channelId, action);
      setChannelState(res.state);
    } catch {
      addToast(t('voice:music.actionFailed'), 'warning');
    } finally {
      setBusy(false);
    }
  };

  const handleControl = async (
    action: MusicControlAction,
    value?: number | string,
  ) => {
    if (!canManageMusic) return;
    setBusy(true);
    try {
      const updated = await client.music.control(channelId, { action, value });
      setChannelState(updated);
    } catch {
      addToast(t('voice:music.actionFailed'), 'warning');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveTrack = async (trackId: string, requestedByUserId: string) => {
    const canRemove = canManageMusic || (myUserId !== null && requestedByUserId === myUserId);
    if (!canRemove) return;
    setBusy(true);
    try {
      const updated = await client.music.control(channelId, { action: 'queue_remove', value: trackId });
      setChannelState(updated);
    } catch {
      addToast(t('voice:music.actionFailed'), 'warning');
    } finally {
      setBusy(false);
    }
  };

  const handleThresholdChange = async (pct: number) => {
    if (!canManageMusic) return;
    setBusy(true);
    try {
      const updated = await client.music.updateSettings(channelId, { voteSkipThresholdPct: pct });
      setChannelState(updated);
    } catch {
      addToast(t('voice:music.actionFailed'), 'warning');
    } finally {
      setBusy(false);
    }
  };

  const cycleLoopMode = () => {
    if (!canManageMusic) return;
    const next = loopMode === 'off' ? 'queue' : loopMode === 'queue' ? 'track' : 'off';
    void handleControl('loop', next);
  };

  const handleMoveTrack = (trackId: string, toIndex: number) => {
    if (!canManageMusic || !state || toIndex < 0 || toIndex >= state.queue.length) return;
    void handleControl('queue_move', `${trackId}:${toIndex}`);
  };

  const handleRequeueFromHistory = async (track: MusicTrack, playNext = false) => {
    if (playNext && !canManageMusic) return;
    const rawUrl = (track.url ?? '').trim();
    const target = /^https?:\/\//i.test(rawUrl)
      ? rawUrl
      : rawUrl.startsWith('ytsearch1:')
        ? rawUrl.slice('ytsearch1:'.length).trim()
        : (track.artist ? `${track.artist} - ${track.title}` : track.title).trim();
    if (!target) return;
    setBusy(true);
    try {
      const payload = playNext
        ? { url: target, title: track.title, playNext: true }
        : { url: target, title: track.title };
      const updated = await client.music.enqueue(channelId, payload);
      setChannelState(updated);
    } catch {
      addToast(t('voice:music.actionFailed'), 'warning');
    } finally {
      setBusy(false);
    }
  };

  const headerInfo = (
    <>
      <span
        className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
          currentTrack && state?.status === 'playing'
            ? 'bg-accent-mint/15 text-accent-mint'
            : 'bg-white/[0.06] text-txt-tertiary group-hover:text-txt-primary'
        }`}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z" />
        </svg>
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-xs font-semibold text-txt-primary truncate">
          {currentTrack
            ? currentTrack.title
            : (state?.botConnected && state.botName ? state.botName : t('voice:music.title'))}
        </div>
        <div className="text-[10px] text-txt-tertiary truncate">
          {currentTrack
            ? (
              <>
                <span>{currentTrack.artist || currentTrack.requestedByName}</span>
                {state?.botConnected && state.botName && (
                  <span> · {state.botName}</span>
                )}
              </>
            )
            : (state?.botConnected ? t('voice:music.idleReady') : t('voice:music.botOfflineShort'))}
        </div>
      </div>
    </>
  );

  return (
    <div className={alwaysExpanded ? 'p-3 space-y-3' : 'px-2.5 pt-2 pb-1.5 border-b border-white/[0.06]'}>
      {/* Header / Now Playing bar */}
      <div className="flex items-center justify-between gap-2">
        {alwaysExpanded ? (
          <div className="flex items-center gap-2 min-w-0 flex-1">{headerInfo}</div>
        ) : (
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="flex items-center gap-2 min-w-0 flex-1 text-left group"
            aria-expanded={isExpanded}
            title={t('voice:music.togglePanel')}
          >
            {headerInfo}
          </button>
        )}

        {/* Collapsed quick controls: normal vote controls for everyone + compact bypass skip for managers */}
        {!isExpanded && currentTrack && (
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleVote('pause')}
              title={t('voice:music.votePauseTitle', { votes: pauseVotes.length, required: requiredVotes, pct: thresholdPct })}
              aria-label={t('voice:music.votePauseTitle', { votes: pauseVotes.length, required: requiredVotes, pct: thresholdPct })}
              className={`w-7 h-7 rounded-md flex items-center justify-center transition-colors disabled:opacity-40 ${
                hasVotedPause
                  ? 'bg-accent-primary/20 text-accent-primary'
                  : 'bg-white/[0.07] hover:bg-white/[0.14] text-txt-primary'
              }`}
            >
              {state?.status === 'playing' ? (
                <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" />
                </svg>
              ) : (
                <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M8 5v14l11-7z" />
                </svg>
              )}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleVote('skip')}
              title={t('voice:music.voteSkipTitle', { votes: skipVotes.length, required: requiredVotes, pct: thresholdPct })}
              aria-label={t('voice:music.voteSkipTitle', { votes: skipVotes.length, required: requiredVotes, pct: thresholdPct })}
              className={`h-7 px-1.5 rounded-md flex items-center justify-center gap-1 text-[10px] font-semibold tabular-nums transition-colors disabled:opacity-40 ${
                hasVotedSkip
                  ? 'bg-accent-amber/20 text-accent-amber'
                  : 'bg-white/[0.07] hover:bg-white/[0.14] text-txt-primary'
              }`}
            >
              <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z" />
              </svg>
              <span>{skipVotes.length}/{requiredVotes}</span>
            </button>
            {canManageMusic && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleControl('skip')}
                title={t('voice:music.skipNow')}
                aria-label={t('voice:music.skipNow')}
                className="w-7 h-7 rounded-md bg-accent-amber/15 hover:bg-accent-amber/25 text-accent-amber flex items-center justify-center transition-colors disabled:opacity-40"
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M4 18l8.5-6L4 6v12zm9-12v12l8.5-6L13 6z" />
                </svg>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Controls, Voting, Local Audio, Bypass, Queue & Settings */}
      {isExpanded && (
        <div className={`${alwaysExpanded ? '' : 'mt-2 pt-2 border-t border-white/[0.06]'} space-y-2.5 text-xs`}>
          {!state?.botConnected && (
            <div className="text-[11px] text-txt-tertiary bg-white/[0.04] rounded-lg px-2.5 py-1.5 leading-snug">
              {t('voice:music.botOfflineHint')}
            </div>
          )}

          {/* Now-playing metadata */}
          {currentTrack && (
            <div className="flex items-center justify-between gap-2 text-[10px] text-txt-tertiary px-0.5">
              <span className="truncate">
                {t('voice:music.requestedBy', { name: currentTrack.requestedByName })}
              </span>
              {typeof currentTrack.durationSec === 'number' && currentTrack.durationSec > 0 && (
                <span className="tabular-nums shrink-0 text-txt-secondary">
                  {formatDuration(currentTrack.durationSec)}
                </span>
              )}
            </div>
          )}

          {/* Add track by song name or URL */}
          <form onSubmit={handleEnqueue} className="flex items-center gap-1.5">
            <input
              type="text"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder={t('voice:music.addPlaceholder')}
              className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-surface-base border border-border-soft text-[11px] text-txt-primary placeholder:text-txt-tertiary focus:outline-none focus:border-accent-primary"
            />
            {canManageMusic && currentTrack && (
              <button
                type="button"
                disabled={busy || !urlInput.trim()}
                onClick={() => void submitEnqueue(true)}
                title={t('voice:music.addNext')}
                className="px-2 py-1.5 rounded-lg bg-accent-amber/15 hover:bg-accent-amber/25 text-accent-amber text-[11px] font-semibold transition-colors disabled:opacity-40 shrink-0"
              >
                {t('voice:music.addNext')}
              </button>
            )}
            <button
              type="submit"
              disabled={busy || !urlInput.trim()}
              className="px-2.5 py-1.5 rounded-lg bg-accent-primary hover:bg-accent-primary-hover text-white text-[11px] font-semibold transition-colors disabled:opacity-40 shrink-0"
            >
              {t('voice:music.add')}
            </button>
          </form>

          {/* Normal Controls (Voting) — ALWAYS visible to everyone, including admins/managers */}
          {currentTrack && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[10px] text-txt-tertiary uppercase font-semibold">
                <span>{t('voice:music.normalControlsHeading')}</span>
                <span className="tabular-nums font-medium normal-case text-txt-secondary">
                  {thresholdPct}% ({requiredVotes}/{listenerCount})
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleVote('pause')}
                  title={t('voice:music.votePauseTitle', { votes: pauseVotes.length, required: requiredVotes, pct: thresholdPct })}
                  className={`py-1.5 px-1.5 rounded-lg text-[10px] font-semibold tabular-nums flex items-center justify-center gap-1 transition-colors disabled:opacity-40 ${
                    hasVotedPause
                      ? 'bg-accent-primary/20 text-accent-primary'
                      : 'bg-white/[0.06] hover:bg-white/[0.12] text-txt-secondary hover:text-txt-primary'
                  }`}
                >
                  <span>{state?.status === 'playing' ? t('voice:music.pause') : t('voice:music.play')}</span>
                  <span className="opacity-75">{pauseVotes.length}/{requiredVotes}</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleVote('skip')}
                  title={t('voice:music.voteSkipTitle', { votes: skipVotes.length, required: requiredVotes, pct: thresholdPct })}
                  className={`py-1.5 px-1.5 rounded-lg text-[10px] font-semibold tabular-nums flex items-center justify-center gap-1 transition-colors disabled:opacity-40 ${
                    hasVotedSkip
                      ? 'bg-accent-amber/20 text-accent-amber'
                      : 'bg-white/[0.06] hover:bg-white/[0.12] text-txt-secondary hover:text-txt-primary'
                  }`}
                >
                  <span>{t('voice:music.voteSkipShort')}</span>
                  <span className="opacity-75">{skipVotes.length}/{requiredVotes}</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleVote('stop')}
                  title={t('voice:music.voteStopTitle', { votes: stopVotes.length, required: requiredVotes, pct: thresholdPct })}
                  className={`py-1.5 px-1.5 rounded-lg text-[10px] font-semibold tabular-nums flex items-center justify-center gap-1 transition-colors disabled:opacity-40 ${
                    hasVotedStop
                      ? 'bg-accent-rose/20 text-accent-rose'
                      : 'bg-white/[0.06] hover:bg-white/[0.12] text-txt-secondary hover:text-txt-primary'
                  }`}
                >
                  <span>{t('voice:music.stop')}</span>
                  <span className="opacity-75">{stopVotes.length}/{requiredVotes}</span>
                </button>
              </div>
            </div>
          )}

          {/* Personal local volume / mute for the bot participant — available to every listener */}
          {(state?.botConnected || currentTrack) && (
            <div className="flex items-center gap-2 bg-white/[0.03] rounded-lg px-2 py-1.5">
              <button
                type="button"
                onClick={() => setParticipantMute(botUserId, !localBotMuted)}
                title={localBotMuted ? t('voice:music.unmuteLocal') : t('voice:music.muteLocal')}
                aria-label={localBotMuted ? t('voice:music.unmuteLocal') : t('voice:music.muteLocal')}
                className={`w-6 h-6 rounded flex items-center justify-center shrink-0 transition-colors ${
                  localBotMuted
                    ? 'bg-accent-rose/15 text-accent-rose hover:bg-accent-rose/25'
                    : 'bg-white/[0.06] text-txt-secondary hover:text-txt-primary hover:bg-white/[0.12]'
                }`}
              >
                {localBotMuted ? (
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M11 5L6 9H2v6h4l5 4V5zM23 9l-6 6M17 9l6 6" />
                  </svg>
                ) : (
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M11 5L6 9H2v6h4l5 4V5zM15.54 8.46a5 5 0 010 7.07M19.07 4.93a10 10 0 010 14.14" />
                  </svg>
                )}
              </button>
              <span className="text-[10px] text-txt-tertiary shrink-0">{t('voice:music.myLocalVolume')}</span>
              <div className="relative flex-1 flex items-center min-w-0">
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[2px] h-2.5 rounded-full bg-white/25"
                />
                <input
                  type="range"
                  min={0}
                  max={200}
                  aria-label={t('voice:music.myLocalVolume')}
                  value={localBotMuted ? 0 : localBotVolume}
                  onKeyDown={localVolumeSnap.onKeyDown}
                  onPointerDown={localVolumeSnap.onPointerDown}
                  onDoubleClick={() => {
                    if (localBotMuted) setParticipantMute(botUserId, false);
                    setParticipantVolume(botUserId, 100);
                  }}
                  onChange={(e) => {
                    const v = localVolumeSnap.snapChange(Number(e.target.value));
                    if (localBotMuted && v > 0) setParticipantMute(botUserId, false);
                    setParticipantVolume(botUserId, v);
                  }}
                  className="relative w-full h-1 accent-accent-mint"
                />
              </div>
              <span
                onDoubleClick={() => {
                  if (localBotMuted) setParticipantMute(botUserId, false);
                  setParticipantVolume(botUserId, 100);
                }}
                className="text-[10px] text-txt-secondary tabular-nums w-8 text-right shrink-0 cursor-pointer select-none"
              >
                {localBotMuted ? '0%' : `${localBotVolume}%`}
              </span>
            </div>
          )}

          {/* Direct Control (Bypass) — shown IN ADDITION for admins / owners / MANAGE_MUSIC */}
          {canManageMusic && (
            <div className="rounded-lg border border-accent-amber/20 bg-accent-amber/[0.04] p-2 space-y-2">
              <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wide text-accent-amber">
                <span>{t('voice:music.bypassHeading')}</span>
              </div>

              {currentTrack && (
                <>
                  <div className="grid grid-cols-4 gap-1">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleControl(state?.status === 'playing' ? 'pause' : 'resume')}
                      title={state?.status === 'playing' ? t('voice:music.pauseNow') : t('voice:music.playNow')}
                      className="py-1.5 px-1 rounded-md bg-white/[0.07] hover:bg-white/[0.14] text-txt-primary text-[10px] font-semibold truncate transition-colors disabled:opacity-40"
                    >
                      {state?.status === 'playing' ? t('voice:music.pauseNow') : t('voice:music.playNow')}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleControl('skip')}
                      title={t('voice:music.skipNow')}
                      className="py-1.5 px-1 rounded-md bg-white/[0.07] hover:bg-white/[0.14] text-txt-primary text-[10px] font-semibold truncate transition-colors disabled:opacity-40"
                    >
                      {t('voice:music.skipNow')}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={cycleLoopMode}
                      title={t(`voice:music.loop_${loopMode}`)}
                      aria-label={t(`voice:music.loop_${loopMode}`)}
                      className={`py-1.5 px-1 rounded-md text-[10px] font-semibold transition-colors disabled:opacity-40 ${
                        loopMode !== 'off'
                          ? 'bg-accent-primary/20 text-accent-primary'
                          : 'bg-white/[0.07] hover:bg-white/[0.14] text-txt-secondary hover:text-txt-primary'
                      }`}
                    >
                      {loopMode === 'track' ? '1↻' : loopMode === 'queue' ? '↻' : '↻'}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleControl('stop')}
                      title={t('voice:music.stopNow')}
                      className="py-1.5 px-1 rounded-md bg-accent-rose/15 hover:bg-accent-rose/25 text-accent-rose text-[10px] font-semibold truncate transition-colors disabled:opacity-40"
                    >
                      {t('voice:music.stopNow')}
                    </button>
                  </div>

                  <div className="flex items-center gap-2 bg-white/[0.03] rounded-md px-2 py-1">
                    <span className="text-[10px] text-txt-tertiary shrink-0">{t('voice:music.botGlobalVolume')}</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      aria-label={t('voice:music.botGlobalVolume')}
                      value={state?.volume ?? 80}
                      onChange={(e) => void handleControl('volume', Number(e.target.value))}
                      className="flex-1 h-1 accent-accent-primary"
                    />
                    <span className="text-[10px] text-txt-secondary tabular-nums w-7 text-right shrink-0">
                      {state?.volume ?? 80}%
                    </span>
                  </div>
                </>
              )}

              {/* Vote threshold % configuration */}
              <div className="space-y-1 pt-1 border-t border-white/[0.06]">
                <div className="flex items-center justify-between text-[10px] text-txt-tertiary">
                  <span>{t('voice:music.voteSkipThreshold')}</span>
                  <span className="tabular-nums font-medium text-txt-secondary">
                    {thresholdPct}% ({requiredVotes}/{listenerCount})
                  </span>
                </div>
                <div className="grid grid-cols-5 gap-1">
                  {VOTE_SKIP_PCT_OPTIONS.map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      disabled={busy}
                      onClick={() => void handleThresholdChange(pct)}
                      className={`py-1 rounded text-[10px] font-semibold tabular-nums transition-colors ${
                        thresholdPct === pct
                          ? 'bg-accent-primary text-white'
                          : 'bg-surface-base text-txt-secondary hover:text-txt-primary'
                      }`}
                    >
                      {pct}%
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Queue & Recently Played History */}
          {state && (state.queue.length > 0 || history.length > 0 || Boolean(currentTrack)) && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-[10px]">
                <div className="flex items-center gap-1 min-w-0">
                  <button
                    type="button"
                    data-testid="music-queue-tab"
                    onClick={() => setActiveListTab('queue')}
                    className={`px-2 py-0.5 rounded-md font-semibold uppercase transition-colors ${
                      activeListTab === 'queue'
                        ? 'bg-white/[0.12] text-txt-primary'
                        : 'text-txt-tertiary hover:text-txt-secondary hover:bg-white/[0.05]'
                    }`}
                  >
                    {t('voice:music.queueTab', { total: state.queue.length })}
                    {activeListTab === 'queue' && totalQueueDurationSec > 0 && (
                      <span className="tabular-nums font-medium normal-case text-txt-secondary ml-1">
                        · {formatDuration(totalQueueDurationSec)}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    data-testid="music-history-tab"
                    onClick={() => setActiveListTab('history')}
                    className={`px-2 py-0.5 rounded-md font-semibold uppercase transition-colors ${
                      activeListTab === 'history'
                        ? 'bg-white/[0.12] text-txt-primary'
                        : 'text-txt-tertiary hover:text-txt-secondary hover:bg-white/[0.05]'
                    }`}
                  >
                    {t('voice:music.historyTab', { total: history.length })}
                  </button>
                </div>
                {canManageMusic && activeListTab === 'queue' && state.queue.length > 0 && (
                  <div className="flex items-center gap-2 shrink-0">
                    {state.queue.length > 1 && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleControl('queue_shuffle')}
                        title={t('voice:music.shuffleQueue')}
                        className="text-accent-primary hover:underline font-medium disabled:opacity-40"
                      >
                        {t('voice:music.shuffleQueue')}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleControl('queue_clear')}
                      className="text-accent-rose hover:underline font-medium disabled:opacity-40"
                    >
                      {t('voice:music.clearQueue')}
                    </button>
                  </div>
                )}
                {canManageMusic && activeListTab === 'history' && history.length > 0 && (
                  <button
                    type="button"
                    data-testid="music-history-clear"
                    disabled={busy}
                    onClick={() => void handleControl('history_clear')}
                    className="text-accent-rose hover:underline font-medium shrink-0 disabled:opacity-40"
                  >
                    {t('voice:music.clearHistory')}
                  </button>
                )}
              </div>

              {activeListTab === 'queue' ? (
                state.queue.length > 0 ? (
                  <div className="max-h-40 overflow-y-auto scrollbar-thin space-y-1">
                    {state.queue.map((track, idx) => {
                      const canRemoveTrack = canManageMusic || (myUserId !== null && track.requestedByUserId === myUserId);
                      const playNextVoters = state.playNextVotes?.[track.id] ?? [];
                      const playNextVoteCount = playNextVoters.length;
                      const hasVotedPlayNext = Boolean(myUserId && playNextVoters.includes(myUserId));
                      const votePlayNextLabel = t('voice:music.votePlayNextTitle', {
                        title: track.title,
                        votes: playNextVoteCount,
                        required: requiredVotes,
                        pct: thresholdPct,
                      });
                      const showActions = idx > 0 || canManageMusic || canRemoveTrack;
                      return (
                        <div
                          key={track.id}
                          draggable={canManageMusic && !busy}
                          onDragStart={() => { if (canManageMusic) setDragTrackId(track.id); }}
                          onDragOver={(e) => {
                            if (canManageMusic && dragTrackId && dragTrackId !== track.id) e.preventDefault();
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            if (canManageMusic && dragTrackId && dragTrackId !== track.id) {
                              handleMoveTrack(dragTrackId, idx);
                            }
                            setDragTrackId(null);
                          }}
                          onDragEnd={() => setDragTrackId(null)}
                          className={`flex items-center justify-between gap-1.5 px-2 py-1 rounded-md bg-white/[0.04] hover:bg-white/[0.07] text-[11px] transition-colors ${
                            canManageMusic ? 'cursor-grab active:cursor-grabbing' : ''
                          } ${dragTrackId === track.id ? 'opacity-50' : ''}`}
                        >
                          <div className="min-w-0 flex-1 flex items-center gap-1.5">
                            <div className="truncate min-w-0">
                              <span className="text-txt-secondary">
                                <span className="text-txt-tertiary tabular-nums mr-1">{idx + 1}.</span>
                                {track.title}
                              </span>
                              {track.requestedByName && (
                                <span className="text-[10px] text-txt-tertiary ml-1.5">
                                  · {track.requestedByName}
                                </span>
                              )}
                            </div>
                            {idx === 0 && (
                              <span className="px-1 py-0.5 rounded bg-accent-mint/15 text-accent-mint text-[9px] font-semibold uppercase shrink-0">
                                {t('voice:music.upNextBadge')}
                              </span>
                            )}
                          </div>
                          {showActions && (
                            <div className="flex items-center gap-0.5 shrink-0">
                              {idx > 0 && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleVote('play_next', track.id)}
                                  title={votePlayNextLabel}
                                  aria-label={votePlayNextLabel}
                                  className={`h-5 px-1.5 rounded-full flex items-center justify-center gap-0.5 text-[10px] font-semibold tabular-nums transition-colors disabled:opacity-40 ${
                                    hasVotedPlayNext
                                      ? 'bg-accent-mint/20 text-accent-mint'
                                      : 'bg-white/[0.07] hover:bg-white/[0.14] text-txt-secondary hover:text-txt-primary'
                                  }`}
                                >
                                  <span>⏭ {playNextVoteCount}/{requiredVotes}</span>
                                </button>
                              )}
                              {canManageMusic && idx > 0 && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleControl('queue_play_next', track.id)}
                                  title={t('voice:music.bypassPlayNextTitle', { title: track.title })}
                                  aria-label={t('voice:music.bypassPlayNextTitle', { title: track.title })}
                                  className="h-5 px-1.5 rounded bg-accent-amber/15 text-accent-amber hover:bg-accent-amber/25 text-[10px] font-semibold tabular-nums flex items-center justify-center transition-colors disabled:opacity-40"
                                >
                                  #1
                                </button>
                              )}
                              {canManageMusic && (
                                <>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleControl('queue_jump', track.id)}
                                    title={t('voice:music.playTrackNowTitle', { title: track.title })}
                                    aria-label={t('voice:music.playTrackNowTitle', { title: track.title })}
                                    className="w-5 h-5 rounded bg-accent-primary/15 text-accent-primary hover:bg-accent-primary/25 text-[10px] font-semibold flex items-center justify-center transition-colors disabled:opacity-40"
                                  >
                                    ▶
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy || idx === 0}
                                    onClick={() => handleMoveTrack(track.id, idx - 1)}
                                    title={t('voice:music.moveUp')}
                                    aria-label={t('voice:music.moveUp')}
                                    className="w-5 h-5 rounded flex items-center justify-center text-txt-tertiary hover:text-txt-primary hover:bg-white/[0.08] disabled:opacity-25"
                                  >
                                    ↑
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy || idx === state.queue.length - 1}
                                    onClick={() => handleMoveTrack(track.id, idx + 1)}
                                    title={t('voice:music.moveDown')}
                                    aria-label={t('voice:music.moveDown')}
                                    className="w-5 h-5 rounded flex items-center justify-center text-txt-tertiary hover:text-txt-primary hover:bg-white/[0.08] disabled:opacity-25"
                                  >
                                    ↓
                                  </button>
                                </>
                              )}
                              {canRemoveTrack && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleRemoveTrack(track.id, track.requestedByUserId)}
                                  title={t('common:actions.delete')}
                                  aria-label={`${t('common:actions.delete')} ${track.title}`}
                                  className="w-5 h-5 rounded flex items-center justify-center text-txt-tertiary hover:text-accent-rose hover:bg-accent-rose/10 disabled:opacity-25"
                                >
                                  ×
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="text-[10px] text-txt-tertiary bg-white/[0.03] rounded-md px-2 py-1.5 text-center">
                    {t('voice:music.queueEmptyHint')}
                  </div>
                )
              ) : (
                <div data-testid="music-history-list" className="max-h-40 overflow-y-auto scrollbar-thin space-y-1">
                  {history.length === 0 ? (
                    <div className="text-[10px] text-txt-tertiary bg-white/[0.03] rounded-md px-2 py-1.5 text-center">
                      {t('voice:music.historyEmptyHint')}
                    </div>
                  ) : (
                    history.map((track, idx) => (
                      <div
                        key={`${track.id}-${track.playedAt ?? idx}`}
                        className="flex items-center justify-between gap-1.5 px-2 py-1 rounded-md bg-white/[0.04] hover:bg-white/[0.07] text-[11px] transition-colors"
                      >
                        <div className="min-w-0 flex-1 truncate">
                          <span className="text-txt-secondary">{track.title}</span>
                          {(track.artist || track.requestedByName) && (
                            <span className="text-[10px] text-txt-tertiary ml-1.5">
                              · {track.artist || track.requestedByName}
                            </span>
                          )}
                          {typeof track.durationSec === 'number' && track.durationSec > 0 && (
                            <span className="text-[10px] text-txt-tertiary tabular-nums ml-1.5">
                              · {formatDuration(track.durationSec)}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleRequeueFromHistory(track, false)}
                            title={t('voice:music.requeueTrackTitle', { title: track.title })}
                            aria-label={t('voice:music.requeueTrackTitle', { title: track.title })}
                            className="h-5 px-1.5 rounded bg-accent-primary/15 text-accent-primary hover:bg-accent-primary/25 text-[10px] font-semibold flex items-center justify-center transition-colors disabled:opacity-40"
                          >
                            +
                          </button>
                          {canManageMusic && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleRequeueFromHistory(track, true)}
                              title={t('voice:music.requeueNextTitle', { title: track.title })}
                              aria-label={t('voice:music.requeueNextTitle', { title: track.title })}
                              className="h-5 px-1.5 rounded bg-accent-amber/15 text-accent-amber hover:bg-accent-amber/25 text-[10px] font-semibold tabular-nums flex items-center justify-center transition-colors disabled:opacity-40"
                            >
                              #1
                            </button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          )}

          {!canManageMusic && !currentTrack && (
            <div className="flex items-center justify-between text-[10px] text-txt-tertiary pt-1 border-t border-white/[0.06]">
              <span>{t('voice:music.voteSkipThreshold')}</span>
              <span className="tabular-nums font-medium text-txt-secondary">
                {thresholdPct}% ({requiredVotes}/{listenerCount})
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
