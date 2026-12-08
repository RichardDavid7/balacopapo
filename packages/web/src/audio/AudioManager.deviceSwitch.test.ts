import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@sapphi-red/web-noise-suppressor', () => ({
  RnnoiseWorkletNode: class {},
  loadRnnoise: vi.fn(),
}));
import { AudioManager } from './AudioManager';

interface MockAudioContextWithSink {
  state: AudioContextState;
  currentTime: number;
  sinkId: string;
  destination: object;
  onstatechange: (() => void) | null;
  setSinkId: ReturnType<typeof vi.fn<(id: string) => Promise<void>>>;
  resume: ReturnType<typeof vi.fn<() => Promise<void>>>;
  suspend: ReturnType<typeof vi.fn<() => Promise<void>>>;
  createGain: ReturnType<typeof vi.fn>;
  createMediaStreamDestination: ReturnType<typeof vi.fn>;
  createMediaStreamSource: ReturnType<typeof vi.fn>;
  createAnalyser: ReturnType<typeof vi.fn>;
  createDynamicsCompressor: ReturnType<typeof vi.fn>;
  createOscillator: ReturnType<typeof vi.fn>;
}

function createMockAudioContext(): MockAudioContextWithSink {
  const ctx: MockAudioContextWithSink = {
    state: 'running',
    currentTime: 0,
    sinkId: '',
    destination: {},
    onstatechange: null,
    setSinkId: vi.fn(async (id: string) => {
      ctx.sinkId = id;
    }),
    resume: vi.fn(async () => {
      ctx.state = 'running';
      ctx.onstatechange?.();
    }),
    suspend: vi.fn(async () => {
      ctx.state = 'suspended';
      ctx.onstatechange?.();
    }),
    createGain: vi.fn(() => ({
      gain: {
        value: 1,
        setValueAtTime: vi.fn(),
        setTargetAtTime: vi.fn(),
        linearRampToValueAtTime: vi.fn(),
      },
      connect: vi.fn(),
      disconnect: vi.fn(),
    })),
    createMediaStreamDestination: vi.fn(() => ({
      stream: { getAudioTracks: () => [] },
    })),
    createMediaStreamSource: vi.fn(() => ({
      connect: vi.fn(),
      disconnect: vi.fn(),
    })),
    createAnalyser: vi.fn(() => ({ fftSize: 256 })),
    createDynamicsCompressor: vi.fn(() => ({
      threshold: { value: 0 },
      knee: { value: 0 },
      ratio: { value: 0 },
      attack: { value: 0 },
      release: { value: 0 },
      connect: vi.fn(),
    })),
    createOscillator: vi.fn(() => ({
      frequency: { value: 0 },
      connect: vi.fn(),
      disconnect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
      onended: null,
    })),
  };
  return ctx;
}

function createMockCapture() {
  const track = {
    readyState: 'live' as MediaStreamTrackState,
    stop: vi.fn(() => {
      track.readyState = 'ended';
    }),
    onended: null as (() => void) | null,
  };
  const stream = {
    active: true,
    getTracks: () => [track],
    getAudioTracks: () => [track],
  } as unknown as MediaStream;
  return { track, stream };
}

