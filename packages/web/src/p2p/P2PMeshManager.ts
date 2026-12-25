import type { P2PSignalKind } from '@backspace/shared';
import { useP2PStore, type P2PAudioRoute, type P2PPeerState, type P2PRouteKind } from '../stores/p2pStore';
import { useSpaceStore } from '../stores/spaceStore';
import { hasPermissionBit, PermissionBits } from '../utils/permissions';
import { computeSmoothedRttMs, evaluateP2PAudioRoute, P2P_RTT_WINDOW_SIZE } from './p2pAudioRouting';

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

const CTRL_CHANNEL_LABEL = 'balacopapo-ctrl';
const FILE_CHANNEL_LABEL = 'balacopapo-files';
const FILE_CHUNK_SIZE = 16 * 1024;
const HIGH_WATER_MARK = 256 * 1024;
const PING_INTERVAL_MS = 3_000;
const DEGRADED_RTT_MS = 350;
const CHANNEL_OPEN_TIMEOUT_MS = 18_000;
const HANDSHAKE_RETRY_DELAYS_MS = [3_500, 5_500, 8_500, 12_000];

export interface IncomingP2PSignal {
  fromUserId: string;
  roomKey: string;
  kind: P2PSignalKind;
  payload?: string;
}

type SignalSender = (
  targetUserId: string,
  roomKey: string,
  kind: P2PSignalKind,
  payload?: string,
) => void;

interface IncomingFileOffer {
  id: string;
  peerUserId: string;
  fileName: string;
  mimeType: string;
  totalBytes: number;
}

interface IncomingFileBuffer {
  id: string;
  fileName: string;
  mimeType: string;
  totalBytes: number;
  receivedBytes: number;
  chunks: ArrayBuffer[];
}

interface PeerSession {
  userId: string;
  roomKey: string;
  polite: boolean;
  pc: RTCPeerConnection;
  ctrlChannel: RTCDataChannel | null;
  fileChannel: RTCDataChannel | null;
  makingOffer: boolean;
  lastOfferSentAtMs: number;
  hasReceivedSignal: boolean;
  handshakeAttempts: number;
  handshakeTimer: ReturnType<typeof setTimeout> | null;
  pingTimer: ReturnType<typeof setInterval> | null;
  pendingPings: Map<number, number>;
  pendingIncomingOffers: Map<string, IncomingFileOffer>;
  incomingFiles: Map<string, IncomingFileBuffer>;
  activeIncomingFileId: string | null;
  rttMs: number | null;
  rttSamples: number[];
  worseSinceMs: number | null;
  betterSinceMs: number | null;
  peerInstanceRttMs: number | null;
  serverPathRttMs: number | null;
  audioRoute: P2PAudioRoute;
  audioSender: RTCRtpSender | null;
  remoteAudioTrack: MediaStreamTrack | null;
  inboundAudioPackets: number;
  lastInboundAudioAdvanceMs: number;
  route: P2PRouteKind;
  fileChannelWaiters: Array<() => void>;
  pendingIceCandidates: RTCIceCandidateInit[];
}

/**
 * Hybrid P2P Mesh Manager (Phase 2A + 2B + survival/failover foundation for 2C).
 *
 * - Works both inside voice calls (automatic mesh for latency map) and on-demand
 *   in Direct Messages for consent-gated P2P file transfers.
 * - Mandatory receiver consent: sender transmits only a `file_offer` metadata
 *   frame first; zero file bytes leave the sender until the receiver explicitly
 *   clicks Accept (`file_accept`).
 */
const POST_RECONNECT_PEER_GRACE_MS = 20_000;

function isRemoteAudioTrackLive(track: MediaStreamTrack | null): boolean {
  return Boolean(track && track.readyState === 'live' && !track.muted);
}

export class P2PMeshManager {
  private static instance: P2PMeshManager | null = null;
  private sessions = new Map<string, PeerSession>();
  private pendingOutgoingFiles = new Map<string, { peerUserId: string; file: File }>();
  private myUserId: string | null = null;
  private currentRoomKey: string | null = null;
  private sendSignal: SignalSender | null = null;
  private sourceLocalAudioTrack: MediaStreamTrack | null = null;
  private localAudioTrack: MediaStreamTrack | null = null;
  private ownsLocalAudioTrack = false;
  private localAudioMuted = false;
  private serverOnline = true;
  private serverReconnectedAtMs = 0;
  private reconnectGraceTimer: ReturnType<typeof setTimeout> | null = null;
  private lastDesiredPeerIds = new Set<string>();
  /**
   * Peers in the current room that never replied to P2P signaling (e.g. users
   * on the upstream Backspace client without Balacopapo P2P support). Cleared
   * if they leave the room or later send any P2P signal.
   */
  private unsupportedPeers = new Map<string, string>();
  private rebuildCounts = new Map<string, number>();
  private pingSeq = 0;
  private transferSeq = 0;

  private constructor() {}

  static getInstance(): P2PMeshManager {
    if (!P2PMeshManager.instance) {
      P2PMeshManager.instance = new P2PMeshManager();
    }
    return P2PMeshManager.instance;
  }

  setLocalUserId(userId: string | null): void {
    this.myUserId = userId;
  }

  registerSignalSender(sender: SignalSender): void {
    this.sendSignal = sender;
  }

  private isInReconnectGrace(): boolean {
    return this.serverReconnectedAtMs > 0
      && Date.now() - this.serverReconnectedAtMs < POST_RECONNECT_PEER_GRACE_MS;
  }

