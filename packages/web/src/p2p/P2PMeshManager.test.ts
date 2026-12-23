import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { P2PSignalKind } from '@backspace/shared';
import { P2PMeshManager } from './P2PMeshManager';
import { useP2PStore } from '../stores/p2pStore';

class FakeDataChannel {
  label: string;
  readyState: RTCDataChannelState;
  binaryType: BinaryType = 'arraybuffer';
  bufferedAmount = 0;
  bufferedAmountLowThreshold = 0;
  onopen: ((ev: Event) => void) | null = null;
  onclose: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  sent: Array<string | ArrayBuffer> = [];

  constructor(label: string, initialState: RTCDataChannelState = 'connecting') {
    this.label = label;
    this.readyState = initialState;
  }

  send(data: string | ArrayBuffer): void {
    this.sent.push(data);
  }

  close(): void {
    this.readyState = 'closed';
  }
}

class FakeRTCPeerConnection {
  static instances: FakeRTCPeerConnection[] = [];
  connectionState: RTCPeerConnectionState = 'new';
  iceConnectionState: RTCIceConnectionState = 'new';
  signalingState: RTCSignalingState = 'stable';
  localDescription: RTCSessionDescriptionInit | null = null;
  remoteDescription: RTCSessionDescriptionInit | null = null;
  onicecandidate: ((ev: RTCPeerConnectionIceEvent) => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  oniceconnectionstatechange: (() => void) | null = null;
  ondatachannel: ((ev: RTCDataChannelEvent) => void) | null = null;
  ontrack: ((ev: RTCTrackEvent) => void) | null = null;
  channels: FakeDataChannel[] = [];
  offerCalls: Array<RTCOfferOptions | undefined> = [];
  rollbackCount = 0;

  constructor() {
    FakeRTCPeerConnection.instances.push(this);
  }

  createDataChannel(label: string): RTCDataChannel {
    const ch = new FakeDataChannel(label, 'connecting');
    this.channels.push(ch);
    return ch as unknown as RTCDataChannel;
  }

  async createOffer(options?: RTCOfferOptions): Promise<RTCSessionDescriptionInit> {
    this.offerCalls.push(options);
    return { type: 'offer', sdp: `fake-offer-${this.offerCalls.length}` };
  }

  async createAnswer(): Promise<RTCSessionDescriptionInit> {
    return { type: 'answer', sdp: 'fake-answer' };
  }

  async setLocalDescription(desc: RTCSessionDescriptionInit): Promise<void> {
    if (desc.type === 'rollback') {
      this.rollbackCount += 1;
      this.signalingState = 'stable';
      this.localDescription = null;
      return;
    }
    this.localDescription = desc;
    this.signalingState = desc.type === 'offer' ? 'have-local-offer' : 'stable';
  }

  async setRemoteDescription(desc: RTCSessionDescriptionInit): Promise<void> {
    this.remoteDescription = desc;
    this.signalingState = desc.type === 'offer' ? 'have-remote-offer' : 'stable';
  }

  async addIceCandidate(): Promise<void> {}

  async getStats(): Promise<RTCStatsReport> {
    return new Map() as unknown as RTCStatsReport;
  }

  close(): void {
    this.connectionState = 'closed';
    this.signalingState = 'closed';
  }
}

describe('P2PMeshManager reliability fixes', () => {
  const originalRtc = globalThis.RTCPeerConnection;
  const emitted: Array<{ target: string; roomKey: string; kind: P2PSignalKind; payload?: string }> = [];

  beforeEach(() => {
    vi.useFakeTimers();
    FakeRTCPeerConnection.instances = [];
    emitted.length = 0;
    (globalThis as unknown as { RTCPeerConnection: typeof FakeRTCPeerConnection }).RTCPeerConnection = FakeRTCPeerConnection;
    useP2PStore.setState({ enabled: true, peers: {}, activeRoomKey: null, instanceRttMs: 12 });

    const mgr = P2PMeshManager.getInstance();
    mgr.leaveRoom();
    mgr.registerSignalSender((target, roomKey, kind, payload) => {
      emitted.push({ target, roomKey, kind, payload });
    });
  });

  afterEach(() => {
    P2PMeshManager.getInstance().leaveRoom();
    globalThis.RTCPeerConnection = originalRtc;
    vi.useRealTimers();
  });

  it('re-emits offer when a joining polite peer sends hello while impolite peer is already in have-local-offer', async () => {
    const mgr = P2PMeshManager.getInstance();
    // "user-a" < "user-z" => local is impolite (offerer)
    mgr.syncRoomPeers('user-a', 'ch:room-1', ['user-z']);
    await vi.advanceTimersByTimeAsync(0);

    const pc = FakeRTCPeerConnection.instances[0]!;
    expect(pc.signalingState).toBe('have-local-offer');
    const initialOffers = emitted.filter((e) => e.kind === 'offer');
    expect(initialOffers).toHaveLength(1);

    // Joining peer finishes booting 500ms later and sends `hello`
    vi.advanceTimersByTime(500);
    await mgr.handleIncomingSignal({
      fromUserId: 'user-z',
      roomKey: 'ch:room-1',
      kind: 'hello',
    });

    const offersAfterHello = emitted.filter((e) => e.kind === 'offer');
    expect(offersAfterHello).toHaveLength(2);
    expect(offersAfterHello[1]!.target).toBe('user-z');
  });

  it('starts ping loop immediately when ondatachannel delivers an already-open control channel', async () => {
    const mgr = P2PMeshManager.getInstance();
    // "user-z" > "user-a" => local is polite (receives datachannels)
    mgr.syncRoomPeers('user-z', 'ch:room-1', ['user-a']);
    const pc = FakeRTCPeerConnection.instances[0]!;

    const ctrl = new FakeDataChannel('balacopapo-ctrl', 'open');
    pc.ondatachannel?.({ channel: ctrl } as unknown as RTCDataChannelEvent);

    // Must immediately send the first ping without waiting for an `onopen` that will never fire
    expect(ctrl.sent).toHaveLength(1);
    const pingFrame = JSON.parse(ctrl.sent[0] as string) as { t: string; seq: number };
    expect(pingFrame.t).toBe('ping');

    // Simulate pong 18ms later
    vi.advanceTimersByTime(18);
    ctrl.onmessage?.({ data: JSON.stringify({ t: 'pong', seq: pingFrame.seq, srvRtt: 15 }) } as MessageEvent);

    const peer = useP2PStore.getState().peers['user-a'];
    expect(peer?.state).toBe('connected');
    expect(peer?.rttMs).toBeGreaterThanOrEqual(1);
  });

  it('watchdog retries handshake automatically if a joining peer misses the initial hello/offer', async () => {
    const mgr = P2PMeshManager.getInstance();
    mgr.syncRoomPeers('user-z', 'ch:room-1', ['user-a']);
    expect(emitted.filter((e) => e.kind === 'hello')).toHaveLength(1);

    // After first watchdog interval (3.5s) with no open channel, polite peer re-sends hello
    await vi.advanceTimersByTimeAsync(3_600);
    expect(emitted.filter((e) => e.kind === 'hello')).toHaveLength(2);
  });

  it('rolls back local offer on glare when polite peer receives a remote offer in have-local-offer', async () => {
    const mgr = P2PMeshManager.getInstance();
    mgr.syncRoomPeers('user-z', 'ch:room-1', ['user-a']);
    const pc = FakeRTCPeerConnection.instances[0]!;

    // Force glare state: polite peer is in have-local-offer
    await pc.setLocalDescription({ type: 'offer', sdp: 'local-glare-offer' });
    expect(pc.signalingState).toBe('have-local-offer');

    await mgr.handleIncomingSignal({
      fromUserId: 'user-a',
      roomKey: 'ch:room-1',
      kind: 'offer',
      payload: JSON.stringify({ type: 'offer', sdp: 'remote-offer' }),
    });

    expect(pc.rollbackCount).toBe(1);
    expect(emitted.some((e) => e.kind === 'answer' && e.target === 'user-a')).toBe(true);
  });

  it('stops retrying and closes idle PC when a non-P2P peer (e.g. Backspace client) never replies', async () => {
    const mgr = P2PMeshManager.getInstance();
    mgr.syncRoomPeers('user-a', 'ch:room-1', ['backspace-user']);
    await vi.advanceTimersByTimeAsync(0);
    expect(FakeRTCPeerConnection.instances).toHaveLength(1);

    // Advance past all 3 watchdog attempts (3.5s + 5.5s + 8.5s = 17.5s) + extra 30s
    await vi.advanceTimersByTimeAsync(50_000);

    // Must NOT have rebuilt RTCPeerConnection in an infinite loop
    expect(FakeRTCPeerConnection.instances).toHaveLength(1);
    expect(FakeRTCPeerConnection.instances[0]!.connectionState).toBe('closed');
    expect(useP2PStore.getState().peers['backspace-user']).toBeUndefined();

    // Subsequent syncRoomPeers while the peer stays in the room must NOT re-open P2P
    mgr.syncRoomPeers('user-a', 'ch:room-1', ['backspace-user']);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(FakeRTCPeerConnection.instances).toHaveLength(1);
  });
});
