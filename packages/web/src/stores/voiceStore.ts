import { create } from 'zustand';
import type { VoiceUserStatusPayload } from '@backspace/shared';
import { persist, createJSONStorage } from 'zustand/middleware';
import type { ParticipantInfo } from '../hooks/useLiveKit';
import { AudioManager } from '../audio/AudioManager';
import { useSpaceStore, getChannelOrigin, getMyUserIdForOrigin } from './spaceStore';
import { useAuthStore } from './authStore';
import { isElectron } from '../platform/platform';
import type { PublishedVideoCodec, ScreenShareCodecPreference } from '../utils/streamCodecNegotiation';

export interface ScreenShareConfig {
  height: number | 'native';
  fps: number;
  mode: 'gaming' | 'text';
  customBitrateKbps: number | null;
  shareAudio: boolean;
  /** 'window' requests per-window audio isolation (WASAPI / PipeWire / Chromium windowAudio); 'system' captures full system audio. */
  audioScope?: 'window' | 'system';
  /** Screen-share audio bitrate in kbps (`null` / undefined = server recommended auto). */
  streamAudioBitrateKbps?: number | null;
  /** Screen-share audio channel layout: stereo (2.0), 5.1, or 7.1 ('multichannel' kept as legacy alias for 5.1). */
  streamAudioChannels?: 'stereo' | '5.1' | '7.1' | 'multichannel';
  codec: ScreenShareCodecPreference;
}

/**
 * What the live screen share has in the way of system audio. Kept apart from
 * `ScreenShareConfig.shareAudio`, which is the user's preference: a share can
 * want audio and have none (a browser capture without it, a failed loopback).
 *
 * - `published`: the audio track is on the publication.
 * - `held`: captured, but withdrawn by the toggle; turning it on republishes it.
 * - `acquiring`: a loopback capture for the running share is being taken.
 * - `acquirable`: nothing captured, and the desktop app can add loopback audio
 *   for the same source without a prompt.
 * - `unavailable`: nothing captured and no silent way to add it (browsers
 *   grant audio only with the capture; portal and prompted desktop pickers
 *   would ask again).
 */
export type ScreenShareAudioState = 'published' | 'held' | 'acquiring' | 'acquirable' | 'unavailable';

export type VoiceConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

export interface ActiveOverlaySoundboardClip {
  id: string;
  soundId: string;
  name: string;
  emoji: string;
  senderUserId: string;
  senderName: string;
}

const overlaySoundboardTimers = new Map<string, ReturnType<typeof setTimeout>>();

interface ActiveUserSoundboardClipEntry {
  emoji: string;
  name: string;
  until: number;
  timer: ReturnType<typeof setTimeout>;
}

const activeUserSoundboardClips = new Map<string, Map<string, ActiveUserSoundboardClipEntry>>();
let userSoundboardClipSeq = 0;

function clearAllUserSoundboardClips(): void {
  for (const clips of activeUserSoundboardClips.values()) {
    for (const entry of clips.values()) {
      clearTimeout(entry.timer);
    }
  }
  activeUserSoundboardClips.clear();
}

function summarizeUserSoundboardClips(
  clips: Map<string, ActiveUserSoundboardClipEntry>,
): { emoji: string; name: string; until: number } | null {
  let latest: { emoji: string; name: string; until: number } | null = null;
  let maxUntil = 0;
  for (const entry of clips.values()) {
    if (entry.until > maxUntil) maxUntil = entry.until;
    latest = { emoji: entry.emoji, name: entry.name, until: maxUntil };
  }
  if (latest) latest.until = maxUntil;
  return latest;
}

function clearOverlaySoundboardTimer(id: string): void {
  const existing = overlaySoundboardTimers.get(id);
  if (existing) {
    clearTimeout(existing);
    overlaySoundboardTimers.delete(id);
  }
}

function clearAllOverlaySoundboardTimers(): void {
  for (const timer of overlaySoundboardTimers.values()) {
    clearTimeout(timer);
  }
  overlaySoundboardTimers.clear();
}

/**
 * How this client names one DM call and reaches it. Every call slot carries
 * its own, so a ring for another call never changes the call the client is
 * in (voice.md, "Client-Side Call Routing").
 *
 * - `dmChannelId`: the conversation's id on the instance the call goes
 *   through. Null only for a call rung by an instance that has no copy of
 *   the conversation (federation Path B); never the call's key.
 * - `federatedCallId`: the conversation key the host names a federated call
 *   by. Null for a call hosted on the conversation's own instance.
 * - `callOrigin`: the WebSocket origin the call's accept, decline and
 *   hang-up go to (the one that rang it). Null means the conversation's own
 *   origin (`getChannelOrigin(dmChannelId)`).
 */
export type DmCallRef =
  | { dmChannelId: string; federatedCallId: string | null; callOrigin: string | null }
  | { dmChannelId: null; federatedCallId: string; callOrigin: string };

/** LiveKit credentials a ring brought, for a call hosted on another instance. */
export interface DmCallCredentials {
  token: string;
  url: string;
}

/** A call ringing in. */
export type IncomingDmCall = DmCallRef & {
  callerId: string;
  callerName: string;
  livekit: DmCallCredentials | null;
};

/** A call this client placed that nobody answered yet. It is always hosted on the conversation's instance. */
export interface OutgoingDmCall {
  dmChannelId: string;
  /** The caller asked for a video call: the camera goes on once the call connects. */
  withCamera: boolean;
}

/**
 * The call this client is in. `livekit` holds the credentials a ring brought
 * until the connect uses them once.
 */
export type ActiveDmCall = DmCallRef & {
  livekit: DmCallCredentials | null;
};
export type VoiceConnectionQuality = 'excellent' | 'good' | 'poor' | 'lost' | 'unknown';

export interface VoiceChannelElapsed {
  /** Whole seconds reported by the server when this snapshot was received. */
  elapsedSeconds: number;
  /** Local receipt time; only subsequent progression uses the client clock. */
  observedAt: number;
}

export type AudioMode = 'voice' | 'music';
export const MIN_AUDIO_BITRATE_KBPS = 8;
export const MAX_AUDIO_BITRATE_KBPS = 512;
export const DEFAULT_AUDIO_BITRATE_KBPS = 64;

