import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { MusicTrack } from '@backspace/shared';
import type { AudioCache } from './cache.js';
import type { UtilitiesConfig } from './config.js';

export interface ResolvedAudio {
  /** Caminho local (cache) ou URL direta para o ffmpeg. */
  input: string;
  /** Metadados descobertos (só yt-dlp). */
  meta?: Partial<Pick<MusicTrack, 'title' | 'artist' | 'durationSec' | 'thumbnailUrl'>>;
}

export function cacheKey(url: string): string {
  return crypto.createHash('sha1').update(url).digest('hex').slice(0, 16);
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
    const j = JSON.parse(json) as Record<string, unknown>;
    const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
    return {
      title: str(j.track) ?? str(j.title) ?? undefined,
      artist: str(j.artist) ?? str(j.uploader) ?? str(j.channel),
      durationSec: typeof j.duration === 'number' ? Math.round(j.duration) : null,
      thumbnailUrl: str(j.thumbnail),
    };
  } catch {
    return undefined;
  }
}

function assertSafeRemoteUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('-')) {
    throw new Error('URL inválida');
  }
  const parsed = new URL(trimmed);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Apenas URLs http(s) são permitidas');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost'
    || host === '0.0.0.0'
    || host === '::1'
    || host.startsWith('127.')
    || host.startsWith('10.')
    || host.startsWith('169.254.')
    || host.startsWith('192.168.')
    || /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    || host.endsWith('.local')
  ) {
    throw new Error('Host interno bloqueado');
  }
  return trimmed;
}

export class TrackResolver {
  private readonly inflight = new Map<string, Promise<ResolvedAudio>>();

  constructor(
    private readonly cfg: UtilitiesConfig,
    private readonly cache: AudioCache,
  ) {}

  resolve(track: MusicTrack, signal?: AbortSignal): Promise<ResolvedAudio> {
    if (track.source !== 'youtube') {
      const resolvedPath = path.resolve(track.url);
      const cacheRoot = path.resolve(this.cache.dir);
      if (resolvedPath.startsWith(`${cacheRoot}${path.sep}`)) {
        return Promise.resolve({ input: resolvedPath });
      }
      return Promise.resolve({ input: assertSafeRemoteUrl(track.url) });
    }

    const safeUrl = assertSafeRemoteUrl(track.url);
    const key = cacheKey(safeUrl);
    let p = this.inflight.get(key);
    if (!p) {
      p = this.download(safeUrl, key, signal).finally(() => this.inflight.delete(key));
      this.inflight.set(key, p);
    }
    return p;
  }

  /** Pré-baixa em segundo plano (ex.: próxima da fila). Erros são ignorados. */
  prefetch(track: MusicTrack): void {
    void this.resolve(track).catch(() => undefined);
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
    const json = await run(this.cfg.ytdlpPath, args, signal);
    const file = await this.cache.find(key);
    if (!file) throw new Error('yt-dlp não gerou arquivo de áudio');
    const meta = parseYtdlpMeta(json);
    if (meta) await fs.writeFile(metaPath, JSON.stringify(meta)).catch(() => undefined);
    void this.cache.prune();
    return { input: file, meta };
  }
}
