import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EndBehaviorType,
  StreamType,
  createAudioResource,
  generateDependencyReport,
  type VoiceConnection,
} from '@discordjs/voice';
import prism from 'prism-media';
import {
  BoundedPcmOutput,
  DISCORD_GATEWAY_INTENTS,
  DISCORD_GATEWAY_URL,
  DiscordVoiceBridge,
  MAX_OUTBOUND_BACKLOG_BYTES,
  PCM_CHANNELS,
  PCM_FRAME_BYTES,
  PCM_FRAME_SAMPLES,
  PCM_SAMPLE_RATE,
  SPEAKER_INACTIVITY_MS,
  SPEAKER_PRIME_FRAMES,
  SPEAKER_RESET_PRIME_EMPTY_TICKS,
  SPEAKER_STALL_FLUSH_TICKS,
  TARGET_SPEAKER_BUFFER_BYTES,
  buildFadeOutTailFrame,
  buildGatewayUrl,
  listDiscordGuilds,
  listDiscordVoiceChannels,
  mixPcmFrames,
  scalePcmFrame,
  testDiscordBotToken,
} from './discordBridge.js';

function makeConstantPcmFrame(sampleValue: number, byteLength = PCM_FRAME_BYTES): Buffer {
  const buf = Buffer.alloc(byteLength);
  for (let offset = 0; offset + 1 < byteLength; offset += 2) {
    buf.writeInt16LE(sampleValue, offset);
  }
  return buf;
}

