/**
 * Steam Rich Presence parser & throttled miniprofile fetcher.
 *
 * Kept strictly free of top-level 'electron' imports so pure unit tests run
 * cleanly in Node.
 */

export interface SteamRichPresenceInfo {
  appId?: number;
  name?: string;
  details?: string;
  state?: string;
  party?: { size: [number, number] };
  logoUrl?: string;
}

const MAX_TEXT_LENGTH = 128;
const MAX_URL_LENGTH = 512;
const MAX_PARTY_SIZE = 1_000_000;
const CACHE_TTL_MS = 15_000;
const FETCH_TIMEOUT_MS = 4_000;
const STEAM_ACCOUNT_ID_RE = /^\d{1,12}$/;

const ALLOWED_STEAM_CDN_HOSTS = new Set([
  'shared.fastly.steamstatic.com',
  'cdn.akamai.steamstatic.com',
  'cdn.cloudflare.steamstatic.com',
  'steamcdn-a.akamaihd.net',
  'avatars.steamstatic.com',
]);

function clampByCodepoints(value: string, max: number): string {
  const cps = Array.from(value);
  return cps.length <= max ? value : cps.slice(0, max).join('');
}

function clampText(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return clampByCodepoints(trimmed, MAX_TEXT_LENGTH);
}

function parsePartySize(rawSize: string | undefined, groupId: string | undefined): { size: [number, number] } | undefined {
  if (!rawSize) return undefined;
  const trimmed = rawSize.trim();
  if (!trimmed) return undefined;

  const slashMatch = /^(\d+)\s*\/\s*(\d+)$/.exec(trimmed);
  if (slashMatch?.[1] && slashMatch[2]) {
    const current = Number.parseInt(slashMatch[1], 10);
    const max = Number.parseInt(slashMatch[2], 10);
    if (
      Number.isSafeInteger(current) &&
      Number.isSafeInteger(max) &&
      current >= 1 &&
      current <= max &&
      max <= MAX_PARTY_SIZE
    ) {
      return { size: [current, max] };
    }
    return undefined;
  }

  if (!/^\d+$/.test(trimmed)) return undefined;
  const size = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(size) || size < 1 || size > MAX_PARTY_SIZE) return undefined;
  const hasGroup = Boolean(groupId && groupId.trim().length > 0);
  if (size > 1 || hasGroup) {
    return { size: [size, size] };
  }
  return undefined;
}

/**
 * Normalize structured Steamworks KV pairs (`steam_display`, `status`, `map`,
 * `score`, `mode`/`gamemode`, `steam_player_group`, `steam_player_group_size`).
 */
export function parseSteamRichPresenceKv(
  kv: Record<string, string>,
): Omit<SteamRichPresenceInfo, 'appId' | 'logoUrl'> {
  const rawDisplay = clampText(kv.steam_display);
  const resolvedDisplay =
    rawDisplay && !rawDisplay.startsWith('#') && !/#[A-Za-z_][A-Za-z0-9_]*/.test(rawDisplay)
      ? rawDisplay
      : undefined;

  const mode = clampText(kv.mode) ?? clampText(kv.gamemode);
  const map = clampText(kv.map);
  const score = clampText(kv.score);
  const status = clampText(kv.status);

  const modeMap = [mode, map].filter(Boolean).join(' · ');
  const details = resolvedDisplay ?? (modeMap ? clampText(modeMap) : undefined) ?? status;

  let state: string | undefined;
  if (score) {
    state = score;
  } else if (status && status !== details) {
    state = status;
  }

  const party = parsePartySize(kv.steam_player_group_size, kv.steam_player_group);

  const result: Omit<SteamRichPresenceInfo, 'appId' | 'logoUrl'> = {};
  if (details) result.details = details;
  if (state) result.state = state;
  if (party) result.party = party;
  return result;
}

/**
 * Parse a resolved Steam miniprofile `rich_presence` string into `details` and
 * optional `state` (splitting newlines, `" [score]"` brackets, or `" | "` / `" - "`).
 */
