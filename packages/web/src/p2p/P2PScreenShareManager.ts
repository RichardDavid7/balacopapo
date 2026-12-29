import type { P2PSignalKind } from '@backspace/shared';
import { useP2PStore, type P2PPeerState, type P2PRouteKind } from '../stores/p2pStore';
import {
  useP2PScreenShareStore,
  type P2PInboundScreenStream,
  type P2PScreenPeerMetrics,
} from '../stores/p2pScreenShareStore';
import { useSpaceStore } from '../stores/spaceStore';
import { useVoiceStore } from '../stores/voiceStore';
import { useStreamPointerStore } from '../stores/streamPointerStore';
import { useRemoteControlStore } from '../stores/remoteControlStore';
import { remoteControlManager } from './remoteControlManager';
import { hasPermissionBit, PermissionBits } from '../utils/permissions';
import { pointerColorForIdentity } from '../utils/streamPointerProtocol';
import {
  encodeP2PControlMessage,
  isRemoteControlInputAllowed,
  parseP2PControlMessage,
  type P2PPointerPingMessage,
  type P2PScreenControlMessage,
} from './p2pControlProtocol';

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

const SCREEN_CTRL_CHANNEL_LABEL = 'balacopapo-screen-ctrl';
const STATS_POLL_INTERVAL_MS = 2_000;
/**
 * Cap simultaneous outbound P2P video encoder sessions alongside the LiveKit SFU
 * publication so consumer GPUs (NVENC/AMF VCN session limits) never exhaust hardware
 * encoders or trigger Windows DXGI TDR black screens in larger voice calls.
 */
const MAX_P2P_OUTBOUND_SESSIONS = 2;
const P2P_DEFAULT_MIN_BITRATE_BPS = 8_000_000;   // 8 Mbps floor for crisp text/HUD over P2P
const P2P_DEFAULT_MAX_BITRATE_BPS = 25_000_000;  // 25 Mbps default high-sharpness target
const P2P_ABSOLUTE_MAX_BITRATE_BPS = 50_000_000; // 50 Mbps hard cap

type SignalSender = (
  targetUserId: string,
  roomKey: string,
  kind: P2PSignalKind,
  payload?: string,
) => void;

export interface IncomingScreenP2PSignal {
  fromUserId: string;
  roomKey: string;
  kind: P2PSignalKind;
  payload?: string;
}

interface SignalEnvelope {
  role: 'host' | 'viewer' | 'native_host' | 'native_viewer';
  sdp?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
  ip?: string;
  port?: number;
  codec?: 'hevc' | 'h264';
  bitrateMbps?: number;
  fps?: number;
}

interface OutboundScreenSession {
  viewerUserId: string;
  roomKey: string;
  pc: RTCPeerConnection;
  ctrlChannel: RTCDataChannel | null;
  videoSender: RTCRtpSender | null;
  audioSender: RTCRtpSender | null;
  pendingIce: RTCIceCandidateInit[];
  answerTimer: ReturnType<typeof setTimeout> | null;
  statsTimer: ReturnType<typeof setInterval> | null;
  lastBytes: number;
  lastTimestampMs: number;
  metrics: P2PScreenPeerMetrics;
}

interface InboundScreenSession {
  sharerUserId: string;
  roomKey: string;
  pc: RTCPeerConnection;
  ctrlChannel: RTCDataChannel | null;
  videoTrack: MediaStreamTrack | null;
  audioTrack: MediaStreamTrack | null;
  pendingIce: RTCIceCandidateInit[];
  statsTimer: ReturnType<typeof setInterval> | null;
  lastBytes: number;
  lastTimestampMs: number;
  metrics: P2PScreenPeerMetrics;
}

/**
 * Pure helper: boosts SDP bitrate hints and prefers low-latency (0 B-frames)
 * codec parameters for direct P2P screen-share negotiation.
 */
export function patchLowLatencyScreenSdp(sdp: string, maxBitrateBps: number): string {
  const maxKbps = Math.max(8000, Math.round(maxBitrateBps / 1000));
  const startKbps = Math.min(maxKbps, Math.max(8000, Math.round(maxKbps * 0.75)));
  const minKbps = Math.min(startKbps, Math.max(6000, Math.round(maxKbps * 0.5)));

  const lines = sdp.split('\r\n');
  const out: string[] = [];
  let inVideo = false;
  let injectedBandwidth = false;

  for (const line of lines) {
    if (line.startsWith('m=')) {
      inVideo = line.startsWith('m=video ');
      injectedBandwidth = false;
      out.push(line);
      continue;
    }

    if (inVideo && line.startsWith('c=') && !injectedBandwidth) {
      out.push(line);
      out.push(`b=AS:${maxKbps}`);
      injectedBandwidth = true;
      continue;
    }

    // Add Google WebRTC bitrate hints on H.264 / VP9 / AV1 fmtp lines to avoid slow ramp-up
    if (inVideo && line.startsWith('a=fmtp:') && !line.includes('x-google-max-bitrate')) {
      out.push(
        `${line};x-google-min-bitrate=${minKbps};x-google-start-bitrate=${startKbps};x-google-max-bitrate=${maxKbps}`,
      );
      continue;
    }

    out.push(line);
  }

  return out.join('\r\n');
}