export interface VoiceState {
  voiceUsers: Map<string, string[]>; // channelId → userIds
  voiceChannelElapsedSeconds: Map<string, VoiceChannelElapsed>; // channelId → server duration + local observation time
  currentVoiceChannelId: string | null;
  isMuted: boolean;
  isDeafened: boolean;
  isCameraOn: boolean;
  isCameraPaused: boolean;
  isScreenSharing: boolean;
  isScreenSharePaused: boolean;
  isAfk: boolean;
  preAfkState: {
    isMuted: boolean;
    isDeafened: boolean;
    isCameraPaused: boolean;
    isScreenSharePaused: boolean;
    previousStatus?: 'online' | 'idle' | 'dnd' | null;
  } | null;
  setCameraPaused: (paused: boolean) => void;
  setScreenSharePaused: (paused: boolean) => void;
  setAfkState: (
    afk: boolean,
    preState?: {
      isMuted: boolean;
      isDeafened: boolean;
      isCameraPaused: boolean;
      isScreenSharePaused: boolean;
      previousStatus?: 'online' | 'idle' | 'dnd' | null;
    } | null,
  ) => void;
  /**
   * Origin of the instance that issued the current LiveKit token (`''` = home),
   * recorded by `useLiveKit.connect`. That instance hosts the room, so its
   * streaming limits are the ones a screen share obeys. Null when the token was
   * relayed from an instance this client holds no session with (a federated DM
   * call hosted elsewhere): its limits cannot be asked for. Not persisted.
   */
  livekitHostOrigin: string | null;
  /** System audio of the live share; null while not sharing. Not persisted. */
  screenShareAudio: ScreenShareAudioState | null;
  participants: ParticipantInfo[];
  speakingParticipantIds: Set<string>;
  speakingUserIds: Set<string>;
  connectionError: string | null;
  isLiveKitConnected: boolean;
  voiceConnectionStatus: VoiceConnectionStatus;
  setVoiceConnectionStatus: (status: VoiceConnectionStatus) => void;
  connectionQuality: VoiceConnectionQuality;
  connectionQualities: Map<string, VoiceConnectionQuality>;
  setConnectionQuality: (q: VoiceConnectionQuality, identity?: string) => void;
  inputVolume: number;  // 0-200 (100 = default)
  outputVolume: number; // 0-200 (100 = default)
  inputDeviceId: string;
  inputDeviceLabel: string | null;
  outputDeviceId: string;
  outputDeviceLabel: string | null;
  cameraDeviceId: string | null; // null = auto-select on next camera enable
  mirrorLocalCamera: boolean;
  cameraQuality: '720p30' | '1080p30' | '720p60' | '1080p60';
  cameraFlickerFrequency: 'auto' | '50hz' | '60hz' | 'off';
  cameraLowLightCompensation: boolean;
  cameraPreviewOpen: boolean;
  focusedParticipantId: string | null;
  screenShareConfig: ScreenShareConfig;
  /** Live codec selected by the smart Auto negotiation engine (not persisted). */
  autoResolvedCodec: PublishedVideoCodec;
  /** Whether the resolved Auto codec is hardware-accelerated on this machine. */
  autoCodecHwAccelerated: boolean;
  /**
   * The source shared last time, so the setup screen can stage it again
   * without being asked. Desktop only: browsers do not let the page name a
   * source. Screen ids survive a restart, window ids do not, so a remembered
   * window simply stops matching and the grid is shown instead.
   */
  lastScreenShareSourceId: string | null;
  // Per-participant volume (userId → 0-200, 100 = default)
  participantVolumes: Map<string, number>;
  setParticipantVolume: (userId: string, volume: number) => void;
  getParticipantVolume: (userId: string) => number;
  // Per-participant local mute (userId → muted?)
  participantMutes: Map<string, boolean>;
  setParticipantMute: (userId: string, muted: boolean) => void;
  // Stream widget state
  streamVolumes: Map<string, number>;       // userId → 0-200 (100 default)
  streamMutes: Map<string, boolean>;        // userId → muted?
  watchingStreams: Set<string>;             // userIds we're watching
  unwatchedCameras: Set<string>;           // userIds whose cameras we've opted out of
  // Sharer's LiveKit identity → watcher LiveKit identities (in-memory only).
  // Identities, not user ids: a user id differs per instance, the identity is
  // the one string every client in the room knows a participant by.
  streamWatchers: Map<string, Set<string>>;
  recordStreamWatch: (sharerIdentity: string, watcherIdentity: string, watching: boolean) => void;
  clearStreamWatchers: (sharerIdentity: string) => void;
  evictWatcher: (watcherIdentity: string) => void;
  /** Drop every watcher not among `present` (the room's participants after a full reconnect). */
  retainWatchers: (present: ReadonlySet<string>) => void;
  soundEffectVolume: number;                 // 0-200 (100 = default)
  setSoundEffectVolume: (volume: number) => void;
  soundboardVolume: number;                  // 0-100 (25 = default on quadratic curve)
  setSoundboardVolume: (volume: number) => void;
  soundboardMuted: boolean;
  setSoundboardMuted: (muted: boolean) => void;
  soundboardMutedUserIds: Set<string>;
  setUserSoundboardMuted: (userId: string, muted: boolean) => void;
  soundboardMutedSoundIds: Set<string>;
  setSoundboardSoundMuted: (soundId: string, muted: boolean) => void;
  setSoundboardSoundsMuted: (soundIds: readonly string[], muted: boolean) => void;
  activeSoundboardUsers: Map<string, { emoji: string; name: string; until: number }>;
  markUserPlayingSoundboard: (userId: string, emoji: string, name: string, durationMs: number, clipId?: string) => string;
  extendUserPlayingSoundboard: (userId: string, clipId: string, durationMs: number) => void;
  unmarkUserPlayingSoundboard: (userId: string, clipId: string) => void;
  activeSoundboardClips: Map<string, number>;
  tryStartSoundboardClip: (soundId: string, durationMs: number, maxConcurrent: number) => boolean;
  finishSoundboardClip: (soundId: string) => void;
  activeOverlaySoundboardClips: Map<string, ActiveOverlaySoundboardClip>;
  startOverlaySoundboardClip: (clip: ActiveOverlaySoundboardClip, fallbackDurationMs: number) => void;
  extendOverlaySoundboardClip: (clipInstanceId: string, durationMs: number) => void;
  stopOverlaySoundboardClip: (clipInstanceId: string) => void;
  messageSoundAllChannels: boolean;          // false (default) = DM + mention only; true = every channel
  setMessageSoundAllChannels: (allChannels: boolean) => void;
  muteSoundWhenFocused: boolean;             // false (default); true = suppress message.ogg when active channel is focused
  setMuteSoundWhenFocused: (mute: boolean) => void;
  confirmVoiceJoin: boolean;                 // false (default); true = require second click to join a voice channel
  setConfirmVoiceJoin: (confirm: boolean) => void;
  voiceActivationEnabled: boolean;           // false (default); true = noise gate attenuates mic below threshold
  setVoiceActivationEnabled: (enabled: boolean) => void;
  voiceActivationThreshold: number;          // 0-100 (15 = default)
  setVoiceActivationThreshold: (threshold: number) => void;
  pipEnabled: boolean;                       // true (default) = floating window shows while browsing other channels
  setPipEnabled: (enabled: boolean) => void;
  hideNonVideoParticipants: boolean;         // false (default) = show everyone; true = hide tiles without active camera/stream
  setHideNonVideoParticipants: (hide: boolean) => void;
  toggleHideNonVideoParticipants: () => void;
  hideSelfTile: boolean;                     // false (default) = show own tile in call grid; true = hide own tile
  setHideSelfTile: (hide: boolean) => void;
  toggleHideSelfTile: () => void;
  hideOwnStream: boolean;                    // false (default) = show own stream tile in call grid; true = hide own stream
  setHideOwnStream: (hide: boolean) => void;
  toggleHideOwnStream: () => void;
  customTileOrderEnabled: boolean;           // false (default) = default grid ordering; true = drag-to-reorder tiles
  setCustomTileOrderEnabled: (enabled: boolean) => void;
  customTileOrder: string[];                 // ordered tile keys when customTileOrderEnabled is true
  setCustomTileOrder: (order: string[]) => void;
  resetCustomTileOrder: () => void;
  audioMode: AudioMode;                      // 'voice' (default) = speech DTX/RED; 'music' = high-fidelity studio
  setAudioMode: (mode: AudioMode) => void;
  audioStereo: boolean;                      // false (default) = mono; true = stereo capture + Opus forceStereo
  setAudioStereo: (stereo: boolean) => void;
  audioBitrateAuto: boolean;                 // true (default) = follow channel bitrate or instance default
  setAudioBitrateAuto: (auto: boolean) => void;
  jitterBufferMs: number;                    // 0 = browser auto; up to 2000 = target playout buffer (ms) for voice audio
  setJitterBufferMs: (ms: number) => void;
  streamBufferMs: number;                    // 0 = browser auto; up to 2000 = synchronized A/V playout buffer (ms) for screen shares
  setStreamBufferMs: (ms: number) => void;
  streamPointerOverlayEnabled: boolean;      // allow desktop OS click-through overlay when viewers point at my stream
  setStreamPointerOverlayEnabled: (enabled: boolean) => void;
  audioBitrate: number;                      // 8–512 kbps manual override (64 default)
  setAudioBitrate: (kbps: number) => void;
  streamAttenuationEnabled: boolean;        // global toggle, default true
  streamAttenuationStrength: number;        // 0-100, default 50
  setStreamVolume: (userId: string, volume: number) => void;
  setStreamMute: (userId: string, muted: boolean) => void;
  watchStream: (userId: string) => void;
  unwatchStream: (userId: string) => void;
  unwatchCamera: (userId: string) => void;
  rewatchCamera: (userId: string) => void;
  clearStreamVolume: (userId: string) => void;
  clearStreamMute: (userId: string) => void;
  setStreamAttenuationEnabled: (enabled: boolean) => void;
  setStreamAttenuationStrength: (strength: number) => void;
  // DM call state
  incomingCall: IncomingDmCall | null;
  outgoingCall: OutgoingDmCall | null;
  activeDmCall: ActiveDmCall | null;
  setIncomingCall: (call: IncomingDmCall | null) => void;
  setOutgoingCall: (call: OutgoingDmCall | null) => void;
  setActiveDmCall: (call: ActiveDmCall | null) => void;
  setVoiceUsers: (channelId: string, userIds: string[]) => void;
  setVoiceChannelElapsedSeconds: (channelId: string, elapsedSeconds: number | null) => void;
  addVoiceUser: (channelId: string, userId: string) => void;
  removeVoiceUser: (channelId: string, userId: string) => void;
  setCurrentVoiceChannel: (channelId: string | null) => void;
  setParticipants: (participants: ParticipantInfo[]) => void;
  setSpeakingParticipants: (ids: Set<string>) => void;
  setConnectionError: (error: string | null) => void;
  setIsLiveKitConnected: (connected: boolean) => void;
  setInputVolume: (volume: number) => void;
  setOutputVolume: (volume: number) => void;
  setInputDevice: (deviceId: string, label?: string | null) => void;
  setOutputDevice: (deviceId: string, label?: string | null) => void;
  setCameraDeviceId: (deviceId: string | null) => void;
  setMirrorLocalCamera: (mirror: boolean) => void;
  setCameraQuality: (quality: '720p30' | '1080p30' | '720p60' | '1080p60') => void;
  setCameraFlickerFrequency: (freq: 'auto' | '50hz' | '60hz' | 'off') => void;
  setCameraLowLightCompensation: (enabled: boolean) => void;
  setCameraPreviewOpen: (open: boolean) => void;
  pruneStaleDevices: () => Promise<void>;
  pttActive: boolean;
  setMuted: (muted: boolean) => void;
  setPttActive: (active: boolean) => void;
  toggleMic: () => void;
  toggleCamera: () => void;
  toggleScreenShare: () => void;
  toggleDeafen: () => void;
  setFocusedParticipant: (id: string | null) => void;
  setScreenShareConfig: (config: Partial<ScreenShareConfig>) => void;
  setAutoResolvedCodec: (codec: PublishedVideoCodec, hardwareAccelerated: boolean) => void;
  setLastScreenShareSourceId: (sourceId: string | null) => void;
  noiseSuppression: boolean;
  echoCancellation: boolean;
  autoGainControl: boolean;
  rnnoiseEnabled: boolean;
  setEchoCancellation: (enabled: boolean) => void;
  setAutoGainControl: (enabled: boolean) => void;
  setRnnoiseEnabled: (enabled: boolean) => void;
  deafenedUserIds: Set<string>;
  setUserDeafened: (userId: string, deafened: boolean) => void;
  // WebSocket-based voice user status (visible without joining LiveKit)
  voiceUserStates: Map<string, VoiceUserStatusPayload>;
  setVoiceUserStatus: (userId: string, isMuted: boolean, isDeafened: boolean, isCameraOn: boolean, isScreenSharing: boolean, extra?: Pick<VoiceUserStatusPayload, 'devices' | 'micDeviceTag'>) => void;
  clearVoiceUserStatus: (userId: string) => void;
  // Space mute/deafen state (moderator action)
  spaceMutedUserIds: Set<string>; // Stores "spaceId:userId"
  spaceDeafenedUserIds: Set<string>; // Stores "spaceId:userId"
  setSpaceMutedUser: (spaceId: string, userId: string, muted: boolean) => void;
  setSpaceDeafenedUser: (spaceId: string, userId: string, deafened: boolean) => void;
  clearSpaceVoiceStates: () => void;
  // Permission mute state (SPEAK permission revoked while in voice)
  permissionMutedUserIds: Set<string>; // Stores "spaceId:userId"
  setPermissionMutedUser: (spaceId: string, userId: string, muted: boolean) => void;
  getVoiceUsers: (channelId: string) => string[];
  clearAllVoiceUsers: () => void;
  resetSession: () => void;
  clearVoiceUsersForOrigin: (origin: string) => void;
  leaveVoice: () => void;
  handleForceDisconnect: () => void;
  // Mic permission state — set when getUserMedia rejects with NotAllowedError
  // (most commonly in iOS PWA standalone, where the gesture-window discipline
  // is strict). Consumers (`useLiveKit` syncMic) skip publishing the mic
  // track when this is true; the user appears in voice as a connected
  // participant who can hear others but is effectively muted at the source
  // (no track ever published, server cannot un-mute remotely). UI surfaces
  // a "Grant microphone access" affordance to retry from a fresh user
  // gesture; on success the flag clears and `useLiveKit` republishes.
  micPermissionDenied: boolean;
  setMicPermissionDenied: (denied: boolean) => void;
  // Gesture-aware connect/disconnect refs — registered by AppLayout from useLiveKit()
  connectFn: ((channelId: string, isDm?: boolean) => Promise<void>) | null;
  disconnectFn: (() => Promise<void>) | null;
  setConnectFn: (fn: ((channelId: string, isDm?: boolean) => Promise<void>) | null) => void;
  setDisconnectFn: (fn: (() => Promise<void>) | null) => void;
  reset: () => void;
}