describe('AudioManager device switching', () => {
  let mockCtx: MockAudioContextWithSink;
  let am: AudioManager;
  let enumerateDevices: ReturnType<typeof vi.fn<() => Promise<MediaDeviceInfo[]>>>;
  let getUserMedia: ReturnType<typeof vi.fn<(constraints?: MediaStreamConstraints) => Promise<MediaStream>>>;

  beforeEach(() => {
    vi.useFakeTimers();
    mockCtx = createMockAudioContext();
    (AudioManager as unknown as { instance: AudioManager | null }).instance = null;
    am = AudioManager.getInstance();

    const MockAudioContextClass = function MockAudioContextCtor() {
      return mockCtx;
    };
    vi.stubGlobal('AudioContext', MockAudioContextClass);

    enumerateDevices = vi.fn(async () => []);
    getUserMedia = vi.fn();
    vi.stubGlobal('navigator', {
      mediaDevices: {
        enumerateDevices,
        getUserMedia,
      },
    });
  });

  afterEach(() => {
    am.releaseInputStream();
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('serializes concurrent setOutputDevice calls so dac-2 wins and deduplicates matching sinkId unless forced', async () => {
    enumerateDevices.mockResolvedValue([
      { kind: 'audiooutput', deviceId: 'default', groupId: 'g0', label: 'Default', toJSON: () => ({}) },
      { kind: 'audiooutput', deviceId: 'dac-1', groupId: 'g1', label: 'DAC 1', toJSON: () => ({}) },
      { kind: 'audiooutput', deviceId: 'dac-2', groupId: 'g2', label: 'DAC 2', toJSON: () => ({}) },
    ]);

    am.ensureContext();
    // Flush the initial initContext setOutputDevice('default', { force: true })
    await am.setOutputDevice('default');
    mockCtx.setSinkId.mockClear();

    let inFlight = 0;
    let maxConcurrent = 0;
    const callOrder: string[] = [];
    let releaseFirst!: () => void;

    mockCtx.setSinkId.mockImplementation(async (id: string) => {
      inFlight += 1;
      maxConcurrent = Math.max(maxConcurrent, inFlight);
      callOrder.push(id);
      if (id === 'dac-1') {
        await new Promise<void>((resolve) => {
          releaseFirst = resolve;
        });
      }
      mockCtx.sinkId = id;
      inFlight -= 1;
    });

    const p1 = am.setOutputDevice('dac-1');
    // Allow p1 to pass enumerateDevices and enter setSinkId('dac-1')
    await vi.advanceTimersByTimeAsync(0);
    expect(callOrder).toEqual(['dac-1']);
    expect(inFlight).toBe(1);

    // Queue dac-2 while dac-1 is still in flight — must NOT invoke setSinkId in parallel
    const p2 = am.setOutputDevice('dac-2');
    await vi.advanceTimersByTimeAsync(0);
    expect(callOrder).toEqual(['dac-1']);
    expect(maxConcurrent).toBe(1);

    releaseFirst();
    await Promise.all([p1, p2]);

    expect(maxConcurrent).toBe(1);
    expect(callOrder).toEqual(['dac-1', 'dac-2']);
    expect(mockCtx.sinkId).toBe('dac-2');
    expect(am.getResolvedOutputSinkId()).toBe('dac-2');

    // Duplicate selection with matching ctx.sinkId is deduplicated
    await am.setOutputDevice('dac-2');
    expect(callOrder).toEqual(['dac-1', 'dac-2']);

    // Forced selection bypasses deduplication
    await am.setOutputDevice('dac-2', { force: true });
    expect(callOrder).toEqual(['dac-1', 'dac-2', 'dac-2']);
  });

  it('resolves communications output device via groupId and notifies onOutputSinkChanged listeners', async () => {
    enumerateDevices.mockResolvedValue([
      { kind: 'audiooutput', deviceId: 'default', groupId: 'grp-speakers', label: 'Speakers', toJSON: () => ({}) },
      { kind: 'audiooutput', deviceId: 'communications', groupId: 'grp-headset', label: 'Communications - Headset', toJSON: () => ({}) },
      { kind: 'audiooutput', deviceId: 'headset-concrete-1', groupId: 'grp-headset', label: 'Headset', toJSON: () => ({}) },
    ]);

    am.ensureContext();
    await am.setOutputDevice('default');
    mockCtx.setSinkId.mockClear();

    const sinkListener = vi.fn();
    const unsub = am.onOutputSinkChanged(sinkListener);

    await am.setOutputDevice('communications');

    expect(mockCtx.setSinkId).toHaveBeenCalledTimes(1);
    expect(mockCtx.setSinkId).toHaveBeenCalledWith('headset-concrete-1');
    expect(mockCtx.sinkId).toBe('headset-concrete-1');
    expect(am.getResolvedOutputSinkId()).toBe('headset-concrete-1');
    expect(sinkListener).toHaveBeenCalledTimes(1);
    expect(sinkListener).toHaveBeenCalledWith('headset-concrete-1');

    unsub();
    await am.setOutputDevice('default');
    expect(sinkListener).toHaveBeenCalledTimes(1);
  });

  it('forces re-acquisition on setInputDevice(default, { force: true }), bumps streamGeneration, and fires onInputStreamChanged', async () => {
    const first = createMockCapture();
    const second = createMockCapture();
    getUserMedia.mockResolvedValueOnce(first.stream).mockResolvedValueOnce(second.stream);

    const stream1 = await am.setInputDevice('default');
    expect(stream1).toBe(first.stream);
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    const genAfterFirst = am.getStreamGeneration();

    // Non-forced call for the same active device short-circuits
    const reused = await am.setInputDevice('default');
    expect(reused).toBe(first.stream);
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(am.getStreamGeneration()).toBe(genAfterFirst);

    const listener = vi.fn();
    const unsub = am.onInputStreamChanged(listener);

    // Forced call re-acquires even though currentInputDeviceId === 'default' and stream is active
    const stream2 = await am.setInputDevice('default', { force: true });
    expect(stream2).toBe(second.stream);
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(first.track.stop).toHaveBeenCalledTimes(1);
    expect(am.getStreamGeneration()).toBe(genAfterFirst + 1);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith(genAfterFirst + 1);

    unsub();
  });

  it('falls back to minimal constraints on OverconstrainedError and retries once on NotReadableError', async () => {
    const fallbackCapture = createMockCapture();
    getUserMedia
      .mockRejectedValueOnce(new DOMException('Overconstrained', 'OverconstrainedError'))
      .mockResolvedValueOnce(fallbackCapture.stream);

    const stream1 = await am.setInputDevice('usb-interface');
    expect(stream1).toBe(fallbackCapture.stream);
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(getUserMedia.mock.calls[0][0]).toEqual({
      audio: expect.objectContaining({
        deviceId: { exact: 'usb-interface' },
        echoCancellation: true,
      }),
    });
    expect(getUserMedia.mock.calls[1][0]).toEqual({
      audio: { deviceId: { exact: 'usb-interface' } },
    });

    am.releaseInputStream();
    getUserMedia.mockReset();

    const retryCapture = createMockCapture();
    getUserMedia
      .mockRejectedValueOnce(new DOMException('Device busy', 'NotReadableError'))
      .mockResolvedValueOnce(retryCapture.stream);

    const retryPromise = am.setInputDevice('usb-interface');
    await vi.advanceTimersByTimeAsync(150);
    const stream2 = await retryPromise;

    expect(stream2).toBe(retryCapture.stream);
    expect(getUserMedia).toHaveBeenCalledTimes(2);
  });
});