function makeTaggedPcmFrame(tag: number): Buffer {
  const buf = Buffer.alloc(PCM_FRAME_BYTES);
  buf.writeInt16LE(tag, 0);
  buf.writeInt16LE(-tag, 2);
  return buf;
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('PCM constants and gateway intents', () => {
  it('exposes 48kHz stereo 20ms frame geometry and GUILDS|GUILD_VOICE_STATES intents', () => {
    expect(PCM_SAMPLE_RATE).toBe(48_000);
    expect(PCM_CHANNELS).toBe(2);
    expect(PCM_FRAME_SAMPLES).toBe(960);
    expect(PCM_FRAME_BYTES).toBe(3840);
    expect(MAX_OUTBOUND_BACKLOG_BYTES).toBe(3840 * 25);
    expect(DISCORD_GATEWAY_INTENTS).toBe(129);
  });

  it('restricts Discord Gateway URLs to the official wss allowlist', () => {
    expect(buildGatewayUrl('wss://gateway.discord.gg')).toBe(DISCORD_GATEWAY_URL);
    expect(buildGatewayUrl('wss://gateway-us-east1-b.discord.gg/')).toBe(
      'wss://gateway-us-east1-b.discord.gg/?v=10&encoding=json',
    );
    expect(buildGatewayUrl('ws://gateway.discord.gg')).toBe(DISCORD_GATEWAY_URL);
    expect(buildGatewayUrl('wss://evil.example.com/?v=10')).toBe(DISCORD_GATEWAY_URL);
    expect(buildGatewayUrl('wss://user:pass@gateway.discord.gg')).toBe(DISCORD_GATEWAY_URL);
    expect(buildGatewayUrl('not-a-url')).toBe(DISCORD_GATEWAY_URL);
  });
});

describe('scalePcmFrame', () => {
  it('returns silence when gainScale is 0 or negative without mutating input', () => {
    const input = makeConstantPcmFrame(12_000, 16);
    const muted = scalePcmFrame(input, 0);
    const negative = scalePcmFrame(input, -0.5);

    expect(muted.length).toBe(16);
    expect(muted.every((b) => b === 0)).toBe(true);
    expect(negative.every((b) => b === 0)).toBe(true);
    expect(input.readInt16LE(0)).toBe(12_000);
  });

  it('returns a detached copy when gainScale is 1', () => {
    const input = makeConstantPcmFrame(4321, 8);
    const copy = scalePcmFrame(input, 1);

    expect(copy).toEqual(input);
    copy.writeInt16LE(0, 0);
    expect(input.readInt16LE(0)).toBe(4321);
  });

  it('scales samples and clamps overflow/underflow into int16 range', () => {
    const input = Buffer.alloc(8);
    input.writeInt16LE(1000, 0);
    input.writeInt16LE(-1000, 2);
    input.writeInt16LE(25_000, 4);
    input.writeInt16LE(-25_000, 6);

    const halved = scalePcmFrame(input, 0.5);
    expect(halved.readInt16LE(0)).toBe(500);
    expect(halved.readInt16LE(2)).toBe(-500);
    expect(halved.readInt16LE(4)).toBe(12_500);
    expect(halved.readInt16LE(6)).toBe(-12_500);

    // gainScale > 2.0 é limitado em 2.0 e satura em [-32768, 32767]
    const boosted = scalePcmFrame(input, 5.0);
    expect(boosted.readInt16LE(0)).toBe(2000);
    expect(boosted.readInt16LE(2)).toBe(-2000);
    expect(boosted.readInt16LE(4)).toBe(32_767);
    expect(boosted.readInt16LE(6)).toBe(-32_768);
  });

  it('truncates trailing odd byte safely', () => {
    const odd = Buffer.from([0x10, 0x00, 0xff]);
    const scaled = scalePcmFrame(odd, 1.5);
    expect(scaled.length).toBe(2);
    expect(scaled.readInt16LE(0)).toBe(24);
  });
});

describe('mixPcmFrames', () => {
  it('returns a 3840-byte zero frame when given no frames or zero gain', () => {
    const empty = mixPcmFrames([], 1);
    expect(empty.length).toBe(PCM_FRAME_BYTES);
    expect(empty.every((b) => b === 0)).toBe(true);

    const muted = mixPcmFrames([makeConstantPcmFrame(8000)], 0);
    expect(muted.length).toBe(PCM_FRAME_BYTES);
    expect(muted.every((b) => b === 0)).toBe(true);
  });

  it('mixes a single speaker with gain scaling', () => {
    const speakerA = makeConstantPcmFrame(4000);
    const mixed = mixPcmFrames([speakerA], 0.75);

    expect(mixed.length).toBe(PCM_FRAME_BYTES);
    expect(mixed.readInt16LE(0)).toBe(3000);
    expect(mixed.readInt16LE(PCM_FRAME_BYTES - 2)).toBe(3000);
  });

  it('sums multiple speakers accurately and applies gain scaling', () => {
    const a = makeConstantPcmFrame(3000);
    const b = makeConstantPcmFrame(-1000);
    const c = makeConstantPcmFrame(500);

    const unity = mixPcmFrames([a, b, c], 1.0);
    expect(unity.readInt16LE(0)).toBe(2500);
    expect(unity.readInt16LE(1000)).toBe(2500);

    const boosted = mixPcmFrames([a, b, c], 1.5);
    expect(boosted.readInt16LE(0)).toBe(3750);
  });

  it('clamps positive overflow and negative underflow safely', () => {
    const loudPosA = makeConstantPcmFrame(24_000);
    const loudPosB = makeConstantPcmFrame(20_000);
    const overflow = mixPcmFrames([loudPosA, loudPosB], 1.0);
    expect(overflow.readInt16LE(0)).toBe(32_767);
    expect(overflow.readInt16LE(PCM_FRAME_BYTES - 2)).toBe(32_767);

    const loudNegA = makeConstantPcmFrame(-25_000);
    const loudNegB = makeConstantPcmFrame(-18_000);
    const underflow = mixPcmFrames([loudNegA, loudNegB], 1.0);
    expect(underflow.readInt16LE(0)).toBe(-32_768);
    expect(underflow.readInt16LE(PCM_FRAME_BYTES - 2)).toBe(-32_768);

    const doubleGain = mixPcmFrames([makeConstantPcmFrame(20_000)], 2.0);
    expect(doubleGain.readInt16LE(0)).toBe(32_767);
  });

  it('pads shorter frames cleanly with zeros to 3840 bytes', () => {
    const shortFrame = makeConstantPcmFrame(1234, 8);
    const mixed = mixPcmFrames([shortFrame], 1.0);

    expect(mixed.length).toBe(PCM_FRAME_BYTES);
    expect(mixed.readInt16LE(0)).toBe(1234);
    expect(mixed.readInt16LE(6)).toBe(1234);
    expect(mixed.readInt16LE(8)).toBe(0);
    expect(mixed.readInt16LE(PCM_FRAME_BYTES - 2)).toBe(0);
  });
});

describe('Discord REST v10 helpers', () => {
  it('testDiscordBotToken validates token, strips optional Bot prefix, and formats avatarUrl', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      jsonResponse({ id: '999001', username: 'PonteBot', avatar: 'a_abc123' }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const user = await testDiscordBotToken('  Bot secret-token-123  ');
    expect(user).toEqual({
      id: '999001',
      username: 'PonteBot',
      avatarUrl: 'https://cdn.discordapp.com/avatars/999001/a_abc123.gif?size=128',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://discord.com/api/v10/users/@me');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bot secret-token-123');
  });

  it('testDiscordBotToken handles null avatar and static png avatar', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ id: '1', username: 'NoAvatar', avatar: null }))
      .mockResolvedValueOnce(jsonResponse({ id: '2', username: 'PngBot', avatar: 'hash99' }));
    vi.stubGlobal('fetch', fetchMock);

    const noAvatar = await testDiscordBotToken('tok');
    expect(noAvatar.avatarUrl).toBeNull();

    const pngBot = await testDiscordBotToken('tok');
    expect(pngBot.avatarUrl).toBe('https://cdn.discordapp.com/avatars/2/hash99.png?size=128');
  });

  it('testDiscordBotToken returns clean Portuguese errors on empty token, 401, 403, 429, and timeout', async () => {
    await expect(testDiscordBotToken('   ')).rejects.toThrow(/Informe o token/);

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ message: '401: Unauthorized' }, 401))
      .mockResolvedValueOnce(jsonResponse({ message: 'Missing Access' }, 403))
      .mockResolvedValueOnce(
        jsonResponse({ message: 'You are being rate limited.', retry_after: 4.2 }, 429, {
          'retry-after': '5',
        }),
      )
      .mockRejectedValueOnce(Object.assign(new Error('timeout'), { name: 'TimeoutError' }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(testDiscordBotToken('bad-token')).rejects.toThrow(/401/);
    await expect(testDiscordBotToken('no-perm')).rejects.toThrow(/403/);
    await expect(testDiscordBotToken('rate-limited')).rejects.toThrow(/429.*5s/);
    await expect(testDiscordBotToken('slow')).rejects.toThrow(/Tempo limite/);
  });

  it('listDiscordGuilds maps guilds and icon URLs', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      jsonResponse([
        { id: '10', name: 'Comunidade A', icon: 'icon_png' },
        { id: '20', name: 'Comunidade B', icon: 'a_anim' },
        { id: '30', name: 'Comunidade C', icon: null },
      ]),
    );
    vi.stubGlobal('fetch', fetchMock);

    const guilds = await listDiscordGuilds('tok');
    expect(guilds).toEqual([
      {
        id: '10',
        name: 'Comunidade A',
        iconUrl: 'https://cdn.discordapp.com/icons/10/icon_png.png?size=128',
      },
      {
        id: '20',
        name: 'Comunidade B',
        iconUrl: 'https://cdn.discordapp.com/icons/20/a_anim.gif?size=128',
      },
      {
        id: '30',
        name: 'Comunidade C',
        iconUrl: null,
      },
    ]);
  });

  it('listDiscordVoiceChannels filters only voice (2) and stage (13) channels sorted by position', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      jsonResponse([
        { id: 'text-1', name: 'geral', type: 0, position: 0 },
        { id: 'cat-1', name: 'Voz', type: 4, position: 1 },
        { id: 'voice-late', name: 'Sala 3', type: 2, position: 5 },
        { id: 'stage-1', name: 'Palco Principal', type: 13, position: 2 },
        { id: 'voice-first', name: 'Sala 1', type: 2, position: 1 },
        { id: 'forum-1', name: 'Fórum', type: 15, position: 0 },
        { id: 'voice-tie-b', name: 'Beta', type: 2, position: 3 },
        { id: 'voice-tie-a', name: 'Alfa', type: 2, position: 3 },
      ]),
    );
    vi.stubGlobal('fetch', fetchMock);

    const channels = await listDiscordVoiceChannels('tok', 'guild-123');
    expect(channels).toEqual([
      { id: 'voice-first', name: 'Sala 1', type: 'voice' },
      { id: 'stage-1', name: 'Palco Principal', type: 'stage' },
      { id: 'voice-tie-a', name: 'Alfa', type: 'voice' },
      { id: 'voice-tie-b', name: 'Beta', type: 'voice' },
      { id: 'voice-late', name: 'Sala 3', type: 'voice' },
    ]);

    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toBe('https://discord.com/api/v10/guilds/guild-123/channels');
  });

  it('listDiscordVoiceChannels rejects malformed guildId before making network calls', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(listDiscordVoiceChannels('tok', '../users/@me')).rejects.toThrow(/inválido/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('BoundedPcmOutput backpressure safety', () => {
  it('caps backlog to ~500ms by dropping stale frames and keeping the freshest chunks', async () => {
    const output = new BoundedPcmOutput(MAX_OUTBOUND_BACKLOG_BYTES);

    // Envia 100 quadros (2000ms) sem consumidor lendo — deve descartar os mais antigos
    for (let i = 1; i <= 100; i++) {
      output.push(makeTaggedPcmFrame(i));
    }

    expect(output.bufferedBytes).toBeLessThanOrEqual(MAX_OUTBOUND_BACKLOG_BYTES);
    expect(output.droppedFrames).toBeGreaterThanOrEqual(70);

    // Drena o stream e verifica que os quadros mais recentes (até 100) foram preservados
    const drainedTags: number[] = [];
    output.stream.on('data', (chunk: Buffer) => {
      for (let off = 0; off + PCM_FRAME_BYTES <= chunk.length; off += PCM_FRAME_BYTES) {
        drainedTags.push(chunk.readInt16LE(off));
      }
    });

    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(drainedTags.length).toBeGreaterThan(0);
    expect(drainedTags.length).toBeLessThanOrEqual(25);
    expect(drainedTags[drainedTags.length - 1]).toBe(100);

    output.destroy();
  });

  it('feeds cleanly into @discordjs/voice createAudioResource with StreamType.Raw', () => {
    const output = new BoundedPcmOutput();
    const resource = createAudioResource(output.stream, { inputType: StreamType.Raw });
    expect(resource.playStream).toBeDefined();
    output.destroy();
    resource.playStream.destroy();
  });
});

describe('DiscordVoiceBridge', () => {
  it('initializes with clean stopped status and clamps volumes to 0..200', () => {
    const logs: string[] = [];
    const bridge = new DiscordVoiceBridge((m) => logs.push(m));

    expect(bridge.getStatus()).toEqual({
      state: 'stopped',
      error: null,
      balacopapoChannelId: null,
      guildId: null,
      guildName: null,
      discordChannelId: null,
      discordChannelName: null,
      discordConnected: false,
      balacopapoConnected: false,
      activeDiscordSpeakers: [],
      discordToBalacopapoVolume: 100,
      balacopapoToDiscordVolume: 100,
    });

    bridge.setVolumes(-40, 350);
    expect(bridge.getStatus().discordToBalacopapoVolume).toBe(0);
    expect(bridge.getStatus().balacopapoToDiscordVolume).toBe(200);

    bridge.setVolumes(82.6, 134.2);
    expect(bridge.getStatus().discordToBalacopapoVolume).toBe(83);
    expect(bridge.getStatus().balacopapoToDiscordVolume).toBe(134);

    // Valores não finitos mantêm o último valor válido
    bridge.setVolumes(Number.NaN, Number.POSITIVE_INFINITY);
    expect(bridge.getStatus().discordToBalacopapoVolume).toBe(83);
    expect(bridge.getStatus().balacopapoToDiscordVolume).toBe(134);

    bridge.setBalacopapoConnected(true, 'LiveKit conectado');
    expect(bridge.getStatus().balacopapoConnected).toBe(true);
    expect(logs.some((l) => l.includes('LiveKit conectado'))).toBe(true);
  });

  it('safely ignores pushBalacopapoPcmFrame when stopped and supports listener unsubscribe', async () => {
    const bridge = new DiscordVoiceBridge();
    const received: Buffer[] = [];
    const unsub = bridge.onDiscordAudioFrame((pcm) => received.push(pcm));

    // Burst enquanto parada nunca deve lançar erro nem vazar memória
    const frame = makeConstantPcmFrame(500);
    for (let i = 0; i < 120; i++) {
      bridge.pushBalacopapoPcmFrame(frame);
    }
    bridge.pushBalacopapoPcmFrame(Buffer.alloc(2)); // muito curto
    expect(bridge.getStatus().state).toBe('stopped');
    expect(received).toHaveLength(0);

    unsub();
    unsub(); // idempotente
    await bridge.stop();
  });

  it('transitions to error state when token validation fails and resets cleanly on stop()', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ message: '401: Unauthorized' }, 401));
    vi.stubGlobal('fetch', fetchMock);

    const bridge = new DiscordVoiceBridge();
    await expect(
      bridge.start({
        token: 'invalid-token',
        balacopapoChannelId: 'bc-chan-1',
        guildId: 'guild-1',
        guildName: 'Guild Teste',
        discordChannelId: 'dc-chan-1',
        discordChannelName: 'Voz Geral',
        discordToBalacopapoVolume: 120,
        balacopapoToDiscordVolume: 90,
      }),
    ).rejects.toThrow(/401/);

    const errStatus = bridge.getStatus();
    expect(errStatus.state).toBe('error');
    expect(errStatus.error).toMatch(/401/);
    expect(errStatus.discordConnected).toBe(false);
    expect(errStatus.discordToBalacopapoVolume).toBe(120);
    expect(errStatus.balacopapoToDiscordVolume).toBe(90);

    await bridge.stop();
    expect(bridge.getStatus().state).toBe('stopped');
    expect(bridge.getStatus().error).toBeNull();
    expect(bridge.getStatus().guildId).toBeNull();
    expect(bridge.getStatus().discordChannelId).toBeNull();
  });
});