export function parseSteamRichPresenceString(raw: string): { details?: string; state?: string } {
  if (typeof raw !== 'string') return {};
  const lines = raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line.length > 0);

  if (lines.length === 0) return {};
  if (lines.length >= 2) {
    return {
      details: clampByCodepoints(lines[0]!, MAX_TEXT_LENGTH),
      state: clampByCodepoints(lines.slice(1).join(' · '), MAX_TEXT_LENGTH),
    };
  }

  const single = lines[0]!;
  const bracketMatch = /^(.+?)\s+\[([^\]]+)\]\s*$/.exec(single);
  if (bracketMatch?.[1] && bracketMatch[2]) {
    const d = clampText(bracketMatch[1]);
    const s = clampText(bracketMatch[2]);
    if (d && s) return { details: d, state: s };
  }

  const pipeParts = single.split(' | ').map((p) => p.trim()).filter(Boolean);
  if (pipeParts.length >= 2) {
    return {
      details: clampByCodepoints(pipeParts[0]!, MAX_TEXT_LENGTH),
      state: clampByCodepoints(pipeParts.slice(1).join(' | '), MAX_TEXT_LENGTH),
    };
  }

  const dashParts = single.split(' - ').map((p) => p.trim()).filter(Boolean);
  if (dashParts.length >= 2) {
    return {
      details: clampByCodepoints(dashParts[0]!, MAX_TEXT_LENGTH),
      state: clampByCodepoints(dashParts.slice(1).join(' - '), MAX_TEXT_LENGTH),
    };
  }

  return { details: clampByCodepoints(single, MAX_TEXT_LENGTH) };
}

/** Allowlist check for Steam CDN artwork URLs (HTTPS, no credentials, exact host Set). */
export function isAllowedSteamCdnUrl(rawUrl: string): boolean {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    return ALLOWED_STEAM_CDN_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** Parse `https://steamcommunity.com/miniprofile/<accountId>/json` payload. */
export function parseSteamMiniProfileJson(payload: unknown): SteamRichPresenceInfo | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const root = payload as Record<string, unknown>;
  const inGameRaw = root.in_game;
  if (!inGameRaw || typeof inGameRaw !== 'object' || Array.isArray(inGameRaw)) return null;

  const inGame = inGameRaw as Record<string, unknown>;
  const name = typeof inGame.name === 'string' ? clampText(inGame.name) : undefined;
  const rp =
    typeof inGame.rich_presence === 'string'
      ? parseSteamRichPresenceString(inGame.rich_presence)
      : {};

  let logoUrl: string | undefined;
  let appId: number | undefined;
  if (typeof inGame.logo === 'string') {
    const trimmedLogo = inGame.logo.trim();
    if (trimmedLogo && isAllowedSteamCdnUrl(trimmedLogo)) {
      logoUrl = trimmedLogo;
      const appMatch = /\/apps\/(\d+)\//.exec(trimmedLogo);
      if (appMatch?.[1]) {
        const parsedId = Number(appMatch[1]);
        if (Number.isSafeInteger(parsedId) && parsedId > 0) {
          appId = parsedId;
        }
      }
    }
  }

  if (appId === undefined && typeof inGame.appid === 'number' && Number.isSafeInteger(inGame.appid) && inGame.appid > 0) {
    appId = inGame.appid;
  }

  if (!name && !rp.details && !rp.state && !logoUrl && appId === undefined) {
    return null;
  }

  const info: SteamRichPresenceInfo = {};
  if (appId !== undefined) info.appId = appId;
  if (name) info.name = name;
  if (rp.details) info.details = rp.details;
  if (rp.state) info.state = rp.state;
  if (logoUrl) info.logoUrl = logoUrl;
  return info;
}

const presenceCache = new Map<string, { at: number; info: SteamRichPresenceInfo | null }>();

export function __testResetSteamRichPresenceCache(): void {
  presenceCache.clear();
}

/**
 * Fetch and cache Steam miniprofile rich presence for a Steam32 accountId.
 * Returns `null` silently on invalid ID, private profile, or any fetch/parse failure.
 */
export async function fetchSteamRichPresence(
  accountId: string,
  opts?: { fetchFn?: typeof fetch; now?: number; force?: boolean },
): Promise<SteamRichPresenceInfo | null> {
  if (typeof accountId !== 'string' || !STEAM_ACCOUNT_ID_RE.test(accountId)) {
    return null;
  }

  const now = opts?.now ?? Date.now();
  const cached = presenceCache.get(accountId);
  if (!opts?.force && cached && now - cached.at < CACHE_TTL_MS) {
    return cached.info;
  }

  const fetchFn = opts?.fetchFn ?? fetch;
  const url = `https://steamcommunity.com/miniprofile/${accountId}/json`;
  try {
    const response = await fetchFn(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) {
      presenceCache.set(accountId, { at: now, info: null });
      return null;
    }
    const json: unknown = await response.json();
    const info = parseSteamMiniProfileJson(json);
    presenceCache.set(accountId, { at: now, info });
    return info;
  } catch {
    presenceCache.set(accountId, { at: now, info: null });
    return null;
  }
}
