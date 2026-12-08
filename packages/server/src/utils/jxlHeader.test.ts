import { describe, it, expect } from 'vitest';
import { isJxlBuffer, parseJxlDimensions } from './jxlHeader.js';

const JXL_CONTAINER_SIG = Buffer.from([
  0x00, 0x00, 0x00, 0x0c,
  0x4a, 0x58, 0x4c, 0x20,
  0x0d, 0x0a, 0x87, 0x0a,
]);

/** Build an LSB-first bitstream starting with the 0xFF 0x0A naked JXL codestream signature. */
function buildNakedCodestream(fields: Array<{ bits: number; value: number }>, trailingBytes = 0): Buffer {
  const bitValues: number[] = [];
  for (const { bits, value } of fields) {
    for (let i = 0; i < bits; i++) {
      bitValues.push((value >>> i) & 1);
    }
  }
  const byteLen = Math.ceil(bitValues.length / 8);
  const out = Buffer.alloc(2 + byteLen + trailingBytes, 0);
  out[0] = 0xff;
  out[1] = 0x0a;
  for (let idx = 0; idx < bitValues.length; idx++) {
    if (bitValues[idx]) {
      const bytePos = 2 + (idx >> 3);
      out[bytePos] = (out[bytePos] ?? 0) | (1 << (idx & 7));
    }
  }
  return out;
}

function makeBox(type: string, payload: Buffer, mode: 'normal' | 'eof' | 'large' = 'normal'): Buffer {
  const typeBuf = Buffer.from(type, 'ascii');
  if (mode === 'eof') {
    const header = Buffer.alloc(8);
    header.writeUInt32BE(0, 0);
    typeBuf.copy(header, 4);
    return Buffer.concat([header, payload]);
  }
  if (mode === 'large') {
    const header = Buffer.alloc(16);
    header.writeUInt32BE(1, 0);
    typeBuf.copy(header, 4);
    header.writeBigUInt64BE(BigInt(16 + payload.length), 8);
    return Buffer.concat([header, payload]);
  }
  const header = Buffer.alloc(8);
  header.writeUInt32BE(8 + payload.length, 0);
  typeBuf.copy(header, 4);
  return Buffer.concat([header, payload]);
}

function makeJxlpBox(index: number, chunk: Buffer, last = false): Buffer {
  const idxBuf = Buffer.alloc(4);
  const val = last ? ((index | 0x80000000) >>> 0) : (index >>> 0);
  idxBuf.writeUInt32BE(val, 0);
  return makeBox('jxlp', Buffer.concat([idxBuf, chunk]));
}

