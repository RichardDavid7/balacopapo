import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { P2PPeerState, P2PRouteKind } from './p2pStore';

export type StreamEngineMode = 'standard' | 'p2p_webrtc' | 'native_gpu';

export interface NativeStreamEngineProbeState {
  available: boolean;
  sidecarFound: boolean;
  ffmpegFound: boolean;
  ffplayFound: boolean;
  captureBackend: 'dxgi' | 'gdigrab' | 'x11grab' | 'avfoundation' | 'unknown';
  gpuEncoderHevc: string | null;
  gpuEncoderH264: string | null;
  localIp: string | null;
}

export interface P2PScreenPeerMetrics {
  userId: string;
  state: P2PPeerState;
  route: P2PRouteKind;
  rttMs: number | null;
  bitrateKbps: number | null;
  fps: number | null;
  width: number | null;
  height: number | null;
  controlChannelReady: boolean;
  lastUpdatedAt: number;
}

export interface P2PInboundScreenStream extends P2PScreenPeerMetrics {
  videoTrack: MediaStreamTrack | null;
  audioTrack: MediaStreamTrack | null;
}

interface P2PScreenShareState {
  /** Selected streaming engine: 'standard' (LiveKit SFU, default), 'p2p_webrtc' (browser P2P), or 'native_gpu' (DXGI+NVENC+UDP sidecar outside Electron). */
  streamEngineMode: StreamEngineMode;
  setStreamEngineMode: (mode: StreamEngineMode) => void;

  /** Derived convenience flag kept in sync with `streamEngineMode === 'p2p_webrtc'`. */
  preferP2PScreenShare: boolean;
  setPreferP2PScreenShare: (enabled: boolean) => void;

  /** Native GPU Engine settings (Parsec-style sidecar outside Electron). */
  nativeCodec: 'hevc' | 'h264';
  setNativeCodec: (codec: 'hevc' | 'h264') => void;
  nativeBitrateMbps: number;
  setNativeBitrateMbps: (mbps: number) => void;
  nativeTargetAddress: string;
  setNativeTargetAddress: (addr: string) => void;
  nativeListenPort: number;
  setNativeListenPort: (port: number) => void;
  nativeHostRunning: boolean;
  setNativeHostRunning: (running: boolean) => void;
  nativeViewerRunning: boolean;
  setNativeViewerRunning: (running: boolean) => void;
  nativeProbe: NativeStreamEngineProbeState | null;
  setNativeProbe: (probe: NativeStreamEngineProbeState | null) => void;

  /** Phase B/C opt-in master switch (strictly OFF by default and never persisted). */
  allowRemoteControlRequests: boolean;
  setAllowRemoteControlRequests: (allow: boolean) => void;

  /** Active roomKey (`screen:<channelId>`) currently tracked by P2PScreenShareManager. */
  activeRoomKey: string | null;
  /** Whether the local user is currently hosting a P2P screen share. */
  isHosting: boolean;
  /** Outbound per-viewer P2P screen-share sessions (when local user is streaming). */
  outboundPeers: Record<string, P2PScreenPeerMetrics>;
  /** Inbound P2P screen-share streams keyed by sharer userId (when watching someone else). */
  inboundStreams: Record<string, P2PInboundScreenStream>;

  setActiveRoomKey: (roomKey: string | null) => void;
  setIsHosting: (hosting: boolean) => void;
  upsertOutboundPeer: (peer: P2PScreenPeerMetrics) => void;
  removeOutboundPeer: (userId: string) => void;
  clearOutboundPeers: () => void;
  upsertInboundStream: (stream: P2PInboundScreenStream) => void;
  removeInboundStream: (userId: string) => void;
  clearAll: () => void;
}

export const useP2PScreenShareStore = create<P2PScreenShareState>()(
  persist(
    (set) => ({
      streamEngineMode: 'standard',
      setStreamEngineMode: (streamEngineMode) =>
        set({
          streamEngineMode,
          preferP2PScreenShare: streamEngineMode === 'p2p_webrtc',
        }),
      preferP2PScreenShare: false,
      setPreferP2PScreenShare: (enabled) =>
        set({
          preferP2PScreenShare: enabled,
          streamEngineMode: enabled ? 'p2p_webrtc' : 'standard',
        }),

      nativeCodec: 'hevc',
      setNativeCodec: (nativeCodec) => set({ nativeCodec }),
      nativeBitrateMbps: 25,
      setNativeBitrateMbps: (nativeBitrateMbps) => set({ nativeBitrateMbps }),
      nativeTargetAddress: '',
      setNativeTargetAddress: (nativeTargetAddress) => set({ nativeTargetAddress }),
      nativeListenPort: 47998,
      setNativeListenPort: (nativeListenPort) => set({ nativeListenPort }),
      nativeHostRunning: false,
      setNativeHostRunning: (nativeHostRunning) => set({ nativeHostRunning }),
      nativeViewerRunning: false,
      setNativeViewerRunning: (nativeViewerRunning) => set({ nativeViewerRunning }),
      nativeProbe: null,
      setNativeProbe: (nativeProbe) => set({ nativeProbe }),

      allowRemoteControlRequests: false,
      setAllowRemoteControlRequests: (allowRemoteControlRequests) => set({ allowRemoteControlRequests }),
      activeRoomKey: null,
      isHosting: false,
      outboundPeers: {},
      inboundStreams: {},

      setActiveRoomKey: (activeRoomKey) => set({ activeRoomKey }),
      setIsHosting: (isHosting) => set({ isHosting }),
      upsertOutboundPeer: (peer) =>
        set((s) => ({
          outboundPeers: { ...s.outboundPeers, [peer.userId]: peer },
        })),
      removeOutboundPeer: (userId) =>
        set((s) => {
          const next = { ...s.outboundPeers };
          delete next[userId];
          return { outboundPeers: next };
        }),
      clearOutboundPeers: () => set({ outboundPeers: {}, isHosting: false }),
      upsertInboundStream: (stream) =>
        set((s) => ({
          inboundStreams: { ...s.inboundStreams, [stream.userId]: stream },
        })),
      removeInboundStream: (userId) =>
        set((s) => {
          const next = { ...s.inboundStreams };
          delete next[userId];
          return { inboundStreams: next };
        }),
      clearAll: () =>
        set({
          activeRoomKey: null,
          isHosting: false,
          outboundPeers: {},
          inboundStreams: {},
        }),
    }),
    {
      name: 'balacopapo-p2p-screen-prefs-v2',
      partialize: (state) => ({
        streamEngineMode: state.streamEngineMode,
        preferP2PScreenShare: state.preferP2PScreenShare,
        nativeCodec: state.nativeCodec,
        nativeBitrateMbps: state.nativeBitrateMbps,
        nativeTargetAddress: state.nativeTargetAddress,
        nativeListenPort: state.nativeListenPort,
      }),
    },
  ),
);
