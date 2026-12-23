/**
 * Smart Auto Video Codec Negotiation for Screen Sharing.
 *
 * Probes local WebRTC & hardware (NVENC/NVDEC, AMF, QuickSync, VideoToolbox)
 * codec capabilities, exchanges them over the LiveKit data channel, and picks
 * the most efficient codec supported by the sharer and every participant in
 * the call.
 *
 * Priority is explicitly hardware-encode-first so GPUs like the GTX 1050 Ti
 * (NVENC: H.265 + H.264; NVDEC: H.265 + VP9 + H.264 + VP8) prefer H.265 NVENC
 * when everyone can decode it, and fall back to H.264 NVENC (never CPU-heavy
 * software VP9/AV1) when a viewer lacks H.265 support.
 */

export type PublishedVideoCodec = 'av1' | 'h265' | 'vp9' | 'h264' | 'vp8';
export type ScreenShareCodecPreference = 'auto' | 'av1' | 'h265' | 'vp9' | 'h264';

export interface ParticipantCodecCapabilities {
  encode: PublishedVideoCodec[];
  encodeHw: PublishedVideoCodec[];
  decode: PublishedVideoCodec[];
  decodeHw: PublishedVideoCodec[];
}

export interface CodecNegotiationResult {
  codec: PublishedVideoCodec;
  hardwareAccelerated: boolean;
  reason: 'hw_common' | 'sw_common' | 'fallback';
}

const VALID_CODECS = new Set<PublishedVideoCodec>(['av1', 'h265', 'vp9', 'h264', 'vp8']);

/** Efficiency order when the sharer has hardware encoding available. */
const HW_PRIORITY: readonly PublishedVideoCodec[] = ['av1', 'h265', 'vp9', 'h264'];

/** Efficiency order when falling back to software encoding. */
const SW_PRIORITY: readonly PublishedVideoCodec[] = ['vp9', 'h265', 'h264', 'vp8'];

/** Conservative decode set assumed for legacy/unknown peers that haven't reported caps. */
const LEGACY_PEER_DECODE: readonly PublishedVideoCodec[] = ['vp9', 'h264', 'vp8'];

const CODEC_MIME_MAP: Record<PublishedVideoCodec, string> = {
  av1: 'video/AV1',
  h265: 'video/H265',
  vp9: 'video/VP9',
  h264: 'video/H264',
  vp8: 'video/VP8',
};

/**
 * Media-source MIME+codec strings for `navigator.mediaCapabilities.decodingInfo({ type: 'media-source' })`.
 * Chromium's `type: 'webrtc'` decodingInfo often under-reports `powerEfficient` for H.265/H.264/AV1,
 * whereas `type: 'media-source'` queries the GPU video decoder (DXVA/NVDEC/VAAPI/VideoToolbox) reliably.
 */
const MEDIA_SOURCE_DECODE_MIMES: Record<PublishedVideoCodec, readonly string[]> = {
  av1: ['video/mp4; codecs="av01.0.08M.08"'],
  h265: ['video/mp4; codecs="hev1.1.6.L120.90"', 'video/mp4; codecs="hvc1.1.6.L120.90"'],
  vp9: ['video/webm; codecs="vp09.00.41.08"'],
  h264: ['video/mp4; codecs="avc1.640028"', 'video/mp4; codecs="avc1.42E01F"'],
  vp8: ['video/webm; codecs="vp8"'],
};

/** WebCodecs codec strings used as a secondary HW-encoder probe when WebRTC encodingInfo omits powerEfficient. */
const WEBCODECS_ENCODE_STRINGS: Record<PublishedVideoCodec, readonly string[]> = {
  av1: ['av01.0.08M.08'],
  h265: ['hev1.1.6.L120.90', 'hvc1.1.6.L120.90'],
  vp9: ['vp09.00.41.08'],
  h264: ['avc1.640028', 'avc1.42E01F'],
  vp8: ['vp8'],
};

export function formatCodecLabel(codec: PublishedVideoCodec): string {
  switch (codec) {
    case 'av1': return 'AV1';
    case 'h265': return 'H.265';
    case 'vp9': return 'VP9';
    case 'h264': return 'H.264';
    case 'vp8': return 'VP8';
  }
}

