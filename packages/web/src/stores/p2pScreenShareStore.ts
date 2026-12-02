import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { P2PPeerState, P2PRouteKind } from './p2pStore';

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
  /** User preference: establish direct high-sharpness P2P link for screen shares (with TURN/LiveKit fallback). */
  preferP2PScreenShare: boolean;
  setPreferP2PScreenShare: (enabled: boolean) => void;

  /** Phase B/C reservation: strictly OFF by default; input injection is never enabled in Phase A. */
  allowRemoteControlRequests: boolean;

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
      preferP2PScreenShare: true,
      setPreferP2PScreenShare: (preferP2PScreenShare) => set({ preferP2PScreenShare }),
      allowRemoteControlRequests: false,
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
      name: 'balacopapo-p2p-screen-prefs',
      partialize: (state) => ({
        preferP2PScreenShare: state.preferP2PScreenShare,
      }),
    },
  ),
);
