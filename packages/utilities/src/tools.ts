import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { appDataDir, binDir } from './paths.js';

export interface ToolPaths {
  ytdlpPath: string;
  ffmpegPath: string;
  ytdlpVersion?: string | null;
}

export interface YtdlpUpdateResult {
  updated: boolean;
  previousVersion: string | null;
  currentVersion: string | null;
  ytdlpPath: string;
}

const isWin = process.platform === 'win32';
const exe = (n: string) => (isWin ? `${n}.exe` : n);
const YTDLP_RELEASES_LATEST_API = 'https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest';
const YTDLP_CHECK_TIMEOUT_MS = 15_000;
const YTDLP_UPDATE_COOLDOWN_MS = 10 * 60 * 1000;

let inFlightYtdlpUpdate: Promise<YtdlpUpdateResult> | null = null;
let lastYtdlpCheckAt = 0;

export function ytdlpAssetName(platform = process.platform, arch = process.arch): string {
  if (platform === 'win32') return 'yt-dlp.exe';
  if (platform === 'linux') return arch === 'arm64' ? 'yt-dlp_linux_aarch64' : 'yt-dlp_linux';
  if (platform === 'darwin') return 'yt-dlp_macos';
  throw new Error(`Plataforma não suportada: ${platform}`);
}

export function ffmpegAsset(platform = process.platform, arch = process.arch): string {
  const base = 'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-';
  if (platform === 'win32') return `${base}${arch === 'arm64' ? 'winarm64' : 'win64'}-gpl.zip`;
  if (platform === 'linux') return `${base}${arch === 'arm64' ? 'linuxarm64' : 'linux64'}-gpl.tar.xz`;
  throw new Error(`Baixe o ffmpeg manualmente (plataforma ${platform})`);
}

function works(cmd: string, args: string[]): Promise<boolean> {
  return new Promise((resolve) => {
    const c = spawn(cmd, args, { stdio: 'ignore', windowsHide: true });
    c.on('error', () => resolve(false));
    c.on('close', (code) => resolve(code === 0));
  });
}

export function getCommandStdout(cmd: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    const c = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    let out = '';
    c.stdout.on('data', (d: Buffer) => {
      out += d.toString('utf8');
    });
    c.on('error', () => resolve(null));
    c.on('close', (code) => resolve(code === 0 ? out.trim() || null : null));
  });
}

export async function getYtdlpVersion(ytdlpPath: string): Promise<string | null> {
  const raw = await getCommandStdout(ytdlpPath, ['--version']);
  return raw ? raw.split(/\r?\n/)[0]?.trim() || null : null;
}