  hasSurvivingVoicePeer(): boolean {
    if (!this.currentRoomKey) return false;
    return Array.from(this.sessions.values()).some(
      (s) =>
        s.roomKey === this.currentRoomKey
        && (s.pc.connectionState === 'connected' || s.ctrlChannel?.readyState === 'open')
        && Boolean(s.remoteAudioTrack && s.remoteAudioTrack.readyState === 'live'),
    );
  }

  /**
   * Attaches or replaces the local microphone track on all voice-room P2P sessions
   * so direct P2P voice audio can flow immediately when RTT math favors P2P or
   * during server-outage survival mode.
   *
   * Clones the source track so a LiveKit Room.disconnect() stopping its published
   * track cannot kill the audio flowing over direct P2P peer connections.
   */
  setLocalAudioTrack(track: MediaStreamTrack | null, opts?: { ownTrack?: boolean }): void {
    // During server-outage Survival Mode (or the 20s post-reconnect grace window while
    // LiveKit is still republishing the microphone), keep our live cloned track attached
    // so direct P2P audio never drops or goes silent mid-recovery.
    if (
      track === null
      && (!this.serverOnline || this.isInReconnectGrace())
      && this.localAudioTrack?.readyState === 'live'
      && this.hasSurvivingVoicePeer()
    ) {
      return;
    }

    if (
      track !== null
      && track === this.sourceLocalAudioTrack
      && this.localAudioTrack?.readyState === 'live'
    ) {
      return;
    }

    const oldClone = this.localAudioTrack;
    const oldOwned = this.ownsLocalAudioTrack;
    this.sourceLocalAudioTrack = track;

    let nextClone: MediaStreamTrack | null = null;
    let nextOwned = false;
    if (track && track.readyState === 'live') {
      if (opts?.ownTrack) {
        // Caller provided a dedicated WebAudio destination track — use it directly
        // without `.clone()` to avoid Chromium Linux silent-cloned-destination bug.
        nextClone = track;
        nextOwned = true;
      } else {
        try {
          nextClone = track.clone();
          nextOwned = true;
        } catch {
          nextClone = track;
          nextOwned = false;
        }
      }
      nextClone.enabled = !this.localAudioMuted && track.enabled;
    }
    this.localAudioTrack = nextClone;
    this.ownsLocalAudioTrack = nextOwned;

    for (const session of this.sessions.values()) {
      if (session.roomKey.startsWith('dm:') && session.roomKey !== this.currentRoomKey) continue;
      this.syncLocalAudioOnSession(session);
    }

    if (oldClone && oldClone !== nextClone && oldOwned) {
      try { oldClone.stop(); } catch { /* ignore */ }
    }
  }

  /**
   * Mirrors local microphone mute state onto the cloned P2P audio track so
   * muting/unmuting works both in normal hybrid mode and during Survival Mode.
   */
  setLocalAudioMuted(muted: boolean): void {
    this.localAudioMuted = muted;
    if (this.localAudioTrack && this.localAudioTrack.readyState === 'live') {
      this.localAudioTrack.enabled = !muted;
    }
  }

  /**
   * Updates whether the LiveKit/instance server is currently reachable.
   * When the server drops unexpectedly while >= 1 P2P peer is connected,
   * enters Survival Mode (double failover) so peers keep talking uninterrupted.
   */
  setServerOnline(online: boolean): void {
    if (this.serverOnline === online) return;
    const wasOffline = !this.serverOnline;
    this.serverOnline = online;

    if (online && wasOffline) {
      // Give peers 20 seconds to finish rejoining LiveKit after a server restart
      // before pruning P2P sessions that aren't yet in LiveKit's participant list.
      this.serverReconnectedAtMs = Date.now();
      if (this.reconnectGraceTimer) clearTimeout(this.reconnectGraceTimer);
      this.reconnectGraceTimer = setTimeout(() => {
        this.reconnectGraceTimer = null;
        this.pruneAbsentRoomPeers();
      }, POST_RECONNECT_PEER_GRACE_MS);
    } else if (!online) {
      this.serverReconnectedAtMs = 0;
      if (this.reconnectGraceTimer) {
        clearTimeout(this.reconnectGraceTimer);
        this.reconnectGraceTimer = null;
      }
    }

    const hasSurvivingPeer = this.hasSurvivingVoicePeer();
    useP2PStore.getState().setSurvivalMode(!online && hasSurvivingPeer);

    for (const session of this.sessions.values()) {
      this.publishPeerState(session, this.computeHealthState(session));
    }
  }

  private pruneAbsentRoomPeers(): void {
    if (!this.serverOnline || !this.currentRoomKey || this.isInReconnectGrace()) return;
    for (const [peerId, session] of this.sessions) {
      if (session.roomKey === this.currentRoomKey && !this.lastDesiredPeerIds.has(peerId)) {
        this.closePeer(peerId, true);
      }
    }
  }

  private syncLocalAudioOnSession(session: PeerSession): void {
    const track = this.localAudioTrack;
    try {
      if (session.audioSender) {
        void session.audioSender.replaceTrack(track).catch(() => {});
        return;
      }
      if (track && session.pc.signalingState !== 'closed') {
        const stream = new MediaStream([track]);
        session.audioSender = session.pc.addTrack(track, stream);
        // Only renegotiate immediately if we are impolite OR the initial handshake
        // has already opened the control channel. Letting a polite peer fire an
        // offer mid-initial-handshake causes avoidable glare when a new peer joins.
        const initialHandshakeDone = session.ctrlChannel?.readyState === 'open';
        if (session.pc.signalingState === 'stable' && (!session.polite || initialHandshakeDone)) {
          void this.createAndSendOffer(session);
        }
      }
    } catch {
      // Ignore transient sender error while peer is closing
    }
  }