function mimeToCodec(mimeType: string): PublishedVideoCodec | null {
  const lower = mimeType.toLowerCase();
  if (lower === 'video/av1') return 'av1';
  if (lower === 'video/h265' || lower === 'video/hevc') return 'h265';
  if (lower === 'video/vp9') return 'vp9';
  if (lower === 'video/h264') return 'h264';
  if (lower === 'video/vp8') return 'vp8';
  return null;
}

function extractRtpCodecs(
  caps: RTCRtpCapabilities | null | undefined,
): PublishedVideoCodec[] {
  if (!caps?.codecs) return [];
  const found = new Set<PublishedVideoCodec>();
  for (const entry of caps.codecs) {
    const mapped = mimeToCodec(entry.mimeType);
    if (mapped) found.add(mapped);
  }
  return Array.from(found);
}

let cachedLocalCaps: ParticipantCodecCapabilities | null = null;

/** Reset cached local capabilities (for unit tests). */
export function resetLocalCodecCapabilitiesCache(): void {
  cachedLocalCaps = null;
}

function extractRtpCodecFmtps(
  caps: RTCRtpCapabilities | null | undefined,
): Map<PublishedVideoCodec, string[]> {
  const map = new Map<PublishedVideoCodec, string[]>();
  if (!caps?.codecs) return map;
  for (const entry of caps.codecs) {
    const mapped = mimeToCodec(entry.mimeType);
    if (!mapped) continue;
    const list = map.get(mapped) ?? [];
    if (entry.sdpFmtpLine && !list.includes(entry.sdpFmtpLine)) {
      list.push(entry.sdpFmtpLine);
    }
    map.set(mapped, list);
  }
  return map;
}

/**
 * Probes local WebRTC encode/decode codecs and checks hardware acceleration
 * across three complementary signals (NVENC/NVDEC, AMF, QuickSync, VideoToolbox):
 *   1. `navigator.mediaCapabilities.encodingInfo/decodingInfo({ type: 'webrtc' })`
 *      using the real `sdpFmtpLine` profiles advertised by `RTCRtpSender`/`RTCRtpReceiver`.
 *   2. `navigator.mediaCapabilities.decodingInfo({ type: 'media-source' })` (`powerEfficient`)
 *      for reliable GPU decode detection.
 *   3. Electron Desktop GPU probe (`probeNativeStreamEngine`) + WebCodecs `VideoEncoder`
 *      (`hardwareAcceleration: 'prefer-hardware'`) when WebRTC `encodingInfo` under-reports HW.
 */
