const NativeURL = globalThis.URL;

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const HTTP_OR_BLOB_PREFIX_RE = /^(?:https?:\/\/|blob:)/i;
const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpe?g|gif|webp|avif);base64,[A-Za-z0-9+/]+=*$/i;
const SAFE_UPLOAD_FILENAME_RE = /^[A-Za-z0-9._-]+$/;

export interface SanitizeImageSrcOptions {
  allowBlob?: boolean;
}

/**
 * Validates and normalizes an image URL or upload filename before placing it
 * into a DOM `<img src>` or CSS `url(...)` sink.
 *
 * Accepts:
 * - `https://` and `http://` absolute URLs
 * - `blob:` object URLs (unless `allowBlob: false`)
 * - Strictly allowlisted base64 raster `data:image/*` URLs (never SVG/HTML)
 * - Root-relative same-origin paths starting with a single `/` (never `//` or `..`)
 * - Bare upload filenames (normalized to `/api/uploads/<encoded>`)
 *
 * Rejects `javascript:`, `vbscript:`, `data:image/svg+xml`, `data:text/html`,
 * protocol-relative URLs, path traversal, and control characters.
 */
export function sanitizeImageSrc(
  raw: string | null | undefined,
  options?: SanitizeImageSrcOptions,
): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || CONTROL_CHAR_RE.test(trimmed)) return undefined;

  if (HTTP_OR_BLOB_PREFIX_RE.test(trimmed)) {
    try {
      const parsed = new NativeURL(trimmed);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.href;
      }
      if (parsed.protocol === 'blob:') {
        return options?.allowBlob === false ? undefined : parsed.href;
      }
      return undefined;
    } catch {
      return undefined;
    }
  }

  if (trimmed.toLowerCase().startsWith('data:')) {
    return SAFE_DATA_IMAGE_RE.test(trimmed) ? trimmed : undefined;
  }

  if (trimmed.startsWith('/')) {
    if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
      return undefined;
    }
    const rawPath = trimmed.split(/[?#]/, 1)[0] ?? '';
    if (
      rawPath.includes('\\')
      || rawPath.split('/').some((seg) => seg === '..')
      || /%2e%2e/i.test(rawPath)
    ) {
      return undefined;
    }
    try {
      const parsed = new NativeURL(trimmed, 'https://balacopapo.invalid');
      if (parsed.origin !== 'https://balacopapo.invalid') {
        return undefined;
      }
      return `${parsed.pathname}${parsed.search}${parsed.hash}`;
    } catch {
      return undefined;
    }
  }

  if (
    SAFE_UPLOAD_FILENAME_RE.test(trimmed)
    && trimmed !== '.'
    && !trimmed.includes('..')
  ) {
    return `/api/uploads/${encodeURIComponent(trimmed)}`;
  }

  return undefined;
}
