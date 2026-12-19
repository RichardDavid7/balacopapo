/**
 * Pure permission policy for Electron's session permission handlers.
 *
 * Kept pure (no Electron runtime imports) so every edge case — including
 * Chromium/Electron 43 `media`, `speaker-selection`, `unknown`, empty/`'null'`
 * origins during `enumerateDevices()` / `permissions.query()`, and malformed
 * persisted URLs — is directly unit-tested.
 */

export const DENIED_DESKTOP_PERMISSIONS: ReadonlySet<string> = new Set([
  'geolocation',
  'hid',
  'serial',
  'usb',
  'midi',
  'midiSysex',
  'openExternal',
]);

export interface PermissionDecisionInput {
  permission: string;
  /** Third argument of `setPermissionCheckHandler` (may be empty or `'null'`). */
  requestingOrigin?: string | null;
  /** `details.securityOrigin` from Electron's permission details. */
  securityOrigin?: string | null;
  /** `details.requestingUrl` from Electron's permission details. */
  requestingUrl?: string | null;
  /** `webContents?.getURL()` for the requesting WebContents, if any. */
  webContentsUrl?: string | null;
  /** True when the requesting WebContents is the app's main window. */
  isMainWindow?: boolean;
  /** True when `webContents` was null (internal Chromium browser-process check). */
  isBrowserProcessCheck?: boolean;
  /** Known connected instance origins synced from the renderer. */
  knownInstanceOrigins: ReadonlySet<string>;
  /** Configured instance URL from `BACKSPACE_URL` or `loadInstanceUrl()`. */
  savedInstanceUrl?: string | null;
  /** URL currently loaded in `mainWindow.webContents`. */
  mainWindowUrl?: string | null;
}

function tryParseUrl(raw: string | null | undefined): URL | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'null') return null;
  try {
    return new URL(trimmed);
  } catch {
    return null;
  }
}

function tryParseHttpOrigin(raw: string | null | undefined): string | null {
  const parsed = tryParseUrl(raw);
  if (!parsed) return null;
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  return parsed.origin;
}

function buildTrustedOrigins(input: PermissionDecisionInput): Set<string> {
  const trusted = new Set<string>();
  for (const origin of input.knownInstanceOrigins) {
    const parsed = tryParseHttpOrigin(origin);
    if (parsed) trusted.add(parsed);
  }
  const savedOrigin = tryParseHttpOrigin(input.savedInstanceUrl);
  if (savedOrigin) trusted.add(savedOrigin);
  const mainOrigin = tryParseHttpOrigin(input.mainWindowUrl);
  if (mainOrigin) trusted.add(mainOrigin);
  return trusted;
}

/**
 * Decide whether an Electron `setPermissionCheckHandler` or
 * `setPermissionRequestHandler` call should be granted.
 *
 * Security model:
 * - Sensitive hardware/location/external-protocol permissions in
 *   `DENIED_DESKTOP_PERMISSIONS` are always denied.
 * - All other permissions (including `media`, `speaker-selection`,
 *   `display-capture`, `notifications`, `fullscreen`, `clipboard-*`,
 *   `window-management`, and Chromium's `unknown` fallback for newly-added
 *   permission enums) are granted for trusted app/instance origins and denied
 *   for untrusted third-party cross-origin frames.
 */
export function shouldGrantDesktopPermission(input: PermissionDecisionInput): boolean {
  if (DENIED_DESKTOP_PERMISSIONS.has(input.permission)) {
    return false;
  }

  // Pick the most specific non-empty, non-'null' origin/URL reported by Electron.
  const candidates = [
    input.requestingOrigin,
    input.securityOrigin,
    input.requestingUrl,
    input.webContentsUrl,
  ];
  const explicitCandidate = candidates.find((c) => {
    if (!c) return false;
    const trimmed = c.trim();
    return trimmed.length > 0 && trimmed !== 'null' && trimmed !== 'about:blank';
  });

  // Internal Chromium checks (e.g. AudioService / media device enumeration)
  // sometimes pass an empty or literal `'null'` origin with no WebContents or
  // from the main window itself.
  if (!explicitCandidate) {
    return Boolean(input.isMainWindow || input.isBrowserProcessCheck);
  }

  const parsed = tryParseUrl(explicitCandidate);
  if (!parsed) {
    return false;
  }

  // Built-in local pages (instance-picker.html, overlay.html).
  if (parsed.protocol === 'file:') {
    return true;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }

  const trustedOrigins = buildTrustedOrigins(input);
  if (trustedOrigins.has(parsed.origin)) {
    return true;
  }

  // If the request comes directly from the main window's own currently-loaded
  // http(s) document (e.g. immediately after a redirect or before
  // `set-connected-origins` IPC arrives), trust its origin — top-level
  // navigations are already gated by `will-navigate` (`isNavigationAllowed`).
  if (input.isMainWindow) {
    const wcOrigin = tryParseHttpOrigin(input.webContentsUrl);
    if (wcOrigin && wcOrigin === parsed.origin) {
      return true;
    }
  }

  return false;
}