function resolveTargetBitrateBps(): number {
  const cfg = useVoiceStore.getState().screenShareConfig;
  const requestedKbps = cfg.customBitrateKbps;
  if (typeof requestedKbps === 'number' && Number.isFinite(requestedKbps) && requestedKbps > 0) {
    return Math.min(P2P_ABSOLUTE_MAX_BITRATE_BPS, Math.max(P2P_DEFAULT_MIN_BITRATE_BPS, requestedKbps * 1000));
  }
  return P2P_DEFAULT_MAX_BITRATE_BPS;
}

function resolveTargetFrameRate(): number {
  const cfg = useVoiceStore.getState().screenShareConfig;
  const fps = cfg.fps;
  if (typeof fps === 'number' && Number.isFinite(fps) && fps >= 15 && fps <= 240) {
    return fps;
  }
  return 60;
}

function mapConnectionState(pcState: RTCPeerConnectionState): P2PPeerState {
  switch (pcState) {
    case 'connected':
      return 'connected';
    case 'failed':
      return 'failed';
    case 'closed':
      return 'closed';
    case 'disconnected':
      return 'degraded';
    default:
      return 'connecting';
  }
}

function parseSignalEnvelope(payload?: string): SignalEnvelope | null {
  if (!payload) return null;
  try {
    const obj = JSON.parse(payload) as Record<string, unknown>;
    if (obj.role !== 'host' && obj.role !== 'viewer' && obj.role !== 'native_host' && obj.role !== 'native_viewer') return null;
    return {
      role: obj.role,
      sdp: obj.sdp as RTCSessionDescriptionInit | undefined,
      candidate: obj.candidate as RTCIceCandidateInit | undefined,
      ip: typeof obj.ip === 'string' ? obj.ip : undefined,
      port: typeof obj.port === 'number' ? obj.port : undefined,
      codec: obj.codec === 'h264' ? 'h264' : obj.codec === 'hevc' ? 'hevc' : undefined,
      bitrateMbps: typeof obj.bitrateMbps === 'number' ? obj.bitrateMbps : undefined,
      fps: typeof obj.fps === 'number' ? obj.fps : undefined,
    };
  } catch {
    return null;
  }
}

/**
 * Phase A — Dedicated High-Sharpness / Low-Latency P2P Screen Share Manager.
 *
 * Completely isolated from the LiveKit SFU publication so:
 *  - LAN / direct NAT peers receive direct high-bitrate, maintain-resolution,
 *    low-latency video + isolated game audio without routing frames through the server.
 *  - Symmetric NAT / CGNAT peers fall back automatically to TURN (if configured)
 *    or transparently stay on the LiveKit SFU stream.
 *  - A separate low-latency control DataChannel carries `pointer:ping` in Phase A
 *    and is structurally ready for Phase B/C opt-in remote control.
 */
export class P2PScreenShareManager {
  private static instance: P2PScreenShareManager | null = null;
  private myUserId: string | null = null;
  private activeChannelId: string | null = null;
  private activeRoomKey: string | null = null;
  private roomPeerUserIds = new Set<string>();
  private sendSignal: SignalSender | null = null;
  private extraIceServers: RTCIceServer[] = [];

  private hostingVideoTrack: MediaStreamTrack | null = null;
  private hostingAudioTrack: MediaStreamTrack | null = null;
  private hostingSourceId: string | null = null;
  private outboundSessions = new Map<string, OutboundScreenSession>();
  private inboundSessions = new Map<string, InboundScreenSession>();
  private unsupportedViewers = new Set<string>();

  private constructor() {}

  static getInstance(): P2PScreenShareManager {
    if (!P2PScreenShareManager.instance) {
      P2PScreenShareManager.instance = new P2PScreenShareManager();
    }
    return P2PScreenShareManager.instance;
  }

  setLocalUserId(userId: string | null): void {
    this.myUserId = userId;
  }

  registerSignalSender(sender: SignalSender): void {
    this.sendSignal = sender;
  }

  setExtraIceServers(servers: RTCIceServer[]): void {
    this.extraIceServers = servers;
  }

  private canUseP2PInChannel(channelId: string | null): boolean {
    if (!useP2PStore.getState().enabled) return false;
    const mode = useP2PScreenShareStore.getState().streamEngineMode;
    if (mode !== 'p2p_webrtc' && mode !== 'native_gpu') return false;
    if (!channelId) return false;
    const chPerms = useSpaceStore.getState().channelPermissions.get(channelId);
    if (chPerms !== undefined && !hasPermissionBit(chPerms, PermissionBits.USE_P2P)) {
      return false;
    }
    return true;
  }

  private getIceServers(): RTCIceServer[] {
    return this.extraIceServers.length > 0
      ? [...DEFAULT_ICE_SERVERS, ...this.extraIceServers]
      : DEFAULT_ICE_SERVERS;
  }