describe('Discord voice runtime dependencies (AEAD + DAVE + Opus)', () => {
  it('detects native AES-256-GCM, @snazzah/davey, and opusscript in dependency report', () => {
    const report = generateDependencyReport();
    expect(report).toContain('native crypto support for aes-256-gcm: yes');
    expect(report).toContain('@snazzah/davey:');
    expect(report).not.toContain('@snazzah/davey: not found');
    expect(report).toContain('opusscript:');
    expect(report).not.toContain('opusscript: not found');
  });

  it('encodes and decodes 48kHz stereo 20ms PCM frames through prism-media + opusscript', async () => {
    const encoder = new prism.opus.Encoder({
      rate: PCM_SAMPLE_RATE,
      channels: PCM_CHANNELS,
      frameSize: PCM_FRAME_SAMPLES,
    });
    const decoder = new prism.opus.Decoder({
      rate: PCM_SAMPLE_RATE,
      channels: PCM_CHANNELS,
      frameSize: PCM_FRAME_SAMPLES,
    });

    const pcmIn = Buffer.alloc(PCM_FRAME_BYTES);
    for (let i = 0; i < PCM_FRAME_BYTES / 2; i++) {
      pcmIn.writeInt16LE(Math.round(Math.sin(i / 16) * 8000), i * 2);
    }

    const decodedChunks: Buffer[] = [];
    encoder.pipe(decoder);
    decoder.on('data', (chunk: Buffer) => decodedChunks.push(chunk));

    encoder.write(pcmIn);
    encoder.write(pcmIn);

    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(decodedChunks.length).toBeGreaterThanOrEqual(2);
    expect(decodedChunks[0]?.length).toBe(PCM_FRAME_BYTES);

    encoder.destroy();
    decoder.destroy();
  });
});

