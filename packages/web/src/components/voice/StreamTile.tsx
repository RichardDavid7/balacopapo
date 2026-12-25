import React, { useRef, useEffect, useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useFormatters } from '../../i18n/formatters';
import { Avatar } from '../ui/Avatar';
import { useVoiceStore } from '../../stores/voiceStore';
import { useVoicePopoutStore } from '../../stores/voicePopoutStore';
import { useSpaceStore } from '../../stores/spaceStore';
import { hasPermissionBit, PermissionBits } from '../../utils/permissions';
import { useContextMenuStore, type ContextMenuItem } from '../../stores/contextMenuStore';
import { applyStreamBufferToRoom, getActiveRoom, setStreamSubscription } from '../../hooks/useLiveKit';
import { stopScreenShare, changeScreenShare, effectiveScreenShareConfig } from '../../utils/screenShare';
import { useStreamHostLimits } from '../../utils/streamHostLimits';
import { DEFAULT_STREAMING_LIMITS } from '../../stores/settingsStore';
import { encodeStreamWatch, streamWatchFor, type StreamWatchTarget } from '../../utils/streamWatchProtocol';
import {
  clientPointToNormalizedVideo,
  computeVideoContentBox,
  encodeStreamPointer,
  pointerColorForIdentity,
  type StreamPointerMode,
} from '../../utils/streamPointerProtocol';
import { useStreamPointerStore } from '../../stores/streamPointerStore';
import { useP2PScreenShareStore } from '../../stores/p2pScreenShareStore';
import { P2PScreenShareManager } from '../../p2p/P2PScreenShareManager';
import { useRemoteControlStore } from '../../stores/remoteControlStore';
import { remoteControlManager } from '../../p2p/remoteControlManager';
import {
  RemoteControlHostPopover,
  RemoteControlViewerPopover,
} from './RemoteControlPopovers';
import { useAuthStore } from '../../stores/authStore';
import { AudioManager } from '../../audio/AudioManager';
import { getSfxVolume } from '../../utils/sfx';
import { useUnityVolumeSnap } from '../../utils/volumeSnap';
import { ScreenShareSettingsPopover } from './ScreenShareSettingsPopover';
import { useVoiceParticipantMeta } from '../../hooks/useVoiceParticipantMeta';
import type { StreamTile as StreamTileType } from '../../hooks/useLiveKit';
import type { TrackStatsSnapshot } from '../../hooks/useTrackStats';
import {
  classifyStreamHealth,
  useStreamHealthWarning,
} from '../../hooks/useStreamHealthWarning';
import { VOICE_CHROME_ATTR } from '../../hooks/usePointerReveal';

interface StreamTileProps {
  tile: StreamTileType;
  large?: boolean;
  edgeToEdge?: boolean;
  chromeVisible?: boolean;
  fullscreen?: boolean;
  compact?: boolean;
  stats: TrackStatsSnapshot | null;
}

const STREAM_HEALTH_KEYS = {
  publisherNetwork: 'voice:streamDiagnostics.publisherNetwork',
  publisherCpu: 'voice:streamDiagnostics.publisherCpu',
  viewerNetwork: 'voice:streamDiagnostics.viewerNetwork',
  reconnecting: 'voice:streamDiagnostics.reconnecting',
  unknown: 'voice:streamDiagnostics.unknown',
} as const;

function finitePositiveRounded(value: number | undefined): number | null {
  if (value === undefined || !Number.isFinite(value) || value <= 0) return null;
  return Math.round(value);
}

function isOverlayControlTarget(target: EventTarget | null): boolean {
  if (!target) return false;
  const el = target as HTMLElement;
  if (typeof el.closest === 'function') {
    return Boolean(el.closest('button, [role="dialog"], [data-remote-immersive-hud], [data-testid="stream-toolbar"]'));
  }
  const parent = (target as { parentElement?: HTMLElement | null }).parentElement;
  return Boolean(parent?.closest?.('button, [role="dialog"], [data-remote-immersive-hud], [data-testid="stream-toolbar"]'));
}

/** Wrapper component for stream quality settings — needs its own state + close guard. */
function StreamQualityItem() {
  const { t } = useTranslation(['voice', 'common']);
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const setCloseGuard = useContextMenuStore((s) => s.setCloseGuard);
  const savedConfig = useVoiceStore((s) => s.screenShareConfig);
  const { limits } = useStreamHostLimits();
  // The label names what the stream uses, not the saved choice a host may cap.
  const screenShareConfig = effectiveScreenShareConfig(savedConfig, limits ?? DEFAULT_STREAMING_LIMITS);

  return (
    <div className="p-3">
      <div className="text-xs text-txt-tertiary mb-2 font-medium uppercase tracking-wider">
        {t('voice:stream.quality')}
      </div>
      <div className="relative">
        <button
          ref={btnRef}
          onClick={() => {
            const n = !open;
            setOpen(n);
            setCloseGuard(n);
          }}
          className="w-full flex items-center justify-between px-2 py-1.5 text-sm text-txt-secondary hover:bg-interactive-hover rounded transition-colors"
        >
          <span>{t('voice:stream.qualityValue', { height: screenShareConfig.height, fps: screenShareConfig.fps })}</span>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
            <path d="M7 10l5 5 5-5z" />
          </svg>
        </button>
        {open && (
          <ScreenShareSettingsPopover
            open={open}
            onClose={() => {
              setOpen(false);
              setCloseGuard(false);
            }}
            anchorRef={btnRef}
          />
        )}
      </div>
    </div>
  );
}

function StreamWatcherRow({ participant }: { participant: StreamTileType['participant'] }) {
  const { displayName, avatar, user } = useVoiceParticipantMeta(participant);
  return (
    <div className="flex items-center gap-2 px-1 py-0.5 rounded hover:bg-white/[0.04]">
      <Avatar
        src={avatar}
        name={displayName}
        size={20}
        userId={participant.homeUserId ?? participant.userId}
        user={user ?? undefined}
      />
      <span className="text-xs text-txt-primary truncate">{displayName}</span>
    </div>
  );
}

/** Wrapper component for stream volume slider — needs store subscription. */
function StreamVolumeItem({ userId }: { userId: string }) {
  const { t } = useTranslation(['voice', 'common']);
  const f = useFormatters();
  const streamVolume = useVoiceStore((s) => s.streamVolumes.get(userId) ?? 100);
  const setStreamVolume = useVoiceStore((s) => s.setStreamVolume);
  const volumeSnap = useUnityVolumeSnap();

  return (
    <div className="p-3">
      <div className="text-xs text-txt-tertiary mb-2 font-medium uppercase tracking-wider">
        {t('voice:stream.volume')}
      </div>
      <div className="flex items-center gap-2">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" className="text-txt-tertiary flex-shrink-0">
          <path d="M3 9v6h4l5 5V4L7 9H3z" />
        </svg>
        <div className="relative flex-1 flex items-center min-w-0">
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[2px] h-2.5 rounded-full bg-white/25"
          />
          <input
            type="range"
            min="0"
            max="200"
            value={streamVolume}
            onKeyDown={volumeSnap.onKeyDown}
            onPointerDown={volumeSnap.onPointerDown}
            onDoubleClick={() => setStreamVolume(userId, 100)}
            onChange={(e) => setStreamVolume(userId, volumeSnap.snapChange(parseInt(e.target.value, 10)))}
            className="relative w-full accent-accent-primary h-1"
          />
        </div>
        <span
          onDoubleClick={() => setStreamVolume(userId, 100)}
          className="text-xs text-txt-secondary min-w-[32px] flex-shrink-0 text-right cursor-pointer select-none tabular-nums"
        >
          {f.formatPercent(streamVolume)}
        </span>
      </div>
    </div>
  );
}

/** Quick synchronized A/V stream buffer slider in the remote stream context menu. */
function StreamBufferItem() {
  const { t } = useTranslation(['voice', 'common']);
  const streamBufferMs = useVoiceStore((s) => s.streamBufferMs);
  const setStreamBufferMs = useVoiceStore((s) => s.setStreamBufferMs);

  const handleChange = (ms: number) => {
    setStreamBufferMs(ms);
    applyStreamBufferToRoom(getActiveRoom(), ms);
  };

  return (
    <div className="px-3 pb-3 pt-1">
      <div className="flex items-center justify-between text-xs text-txt-tertiary mb-1.5 font-medium uppercase tracking-wider">
        <span>{t('voice:stream.buffer')}</span>
        <span className="text-txt-secondary tabular-nums normal-case">
          {streamBufferMs === 0 ? t('voice:stream.bufferAuto') : t('common:units.ms', { value: streamBufferMs })}
        </span>
      </div>
      <input
        type="range"
        min="0"
        max="2000"
        step="20"
        value={streamBufferMs}
        onChange={(e) => handleChange(parseInt(e.target.value, 10))}
        className="w-full accent-accent-primary h-1"
      />
    </div>
  );
}

