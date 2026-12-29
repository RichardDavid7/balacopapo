import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import dns from 'node:dns';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import type { MusicTrack } from '@backspace/shared';
import type { AudioCache } from './cache.js';
import type { UtilitiesConfig } from './config.js';
import { parseDlnaUri, type DlnaRegistry } from './dlna.js';
import { buildNavidromeStreamUrl, parseNavidromeUri } from './navidrome.js';

export interface ResolvedAudio {
  /** Caminho local (cache) ou URL direta para o ffmpeg. */
  input: string;
  /** Metadados descobertos (yt-dlp ou DLNA). */
  meta?: Partial<Pick<MusicTrack, 'title' | 'artist' | 'durationSec' | 'thumbnailUrl'>>;
}

export function cacheKey(url: string): string {
  return crypto.createHash('sha1').update(url).digest('hex').slice(0, 16);
}

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 32 || code === 127) return true;
  }
  return false;
}

function run(cmd: string, args: string[], signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], signal });
    let out = '';
    let err = '';
    child.stdout.on('data', (d: Buffer) => (out += d.toString('utf8')));
    child.stderr.on('data', (d: Buffer) => (err += d.toString('utf8')));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve(out);
      else reject(new Error(`${cmd} saiu com código ${code}: ${err.trim().split('\n').pop() ?? ''}`));
    });
  });
}

export function parseYtdlpMeta(json: string): ResolvedAudio['meta'] {
  try {
    const parsed = JSON.parse(json) as Record<string, unknown>;
    const entry =
      Array.isArray(parsed.entries) && parsed.entries[0] && typeof parsed.entries[0] === 'object'
        ? (parsed.entries[0] as Record<string, unknown>)
        : parsed;
    const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
    return {
      title: str(entry.track) ?? str(entry.title) ?? undefined,
      artist: str(entry.artist) ?? str(entry.uploader) ?? str(entry.channel),
      durationSec: typeof entry.duration === 'number' ? Math.round(entry.duration) : null,
      thumbnailUrl: str(entry.thumbnail),
    };
  } catch {
    return undefined;
  }
}

function configuredNavidromeOrigin(navidromeUrl: string | undefined): string | null {
  const trimmed = navidromeUrl?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function assertSafeRemoteUrl(
  raw: string,
  allowedOrigins?: string | Set<string> | null,
): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('-') || hasControlChars(trimmed)) {
    throw new Error('URL inválida');
  }
  const parsed = new URL(trimmed);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Apenas URLs http(s) são permitidas');
  }
  const afterScheme = trimmed.slice(parsed.protocol.length + 2);
  const authority = afterScheme.split(/[/?#]/, 1)[0] ?? '';
  if (parsed.username || parsed.password || authority.includes('@')) {
    throw new Error('Credenciais embutidas na URL não são permitidas');
  }
  const originAllowed =
    typeof allowedOrigins === 'string'
      ? parsed.origin === allowedOrigins
      : allowedOrigins instanceof Set
        ? allowedOrigins.has(parsed.origin)
        : false;
  if (originAllowed) {
    return trimmed;
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost'
    || host === '0.0.0.0'
    || host === '::1'
    || host.startsWith('127.')
    || host.startsWith('10.')
    || host.startsWith('169.254.')
    || host.startsWith('192.168.')
    || /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    || /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host)
    || host.endsWith('.local')
    || (host.includes(':') && (host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('::ffff:')))
  ) {
    throw new Error('Host interno bloqueado');
  }
  return trimmed;
}

function isPrivateResolvedIp(ip: string): boolean {
  const clean = ip.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (clean.startsWith('::ffff:')) {
    return isPrivateResolvedIp(clean.slice('::ffff:'.length));
  }
  if (net.isIPv4(clean)) {
    const parts = clean.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts as [number, number, number, number];
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(clean)) {
    if (clean === '::' || clean === '::1') return true;
    if (clean.startsWith('fe8') || clean.startsWith('fe9') || clean.startsWith('fea') || clean.startsWith('feb')) return true;
    if (clean.startsWith('fc') || clean.startsWith('fd')) return true;
    if (clean.startsWith('ff')) return true;
    return false;
  }
  return true;
}

/**
 * Security (HIGH-U1): Async DNS check complementing `assertSafeRemoteUrl`.
 * Resolves all A/AAAA records and rejects if ANY record points to loopback,
 * RFC1918, link-local, CGNAT, or ULA (unless the origin is explicitly allowlisted).
 */