describe('jxlHeader', () => {
  describe('isJxlBuffer', () => {
    it('detects naked codestream and ISOBMFF container signatures', () => {
      expect(isJxlBuffer(Buffer.from([0xff, 0x0a]))).toBe(true);
      expect(isJxlBuffer(JXL_CONTAINER_SIG)).toBe(true);
      expect(isJxlBuffer(Buffer.concat([JXL_CONTAINER_SIG, Buffer.from('extra')]))).toBe(true);
    });

    it('rejects non-JXL and empty buffers', () => {
      expect(isJxlBuffer(Buffer.alloc(0))).toBe(false);
      expect(isJxlBuffer(Buffer.from([0xff]))).toBe(false);
      expect(isJxlBuffer(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBe(false); // PNG
      expect(isJxlBuffer(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe(false); // JPEG
      expect(isJxlBuffer(JXL_CONTAINER_SIG.subarray(0, 11))).toBe(false);
    });
  });

  describe('naked codestream (div8 = 1)', () => {
    it('parses explicit width and height (ratio = 0)', () => {
      // height = 8 * (1 + 7) = 64, width = 8 * (1 + 15) = 128
      const buf = buildNakedCodestream([
        { bits: 1, value: 1 }, // div8 = 1
        { bits: 5, value: 7 }, // height = 64
        { bits: 3, value: 0 }, // ratio = 0 (explicit)
        { bits: 5, value: 15 }, // width = 128
      ]);
      expect(parseJxlDimensions(buf)).toEqual({ width: 128, height: 64 });
    });

    it('parses 16:9 aspect ratio (ratio = 5)', () => {
      // height = 8 * (1 + 17) = 144, width = floor(144 * 16 / 9) = 256
      const buf = buildNakedCodestream([
        { bits: 1, value: 1 }, // div8 = 1
        { bits: 5, value: 17 }, // height = 144
        { bits: 3, value: 5 }, // ratio = 5 (16:9)
      ]);
      expect(parseJxlDimensions(buf)).toEqual({ width: 256, height: 144 });
    });

    it('parses all ISO/IEC 18181-1 predefined aspect ratios (1..7)', () => {
      // height = 8 * (1 + 11) = 96
      const expectedWidths: Record<number, number> = {
        1: 96,
        2: Math.floor((96 * 12) / 10),
        3: Math.floor((96 * 4) / 3),
        4: Math.floor((96 * 3) / 2),
        5: Math.floor((96 * 16) / 9),
        6: Math.floor((96 * 5) / 4),
        7: 96 * 2,
      };
      for (const [ratioStr, expectedWidth] of Object.entries(expectedWidths)) {
        const ratio = Number(ratioStr);
        const buf = buildNakedCodestream([
          { bits: 1, value: 1 },
          { bits: 5, value: 11 }, // height = 96
          { bits: 3, value: ratio },
        ]);
        expect(parseJxlDimensions(buf)).toEqual({ width: expectedWidth, height: 96 });
      }
    });
  });

  describe('naked codestream (div8 = 0)', () => {
    it('parses 9-bit dimensions', () => {
      const buf = buildNakedCodestream([
        { bits: 1, value: 0 }, // div8 = 0
        { bits: 2, value: 0 }, // 9-bit height
        { bits: 9, value: 299 }, // height = 300
        { bits: 3, value: 0 }, // ratio = 0
        { bits: 2, value: 0 }, // 9-bit width
        { bits: 9, value: 399 }, // width = 400
      ]);
      expect(parseJxlDimensions(buf)).toEqual({ width: 400, height: 300 });
    });

    it('parses 13-bit 1920x1080 with explicit width (ratio = 0) and 16:9 (ratio = 5)', () => {
      const explicit1080p = buildNakedCodestream([
        { bits: 1, value: 0 }, // div8 = 0
        { bits: 2, value: 1 }, // 13-bit height
        { bits: 13, value: 1079 }, // height = 1080
        { bits: 3, value: 0 }, // ratio = 0
        { bits: 2, value: 1 }, // 13-bit width
        { bits: 13, value: 1919 }, // width = 1920
      ]);
      expect(parseJxlDimensions(explicit1080p)).toEqual({ width: 1920, height: 1080 });

      const ratio1080p = buildNakedCodestream([
        { bits: 1, value: 0 }, // div8 = 0
        { bits: 2, value: 1 }, // 13-bit height
        { bits: 13, value: 1079 }, // height = 1080
        { bits: 3, value: 5 }, // ratio = 5 (16:9) -> 1920
      ]);
      expect(parseJxlDimensions(ratio1080p)).toEqual({ width: 1920, height: 1080 });
    });

    it('parses 18-bit dimensions (e.g. 12000x9000)', () => {
      const buf = buildNakedCodestream([
        { bits: 1, value: 0 }, // div8 = 0
        { bits: 2, value: 2 }, // 18-bit height
        { bits: 18, value: 8999 }, // height = 9000
        { bits: 3, value: 0 }, // ratio = 0
        { bits: 2, value: 2 }, // 18-bit width
        { bits: 18, value: 11999 }, // width = 12000
      ]);
      expect(parseJxlDimensions(buf)).toEqual({ width: 12000, height: 9000 });
    });

    it('rejects 30-bit dimensions exceeding 262144', () => {
      const oversized = buildNakedCodestream([
        { bits: 1, value: 0 }, // div8 = 0
        { bits: 2, value: 3 }, // 30-bit height
        { bits: 30, value: 262_144 }, // height = 262145 > 262144
        { bits: 3, value: 1 }, // ratio = 1
      ]);
      expect(parseJxlDimensions(oversized)).toBeNull();
    });
  });

  describe('ISOBMFF container', () => {
    const ftypBox = makeBox('ftyp', Buffer.from('jxl \0\0\0\0jxl ', 'binary'));

    it('parses single jxlc box (32-bit size, size=0 EOF, and 64-bit largesize)', () => {
      const codestream = buildNakedCodestream([
        { bits: 1, value: 0 },
        { bits: 2, value: 1 },
        { bits: 13, value: 2159 }, // 2160
        { bits: 3, value: 5 }, // 16:9 -> 3840
      ]);

      const normalContainer = Buffer.concat([JXL_CONTAINER_SIG, ftypBox, makeBox('jxlc', codestream, 'normal')]);
      expect(parseJxlDimensions(normalContainer)).toEqual({ width: 3840, height: 2160 });

      const eofContainer = Buffer.concat([JXL_CONTAINER_SIG, ftypBox, makeBox('jxlc', codestream, 'eof')]);
      expect(parseJxlDimensions(eofContainer)).toEqual({ width: 3840, height: 2160 });

      const largeContainer = Buffer.concat([JXL_CONTAINER_SIG, ftypBox, makeBox('jxlc', codestream, 'large')]);
      expect(parseJxlDimensions(largeContainer)).toEqual({ width: 3840, height: 2160 });
    });

    it('parses partial head slice of a large jxlc box whose declared size exceeds buffer length', () => {
      const codestream = buildNakedCodestream([
        { bits: 1, value: 0 },
        { bits: 2, value: 1 },
        { bits: 13, value: 1079 }, // 1080
        { bits: 3, value: 5 }, // 1920
      ], 32);
      const fakeHeader = Buffer.alloc(8);
      fakeHeader.writeUInt32BE(10 * 1024 * 1024, 0); // claims 10 MB box
      Buffer.from('jxlc', 'ascii').copy(fakeHeader, 4);

      const headSlice = Buffer.concat([JXL_CONTAINER_SIG, ftypBox, fakeHeader, codestream]);
      expect(parseJxlDimensions(headSlice)).toEqual({ width: 1920, height: 1080 });
    });

    it('parses codestream split across multiple jxlp boxes', () => {
      const codestream = buildNakedCodestream([
        { bits: 1, value: 0 },
        { bits: 2, value: 1 },
        { bits: 13, value: 1079 }, // 1080
        { bits: 3, value: 0 },
        { bits: 2, value: 1 },
        { bits: 13, value: 1919 }, // 1920
      ], 20);

      // Split right after signature and mid-header across 3 jxlp boxes
      const p0 = makeJxlpBox(0, codestream.subarray(0, 2), false);
      const p1 = makeJxlpBox(1, codestream.subarray(2, 5), false);
      const p2 = makeJxlpBox(2, codestream.subarray(5), true);

      const container = Buffer.concat([JXL_CONTAINER_SIG, ftypBox, p0, p1, p2]);
      expect(parseJxlDimensions(container)).toEqual({ width: 1920, height: 1080 });
    });

    it('parses compact multi-box jxlp totaling fewer than 16 bytes at loop end', () => {
      const codestream = buildNakedCodestream([
        { bits: 1, value: 1 },
        { bits: 5, value: 3 }, // height = 32
        { bits: 3, value: 1 }, // 1:1 -> width = 32
      ]);
      const p0 = makeJxlpBox(0, codestream.subarray(0, 2), false);
      const p1 = makeJxlpBox(1, codestream.subarray(2), true);

      const container = Buffer.concat([JXL_CONTAINER_SIG, p0, p1]);
      expect(parseJxlDimensions(container)).toEqual({ width: 32, height: 32 });
    });
  });

  describe('corrupt and truncated inputs', () => {
    it('returns null without throwing on empty, random, or truncated data', () => {
      expect(parseJxlDimensions(Buffer.alloc(0))).toBeNull();
      expect(parseJxlDimensions(Buffer.from('not a jxl file'))).toBeNull();
      expect(parseJxlDimensions(Buffer.from([0xff, 0x0a]))).toBeNull();
      expect(parseJxlDimensions(Buffer.from([0xff, 0x0a, 0x01]))).toBeNull();
      // Truncated div8=0 13-bit codestream (only 1 byte after signature)
      expect(parseJxlDimensions(Buffer.from([0xff, 0x0a, 0x02]))).toBeNull();
      // Container with no jxlc / jxlp box
      expect(parseJxlDimensions(JXL_CONTAINER_SIG)).toBeNull();
      // Container with invalid box size (< 8 and not 0/1)
      const badBox = Buffer.alloc(8);
      badBox.writeUInt32BE(4, 0);
      Buffer.from('jxlc', 'ascii').copy(badBox, 4);
      expect(parseJxlDimensions(Buffer.concat([JXL_CONTAINER_SIG, badBox]))).toBeNull();
      // Container with truncated 64-bit largesize box header
      const truncLarge = Buffer.alloc(12);
      truncLarge.writeUInt32BE(1, 0);
      Buffer.from('jxlc', 'ascii').copy(truncLarge, 4);
      expect(parseJxlDimensions(Buffer.concat([JXL_CONTAINER_SIG, truncLarge]))).toBeNull();
      // jxlp box too short to contain 4-byte jxlp_index
      const tinyJxlp = makeBox('jxlp', Buffer.from([0x00, 0x01]));
      expect(parseJxlDimensions(Buffer.concat([JXL_CONTAINER_SIG, tinyJxlp]))).toBeNull();
    });
  });
});
