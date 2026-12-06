import crypto from 'node:crypto';

export const SUBSONIC_API_VERSION = '1.16.1';
export const SUBSONIC_CLIENT_NAME = 'balacopapo-utilities';
export const NAVIDROME_URI_PREFIX = 'navidrome://';

export interface NavidromeConfig {
  navidromeUrl?: string;
  navidromeUser?: string;
  navidromePassword?: string;
}

export interface NavidromePingResult {
  ok: true;
  version: string;
  type?: string;
  serverVersion?: string;
  openSubsonic?: boolean;
}

export interface NavidromeSong {
  id: string;
  title: string;
  artist: string | null;
  album: string | null;
  durationSec: number | null;
  uri: string;
}

export interface NavidromePlaylist {
  id: string;
  name: string;
  songCount: number;
  durationSec: number | null;
  owner: string | null;
}

interface SubsonicError {
  code?: number;
  message?: string;
}

interface SubsonicEnvelope {
  status?: string;
  version?: string;
  type?: string;
  serverVersion?: string;
  openSubsonic?: boolean;
  error?: SubsonicError;
}

interface RawSubsonicSong {
  id?: string | number;
  title?: string;
  artist?: string;
  album?: string;
  duration?: number;
}

interface RawSubsonicPlaylist {
  id?: string | number;
  name?: string;
  songCount?: number;
  duration?: number;
  owner?: string;
}

function asArray<T>(value: T | T[] | undefined | null): T[] {
  if (Array.isArray(value)) return value;
  return value ? [value] : [];
}

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    if (value.charCodeAt(i) < 32 || value.charCodeAt(i) === 127) return true;
  }
  return false;
}

export function formatNavidromeUri(songId: string): string {
  const id = songId.trim();
  if (!id) throw new Error('ID da música do Navidrome inválido');
  return `${NAVIDROME_URI_PREFIX}${encodeURIComponent(id)}`;
}