export async function assertSafeRemoteUrlAsync(
  raw: string,
  allowedOrigins?: string | Set<string> | null,
): Promise<string> {
  const safe = assertSafeRemoteUrl(raw, allowedOrigins);
  const parsed = new URL(safe);
  const originAllowed =
    typeof allowedOrigins === 'string'
      ? parsed.origin === allowedOrigins
      : allowedOrigins instanceof Set
        ? allowedOrigins.has(parsed.origin)
        : false;
  if (originAllowed) return safe;

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (net.isIP(host)) {
    if (isPrivateResolvedIp(host)) throw new Error('Host interno bloqueado');
    return safe;
  }

  let resolved: Array<{ address: string }>;
  try {
    const rawLookup = await dns.promises.lookup(host, { all: true }) as
      | Array<{ address: string }>
      | { address: string };
    resolved = Array.isArray(rawLookup) ? rawLookup : [rawLookup];
  } catch {
    throw new Error('Falha ao resolver DNS do host remoto');
  }
  if (resolved.length === 0 || resolved.some((r) => isPrivateResolvedIp(r.address))) {
    throw new Error('Host interno bloqueado');
  }
  return safe;
}

const ALLOWED_YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
]);

const PLAYLIST_EXT_RE = /\.(?:m3u8?|pls|mpd)(?:$|[?#])/i;

function assertAllowedYoutubeUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl);
  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_YOUTUBE_HOSTS.has(host)) {
    throw new Error('URL do YouTube fora dos domínios permitidos');
  }
  return parsed.toString();
}

/**
 * Pre-resolve up to 5 HTTP 3xx redirects while re-checking `assertSafeRemoteUrlAsync`
 * on every hop so ffmpeg cannot follow a public URL's 302 into localhost/LAN/metadata
 * (HIGH-U1). Also blocks playlist manifests (.m3u8/.mpd/.pls) from untrusted hosts.
 */
async function resolveSafeHttpRedirects(
  rawUrl: string,
  allowedOrigins?: Set<string> | null,
  signal?: AbortSignal,
): Promise<string> {
  let current = await assertSafeRemoteUrlAsync(rawUrl, allowedOrigins);
  if (allowedOrigins?.has(new URL(current).origin)) {
    return current;
  }
  if (PLAYLIST_EXT_RE.test(current)) {
    const parsed = new URL(current);
    if (!allowedOrigins?.has(parsed.origin)) {
      throw new Error('Playlists HLS/DASH externas não são permitidas para evitar SSRF');
    }
  }
  for (let hop = 0; hop < 5; hop++) {
    let res: Response;
    try {
      res = await fetch(current, {
        method: 'HEAD',
        redirect: 'manual',
        signal: signal ?? AbortSignal.timeout(5000),
      });
    } catch {
      return current;
    }
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) return current;
      const nextUrl = new URL(loc, current).toString();
      current = await assertSafeRemoteUrlAsync(nextUrl, allowedOrigins);
      if (PLAYLIST_EXT_RE.test(current)) {
        const parsed = new URL(current);
        if (!allowedOrigins?.has(parsed.origin)) {
          throw new Error('Redirecionamento para playlist HLS/DASH externa bloqueado');
        }
      }
      continue;
    }
    const ct = (res.headers.get('content-type') ?? '').toLowerCase();
    if (ct.includes('mpegurl') || ct.includes('dash+xml')) {
      const parsed = new URL(current);
      if (!allowedOrigins?.has(parsed.origin)) {
        throw new Error('Manifesto HLS/DASH externo bloqueado para evitar SSRF');
      }
    }
    return current;
  }
  throw new Error('Limite de redirecionamentos excedido ao resolver faixa');
}

export class TrackResolver {
  private readonly inflight = new Map<string, Promise<ResolvedAudio>>();

  constructor(
    private readonly cfg: UtilitiesConfig,
    private readonly cache: AudioCache,
    private readonly dlna?: DlnaRegistry,
    private readonly onYtdlpFailure?: () => Promise<string | null>,
  ) {}

  private buildAllowedOrigins(): Set<string> | null {
    const origins = new Set<string>();
    const navOrigin = configuredNavidromeOrigin(this.cfg.navidromeUrl);
    if (navOrigin) origins.add(navOrigin);
    if (this.dlna) {
      for (const origin of this.dlna.allowedOrigins()) {
        origins.add(origin);
      }
    }
    return origins.size > 0 ? origins : null;
  }