describe('Discord → Balacopapo jitter buffer, fade-out concealment, and monotonic mixer', () => {
  function encodeToneOpusFrames(count: number, amplitude = 14_000): Buffer[] {
    const encoder = new prism.opus.Encoder({
      rate: PCM_SAMPLE_RATE,
      channels: PCM_CHANNELS,
      frameSize: PCM_FRAME_SAMPLES,
    });
    const opusPackets: Buffer[] = [];
    encoder.on('data', (pkt: Buffer) => opusPackets.push(Buffer.from(pkt)));
    const pcm = Buffer.alloc(PCM_FRAME_BYTES);
    for (let i = 0; i < PCM_FRAME_SAMPLES; i++) {
      const s = Math.round(Math.sin((2 * Math.PI * 440 * i) / PCM_SAMPLE_RATE) * amplitude);
      pcm.writeInt16LE(s, i * 4);
      pcm.writeInt16LE(-s, i * 4 + 2);
    }
    for (let f = 0; f < count; f++) {
      encoder.write(pcm);
    }
    encoder.destroy();
    return opusPackets;
  }

  type BridgeInternals = {
    state: string;
    discordConnected: boolean;
    connection: VoiceConnection | null;
    onDiscordSpeakerStart: (connection: VoiceConnection, userId: string) => void;
    mixTick: () => void;
    startMixerLoop: () => void;
    stopMixerLoop: () => void;
  };

  function createMockVoiceConnection() {
    const speaking = new EventEmitter();
    const subscribeCalls: Array<{ userId: string; options: unknown; stream: PassThrough }> = [];
    const receiver = {
      speaking,
      subscribe: vi.fn((userId: string, options: unknown) => {
        const stream = new PassThrough({ objectMode: true });
        subscribeCalls.push({ userId, options, stream });
        return stream;
      }),
    };
    const connection = { receiver } as unknown as VoiceConnection;
    return { connection, subscribeCalls };
  }

  it('buildFadeOutTailFrame ramps smoothly from non-zero stereo samples down to zero without clipping', () => {
    const silent = buildFadeOutTailFrame(0, 0);
    expect(silent.length).toBe(PCM_FRAME_BYTES);
    expect(silent.every((b) => b === 0)).toBe(true);

    const tail = buildFadeOutTailFrame(16_000, -12_000, 288);
    expect(tail.length).toBe(PCM_FRAME_BYTES);
    const firstL = tail.readInt16LE(0);
    const firstR = tail.readInt16LE(2);
    const midL = tail.readInt16LE(144 * 4);
    const endRampL = tail.readInt16LE(287 * 4);
    const afterRampL = tail.readInt16LE(288 * 4);
    const lastL = tail.readInt16LE(PCM_FRAME_BYTES - 4);

    expect(firstL).toBeGreaterThan(15_000);
    expect(firstR).toBeLessThan(-11_000);
    expect(midL).toBeGreaterThan(0);
    expect(midL).toBeLessThan(firstL);
    expect(endRampL).toBe(0);
    expect(afterRampL).toBe(0);
    expect(lastL).toBe(0);
  });

  it('uses persistent 30s AfterInactivity stream, primes 80ms jitter buffer, flushes short blips, and handles ended-stream re-speak cleanly', async () => {
    const bridge = new DiscordVoiceBridge();
    const internal = bridge as unknown as BridgeInternals;
    const { connection, subscribeCalls } = createMockVoiceConnection();
    internal.state = 'running';
    internal.discordConnected = true;
    internal.connection = connection;

    const emitted: Buffer[] = [];
    bridge.onDiscordAudioFrame((pcm) => emitted.push(pcm));

    const opusPackets = encodeToneOpusFrames(12, 16_000);
    expect(opusPackets.length).toBeGreaterThanOrEqual(12);

    internal.onDiscordSpeakerStart(connection, 'speaker-1');
    expect(subscribeCalls).toHaveLength(1);
    expect(subscribeCalls[0]!.options).toEqual({
      end: {
        behavior: EndBehaviorType.AfterInactivity,
        duration: SPEAKER_INACTIVITY_MS,
      },
    });
    expect(TARGET_SPEAKER_BUFFER_BYTES).toBe(PCM_FRAME_BYTES * 6);

    // Push fewer than SPEAKER_PRIME_FRAMES (3 < 4): first tick holds for jitter pre-buffer
    const stream1 = subscribeCalls[0]!.stream;
    for (let i = 0; i < SPEAKER_PRIME_FRAMES - 1; i++) {
      stream1.write(opusPackets[i]!);
    }
    await new Promise((r) => setTimeout(r, 15));
    internal.mixTick();
    expect(emitted).toHaveLength(0);

    // Push 4th frame: speaker primes and drains all 4 frames smoothly across 4 ticks
    stream1.write(opusPackets[SPEAKER_PRIME_FRAMES - 1]!);
    await new Promise((r) => setTimeout(r, 15));
    for (let i = 0; i < SPEAKER_PRIME_FRAMES; i++) {
      internal.mixTick();
    }
    expect(emitted).toHaveLength(SPEAKER_PRIME_FRAMES);

    // Next empty tick emits smooth fade-out concealment tail (or stays silent if tail was already near zero)
    // and after SPEAKER_RESET_PRIME_EMPTY_TICKS empty ticks priming resets cleanly
    for (let i = 0; i < SPEAKER_RESET_PRIME_EMPTY_TICKS; i++) {
      internal.mixTick();
    }
    const countAfterSilence = emitted.length;

    // Short 2-frame (<80ms) utterance must flush after SPEAKER_STALL_FLUSH_TICKS without sticking forever
    stream1.write(opusPackets[4]!);
    stream1.write(opusPackets[5]!);
    await new Promise((r) => setTimeout(r, 15));
    for (let i = 0; i < SPEAKER_STALL_FLUSH_TICKS + 2; i++) {
      internal.mixTick();
    }
    expect(emitted.length - countAfterSilence).toBeGreaterThanOrEqual(2);

    // Ended stream with buffered frames moves to drainingPipelines and does NOT block immediate re-subscribe!
    for (let i = 6; i < 10; i++) {
      stream1.write(opusPackets[i]!);
    }
    stream1.end();
    await new Promise((r) => setTimeout(r, 15));
    internal.onDiscordSpeakerStart(connection, 'speaker-1');
    expect(subscribeCalls).toHaveLength(2);

    const beforeDrain = emitted.length;
    for (let i = 0; i < 5; i++) {
      internal.mixTick();
    }
    expect(emitted.length - beforeDrain).toBeGreaterThanOrEqual(4);

    await bridge.stop();
  });

  it('monotonic 20ms mixer loop emits ~50 frames/sec on Windows without 32fps setInterval drift', async () => {
    const bridge = new DiscordVoiceBridge();
    const internal = bridge as unknown as BridgeInternals;
    const { connection, subscribeCalls } = createMockVoiceConnection();
    internal.state = 'running';
    internal.discordConnected = true;
    internal.connection = connection;

    const emitted: Buffer[] = [];
    bridge.onDiscordAudioFrame((pcm) => emitted.push(pcm));

    // Pre-encode 25 real Opus frames (500ms of continuous audio)
    const opusPackets = encodeToneOpusFrames(25, 12_000);
    internal.onDiscordSpeakerStart(connection, 'speaker-win');
    const stream = subscribeCalls[0]!.stream;

    // Prime 4 frames immediately, then feed remaining 21 frames in jittery 40ms bursts of 2
    for (let i = 0; i < 4; i++) {
      stream.write(opusPackets[i]!);
    }
    await new Promise((r) => setTimeout(r, 15));

    internal.startMixerLoop();
    let idx = 4;
    const feeder = setInterval(() => {
      for (let b = 0; b < 2 && idx < opusPackets.length; b++) {
        stream.write(opusPackets[idx++]!);
      }
      if (idx >= opusPackets.length) {
        clearInterval(feeder);
      }
    }, 35);

    // Wait 620ms — old Windows setInterval(20) (~31ms/tick) could emit at most ~19 frames here;
    // monotonic drift-compensated scheduler must drain all 25 frames smoothly (~50 fps).
    await new Promise((r) => setTimeout(r, 620));
    clearInterval(feeder);
    internal.stopMixerLoop();

    expect(emitted.length).toBeGreaterThanOrEqual(24);
    await bridge.stop();
  });
});