  /**
   * Keeps the P2P screen-share manager synced with the voice channel's peer list.
   * When hosting, automatically opens direct P2P screen links to newly joined peers
   * and closes links to peers that left.
   */
  syncRoomPeers(channelId: string | null, peerUserIds: string[]): void {
    const nextRoomKey = channelId ? `screen:${channelId}` : null;
    if (this.activeRoomKey !== nextRoomKey) {
      this.leaveRoom();
      this.activeChannelId = channelId;
      this.activeRoomKey = nextRoomKey;
      useP2PScreenShareStore.getState().setActiveRoomKey(nextRoomKey);
    }

    const filtered = new Set(peerUserIds.filter((id) => id && id !== this.myUserId));
    this.roomPeerUserIds = filtered;

    // Close outbound sessions for peers who left the call
    for (const viewerId of Array.from(this.outboundSessions.keys())) {
      if (!filtered.has(viewerId)) {
        this.closeOutboundSession(viewerId, false);
      }
    }
    for (const viewerId of Array.from(this.unsupportedViewers)) {
      if (!filtered.has(viewerId)) {
        this.unsupportedViewers.delete(viewerId);
      }
    }

    // Close inbound sessions for sharers who left the call
    for (const sharerId of Array.from(this.inboundSessions.keys())) {
      if (!filtered.has(sharerId)) {
        this.closeInboundSession(sharerId);
      }
    }

    // If currently hosting, offer P2P screen stream to newly joined peers up to
    // MAX_P2P_OUTBOUND_SESSIONS so we never saturate GPU hardware encoder limits.
    if (this.hostingVideoTrack && this.hostingVideoTrack.readyState === 'live' && this.canUseP2PInChannel(this.activeChannelId)) {
      for (const peerId of filtered) {
        if (this.unsupportedViewers.has(peerId)) continue;
        if (this.outboundSessions.size >= MAX_P2P_OUTBOUND_SESSIONS) break;
        if (!this.outboundSessions.has(peerId)) {
          void this.startOutboundToViewer(peerId);
        }
      }
    }
  }

  /**
   * Starts hosting a high-sharpness P2P screen-share alongside the LiveKit share.
   * Clones the tracks so stopping or renegotiating LiveKit never disrupts the P2P tracks.
   */
  startHosting(
    channelId: string | null,
    videoTrack: MediaStreamTrack,
    audioTrack: MediaStreamTrack | null,
    sourceId: string | null = null,
  ): void {
    if (!this.canUseP2PInChannel(channelId)) return;
    if (!videoTrack || videoTrack.readyState !== 'live') return;

    this.stopHosting();

    const roomKey = `screen:${channelId}`;
    this.activeChannelId = channelId;
    this.activeRoomKey = roomKey;
    useP2PScreenShareStore.getState().setActiveRoomKey(roomKey);

    // Share the existing MediaStreamTrack directly instead of calling `.clone()`
    // on a WGC/DXGI desktop capture track (which duplicates GPU capture surfaces
    // on Windows and increases D3D11/DXGI TDR risk). LiveKit/screenShare owns
    // stopping the track when sharing ends.
    this.hostingVideoTrack = videoTrack;
    this.hostingAudioTrack = audioTrack && audioTrack.readyState === 'live' ? audioTrack : null;
    this.hostingSourceId = sourceId;

    useP2PScreenShareStore.getState().setIsHosting(true);

    const engineMode = useP2PScreenShareStore.getState().streamEngineMode;
    // Security (CRIT-5): native_gpu captures an entire physical monitor; never
    // announce or start native_gpu when sharing a single window (`window:*`).
    if (engineMode === 'native_gpu' && (!sourceId || sourceId.startsWith('screen:'))) {
      // Automatically announce Native GPU Engine availability to room peers;
      // peers running Desktop + Native GPU reply with their local UDP endpoint
      // and others seamlessly stay on the LiveKit server fallback.
      const store = useP2PScreenShareStore.getState();
      if (this.sendSignal && window.backspace?.startNativeStreamHost) {
        for (const peerId of this.roomPeerUserIds) {
          this.sendSignal(
            peerId,
            roomKey,
            'hello',
            JSON.stringify({
              role: 'native_host',
              codec: store.nativeCodec,
              bitrateMbps: store.nativeBitrateMbps,
              fps: resolveTargetFrameRate(),
            } satisfies SignalEnvelope),
          );
        }
      }
      return;
    }

    for (const peerId of this.roomPeerUserIds) {
      if (this.unsupportedViewers.has(peerId)) continue;
      if (this.outboundSessions.size >= MAX_P2P_OUTBOUND_SESSIONS) break;
      void this.startOutboundToViewer(peerId);
    }
  }

  stopHosting(): void {
    const wasNative = useP2PScreenShareStore.getState().nativeHostRunning;
    if (wasNative || window.backspace?.stopNativeStreamEngine) {
      void window.backspace?.stopNativeStreamEngine?.('host');
      useP2PScreenShareStore.getState().setNativeHostRunning(false);
    }
    if (this.activeRoomKey && this.sendSignal && useP2PScreenShareStore.getState().streamEngineMode === 'native_gpu') {
      for (const peerId of this.roomPeerUserIds) {
        this.sendSignal(peerId, this.activeRoomKey, 'bye', JSON.stringify({ role: 'native_host' } satisfies SignalEnvelope));
      }
    }
    for (const viewerId of Array.from(this.outboundSessions.keys())) {
      this.closeOutboundSession(viewerId, true);
    }
    // Never stop `hostingVideoTrack` / `hostingAudioTrack` here — they are shared
    // references owned by `screenShare.ts` / LiveKit.
    this.hostingVideoTrack = null;
    this.hostingAudioTrack = null;
    this.hostingSourceId = null;
    useP2PScreenShareStore.getState().clearOutboundPeers();
  }