  async resolve(track: MusicTrack, signal?: AbortSignal, opts?: { trustedLocal?: boolean }): Promise<ResolvedAudio> {
    const rawUrl = track.url.trim();
    const trustedLocal = opts?.trustedLocal === true;
    const allowedOrigins = trustedLocal ? this.buildAllowedOrigins() : null;

    if (/^navidrome:\/\//i.test(rawUrl)) {
      if (!trustedLocal) {
        throw new Error('Faixas navidrome:// só podem ser enfileiradas localmente pelo operador do Utilidades');
      }
      const songId = parseNavidromeUri(rawUrl);
      if (!songId) {
        throw new Error('URI navidrome:// inválida');
      }
      const navOrigin = configuredNavidromeOrigin(this.cfg.navidromeUrl);
      const streamUrl = buildNavidromeStreamUrl(this.cfg, songId);
      return { input: assertSafeRemoteUrl(streamUrl, navOrigin) };
    }

    if (/^dlna:\/\//i.test(rawUrl)) {
      if (!trustedLocal) {
        throw new Error('Faixas dlna:// só podem ser enfileiradas localmente pelo operador do Utilidades');
      }
      if (!this.dlna) {
        throw new Error('DLNA não está habilitado neste resolver');
      }
      const parsed = parseDlnaUri(rawUrl);
      const server = parsed ? this.dlna.get(parsed.serverId) : undefined;
      const resolved = await this.dlna.resolveUri(rawUrl);
      const dlnaOrigins = new Set<string>(this.dlna.allowedOrigins());
      if (server?.origin) dlnaOrigins.add(server.origin);
      const input = assertSafeRemoteUrl(resolved.streamUrl, dlnaOrigins);
      return {
        input,
        meta: {
          title: resolved.title,
          artist: resolved.artist,
          durationSec: resolved.durationSec,
          thumbnailUrl: resolved.thumbnailUrl,
        },
      };
    }

    if (track.source !== 'youtube') {
      const resolvedPath = path.resolve(track.url);
      const cacheRoot = path.resolve(this.cache.dir);
      if (resolvedPath.startsWith(`${cacheRoot}${path.sep}`)) {
        if (!trustedLocal) {
          throw new Error('Arquivos locais em cache não podem ser solicitados remotamente');
        }
        return { input: resolvedPath };
      }
      return { input: await resolveSafeHttpRedirects(track.url, allowedOrigins, signal) };
    }

    let targetInput: string;
    if (rawUrl.startsWith('ytsearch1:')) {
      const query = rawUrl.slice('ytsearch1:'.length).trim();
      if (!query || rawUrl.length > 200 || hasControlChars(rawUrl)) {
        throw new Error('Consulta de busca do YouTube inválida');
      }
      targetInput = rawUrl;
    } else {
      const safeYoutube = assertAllowedYoutubeUrl(rawUrl);
      targetInput = await assertSafeRemoteUrlAsync(safeYoutube);
    }

    const key = cacheKey(targetInput);
    let p = this.inflight.get(key);
    if (!p) {
      p = this.download(targetInput, key, signal).finally(() => this.inflight.delete(key));
      this.inflight.set(key, p);
    }
    return p;
  }

  /** Pré-baixa em segundo plano (ex.: próxima da fila). Erros são ignorados. */
  prefetch(track: MusicTrack, opts?: { trustedLocal?: boolean }): void {
    void this.resolve(track, undefined, opts).catch(() => undefined);
  }

  private async download(url: string, key: string, signal?: AbortSignal): Promise<ResolvedAudio> {
    const metaPath = path.join(this.cache.dir, `${key}.meta.json`);
    const cached = await this.cache.find(key);
    if (cached) {
      const meta = await fs.readFile(metaPath, 'utf8').then((s) => JSON.parse(s) as ResolvedAudio['meta']).catch(() => undefined);
      return { input: cached, meta };
    }

    const args = [
      '--no-playlist',
      '--no-progress',
      '--no-warnings',
      '--js-runtimes', `node:${process.execPath}`,
      '--ffmpeg-location', this.cfg.ffmpegPath,
      '-f', 'bestaudio/best',
      '-o', `${this.cache.dir}/${key}.%(ext)s`,
      '--no-simulate',
      '-J',
      '--',
      url,
    ];
    let json: string;
    try {
      json = await run(this.cfg.ytdlpPath, args, signal);
    } catch (firstErr) {
      if (signal?.aborted || !this.onYtdlpFailure) throw firstErr;
      const updatedPath = await this.onYtdlpFailure().catch(() => null);
      if (!updatedPath) throw firstErr;
      this.cfg.ytdlpPath = updatedPath;
      json = await run(this.cfg.ytdlpPath, args, signal);
    }
    const file = await this.cache.find(key);
    if (!file) throw new Error('yt-dlp não gerou arquivo de áudio');
    const meta = parseYtdlpMeta(json);
    if (meta) await fs.writeFile(metaPath, JSON.stringify(meta)).catch(() => undefined);
    void this.cache.prune();
    return { input: file, meta };
  }
}