export async function probeLocalCodecCapabilities(): Promise<ParticipantCodecCapabilities> {
  if (cachedLocalCaps) return cachedLocalCaps;

  const senderCaps =
    typeof RTCRtpSender !== 'undefined' && typeof RTCRtpSender.getCapabilities === 'function'
      ? RTCRtpSender.getCapabilities('video')
      : null;
  const receiverCaps =
    typeof RTCRtpReceiver !== 'undefined' && typeof RTCRtpReceiver.getCapabilities === 'function'
      ? RTCRtpReceiver.getCapabilities('video')
      : null;

  const encode = extractRtpCodecs(senderCaps);
  const decode = extractRtpCodecs(receiverCaps);
  const encodeFmtps = extractRtpCodecFmtps(senderCaps);
  const decodeFmtps = extractRtpCodecFmtps(receiverCaps);

  // Fallback for environments where RTCRtpSender/Receiver.getCapabilities is absent (e.g. jsdom)
  if (encode.length === 0) encode.push('h264', 'vp9', 'vp8');
  if (decode.length === 0) decode.push('h264', 'vp9', 'vp8');

  const encodeHwSet = new Set<PublishedVideoCodec>();
  const decodeHwSet = new Set<PublishedVideoCodec>();

  const mc = typeof navigator !== 'undefined' ? navigator.mediaCapabilities : undefined;

  if (mc && typeof mc.encodingInfo === 'function') {
    await Promise.all(
      encode.map(async (codec) => {
        const fmtps = encodeFmtps.get(codec) ?? [];
        const queries: Array<string | undefined> = fmtps.length > 0 ? [...fmtps.slice(0, 4), undefined] : [undefined];
        for (const sdpFmtpLine of queries) {
          try {
            const videoCfg: VideoConfiguration & { sdpFmtpLine?: string } = {
              contentType: CODEC_MIME_MAP[codec],
              width: 1920,
              height: 1080,
              bitrate: 6_000_000,
              framerate: 60,
              ...(sdpFmtpLine ? { sdpFmtpLine } : {}),
            };
            const info = await mc.encodingInfo({ type: 'webrtc', video: videoCfg });
            if (info.supported && info.powerEfficient) {
              encodeHwSet.add(codec);
              break;
            }
          } catch {
            // Ignore unsupported MIME / platform errors
          }
        }
      }),
    );
  }

  // Secondary HW encode signal on Desktop (Electron): native GPU encoder probe
  // (NVENC / AMF / QuickSync / VideoToolbox) confirms real hardware H.265 / H.264.
  if (typeof window !== 'undefined' && typeof window.backspace?.probeNativeStreamEngine === 'function') {
    try {
      const nativeProbe = await window.backspace.probeNativeStreamEngine();
      if (nativeProbe?.gpuEncoderHevc && encode.includes('h265')) {
        encodeHwSet.add('h265');
      }
      if (nativeProbe?.gpuEncoderH264 && encode.includes('h264')) {
        encodeHwSet.add('h264');
      }
    } catch {
      // Best effort
    }
  }

  // Tertiary HW encode probe via WebCodecs when WebRTC encodingInfo reported zero HW encoders.
  if (encodeHwSet.size === 0 && typeof VideoEncoder !== 'undefined' && typeof VideoEncoder.isConfigSupported === 'function') {
    await Promise.all(
      encode.map(async (codec) => {
        // Only probe codecs that commonly have dedicated GPU encoders (avoid SW-only false positives)
        if (codec === 'vp8') return;
        for (const codecStr of WEBCODECS_ENCODE_STRINGS[codec]) {
          try {
            const res = await VideoEncoder.isConfigSupported({
              codec: codecStr,
              width: 1920,
              height: 1080,
              bitrate: 6_000_000,
              framerate: 60,
              hardwareAcceleration: 'prefer-hardware',
            });
            if (res?.supported) {
              encodeHwSet.add(codec);
              break;
            }
          } catch {
            // Ignore unsupported codec string
          }
        }
      }),
    );
  }

  if (mc && typeof mc.decodingInfo === 'function') {
    await Promise.all(
      decode.map(async (codec) => {
        // 1. WebRTC decodingInfo with real sdpFmtpLine profiles
        const fmtps = decodeFmtps.get(codec) ?? [];
        const queries: Array<string | undefined> = fmtps.length > 0 ? [...fmtps.slice(0, 4), undefined] : [undefined];
        for (const sdpFmtpLine of queries) {
          try {
            const videoCfg: VideoConfiguration & { sdpFmtpLine?: string } = {
              contentType: CODEC_MIME_MAP[codec],
              width: 1920,
              height: 1080,
              bitrate: 6_000_000,
              framerate: 60,
              ...(sdpFmtpLine ? { sdpFmtpLine } : {}),
            };
            const info = await mc.decodingInfo({ type: 'webrtc', video: videoCfg });
            if (info.supported && info.powerEfficient) {
              decodeHwSet.add(codec);
              return;
            }
          } catch {
            // Ignore
          }
        }
        // 2. Fallback to media-source decodingInfo for reliable GPU NVDEC/DXVA/VAAPI detection
        for (const contentType of MEDIA_SOURCE_DECODE_MIMES[codec]) {
          try {
            const info = await mc.decodingInfo({
              type: 'media-source',
              video: {
                contentType,
                width: 1920,
                height: 1080,
                bitrate: 6_000_000,
                framerate: 60,
              },
            });
            if (info.supported && info.powerEfficient) {
              decodeHwSet.add(codec);
              return;
            }
          } catch {
            // Ignore
          }
        }
      }),
    );
  }

  cachedLocalCaps = {
    encode,
    encodeHw: Array.from(encodeHwSet),
    decode,
    decodeHw: Array.from(decodeHwSet),
  };
  return cachedLocalCaps;
}