/**
 * True while this client is in a voice session that a page reload would end:
 * - a LiveKit room that is live, being joined or reconnecting;
 * - a DM call ringing in either direction. The caller is not in LiveKit until
 *   `dm_call_accepted`, and the server tears the ringing room down when the
 *   caller's socket goes away; the callee's ring prompt lives only in this
 *   store and is not replayed after a reload;
 * - an accepted DM call on its way into LiveKit (the caller between
 *   `dm_call_accepted` and the connect setting 'connecting').
 *
 * Not a session: a space channel or DM call kept after LiveKit gave up
 * reconnecting (status 'disconnected' with a `connectionError`). The store
 * keeps them only so the UI can offer a retry, nothing is live, and a laptop
 * that slept in a call would otherwise count as in one for days.
 */
export function hasVoiceSession(
  state: Pick<VoiceState, 'voiceConnectionStatus' | 'connectionError' | 'activeDmCall' | 'outgoingCall' | 'incomingCall'>,
): boolean {
  if (state.voiceConnectionStatus !== 'disconnected') return true;
  if (state.outgoingCall !== null || state.incomingCall !== null) return true;
  return state.activeDmCall !== null && state.connectionError === null;
}

/**
 * Whether the client is in its LiveKit room, counting a reconnect in
 * progress: a short network reconnect is not a leave. `isLiveKitConnected` is
 * false while LiveKit reconnects; `voiceConnectionStatus` says 'reconnecting'
 * then, and turns 'disconnected' only when the reconnect gives up or the user
 * leaves.
 */
export function isInVoiceRoom(state: Pick<VoiceState, 'isLiveKitConnected' | 'voiceConnectionStatus'>): boolean {
  return state.isLiveKitConnected || state.voiceConnectionStatus === 'reconnecting';
}

