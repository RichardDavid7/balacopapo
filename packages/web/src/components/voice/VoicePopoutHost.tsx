import React, { useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useVoiceStore } from '../../stores/voiceStore';
import { useSpaceStore } from '../../stores/spaceStore';
import { useP2PScreenShareStore } from '../../stores/p2pScreenShareStore';
import {
  CALL_POPOUT_FRAME_NAME,
  getPopoutWindow,
  pinFrameName,
  syncStylesToPopout,
  useVoicePopoutStore,
  type PinnedTileEntry,
} from '../../stores/voicePopoutStore';
import { VoiceGrid } from './VoiceGrid';
import { VoiceControlBar } from './VoiceControlBar';

function PinnedTilePopup({ entry }: { entry: PinnedTileEntry }) {
  const { t } = useTranslation(['voice', 'common']);
  const participants = useVoiceStore((s) => s.participants);
  const p2pInboundStreams = useP2PScreenShareStore((s) => s.inboundStreams);
  const streamMutes = useVoiceStore((s) => s.streamMutes);
  const setStreamMute = useVoiceStore((s) => s.setStreamMute);
  const mirrorLocalCamera = useVoiceStore((s) => s.mirrorLocalCamera);
  const unpinTile = useVoicePopoutStore((s) => s.unpinTile);
  const markTileUnpinned = useVoicePopoutStore((s) => s.markTileUnpinned);
  const videoRef = useRef<HTMLVideoElement>(null);

  const frameName = pinFrameName(entry.key);
  const childWin = getPopoutWindow(frameName);
  const mount = useMemo(() => {
    if (!childWin) return null;
    try {
      return syncStylesToPopout(childWin, entry.title);
    } catch {
      return null;
    }
  }, [childWin, entry.title]);

  const participant = participants.find(
    (p) => p.identity === entry.identity || p.userId === entry.userId,
  );
  const p2pTrack = entry.kind === 'stream'
    ? (p2pInboundStreams[entry.userId]?.videoTrack ?? null)
    : null;
  const mediaTrack: MediaStreamTrack | null = entry.kind === 'stream'
    ? (p2pTrack?.readyState === 'live' ? p2pTrack : (participant?.screenTrack ?? null))
    : (participant?.videoTrack ?? null);

  const isStreamMuted = streamMutes.get(entry.userId) ?? false;
  const isMirrored = entry.kind === 'camera' && Boolean(participant?.isLocal) && mirrorLocalCamera;

  useEffect(() => {
    if (!childWin) {
      markTileUnpinned(entry.key);
      return;
    }
    const handleBeforeUnload = () => markTileUnpinned(entry.key);
    childWin.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      childWin.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [childWin, entry.key, markTileUnpinned]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (mediaTrack && mediaTrack.readyState === 'live') {
      const stream = new MediaStream([mediaTrack]);
      el.srcObject = stream;
      void el.play().catch(() => {});
    } else {
      el.srcObject = null;
    }
    return () => {
      if (el) el.srcObject = null;
    };
  }, [mediaTrack]);

  if (!childWin || !mount) return null;

  return createPortal(
    <div className="relative w-full h-full bg-black flex flex-col overflow-hidden group/pin">
      {/* Live Video */}
      {mediaTrack && mediaTrack.readyState === 'live' ? (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className={`w-full h-full object-contain ${isMirrored ? '-scale-x-100' : ''}`}
        />
      ) : (
        <div className="flex-1 flex items-center justify-center text-xs text-white/60 px-4 text-center">
          {t('voice:popout.videoEnded')}
        </div>
      )}

      {/* Hover header overlay */}
      <div className="absolute top-0 inset-x-0 px-2.5 py-1.5 bg-gradient-to-b from-black/85 via-black/45 to-transparent flex items-center justify-between gap-2 opacity-0 group-hover/pin:opacity-100 transition-opacity">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="w-2 h-2 rounded-full bg-accent-rose shrink-0" />
          <span className="text-xs font-semibold text-white truncate">{entry.title}</span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {entry.kind === 'stream' && participant && !participant.isLocal && (
            <button
              type="button"
              onClick={() => setStreamMute(entry.userId, !isStreamMuted)}
              className="w-6 h-6 rounded bg-black/60 hover:bg-black/85 text-white/85 hover:text-white flex items-center justify-center transition-colors"
              title={isStreamMuted ? t('voice:controls.unmute') : t('voice:controls.mute')}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                {isStreamMuted ? (
                  <path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z" />
                ) : (
                  <path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z" />
                )}
              </svg>
            </button>
          )}
          <button
            type="button"
            onClick={() => unpinTile(entry.key)}
            className="w-6 h-6 rounded bg-black/60 hover:bg-accent-rose text-white/85 hover:text-white flex items-center justify-center transition-colors"
            title={t('common:actions.close')}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" />
            </svg>
          </button>
        </div>
      </div>
    </div>,
    mount,
  );
}