  leaveRoom(): void {
    this.stopHosting();
    for (const sharerId of Array.from(this.inboundSessions.keys())) {
      this.closeInboundSession(sharerId);
    }
    this.roomPeerUserIds.clear();
    this.unsupportedViewers.clear();
    this.activeChannelId = null;
    this.activeRoomKey = null;
    useP2PScreenShareStore.getState().clearAll();
  }

  /**
   * Sends a `pointer:ping` directly over the low-latency P2P control DataChannel
   * if connected to the sharer. Returns `true` when delivered via P2P so callers
   * can skip or keep LiveKit fallback as needed.
   */
  sendPointerPing(sharerUserId: string, msg: P2PPointerPingMessage): boolean {
    const inbound = this.inboundSessions.get(sharerUserId);
    if (inbound?.ctrlChannel && inbound.ctrlChannel.readyState === 'open') {
      try {
        inbound.ctrlChannel.send(encodeP2PControlMessage(msg));
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  /**
   * Sends a Phase B/C control message directly over an open P2P screen control
   * DataChannel (either outbound host->viewer or inbound viewer->host).
   */
  sendControlMessage(peerUserId: string, msg: P2PScreenControlMessage): boolean {
    const outbound = this.outboundSessions.get(peerUserId);
    if (outbound?.ctrlChannel && outbound.ctrlChannel.readyState === 'open') {
      try {
        outbound.ctrlChannel.send(encodeP2PControlMessage(msg));
        return true;
      } catch {
        return false;
      }
    }
    const inbound = this.inboundSessions.get(peerUserId);
    if (inbound?.ctrlChannel && inbound.ctrlChannel.readyState === 'open') {
      try {
        inbound.ctrlChannel.send(encodeP2PControlMessage(msg));
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  async handleIncomingSignal(signal: IncomingScreenP2PSignal): Promise<void> {
    if (!signal.roomKey.startsWith('screen:')) return;
    if (!this.myUserId || signal.fromUserId === this.myUserId) return;

    const channelId = signal.roomKey.slice('screen:'.length);
    if (!this.canUseP2PInChannel(channelId)) return;

    if (signal.kind === 'bye') {
      const env = parseSignalEnvelope(signal.payload);
      if (env?.role === 'native_host') {
        void window.backspace?.stopNativeStreamEngine?.('viewer');
        useP2PScreenShareStore.getState().setNativeViewerRunning(false);
        return;
      }
      if (env?.role === 'host') {
        this.closeInboundSession(signal.fromUserId);
      } else if (env?.role === 'viewer') {
        this.closeOutboundSession(signal.fromUserId, false);
      } else {
        this.closeInboundSession(signal.fromUserId);
        this.closeOutboundSession(signal.fromUserId, false);
      }
      return;
    }

    const env = parseSignalEnvelope(signal.payload);
    if (!env) return;

    // Automatic Native GPU Engine negotiation (no manual IP entry; silent server fallback if unavailable)
    // Security gate: only accept native_host when actively watching that peer in the current room,
    // and only accept native_viewer when actively hosting a live screen share in the current room.
    if (env.role === 'native_host' && signal.kind === 'hello') {
      if (useP2PScreenShareStore.getState().streamEngineMode !== 'native_gpu') return;
      if (!this.roomPeerUserIds.has(signal.fromUserId)) return;
      if (!useVoiceStore.getState().watchingStreams.has(signal.fromUserId)) return;
      if (!window.backspace?.probeNativeStreamEngine || !window.backspace?.startNativeStreamViewer) return;
      const probe = await window.backspace.probeNativeStreamEngine().catch(() => null);
      if (!probe?.ffplayFound || !probe.localIp) return;
      const listenPort = useP2PScreenShareStore.getState().nativeListenPort || 47998;
      const started = await window.backspace.startNativeStreamViewer({ listenPort }).catch(() => ({ ok: false }));
      if (!started.ok) return;
      useP2PScreenShareStore.getState().setNativeViewerRunning(true);
      this.sendSignal?.(
        signal.fromUserId,
        signal.roomKey,
        'offer',
        JSON.stringify({ role: 'native_viewer', ip: probe.localIp, port: listenPort } satisfies SignalEnvelope),
      );
      return;
    }

    if (env.role === 'native_viewer' && signal.kind === 'offer' && env.ip && env.port) {
      if (useP2PScreenShareStore.getState().streamEngineMode !== 'native_gpu') return;
      if (!this.hostingVideoTrack || !useVoiceStore.getState().isScreenSharing) return;
      // Security (CRIT-5): native GPU capture grabs an entire physical monitor;
      // never engage it when the user chose a single-window share (`window:*`).
      if (this.hostingSourceId && !this.hostingSourceId.startsWith('screen:')) return;
      if (!this.roomPeerUserIds.has(signal.fromUserId)) return;
      if (!window.backspace?.startNativeStreamHost) return;
      const store = useP2PScreenShareStore.getState();
      const res = await window.backspace.startNativeStreamHost({
        target: `${env.ip}:${env.port}`,
        codec: store.nativeCodec,
        bitrateMbps: store.nativeBitrateMbps,
        fps: resolveTargetFrameRate(),
      }).catch(() => ({ ok: false }));
      if (res.ok) {
        useP2PScreenShareStore.getState().setNativeHostRunning(true);
      }
      return;
    }

    // Signals from a host are handled by our inbound (viewer) session
    if (env.role === 'host') {
      await this.handleHostSignal(signal.fromUserId, signal.roomKey, signal.kind, env);
      return;
    }

    // Signals from a viewer are handled by our outbound (host) session
    if (env.role === 'viewer') {
      await this.handleViewerSignal(signal.fromUserId, signal.kind, env);
    }
  }

  private async startOutboundToViewer(viewerUserId: string): Promise<void> {
    if (!this.activeRoomKey || !this.sendSignal || !this.hostingVideoTrack) return;
    if (typeof RTCPeerConnection === 'undefined') return;

    this.closeOutboundSession(viewerUserId, false);

    const pc = new RTCPeerConnection({ iceServers: this.getIceServers() });
    const roomKey = this.activeRoomKey;

    const session: OutboundScreenSession = {
      viewerUserId,
      roomKey,
      pc,
      ctrlChannel: null,
      videoSender: null,
      audioSender: null,
      pendingIce: [],
      answerTimer: null,
      statsTimer: null,
      lastBytes: 0,
      lastTimestampMs: 0,
      metrics: {
        userId: viewerUserId,
        state: 'connecting',
        route: 'unknown',
        rttMs: null,
        bitrateKbps: null,
        fps: null,
        width: null,
        height: null,
        controlChannelReady: false,
        lastUpdatedAt: Date.now(),
      },
    };

    this.outboundSessions.set(viewerUserId, session);
    useP2PScreenShareStore.getState().upsertOutboundPeer(session.metrics);

    // Separate low-latency control channel for pointer:ping (Phase A) and future opt-in control (Phase B/C)
    const ctrl = pc.createDataChannel(SCREEN_CTRL_CHANNEL_LABEL, {
      ordered: false,
      maxRetransmits: 0,
    });
    session.ctrlChannel = ctrl;
    this.wireControlChannel(ctrl, viewerUserId, 'host', session);

    // Media channel: high-sharpness screen video + optional isolated audio
    const mediaStream = new MediaStream();
    mediaStream.addTrack(this.hostingVideoTrack);
    session.videoSender = pc.addTrack(this.hostingVideoTrack, mediaStream);
    if (this.hostingAudioTrack && this.hostingAudioTrack.readyState === 'live') {
      mediaStream.addTrack(this.hostingAudioTrack);
      session.audioSender = pc.addTrack(this.hostingAudioTrack, mediaStream);
    }

    await this.applyHighSharpnessSenderParams(session.videoSender);

    pc.onicecandidate = (e) => {
      if (e.candidate && this.sendSignal) {
        this.sendSignal(
          viewerUserId,
          roomKey,
          'ice',
          JSON.stringify({ role: 'host', candidate: e.candidate.toJSON() } satisfies SignalEnvelope),
        );
      }
    };

    pc.onconnectionstatechange = () => {
      session.metrics = {
        ...session.metrics,
        state: mapConnectionState(pc.connectionState),
        lastUpdatedAt: Date.now(),
      };
      useP2PScreenShareStore.getState().upsertOutboundPeer(session.metrics);
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        this.closeOutboundSession(viewerUserId, false);
      }
    };

    session.statsTimer = setInterval(() => {
      void this.pollOutboundStats(session);
    }, STATS_POLL_INTERVAL_MS);

    try {
      const offer = await pc.createOffer();
      const targetBitrate = resolveTargetBitrateBps();
      const patchedOffer: RTCSessionDescriptionInit = {
        type: offer.type,
        sdp: offer.sdp ? patchLowLatencyScreenSdp(offer.sdp, targetBitrate) : offer.sdp,
      };
      await pc.setLocalDescription(patchedOffer);
      if (pc.localDescription && this.sendSignal) {
        this.sendSignal(
          viewerUserId,
          roomKey,
          'offer',
          JSON.stringify({ role: 'host', sdp: pc.localDescription } satisfies SignalEnvelope),
        );
      }
      // If the viewer never answers (e.g. official Backspace client without
      // Balacopapo P2P screen share), free the GPU encoder slot cleanly.
      session.answerTimer = setTimeout(() => {
        session.answerTimer = null;
        if (this.outboundSessions.get(viewerUserId) !== session) return;
        if (session.pc.signalingState === 'have-local-offer' && session.pc.connectionState !== 'connected') {
          this.unsupportedViewers.add(viewerUserId);
          this.closeOutboundSession(viewerUserId, false);
        }
      }, 12_000);
    } catch {
      this.closeOutboundSession(viewerUserId, false);
    }
  }

  private async applyHighSharpnessSenderParams(sender: RTCRtpSender | null): Promise<void> {
    if (!sender || typeof sender.getParameters !== 'function') return;
    try {
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      const firstEncoding = params.encodings[0] ?? (params.encodings[0] = {});
      params.degradationPreference = 'maintain-resolution';
      firstEncoding.maxBitrate = resolveTargetBitrateBps();
      firstEncoding.maxFramerate = resolveTargetFrameRate();
      firstEncoding.priority = 'high';
      firstEncoding.networkPriority = 'high';
      await sender.setParameters(params);
    } catch {
      // Browser/WebView may reject individual optional fields; keep defaults gracefully.
    }
  }

  private async handleHostSignal(
    sharerUserId: string,
    roomKey: string,
    kind: P2PSignalKind,
    env: SignalEnvelope,
  ): Promise<void> {
    if (typeof RTCPeerConnection === 'undefined') return;

    if (kind === 'offer' && env.sdp) {
      this.closeInboundSession(sharerUserId);
      const pc = new RTCPeerConnection({ iceServers: this.getIceServers() });

      const session: InboundScreenSession = {
        sharerUserId,
        roomKey,
        pc,
        ctrlChannel: null,
        videoTrack: null,
        audioTrack: null,
        pendingIce: [],
        statsTimer: null,
        lastBytes: 0,
        lastTimestampMs: 0,
        metrics: {
          userId: sharerUserId,
          state: 'connecting',
          route: 'unknown',
          rttMs: null,
          bitrateKbps: null,
          fps: null,
          width: null,
          height: null,
          controlChannelReady: false,
          lastUpdatedAt: Date.now(),
        },
      };

      this.inboundSessions.set(sharerUserId, session);
      this.publishInboundStore(session);

      pc.ontrack = (e) => {
        if (e.track.kind === 'video') {
          session.videoTrack = e.track;
          e.track.onended = () => {
            if (session.videoTrack === e.track) {
              session.videoTrack = null;
              this.publishInboundStore(session);
            }
          };
        } else if (e.track.kind === 'audio') {
          session.audioTrack = e.track;
          e.track.onended = () => {
            if (session.audioTrack === e.track) {
              session.audioTrack = null;
              this.publishInboundStore(session);
            }
          };
        }
        this.publishInboundStore(session);
      };

      pc.ondatachannel = (e) => {
        if (e.channel.label === SCREEN_CTRL_CHANNEL_LABEL) {
          session.ctrlChannel = e.channel;
          this.wireControlChannel(e.channel, sharerUserId, 'viewer', session);
        }
      };

      pc.onicecandidate = (e) => {
        if (e.candidate && this.sendSignal) {
          this.sendSignal(
            sharerUserId,
            roomKey,
            'ice',
            JSON.stringify({ role: 'viewer', candidate: e.candidate.toJSON() } satisfies SignalEnvelope),
          );
        }
      };

      pc.onconnectionstatechange = () => {
        session.metrics = {
          ...session.metrics,
          state: mapConnectionState(pc.connectionState),
          lastUpdatedAt: Date.now(),
        };
        this.publishInboundStore(session);
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          this.closeInboundSession(sharerUserId);
        }
      };

      session.statsTimer = setInterval(() => {
        void this.pollInboundStats(session);
      }, STATS_POLL_INTERVAL_MS);

      try {
        await pc.setRemoteDescription(env.sdp);
        for (const cand of session.pendingIce) {
          await pc.addIceCandidate(cand).catch(() => {});
        }
        session.pendingIce = [];
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        if (pc.localDescription && this.sendSignal) {
          this.sendSignal(
            sharerUserId,
            roomKey,
            'answer',
            JSON.stringify({ role: 'viewer', sdp: pc.localDescription } satisfies SignalEnvelope),
          );
        }
      } catch {
        this.closeInboundSession(sharerUserId);
      }
      return;
    }

    if (kind === 'ice' && env.candidate) {
      const session = this.inboundSessions.get(sharerUserId);
      if (!session) return;
      if (session.pc.remoteDescription) {
        await session.pc.addIceCandidate(env.candidate).catch(() => {});
      } else {
        session.pendingIce.push(env.candidate);
      }
    }
  }

  private async handleViewerSignal(
    viewerUserId: string,
    kind: P2PSignalKind,
    env: SignalEnvelope,
  ): Promise<void> {
    const session = this.outboundSessions.get(viewerUserId);
    if (!session) return;

    if (kind === 'answer' && env.sdp) {
      try {
        await session.pc.setRemoteDescription(env.sdp);
        for (const cand of session.pendingIce) {
          await session.pc.addIceCandidate(cand).catch(() => {});
        }
        session.pendingIce = [];
      } catch {
        this.closeOutboundSession(viewerUserId, false);
      }
      return;
    }

    if (kind === 'ice' && env.candidate) {
      if (session.pc.remoteDescription) {
        await session.pc.addIceCandidate(env.candidate).catch(() => {});
      } else {
        session.pendingIce.push(env.candidate);
      }
    }
  }

  private wireControlChannel(
    channel: RTCDataChannel,
    peerUserId: string,
    localRole: 'host' | 'viewer',
    session: OutboundScreenSession | InboundScreenSession,
  ): void {
    channel.onopen = () => {
      session.metrics = { ...session.metrics, controlChannelReady: true, lastUpdatedAt: Date.now() };
      if (localRole === 'host') {
        useP2PScreenShareStore.getState().upsertOutboundPeer(session.metrics);
        remoteControlManager.announceHostStatus(peerUserId);
      } else {
        this.publishInboundStore(session as InboundScreenSession);
      }
    };

    channel.onclose = () => {
      session.metrics = { ...session.metrics, controlChannelReady: false, lastUpdatedAt: Date.now() };
      if (localRole === 'host') {
        useP2PScreenShareStore.getState().upsertOutboundPeer(session.metrics);
      } else {
        this.publishInboundStore(session as InboundScreenSession);
      }
    };

    channel.onmessage = (event) => {
      if (typeof event.data !== 'string') return;
      const msg = parseP2PControlMessage(event.data);
      if (!msg) return;

      const rcState = useRemoteControlStore.getState();
      const allowed = isRemoteControlInputAllowed(peerUserId, msg, {
        allowRemoteControlRequests: rcState.allowRequests,
        activeControllerUserId: rcState.activeController?.userId ?? null,
        activeSessionToken: rcState.activeController?.sessionToken ?? null,
      });
      if (!allowed) return;

      if (msg.type === 'pointer:ping') {
        const participants = useVoiceStore.getState().participants;
        const sender = participants.find((p) => p.userId === peerUserId || p.identity === peerUserId);
        const senderIdentity = sender?.identity ?? peerUserId;
        const senderName = sender?.username || peerUserId;
        const color = msg.color ?? pointerColorForIdentity(senderIdentity);

        useStreamPointerStore.getState().upsertPointer({
          streamIdentity: msg.streamIdentity,
          senderIdentity,
          senderName,
          x: msg.x,
          y: msg.y,
          mode: msg.mode,
          color,
        });

        // If we are the host and OS click-through overlay is enabled, forward directly
        if (localRole === 'host' && useVoiceStore.getState().streamPointerOverlayEnabled) {
          if (msg.mode === 'clear') {
            window.backspace?.dispatchOverlayEvent?.({ kind: 'pointer_clear' });
          } else if (window.backspace?.dispatchOverlayEvent) {
            window.backspace.dispatchOverlayEvent({
              kind: 'pointer_ping',
              x: msg.x,
              y: msg.y,
              senderName,
              color,
            });
          } else if (window.backspace?.showStreamPointerOverlay) {
            window.backspace.showStreamPointerOverlay({
              x: msg.x,
              y: msg.y,
              senderName,
              color,
            });
          }
        }
        return;
      }

      if (
        msg.type === 'input:status'
        || msg.type === 'input:request'
        || msg.type === 'input:grant'
        || msg.type === 'input:revoke'
        || msg.type === 'input:mouse'
        || msg.type === 'input:key'
      ) {
        const participants = useVoiceStore.getState().participants;
        const sender = participants.find((p) => p.userId === peerUserId || p.identity === peerUserId);
        const senderName = sender?.username || peerUserId;
        remoteControlManager.handleIncomingControlMessage(peerUserId, senderName, msg);
      }
    };
  }

  private async pollOutboundStats(session: OutboundScreenSession): Promise<void> {
    if (session.pc.connectionState === 'closed') return;
    try {
      const report = await session.pc.getStats();
      const parsed = this.extractVideoAndRouteStats(report, 'outbound-rtp', session.lastBytes, session.lastTimestampMs);
      session.lastBytes = parsed.nextBytes;
      session.lastTimestampMs = parsed.nextTimestampMs;
      session.metrics = {
        ...session.metrics,
        state: mapConnectionState(session.pc.connectionState),
        route: parsed.route,
        rttMs: parsed.rttMs,
        bitrateKbps: parsed.bitrateKbps ?? session.metrics.bitrateKbps,
        fps: parsed.fps ?? session.metrics.fps,
        width: parsed.width ?? session.metrics.width,
        height: parsed.height ?? session.metrics.height,
        lastUpdatedAt: Date.now(),
      };
      useP2PScreenShareStore.getState().upsertOutboundPeer(session.metrics);
    } catch {
      // Ignore transient getStats errors
    }
  }

  private async pollInboundStats(session: InboundScreenSession): Promise<void> {
    if (session.pc.connectionState === 'closed') return;
    try {
      const report = await session.pc.getStats();
      const parsed = this.extractVideoAndRouteStats(report, 'inbound-rtp', session.lastBytes, session.lastTimestampMs);
      session.lastBytes = parsed.nextBytes;
      session.lastTimestampMs = parsed.nextTimestampMs;
      session.metrics = {
        ...session.metrics,
        state: mapConnectionState(session.pc.connectionState),
        route: parsed.route,
        rttMs: parsed.rttMs,
        bitrateKbps: parsed.bitrateKbps ?? session.metrics.bitrateKbps,
        fps: parsed.fps ?? session.metrics.fps,
        width: parsed.width ?? session.metrics.width,
        height: parsed.height ?? session.metrics.height,
        lastUpdatedAt: Date.now(),
      };
      this.publishInboundStore(session);
    } catch {
      // Ignore transient getStats errors
    }
  }

  private extractVideoAndRouteStats(
    report: RTCStatsReport,
    rtpType: 'outbound-rtp' | 'inbound-rtp',
    prevBytes: number,
    prevTimestampMs: number,
  ): {
    route: P2PRouteKind;
    rttMs: number | null;
    bitrateKbps: number | null;
    fps: number | null;
    width: number | null;
    height: number | null;
    nextBytes: number;
    nextTimestampMs: number;
  } {
    let route: P2PRouteKind = 'unknown';
    let rttMs: number | null = null;
    let bitrateKbps: number | null = null;
    let fps: number | null = null;
    let width: number | null = null;
    let height: number | null = null;
    let nextBytes = prevBytes;
    let nextTimestampMs = prevTimestampMs;

    const candidates = new Map<string, string>();
    let selectedPair: Record<string, unknown> | null = null;

    report.forEach((stat: Record<string, unknown>) => {
      if (stat.type === 'local-candidate' || stat.type === 'remote-candidate') {
        if (typeof stat.id === 'string' && typeof stat.candidateType === 'string') {
          candidates.set(stat.id, stat.candidateType);
        }
      } else if (stat.type === 'candidate-pair') {
        if (stat.state === 'succeeded' && (stat.nominated || stat.selected)) {
          selectedPair = stat;
        }
      } else if (stat.type === rtpType && stat.kind === 'video') {
        const bytes = rtpType === 'outbound-rtp'
          ? (typeof stat.bytesSent === 'number' ? stat.bytesSent : 0)
          : (typeof stat.bytesReceived === 'number' ? stat.bytesReceived : 0);
        const ts = typeof stat.timestamp === 'number' ? stat.timestamp : Date.now();
        if (prevTimestampMs > 0 && ts > prevTimestampMs && bytes >= prevBytes) {
          const dtSec = (ts - prevTimestampMs) / 1000;
          if (dtSec > 0) {
            bitrateKbps = Math.round(((bytes - prevBytes) * 8) / dtSec / 1000);
          }
        }
        nextBytes = bytes;
        nextTimestampMs = ts;
        if (typeof stat.framesPerSecond === 'number') fps = Math.round(stat.framesPerSecond);
        if (typeof stat.frameWidth === 'number') width = Math.round(stat.frameWidth);
        if (typeof stat.frameHeight === 'number') height = Math.round(stat.frameHeight);
      }
    });

    if (selectedPair) {
      const pair = selectedPair as Record<string, unknown>;
      if (typeof pair.currentRoundTripTime === 'number') {
        rttMs = Math.max(1, Math.round(pair.currentRoundTripTime * 1000));
      }
      const localType = typeof pair.localCandidateId === 'string' ? candidates.get(pair.localCandidateId) : undefined;
      const remoteType = typeof pair.remoteCandidateId === 'string' ? candidates.get(pair.remoteCandidateId) : undefined;
      if (localType === 'relay' || remoteType === 'relay') {
        route = 'relay';
      } else if (localType === 'host' && remoteType === 'host') {
        route = 'lan';
      } else if (localType || remoteType) {
        route = 'nat';
      }
    }

    return { route, rttMs, bitrateKbps, fps, width, height, nextBytes, nextTimestampMs };
  }

  private publishInboundStore(session: InboundScreenSession): void {
    const entry: P2PInboundScreenStream = {
      ...session.metrics,
      videoTrack: session.videoTrack,
      audioTrack: session.audioTrack,
    };
    useP2PScreenShareStore.getState().upsertInboundStream(entry);
  }

  private closeOutboundSession(viewerUserId: string, notifyRemote: boolean): void {
    const session = this.outboundSessions.get(viewerUserId);
    if (!session) return;
    this.outboundSessions.delete(viewerUserId);
    if (session.answerTimer) {
      clearTimeout(session.answerTimer);
      session.answerTimer = null;
    }
    if (session.statsTimer) clearInterval(session.statsTimer);
    if (notifyRemote && this.sendSignal) {
      this.sendSignal(
        viewerUserId,
        session.roomKey,
        'bye',
        JSON.stringify({ role: 'host' } satisfies SignalEnvelope),
      );
    }
    try { session.ctrlChannel?.close(); } catch { /* ignore */ }
    try { session.pc.close(); } catch { /* ignore */ }
    useP2PScreenShareStore.getState().removeOutboundPeer(viewerUserId);
    remoteControlManager.handlePeerDisconnected(viewerUserId);
  }

  private closeInboundSession(sharerUserId: string): void {
    const session = this.inboundSessions.get(sharerUserId);
    if (!session) return;
    this.inboundSessions.delete(sharerUserId);
    if (session.statsTimer) clearInterval(session.statsTimer);
    try { session.ctrlChannel?.close(); } catch { /* ignore */ }
    try { session.pc.close(); } catch { /* ignore */ }
    useP2PScreenShareStore.getState().removeInboundStream(sharerUserId);
    remoteControlManager.handlePeerDisconnected(sharerUserId);
  }
}