/**
 * Selects the optimal screen-share codec for the current room.
 *
 * Strategy:
 * 1. Hardware encode on sharer + hardware decode on every reporting peer (and compatible with unknown peers).
 * 2. Hardware encode on sharer + any decode (HW or SW) on every peer.
 * 3. Software encode on sharer + any decode on every peer.
 * 4. Universal fallback (`h264` if locally encodable, else `vp8`).
 */
export function selectBestRoomCodec(
  local: ParticipantCodecCapabilities,
  remoteCaps: readonly ParticipantCodecCapabilities[],
  unknownRemoteCount = 0,
): CodecNegotiationResult {
  const localEncodeSet = new Set(local.encode);
  const localEncodeHwSet = new Set(local.encodeHw);

  const canAllDecode = (codec: PublishedVideoCodec): boolean => {
    if (unknownRemoteCount > 0 && !LEGACY_PEER_DECODE.includes(codec)) {
      return false;
    }
    return remoteCaps.every((peer) => peer.decode.includes(codec));
  };

  const canAllDecodeHw = (codec: PublishedVideoCodec): boolean => {
    if (unknownRemoteCount > 0 && !LEGACY_PEER_DECODE.includes(codec)) {
      return false;
    }
    // Only require HW decode from peers that actually reported decodeHw
    return remoteCaps.every((peer) =>
      peer.decodeHw.length > 0 ? peer.decodeHw.includes(codec) : peer.decode.includes(codec),
    );
  };

  // Tier 1: Sharer HW encode + all peers HW decode
  for (const codec of HW_PRIORITY) {
    if (localEncodeHwSet.has(codec) && localEncodeSet.has(codec) && canAllDecodeHw(codec)) {
      return { codec, hardwareAccelerated: true, reason: 'hw_common' };
    }
  }

  // Tier 2: Sharer HW encode + all peers can decode (HW or SW)
  for (const codec of HW_PRIORITY) {
    if (localEncodeHwSet.has(codec) && localEncodeSet.has(codec) && canAllDecode(codec)) {
      return { codec, hardwareAccelerated: true, reason: 'hw_common' };
    }
  }

  // Tier 3: Sharer SW encode + all peers can decode
  for (const codec of SW_PRIORITY) {
    if (localEncodeSet.has(codec) && canAllDecode(codec)) {
      return { codec, hardwareAccelerated: false, reason: 'sw_common' };
    }
  }

  // Tier 4: Fallback
  if (localEncodeSet.has('h264')) {
    return { codec: 'h264', hardwareAccelerated: localEncodeHwSet.has('h264'), reason: 'fallback' };
  }
  return { codec: 'vp8', hardwareAccelerated: localEncodeHwSet.has('vp8'), reason: 'fallback' };
}

// ---------------------------------------------------------------------------
// DataChannel protocol (`codec_caps`)
// ---------------------------------------------------------------------------

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function sanitizeCodecArray(raw: unknown): PublishedVideoCodec[] {
  if (!Array.isArray(raw)) return [];
  const out: PublishedVideoCodec[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && VALID_CODECS.has(item as PublishedVideoCodec)) {
      if (!out.includes(item as PublishedVideoCodec)) {
        out.push(item as PublishedVideoCodec);
      }
    }
    if (out.length >= 8) break;
  }
  return out;
}

export function encodeCodecCaps(caps: ParticipantCodecCapabilities): Uint8Array<ArrayBuffer> {
  return textEncoder.encode(
    JSON.stringify({
      type: 'codec_caps',
      encode: caps.encode,
      encodeHw: caps.encodeHw,
      decode: caps.decode,
      decodeHw: caps.decodeHw,
    }),
  ) as Uint8Array<ArrayBuffer>;
}

export function parseCodecCaps(payload: Uint8Array): ParticipantCodecCapabilities | null {
  try {
    const parsed = JSON.parse(textDecoder.decode(payload)) as Record<string, unknown>;
    if (!parsed || parsed.type !== 'codec_caps') return null;
    const decode = sanitizeCodecArray(parsed.decode);
    if (decode.length === 0) return null;
    return {
      encode: sanitizeCodecArray(parsed.encode),
      encodeHw: sanitizeCodecArray(parsed.encodeHw),
      decode,
      decodeHw: sanitizeCodecArray(parsed.decodeHw),
    };
  } catch {
    return null;
  }
}