function CallPopoutWindow() {
  const { t } = useTranslation(['voice', 'common']);
  const participants = useVoiceStore((s) => s.participants);
  const currentVoiceChannelId = useVoiceStore((s) => s.currentVoiceChannelId);
  const channelName = useSpaceStore((s) =>
    currentVoiceChannelId ? s.channels.find((c) => c.id === currentVoiceChannelId)?.name : null,
  );
  const closeCallPopout = useVoicePopoutStore((s) => s.closeCallPopout);
  const markCallPopoutClosed = useVoicePopoutStore((s) => s.markCallPopoutClosed);

  const childWin = getPopoutWindow(CALL_POPOUT_FRAME_NAME);
  const title = channelName ? `${channelName} — Balacopapo` : t('voice:popout.callTitle');

  const mount = useMemo(() => {
    if (!childWin) return null;
    try {
      return syncStylesToPopout(childWin, title);
    } catch {
      return null;
    }
  }, [childWin, title]);

  useEffect(() => {
    if (!childWin) {
      markCallPopoutClosed();
      return;
    }
    const handleBeforeUnload = () => markCallPopoutClosed();
    childWin.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      childWin.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [childWin, markCallPopoutClosed]);

  if (!childWin || !mount) return null;

  return createPortal(
    <div className="flex-1 flex flex-col w-full h-full bg-surface-base text-txt-primary overflow-hidden relative group/voice">
      {/* Compact popout header */}
      <div className="h-10 px-3 border-b border-white/[0.06] bg-surface-channel/80 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-2 h-2 rounded-full bg-status-online shrink-0" />
          <span className="text-sm font-semibold text-txt-primary truncate">
            {channelName ?? t('voice:popout.callTitle')}
          </span>
        </div>
        <button
          type="button"
          onClick={closeCallPopout}
          className="px-2.5 py-1 rounded-md text-xs font-medium bg-white/[0.06] hover:bg-white/[0.12] text-txt-secondary hover:text-txt-primary transition-colors shrink-0"
        >
          {t('voice:popout.returnToMain')}
        </button>
      </div>

      {/* Live voice grid + controls */}
      <div className="flex-1 min-h-0 flex flex-col relative overflow-hidden">
        <VoiceGrid participants={participants} />
        <VoiceControlBar />
      </div>
    </div>,
    mount,
  );
}

/**
 * Hosts the separate Call Popout window (Discord-style) and any number of
 * independently pinned Stream / Camera floating popup windows.
 * Auto-closes all popout windows when the user disconnects from voice or closes the app.
 */
export function VoicePopoutHost() {
  const currentVoiceChannelId = useVoiceStore((s) => s.currentVoiceChannelId);
  const activeDmCall = useVoiceStore((s) => s.activeDmCall);
  const callPopoutOpen = useVoicePopoutStore((s) => s.callPopoutOpen);
  const pinnedTiles = useVoicePopoutStore((s) => s.pinnedTiles);
  const closeAllPopouts = useVoicePopoutStore((s) => s.closeAllPopouts);

  const inCall = Boolean(currentVoiceChannelId || activeDmCall);

  useEffect(() => {
    if (!inCall && (callPopoutOpen || pinnedTiles.length > 0)) {
      closeAllPopouts();
    }
  }, [inCall, callPopoutOpen, pinnedTiles.length, closeAllPopouts]);

  useEffect(() => {
    const handleUnload = () => {
      useVoicePopoutStore.getState().closeAllPopouts();
    };
    window.addEventListener('beforeunload', handleUnload);
    return () => window.removeEventListener('beforeunload', handleUnload);
  }, []);

  if (!inCall) return null;

  return (
    <>
      {callPopoutOpen && <CallPopoutWindow />}
      {pinnedTiles.map((entry) => (
        <PinnedTilePopup key={entry.key} entry={entry} />
      ))}
    </>
  );
}
