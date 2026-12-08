const MAX_JXL_DIMENSION = 262_144;
const MAX_JXLP_HEADER_BYTES = 256;
const MIN_JXLP_PARSE_BYTES = 16;

const JXL_CONTAINER_SIG = Buffer.from([
  0x00, 0x00, 0x00, 0x0c,
  0x4a, 0x58, 0x4c, 0x20,
  0x0d, 0x0a, 0x87, 0x0a,
]);

const SIZE_HEADER_BIT_COUNTS = [9, 13, 18, 30] as const;

interface BitReaderState {
  bitOffset: number;
}

function readBits(buf: Buffer, state: BitReaderState, count: number): number | null {
  if (count === 0) return 0;
  if (state.bitOffset + count > buf.length * 8) return null;

  let value = 0;
  for (let i = 0; i < count; i++) {
    const bitIndex = state.bitOffset + i;
    const byteVal = buf[bitIndex >> 3]!;
    const bit = (byteVal >> (bitIndex & 7)) & 1;
    value = (value | (bit << i)) >>> 0;
  }
  state.bitOffset += count;
  return value;
}

function widthFromAspectRatio(height: number, ratio: number): number | null {
  switch (ratio) {
    case 1:
      return height;
    case 2:
      return Math.floor((height * 12) / 10);
    case 3:
      return Math.floor((height * 4) / 3);
    case 4:
      return Math.floor((height * 3) / 2);
    case 5:
      return Math.floor((height * 16) / 9);
    case 6:
      return Math.floor((height * 5) / 4);
    case 7:
      return height * 2;
    default:
      return null;
  }
}

function isValidDimensions(width: number, height: number): boolean {
  return (
    Number.isInteger(width)
    && Number.isInteger(height)
    && width > 0
    && height > 0
    && width <= MAX_JXL_DIMENSION
    && height <= MAX_JXL_DIMENSION
  );
}

function isNakedCodestream(buf: Buffer): boolean {
  return buf.length >= 2 && buf[0] === 0xff && buf[1] === 0x0a;
}

function isIsobmffContainer(buf: Buffer): boolean {
  return buf.length >= JXL_CONTAINER_SIG.length
    && buf.subarray(0, JXL_CONTAINER_SIG.length).equals(JXL_CONTAINER_SIG);
}

/**
 * Parse width/height from a naked ISO/IEC 18181-1 JPEG XL codestream (`0xFF 0x0A`).
 */
function parseCodestreamDimensions(buf: Buffer): { width: number; height: number } | null {
  if (!isNakedCodestream(buf)) return null;

  const state: BitReaderState = { bitOffset: 16 };
  const div8 = readBits(buf, state, 1);
  if (div8 === null) return null;

  let height: number;
  let width: number;

  if (div8 === 1) {
    const hVal = readBits(buf, state, 5);
    if (hVal === null) return null;
    height = 8 * (1 + hVal);

    const ratio = readBits(buf, state, 3);
    if (ratio === null) return null;

    if (ratio === 0) {
      const wVal = readBits(buf, state, 5);
      if (wVal === null) return null;
      width = 8 * (1 + wVal);
    } else {
      const derivedWidth = widthFromAspectRatio(height, ratio);
      if (derivedWidth === null) return null;
      width = derivedWidth;
    }
  } else {
    const hSel = readBits(buf, state, 2);
    if (hSel === null) return null;
    const hBits = SIZE_HEADER_BIT_COUNTS[hSel];
    if (hBits === undefined) return null;

    const hRaw = readBits(buf, state, hBits);
    if (hRaw === null) return null;
    height = 1 + hRaw;

    const ratio = readBits(buf, state, 3);
    if (ratio === null) return null;

    if (ratio === 0) {
      const wSel = readBits(buf, state, 2);
      if (wSel === null) return null;
      const wBits = SIZE_HEADER_BIT_COUNTS[wSel];
      if (wBits === undefined) return null;

      const wRaw = readBits(buf, state, wBits);
      if (wRaw === null) return null;
      width = 1 + wRaw;
    } else {
      const derivedWidth = widthFromAspectRatio(height, ratio);
      if (derivedWidth === null) return null;
      width = derivedWidth;
    }
  }

  if (!isValidDimensions(width, height)) return null;
  return { width, height };
}