export function parseNavidromeUri(raw: string): string | null {
  const trimmed = raw.trim();
  if (!/^navidrome:\/\//i.test(trimmed)) return null;
  const rest = trimmed.slice(NAVIDROME_URI_PREFIX.length).trim();
  if (!rest || /[\s/?#\\]/.test(rest)) return null;
  try {
    const decoded = decodeURIComponent(rest).trim();
    if (!decoded || hasControlChars(decoded)) return null;
    return decoded;
  } catch {
    return null;
  }
}

export function isNavidromeConfigured(cfg: NavidromeConfig | null | undefined): boolean {
  if (!cfg) return false;
  const url = cfg.navidromeUrl?.trim() ?? '';
  const user = cfg.navidromeUser?.trim() ?? '';
  const password = cfg.navidromePassword ?? '';
  if (!url || !user || !password) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

const UTF8_ENCODER = new TextEncoder();

/**
 * Encodes a Subsonic REST API v1.16.1 client challenge payload (`credential + salt`)
 * into raw UTF-8 bytes for the protocol-mandated `t = md5(credential + salt)` query
 * parameter. This is client-side wire authentication required by Navidrome/Subsonic,
 * not server-side password storage.
 */
function encodeSubsonicChallengeBytes(partA: string, partB: string): Buffer {
  const encoded = UTF8_ENCODER.encode(`${partA}${partB}`);
  const out = Buffer.allocUnsafe(encoded.length);
  for (let i = 0; i < encoded.length; i++) {
    out[i] = encoded[i]!;
  }
  return out;
}

export function buildNavidromeApiUrl(
  cfg: NavidromeConfig,
  endpoint: string,
  extraParams?: Record<string, string | number | boolean | undefined>,
): string {
  if (!isNavidromeConfigured(cfg)) {
    throw new Error('Navidrome não está configurado');
  }
  const parsedBase = new URL(cfg.navidromeUrl!.trim());
  const cleanBase = `${parsedBase.origin}${parsedBase.pathname.replace(/\/+$/, '')}`;
  const cleanEndpoint = endpoint.trim().replace(/^\/+/, '');
  if (!cleanEndpoint) {
    throw new Error('Endpoint Subsonic inválido');
  }

  const url = new URL(`${cleanBase}/${cleanEndpoint}`);
  if (extraParams) {
    for (const [key, value] of Object.entries(extraParams)) {
      if (value !== undefined) {
        url.searchParams.set(key, String(value));
      }
    }
  }

  const salt = crypto.randomBytes(12).toString('hex');
  const challengeBytes = encodeSubsonicChallengeBytes(cfg.navidromePassword!, salt);
  const token = crypto.createHash('md5').update(challengeBytes).digest('hex');

  url.searchParams.set('u', cfg.navidromeUser!.trim());
  url.searchParams.set('t', token);
  url.searchParams.set('s', salt);
  url.searchParams.set('v', SUBSONIC_API_VERSION);
  url.searchParams.set('c', SUBSONIC_CLIENT_NAME);
  url.searchParams.set('f', 'json');
  return url.toString();
}

export function buildNavidromeStreamUrl(cfg: NavidromeConfig, songId: string): string {
  const id = songId.trim();
  if (!id) throw new Error('ID da música do Navidrome inválido');
  return buildNavidromeApiUrl(cfg, 'rest/stream.view', { id });
}

async function requestSubsonic<T extends object>(
  cfg: NavidromeConfig,
  endpoint: string,
  extraParams?: Record<string, string | number | boolean | undefined>,
): Promise<SubsonicEnvelope & T> {
  const apiUrl = buildNavidromeApiUrl(cfg, endpoint, extraParams);
  const res = await fetch(apiUrl, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Navidrome (${endpoint}) → HTTP ${res.status}`);
  }
  let parsed: { 'subsonic-response'?: SubsonicEnvelope & T };
  try {
    parsed = JSON.parse(text) as { 'subsonic-response'?: SubsonicEnvelope & T };
  } catch {
    throw new Error(`Resposta inválida do Navidrome em ${endpoint} (esperado JSON)`);
  }
  const body = parsed['subsonic-response'];
  if (!body || typeof body !== 'object') {
    throw new Error(`Resposta Subsonic inválida em ${endpoint}`);
  }
  if (body.status !== 'ok') {
    const msg = body.error?.message?.trim() || 'Erro retornado pelo Navidrome';
    const code = typeof body.error?.code === 'number' ? ` (código ${body.error.code})` : '';
    throw new Error(`Navidrome: ${msg}${code}`);
  }
  return body;
}

function mapSong(raw: RawSubsonicSong): NavidromeSong | null {
  const id = raw.id !== undefined && raw.id !== null ? String(raw.id).trim() : '';
  if (!id) return null;
  const title = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : id;
  const artist = typeof raw.artist === 'string' && raw.artist.trim() ? raw.artist.trim() : null;
  const album = typeof raw.album === 'string' && raw.album.trim() ? raw.album.trim() : null;
  const durationSec = typeof raw.duration === 'number' && Number.isFinite(raw.duration) && raw.duration >= 0
    ? Math.round(raw.duration)
    : null;
  return {
    id,
    title,
    artist,
    album,
    durationSec,
    uri: formatNavidromeUri(id),
  };
}

export async function pingNavidrome(cfg: NavidromeConfig): Promise<NavidromePingResult> {
  const body = await requestSubsonic<Record<string, never>>(cfg, 'rest/ping.view');
  return {
    ok: true,
    version: body.version ?? SUBSONIC_API_VERSION,
    type: body.type,
    serverVersion: body.serverVersion,
    openSubsonic: body.openSubsonic,
  };
}

export async function searchNavidrome(cfg: NavidromeConfig, query: string, limit = 20): Promise<NavidromeSong[]> {
  const songCount = Math.max(1, Math.min(100, Number.isFinite(limit) ? Math.floor(limit) : 20));
  const body = await requestSubsonic<{ searchResult3?: { song?: RawSubsonicSong | RawSubsonicSong[] } }>(
    cfg,
    'rest/search3.view',
    {
      query: query.trim(),
      songCount,
      artistCount: 0,
      albumCount: 0,
    },
  );
  return asArray(body.searchResult3?.song)
    .map(mapSong)
    .filter((song): song is NavidromeSong => song !== null);
}

export async function listNavidromePlaylists(cfg: NavidromeConfig): Promise<NavidromePlaylist[]> {
  const body = await requestSubsonic<{ playlists?: { playlist?: RawSubsonicPlaylist | RawSubsonicPlaylist[] } }>(
    cfg,
    'rest/getPlaylists.view',
  );
  return asArray(body.playlists?.playlist)
    .map((pl): NavidromePlaylist | null => {
      const id = pl.id !== undefined && pl.id !== null ? String(pl.id).trim() : '';
      if (!id) return null;
      const name = typeof pl.name === 'string' && pl.name.trim() ? pl.name.trim() : id;
      const songCount = typeof pl.songCount === 'number' && Number.isFinite(pl.songCount) ? Math.max(0, Math.floor(pl.songCount)) : 0;
      const durationSec = typeof pl.duration === 'number' && Number.isFinite(pl.duration) && pl.duration >= 0
        ? Math.round(pl.duration)
        : null;
      const owner = typeof pl.owner === 'string' && pl.owner.trim() ? pl.owner.trim() : null;
      return { id, name, songCount, durationSec, owner };
    })
    .filter((pl): pl is NavidromePlaylist => pl !== null);
}

export async function getNavidromePlaylistSongs(cfg: NavidromeConfig, playlistId: string): Promise<NavidromeSong[]> {
  const id = playlistId.trim();
  if (!id) throw new Error('ID da playlist do Navidrome inválido');
  const body = await requestSubsonic<{ playlist?: { entry?: RawSubsonicSong | RawSubsonicSong[] } }>(
    cfg,
    'rest/getPlaylist.view',
    { id },
  );
  return asArray(body.playlist?.entry)
    .map(mapSong)
    .filter((song): song is NavidromeSong => song !== null);
}
