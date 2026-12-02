import { describe, it, expect } from 'vitest';
import {
  selectBestRoomCodec,
  encodeCodecCaps,
  parseCodecCaps,
  type ParticipantCodecCapabilities,
} from './streamCodecNegotiation';

const GTX_1050_TI: ParticipantCodecCapabilities = {
  encode: ['av1', 'h265', 'vp9', 'h264', 'vp8'],
  encodeHw: ['h265', 'h264'],
  decode: ['av1', 'h265', 'vp9', 'h264', 'vp8'],
  decodeHw: ['h265', 'vp9', 'h264', 'vp8'],
};

const RTX_4070: ParticipantCodecCapabilities = {
  encode: ['av1', 'h265', 'vp9', 'h264', 'vp8'],
  encodeHw: ['av1', 'h265', 'h264'],
  decode: ['av1', 'h265', 'vp9', 'h264', 'vp8'],
  decodeHw: ['av1', 'h265', 'vp9', 'h264', 'vp8'],
};

const NO_HEVC_BROWSER: ParticipantCodecCapabilities = {
  encode: ['vp9', 'h264', 'vp8'],
  encodeHw: ['h264'],
  decode: ['vp9', 'h264', 'vp8'],
  decodeHw: ['vp9', 'h264', 'vp8'],
};

describe('streamCodecNegotiation', () => {
  it('picks H.265 (HW) for GTX 1050 Ti when alone or with H.265-capable peers', () => {
    const alone = selectBestRoomCodec(GTX_1050_TI, [], 0);
    expect(alone).toEqual({ codec: 'h265', hardwareAccelerated: true, reason: 'hw_common' });

    const withPeer = selectBestRoomCodec(GTX_1050_TI, [GTX_1050_TI, RTX_4070], 0);
    expect(withPeer).toEqual({ codec: 'h265', hardwareAccelerated: true, reason: 'hw_common' });
  });

  it('falls back to H.264 (HW NVENC) instead of CPU VP9 when a peer lacks H.265', () => {
    const res = selectBestRoomCodec(GTX_1050_TI, [GTX_1050_TI, NO_HEVC_BROWSER], 0);
    expect(res).toEqual({ codec: 'h264', hardwareAccelerated: true, reason: 'hw_common' });
  });

  it('picks AV1 (HW) between modern GPUs and downgrades to H.265 (HW) when GTX 1050 Ti joins', () => {
    const modernOnly = selectBestRoomCodec(RTX_4070, [RTX_4070], 0);
    expect(modernOnly).toEqual({ codec: 'av1', hardwareAccelerated: true, reason: 'hw_common' });

    const with1050Ti = selectBestRoomCodec(RTX_4070, [RTX_4070, GTX_1050_TI], 0);
    expect(with1050Ti).toEqual({ codec: 'h265', hardwareAccelerated: true, reason: 'hw_common' });
  });

  it('avoids H.265/AV1 when an unknown/legacy peer is present', () => {
    const res = selectBestRoomCodec(GTX_1050_TI, [GTX_1050_TI], 1);
    expect(res).toEqual({ codec: 'h264', hardwareAccelerated: true, reason: 'hw_common' });
  });

  it('uses software VP9 when sharer has no hardware encoder', () => {
    const cpuOnly: ParticipantCodecCapabilities = {
      encode: ['vp9', 'h264', 'vp8'],
      encodeHw: [],
      decode: ['vp9', 'h264', 'vp8'],
      decodeHw: [],
    };
    const res = selectBestRoomCodec(cpuOnly, [NO_HEVC_BROWSER], 0);
    expect(res).toEqual({ codec: 'vp9', hardwareAccelerated: false, reason: 'sw_common' });
  });

  it('round-trips codec_caps data channel messages and rejects non-matching payloads', () => {
    const encoded = encodeCodecCaps(GTX_1050_TI);
    expect(parseCodecCaps(encoded)).toEqual(GTX_1050_TI);

    const unrelated = new TextEncoder().encode(JSON.stringify({ type: 'deafen', deafened: true }));
    expect(parseCodecCaps(unrelated)).toBeNull();
  });
});