/** Wrapper component for stream attenuation controls — needs store subscription. */
function StreamAttenuationItem() {
  const { t } = useTranslation(['voice', 'common']);
  const f = useFormatters();
  const streamAttenuationEnabled = useVoiceStore((s) => s.streamAttenuationEnabled);
  const streamAttenuationStrength = useVoiceStore((s) => s.streamAttenuationStrength);
  const setAttenuationEnabled = useVoiceStore((s) => s.setStreamAttenuationEnabled);
  const setAttenuationStrength = useVoiceStore((s) => s.setStreamAttenuationStrength);

  return (
    <div>
      <div className="py-1.5">
        <button
          onClick={() => setAttenuationEnabled(!streamAttenuationEnabled)}
          className="w-full text-left px-2 py-1.5 mx-1.5 text-sm rounded-sm flex items-center gap-2 text-txt-secondary hover:bg-accent-primary hover:text-white"
          style={{ width: 'calc(100% - 12px)' }}
        >
          <span className="flex-1">{t('voice:stream.attenuation')}</span>
          <div
            className={`w-4 h-4 rounded border flex items-center justify-center transition-colors ${
              streamAttenuationEnabled
                ? 'bg-accent-primary border-accent-primary'
                : 'border-txt-tertiary'
            }`}
          >
            {streamAttenuationEnabled && (
              <svg width="10" height="10" viewBox="0 0 24 24" fill="white">
                <path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z" />
              </svg>
            )}
          </div>
        </button>
      </div>
      {streamAttenuationEnabled && (
        <div className="p-3 pt-0">
          <div className="text-xs text-txt-tertiary mb-2 font-medium uppercase tracking-wider">
            {t('voice:stream.attenuationStrength')}
          </div>
          <div className="flex items-center gap-2">
            <input
              type="range"
              min="0"
              max="100"
              value={streamAttenuationStrength}
              onChange={(e) => setAttenuationStrength(parseInt(e.target.value))}
              className="flex-1 min-w-0 accent-accent-primary h-1"
            />
            <span className="text-xs text-txt-secondary min-w-[32px] flex-shrink-0 text-right">
              {f.formatPercent(streamAttenuationStrength)}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Handles a deliberate viewer watch / stop-watch action: plays the local
 * feedback cue on the viewer's OWN machine and notifies the streamer so their
 * streamer-side watcher set updates.
 *
 * Called only from explicit user-action sites (the "Watch Stream" button and
 * the watch/stop context-menu items) — never from automatic teardown paths
 * (streamer stops sharing, participant disconnect), which must stay silent on
 * the viewer side. The local cue is played directly rather than derived from a
 * `watchingStreams` diff precisely so those teardown paths don't trigger it.
 *
 * The cue plays unconditionally (independent of the data-channel round-trip to
 * the streamer), so the viewer gets identical feedback on every platform —
 * Safari and the Electron desktop app alike.
 */
function handleViewerWatchToggle(sharer: StreamWatchTarget, watching: boolean): void {
  AudioManager.getInstance().playSound(
    watching ? 'stream_user_joined' : 'stream_user_left',
    { volume: getSfxVolume() },
  );
  const room = getActiveRoom();
  if (!room) return;
  const payload = encodeStreamWatch(streamWatchFor(sharer, watching));
  // Reliable delivery; data channels are room-scoped and small (under 1KB).
  void room.localParticipant.publishData(payload, { reliable: true });
}

export function StreamTile({ tile, large, edgeToEdge = false, chromeVisible = true, fullscreen = false, compact = false, stats }: StreamTileProps) {
  const { t } = useTranslation(['voice', 'common']);
  const videoRef = useRef<HTMLVideoElement>(null);

  const watchingStreams = useVoiceStore((s) => s.watchingStreams);

  const { participant } = tile;
  const isLocal = participant.isLocal;
  const userId = participant.userId;
  const avatarUserId = participant.homeUserId ?? userId;
  const { displayName, avatar, user } = useVoiceParticipantMeta(participant);

  const isWatching = watchingStreams.has(userId);
  const voiceConnectionStatus = useVoiceStore((s) => s.voiceConnectionStatus);
  const localConnectionQuality = useVoiceStore((s) => s.connectionQuality);
  const publisherConnectionQuality = useVoiceStore((s) => s.connectionQualities.get(participant.identity) ?? 'unknown');
  const streamWatchersMap = useVoiceStore((s) => s.streamWatchers);
  const participants = useVoiceStore((s) => s.participants);
  const [viewersOpen, setViewersOpen] = useState(false);

  const watcherSet = streamWatchersMap.get(participant.identity);
  const watcherList = React.useMemo(() => {
    const out: Array<StreamTileType['participant']> = [];
    const seen = new Set<string>();
    const addParticipant = (identity: string) => {
      if (seen.has(identity) || identity === participant.identity) return;
      seen.add(identity);
      const p = participants.find((item) => item.identity === identity);
      if (p) out.push(p);
    };
    if (watcherSet) {
      for (const id of watcherSet) addParticipant(id);
    }
    // Include ourselves in the viewer list when we are watching someone else's stream
    if (!isLocal && isWatching) {
      const localP = participants.find((p) => p.isLocal);
      if (localP) addParticipant(localP.identity);
    }
    return out;
  }, [watcherSet, participants, participant.identity, isLocal, isWatching]);

  const p2pInbound = useP2PScreenShareStore((s) => s.inboundStreams[userId]);
  const p2pOutboundPeers = useP2PScreenShareStore((s) => s.outboundPeers);
  const p2pVideoTrack = !isLocal && isWatching && p2pInbound?.state === 'connected' && p2pInbound.videoTrack?.readyState === 'live'
    ? p2pInbound.videoTrack
    : null;
  const p2pConnectedOutbound = React.useMemo(() => {
    if (!isLocal) return null;
    const connected = Object.values(p2pOutboundPeers).filter((p) => p.state === 'connected');
    if (connected.length === 0) return null;
    return connected.sort((a, b) => (a.rttMs ?? 9999) - (b.rttMs ?? 9999))[0];
  }, [isLocal, p2pOutboundPeers]);
  const activeP2PMetrics = isLocal ? p2pConnectedOutbound : (p2pVideoTrack ? p2pInbound : null);

  const liveScreenTrack = p2pVideoTrack ?? (tile.screenTrack?.readyState === 'live' ? tile.screenTrack : null);
  const liveLkScreenTrack = !p2pVideoTrack && tile.screenTrack?.readyState === 'live' ? tile.lkScreenTrack : null;

  // Quality badge state: the raw dimensions, rendered through the catalog so a language switch relabels them.
  const [qualityBadge, setQualityBadge] = useState<{ height: number; fps: number | null } | null>(null);

  // Zoom & Pan (1x–6x) for focused screen shares so viewers can read small text easily.
  const containerRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const panStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

  // Point-on-stream state:
  // - Desktop: Shift+click (or click when pointMode is active) sends an immediate ping.
  // - Touch / mobile: dragging the floating aim button moves a crosshair offset 64px
  //   above the finger so the finger never covers the target; releasing sends the ping.
  const pointMode = useStreamPointerStore((s) => s.pointMode);
  const setPointMode = useStreamPointerStore((s) => s.setPointMode);
  const togglePointMode = useStreamPointerStore((s) => s.togglePointMode);
  const isPointingGesture = useStreamPointerStore((s) => s.isPointingGesture);
  const setPointingGesture = useStreamPointerStore((s) => s.setPointingGesture);
  const toolbarPlacement = useStreamPointerStore((s) => s.toolbarPlacement);
  const toggleToolbarPlacement = useStreamPointerStore((s) => s.toggleToolbarPlacement);
  const isPointDraggingRef = useRef(false);
  const localPointingGestureRef = useRef(false);
  const [isDraggingPointer, setIsDraggingPointer] = useState(false);
  const lastDragPingAtRef = useRef(0);
  const [touchAim, setTouchAim] = useState<{ fingerX: number; fingerY: number; targetX: number; targetY: number } | null>(null);
  const touchAimActiveRef = useRef(false);
  const [boxDims, setBoxDims] = useState({ w: 0, h: 0, vw: 0, vh: 0 });

  const updatePointingGesture = useCallback(
    (active: boolean) => {
      if (active) {
        localPointingGestureRef.current = true;
        setPointingGesture(true);
      } else if (localPointingGestureRef.current) {
        localPointingGestureRef.current = false;
        setPointingGesture(false);
      }
    },
    [setPointingGesture],
  );

  const TOUCH_AIM_OFFSET_Y = 64;

  const localUser = useAuthStore((s) => s.user);
  const allPointers = useStreamPointerStore((s) => s.pointers);
  const rcHostAvailability = useRemoteControlStore((s) => s.hostAvailability[userId]);
  const rcOutgoingRequest = useRemoteControlStore((s) => s.outgoingRequest);
  const rcControllingHost = useRemoteControlStore((s) => s.controllingHost);
  const rcActiveControllers = useRemoteControlStore((s) => s.activeControllers);
  const rcAllowRequests = useRemoteControlStore((s) => s.allowRequests);
  const rcImmersiveMode = useRemoteControlStore((s) => s.immersiveMode);
  const setRcImmersiveMode = useRemoteControlStore((s) => s.setImmersiveMode);
  const kbGamepadEmulation = useRemoteControlStore((s) => s.keyboardGamepadEmulation);
  const setKbGamepadEmulation = useRemoteControlStore((s) => s.setKeyboardGamepadEmulation);
  const rcActiveCount = Object.keys(rcActiveControllers).length;
  const isControllingThisStream =
    !isLocal && liveScreenTrack !== null && isWatching && rcControllingHost?.hostUserId === userId;
  const isImmersiveControl = isControllingThisStream && rcImmersiveMode;
  const hasRemoteMouse = isControllingThisStream && Boolean(rcControllingHost?.permissions.mouse);
  const hasRemoteKeyboard = isControllingThisStream && Boolean(rcControllingHost?.permissions.keyboard);
  const hasRemoteGamepad = isControllingThisStream && Boolean(rcControllingHost?.permissions.gamepad);
  const remoteGamepadSlot = hasRemoteGamepad ? rcControllingHost?.permissions.gamepadSlot ?? null : null;
  const [rcPopoverOpen, setRcPopoverOpen] = useState(false);
  const lastRemoteMoveAtRef = useRef(0);
  const [isPointerLocked, setIsPointerLocked] = useState(false);
  const hudRef = useRef<HTMLDivElement>(null);
  const [hudCollapsed, setHudCollapsed] = useState(false);
  const [hudPos, setHudPos] = useState<{ x: number; y: number } | null>(null);
  const hudDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    hudWidth: number;
    hudHeight: number;
  } | null>(null);

  const exitImmersiveMode = useCallback(() => {
    if (document.pointerLockElement) {
      document.exitPointerLock?.();
    }
    setRcImmersiveMode(false);
  }, [setRcImmersiveMode]);

  const stopRemoteControl = useCallback(() => {
    if (document.pointerLockElement) {
      document.exitPointerLock?.();
    }
    remoteControlManager.releaseMyControl();
  }, []);

  // Safe shortcut to exit immersive mode without stealing plain Escape from remote games
  useEffect(() => {
    if (!isImmersiveControl) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.shiftKey && !e.altKey && e.code === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        remoteControlManager.releaseViewerHeldKeys();
        exitImmersiveMode();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isImmersiveControl, exitImmersiveMode]);

  // Sync Pointer Lock state for 3D / FPS relative mouse mode
  useEffect(() => {
    const onPointerLockChange = () => {
      setIsPointerLocked(document.pointerLockElement === containerRef.current && containerRef.current !== null);
    };
    document.addEventListener('pointerlockchange', onPointerLockChange);
    return () => document.removeEventListener('pointerlockchange', onPointerLockChange);
  }, []);

  useEffect(() => {
    if (!hasRemoteMouse && document.pointerLockElement === containerRef.current) {
      document.exitPointerLock?.();
    }
  }, [hasRemoteMouse]);

  // Phase 8C/8D: capture keyboard input while viewer has approved keyboard control
  // (or optional Keyboard->Gamepad emulation when gamepad-only).
  // Never intercepts Ctrl+Alt+Escape (reserved for panic kill-switch), and avoids
  // hijacking chat text inputs while not pointer-locked.
  useEffect(() => {
    const captureKb = hasRemoteKeyboard || (hasRemoteGamepad && kbGamepadEmulation);
    if (!captureKb) return;
    const isEditableTarget = (target: EventTarget | null): boolean => {
      if (isPointerLocked) return false;
      const el = target as HTMLElement | null;
      if (!el) return false;
      const tag = el.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
      return Boolean(el.isContentEditable || el.closest?.('[contenteditable="true"]'));
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.altKey && e.code === 'Escape') return;
      if (isImmersiveControl && e.ctrlKey && e.shiftKey && !e.altKey && e.code === 'Escape') return;
      if (isEditableTarget(e.target)) return;
      if (hasRemoteKeyboard) {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) {
          remoteControlManager.sendKeyInput(userId, { code: e.code, action: 'down' });
        }
      } else if (hasRemoteGamepad && kbGamepadEmulation) {
        if (remoteControlManager.handleViewerKeyboardGamepadKey(userId, e.code, true)) {
          e.preventDefault();
          e.stopPropagation();
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.altKey && e.code === 'Escape') return;
      if (isImmersiveControl && e.ctrlKey && e.shiftKey && !e.altKey && e.code === 'Escape') return;
      if (isEditableTarget(e.target)) return;
      if (hasRemoteKeyboard) {
        e.preventDefault();
        e.stopPropagation();
        remoteControlManager.sendKeyInput(userId, { code: e.code, action: 'up' });
      } else if (hasRemoteGamepad && kbGamepadEmulation) {
        if (remoteControlManager.handleViewerKeyboardGamepadKey(userId, e.code, false)) {
          e.preventDefault();
          e.stopPropagation();
        }
      }
    };
    const onBlur = () => {
      remoteControlManager.releaseViewerHeldKeys();
      remoteControlManager.releaseViewerGamepad();
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('blur', onBlur);
      remoteControlManager.releaseViewerHeldKeys();
      remoteControlManager.releaseViewerGamepad();
    };
  }, [hasRemoteKeyboard, hasRemoteGamepad, kbGamepadEmulation, isPointerLocked, isImmersiveControl, userId]);
  const activePointers = Object.values(allPointers).filter((p) => p.streamIdentity === participant.identity);
  const contentBox = computeVideoContentBox(boxDims.w, boxDims.h, boxDims.vw, boxDims.vh);

  const clampPan = useCallback((x: number, y: number, scale: number) => {
    const el = containerRef.current;
    if (!el || scale <= 1) return { x: 0, y: 0 };
    const maxX = ((scale - 1) * el.clientWidth) / 2;
    const maxY = ((scale - 1) * el.clientHeight) / 2;
    return {
      x: Math.max(-maxX, Math.min(maxX, x)),
      y: Math.max(-maxY, Math.min(maxY, y)),
    };
  }, []);

  const resetZoom = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setIsPanning(false);
    panStartRef.current = null;
  }, []);

  useEffect(() => {
    if (!large || !liveScreenTrack || !isWatching) {
      resetZoom();
      setPointMode(false);
    }
  }, [large, liveScreenTrack, isWatching, participant.identity, resetZoom, setPointMode]);

  useEffect(() => {
    if (isImmersiveControl) {
      resetZoom();
      setPointMode(false);
      isPointDraggingRef.current = false;
      touchAimActiveRef.current = false;
      setIsDraggingPointer(false);
      updatePointingGesture(false);
      setViewersOpen(false);
      setRcPopoverOpen(false);
    } else {
      setHudCollapsed(false);
      setHudPos(null);
      hudDragRef.current = null;
    }
  }, [isImmersiveControl, resetZoom, setPointMode, updatePointingGesture]);

  useEffect(() => {
    if (!liveScreenTrack || !isWatching) {
      isPointDraggingRef.current = false;
      touchAimActiveRef.current = false;
      setIsDraggingPointer(false);
      updatePointingGesture(false);
      return;
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Shift') {
        updatePointingGesture(false);
      }
    };
    const onWindowBlur = () => {
      isPointDraggingRef.current = false;
      touchAimActiveRef.current = false;
      setIsDraggingPointer(false);
      updatePointingGesture(false);
    };
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [liveScreenTrack, isWatching, updatePointingGesture]);

  useEffect(() => {
    return () => {
      if (localPointingGestureRef.current) {
        localPointingGestureRef.current = false;
        setPointingGesture(false);
      }
    };
  }, [setPointingGesture]);

  // Track container + video natural dimensions so normalized pointers map exactly onto the object-contain video box
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const sync = () => {
      const v = videoRef.current;
      setBoxDims({
        w: el.clientWidth,
        h: el.clientHeight,
        vw: v?.videoWidth ?? 0,
        vh: v?.videoHeight ?? 0,
      });
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, [large, liveScreenTrack, isWatching, isImmersiveControl]);

  const stopHudEvent = useCallback((e: React.SyntheticEvent) => {
    e.stopPropagation();
  }, []);

  const stopHudContextMenu = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
  }, []);

  const handleHudDragPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.preventDefault();
    const hudEl = hudRef.current;
    const containerEl = containerRef.current;
    if (!hudEl || !containerEl) return;
    const hudRect = hudEl.getBoundingClientRect();
    const containerRect = containerEl.getBoundingClientRect();
    hudDragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: hudRect.left - containerRect.left,
      originY: hudRect.top - containerRect.top,
      hudWidth: hudRect.width,
      hudHeight: hudRect.height,
    };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }, []);

  const handleHudDragPointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const drag = hudDragRef.current;
    const containerEl = containerRef.current;
    if (!drag || drag.pointerId !== e.pointerId || !containerEl) return;
    const nextX = drag.originX + (e.clientX - drag.startX);
    const nextY = drag.originY + (e.clientY - drag.startY);
    const maxX = Math.max(8, containerEl.clientWidth - drag.hudWidth - 8);
    const maxY = Math.max(8, containerEl.clientHeight - drag.hudHeight - 8);
    setHudPos({
      x: Math.max(8, Math.min(maxX, nextX)),
      y: Math.max(8, Math.min(maxY, nextY)),
    });
  }, []);

  const handleHudDragPointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (hudDragRef.current?.pointerId === e.pointerId) {
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture?.(e.pointerId);
      }
      hudDragRef.current = null;
    }
  }, []);

  const sendStreamPointer = useCallback(
    (x: number, y: number, mode: StreamPointerMode) => {
      const vs = useVoiceStore.getState();
      const chId = vs.currentVoiceChannelId;
      if (chId) {
        const chPerms = useSpaceStore.getState().channelPermissions.get(chId);
        if (chPerms !== undefined && !hasPermissionBit(chPerms, PermissionBits.USE_STREAM_POINTER)) {
          return;
        }
      }
      const room = getActiveRoom();
      const senderIdentity = room?.localParticipant?.identity ?? localUser?.id ?? 'local';
      const senderName = localUser?.displayName || localUser?.username || room?.localParticipant?.name || 'You';
      const color = pointerColorForIdentity(senderIdentity);

      useStreamPointerStore.getState().upsertPointer({
        streamIdentity: participant.identity,
        senderIdentity,
        senderName,
        x,
        y,
        mode,
        color,
      });

      const sentViaP2P = !isLocal && P2PScreenShareManager.getInstance().sendPointerPing(userId, {
        type: 'pointer:ping',
        streamIdentity: participant.identity,
        x,
        y,
        mode,
        color,
      });

      if (room?.localParticipant && !sentViaP2P) {
        const bytes = encodeStreamPointer({
          type: 'stream_pointer',
          streamIdentity: participant.identity,
          x,
          y,
          mode,
          color,
        });
        room.localParticipant.publishData(bytes, { reliable: mode !== 'drag' }).catch(() => { /* ignore transient send errors */ });
      }

      // LiveKit DataChannel does not echo back to the local sender: when pointing on
      // your own stream preview, dispatch directly to the OS overlay as well.
      if (isLocal && useVoiceStore.getState().streamPointerOverlayEnabled) {
        if (mode === 'clear') {
          window.backspace?.dispatchOverlayEvent?.({ kind: 'pointer_clear' });
        } else if (window.backspace?.dispatchOverlayEvent) {
          window.backspace.dispatchOverlayEvent({
            kind: 'pointer_ping',
            x,
            y,
            senderName,
            color,
          });
        } else if (window.backspace?.showStreamPointerOverlay) {
          window.backspace.showStreamPointerOverlay({
            x,
            y,
            senderName,
            color,
          });
        }
      }
    },
    [isLocal, userId, participant.identity, localUser?.id, localUser?.displayName, localUser?.username],
  );

  const handleWheel = useCallback(
    (e: React.WheelEvent<HTMLDivElement>) => {
      if (isOverlayControlTarget(e.target)) return;
      if (hasRemoteMouse) {
        if (isPointerLocked) {
          e.preventDefault();
          e.stopPropagation();
          remoteControlManager.sendMouseInput(userId, {
            x: 0.5,
            y: 0.5,
            action: 'wheel',
            deltaY: e.deltaY,
            relative: true,
          });
          return;
        }
        const videoEl = videoRef.current;
        if (!videoEl) return;
        const norm = clientPointToNormalizedVideo(
          e.clientX,
          e.clientY,
          videoEl.getBoundingClientRect(),
          videoEl.videoWidth,
          videoEl.videoHeight,
        );
        if (norm) {
          e.preventDefault();
          e.stopPropagation();
          remoteControlManager.sendMouseInput(userId, {
            x: norm.x,
            y: norm.y,
            action: 'wheel',
            deltaY: e.deltaY,
          });
        }
        return;
      }
      if (isImmersiveControl || !large || !liveScreenTrack || !isWatching) return;
      e.preventDefault();
      const el = containerRef.current;
      if (!el) return;
      const factor = e.deltaY < 0 ? 1.2 : 1 / 1.2;
      setZoom((prevZoom) => {
        const nextZoom = Math.max(1, Math.min(6, Number((prevZoom * factor).toFixed(2))));
        if (nextZoom <= 1.02) {
          setPan({ x: 0, y: 0 });
          return 1;
        }
        const rect = el.getBoundingClientRect();
        const cursorX = e.clientX - rect.left - rect.width / 2;
        const cursorY = e.clientY - rect.top - rect.height / 2;
        const ratio = nextZoom / prevZoom;
        setPan((prevPan) =>
          clampPan(
            cursorX - (cursorX - prevPan.x) * ratio,
            cursorY - (cursorY - prevPan.y) * ratio,
            nextZoom,
          ),
        );
        return nextZoom;
      });
    },
    [hasRemoteMouse, isPointerLocked, isImmersiveControl, userId, large, liveScreenTrack, isWatching, clampPan],
  );

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!liveScreenTrack || !isWatching) return;

      // Ignore clicks on overlay buttons, open popovers, or the immersive floating HUD
      if (isOverlayControlTarget(e.target)) return;

      // Phase 8C/8D: direct remote mouse button press (left/middle/right)
      if (hasRemoteMouse) {
        if (isPointerLocked) {
          e.preventDefault();
          e.stopPropagation();
          remoteControlManager.sendMouseInput(userId, {
            x: 0.5,
            y: 0.5,
            action: 'down',
            button: e.button,
            relative: true,
          });
          return;
        }
        const videoEl = videoRef.current;
        if (!videoEl) return;
        const norm = clientPointToNormalizedVideo(
          e.clientX,
          e.clientY,
          videoEl.getBoundingClientRect(),
          videoEl.videoWidth,
          videoEl.videoHeight,
        );
        e.preventDefault();
        e.stopPropagation();
        if (!norm) return;
        remoteControlManager.sendMouseInput(userId, {
          x: norm.x,
          y: norm.y,
          action: 'down',
          button: e.button,
        });
        return;
      }

      if (isImmersiveControl) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      // Desktop Shift+click or active Point Mode: send ping immediately + allow throttled drag (~100 ms)
      if (pointMode || e.shiftKey) {
        const videoEl = videoRef.current;
        if (!videoEl) return;
        const norm = clientPointToNormalizedVideo(
          e.clientX,
          e.clientY,
          videoEl.getBoundingClientRect(),
          videoEl.videoWidth,
          videoEl.videoHeight,
        );
        if (!norm) return;
        e.preventDefault();
        e.stopPropagation();
        isPointDraggingRef.current = true;
        setIsDraggingPointer(true);
        updatePointingGesture(true);
        lastDragPingAtRef.current = Date.now();
        sendStreamPointer(norm.x, norm.y, 'ping');
        return;
      }

      if (!large || zoom <= 1) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      setIsPanning(true);
      panStartRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
    },
    [hasRemoteMouse, isPointerLocked, isImmersiveControl, userId, large, liveScreenTrack, isWatching, pointMode, zoom, pan.x, pan.y, sendStreamPointer, updatePointingGesture],
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (hasRemoteMouse) {
        if (!isPointerLocked && isOverlayControlTarget(e.target)) return;
        if (isPointerLocked) {
          const dx = e.movementX || 0;
          const dy = e.movementY || 0;
          if (dx === 0 && dy === 0) return;
          const now = Date.now();
          if (now - lastRemoteMoveAtRef.current < 8) return;
          lastRemoteMoveAtRef.current = now;
          remoteControlManager.sendMouseInput(userId, {
            x: 0.5,
            y: 0.5,
            action: 'move_rel',
            dx,
            dy,
            relative: true,
          });
          return;
        }
        const now = Date.now();
        if (now - lastRemoteMoveAtRef.current < 16) return;
        const videoEl = videoRef.current;
        if (!videoEl) return;
        const norm = clientPointToNormalizedVideo(
          e.clientX,
          e.clientY,
          videoEl.getBoundingClientRect(),
          videoEl.videoWidth,
          videoEl.videoHeight,
        );
        if (norm) {
          lastRemoteMoveAtRef.current = now;
          remoteControlManager.sendMouseInput(userId, {
            x: norm.x,
            y: norm.y,
            action: 'move',
          });
        }
        return;
      }
      if (isImmersiveControl) return;
      if (liveScreenTrack && isWatching) {
        if (e.shiftKey) {
          updatePointingGesture(true);
        } else if (!isPointDraggingRef.current && !touchAimActiveRef.current) {
          updatePointingGesture(false);
        }
      }
      if (isPointDraggingRef.current && (pointMode || e.shiftKey)) {
        const now = Date.now();
        if (now - lastDragPingAtRef.current < 100) return;
        const videoEl = videoRef.current;
        if (!videoEl) return;
        const norm = clientPointToNormalizedVideo(
          e.clientX,
          e.clientY,
          videoEl.getBoundingClientRect(),
          videoEl.videoWidth,
          videoEl.videoHeight,
        );
        if (norm) {
          lastDragPingAtRef.current = now;
          sendStreamPointer(norm.x, norm.y, 'drag');
        }
        return;
      }
      if (!isPanning || !panStartRef.current) return;
      const dx = e.clientX - panStartRef.current.x;
      const dy = e.clientY - panStartRef.current.y;
      setPan(clampPan(panStartRef.current.panX + dx, panStartRef.current.panY + dy, zoom));
    },
    [hasRemoteMouse, isPointerLocked, isImmersiveControl, userId, liveScreenTrack, isWatching, isPanning, zoom, clampPan, pointMode, sendStreamPointer, updatePointingGesture],
  );

  const handlePointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (isOverlayControlTarget(e.target)) {
        isPointDraggingRef.current = false;
        setIsDraggingPointer(false);
        updatePointingGesture(false);
        setIsPanning(false);
        panStartRef.current = null;
        return;
      }
      if (hasRemoteMouse) {
        if (isPointerLocked) {
          e.preventDefault();
          e.stopPropagation();
          remoteControlManager.sendMouseInput(userId, {
            x: 0.5,
            y: 0.5,
            action: 'up',
            button: e.button,
            relative: true,
          });
          return;
        }
        const videoEl = videoRef.current;
        if (videoEl) {
          const norm = clientPointToNormalizedVideo(
            e.clientX,
            e.clientY,
            videoEl.getBoundingClientRect(),
            videoEl.videoWidth,
            videoEl.videoHeight,
          );
          if (norm) {
            e.preventDefault();
            e.stopPropagation();
            remoteControlManager.sendMouseInput(userId, {
              x: norm.x,
              y: norm.y,
              action: 'up',
              button: e.button,
            });
          }
        }
      }
      isPointDraggingRef.current = false;
      setIsDraggingPointer(false);
      updatePointingGesture(false);
      setIsPanning(false);
      panStartRef.current = null;
    },
    [hasRemoteMouse, isPointerLocked, userId, updatePointingGesture],
  );

  const handlePointerLeave = useCallback(() => {
    if (touchAimActiveRef.current) return;
    isPointDraggingRef.current = false;
    setIsDraggingPointer(false);
    updatePointingGesture(false);
  }, [updatePointingGesture]);

  // Mobile / touch draggable crosshair handle: offset 64px above the finger, fires ping on release
  const updateTouchAimFromClient = useCallback((clientX: number, clientY: number) => {
    const el = containerRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const fingerX = Math.max(0, Math.min(rect.width, clientX - rect.left));
    const fingerY = Math.max(0, Math.min(rect.height, clientY - rect.top));
    const targetX = fingerX;
    const targetY = Math.max(8, fingerY - TOUCH_AIM_OFFSET_Y);
    const next = { fingerX, fingerY, targetX, targetY };
    setTouchAim(next);
    return { clientTargetX: rect.left + targetX, clientTargetY: rect.top + targetY };
  }, []);

  const handleAimButtonPointerDown = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      if (!large || !liveScreenTrack || !isWatching) return;
      e.stopPropagation();
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      touchAimActiveRef.current = true;
      setIsDraggingPointer(true);
      updatePointingGesture(true);
      updateTouchAimFromClient(e.clientX, e.clientY);
    },
    [large, liveScreenTrack, isWatching, updateTouchAimFromClient, updatePointingGesture],
  );

  const handleAimButtonPointerMove = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      if (!touchAimActiveRef.current) return;
      e.stopPropagation();
      updateTouchAimFromClient(e.clientX, e.clientY);
    },
    [updateTouchAimFromClient],
  );

  const handleAimButtonPointerUp = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      if (!touchAimActiveRef.current) return;
      e.stopPropagation();
      touchAimActiveRef.current = false;
      setIsDraggingPointer(false);
      updatePointingGesture(false);
      const pos = updateTouchAimFromClient(e.clientX, e.clientY);
      setTouchAim(null);
      if (!pos) return;
      const videoEl = videoRef.current;
      if (!videoEl) return;
      const norm = clientPointToNormalizedVideo(
        pos.clientTargetX,
        pos.clientTargetY,
        videoEl.getBoundingClientRect(),
        videoEl.videoWidth,
        videoEl.videoHeight,
      );
      if (norm) {
        sendStreamPointer(norm.x, norm.y, 'ping');
      }
    },
    [updateTouchAimFromClient, sendStreamPointer, updatePointingGesture],
  );

  const openContextMenu = useContextMenuStore((s) => s.open);

  const screenStat = stats?.videoTracks.find((track) =>
    track.source === 'screen_share'
    && (isLocal
      ? track.direction === 'send'
      // Matched on LiveKit identity, never on username: a replicated federated
      // user can share a username with a local one, and matching by name would
      // attribute one participant's degradation to the other.
      : track.direction === 'recv' && track.participantIdentity === participant.identity),
  );
  const healthCandidate = classifyStreamHealth({
    reconnecting: voiceConnectionStatus === 'reconnecting',
    isLocal,
    publisherConnectionQuality,
    localConnectionQuality,
    outboundReason: isLocal ? screenStat?.qualityLimitation ?? null : null,
    packetLoss: screenStat?.packetLoss ?? null,
    jitter: screenStat?.jitter ?? null,
    freezeCountDelta: screenStat?.freezeCountDelta ?? null,
  });
  const healthWarning = useStreamHealthWarning(healthCandidate, stats);

  // --- VIDEO --- prefer direct high-sharpness P2P screen track when connected;
  // otherwise use LiveKit's track.attach() for SFU adaptive stream fallback.
  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    if (p2pVideoTrack) {
      videoEl.srcObject = new MediaStream([p2pVideoTrack]);
      void videoEl.play()?.catch(() => { /* autoplay policy */ });
      return () => {
        if (videoEl.srcObject) videoEl.srcObject = null;
      };
    }
    if (liveLkScreenTrack) {
      liveLkScreenTrack.attach(videoEl);
      return () => { liveLkScreenTrack.detach(videoEl); };
    } else {
      videoEl.srcObject = null;
    }
  }, [p2pVideoTrack, liveLkScreenTrack]);

  // Quality badge (poll every 3s)
  useEffect(() => {
    if (!liveScreenTrack) {
      setQualityBadge(null);
      return;
    }
    const update = () => {
      const settings = liveScreenTrack.getSettings();
      const h = finitePositiveRounded(settings.height);
      const fps = finitePositiveRounded(settings.frameRate);
      if (h !== null && fps !== null) {
        setQualityBadge({ height: h, fps });
      } else if (h !== null) {
        setQualityBadge({ height: h, fps: null });
      } else {
        setQualityBadge(null);
      }
    };
    update();
    const interval = setInterval(update, 3000);
    return () => clearInterval(interval);
  }, [liveScreenTrack]);

  // Force re-render on track end
  const [, forceUpdate] = useState(0);
  useEffect(() => {
    if (!tile.screenTrack) return;
    const onEnded = () => forceUpdate((n) => n + 1);
    tile.screenTrack.addEventListener('ended', onEnded);
    return () => tile.screenTrack?.removeEventListener('ended', onEnded);
  }, [tile.screenTrack]);

  // --- CONTEXT MENU ---
  const handleContextMenu = useCallback(
    (e: React.MouseEvent) => {
      if ((e.target as HTMLElement | null)?.closest?.('[data-remote-immersive-hud]')) {
        e.stopPropagation();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      // While controlling mouse remotely (or in immersive mode), right-click stays isolated from stream menus.
      if (hasRemoteMouse || isImmersiveControl) return;

      const items: ContextMenuItem[] = [];

      if (isLocal) {
        // Local stream: stop, change, quality
        items.push({
          key: 'stop-streaming',
          type: 'action',
          label: t('voice:stream.stop'),
          danger: true,
          icon: React.createElement('svg', { width: 14, height: 14, viewBox: '0 0 24 24', fill: 'currentColor', className: 'flex-shrink-0' },
            React.createElement('path', { d: 'M21 3H3c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h7v2H8v2h8v-2h-2v-2h7c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm0 14H3V5h18v12z' }),
            React.createElement('line', { x1: 4, y1: 4, x2: 20, y2: 20, stroke: 'currentColor', strokeWidth: 2 }),
          ),
          onClick: async () => {
            const room = getActiveRoom();
            if (room) {
              await stopScreenShare(room);
            }
          },
        });
        items.push({
          key: 'change-stream',
          type: 'action',
          label: t('voice:stream.change'),
          icon: React.createElement('svg', { width: 14, height: 14, viewBox: '0 0 24 24', fill: 'currentColor', className: 'flex-shrink-0' },
            React.createElement('path', { d: 'M17.65 6.35C16.2 4.9 14.21 4 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08c-.82 2.33-3.04 4-5.65 4-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z' }),
          ),
          onClick: async () => {
            const room = getActiveRoom();
            if (room) {
              await changeScreenShare(room);
            }
          },
        });
        items.push({ key: 'quality-sep', type: 'separator' });
        items.push({
          key: 'stream-quality',
          type: 'custom',
          render: () => React.createElement(StreamQualityItem),
        });
      } else {
        // Remote stream: watch/unwatch, mute, volume, attenuation
        const currentIsWatching = useVoiceStore.getState().watchingStreams.has(userId);
        const identity = participant.identity;

        if (currentIsWatching) {
          items.push({
            key: 'stop-watching',
            type: 'action',
            label: t('voice:stream.stopWatching'),
            icon: React.createElement('svg', { width: 14, height: 14, viewBox: '0 0 24 24', fill: 'currentColor', className: 'flex-shrink-0' },
              React.createElement('path', { d: 'M12 7c2.76 0 5 2.24 5 5 0 .65-.13 1.26-.36 1.83l2.92 2.92c1.51-1.26 2.7-2.89 3.43-4.75-1.73-4.39-6-7.5-11-7.5-1.4 0-2.74.25-3.98.7l2.16 2.16C10.74 7.13 11.35 7 12 7zM2 4.27l2.28 2.28.46.46C3.08 8.3 1.78 10.02 1 12c1.73 4.39 6 7.5 11 7.5 1.55 0 3.03-.3 4.38-.84l.42.42L19.73 22 21 20.73 3.27 3 2 4.27zM7.53 9.8l1.55 1.55c-.05.21-.08.43-.08.65 0 1.66 1.34 3 3 3 .22 0 .44-.03.65-.08l1.55 1.55c-.67.33-1.41.53-2.2.53-2.76 0-5-2.24-5-5 0-.79.2-1.53.53-2.2zm4.31-.78l3.15 3.15.02-.16c0-1.66-1.34-3-3-3l-.17.01z' }),
            ),
            onClick: () => {
              useVoiceStore.getState().unwatchStream(userId);
              setStreamSubscription(getActiveRoom(), identity, false);
              handleViewerWatchToggle({ userId, identity }, false);
            },
          });
          const rcState = useRemoteControlStore.getState();
          if (rcState.controllingHost?.hostUserId === userId) {
            items.push({
              key: 'release-remote-control',
              type: 'action',
              label: t('voice:remoteControl.releaseControl'),
              danger: true,
              onClick: () => remoteControlManager.releaseMyControl(),
            });
          } else if (rcState.outgoingRequest?.hostUserId === userId) {
            items.push({
              key: 'cancel-remote-control',
              type: 'action',
              label: t('voice:remoteControl.cancelRequest'),
              onClick: () => remoteControlManager.cancelOutgoingRequest(),
            });
          } else {
            items.push({
              key: 'request-remote-control',
              type: 'action',
              label: t('voice:remoteControl.requestButton'),
              onClick: () => setRcPopoverOpen(true),
            });
          }
        } else {
          items.push({
            key: 'watch-stream',
            type: 'action',
            label: t('voice:stream.watch'),
            icon: React.createElement('svg', { width: 14, height: 14, viewBox: '0 0 24 24', fill: 'currentColor', className: 'flex-shrink-0' },
              React.createElement('path', { d: 'M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z' }),
            ),
            onClick: () => {
              useVoiceStore.getState().watchStream(userId);
              setStreamSubscription(getActiveRoom(), identity, true);
              handleViewerWatchToggle({ userId, identity }, true);
            },
          });
        }

        items.push({ key: 'watch-sep', type: 'separator' });

        // Mute Stream checkbox
        items.push({
          key: 'mute-stream',
          type: 'checkbox',
          label: t('voice:stream.mute'),
          subscribe: useVoiceStore.subscribe,
          getChecked: () => useVoiceStore.getState().streamMutes.get(userId) ?? false,
          onChange: (checked) => useVoiceStore.getState().setStreamMute(userId, checked),
        });

        items.push({ key: 'vol-sep', type: 'separator' });

        // Stream volume slider
        items.push({
          key: 'stream-volume',
          type: 'custom',
          render: () => React.createElement(StreamVolumeItem, { userId }),
        });

        // Synchronized A/V stream buffer slider
        items.push({
          key: 'stream-buffer',
          type: 'custom',
          render: () => React.createElement(StreamBufferItem),
        });

        items.push({ key: 'attenuation-sep', type: 'separator' });

        // Stream attenuation controls
        items.push({
          key: 'stream-attenuation',
          type: 'custom',
          render: () => React.createElement(StreamAttenuationItem),
        });
      }

      const canPinStream = Boolean(
        tile.screenTrack?.readyState === 'live'
        || useP2PScreenShareStore.getState().inboundStreams[userId]?.videoTrack?.readyState === 'live',
      );
      if (canPinStream) {
        items.push({ key: 'pin-stream-sep', type: 'separator' });
        items.push({
          key: 'pin-stream-popup',
          type: 'action',
          label: t('voice:popout.pinStream'),
          icon: React.createElement(
            'svg',
            { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2 },
            React.createElement('path', { strokeLinecap: 'round', strokeLinejoin: 'round', d: 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6' }),
            React.createElement('polyline', { strokeLinecap: 'round', strokeLinejoin: 'round', points: '15 3 21 3 21 9' }),
            React.createElement('line', { strokeLinecap: 'round', strokeLinejoin: 'round', x1: 10, y1: 14, x2: 21, y2: 3 }),
          ),
          onClick: () => {
            useVoicePopoutStore.getState().pinTile({
              key: `${participant.identity}:stream`,
              kind: 'stream',
              identity: participant.identity,
              userId,
              title: `${displayName} — ${t('voice:badges.live')}`,
            });
          },
        });
      }

      openContextMenu({ x: e.clientX, y: e.clientY }, items);
    },
    [hasRemoteMouse, tile.screenTrack, displayName, isImmersiveControl, isLocal, userId, participant.identity, openContextMenu, t],
  );

  const handleWatch = useCallback(() => {
    useVoiceStore.getState().watchStream(userId);
    setStreamSubscription(getActiveRoom(), participant.identity, true);
    handleViewerWatchToggle({ userId, identity: participant.identity }, true);
  }, [userId, participant.identity]);

  const hasVideo = liveScreenTrack !== null;
  const isPointingActive = hasVideo && isWatching && (pointMode || isPointingGesture);
  const isDraggingPoint = isDraggingPointer || Boolean(touchAim);
  const toolbarPinned = chromeVisible || viewersOpen || rcPopoverOpen || pointMode || isControllingThisStream || (isLocal && rcActiveCount > 0);

  const overlayFade = chromeVisible ? 'opacity-100' : 'opacity-0 pointer-events-none';
  const passiveOverlayFade = isPointingActive ? 'opacity-0 pointer-events-none' : overlayFade;
  const toolbarPositionClass = !large
    ? 'top-2 left-2 z-20'
    : toolbarPlacement === 'bottom'
      ? fullscreen
        ? 'bottom-24 left-3 z-30'
        : 'bottom-11 left-3 z-20'
      : fullscreen
        ? 'top-14 left-3 z-30'
        : 'top-3 left-3 z-20';
  const toolbarMaxWidthClass = large ? 'max-w-[calc(100%-7.5rem)]' : 'max-w-[calc(100%-1.5rem)]';
  const toolbarVisibilityClass = isDraggingPoint
    ? 'opacity-15 pointer-events-none'
    : !toolbarPinned
      ? 'opacity-0 pointer-events-none'
      : isPointingActive
        ? 'opacity-45 hover:opacity-100 focus-within:opacity-100'
        : 'opacity-100';
  const popoverPlacement = toolbarPlacement === 'bottom' ? 'top' : 'bottom';

  return (
    <div
      ref={containerRef}
      data-context-menu
      data-testid={isImmersiveControl ? 'immersive-stream-tile' : undefined}
      className={`${
        isImmersiveControl
          ? 'fixed inset-0 z-[200] bg-black rounded-none ring-0'
          : `relative h-full w-full ${
              edgeToEdge
                ? 'bg-black rounded-none ring-0'
                : isControllingThisStream
                  ? 'bg-surface-base rounded-xl ring-2 ring-accent-mint'
                  : isLocal && rcActiveCount > 0
                    ? 'bg-surface-base rounded-xl ring-2 ring-accent-rose'
                    : 'bg-surface-base rounded-xl ring-1 ring-white/[0.06] hover:ring-white/10'
            }`
      } overflow-hidden flex items-center justify-center group transition-all duration-200 ${
        isControllingThisStream
          ? 'cursor-default select-none touch-none'
          : large && hasVideo && isWatching
            ? pointMode
              ? 'cursor-crosshair select-none touch-none'
              : zoom > 1
                ? (isPanning ? 'cursor-grabbing select-none' : 'cursor-grab select-none')
                : ''
            : ''
      }`}
      onContextMenu={handleContextMenu}
      onClick={(e) => {
        if (isControllingThisStream && !isOverlayControlTarget(e.target)) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        if (e.shiftKey || pointMode) {
          e.stopPropagation();
          e.preventDefault();
        }
      }}
      onAuxClick={(e) => {
        if (isControllingThisStream && !isOverlayControlTarget(e.target)) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
      onWheel={handleWheel}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onPointerLeave={handlePointerLeave}
      onDoubleClick={(e) => {
        if (isControllingThisStream && !isOverlayControlTarget(e.target)) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        if (large && !pointMode && zoom > 1) resetZoom();
      }}
    >
      {hasVideo && isWatching ? (
        <div
          style={
            !isImmersiveControl && large && zoom > 1
              ? {
                  transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                  transformOrigin: 'center center',
                  transition: isPanning ? 'none' : 'transform 80ms ease-out',
                }
              : undefined
          }
          className="relative w-full h-full"
        >
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            onLoadedMetadata={(e) => {
              const v = e.currentTarget;
              const el = containerRef.current;
              if (el) setBoxDims({ w: el.clientWidth, h: el.clientHeight, vw: v.videoWidth, vh: v.videoHeight });
            }}
            onResize={(e) => {
              const v = e.currentTarget;
              const el = containerRef.current;
              if (el) setBoxDims({ w: el.clientWidth, h: el.clientHeight, vw: v.videoWidth, vh: v.videoHeight });
            }}
            className="w-full h-full object-contain bg-black"
          />

          {/* Temporary point-on-stream markers (synced via LiveKit DataChannel) */}
          {activePointers.length > 0 && contentBox.width > 0 && contentBox.height > 0 && (
            <div className="absolute inset-0 pointer-events-none overflow-hidden">
              {activePointers.map((ptr) => {
                const leftPx = contentBox.left + ptr.x * contentBox.width;
                const topPx = contentBox.top + ptr.y * contentBox.height;
                const isClearing = ptr.mode === 'clear';
                return (
                  <div
                    key={`${ptr.id}-${ptr.pulseKey}`}
                    style={{ left: `${leftPx}px`, top: `${topPx}px` }}
                    className={`absolute -translate-x-1/2 -translate-y-1/2 transition-opacity duration-300 ${
                      isClearing ? 'opacity-0' : 'opacity-100'
                    }`}
                  >
                    {/* Subtle animated ping ring */}
                    <span
                      style={{ borderColor: ptr.color }}
                      className="absolute inset-0 -m-1.5 rounded-full border animate-ping opacity-50"
                    />
                    {/* Discreet target reticle */}
                    <span
                      style={{ borderColor: ptr.color, backgroundColor: `${ptr.color}22` }}
                      className="relative flex items-center justify-center w-4 h-4 rounded-full border-[1.5px] shadow"
                    >
                      <span
                        style={{ backgroundColor: ptr.color }}
                        className="w-1.5 h-1.5 rounded-full"
                      />
                    </span>
                    {/* Compact sender label */}
                    <span
                      style={{ borderColor: `${ptr.color}77` }}
                      className="absolute left-1/2 top-full mt-1 -translate-x-1/2 whitespace-nowrap px-1.5 py-0.5 rounded-full bg-black/80 border text-[10px] font-medium text-white shadow"
                    >
                      {ptr.senderName}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div data-testid="stream-tile-placeholder" className={`w-full h-full min-h-0 flex items-center justify-center bg-surface-channel ${large ? 'px-4 py-6' : 'px-4 pt-9 pb-3'}`}>
          <div className={large ? 'flex flex-col items-center gap-3 min-w-0' : 'flex w-full max-w-[280px] min-w-0 items-center gap-3'}>
            <div className="relative flex-shrink-0">
              <Avatar src={avatar} name={displayName} size={large ? 80 : 44} userId={avatarUserId} user={user ?? undefined} />
            </div>
            <div className={`${large ? 'text-center' : 'text-left flex-1'} min-w-0`}>
              <p className={`text-txt-primary font-semibold ${large ? 'text-sm' : 'text-xs leading-tight line-clamp-2'}`}>
                {t('voice:stream.isStreaming', { name: displayName })}
              </p>
              {!isLocal && (
                <button
                  onClick={handleWatch}
                  aria-label={t('voice:stream.watch')}
                  className={`${large ? 'mt-2 px-4 py-1.5' : 'mt-2 w-full min-h-7 px-3 py-1 text-[11px]'} whitespace-nowrap bg-accent-primary hover:bg-accent-primary/80 rounded text-white font-semibold transition-colors`}
                >
                  {t(large ? 'voice:stream.watch' : 'voice:stream.watchShort')}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Floating Immersive Remote Control Pill — draggable & collapsible */}
      {isImmersiveControl && (
        <div
          ref={hudRef}
          data-testid="remote-immersive-hud"
          data-remote-immersive-hud=""
          role="region"
          aria-label={t('voice:remoteControl.immersiveHudLabel')}
          style={hudPos ? { left: `${hudPos.x}px`, top: `${hudPos.y}px` } : undefined}
          onPointerDown={stopHudEvent}
          onPointerMove={stopHudEvent}
          onPointerUp={stopHudEvent}
          onPointerCancel={stopHudEvent}
          onClick={stopHudEvent}
          onDoubleClick={stopHudEvent}
          onAuxClick={stopHudEvent}
          onWheel={stopHudEvent}
          onContextMenu={stopHudContextMenu}
          className={`absolute ${hudPos ? '' : 'top-2 left-1/2 -translate-x-1/2'} z-40 max-w-[calc(100%-1rem)] opacity-55 hover:opacity-100 focus-within:opacity-100 transition-opacity bg-surface-elevated/95 border border-border-soft shadow-2xl rounded-2xl px-2.5 py-1 flex flex-wrap items-center justify-center gap-1.5 select-none`}
        >
          <div
            data-testid="remote-immersive-hud-drag"
            title={t('voice:remoteControl.immersiveDragHint')}
            onPointerDown={handleHudDragPointerDown}
            onPointerMove={handleHudDragPointerMove}
            onPointerUp={handleHudDragPointerUp}
            onPointerCancel={handleHudDragPointerUp}
            className="flex items-center gap-1.5 cursor-grab active:cursor-grabbing touch-none pr-0.5"
          >
            <svg width="10" height="14" viewBox="0 0 10 14" fill="currentColor" className="text-txt-tertiary flex-shrink-0" aria-hidden="true">
              <circle cx="3" cy="3" r="1.2" />
              <circle cx="7" cy="3" r="1.2" />
              <circle cx="3" cy="7" r="1.2" />
              <circle cx="7" cy="7" r="1.2" />
              <circle cx="3" cy="11" r="1.2" />
              <circle cx="7" cy="11" r="1.2" />
            </svg>
            <span className="w-2 h-2 rounded-full bg-accent-mint flex-shrink-0" aria-hidden="true" />
            <span className="text-xs font-semibold text-txt-primary max-w-[120px] truncate">
              {displayName}
            </span>
            {remoteGamepadSlot && (
              <span className="px-1.5 py-0.5 rounded-full bg-accent-mint/20 text-accent-mint text-[10px] font-bold tabular-nums flex-shrink-0">
                {t('voice:remoteControl.gamepadSlotShort', { slot: remoteGamepadSlot })}
              </span>
            )}
          </div>

          {!hudCollapsed && (
            <>
              {hasRemoteMouse && (
                <button
                  type="button"
                  onClick={() => {
                    if (document.pointerLockElement === containerRef.current) {
                      document.exitPointerLock?.();
                    } else {
                      containerRef.current?.requestPointerLock?.();
                    }
                  }}
                  title={t('voice:remoteControl.relativeMouseHint')}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border transition-colors cursor-pointer flex-shrink-0 ${
                    isPointerLocked
                      ? 'bg-accent-primary text-white border-white/25'
                      : 'bg-surface-channel hover:bg-interactive-hover text-txt-primary border-border-soft'
                  }`}
                >
                  <span>{isPointerLocked ? t('voice:remoteControl.relativeMouseLocked') : t('voice:remoteControl.relativeMouseToggle')}</span>
                </button>
              )}

              {hasRemoteGamepad && !hasRemoteKeyboard && (
                <button
                  type="button"
                  onClick={() => setKbGamepadEmulation(!kbGamepadEmulation)}
                  aria-pressed={kbGamepadEmulation}
                  title={t('voice:remoteControl.keyboardGamepadHint')}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border transition-colors cursor-pointer flex-shrink-0 ${
                    kbGamepadEmulation
                      ? 'bg-accent-primary text-white border-white/25'
                      : 'bg-surface-channel hover:bg-interactive-hover text-txt-primary border-border-soft'
                  }`}
                >
                  <span>{t('voice:remoteControl.keyboardGamepadToggle')}</span>
                </button>
              )}

              <button
                type="button"
                data-testid="exit-immersive-control-btn"
                onClick={exitImmersiveMode}
                title={t('voice:remoteControl.immersiveExitHint')}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-surface-channel hover:bg-interactive-hover text-txt-primary border border-border-soft transition-colors cursor-pointer flex-shrink-0"
              >
                <span>{t('voice:remoteControl.immersiveExit')}</span>
              </button>

              <button
                type="button"
                data-testid="stop-remote-control-btn"
                onClick={stopRemoteControl}
                title={t('voice:remoteControl.releaseControl')}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-accent-rose hover:bg-accent-rose/90 text-white transition-colors cursor-pointer flex-shrink-0"
              >
                <span>{t('voice:remoteControl.immersiveStopControl')}</span>
              </button>
            </>
          )}

          <button
            type="button"
            data-testid="toggle-immersive-hud-btn"
            onClick={() => setHudCollapsed((prev) => !prev)}
            aria-expanded={!hudCollapsed}
            aria-label={hudCollapsed ? t('voice:remoteControl.immersiveExpand') : t('voice:remoteControl.immersiveCollapse')}
            title={hudCollapsed ? t('voice:remoteControl.immersiveExpand') : t('voice:remoteControl.immersiveCollapse')}
            className="w-6 h-6 rounded-full flex items-center justify-center text-txt-secondary hover:text-txt-primary hover:bg-interactive-hover transition-colors cursor-pointer flex-shrink-0"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              {hudCollapsed
                ? <path d="M7 10l5 5 5-5z" />
                : <path d="M7 14l5-5 5 5z" />
              }
            </svg>
          </button>
        </div>
      )}

      {/* Compact strip thumbnail: clean micro LIVE pill only, no toolbar clutter */}
      {!isImmersiveControl && compact && (
        <div className="absolute top-1.5 left-1.5 z-10 px-1.5 py-0.5 bg-accent-rose/90 rounded text-[9px] font-bold text-white uppercase tracking-wide pointer-events-none shadow">
          {t('voice:badges.live')}
        </div>
      )}

      {/* LIVE badge + Viewers badge + (when focused) Point-on-stream + Remote control + Dock flip */}
      {!isImmersiveControl && !compact && (
      <div
        data-testid="stream-toolbar"
        {...(fullscreen ? { [VOICE_CHROME_ATTR]: '' } : {})}
        onPointerDown={(e) => e.stopPropagation()}
        onPointerUp={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        className={`absolute ${toolbarPositionClass} ${toolbarMaxWidthClass} rounded-xl bg-black/75 backdrop-blur-md border border-white/15 ${large ? 'px-2 py-1 gap-1.5' : 'px-1.5 py-0.5 gap-1'} shadow-lg flex items-center flex-wrap transition-opacity duration-300 ease-out ${toolbarVisibilityClass}`}
      >
        {!isPointingActive && (
          <div className="px-1.5 py-0.5 bg-accent-rose rounded text-[11px] font-bold text-white uppercase tracking-wide">
            {t('voice:badges.live')}
          </div>
        )}
        {!isPointingActive && activeP2PMetrics && (
          <div
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-accent-mint/20 border border-accent-mint/40 text-accent-mint text-[10px] font-semibold tabular-nums"
            title={t('voice:streamSettings.p2pDirect.badgeTitle')}
          >
            {/* i18n-check: allow-literal "P2P" is the protocol acronym */}
            <span>P2P</span>
            {large && activeP2PMetrics.route !== 'unknown' && (
              <span>
                • {t(`voice:streamSettings.p2pDirect.route.${activeP2PMetrics.route}`)}
              </span>
            )}
            {large && activeP2PMetrics.rttMs !== null && (
              <span>
                {/* i18n-check: allow-literal SI millisecond unit */}
                • {`${activeP2PMetrics.rttMs}ms`}
              </span>
            )}
            {large && activeP2PMetrics.bitrateKbps !== null && activeP2PMetrics.bitrateKbps > 0 && (
              <span>
                {/* i18n-check: allow-literal bitrate unit */}
                • {`${(activeP2PMetrics.bitrateKbps / 1000).toFixed(1)} Mbps`}
              </span>
            )}
          </div>
        )}
        {!isPointingActive && (isLocal || watcherList.length > 0) && (
          <div className="relative">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setViewersOpen((prev) => !prev);
              }}
              title={t('voice:stream.viewersTitle', { n: watcherList.length })}
              aria-label={t('voice:stream.viewersTitle', { n: watcherList.length })}
              aria-expanded={viewersOpen}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-black/75 hover:bg-black/90 border border-white/15 text-[11px] font-semibold text-white/95 tabular-nums transition-colors cursor-pointer"
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
                <circle cx="12" cy="12" r="3" />
              </svg>
              <span>{watcherList.length}</span>
            </button>
            {viewersOpen && (
              <div
                onClick={(e) => e.stopPropagation()}
                className={`absolute left-0 ${toolbarPlacement === 'bottom' ? 'bottom-full mb-1.5' : 'top-full mt-1.5'} z-30 min-w-[180px] max-w-[240px] rounded-lg glass shadow-xl p-2 space-y-1.5`}
              >
                <div className="text-[10px] font-semibold uppercase tracking-wider text-txt-tertiary px-1">
                  {t('voice:stream.viewersHeading', { n: watcherList.length })}
                </div>
                {watcherList.length === 0 ? (
                  <div className="text-xs text-txt-tertiary px-1 py-1">
                    {t('voice:stream.noViewers')}
                  </div>
                ) : (
                  <div className="space-y-1 max-h-40 overflow-y-auto scrollbar-thin">
                    {watcherList.map((w) => (
                      <StreamWatcherRow key={w.identity} participant={w} />
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
        {(large || pointMode || isControllingThisStream) && hasVideo && isWatching && !isPointingActive && (
          <span className="w-px h-3.5 bg-white/15 mx-0.5 flex-shrink-0" aria-hidden="true" />
        )}
        {(large || pointMode) && hasVideo && isWatching && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (!pointMode) {
                setViewersOpen(false);
                setRcPopoverOpen(false);
              }
              togglePointMode();
            }}
            title={t('voice:stream.pointModeHint')}
            aria-pressed={pointMode}
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold border transition-colors ${
              pointMode
                ? 'bg-accent-primary border-accent-primary text-white'
                : 'bg-black/75 hover:bg-black/90 border-white/15 text-white/90'
            }`}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
              <circle cx="12" cy="12" r="7" />
              <circle cx="12" cy="12" r="2" fill="currentColor" />
              <path strokeLinecap="round" d="M12 2v3M12 19v3M2 12h3M19 12h3" />
            </svg>
            <span>{t('voice:stream.pointMode')}</span>
          </button>
        )}
        {(large || isControllingThisStream) && !isPointingActive && !isLocal && hasVideo && isWatching && (
          rcControllingHost?.hostUserId === userId ? (
            <>
              {large && hasRemoteMouse && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (document.pointerLockElement === containerRef.current) {
                      document.exitPointerLock?.();
                    } else {
                      containerRef.current?.requestPointerLock?.();
                    }
                  }}
                  title={t('voice:remoteControl.relativeMouseHint')}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold whitespace-nowrap flex-shrink-0 border transition-colors cursor-pointer ${
                    isPointerLocked
                      ? 'bg-accent-primary text-white border-white/25'
                      : 'bg-black/75 hover:bg-black/90 text-white/90 border-white/15'
                  }`}
                >
                  <span>{isPointerLocked ? t('voice:remoteControl.relativeMouseLocked') : t('voice:remoteControl.relativeMouseToggle')}</span>
                </button>
              )}
              {large && hasRemoteGamepad && !hasRemoteKeyboard && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setKbGamepadEmulation(!kbGamepadEmulation);
                  }}
                  aria-pressed={kbGamepadEmulation}
                  title={t('voice:remoteControl.keyboardGamepadHint')}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold whitespace-nowrap flex-shrink-0 border transition-colors cursor-pointer ${
                    kbGamepadEmulation
                      ? 'bg-accent-primary text-white border-white/25'
                      : 'bg-black/75 hover:bg-black/90 text-white/90 border-white/15'
                  }`}
                >
                  <span>{t('voice:remoteControl.keyboardGamepadToggle')}</span>
                </button>
              )}
              <button
                type="button"
                data-testid="enter-immersive-control-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  useVoiceStore.getState().setFocusedParticipant(`${participant.identity}:stream`);
                  setRcImmersiveMode(true);
                }}
                title={t('voice:remoteControl.immersiveEnterHint')}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold whitespace-nowrap flex-shrink-0 bg-accent-primary/90 hover:bg-accent-primary text-white border border-white/20 transition-colors cursor-pointer"
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M8 3H5a2 2 0 00-2 2v3m18 0V5a2 2 0 00-2-2h-3m0 18h3a2 2 0 002-2v-3M3 16v3a2 2 0 002 2h3" />
                </svg>
                <span>{t('voice:remoteControl.immersiveEnter')}</span>
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  remoteControlManager.releaseMyControl();
                }}
                title={t('voice:remoteControl.releaseControl')}
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-semibold whitespace-nowrap flex-shrink-0 bg-accent-mint/90 hover:bg-accent-mint text-black border border-white/20 transition-colors cursor-pointer"
              >
                {remoteGamepadSlot && (
                  <span className="px-1 rounded bg-black/20 text-[10px] font-bold tabular-nums">
                    {t('voice:remoteControl.gamepadSlotShort', { slot: remoteGamepadSlot })}
                  </span>
                )}
                <span>{t('voice:remoteControl.controlActiveBadge')}</span>
              </button>
            </>
          ) : rcOutgoingRequest?.hostUserId === userId ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                remoteControlManager.cancelOutgoingRequest();
              }}
              title={t('voice:remoteControl.cancelRequest')}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-accent-amber/85 hover:bg-accent-amber text-black border border-white/20 animate-pulse transition-colors cursor-pointer"
            >
              <span>{t('voice:remoteControl.requestPending')}</span>
            </button>
          ) : (
            <div className="relative">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setRcPopoverOpen((prev) => !prev);
                }}
                aria-expanded={rcPopoverOpen}
                title={
                  rcHostAvailability?.allowRequests === false
                    ? t('voice:remoteControl.requestsDisabledHint', { name: displayName })
                    : t('voice:remoteControl.requestButton')
                }
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold border transition-colors cursor-pointer ${
                  rcPopoverOpen
                    ? 'bg-accent-primary border-accent-primary text-white'
                    : rcHostAvailability?.allowRequests === false
                      ? 'bg-black/55 hover:bg-black/75 border-white/10 text-white/60'
                      : 'bg-black/75 hover:bg-black/90 border-white/15 text-white/95'
                }`}
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" aria-hidden="true">
                  <rect x="2" y="6" width="20" height="12" rx="6" />
                  <path d="M8 10v4M6 12h4M15 11h.01M17 13h.01" strokeLinecap="round" />
                </svg>
                <span>{t('voice:remoteControl.requestButton')}</span>
              </button>
              {rcPopoverOpen && (
                <RemoteControlViewerPopover
                  hostUserId={userId}
                  hostName={displayName}
                  hostAllowRequests={rcHostAvailability?.allowRequests}
                  occupiedSlots={rcHostAvailability?.occupiedGamepadSlots}
                  placement={popoverPlacement}
                  onClose={() => setRcPopoverOpen(false)}
                />
              )}
            </div>
          )
        )}
        {(large || rcActiveCount > 0) && !isPointingActive && isLocal && hasVideo && (
          <div className="relative flex items-center gap-1.5">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setRcPopoverOpen((prev) => !prev);
              }}
              aria-expanded={rcPopoverOpen}
              title={t('voice:remoteControl.hostPopoverTitle')}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold border transition-colors cursor-pointer ${
                rcPopoverOpen || rcActiveCount > 0
                  ? 'bg-accent-primary border-accent-primary text-white'
                  : rcAllowRequests
                    ? 'bg-black/75 hover:bg-black/90 border-accent-mint/40 text-white/95'
                    : 'bg-black/65 hover:bg-black/85 border-white/15 text-white/75'
              }`}
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" aria-hidden="true">
                <rect x="2" y="6" width="20" height="12" rx="6" />
                <path d="M8 10v4M6 12h4M15 11h.01M17 13h.01" strokeLinecap="round" />
              </svg>
              <span>
                {rcActiveCount > 0
                  ? t('voice:remoteControl.hostButtonCount', { n: rcActiveCount })
                  : t('voice:remoteControl.hostButton')}
              </span>
            </button>
            {rcPopoverOpen && (
              <RemoteControlHostPopover
                watchers={watcherList}
                placement={popoverPlacement}
                onClose={() => setRcPopoverOpen(false)}
              />
            )}
            {rcActiveCount > 0 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  remoteControlManager.triggerKillSwitch();
                }}
                title={t('voice:remoteControl.panicButton')}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-accent-rose hover:bg-accent-rose/90 border border-white/20 text-white transition-colors cursor-pointer"
              >
                <span>{t('voice:remoteControl.panicButton')}</span>
              </button>
            )}
          </div>
        )}
        {!isPointingActive && large && hasVideo && isWatching && zoom > 1 && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); resetZoom(); }}
            title={t('voice:stream.resetZoom')}
            className="px-2 py-0.5 bg-black/75 hover:bg-black/90 border border-white/15 rounded text-[11px] font-semibold text-white tabular-nums transition-colors"
          >
            {/* i18n-check: allow-literal "2.0x" is a numeric zoom factor */}
            {zoom.toFixed(1)}x
          </button>
        )}
        {large && hasVideo && isWatching && (
          <button
            type="button"
            data-testid="pin-stream-popup-btn"
            onClick={(e) => {
              e.stopPropagation();
              useVoicePopoutStore.getState().pinTile({
                key: `${participant.identity}:stream`,
                kind: 'stream',
                identity: participant.identity,
                userId,
                title: `${displayName} — ${t('voice:badges.live')}`,
              });
            }}
            title={t('voice:popout.pinStream')}
            aria-label={t('voice:popout.pinStream')}
            className="inline-flex items-center justify-center w-6 h-5 rounded bg-white/10 hover:bg-white/20 border border-white/15 text-white/85 hover:text-white transition-colors cursor-pointer"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
              <polyline points="15 3 21 3 21 9" />
              <line x1="10" y1="14" x2="21" y2="3" />
            </svg>
          </button>
        )}
        {large && hasVideo && isWatching && (
          <button
            type="button"
            data-testid="flip-stream-toolbar-btn"
            onClick={(e) => {
              e.stopPropagation();
              toggleToolbarPlacement();
            }}
            title={toolbarPlacement === 'top' ? t('voice:soundboard.moveDown') : t('voice:soundboard.moveUp')}
            aria-label={toolbarPlacement === 'top' ? t('voice:soundboard.moveDown') : t('voice:soundboard.moveUp')}
            className="inline-flex items-center justify-center w-6 h-5 rounded bg-white/10 hover:bg-white/20 border border-white/15 text-white/85 hover:text-white transition-colors cursor-pointer"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              {toolbarPlacement === 'top' ? (
                <>
                  <path d="M12 5v14" />
                  <path d="m19 12-7 7-7-7" />
                </>
              ) : (
                <>
                  <path d="M12 19V5" />
                  <path d="m5 12 7-7 7 7" />
                </>
              )}
            </svg>
          </button>
        )}
      </div>
      )}

      {/* Stream status — in focus mode this is the visual peer of the Grid
          action: same top edge, height, radius, and surface treatment. */}
      {!isImmersiveControl && !compact && (healthWarning || (qualityBadge && hasVideo)) && (
        <div className={`absolute ${fullscreen ? 'top-14' : 'top-2'} left-20 ${large ? 'right-24' : 'right-2'} flex items-start justify-end gap-1.5 pointer-events-none transition-opacity duration-300 ease-out ${passiveOverlayFade}`}>
          {healthWarning && (
            <div className={`${large ? 'h-7 rounded-lg' : 'rounded'} min-w-0 max-w-full px-2 bg-black/75 border border-status-idle/40 flex items-center text-[10px] leading-[15px] text-white/90 truncate`}>
              {t(STREAM_HEALTH_KEYS[healthWarning])}
            </div>
          )}
          {qualityBadge && hasVideo && (
            <div data-testid="stream-quality-badge" className={`${large ? 'h-7 px-3 rounded-lg' : 'px-1.5 py-0.5 rounded'} flex-shrink-0 bg-black/60 flex items-center text-[10px] font-bold text-white/70 uppercase tracking-wide ${isPointingActive ? 'opacity-0' : ''}`}>
              {qualityBadge.fps !== null
                ? t('voice:stream.qualityValue', { height: qualityBadge.height, fps: qualityBadge.fps })
                // i18n-check: allow-literal "720p" is the format's name and reads the same in every language
                : <>{qualityBadge.height}p</>}
            </div>
          )}
        </div>
      )}

      {/* Draggable offset-crosshair aim overlay while dragging from the mobile aim handle */}
      {!isImmersiveControl && touchAim && (
        <div className="absolute inset-0 pointer-events-none z-20">
          <svg className="absolute inset-0 w-full h-full">
            <line
              x1={touchAim.fingerX}
              y1={touchAim.fingerY}
              x2={touchAim.targetX}
              y2={touchAim.targetY}
              stroke="#a78bfa"
              strokeWidth="2"
              strokeDasharray="4 3"
            />
          </svg>
          {/* Crosshair target (64px above the finger) */}
          <div
            style={{ left: `${touchAim.targetX}px`, top: `${touchAim.targetY}px` }}
            className="absolute -translate-x-1/2 -translate-y-1/2 w-8 h-8 rounded-full border-2 border-accent-primary bg-accent-primary/20 flex items-center justify-center shadow-lg"
          >
            <span className="w-2 h-2 rounded-full bg-accent-primary" />
          </div>
          {/* Finger grip indicator */}
          <div
            style={{ left: `${touchAim.fingerX}px`, top: `${touchAim.fingerY}px` }}
            className="absolute -translate-x-1/2 -translate-y-1/2 w-5 h-5 rounded-full border border-white/60 bg-black/50"
          />
        </div>
      )}

      {/* Draggable mobile/touch aim handle — bottom right (offset crosshair fires ping on release) */}
      {!isImmersiveControl && large && hasVideo && isWatching && (
        <button
          type="button"
          onPointerDown={handleAimButtonPointerDown}
          onPointerMove={handleAimButtonPointerMove}
          onPointerUp={handleAimButtonPointerUp}
          onPointerCancel={handleAimButtonPointerUp}
          title={t('voice:stream.dragAimHint')}
          aria-label={t('voice:stream.dragAimHint')}
          className={`absolute bottom-12 right-3 z-20 touch-none select-none w-11 h-11 rounded-full border flex items-center justify-center shadow-lg transition-all duration-200 ${
            touchAim
              ? 'bg-accent-primary border-accent-primary text-white scale-110 opacity-100'
              : isDraggingPointer
                ? 'opacity-0 pointer-events-none'
                : `bg-black/75 hover:bg-black/90 border-white/20 text-white/90 ${overlayFade}`
          }`}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
            <circle cx="12" cy="12" r="7" />
            <circle cx="12" cy="12" r="2" fill="currentColor" />
            <path strokeLinecap="round" d="M12 2v3M12 19v3M2 12h3M19 12h3" />
          </svg>
        </button>
      )}

      {/* Bottom overlay */}
      {!isImmersiveControl && hasVideo && isWatching && <div data-testid="stream-tile-caption" className={`absolute bottom-0 left-0 right-0 ${compact ? 'px-2 py-1 bg-gradient-to-t from-black/80 via-black/40 to-transparent' : 'px-3 py-2 bg-gradient-to-t from-black/70 via-black/30 to-transparent'} transition-opacity duration-300 ease-out ${passiveOverlayFade}`}>
        <div className="flex items-center gap-1.5 min-w-0">
          {/* Screen icon */}
          <svg
            width={compact ? 11 : 14}
            height={compact ? 11 : 14}
            viewBox="0 0 24 24"
            fill="currentColor"
            className="text-white/70 flex-shrink-0"
          >
            <path d="M21 3H3c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h7v2H8v2h8v-2h-2v-2h7c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm0 14H3V5h18v12z" />
          </svg>
          <span
            className={`font-semibold text-white truncate ${large ? 'text-base' : compact ? 'text-[11px]' : 'text-[13px]'}`}
          >
            {displayName}
          </span>
          {isLocal && (
            <span className={`${compact ? 'text-[9px]' : 'text-[10px]'} text-white/60 font-medium flex-shrink-0`}>{t('voice:badges.you')}</span>
          )}
        </div>
      </div>}
    </div>
  );
}
