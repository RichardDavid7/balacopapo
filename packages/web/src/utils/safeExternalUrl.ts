const ALLOWED_IFRAME_EMBED_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
  'player.vimeo.com',
  'open.spotify.com',
  'w.soundcloud.com',
  'embed.music.apple.com',
  'player.twitch.tv',
  'clips.twitch.tv',
  'bandcamp.com',
]);

/**
 * Validates that an external link or media URL uses `https:` or `http:`,
 * blocking `javascript:`, `data:`, `vbscript:`, `file:`, and malformed URLs.
 */
export function sanitizeHttpUrl(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Validates an `<iframe>` embed URL:
 * - Must use `https:`
 * - Must never share `window.location.origin` (so `allow-scripts allow-same-origin`
 *   cannot access the instance's own DOM/storage)
 * - Hostname must belong to the trusted media-player allowlist
 */
export function sanitizeIframeEmbedUrl(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (typeof window !== 'undefined' && parsed.origin === window.location.origin) {
      return null;
    }
    const host = parsed.hostname.toLowerCase();
    if (!ALLOWED_IFRAME_EMBED_HOSTS.has(host)) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}
