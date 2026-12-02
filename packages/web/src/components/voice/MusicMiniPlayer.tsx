import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMusicStore } from '../../stores/musicStore';
import { useAuthStore } from '../../stores/authStore';
import { getApiForOrigin, getChannelOrigin, useSpaceStore } from '../../stores/spaceStore';
import { useUIStore } from '../../stores/uiStore';
import { hasPermissionBit, PermissionBits } from '../../utils/permissions';

const VOTE_SKIP_PCT_OPTIONS = [25, 50, 60, 75, 100] as const;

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
  const addToast = useUIStore((s) => s.addToast);
  const spaceId = useSpaceStore((s) => s.channelToSpaceMap.get(channelId));
  const spacePerms = useSpaceStore((s) => (spaceId ? s.spacePermissions.get(spaceId) : undefined));
  const isSpaceAdmin = hasPermissionBit(spacePerms, PermissionBits.MANAGE_SPACE);

  const [expanded, setExpanded] = useState(alwaysExpanded);
  const [urlInput, setUrlInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [dragTrackId, setDragTrackId] = useState<string | null>(null);

  const origin = getChannelOrigin(channelId);
  const client = getApiForOrigin(origin);

  useEffect(() => {
    let cancelled = false;
    client.music.getState(channelId)
      .then((s) => { if (!cancelled) setChannelState(s); })
      .catch(() => { /* Older server without music API */ });
    return () => { cancelled = true; };
  }, [channelId, client, setChannelState]);

  const isExpanded = alwaysExpanded || expanded;
  const currentTrack = state?.currentTrack ?? null;
  const listenerCount = Math.max(1, state?.listenerCount ?? 1);
  const thresholdPct = state?.voteSkipThresholdPct ?? 50;
  const requiredVotes = Math.max(1, Math.ceil((listenerCount * thresholdPct) / 100));
  const skipVotes = state?.skipVotes ?? [];
  const hasVotedSkip = Boolean(myUserId && skipVotes.includes(myUserId));
  const loopMode = state?.loopMode ?? 'off';
  const canForceControls = isSpaceAdmin || listenerCount <= 1;

  const handleEnqueue = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = urlInput.trim();
    if (!trimmed) return;
    setBusy(true);
    try {
      const updated = await client.music.enqueue(channelId, { url: trimmed });
      setChannelState(updated);
      setUrlInput('');
    } catch {
      addToast(t('voice:music.actionFailed'), 'warning');
    } finally {
      setBusy(false);
    }
  };

  const handleVoteSkip = async () => {
    setBusy(true);
    try {
      const res = await client.music.voteSkip(channelId);
      setChannelState(res.state);
    } catch {
      addToast(t('voice:music.actionFailed'), 'warning');
    } finally {
      setBusy(false);
    }
  };

  const handleControl = async (
    action: 'pause' | 'resume' | 'skip' | 'stop' | 'volume' | 'loop' | 'queue_remove' | 'queue_move' | 'queue_clear',
    value?: number | string,
  ) => {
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

  const handleThresholdChange = async (pct: number) => {
    if (!isSpaceAdmin) return;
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
    const next = loopMode === 'off' ? 'queue' : loopMode === 'queue' ? 'track' : 'off';
    void handleControl('loop', next);
  };

  const handleMoveTrack = (trackId: string, toIndex: number) => {
    if (!state || toIndex < 0 || toIndex >= state.queue.length) return;
    void handleControl('queue_move', `${trackId}:${toIndex}`);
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
          {currentTrack ? currentTrack.title : t('voice:music.title')}
        </div>
        <div className="text-[10px] text-txt-tertiary truncate">
          {currentTrack
            ? (currentTrack.artist || currentTrack.requestedByName)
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

        {currentTrack && (
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleControl(state?.status === 'playing' ? 'pause' : 'resume')}
              title={state?.status === 'playing' ? t('voice:music.pause') : t('voice:music.play')}
              aria-label={state?.status === 'playing' ? t('voice:music.pause') : t('voice:music.play')}
              className="w-7 h-7 rounded-md bg-white/[0.07] hover:bg-white/[0.14] text-txt-primary flex items-center justify-center transition-colors disabled:opacity-40"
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
              onClick={() => void handleVoteSkip()}
              title={t('voice:music.voteSkipTitle', { votes: skipVotes.length, required: requiredVotes, pct: thresholdPct })}
              className={`h-7 px-2 rounded-md text-[11px] font-semibold tabular-nums flex items-center gap-1 transition-colors disabled:opacity-40 ${
                hasVotedSkip
                  ? 'bg-accent-amber/20 text-accent-amber'
                  : 'bg-white/[0.07] hover:bg-white/[0.14] text-txt-secondary hover:text-txt-primary'
              }`}
            >
              <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z" />
              </svg>
              <span>{skipVotes.length}/{requiredVotes}</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={cycleLoopMode}
              title={t(`voice:music.loop_${loopMode}`)}
              aria-label={t(`voice:music.loop_${loopMode}`)}
              className={`w-7 h-7 rounded-md flex items-center justify-center transition-colors disabled:opacity-40 ${
                loopMode !== 'off'
                  ? 'bg-accent-primary/20 text-accent-primary'
                  : 'bg-white/[0.07] hover:bg-white/[0.14] text-txt-tertiary hover:text-txt-primary'
              }`}
            >
              <span className="text-[11px] font-bold leading-none">
                {loopMode === 'track' ? '1' : '↻'}
              </span>
            </button>
          </div>
        )}
      </div>

      {/* Controls, Queue & Space Admin settings */}
      {isExpanded && (
        <div className={`${alwaysExpanded ? '' : 'mt-2 pt-2 border-t border-white/[0.06]'} space-y-2.5 text-xs`}>
          {!state?.botConnected && (
            <div className="text-[11px] text-txt-tertiary bg-white/[0.04] rounded-lg px-2.5 py-1.5 leading-snug">
              {t('voice:music.botOfflineHint')}
            </div>
          )}

          {/* Add track URL */}
          <form onSubmit={(e) => { void handleEnqueue(e); }} className="flex items-center gap-1.5">
            <input
              type="text"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder={t('voice:music.addPlaceholder')}
              className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-surface-base border border-border-soft text-[11px] text-txt-primary placeholder:text-txt-tertiary focus:outline-none focus:border-accent-primary"
            />
            <button
              type="submit"
              disabled={busy || !urlInput.trim()}
              className="px-2.5 py-1.5 rounded-lg bg-accent-primary hover:bg-accent-primary-hover text-white text-[11px] font-semibold transition-colors disabled:opacity-40 shrink-0"
            >
              {t('voice:music.add')}
            </button>
          </form>

          {/* Volume + Stop */}
          {currentTrack && (
            <div className="flex items-center gap-2 bg-white/[0.03] rounded-lg px-2.5 py-1.5">
              <span className="text-[10px] text-txt-tertiary shrink-0">{t('voice:music.volume')}</span>
              <input
                type="range"
                min={0}
                max={100}
                value={state?.volume ?? 80}
                onChange={(e) => void handleControl('volume', Number(e.target.value))}
                className="flex-1 h-1 accent-accent-primary"
              />
              <span className="text-[10px] text-txt-secondary tabular-nums w-7 text-right shrink-0">
                {state?.volume ?? 80}%
              </span>
              {canForceControls && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleControl('stop')}
                  className="text-[10px] px-2 py-0.5 rounded bg-accent-rose/15 text-accent-rose hover:bg-accent-rose/25 font-semibold shrink-0"
                >
                  {t('voice:music.stop')}
                </button>
              )}
            </div>
          )}

          {/* Upcoming Queue with reorder (drag & up/down) and remove */}
          {state && state.queue.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[10px] text-txt-tertiary uppercase font-semibold">
                <span>{t('voice:music.queueHeading', { total: state.queue.length })}</span>
                {canForceControls && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleControl('queue_clear')}
                    className="text-accent-rose hover:underline normal-case font-medium disabled:opacity-40"
                  >
                    {t('voice:music.clearQueue')}
                  </button>
                )}
              </div>
              <div className="max-h-40 overflow-y-auto scrollbar-thin space-y-1">
                {state.queue.map((track, idx) => (
                  <div
                    key={track.id}
                    draggable={!busy}
                    onDragStart={() => setDragTrackId(track.id)}
                    onDragOver={(e) => {
                      if (dragTrackId && dragTrackId !== track.id) e.preventDefault();
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (dragTrackId && dragTrackId !== track.id) {
                        handleMoveTrack(dragTrackId, idx);
                      }
                      setDragTrackId(null);
                    }}
                    onDragEnd={() => setDragTrackId(null)}
                    className={`flex items-center justify-between gap-1.5 px-2 py-1 rounded-md bg-white/[0.04] hover:bg-white/[0.07] text-[11px] transition-colors cursor-grab active:cursor-grabbing ${
                      dragTrackId === track.id ? 'opacity-50' : ''
                    }`}
                  >
                    <span className="truncate text-txt-secondary flex-1 min-w-0">
                      <span className="text-txt-tertiary tabular-nums mr-1">{idx + 1}.</span>
                      {track.title}
                    </span>
                    <div className="flex items-center gap-0.5 shrink-0">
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
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleControl('queue_remove', track.id)}
                        title={t('common:actions.delete')}
                        aria-label={t('common:actions.delete')}
                        className="w-5 h-5 rounded flex items-center justify-center text-txt-tertiary hover:text-accent-rose hover:bg-accent-rose/10 disabled:opacity-25"
                      >
                        ×
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Vote-skip % configuration — Space Admins only */}
          {isSpaceAdmin ? (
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
          ) : (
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