  private isP2PAllowedForRoom(roomKey: string | null): boolean {
    if (!roomKey || !roomKey.startsWith('voice:')) return true;
    const channelId = roomKey.slice('voice:'.length);
    const chPerms = useSpaceStore.getState().channelPermissions.get(channelId);
    if (chPerms === undefined) return true; // DM voice call or not yet loaded
    return hasPermissionBit(chPerms, PermissionBits.USE_P2P);
  }

  /**
   * Synchronizes the mesh with the peers currently in the active voice room.
   * Direct DM file sessions (`roomKey.startsWith('dm:')`) are preserved until finished.
   */
  syncRoomPeers(myUserId: string, roomKey: string | null, remoteUserIds: string[]): void {
    this.myUserId = myUserId;
    const store = useP2PStore.getState();

    if (!store.enabled || !roomKey || !this.isP2PAllowedForRoom(roomKey)) {
      if (this.currentRoomKey !== null || store.activeRoomKey !== null) {
        this.leaveRoom();
      }
      return;
    }

    if (this.currentRoomKey && this.currentRoomKey !== roomKey) {
      this.leaveRoom();
    }

    this.currentRoomKey = roomKey;
    store.setActiveRoomKey(roomKey);

    const desired = new Set(remoteUserIds.filter((id) => id && id !== myUserId));
    this.lastDesiredPeerIds = desired;

    // In Survival Mode (or during the 20s post-reconnect grace window while all peers
    // are rejoining LiveKit), preserve already-connected direct P2P peers so users
    // keep talking uninterrupted instead of being dropped mid-sentence.
    if (this.serverOnline && !this.isInReconnectGrace()) {
      for (const [peerId, session] of this.sessions) {
        if (session.roomKey === roomKey && !desired.has(peerId)) {
          this.closePeer(peerId, true);
        }
      }
      for (const [peerId, unsupportedRoom] of this.unsupportedPeers) {
        if (unsupportedRoom === roomKey && !desired.has(peerId)) {
          this.unsupportedPeers.delete(peerId);
          this.rebuildCounts.delete(peerId);
        }
      }
    }

    for (const peerId of desired) {
      if (this.unsupportedPeers.get(peerId) === roomKey) continue;
      if (!this.sessions.has(peerId)) {
        this.ensureSession(peerId, roomKey, true);
      }
    }
  }

  leaveRoom(): void {
    const prevRoom = this.currentRoomKey;
    for (const [peerId, session] of this.sessions) {
      if (!prevRoom || session.roomKey === prevRoom) {
        this.closePeer(peerId, true);
      }
    }
    this.currentRoomKey = null;
    this.serverOnline = true;
    this.serverReconnectedAtMs = 0;
    this.lastDesiredPeerIds.clear();
    this.unsupportedPeers.clear();
    this.rebuildCounts.clear();
    if (this.reconnectGraceTimer) {
      clearTimeout(this.reconnectGraceTimer);
      this.reconnectGraceTimer = null;
    }
    if (this.localAudioTrack && this.ownsLocalAudioTrack) {
      try { this.localAudioTrack.stop(); } catch { /* ignore */ }
    }
    this.localAudioTrack = null;
    this.sourceLocalAudioTrack = null;
    this.ownsLocalAudioTrack = false;
    const store = useP2PStore.getState();
    store.setActiveRoomKey(null);
    store.setSurvivalMode(false);
  }

  async handleIncomingSignal(signal: IncomingP2PSignal): Promise<void> {
    if (!useP2PStore.getState().enabled) return;
    if (!this.isP2PAllowedForRoom(signal.roomKey)) return;
    if (!this.myUserId || signal.fromUserId === this.myUserId) return;

    if (signal.kind === 'bye') {
      const existing = this.sessions.get(signal.fromUserId);
      if (existing && existing.roomKey === signal.roomKey) {
        this.closePeer(signal.fromUserId, false);
      }
      return;
    }

    // Security gate (anti-ICE IP leak): for voice channels, only accept signaling from
    // peers who are actually in our active voice room.
    if (signal.roomKey.startsWith('ch:') || signal.roomKey.startsWith('voice:')) {
      if (signal.roomKey !== this.currentRoomKey || !this.lastDesiredPeerIds.has(signal.fromUserId)) {
        return;
      }
    }

    // Peer proved it speaks P2P signaling — clear any earlier non-P2P classification.
    this.unsupportedPeers.delete(signal.fromUserId);

    const session = this.ensureSession(signal.fromUserId, signal.roomKey, false);
    session.hasReceivedSignal = true;
    const { pc } = session;

    try {
      if (signal.kind === 'hello') {
        if (!session.polite) {
          if (pc.signalingState === 'stable') {
            await this.createAndSendOffer(session);
          } else if (
            pc.signalingState === 'have-local-offer'
            && session.ctrlChannel?.readyState !== 'open'
          ) {
            // Joining peer missed our early initial offer and just came online with `hello`.
            // Re-emit our active local offer (or regenerate if stale) so they can answer immediately.
            if (pc.localDescription && Date.now() - session.lastOfferSentAtMs < 3_000) {
              this.emitSignal(session.userId, session.roomKey, 'offer', JSON.stringify(pc.localDescription));
            } else {
              await this.createAndSendOffer(session, true);
            }
          }
        } else if (session.ctrlChannel?.readyState !== 'open') {
          // Nudge back if an impolite peer sent hello before roles settled.
          this.emitSignal(session.userId, session.roomKey, 'hello');
        }
        return;
      }

      if (signal.kind === 'offer' && signal.payload) {
        const desc = JSON.parse(signal.payload) as RTCSessionDescriptionInit;
        const offerCollision = session.makingOffer || pc.signalingState !== 'stable';
        if (offerCollision && !session.polite) {
          return;
        }
        if (offerCollision && session.polite && pc.signalingState === 'have-local-offer') {
          await pc.setLocalDescription({ type: 'rollback' });
        }
        await pc.setRemoteDescription(desc);
        await this.flushPendingIceCandidates(session);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        this.emitSignal(session.userId, session.roomKey, 'answer', JSON.stringify(pc.localDescription));
        return;
      }

      if (signal.kind === 'answer' && signal.payload) {
        if (pc.signalingState !== 'have-local-offer') return;
        const desc = JSON.parse(signal.payload) as RTCSessionDescriptionInit;
        await pc.setRemoteDescription(desc);
        await this.flushPendingIceCandidates(session);
        return;
      }

      if (signal.kind === 'ice' && signal.payload) {
        const candidate = JSON.parse(signal.payload) as RTCIceCandidateInit;
        if (!pc.remoteDescription) {
          session.pendingIceCandidates.push(candidate);
          return;
        }
        await pc.addIceCandidate(candidate);
      }
    } catch (err) {
      console.warn('[P2P] Signal error:', signal.kind, signal.fromUserId, err);
    }
  }