async function download(url: string, dest: string): Promise<void> {
  const res = await fetch(url, {
    redirect: 'follow',
    headers: { 'User-Agent': 'Balacopapo-Utilidades/1.3.0' },
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok || !res.body) throw new Error(`Download falhou (${res.status}): ${url}`);
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await pipeline(Readable.fromWeb(res.body as never), createWriteStream(dest));
}

function run(cmd: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const c = spawn(cmd, args, { stdio: 'ignore', windowsHide: true });
    c.on('error', reject);
    c.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} saiu com código ${code}`))));
  });
}

async function findFile(dir: string, name: string): Promise<string | null> {
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      const hit = await findFile(full, name);
      if (hit) return hit;
    } else if (e.name === name) return full;
  }
  return null;
}

async function fetchLatestYtdlpTag(): Promise<string | null> {
  try {
    const res = await fetch(YTDLP_RELEASES_LATEST_API, {
      headers: {
        'User-Agent': 'Balacopapo-Utilidades/1.3.0',
        Accept: 'application/vnd.github+json',
      },
      signal: AbortSignal.timeout(YTDLP_CHECK_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { tag_name?: unknown };
    return typeof data.tag_name === 'string' && data.tag_name.trim() ? data.tag_name.trim() : null;
  } catch {
    return null;
  }
}

async function downloadManagedYtdlp(managedPath: string): Promise<string | null> {
  const tmpPath = `${managedPath}.download-${process.pid}`;
  try {
    await download(
      `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${ytdlpAssetName()}`,
      tmpPath,
    );
    if (!isWin) await fs.chmod(tmpPath, 0o755);
    const ver = await getYtdlpVersion(tmpPath);
    if (!ver) {
      throw new Error('Binário yt-dlp baixado não respondeu a --version');
    }
    const oldPath = `${managedPath}.old`;
    await fs.rm(oldPath, { force: true }).catch(() => undefined);
    try {
      await fs.rename(managedPath, oldPath);
    } catch {
      /* arquivo antigo ainda não existe */
    }
    await fs.rename(tmpPath, managedPath);
    await fs.rm(oldPath, { force: true }).catch(() => undefined);
    return ver;
  } catch (err) {
    await fs.rm(tmpPath, { force: true }).catch(() => undefined);
    throw err;
  }
}

/**
 * Atualiza a cópia gerenciada do `yt-dlp` em `binDir(home)` comparando a versão instalada
 * com a release mais recente do repositório oficial `yt-dlp/yt-dlp`.
 */
export function updateYtdlp(
  home = appDataDir(),
  log: (msg: string) => void = console.log,
  opts?: { force?: boolean; respectCooldown?: boolean },
): Promise<YtdlpUpdateResult> {
  const managedPath = path.join(binDir(home), exe('yt-dlp'));
  if (inFlightYtdlpUpdate) return inFlightYtdlpUpdate;

  const task = (async (): Promise<YtdlpUpdateResult> => {
    const previousVersion = await getYtdlpVersion(managedPath);
    const now = Date.now();
    if (
      opts?.respectCooldown &&
      !opts?.force &&
      previousVersion &&
      now - lastYtdlpCheckAt < YTDLP_UPDATE_COOLDOWN_MS
    ) {
      return {
        updated: false,
        previousVersion,
        currentVersion: previousVersion,
        ytdlpPath: managedPath,
      };
    }
    lastYtdlpCheckAt = now;

    const latestTag = await fetchLatestYtdlpTag();
    if (latestTag && previousVersion && latestTag === previousVersion && !opts?.force) {
      return {
        updated: false,
        previousVersion,
        currentVersion: previousVersion,
        ytdlpPath: managedPath,
      };
    }

    if (latestTag || !previousVersion || opts?.force) {
      try {
        log(
          previousVersion
            ? `Atualizando yt-dlp (${previousVersion} → ${latestTag ?? 'mais recente'})...`
            : 'Baixando yt-dlp mais recente...',
        );
        const nextVersion = await downloadManagedYtdlp(managedPath);
        if (nextVersion) {
          const changed = nextVersion !== previousVersion;
          log(
            changed
              ? `yt-dlp atualizado com sucesso: ${previousVersion ?? 'novo'} → ${nextVersion}`
              : `yt-dlp já está na versão mais recente (${nextVersion})`,
          );
          return {
            updated: changed,
            previousVersion,
            currentVersion: nextVersion,
            ytdlpPath: managedPath,
          };
        }
      } catch (err) {
        log(`Falha ao baixar yt-dlp diretamente (${(err as Error).message}); tentando yt-dlp -U...`);
      }
    }

    if (previousVersion) {
      await run(managedPath, ['-U']).catch(() => undefined);
      const afterSelfUpdate = await getYtdlpVersion(managedPath);
      const changed = Boolean(afterSelfUpdate && afterSelfUpdate !== previousVersion);
      if (changed) {
        log(`yt-dlp atualizado via -U: ${previousVersion} → ${afterSelfUpdate}`);
      }
      return {
        updated: changed,
        previousVersion,
        currentVersion: afterSelfUpdate ?? previousVersion,
        ytdlpPath: managedPath,
      };
    }

    return {
      updated: false,
      previousVersion: null,
      currentVersion: null,
      ytdlpPath: managedPath,
    };
  })().finally(() => {
    inFlightYtdlpUpdate = null;
  });

  inFlightYtdlpUpdate = task;
  return task;
}

/**
 * Garante yt-dlp (sempre priorizando cópia própria auto-atualizável em `binDir(home)`)
 * e ffmpeg (PATH ou cópia própria na pasta de dados do app).
 */
export async function ensureTools(
  home = appDataDir(),
  log: (msg: string) => void = console.log,
): Promise<ToolPaths> {
  const dir = binDir(home);
  const managedYtdlp = path.join(dir, exe('yt-dlp'));

  let ytdlpPath = managedYtdlp;
  let ytdlpVersion = await getYtdlpVersion(managedYtdlp);
  if (!ytdlpVersion) {
    try {
      const res = await updateYtdlp(home, log, { force: true });
      ytdlpVersion = res.currentVersion;
    } catch {
      /* tenta fallback para PATH caso offline */
    }
    if (!ytdlpVersion) {
      const systemVer = await getYtdlpVersion('yt-dlp');
      if (systemVer) {
        ytdlpPath = 'yt-dlp';
        ytdlpVersion = systemVer;
        log(`Usando yt-dlp do sistema (${systemVer}) — sem conexão para baixar cópia gerenciada.`);
      } else {
        throw new Error('Não foi possível baixar ou localizar o yt-dlp');
      }
    }
  } else {
    // Atualiza a cópia gerenciada em segundo plano (YouTube muda com frequência).
    void updateYtdlp(home, log, { respectCooldown: true }).catch(() => undefined);
  }

  let ffmpegPath = 'ffmpeg';
  if (!(await works(ffmpegPath, ['-version']))) {
    ffmpegPath = path.join(dir, exe('ffmpeg'));
    if (!(await works(ffmpegPath, ['-version']))) {
      log('Baixando ffmpeg (pode levar um tempo)...');
      const url = ffmpegAsset();
      const archive = path.join(dir, path.basename(url));
      const tmp = path.join(dir, 'ffmpeg-extract');
      await download(url, archive);
      await fs.rm(tmp, { recursive: true, force: true });
      await fs.mkdir(tmp, { recursive: true });
      await run('tar', ['-xf', archive, '-C', tmp]);
      const found = await findFile(tmp, exe('ffmpeg'));
      if (!found) throw new Error('ffmpeg não encontrado no pacote baixado');
      await fs.copyFile(found, ffmpegPath);
      if (!isWin) await fs.chmod(ffmpegPath, 0o755);
      await fs.rm(tmp, { recursive: true, force: true });
      await fs.rm(archive, { force: true });
    }
  }

  return { ytdlpPath, ffmpegPath, ytdlpVersion };
}
