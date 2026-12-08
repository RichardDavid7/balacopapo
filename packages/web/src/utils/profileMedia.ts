export const PROFILE_IMAGE_ACCEPT = 'image/*,.jxl,.avif,.gif,.webp,.apng';

export type DirectProfileMediaKind = 'jxl' | 'animated';

const HEADER_SCAN_BYTES = 65536;

const ISOBMFF_JXL_SIGNATURE = [
  0x00, 0x00, 0x00, 0x0c, 0x4a, 0x58, 0x4c, 0x20, 0x0d, 0x0a, 0x87, 0x0a,
] as const;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

const MIME_TO_EXT: Record<string, string> = {
  'image/gif': 'gif',
  'image/jxl': 'jxl',
  'image/png': 'png',
  'image/apng': 'png',
  'image/jpeg': 'jpg',
  'image/avif': 'avif',
  'image/webp': 'webp',
};

function matchesBytes(bytes: Uint8Array, offset: number, expected: readonly number[]): boolean {
  if (offset < 0 || bytes.length < offset + expected.length) return false;
  for (let i = 0; i < expected.length; i++) {
    if (bytes[offset + i] !== expected[i]) return false;
  }
  return true;
}

function matchesAscii(bytes: Uint8Array, offset: number, ascii: string): boolean {
  if (offset < 0 || bytes.length < offset + ascii.length) return false;
  for (let i = 0; i < ascii.length; i++) {
    if (bytes[offset + i] !== ascii.charCodeAt(i)) return false;
  }
  return true;
}

function findAscii(bytes: Uint8Array, ascii: string, start = 0): number {
  const len = ascii.length;
  if (len === 0 || bytes.length < start + len) return -1;
  const first = ascii.charCodeAt(0);
  for (let i = start; i <= bytes.length - len; i++) {
    if (bytes[i] !== first) continue;
    let matched = true;
    for (let j = 1; j < len; j++) {
      if (bytes[i + j] !== ascii.charCodeAt(j)) {
        matched = false;
        break;
      }
    }
    if (matched) return i;
  }
  return -1;
}

function isJxlHeader(bytes: Uint8Array): boolean {
  // Naked JXL codestream: 0xFF 0x0A
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0x0a) {
    return true;
  }
  // ISOBMFF JXL container signature box
  return matchesBytes(bytes, 0, ISOBMFF_JXL_SIGNATURE);
}

function isAnimatedWebp(bytes: Uint8Array): boolean {
  if (!matchesAscii(bytes, 0, 'RIFF') || !matchesAscii(bytes, 8, 'WEBP')) {
    return false;
  }
  // Extended WebP (VP8X) animation flag bit (0x02 at byte 20)
  if (matchesAscii(bytes, 12, 'VP8X') && bytes.length > 20 && ((bytes[20] ?? 0) & 0x02) !== 0) {
    return true;
  }
  // Explicit ANIM chunk signature inside the RIFF payload
  return findAscii(bytes, 'ANIM', 12) !== -1;
}

function isApngHeader(bytes: Uint8Array): boolean {
  if (!matchesBytes(bytes, 0, PNG_SIGNATURE)) {
    return false;
  }
  // Walk PNG chunks from byte 8 so text/metadata payloads cannot false-positive.
  let offset = 8;
  let walkedChunk = false;
  while (offset + 8 <= bytes.length) {
    const chunkLength =
      ((bytes[offset]! << 24) |
        (bytes[offset + 1]! << 16) |
        (bytes[offset + 2]! << 8) |
        bytes[offset + 3]!) >>>
      0;
    if (matchesAscii(bytes, offset + 4, 'acTL')) return true;
    if (matchesAscii(bytes, offset + 4, 'IDAT') || matchesAscii(bytes, offset + 4, 'IEND')) {
      return false;
    }
    const nextOffset = offset + 12 + chunkLength;
    if (nextOffset <= offset || nextOffset > bytes.length) {
      break;
    }
    walkedChunk = true;
    offset = nextOffset;
  }

  const scanStart = walkedChunk ? offset : 8;
  const actlIdx = findAscii(bytes, 'acTL', scanStart);
  if (actlIdx === -1) return false;
  const idatIdx = findAscii(bytes, 'IDAT', scanStart);
  return idatIdx === -1 || actlIdx < idatIdx;
}

/**
 * Detects whether a profile/space/DM image should bypass canvas cropping and be
 * uploaded directly to preserve animation (GIF, animated WebP, APNG) or JPEG XL
 * encoding (`.jxl`, which Chromium's canvas cannot decode natively).
 */
export async function detectDirectProfileMedia(file: File): Promise<DirectProfileMediaKind | false> {
  let bytes = new Uint8Array(0);
  try {
    if (typeof file.slice === 'function') {
      const slice = file.slice(0, HEADER_SCAN_BYTES);
      if (typeof slice.arrayBuffer === 'function') {
        bytes = new Uint8Array(await slice.arrayBuffer());
      }
    }
  } catch {
    // Fallback to metadata-only detection
  }

  const mime = (file.type || '').toLowerCase();
  const name = file.name || '';

  // JPEG XL
  if (mime === 'image/jxl' || /\.jxl$/i.test(name) || isJxlHeader(bytes)) {
    return 'jxl';
  }

  // GIF
  if (
    mime === 'image/gif' ||
    /\.gif$/i.test(name) ||
    matchesAscii(bytes, 0, 'GIF87a') ||
    matchesAscii(bytes, 0, 'GIF89a')
  ) {
    return 'animated';
  }

  // Animated WebP
  if (isAnimatedWebp(bytes)) {
    return 'animated';
  }

  // APNG
  if (mime === 'image/apng' || /\.apng$/i.test(name) || isApngHeader(bytes)) {
    return 'animated';
  }

  return false;
}

/**
 * Ensures direct-uploaded profile media carries an explicit image MIME type and
 * extension (browsers often supply an empty `file.type` for `.jxl` or `.apng`).
 */
export function normalizeProfileUploadFile(file: File, kind: DirectProfileMediaKind): File {
  const mime = (file.type || '').toLowerCase();

  if (kind === 'jxl') {
    if (mime !== 'image/jxl') {
      const nextName = /\.jxl$/i.test(file.name) ? file.name : `${file.name}.jxl`;
      return new File([file], nextName, { type: 'image/jxl' });
    }
    return file;
  }

  if (!mime.startsWith('image/')) {
    let inferredType: string | null = null;
    if (/\.gif$/i.test(file.name)) inferredType = 'image/gif';
    else if (/\.webp$/i.test(file.name)) inferredType = 'image/webp';
    else if (/\.(apng|png)$/i.test(file.name)) inferredType = 'image/png';
    if (inferredType) {
      return new File([file], file.name, { type: inferredType });
    }
  }

  return file;
}

/**
 * Converts a cropped Blob or direct-uploaded File into an upload-ready File
 * while preserving original extensions and MIME types for animated/JXL media.
 */
export function fileFromProfileBlob(blob: Blob, defaultBaseName: string): File {
  if (blob instanceof File && /[^/\\]\.[a-z0-9]{2,5}$/i.test(blob.name)) {
    return blob;
  }
  const mime = (blob.type || '').toLowerCase();
  const ext = MIME_TO_EXT[mime] ?? 'webp';
  return new File([blob], `${defaultBaseName}.${ext}`, { type: blob.type || 'image/webp' });
}