  /**
   * Offers a file to a peer (establishing a direct DM P2P session on demand if needed).
   * Zero file bytes are sent until the receiver accepts the offer.
   */
  async sendFileToPeer(peerUserId: string, file: File, roomKey?: string): Promise<void> {
    if (!useP2PStore.getState().enabled) {
      throw new Error('P2P is disabled');
    }
    const effectiveRoomKey = roomKey ?? this.sessions.get(peerUserId)?.roomKey ?? this.currentRoomKey ?? `dm:${peerUserId}`;
    const existing = this.sessions.get(peerUserId);
    if (existing && existing.fileChannel?.readyState !== 'open' && existing.pc.connectionState !== 'connected') {
      // Stale/incomplete handshake from a prior attempt — start fresh so signaling re-fires.
      this.closePeer(peerUserId, false);
    }
    const session = this.ensureSession(peerUserId, effectiveRoomKey, true);
    const dc = await this.waitForFileChannel(session);

    const transferId = `${Date.now()}-${++this.transferSeq}`;
    this.pendingOutgoingFiles.set(transferId, { peerUserId, file });

    useP2PStore.getState().upsertTransfer({
      id: transferId,
      peerUserId,
      direction: 'send',
      fileName: file.name,
      mimeType: file.type || 'application/octet-stream',
      totalBytes: file.size,
      transferredBytes: 0,
      status: 'pending_acceptance',
      createdAt: Date.now(),
    });

    dc.send(
      JSON.stringify({
        t: 'file_offer',
        id: transferId,
        name: file.name,
        mime: file.type || 'application/octet-stream',
        size: file.size,
      }),
    );
  }

  /**
   * Receiver explicitly accepts a pending file offer, instructing the sender to begin streaming chunks.
   */
  acceptIncomingFile(transferId: string): void {
    for (const session of this.sessions.values()) {
      const offer = session.pendingIncomingOffers.get(transferId);
      if (!offer) continue;
      const dc = session.fileChannel;
      if (!dc || dc.readyState !== 'open') {
        useP2PStore.getState().failTransfer(transferId, 'P2P channel closed');
        session.pendingIncomingOffers.delete(transferId);
        return;
      }
      session.pendingIncomingOffers.delete(transferId);
      session.incomingFiles.set(transferId, {
        id: offer.id,
        fileName: offer.fileName,
        mimeType: offer.mimeType,
        totalBytes: offer.totalBytes,
        receivedBytes: 0,
        chunks: [],
      });
      session.activeIncomingFileId = transferId;
      useP2PStore.getState().setTransferStatus(transferId, 'transferring');
      dc.send(JSON.stringify({ t: 'file_accept', id: transferId }));
      return;
    }
  }

  /**
   * Receiver declines a pending file offer; notifies sender so no bytes are transmitted.
   */
  rejectIncomingFile(transferId: string): void {
    for (const session of this.sessions.values()) {
      if (!session.pendingIncomingOffers.has(transferId)) continue;
      session.pendingIncomingOffers.delete(transferId);
      if (session.fileChannel?.readyState === 'open') {
        session.fileChannel.send(JSON.stringify({ t: 'file_reject', id: transferId }));
      }
      useP2PStore.getState().setTransferStatus(transferId, 'rejected');
      return;
    }
  }

  private async streamAcceptedOutgoingFile(session: PeerSession, transferId: string): Promise<void> {
    const pending = this.pendingOutgoingFiles.get(transferId);
    const dc = session.fileChannel;
    if (!pending || !dc || dc.readyState !== 'open') return;

    this.pendingOutgoingFiles.delete(transferId);
    const { file } = pending;
    const store = useP2PStore.getState();
    store.setTransferStatus(transferId, 'transferring');

    try {
      dc.bufferedAmountLowThreshold = FILE_CHUNK_SIZE * 2;
      let offset = 0;
      while (offset < file.size) {
        if (dc.readyState !== 'open') {
          throw new Error('P2P connection closed mid-transfer');
        }
        if (dc.bufferedAmount > HIGH_WATER_MARK) {
          await new Promise<void>((resolve) => {
            const onLow = () => {
              dc.removeEventListener('bufferedamountlow', onLow);
              resolve();
            };
            dc.addEventListener('bufferedamountlow', onLow);
          });
        }
        const slice = file.slice(offset, offset + FILE_CHUNK_SIZE);
        const buf = await slice.arrayBuffer();
        dc.send(buf);
        offset += buf.byteLength;
        store.updateTransferProgress(transferId, offset);
      }

      dc.send(JSON.stringify({ t: 'file_end', id: transferId }));
      store.completeTransfer(transferId);
    } catch (err) {
      store.failTransfer(transferId, err instanceof Error ? err.message : 'Transfer failed');
    }
  }