export const useVoiceStore = create<VoiceState>()(
  persist(
    (set, get) => ({
      voiceUsers: new Map(),
      voiceChannelElapsedSeconds: new Map(),
      currentVoiceChannelId: null,
      isMuted: false,
      pttActive: false,
      isDeafened: false,
      isCameraOn: false,
      isCameraPaused: false,
      isScreenSharing: false,
      isScreenSharePaused: false,
      isAfk: false,
      preAfkState: null,
      setCameraPaused: (paused) => set({ isCameraPaused: paused }),
      setScreenSharePaused: (paused) => set({ isScreenSharePaused: paused }),
      setAfkState: (afk, preState) => set((state) => ({
        isAfk: afk,
        preAfkState: preState !== undefined ? preState : (afk ? state.preAfkState : null),
      })),
      screenShareAudio: null,
      livekitHostOrigin: '',
      micPermissionDenied: false,
      participants: [],
      speakingParticipantIds: new Set(),
      speakingUserIds: new Set(),
      connectionError: null,
      isLiveKitConnected: false,
      voiceConnectionStatus: 'disconnected',
      connectionQuality: 'unknown',
      connectionQualities: new Map(),
      inputVolume: 100,
      outputVolume: 100,
      inputDeviceId: 'default',
      inputDeviceLabel: null,
      outputDeviceId: 'default',
      outputDeviceLabel: null,
      cameraDeviceId: null,
      mirrorLocalCamera: true,
      cameraQuality: '1080p30',
      cameraFlickerFrequency: '60hz',
      cameraLowLightCompensation: false,
      cameraPreviewOpen: false,
      focusedParticipantId: null,
      screenShareConfig: { height: 720, fps: 60, mode: 'gaming', customBitrateKbps: null, shareAudio: !isElectron(), codec: 'auto' },
      autoResolvedCodec: 'h264',
      autoCodecHwAccelerated: true,
      lastScreenShareSourceId: null,
      participantVolumes: new Map(),
      setParticipantVolume: (userId, volume) => {
        set((state) => {
          const newMap = new Map(state.participantVolumes);
          newMap.set(userId, volume);
          return { participantVolumes: newMap };
        });
      },
      getParticipantVolume: (userId) => get().participantVolumes.get(userId) ?? 100,

      participantMutes: new Map(),
      setParticipantMute: (userId, muted) => {
        set((state) => {
          const newMap = new Map(state.participantMutes);
          newMap.set(userId, muted);
          return { participantMutes: newMap };
        });
      },

      soundEffectVolume: 100,
      setSoundEffectVolume: (volume) => set({ soundEffectVolume: volume }),
      soundboardVolume: 25,
      setSoundboardVolume: (volume) => set({ soundboardVolume: Math.max(0, Math.min(100, Math.round(volume))) }),
      soundboardMuted: false,
      setSoundboardMuted: (muted) => set({ soundboardMuted: muted }),
      soundboardMutedUserIds: new Set(),
      setUserSoundboardMuted: (userId, muted) => {
        set((state) => {
          const next = new Set(state.soundboardMutedUserIds);
          if (muted) next.add(userId);
          else next.delete(userId);
          return { soundboardMutedUserIds: next };
        });
      },
      soundboardMutedSoundIds: new Set(),
      setSoundboardSoundMuted: (soundId, muted) => {
        set((state) => {
          const next = new Set(state.soundboardMutedSoundIds);
          if (muted) next.add(soundId);
          else next.delete(soundId);
          return { soundboardMutedSoundIds: next };
        });
      },
      setSoundboardSoundsMuted: (soundIds, muted) => {
        if (soundIds.length === 0) return;
        set((state) => {
          const next = new Set(state.soundboardMutedSoundIds);
          for (const soundId of soundIds) {
            if (muted) next.add(soundId);
            else next.delete(soundId);
          }
          return { soundboardMutedSoundIds: next };
        });
      },
      activeSoundboardUsers: new Map(),
      markUserPlayingSoundboard: (userId, emoji, name, durationMs, clipId) => {
        const id = clipId ?? `sb-${++userSoundboardClipSeq}`;
        const clampedMs = Math.max(600, Math.min(120_000, Math.round(durationMs || 2000)));
        const until = Date.now() + clampedMs;

        let userClips = activeUserSoundboardClips.get(userId);
        if (!userClips) {
          userClips = new Map();
          activeUserSoundboardClips.set(userId, userClips);
        }
        const existing = userClips.get(id);
        if (existing) clearTimeout(existing.timer);

        const removeClip = () => {
          const clips = activeUserSoundboardClips.get(userId);
          if (!clips || !clips.has(id)) return;
          const entry = clips.get(id);
          if (entry) clearTimeout(entry.timer);
          clips.delete(id);
          if (clips.size === 0) {
            activeUserSoundboardClips.delete(userId);
          }
          set((state) => {
            const next = new Map(state.activeSoundboardUsers);
            const summary = clips.size > 0 ? summarizeUserSoundboardClips(clips) : null;
            if (summary) next.set(userId, summary);
            else next.delete(userId);
            return { activeSoundboardUsers: next };
          });
        };

        const timer = setTimeout(removeClip, clampedMs + 120);
        userClips.set(id, { emoji, name, until, timer });

        set((state) => {
          const next = new Map(state.activeSoundboardUsers);
          const summary = summarizeUserSoundboardClips(userClips!);
          if (summary) next.set(userId, summary);
          return { activeSoundboardUsers: next };
        });
        return id;
      },
      extendUserPlayingSoundboard: (userId, clipId, durationMs) => {
        const userClips = activeUserSoundboardClips.get(userId);
        const entry = userClips?.get(clipId);
        if (!userClips || !entry) return;
        const clampedMs = Math.max(400, Math.min(120_000, Math.round(durationMs || 2000)));
        clearTimeout(entry.timer);
        entry.until = Date.now() + clampedMs;
        entry.timer = setTimeout(() => {
          get().unmarkUserPlayingSoundboard(userId, clipId);
        }, clampedMs + 120);
        set((state) => {
          const next = new Map(state.activeSoundboardUsers);
          const summary = summarizeUserSoundboardClips(userClips);
          if (summary) next.set(userId, summary);
          return { activeSoundboardUsers: next };
        });
      },
      unmarkUserPlayingSoundboard: (userId, clipId) => {
        const userClips = activeUserSoundboardClips.get(userId);
        const entry = userClips?.get(clipId);
        if (!userClips || !entry) return;
        clearTimeout(entry.timer);
        userClips.delete(clipId);
        if (userClips.size === 0) {
          activeUserSoundboardClips.delete(userId);
        }
        set((state) => {
          const next = new Map(state.activeSoundboardUsers);
          const summary = userClips.size > 0 ? summarizeUserSoundboardClips(userClips) : null;
          if (summary) next.set(userId, summary);
          else next.delete(userId);
          return { activeSoundboardUsers: next };
        });
      },
      activeSoundboardClips: new Map(),
      tryStartSoundboardClip: (soundId, durationMs, maxConcurrent) => {
        const now = Date.now();
        const limit = Math.max(1, Math.min(10, Math.round(maxConcurrent || 3)));
        const current = get().activeSoundboardClips;
        const active = new Map<string, number>();
        for (const [id, until] of current) {
          if (until > now) active.set(id, until);
        }
        // Do not replay the same clip while it is still playing, and cap simultaneous clips.
        if (active.has(soundId) || active.size >= limit) {
          if (active.size !== current.size) {
            set({ activeSoundboardClips: active });
          }
          return false;
        }
        const clampedMs = Math.max(400, Math.min(15_000, Math.round(durationMs || 2000)));
        const until = now + clampedMs;
        active.set(soundId, until);
        set({ activeSoundboardClips: active });
        setTimeout(() => {
          set((state) => {
            const exp = state.activeSoundboardClips.get(soundId);
            if (!exp || exp > Date.now() + 50) return state;
            const next = new Map(state.activeSoundboardClips);
            next.delete(soundId);
            return { activeSoundboardClips: next };
          });
        }, clampedMs + 120);
        return true;
      },
      finishSoundboardClip: (soundId) => {
        set((state) => {
          if (!state.activeSoundboardClips.has(soundId)) return state;
          const next = new Map(state.activeSoundboardClips);
          next.delete(soundId);
          return { activeSoundboardClips: next };
        });
      },
      activeOverlaySoundboardClips: new Map(),
      startOverlaySoundboardClip: (clip, fallbackDurationMs) => {
        const safeMs = Math.max(800, Math.min(fallbackDurationMs > 0 ? fallbackDurationMs : 6000, 120_000));
        clearOverlaySoundboardTimer(clip.id);
        set((state) => {
          const next = new Map(state.activeOverlaySoundboardClips);
          next.set(clip.id, clip);
          return { activeOverlaySoundboardClips: next };
        });
        overlaySoundboardTimers.set(
          clip.id,
          setTimeout(() => {
            overlaySoundboardTimers.delete(clip.id);
            set((state) => {
              if (!state.activeOverlaySoundboardClips.has(clip.id)) return state;
              const next = new Map(state.activeOverlaySoundboardClips);
              next.delete(clip.id);
              return { activeOverlaySoundboardClips: next };
            });
          }, safeMs),
        );
      },
      extendOverlaySoundboardClip: (clipInstanceId, durationMs) => {
        if (!get().activeOverlaySoundboardClips.has(clipInstanceId)) return;
        const safeMs = Math.max(400, Math.min(durationMs > 0 ? durationMs : 6000, 120_000));
        clearOverlaySoundboardTimer(clipInstanceId);
        overlaySoundboardTimers.set(
          clipInstanceId,
          setTimeout(() => {
            overlaySoundboardTimers.delete(clipInstanceId);
            set((state) => {
              if (!state.activeOverlaySoundboardClips.has(clipInstanceId)) return state;
              const next = new Map(state.activeOverlaySoundboardClips);
              next.delete(clipInstanceId);
              return { activeOverlaySoundboardClips: next };
            });
          }, safeMs),
        );
      },
      stopOverlaySoundboardClip: (clipInstanceId) => {
        clearOverlaySoundboardTimer(clipInstanceId);
        set((state) => {
          if (!state.activeOverlaySoundboardClips.has(clipInstanceId)) return state;
          const next = new Map(state.activeOverlaySoundboardClips);
          next.delete(clipInstanceId);
          return { activeOverlaySoundboardClips: next };
        });
      },
      messageSoundAllChannels: false,
      setMessageSoundAllChannels: (allChannels) => set({ messageSoundAllChannels: allChannels }),
      muteSoundWhenFocused: false,
      setMuteSoundWhenFocused: (mute) => set({ muteSoundWhenFocused: mute }),
      confirmVoiceJoin: false,
      setConfirmVoiceJoin: (confirm) => set({ confirmVoiceJoin: confirm }),
      voiceActivationEnabled: false,
      setVoiceActivationEnabled: (enabled) => set({ voiceActivationEnabled: enabled }),
      voiceActivationThreshold: 15,
      setVoiceActivationThreshold: (threshold) => set({
        voiceActivationThreshold: Math.max(0, Math.min(100, Math.round(threshold))),
      }),
      pipEnabled: true,
      setPipEnabled: (enabled) => set({ pipEnabled: enabled }),
      hideNonVideoParticipants: false,
      setHideNonVideoParticipants: (hide) => set({ hideNonVideoParticipants: hide }),
      toggleHideNonVideoParticipants: () => set((s) => ({ hideNonVideoParticipants: !s.hideNonVideoParticipants })),
      hideSelfTile: false,
      setHideSelfTile: (hide) => set({ hideSelfTile: hide }),
      toggleHideSelfTile: () => set((s) => ({ hideSelfTile: !s.hideSelfTile })),
      hideOwnStream: false,
      setHideOwnStream: (hide) => set({ hideOwnStream: hide }),
      toggleHideOwnStream: () => set((s) => ({ hideOwnStream: !s.hideOwnStream })),
      customTileOrderEnabled: false,
      setCustomTileOrderEnabled: (enabled) => set({ customTileOrderEnabled: enabled }),
      customTileOrder: [],
      setCustomTileOrder: (order) => set({ customTileOrder: order }),
      resetCustomTileOrder: () => set({ customTileOrder: [] }),
      audioMode: 'voice',
      setAudioMode: (mode) => set({ audioMode: mode }),
      audioStereo: false,
      setAudioStereo: (stereo) => set({ audioStereo: stereo }),
      audioBitrateAuto: true,
      setAudioBitrateAuto: (auto) => set({ audioBitrateAuto: auto }),
      jitterBufferMs: 40,
      setJitterBufferMs: (ms) => set({ jitterBufferMs: Math.max(0, Math.min(2000, Math.round(ms))) }),
      streamBufferMs: 40,
      setStreamBufferMs: (ms) => set({ streamBufferMs: Math.max(0, Math.min(2000, Math.round(ms))) }),
      streamPointerOverlayEnabled: true,
      setStreamPointerOverlayEnabled: (enabled) => set({ streamPointerOverlayEnabled: enabled }),
      audioBitrate: DEFAULT_AUDIO_BITRATE_KBPS,
      setAudioBitrate: (kbps) => {
        const clamped = Math.min(MAX_AUDIO_BITRATE_KBPS, Math.max(MIN_AUDIO_BITRATE_KBPS, Math.round(kbps)));
        set({ audioBitrate: clamped });
      },

      // Stream widget state
      streamVolumes: new Map(),
      streamMutes: new Map(),
      watchingStreams: new Set(),
      unwatchedCameras: new Set(),
      streamWatchers: new Map(),
      recordStreamWatch: (sharerIdentity, watcherIdentity, watching) => {
        set((state) => {
          const newMap = new Map(state.streamWatchers);
          const existing = newMap.get(sharerIdentity);
          const next = new Set(existing ?? []);
          if (watching) next.add(watcherIdentity);
          else next.delete(watcherIdentity);
          if (next.size === 0) newMap.delete(sharerIdentity);
          else newMap.set(sharerIdentity, next);
          return { streamWatchers: newMap };
        });
      },
      clearStreamWatchers: (sharerIdentity) => {
        set((state) => {
          if (!state.streamWatchers.has(sharerIdentity)) return state;
          const newMap = new Map(state.streamWatchers);
          newMap.delete(sharerIdentity);
          return { streamWatchers: newMap };
        });
      },
      evictWatcher: (watcherIdentity) => {
        set((state) => {
          let mutated = false;
          const newMap = new Map(state.streamWatchers);
          for (const [streamerId, watchers] of newMap) {
            if (watchers.has(watcherIdentity)) {
              const next = new Set(watchers);
              next.delete(watcherIdentity);
              if (next.size === 0) newMap.delete(streamerId);
              else newMap.set(streamerId, next);
              mutated = true;
            }
          }
          return mutated ? { streamWatchers: newMap } : state;
        });
      },
      retainWatchers: (present) => {
        set((state) => {
          let mutated = false;
          const newMap = new Map<string, Set<string>>();
          for (const [streamerId, watchers] of state.streamWatchers) {
            const next = new Set([...watchers].filter((w) => present.has(w)));
            if (next.size !== watchers.size) mutated = true;
            if (next.size > 0) newMap.set(streamerId, next);
          }
          return mutated ? { streamWatchers: newMap } : state;
        });
      },
      streamAttenuationEnabled: false,
      streamAttenuationStrength: 50,

      setStreamVolume: (userId, volume) => {
        set((state) => {
          const newMap = new Map(state.streamVolumes);
          newMap.set(userId, volume);
          return { streamVolumes: newMap };
        });
      },
      setStreamMute: (userId, muted) => {
        set((state) => {
          const newMap = new Map(state.streamMutes);
          newMap.set(userId, muted);
          return { streamMutes: newMap };
        });
      },
      watchStream: (userId) => {
        set((state) => {
          const newSet = new Set(state.watchingStreams);
          newSet.add(userId);
          return { watchingStreams: newSet };
        });
      },
      unwatchStream: (userId) => {
        set((state) => {
          const newSet = new Set(state.watchingStreams);
          newSet.delete(userId);
          return { watchingStreams: newSet };
        });
      },
      unwatchCamera: (userId) => {
        set((state) => {
          const newSet = new Set(state.unwatchedCameras);
          newSet.add(userId);
          return { unwatchedCameras: newSet };
        });
      },
      rewatchCamera: (userId) => {
        set((state) => {
          const newSet = new Set(state.unwatchedCameras);
          newSet.delete(userId);
          return { unwatchedCameras: newSet };
        });
      },
      clearStreamVolume: (userId) => {
        set((state) => {
          const newMap = new Map(state.streamVolumes);
          newMap.delete(userId);
          return { streamVolumes: newMap };
        });
      },
      clearStreamMute: (userId) => {
        set((state) => {
          const newMap = new Map(state.streamMutes);
          newMap.delete(userId);
          return { streamMutes: newMap };
        });
      },
      setStreamAttenuationEnabled: (enabled) => set({ streamAttenuationEnabled: enabled }),
      setStreamAttenuationStrength: (strength) => set({ streamAttenuationStrength: strength }),

      incomingCall: null,
      outgoingCall: null,
      activeDmCall: null,

      setIncomingCall: (call) => set({ incomingCall: call }),
      setOutgoingCall: (call) => set({ outgoingCall: call }),
      setActiveDmCall: (call) => set({ activeDmCall: call }),

      setVoiceUsers: (channelId, userIds) => {
        set((state) => {
          const newMap = new Map(state.voiceUsers);
          newMap.set(channelId, userIds);
          return { voiceUsers: newMap };
        });
      },

      setVoiceChannelElapsedSeconds: (channelId, elapsedSeconds) => {
        set((state) => {
          const next = new Map(state.voiceChannelElapsedSeconds);
          if (elapsedSeconds === null) {
            next.delete(channelId);
          } else if (Number.isFinite(elapsedSeconds)) {
            next.set(channelId, {
              elapsedSeconds: Math.max(0, Math.floor(elapsedSeconds)),
              observedAt: Date.now(),
            });
          }
          return { voiceChannelElapsedSeconds: next };
        });
      },

      addVoiceUser: (channelId, userId) => {
        set((state) => {
          const newMap = new Map(state.voiceUsers);
          const current = newMap.get(channelId) ?? [];
          if (!current.includes(userId)) {
            newMap.set(channelId, [...current, userId]);
          }
          return { voiceUsers: newMap };
        });
      },

      removeVoiceUser: (channelId, userId) => {
        set((state) => {
          const newMap = new Map(state.voiceUsers);
          const current = newMap.get(channelId) ?? [];
          const remaining = current.filter(id => id !== userId);
          newMap.set(channelId, remaining);
          if (remaining.length > 0) return { voiceUsers: newMap };

          const voiceChannelElapsedSeconds = new Map(state.voiceChannelElapsedSeconds);
          voiceChannelElapsedSeconds.delete(channelId);
          return { voiceUsers: newMap, voiceChannelElapsedSeconds };
        });
      },

      setCurrentVoiceChannel: (channelId) => set({ 
        currentVoiceChannelId: channelId,
        activeDmCall: null // Clear active DM call when joining a server channel
      }),

      setParticipants: (participants) => set({ participants }),
      setSpeakingParticipants: (ids) => {
        const userIds = new Set<string>();
        for (const id of ids) {
          const sep = id.indexOf(':');
          if (sep !== -1) userIds.add(id.substring(0, sep));
        }
        set({ speakingParticipantIds: ids, speakingUserIds: userIds });
      },
      setConnectionError: (error) => set({ connectionError: error }),
      setIsLiveKitConnected: (connected) => set({ isLiveKitConnected: connected }),
      setVoiceConnectionStatus: (voiceConnectionStatus) => set({ voiceConnectionStatus }),
      setConnectionQuality: (quality, identity) => set((state) => {
        if (!identity) return { connectionQuality: quality };
        const connectionQualities = new Map(state.connectionQualities);
        connectionQualities.set(identity, quality);
        return { connectionQualities };
      }),

      setInputVolume: (volume) => {
        set({ inputVolume: volume });
        AudioManager.getInstance().setInputVolume(volume);
      },
      setOutputVolume: (volume) => set({ outputVolume: volume }),
      
      setInputDevice: (deviceId, label) => set((state) => ({
        inputDeviceId: deviceId,
        inputDeviceLabel: deviceId === 'default'
          ? null
          : label !== undefined
            ? (label?.trim() || null)
            : state.inputDeviceId === deviceId
              ? state.inputDeviceLabel
              : null,
      })),

      setOutputDevice: (deviceId, label) => set((state) => ({
        outputDeviceId: deviceId,
        outputDeviceLabel: deviceId === 'default'
          ? null
          : label !== undefined
            ? (label?.trim() || null)
            : state.outputDeviceId === deviceId
              ? state.outputDeviceLabel
              : null,
      })),

      setCameraDeviceId: (deviceId) => set({ cameraDeviceId: deviceId }),
      setMirrorLocalCamera: (mirror) => set({ mirrorLocalCamera: mirror }),
      setCameraQuality: (quality) => set({ cameraQuality: quality }),
      setCameraFlickerFrequency: (freq) => set({ cameraFlickerFrequency: freq }),
      setCameraLowLightCompensation: (enabled) => set({ cameraLowLightCompensation: enabled }),
      setCameraPreviewOpen: (open) => set({ cameraPreviewOpen: open }),

      pruneStaleDevices: async () => {
        try {
          const devs = await navigator.mediaDevices.enumerateDevices();
          // Pre-permission, Chromium/Electron often returns only pseudo-devices
          // ('default', 'communications') with empty labels while hiding real
          // concrete deviceIds. Only prune when concrete deviceIds are visible
          // so startup never wipes the user's saved microphone back to 'default'.
          const isConcreteId = (id: string) => Boolean(id && id !== 'default' && id !== 'communications');
          const normalizeLabel = (label: string) =>
            label.replace(/^(?:Default|Communications|Padrão|Comunicações)\s*-\s*/i, '').trim().toLowerCase();

          const concreteAudioIn = devs.filter((d) => d.kind === 'audioinput' && isConcreteId(d.deviceId));
          const concreteAudioOut = devs.filter((d) => d.kind === 'audiooutput' && isConcreteId(d.deviceId));
          const videoInIds = new Set(
            devs.filter((d) => d.kind === 'videoinput' && d.deviceId).map((d) => d.deviceId),
          );

          const s = get();
          const next: Partial<VoiceState> = {};

          if (concreteAudioIn.length > 0 && s.inputDeviceId !== 'default') {
            const exact = concreteAudioIn.find((d) => d.deviceId === s.inputDeviceId);
            if (exact) {
              if (!s.inputDeviceLabel && exact.label?.trim()) {
                next.inputDeviceLabel = exact.label.trim();
              }
            } else if (s.inputDeviceLabel) {
              const targetLabel = normalizeLabel(s.inputDeviceLabel);
              const byLabel = concreteAudioIn.find((d) => d.label && normalizeLabel(d.label) === targetLabel);
              if (byLabel) {
                next.inputDeviceId = byLabel.deviceId;
                next.inputDeviceLabel = byLabel.label.trim();
              } else {
                next.inputDeviceId = 'default';
              }
            } else {
              next.inputDeviceId = 'default';
            }
          }

          if (concreteAudioOut.length > 0 && s.outputDeviceId !== 'default') {
            const exact = concreteAudioOut.find((d) => d.deviceId === s.outputDeviceId);
            if (exact) {
              if (!s.outputDeviceLabel && exact.label?.trim()) {
                next.outputDeviceLabel = exact.label.trim();
              }
            } else if (s.outputDeviceLabel) {
              const targetLabel = normalizeLabel(s.outputDeviceLabel);
              const byLabel = concreteAudioOut.find((d) => d.label && normalizeLabel(d.label) === targetLabel);
              if (byLabel) {
                next.outputDeviceId = byLabel.deviceId;
                next.outputDeviceLabel = byLabel.label.trim();
              } else {
                next.outputDeviceId = 'default';
              }
            } else {
              next.outputDeviceId = 'default';
            }
          }

          if (videoInIds.size > 0 && s.cameraDeviceId !== null && !videoInIds.has(s.cameraDeviceId)) {
            next.cameraDeviceId = null;
          }
          if (Object.keys(next).length) set(next);
        } catch {
          // enumerateDevices unavailable (no MediaDevices API or permission policy denial) — skip
        }
      },

      setMuted: (muted: boolean) => set({ isMuted: muted }),
      setPttActive: (active: boolean) => set({ pttActive: active }),

      toggleMic: () => set((state) => {
        // User intent toggle — effective state (intent || serverEnforcement) is
        // computed at broadcast/hardware time, so the mic stays off while server-muted
        // even if the user toggles isMuted to false.
        if (state.isMuted && state.isDeafened) {
          // Unmuting while deafened → clear both (Discord behavior)
          return { isMuted: false, isDeafened: false };
        }
        return { isMuted: !state.isMuted };
      }),
      toggleDeafen: () => set((state) => {
        // User intent toggle — same decoupled model as toggleMic.
        if (state.isDeafened) {
          // Undeafening → clear both
          return { isMuted: false, isDeafened: false };
        }
        // Deafening → set both
        return { isMuted: true, isDeafened: true };
      }),
      toggleCamera: () => set((state) => ({ isCameraOn: !state.isCameraOn })),
      toggleScreenShare: () => set((state) => ({ isScreenSharing: !state.isScreenSharing })),

      setFocusedParticipant: (id) => set({ focusedParticipantId: id }),
      setLastScreenShareSourceId: (sourceId) => set({ lastScreenShareSourceId: sourceId }),
      setScreenShareConfig: (config) => set((state) => ({
        screenShareConfig: { ...state.screenShareConfig, ...config },
      })),
      setAutoResolvedCodec: (codec, hardwareAccelerated) => set((state) => (
        state.autoResolvedCodec === codec && state.autoCodecHwAccelerated === hardwareAccelerated
          ? state
          : { autoResolvedCodec: codec, autoCodecHwAccelerated: hardwareAccelerated }
      )),
      noiseSuppression: true,
      echoCancellation: true,
      autoGainControl: true,
      rnnoiseEnabled: true,
      setEchoCancellation: (enabled) => set({ echoCancellation: enabled }),
      setAutoGainControl: (enabled) => set({ autoGainControl: enabled }),
      setRnnoiseEnabled: (enabled) => set({ rnnoiseEnabled: enabled }),
      deafenedUserIds: new Set(),
      setUserDeafened: (userId, deafened) => {
        set((state) => {
          const newSet = new Set(state.deafenedUserIds);
          if (deafened) newSet.add(userId); else newSet.delete(userId);
          return { deafenedUserIds: newSet };
        });
      },

      voiceUserStates: new Map(),
      setVoiceUserStatus: (userId, isMuted, isDeafened, isCameraOn, isScreenSharing, extra) => {
        set((state) => {
          const newMap = new Map(state.voiceUserStates);
          newMap.set(userId, {
            isMuted,
            isDeafened,
            isCameraOn,
            isScreenSharing,
            ...(extra?.devices ? { devices: extra.devices } : {}),
            ...(extra?.micDeviceTag !== undefined ? { micDeviceTag: extra.micDeviceTag } : {}),
          });
          return { voiceUserStates: newMap };
        });
      },
      clearVoiceUserStatus: (userId) => {
        set((state) => {
          const newMap = new Map(state.voiceUserStates);
          newMap.delete(userId);
          return { voiceUserStates: newMap };
        });
      },

      spaceMutedUserIds: new Set(),
      spaceDeafenedUserIds: new Set(),
      setSpaceMutedUser: (spaceId, userId, muted) => {
        set((state) => {
          const newSet = new Set(state.spaceMutedUserIds);
          const key = `${spaceId}:${userId}`;
          if (muted) newSet.add(key); else newSet.delete(key);
          return { spaceMutedUserIds: newSet };
        });
      },
      setSpaceDeafenedUser: (spaceId, userId, deafened) => {
        set((state) => {
          const newSet = new Set(state.spaceDeafenedUserIds);
          const key = `${spaceId}:${userId}`;
          if (deafened) newSet.add(key); else newSet.delete(key);
          return { spaceDeafenedUserIds: newSet };
        });
      },
      clearSpaceVoiceStates: () => set({ spaceMutedUserIds: new Set(), spaceDeafenedUserIds: new Set(), permissionMutedUserIds: new Set() }),

      permissionMutedUserIds: new Set(),
      setPermissionMutedUser: (spaceId, userId, muted) => {
        set((state) => {
          const newSet = new Set(state.permissionMutedUserIds);
          const key = `${spaceId}:${userId}`;
          if (muted) newSet.add(key); else newSet.delete(key);
          return { permissionMutedUserIds: newSet };
        });
      },

      getVoiceUsers: (channelId) => get().voiceUsers.get(channelId) ?? [],

      clearAllVoiceUsers: () => set({
        voiceUsers: new Map(),
        voiceChannelElapsedSeconds: new Map(),
        voiceUserStates: new Map(),
      }),

      resetSession: () => set({
        // Connection state
        voiceUsers: new Map(),
        voiceChannelElapsedSeconds: new Map(),
        voiceUserStates: new Map(),
        currentVoiceChannelId: null,
        participants: [],
        speakingParticipantIds: new Set(),
        speakingUserIds: new Set(),
        connectionError: null,
        isLiveKitConnected: false,
        voiceConnectionStatus: 'disconnected',
        connectionQuality: 'unknown',
        connectionQualities: new Map(),
        focusedParticipantId: null,
        // Call state
        incomingCall: null,
        outgoingCall: null,
        activeDmCall: null,
        // Per-session media state
        isCameraOn: false,
        isCameraPaused: false,
        isScreenSharing: false,
        isScreenSharePaused: false,
        isAfk: false,
        preAfkState: null,
        deafenedUserIds: new Set(),
        streamVolumes: new Map(),
        streamMutes: new Map(),
        watchingStreams: new Set(),
        unwatchedCameras: new Set(),
        streamWatchers: new Map(),
        activeOverlaySoundboardClips: (() => {
          clearAllOverlaySoundboardTimers();
          return new Map();
        })(),
        // Space-enforced restrictions
        spaceMutedUserIds: new Set(),
        spaceDeafenedUserIds: new Set(),
        permissionMutedUserIds: new Set(),
        // Mic permission gate
        micPermissionDenied: false,
      }),

      clearVoiceUsersForOrigin: (origin: string) => {
        const { channelOriginMap } = useSpaceStore.getState();
        set((state) => {
          const newVoiceUsers = new Map(state.voiceUsers);
          const voiceChannelElapsedSeconds = new Map(state.voiceChannelElapsedSeconds);
          for (const [channelId] of newVoiceUsers) {
            if ((channelOriginMap.get(channelId) ?? '') === origin) {
              newVoiceUsers.delete(channelId);
              voiceChannelElapsedSeconds.delete(channelId);
            }
          }
          return { voiceUsers: newVoiceUsers, voiceChannelElapsedSeconds };
        });
      },

      // Leave voice without wiping the voiceUsers map (so sidebar still shows others)
      leaveVoice: () => {
        const channelId = get().currentVoiceChannelId;
        const myId = channelId ? getMyUserIdForOrigin(getChannelOrigin(channelId)) : undefined;

        set((state) => {
          // Optimistic: immediately remove self from the channel's voice users
          let voiceUsers = state.voiceUsers;
          let voiceChannelElapsedSeconds = state.voiceChannelElapsedSeconds;
          if (channelId && myId) {
            const remaining = (state.voiceUsers.get(channelId) ?? []).filter(id => id !== myId);
            voiceUsers = new Map(state.voiceUsers);
            voiceUsers.set(channelId, remaining);
            if (remaining.length === 0) {
              voiceChannelElapsedSeconds = new Map(state.voiceChannelElapsedSeconds);
              voiceChannelElapsedSeconds.delete(channelId);
            }
          }

          return {
            currentVoiceChannelId: null,
            isCameraOn: false,
            isCameraPaused: false,
            isScreenSharing: false,
            isScreenSharePaused: false,
            isAfk: false,
            preAfkState: null,
            participants: [],
            speakingParticipantIds: new Set(),
            speakingUserIds: new Set(),
            connectionError: null,
            isLiveKitConnected: false,
            voiceConnectionStatus: 'disconnected',
            connectionQuality: 'unknown',
            connectionQualities: new Map(),
            focusedParticipantId: null,
            activeDmCall: null,
            outgoingCall: null,
            deafenedUserIds: new Set(),
            participantMutes: new Map(),
            streamVolumes: new Map(),
            streamMutes: new Map(),
            watchingStreams: new Set(),
            unwatchedCameras: new Set(),
            streamWatchers: new Map(),
            activeOverlaySoundboardClips: (() => {
              clearAllOverlaySoundboardTimers();
              return new Map();
            })(),
            voiceUsers,
            voiceChannelElapsedSeconds,
            // Reset mic permission flag on leave so the next join attempts a
            // fresh getUserMedia (the user may have granted permission via
            // OS settings while disconnected).
            micPermissionDenied: false,
          };
        });
      },

      // Gesture-aware connect/disconnect refs — set by AppLayout, read by click handlers
      connectFn: null,
      disconnectFn: null,
      setConnectFn: (fn) => set({ connectFn: fn }),
      setDisconnectFn: (fn) => set({ disconnectFn: fn }),

      // Mic permission state setter — see interface comment.
      setMicPermissionDenied: (denied) => set({ micPermissionDenied: denied }),

      // Force disconnect: clear local connection state but do NOT touch voiceUsers.
      // Used for involuntary disconnects (identity collision, server shutdown, etc.)
      // where the server is the authority on who's actually in voice.
      handleForceDisconnect: () => {
        set({
          currentVoiceChannelId: null,
          isCameraOn: false,
          isCameraPaused: false,
          isScreenSharing: false,
          isScreenSharePaused: false,
          isAfk: false,
          preAfkState: null,
          participants: [],
          speakingParticipantIds: new Set(),
          speakingUserIds: new Set(),
          connectionError: null,
          isLiveKitConnected: false,
          voiceConnectionStatus: 'disconnected',
          connectionQuality: 'unknown',
          connectionQualities: new Map(),
          focusedParticipantId: null,
          activeDmCall: null,
          outgoingCall: null,
          deafenedUserIds: new Set(),
          participantMutes: new Map(),
          streamVolumes: new Map(),
          streamMutes: new Map(),
          watchingStreams: new Set(),
          unwatchedCameras: new Set(),
          streamWatchers: new Map(),
          activeSoundboardUsers: (() => {
            clearAllUserSoundboardClips();
            return new Map();
          })(),
          activeSoundboardClips: new Map(),
          activeOverlaySoundboardClips: (() => {
            clearAllOverlaySoundboardTimers();
            return new Map();
          })(),
          micPermissionDenied: false,
        });
      },

      reset: () => set({
        voiceUsers: new Map(),
        voiceChannelElapsedSeconds: new Map(),
        currentVoiceChannelId: null,
        isMuted: false,
        isDeafened: false,
        isCameraOn: false,
        isCameraPaused: false,
        isScreenSharing: false,
        isScreenSharePaused: false,
        isAfk: false,
        preAfkState: null,
        participants: [],
        speakingParticipantIds: new Set(),
        speakingUserIds: new Set(),
        connectionError: null,
        isLiveKitConnected: false,
        voiceConnectionStatus: 'disconnected',
        connectionQuality: 'unknown',
        connectionQualities: new Map(),
        inputVolume: 100,
        outputVolume: 100,
        inputDeviceId: 'default',
        inputDeviceLabel: null,
        outputDeviceId: 'default',
        outputDeviceLabel: null,
        cameraDeviceId: null,
      mirrorLocalCamera: true,
      cameraQuality: '1080p30',
      cameraFlickerFrequency: '60hz',
      cameraLowLightCompensation: false,
      cameraPreviewOpen: false,
        focusedParticipantId: null,
        participantVolumes: new Map(),
        participantMutes: new Map(),
        incomingCall: null,
        outgoingCall: null,
        activeDmCall: null,
        deafenedUserIds: new Set(),
        voiceUserStates: new Map(),
        streamVolumes: new Map(),
        streamMutes: new Map(),
        watchingStreams: new Set(),
        unwatchedCameras: new Set(),
        streamWatchers: new Map(),
        activeSoundboardUsers: (() => {
          clearAllUserSoundboardClips();
          return new Map();
        })(),
        activeSoundboardClips: new Map(),
        activeOverlaySoundboardClips: (() => {
          clearAllOverlaySoundboardTimers();
          return new Map();
        })(),
        spaceMutedUserIds: new Set(),
        spaceDeafenedUserIds: new Set(),
        permissionMutedUserIds: new Set(),
        micPermissionDenied: false,
      }),
    }),
    {
      name: 'backspace-voice-settings',
      version: 16,
      migrate: (persistedState: any, version: number) => {
        if (version === 0) {
          persistedState.streamAttenuationEnabled = false;
        }
        if (version < 2) {
          persistedState.echoCancellation = true;
          persistedState.autoGainControl = false;
        }
        if (version < 4) {
          persistedState.rnnoiseEnabled = true;
          persistedState.noiseSuppression = true;
        }
        if (version < 5) {
          const vq = persistedState.videoQuality as string | undefined;
          let height: 1080 | 720 | 540 = 720;
          let fps: 60 | 45 | 30 = 60;
          if (vq) {
            if (vq.startsWith('1080')) height = 1080;
            else if (vq.startsWith('540') || vq.startsWith('360')) height = 540;
            fps = vq.endsWith('60') ? 60 : 30;
          }
          persistedState.screenShareConfig = { height, fps, mode: 'gaming' };
          delete persistedState.videoQuality;
        }
        if (version < 6) {
          if (persistedState.screenShareConfig) {
            persistedState.screenShareConfig.customBitrateKbps = null;
          }
        }
        if (version < 7) {
          // No data migration needed — Sets will be populated from server on next connect
        }
        if (version < 8) {
          persistedState.soundEffectVolume = 100;
        }
        if (version < 9) {
          delete persistedState.currentVoiceChannelId;
        }
        if (version < 10) {
          if (persistedState.screenShareConfig) {
            persistedState.screenShareConfig.shareAudio = true;
          }
        }
        if (version < 11) {
          if (persistedState.screenShareConfig) {
            persistedState.screenShareConfig.shareAudio = !isElectron();
          }
        }
        if (version < 12) {
          // Validate screenShareConfig.height after type widening
          const cfg = persistedState.screenShareConfig;
          if (cfg && typeof cfg.height !== 'number' && cfg.height !== 'native') {
            cfg.height = 1080;
          }
        }
        if (version < 13) {
          if (persistedState.screenShareConfig) {
            delete persistedState.screenShareConfig.codec;
          }
        }
        if (version < 14) {
          // Guard like every other screenShareConfig migration: creating the
          // object here would hand `merge` a partial config, and its shallow
          // spread replaces the defaults wholesale rather than filling them in.
          if (persistedState.screenShareConfig) {
            persistedState.screenShareConfig.codec = 'vp9';
          }
        }
        if (version < 15) {
          if (persistedState.screenShareConfig) {
            persistedState.screenShareConfig.codec = 'auto';
          }
        }
        if (version < 16) {
          if (!persistedState.cameraQuality || persistedState.cameraQuality === '720p30') {
            persistedState.cameraQuality = '1080p30';
          }
          if (typeof persistedState.cameraLowLightCompensation !== 'boolean') {
            persistedState.cameraLowLightCompensation = false;
          }
        }
        return persistedState;
      },
      storage: createJSONStorage(() => localStorage),
      // Only persist these keys. Maps and Sets are complex to serialize.
      // noiseSuppression is intentionally excluded — always true internally,
      // managed automatically by AudioManager based on RNNoise state.
      partialize: (state) => ({
        isMuted: state.isMuted,
        isDeafened: state.isDeafened,
        inputVolume: state.inputVolume,
        outputVolume: state.outputVolume,
        inputDeviceId: state.inputDeviceId,
        inputDeviceLabel: state.inputDeviceLabel,
        outputDeviceId: state.outputDeviceId,
        outputDeviceLabel: state.outputDeviceLabel,
        cameraDeviceId: state.cameraDeviceId,
        mirrorLocalCamera: state.mirrorLocalCamera,
        cameraQuality: state.cameraQuality,
        cameraFlickerFrequency: state.cameraFlickerFrequency,
        cameraLowLightCompensation: state.cameraLowLightCompensation,
        screenShareConfig: state.screenShareConfig,
        lastScreenShareSourceId: state.lastScreenShareSourceId,
        echoCancellation: state.echoCancellation,
        autoGainControl: state.autoGainControl,
        rnnoiseEnabled: state.rnnoiseEnabled,
        soundEffectVolume: state.soundEffectVolume,
        soundboardVolume: state.soundboardVolume,
        soundboardMuted: state.soundboardMuted,
        soundboardMutedUserIds: Array.from(state.soundboardMutedUserIds),
        soundboardMutedSoundIds: Array.from(state.soundboardMutedSoundIds),
        messageSoundAllChannels: state.messageSoundAllChannels,
        muteSoundWhenFocused: state.muteSoundWhenFocused,
        confirmVoiceJoin: state.confirmVoiceJoin,
        voiceActivationEnabled: state.voiceActivationEnabled,
        voiceActivationThreshold: state.voiceActivationThreshold,
        pipEnabled: state.pipEnabled,
        hideNonVideoParticipants: state.hideNonVideoParticipants,
        hideSelfTile: state.hideSelfTile,
        hideOwnStream: state.hideOwnStream,
        customTileOrderEnabled: state.customTileOrderEnabled,
        customTileOrder: state.customTileOrder,
        audioMode: state.audioMode,
        audioStereo: state.audioStereo,
        audioBitrateAuto: state.audioBitrateAuto,
        audioBitrate: state.audioBitrate,
        jitterBufferMs: state.jitterBufferMs,
        streamBufferMs: state.streamBufferMs,
        streamPointerOverlayEnabled: state.streamPointerOverlayEnabled,
        streamAttenuationEnabled: state.streamAttenuationEnabled,
        streamAttenuationStrength: state.streamAttenuationStrength,
        // Per-user preferences (Map → plain object for JSON)
        participantVolumes: Object.fromEntries(state.participantVolumes),
        participantMutes: Object.fromEntries(state.participantMutes),
      }),
      merge: (persistedState: any, currentState: VoiceState) => {
        const merged = { ...currentState, ...persistedState };
        // Reconstruct non-persisted Sets/Maps to their defaults
        merged.spaceMutedUserIds = currentState.spaceMutedUserIds;
        merged.spaceDeafenedUserIds = currentState.spaceDeafenedUserIds;
        merged.permissionMutedUserIds = currentState.permissionMutedUserIds;
        merged.voiceUsers = currentState.voiceUsers;
        merged.voiceChannelElapsedSeconds = currentState.voiceChannelElapsedSeconds;
        merged.participants = currentState.participants;
        merged.speakingParticipantIds = currentState.speakingParticipantIds;
        merged.speakingUserIds = currentState.speakingUserIds;
        merged.deafenedUserIds = currentState.deafenedUserIds;
        merged.voiceUserStates = currentState.voiceUserStates;
        merged.connectionQualities = currentState.connectionQualities;
        merged.participantVolumes = persistedState?.participantVolumes
          ? new Map(Object.entries(persistedState.participantVolumes))
          : currentState.participantVolumes;
        merged.participantMutes = persistedState?.participantMutes
          ? new Map(Object.entries(persistedState.participantMutes))
          : currentState.participantMutes;
        merged.streamVolumes = currentState.streamVolumes;
        merged.streamMutes = currentState.streamMutes;
        merged.watchingStreams = currentState.watchingStreams;
        merged.unwatchedCameras = currentState.unwatchedCameras;
        merged.activeSoundboardUsers = currentState.activeSoundboardUsers;
        merged.activeSoundboardClips = currentState.activeSoundboardClips;
        merged.activeOverlaySoundboardClips = currentState.activeOverlaySoundboardClips;
        if (typeof merged.soundboardVolume === 'number') {
          merged.soundboardVolume = Math.max(0, Math.min(100, Math.round(merged.soundboardVolume)));
        }
        merged.soundboardMutedUserIds = Array.isArray(persistedState?.soundboardMutedUserIds)
          ? new Set(persistedState.soundboardMutedUserIds.filter((id: unknown): id is string => typeof id === 'string'))
          : currentState.soundboardMutedUserIds;
        merged.soundboardMutedSoundIds = Array.isArray(persistedState?.soundboardMutedSoundIds)
          ? new Set(persistedState.soundboardMutedSoundIds.filter((id: unknown): id is string => typeof id === 'string'))
          : currentState.soundboardMutedSoundIds;
        merged.customTileOrder = Array.isArray(persistedState?.customTileOrder)
          ? persistedState.customTileOrder.filter((id: unknown): id is string => typeof id === 'string')
          : [];
        return merged;
      },
    }
  )
);