/**
 * Parse width/height from an ISOBMFF JPEG XL container (`JXL ` box signature).
 * Supports 32-bit sizes, `size === 0` (to EOF), 64-bit `largesize` (`size === 1`),
 * single-box `jxlc`, and multi-box `jxlp` codestreams, including partial head slices.
 */
function parseContainerDimensions(buf: Buffer): { width: number; height: number } | null {
  let offset = JXL_CONTAINER_SIG.length;
  const jxlpChunks: Buffer[] = [];
  let jxlpTotalBytes = 0;

  while (offset + 8 <= buf.length) {
    const rawSize = buf.readUInt32BE(offset);
    const boxType = buf.subarray(offset + 4, offset + 8).toString('ascii');

    let headerSize = 8;
    let declaredEnd: number;

    if (rawSize === 0) {
      declaredEnd = buf.length;
    } else if (rawSize === 1) {
      if (offset + 16 > buf.length) break;
      const largeSize = buf.readBigUInt64BE(offset + 8);
      if (largeSize < 16n || largeSize > BigInt(Number.MAX_SAFE_INTEGER)) break;
      headerSize = 16;
      declaredEnd = offset + Number(largeSize);
    } else if (rawSize < 8) {
      break;
    } else {
      declaredEnd = offset + rawSize;
    }

    if (declaredEnd <= offset) break;

    const payloadStart = offset + headerSize;
    const payloadEnd = Math.min(declaredEnd, buf.length);

    if (boxType === 'jxlc') {
      if (payloadStart < payloadEnd) {
        return parseCodestreamDimensions(buf.subarray(payloadStart, payloadEnd));
      }
      return null;
    }

    if (boxType === 'jxlp') {
      const dataStart = payloadStart + 4; // skip 4-byte jxlp_index
      if (dataStart < payloadEnd && jxlpTotalBytes < MAX_JXLP_HEADER_BYTES) {
        const remaining = MAX_JXLP_HEADER_BYTES - jxlpTotalBytes;
        const sliceEnd = Math.min(payloadEnd, dataStart + remaining);
        const chunk = buf.subarray(dataStart, sliceEnd);
        jxlpChunks.push(chunk);
        jxlpTotalBytes += chunk.length;

        if (jxlpTotalBytes >= MIN_JXLP_PARSE_BYTES) {
          const combined = Buffer.concat(jxlpChunks);
          if (isNakedCodestream(combined)) {
            const dims = parseCodestreamDimensions(combined);
            if (dims) return dims;
          }
        }
      }
    }

    if (rawSize === 0 || declaredEnd >= buf.length) break;
    offset = declaredEnd;
  }

  if (jxlpChunks.length > 0) {
    const combined = Buffer.concat(jxlpChunks);
    return parseCodestreamDimensions(combined);
  }

  return null;
}

/** Check whether a buffer begins with a JPEG XL codestream or ISOBMFF container signature. */
export function isJxlBuffer(buf: Buffer): boolean {
  return isNakedCodestream(buf) || isIsobmffContainer(buf);
}

/**
 * Extract image dimensions from a JPEG XL buffer (naked codestream or ISOBMFF container)
 * according to ISO/IEC 18181-1. Returns `null` on invalid or truncated data without throwing.
 */
export function parseJxlDimensions(buf: Buffer): { width: number; height: number } | null {
  try {
    if (isNakedCodestream(buf)) {
      return parseCodestreamDimensions(buf);
    }
    if (isIsobmffContainer(buf)) {
      return parseContainerDimensions(buf);
    }
    return null;
  } catch {
    return null;
  }
}