  private waitForFileChannel(session: PeerSession): Promise<RTCDataChannel> {
    if (session.fileChannel && session.fileChannel.readyState === 'open') {
      return Promise.resolve(session.fileChannel);
    }
    return new Promise<RTCDataChannel>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error('Timed out waiting for direct P2P channel'));
      }, CHANNEL_OPEN_TIMEOUT_MS);

      session.fileChannelWaiters.push(() => {
        clearTimeout(timer);
        if (session.fileChannel && session.fileChannel.readyState === 'open') {
          resolve(session.fileChannel);
        } else {
          reject(new Error('P2P file channel unavailable'));
        }
      });
    });
  }

  private ensureSession(peerUserId: string, roomKey: string, initiateIfImpolite: boolean): PeerSession {
    const existing = this.sessions.get(peerUserId);
    if (
      existing
      && existing.roomKey === roomKey
      && existing.pc.connectionState !== 'failed'
      && existing.pc.connectionState !== 'closed'
      && existing.pc.iceConnectionState !== 'failed'
      && existing.pc.iceConnectionState !== 'closed'
    ) {
      return existing;
    }
    if (existing) {
      this.closePeer(peerUserId, false);
    }

    const myId = this.myUserId ?? '';
    const polite = myId > peerUserId;
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });

    const session: PeerSession = {
      userId: peerUserId,
      roomKey,
      polite,
      pc,
      ctrlChannel: null,
      fileChannel: null,
      makingOffer: false,
      lastOfferSentAtMs: 0,
      hasReceivedSignal: false,
      handshakeAttempts: 0,
      handshakeTimer: null,
      pingTimer: null,
      pendingPings: new Map(),
      pendingIncomingOffers: new Map(),
      incomingFiles: new Map(),
      activeIncomingFileId: null,
      rttMs: null,
      rttSamples: [],
      worseSinceMs: null,
      betterSinceMs: null,
      peerInstanceRttMs: null,
      serverPathRttMs: null,
      audioRoute: 'livekit',
      audioSender: null,
      remoteAudioTrack: null,
      inboundAudioPackets: 0,
      lastInboundAudioAdvanceMs: 0,
      route: 'unknown',
      fileChannelWaiters: [],
      pendingIceCandidates: [],
    };

    this.sessions.set(peerUserId, session);
    this.publishPeerState(session, 'connecting');

    pc.ontrack = (e) => {
      if (e.track.kind !== 'audio') return;
      session.remoteAudioTrack = e.track;
      session.inboundAudioPackets = 0;
      session.lastInboundAudioAdvanceMs = 0;
      useP2PStore.getState().setRemoteAudioTrack(peerUserId, e.track);
      void this.refreshRouteStats(session);
      e.track.onmute = () => {
        if (session.remoteAudioTrack === e.track) {
          this.publishPeerState(session, this.computeHealthState(session));
        }
      };
      e.track.onunmute = () => {
        if (session.remoteAudioTrack === e.track) {
          this.publishPeerState(session, this.computeHealthState(session));
        }
      };
      e.track.onended = () => {
        if (session.remoteAudioTrack === e.track) {
          session.remoteAudioTrack = null;
          useP2PStore.getState().setRemoteAudioTrack(peerUserId, null);
          this.publishPeerState(session, this.computeHealthState(session));
        }
      };
      this.publishPeerState(session, this.computeHealthState(session));
    };

    // Attach local voice audio track for active voice-room sessions (not DM-only file sessions)
    if (this.localAudioTrack && roomKey === this.currentRoomKey) {
      try {
        session.audioSender = pc.addTrack(this.localAudioTrack, new MediaStream([this.localAudioTrack]));
      } catch {
        // Ignore if track ended before attach
      }
    }

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        this.emitSignal(peerUserId, roomKey, 'ice', JSON.stringify(e.candidate.toJSON()));
      }
    };

    pc.onconnectionstatechange = () => {
      const st = pc.connectionState;
      if (st === 'connected') {
        void this.refreshRouteStats(session);
        if (session.ctrlChannel?.readyState === 'open' && !session.pingTimer) {
          this.clearHandshakeWatchdog(session);
          this.startPingLoop(session);
        }
        this.publishPeerState(session, this.computeHealthState(session));
      } else if (st === 'disconnected') {
        this.publishPeerState(session, 'degraded');
      } else if (st === 'failed') {
        this.publishPeerState(session, 'failed');
        this.scheduleHandshakeWatchdog(session);
      } else if (st === 'closed') {
        this.publishPeerState(session, 'closed');
      }
    };

    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === 'failed' && session.ctrlChannel?.readyState !== 'open') {
        this.scheduleHandshakeWatchdog(session);
      }
    };

    pc.ondatachannel = (e) => {
      if (e.channel.label === CTRL_CHANNEL_LABEL) {
        this.attachCtrlChannel(session, e.channel);
      } else if (e.channel.label === FILE_CHANNEL_LABEL) {
        this.attachFileChannel(session, e.channel);
      }
    };

    if (!polite) {
      this.attachCtrlChannel(session, pc.createDataChannel(CTRL_CHANNEL_LABEL, { ordered: true }));
      this.attachFileChannel(session, pc.createDataChannel(FILE_CHANNEL_LABEL, { ordered: true }));
      if (initiateIfImpolite) {
        void this.createAndSendOffer(session);
      }
    } else if (initiateIfImpolite) {
      this.emitSignal(peerUserId, roomKey, 'hello');
    }

    // Arm handshake watchdog so early offers/hellos that race with a joining peer's
    // startup automatically retry and establish ping/data channels cleanly.
    this.scheduleHandshakeWatchdog(session);

    return session;
  }

  private clearHandshakeWatchdog(session: PeerSession): void {
    if (session.handshakeTimer) {
      clearTimeout(session.handshakeTimer);
      session.handshakeTimer = null;
    }
    session.handshakeAttempts = 0;
  }

  private scheduleHandshakeWatchdog(session: PeerSession): void {
    if (session.handshakeTimer) return;
    if (session.ctrlChannel?.readyState === 'open') return;
    if (session.handshakeAttempts >= HANDSHAKE_RETRY_DELAYS_MS.length) return;

    const delayMs = HANDSHAKE_RETRY_DELAYS_MS[session.handshakeAttempts]!;
    session.handshakeTimer = setTimeout(() => {
      session.handshakeTimer = null;
      if (this.sessions.get(session.userId) !== session) return;
      if (session.ctrlChannel?.readyState === 'open') {
        session.handshakeAttempts = 0;
        return;
      }

      session.handshakeAttempts += 1;

      // If the peer never answered any P2P signal after 3 attempts (e.g. an
      // official Backspace client that doesn't implement Balacopapo P2P), stop
      // retrying instead of infinitely rebuilding RTCPeerConnections.
      if (!session.hasReceivedSignal && session.handshakeAttempts >= 3) {
        const { userId, roomKey } = session;
        if (!roomKey.startsWith('dm:')) {
          this.unsupportedPeers.set(userId, roomKey);
        }
        this.closePeer(userId, false);
        return;
      }

      // If ICE/PC already failed or we tried 3 times with a P2P-capable peer
      // without opening the channel, rebuild the RTCPeerConnection at most once.
      if (
        session.pc.connectionState === 'failed'
        || session.pc.iceConnectionState === 'failed'
        || session.handshakeAttempts >= 3
      ) {
        const { userId, roomKey } = session;
        if (!roomKey.startsWith('dm:') && !this.lastDesiredPeerIds.has(userId)) return;
        const rebuilds = this.rebuildCounts.get(userId) ?? 0;
        if (rebuilds >= 1) {
          if (!roomKey.startsWith('dm:')) {
            this.unsupportedPeers.set(userId, roomKey);
          }
          this.closePeer(userId, false);
          return;
        }
        this.rebuildCounts.set(userId, rebuilds + 1);
        this.closePeer(userId, false);
        this.ensureSession(userId, roomKey, true);
        return;
      }

      if (session.polite) {
        this.emitSignal(session.userId, session.roomKey, 'hello');
      } else {
        void this.createAndSendOffer(session, true);
      }
      this.scheduleHandshakeWatchdog(session);
    }, delayMs);
  }

  private async flushPendingIceCandidates(session: PeerSession): Promise<void> {
    if (session.pendingIceCandidates.length === 0) return;
    const queued = session.pendingIceCandidates.splice(0);
    for (const candidate of queued) {
      try {
        await session.pc.addIceCandidate(candidate);
      } catch (err) {
        console.warn('[P2P] Deferred ICE candidate error:', session.userId, err);
      }
    }
  }

  private async createAndSendOffer(session: PeerSession, iceRestart = false): Promise<void> {
    if (session.makingOffer || session.pc.signalingState === 'closed') return;
    session.makingOffer = true;
    try {
      const offer = await session.pc.createOffer(iceRestart ? { iceRestart: true } : undefined);
      await session.pc.setLocalDescription(offer);
      session.lastOfferSentAtMs = Date.now();
      this.emitSignal(session.userId, session.roomKey, 'offer', JSON.stringify(session.pc.localDescription));
    } catch (err) {
      console.warn('[P2P] Failed to create offer:', session.userId, err);
    } finally {
      session.makingOffer = false;
    }
  }

  private attachCtrlChannel(session: PeerSession, dc: RTCDataChannel): void {
    session.ctrlChannel = dc;
    const handleOpen = () => {
      this.clearHandshakeWatchdog(session);
      void this.refreshRouteStats(session);
      this.publishPeerState(session, this.computeHealthState(session));
      this.startPingLoop(session);
    };
    dc.onopen = handleOpen;
    dc.onclose = () => {
      if (session.pingTimer) {
        clearInterval(session.pingTimer);
        session.pingTimer = null;
      }
      this.publishPeerState(session, 'degraded');
    };
    dc.onmessage = (e) => {
      if (typeof e.data !== 'string') return;
      try {
        const msg = JSON.parse(e.data) as { t: string; seq?: number; srvRtt?: number | null };
        if (typeof msg.srvRtt === 'number' && Number.isFinite(msg.srvRtt) && msg.srvRtt >= 0) {
          session.peerInstanceRttMs = Math.round(msg.srvRtt);
        }
        if (msg.t === 'ping' && typeof msg.seq === 'number') {
          if (dc.readyState === 'open') {
            dc.send(JSON.stringify({
              t: 'pong',
              seq: msg.seq,
              srvRtt: useP2PStore.getState().instanceRttMs,
            }));
          }
          this.publishPeerState(session, this.computeHealthState(session));
        } else if (msg.t === 'pong' && typeof msg.seq === 'number') {
          const sentAt = session.pendingPings.get(msg.seq);
          if (sentAt !== undefined) {
            session.pendingPings.delete(msg.seq);
            const sample = Math.max(1, Math.round(performance.now() - sentAt));
            session.rttSamples.push(sample);
            if (session.rttSamples.length > P2P_RTT_WINDOW_SIZE) {
              session.rttSamples.shift();
            }
            session.rttMs = computeSmoothedRttMs(session.rttSamples);
            this.publishPeerState(session, this.computeHealthState(session));
          }
        }
      } catch {
        // Ignore malformed control frames
      }
    };
    // On the answering side, `ondatachannel` can deliver a channel whose
    // `readyState` is already `'open'`; firing handleOpen ensures the ping
    // loop always starts instead of leaving RTT stuck at null.
    if (dc.readyState === 'open') {
      handleOpen();
    }
  }

  private attachFileChannel(session: PeerSession, dc: RTCDataChannel): void {
    session.fileChannel = dc;
    dc.binaryType = 'arraybuffer';
    const handleOpen = () => {
      this.publishPeerState(session, this.computeHealthState(session));
      const waiters = session.fileChannelWaiters.splice(0);
      for (const w of waiters) w();
    };
    dc.onopen = handleOpen;
    dc.onmessage = (e) => {
      const store = useP2PStore.getState();
      if (typeof e.data === 'string') {
        try {
          const msg = JSON.parse(e.data) as {
            t: string;
            id?: string;
            name?: string;
            mime?: string;
            size?: number;
          };
          if (msg.t === 'file_offer' && msg.id && msg.name && typeof msg.size === 'number') {
            session.pendingIncomingOffers.set(msg.id, {
              id: msg.id,
              peerUserId: session.userId,
              fileName: msg.name,
              mimeType: msg.mime || 'application/octet-stream',
              totalBytes: msg.size,
            });
            store.upsertTransfer({
              id: msg.id,
              peerUserId: session.userId,
              direction: 'receive',
              fileName: msg.name,
              mimeType: msg.mime || 'application/octet-stream',
              totalBytes: msg.size,
              transferredBytes: 0,
              status: 'pending_acceptance',
              createdAt: Date.now(),
            });
          } else if (msg.t === 'file_accept' && msg.id) {
            void this.streamAcceptedOutgoingFile(session, msg.id);
          } else if (msg.t === 'file_reject' && msg.id) {
            this.pendingOutgoingFiles.delete(msg.id);
            store.setTransferStatus(msg.id, 'rejected');
          } else if (msg.t === 'file_end' && msg.id) {
            const buf = session.incomingFiles.get(msg.id);
            if (buf) {
              const blob = new Blob(buf.chunks, { type: buf.mimeType });
              const url = URL.createObjectURL(blob);
              store.completeTransfer(msg.id, url);
              session.incomingFiles.delete(msg.id);
              if (session.activeIncomingFileId === msg.id) {
                session.activeIncomingFileId = null;
              }
            }
          }
        } catch {
          // Ignore malformed file metadata
        }
        return;
      }

      const appendBinaryChunk = (chunk: ArrayBuffer) => {
        if (!session.activeIncomingFileId) return;
        const buf = session.incomingFiles.get(session.activeIncomingFileId);
        if (!buf) return;
        if (buf.receivedBytes + chunk.byteLength > buf.totalBytes) {
          session.incomingFiles.delete(buf.id);
          session.activeIncomingFileId = null;
          store.failTransfer(buf.id, 'File size exceeded declared limit');
          return;
        }
        buf.chunks.push(chunk);
        buf.receivedBytes += chunk.byteLength;
        store.updateTransferProgress(buf.id, buf.receivedBytes);
      };

      if (e.data instanceof ArrayBuffer) {
        appendBinaryChunk(e.data);
      } else if (e.data instanceof Blob) {
        void e.data.arrayBuffer().then(appendBinaryChunk);
      }
    };
    if (dc.readyState === 'open') {
      handleOpen();
    }
  }

  private startPingLoop(session: PeerSession): void {
    if (session.pingTimer) clearInterval(session.pingTimer);
    const sendOne = () => {
      const dc = session.ctrlChannel;
      if (!dc || dc.readyState !== 'open') return;
      const seq = ++this.pingSeq;
      session.pendingPings.set(seq, performance.now());
      if (session.pendingPings.size > 10) {
        const oldest = session.pendingPings.keys().next().value;
        if (oldest !== undefined) session.pendingPings.delete(oldest);
      }
      try {
        dc.send(JSON.stringify({
          t: 'ping',
          seq,
          srvRtt: useP2PStore.getState().instanceRttMs,
        }));
      } catch {
        // Ignore transient send error
      }
      if (session.remoteAudioTrack) {
        void this.refreshRouteStats(session);
      }
    };
    sendOne();
    session.pingTimer = setInterval(sendOne, PING_INTERVAL_MS);
  }

  private async refreshRouteStats(session: PeerSession): Promise<void> {
    try {
      const stats = await session.pc.getStats();
      let selectedPairId: string | null = null;
      const candidates = new Map<string, string>();
      const pairs = new Map<string, { localCandidateId?: string; remoteCandidateId?: string; state?: string; nominated?: boolean }>();

      stats.forEach((report) => {
        if (report.type === 'inbound-rtp' && (report as { kind?: string; mediaType?: string }).kind === 'audio') {
          const pkts = Number((report as { packetsReceived?: unknown }).packetsReceived ?? 0);
          if (Number.isFinite(pkts) && pkts > session.inboundAudioPackets) {
            session.inboundAudioPackets = pkts;
            session.lastInboundAudioAdvanceMs = Date.now();
          }
        } else if (report.type === 'transport' && report.selectedCandidatePairId) {
          selectedPairId = report.selectedCandidatePairId as string;
        } else if (report.type === 'local-candidate' || report.type === 'remote-candidate') {
          if (report.candidateType) {
            candidates.set(report.id, report.candidateType as string);
          }
        } else if (report.type === 'candidate-pair') {
          pairs.set(report.id, {
            localCandidateId: report.localCandidateId as string | undefined,
            remoteCandidateId: report.remoteCandidateId as string | undefined,
            state: report.state as string | undefined,
            nominated: report.nominated as boolean | undefined,
          });
        }
      });

      const activePair =
        (selectedPairId ? pairs.get(selectedPairId) : null) ??
        Array.from(pairs.values()).find((p) => p.state === 'succeeded' && p.nominated);

      if (activePair) {
        const localType = activePair.localCandidateId ? candidates.get(activePair.localCandidateId) : undefined;
        const remoteType = activePair.remoteCandidateId ? candidates.get(activePair.remoteCandidateId) : undefined;
        if (localType === 'relay' || remoteType === 'relay') {
          session.route = 'relay';
        } else if (localType === 'host' && remoteType === 'host') {
          session.route = 'lan';
        } else if (localType || remoteType) {
          session.route = 'nat';
        }
      }
    } catch {
      // Ignore stats failure
    }
  }

  private computeHealthState(session: PeerSession): P2PPeerState {
    if (session.pc.connectionState === 'failed') return 'failed';
    if (session.pc.connectionState === 'closed') return 'closed';
    if (session.pc.connectionState === 'disconnected') return 'degraded';
    if (session.rttMs !== null && session.rttMs > DEGRADED_RTT_MS) return 'degraded';
    if (session.ctrlChannel?.readyState === 'open' || session.pc.connectionState === 'connected') {
      return 'connected';
    }
    return 'connecting';
  }

  private publishPeerState(session: PeerSession, state: P2PPeerState): void {
    const store = useP2PStore.getState();
    const nowMs = Date.now();
    // Require real inbound RTP audio packets advancing within the last 10s
    // before routing away from LiveKit — prevents switching to a silent P2P
    // track when the remote peer has no active sender, renegotiated, or has
    // asymmetric UDP/firewall loss.
    const inboundAudioFlowing =
      session.inboundAudioPackets > 0
      && nowMs - session.lastInboundAudioAdvanceMs < 10_000;
    const hasLiveRemoteAudio = isRemoteAudioTrackLive(session.remoteAudioTrack) && inboundAudioFlowing;
    const decision = evaluateP2PAudioRoute({
      p2pRttMs: session.rttMs,
      myInstanceRttMs: store.instanceRttMs,
      peerInstanceRttMs: session.peerInstanceRttMs,
      peerState: state,
      hasRemoteAudioTrack: hasLiveRemoteAudio,
      serverOnline: this.serverOnline,
      currentlyUsingP2P: session.audioRoute === 'p2p',
      nowMs,
      worseSinceMs: session.worseSinceMs,
      betterSinceMs: session.betterSinceMs,
    });
    session.audioRoute = decision.route;
    session.serverPathRttMs = decision.serverPathRttMs;
    session.worseSinceMs = decision.nextWorseSinceMs;
    session.betterSinceMs = decision.nextBetterSinceMs;

    store.upsertPeer({
      userId: session.userId,
      roomKey: session.roomKey,
      state,
      rttMs: session.rttMs,
      peerInstanceRttMs: session.peerInstanceRttMs,
      serverPathRttMs: decision.serverPathRttMs,
      route: session.route,
      audioRoute: decision.route,
      hasRemoteAudio: hasLiveRemoteAudio,
      dataChannelReady: session.fileChannel?.readyState === 'open',
      lastUpdatedAt: Date.now(),
    });

    if (!this.serverOnline) {
      const anySurviving = Array.from(this.sessions.values()).some(
        (s) => s.roomKey === this.currentRoomKey && s.audioRoute === 'p2p',
      );
      if (store.survivalMode !== anySurviving) {
        store.setSurvivalMode(anySurviving);
      }
    }
  }

  private closePeer(peerUserId: string, notifyRemote: boolean): void {
    const session = this.sessions.get(peerUserId);
    if (!session) return;
    this.sessions.delete(peerUserId);
    this.clearHandshakeWatchdog(session);
    if (session.pingTimer) {
      clearInterval(session.pingTimer);
      session.pingTimer = null;
    }
    if (notifyRemote) {
      this.emitSignal(peerUserId, session.roomKey, 'bye');
    }
    try { session.ctrlChannel?.close(); } catch { /* ignore */ }
    try { session.fileChannel?.close(); } catch { /* ignore */ }
    try { session.pc.close(); } catch { /* ignore */ }
    useP2PStore.getState().removePeer(peerUserId);
  }

  private emitSignal(targetUserId: string, roomKey: string, kind: P2PSignalKind, payload?: string): void {
    this.sendSignal?.(targetUserId, roomKey, kind, payload);
  }
}
