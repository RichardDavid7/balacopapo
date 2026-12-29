import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export type UpdateChannel = 'stable' | 'alpha';

export type UpdateCapability = 'auto' | 'installer' | 'manual';

export type UpdatePhase =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'downloading'
  | 'ready'
  | 'manual'
  | 'failed';

export interface BuildInfo {
  version: string;
  commit: string | null;
  channel: UpdateChannel;
  builtAt: string | null;
}

export interface UpdateSnapshot {
  phase: UpdatePhase;
  currentVersion: string;
  currentCommit: string | null;
  channel: UpdateChannel;
  capability: UpdateCapability;
  checkedAt: number | null;
  version: string | null;
  percent: number | null;
  releaseUrl: string | null;
  message: string | null;
  canAutoApply: boolean;
}

export interface GithubAsset {
  name: string;
  browser_download_url: string;
  size?: number;
  digest?: string | null;
}

export interface GithubRelease {
  tag_name: string;
  name?: string | null;
  draft?: boolean;
  prerelease?: boolean;
  html_url?: string | null;
  target_commitish?: string | null;
  assets: GithubAsset[];
}

export interface UpdateCandidate {
  release: GithubRelease;
  version: string;
  asset: GithubAsset | null;
  installerAsset?: GithubAsset | null;
  releaseUrl: string;
}

interface ReadyMetadata {
  mode?: 'in-place' | 'installer';
  version: string;
  extractedDir: string;
  exeName: string;
  exeSha256: string;
  archiveSha256: string;
  installerPath?: string;
  releaseUrl: string;
  stagedAt: number;
}

export const DEFAULT_RELEASES_API = 'https://api.github.com/repos/RichardDavid7/balacopapo/releases';
export const DEFAULT_RELEASES_PAGE = 'https://github.com/RichardDavid7/balacopapo/releases';
export const MAX_UPDATE_BYTES = 200 * 1024 * 1024; // 200 MB
export const UPDATE_RESTART_EXIT_CODE = 42;

const INITIAL_CHECK_DELAY_MS = 8_000;
const CHECK_INTERVAL_MS = 30 * 60 * 1000;
const API_TIMEOUT_MS = 20_000;
const DOWNLOAD_TIMEOUT_MS = 180_000;
const EXTRACT_TIMEOUT_MS = 90_000;
const MAX_CHECKSUM_BYTES = 256 * 1024;
const MAX_REDIRECTS = 5;
const HEX64_RE = /^[0-9a-f]{64}$/i;

/**
 * Interpreta versões semver (`1.3.0`, `v1.3.1`, `utilities-v1.4.0`, `utilities-v1.4.0-alpha.1`).
 * Tags de outros alvos (`desktop-v1.4.0`, `utilities-edge`) retornam `null`.
 */
export function parseSemver(raw: string): [number, number, number] | null {
  const cleaned = raw
    .trim()
    .replace(/^utilities-/i, '')
    .replace(/^v/i, '');
  if (!cleaned) return null;
  const core = cleaned.split('-')[0] ?? '';
  const parts = core.split('.');
  if (parts.length !== 3) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isSafeInteger(n) || n < 0) return null;
    nums.push(n);
  }
  return [nums[0]!, nums[1]!, nums[2]!];
}

export function isNewerSemver(current: string, candidate: string): boolean {
  const cur = parseSemver(current);
  const cand = parseSemver(candidate);
  if (!cur || !cand) return false;
  if (cand[0] !== cur[0]) return cand[0] > cur[0];
  if (cand[1] !== cur[1]) return cand[1] > cur[1];
  return cand[2] > cur[2];
}

/**
 * Permite estritamente HTTPS nos domínios oficiais de artefatos de release deste repositório.
 */
export function isTrustedGithubAssetUrl(raw: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.username !== '' || parsed.password !== '') return false;
  if (parsed.port !== '') return false;

  const host = parsed.hostname.toLowerCase();
  if (host === 'github.com') {
    const lowerPath = parsed.pathname.toLowerCase();
    const prefix = '/richarddavid7/balacopapo/releases/download/';
    if (!lowerPath.startsWith(prefix)) return false;
    if (lowerPath.length <= prefix.length) return false;
    if (lowerPath.includes('..') || lowerPath.includes('%2e%2e')) return false;
    return true;
  }

  return host === 'objects.githubusercontent.com' || host === 'release-assets.githubusercontent.com';
}

/**
 * Valida cabeçalho mágico de executável (PE `MZ` no Windows, `\x7fELF` no Linux) e tamanho mínimo.
 */
export function hasValidExecutableMagic(
  bytes: Uint8Array,
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (bytes.byteLength <= 64) return false;
  if (platform === 'win32') {
    return bytes[0] === 0x4d && bytes[1] === 0x5a;
  }
  if (platform === 'linux') {
    return bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46;
  }
  return true;
}

/**
 * Extrai o digest SHA-256 (hex minúsculo de 64 chars) para `assetName` a partir de
 * `SHA256SUMS-utilities.txt`, formato BSD (`SHA256 (file) = hash`) ou sidecar `.sha256`.
 */
export function parseSha256Sums(text: string, assetName: string): string | null {
  const target = assetName.trim();
  if (!target) return null;
  const targetLower = target.toLowerCase();
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));

  let hasNamedEntries = false;
  let bareHash: string | null = null;
  let bareCount = 0;

  for (const line of lines) {
    // Formato BSD: SHA256 (arquivo.zip) = <64hex>
    const bsd = /^SHA256\s*\((.+)\)\s*=\s*([0-9a-f]{64})$/i.exec(line);
    if (bsd) {
      hasNamedEntries = true;
      const rawName = (bsd[1] ?? '').trim().replace(/\\/g, '/');
      const base = path.posix.basename(rawName);
      if (rawName === target || base === target || base.toLowerCase() === targetLower) {
        return (bsd[2] ?? '').toLowerCase();
      }
      continue;
    }

    if (HEX64_RE.test(line)) {
      bareHash = line.toLowerCase();
      bareCount += 1;
      continue;
    }

    const gnu = /^([0-9a-f]{64})\s+\*?(.+)$/i.exec(line);
    if (gnu) {
      hasNamedEntries = true;
      const hash = (gnu[1] ?? '').toLowerCase();
      const rawName = (gnu[2] ?? '').trim().replace(/^\.\//, '').replace(/\\/g, '/');
      const base = path.posix.basename(rawName);
      if (rawName === target || base === target || base.toLowerCase() === targetLower) {
        return hash;
      }
    }
  }

  if (!hasNamedEntries && bareCount === 1 && bareHash) {
    return bareHash;
  }
  return null;
}

function expectedAssetName(platform: NodeJS.Platform): string | null {
  if (platform === 'win32') return 'balacopapo-utilidades-windows-x64.zip';
  if (platform === 'linux') return 'balacopapo-utilidades-linux-x64.tar.gz';
  return null;
}

function expectedInstallerAssetName(platform: NodeJS.Platform): string | null {
  if (platform === 'win32') return 'Balacopapo-Utilidades-Setup-windows-x64.exe';
  return null;
}

function expectedExecutableName(platform: NodeJS.Platform): string {
  return platform === 'win32' ? 'Balacopapo-Utilidades.exe' : 'balacopapo-utilidades';
}

function findPlatformAsset(assets: GithubAsset[], platform: NodeJS.Platform): GithubAsset | null {
  const expected = expectedAssetName(platform);
  if (!expected) return null;
  const expectedLower = expected.toLowerCase();
  return assets.find((a) => a.name.toLowerCase() === expectedLower) ?? null;
}

function findInstallerAsset(assets: GithubAsset[], platform: NodeJS.Platform): GithubAsset | null {
  const expected = expectedInstallerAssetName(platform);
  if (!expected) return null;
  const expectedLower = expected.toLowerCase();
  return assets.find((a) => a.name.toLowerCase() === expectedLower) ?? null;
}

function isPrereleaseTag(rel: GithubRelease): boolean {
  const tagLower = rel.tag_name.toLowerCase();
  return (
    Boolean(rel.prerelease) ||
    tagLower === 'utilities-edge' ||
    tagLower.includes('-alpha') ||
    tagLower.includes('-beta') ||
    tagLower.includes('-rc')
  );
}

function isUtilitiesRelease(rel: GithubRelease): boolean {
  const tagLower = rel.tag_name.toLowerCase();
  if (tagLower.startsWith('utilities-')) return true;
  return rel.assets.some((a) => {
    const n = a.name.toLowerCase();
    return n.startsWith('balacopapo-utilidades-');
  });
}

/**
 * Seleciona a melhor atualização candidata para o Balacopapo Utilidades respeitando
 * o canal (`stable` vs `alpha`), comparação semver e matching de SHA para `utilities-edge`.
 */
export function selectUpdateCandidate(
  releases: GithubRelease[],
  currentVersion: string,
  currentCommit: string | null,
  channel: UpdateChannel,
  platform: NodeJS.Platform = process.platform,
): UpdateCandidate | null {
  const trimmedCommit = currentCommit?.trim().toLowerCase() ?? '';
  let bestSemver: { candidate: UpdateCandidate; index: number } | null = null;
  let edgeCandidate: { candidate: UpdateCandidate; index: number } | null = null;

  for (let i = 0; i < releases.length; i += 1) {
    const rel = releases[i];
    if (!rel || rel.draft) continue;
    if (!isUtilitiesRelease(rel)) continue;

    const isPre = isPrereleaseTag(rel);
    if (isPre && channel !== 'alpha') continue;

    const tagLower = rel.tag_name.toLowerCase();
    const releaseUrl = rel.html_url?.trim() || DEFAULT_RELEASES_PAGE;
    const asset = findPlatformAsset(rel.assets ?? [], platform);
    const installerAsset = findInstallerAsset(rel.assets ?? [], platform);

    if (isNewerSemver(currentVersion, rel.tag_name)) {
      const cand: UpdateCandidate = {
        release: rel,
        version: rel.tag_name,
        asset,
        installerAsset,
        releaseUrl,
      };
      if (!bestSemver || isNewerSemver(bestSemver.candidate.version, rel.tag_name)) {
        bestSemver = { candidate: cand, index: i };
      }
      continue;
    }

    if (tagLower === 'utilities-edge' && channel === 'alpha' && trimmedCommit.length > 0) {
      const nameMatches = (rel.name ?? '').toLowerCase().includes(trimmedCommit);
      const commitishMatches = (rel.target_commitish ?? '').toLowerCase().startsWith(trimmedCommit);
      if (!nameMatches && !commitishMatches && !edgeCandidate) {
        edgeCandidate = {
          candidate: {
            release: rel,
            version: (rel.name ?? '').trim() || rel.tag_name,
            asset,
            installerAsset,
            releaseUrl,
          },
          index: i,
        };
      }
    }
  }

  if (bestSemver && edgeCandidate) {
    return edgeCandidate.index < bestSemver.index ? edgeCandidate.candidate : bestSemver.candidate;
  }
  return bestSemver?.candidate ?? edgeCandidate?.candidate ?? null;
}

/**
 * Lê `build-info.json` ao lado dos arquivos compilados (`dist/`), com fallback para
 * `../package.json` (`1.3.0`) + `process.env.BALACOPAPO_BUILD_SHA`.
 */
export function readBuildInfo(distDir?: string): BuildInfo {
  const baseDir = distDir ?? path.dirname(fileURLToPath(import.meta.url));
  const envCommit = process.env.BALACOPAPO_BUILD_SHA?.trim() || null;

  let pkgVersion = '1.3.0';
  try {
    const pkgPath = path.resolve(baseDir, '..', 'package.json');
    const pkg = JSON.parse(fsSync.readFileSync(pkgPath, 'utf8')) as { version?: unknown };
    if (typeof pkg.version === 'string' && pkg.version.trim()) {
      pkgVersion = pkg.version.trim();
    }
  } catch {
    /* fallback 1.3.0 */
  }

  try {
    const buildInfoPath = path.join(baseDir, 'build-info.json');
    const raw = JSON.parse(fsSync.readFileSync(buildInfoPath, 'utf8')) as {
      version?: unknown;
      commit?: unknown;
      channel?: unknown;
      builtAt?: unknown;
      tag?: unknown;
    };
    const version =
      typeof raw.version === 'string' && raw.version.trim() ? raw.version.trim() : pkgVersion;
    const commit =
      typeof raw.commit === 'string' && raw.commit.trim() ? raw.commit.trim() : envCommit;
    const builtAt =
      typeof raw.builtAt === 'string' && raw.builtAt.trim() ? raw.builtAt.trim() : null;
    const tagLower = typeof raw.tag === 'string' ? raw.tag.toLowerCase() : '';
    const channel: UpdateChannel =
      raw.channel === 'alpha'
        ? 'alpha'
        : raw.channel === 'stable'
          ? 'stable'
          : tagLower.includes('edge') || /-(alpha|beta|rc)/i.test(version)
            ? 'alpha'
            : 'stable';

    return { version, commit, channel, builtAt };
  } catch {
    const channel: UpdateChannel = /-(alpha|beta|rc)/i.test(pkgVersion) ? 'alpha' : 'stable';
    return {
      version: pkgVersion,
      commit: envCommit,
      channel,
      builtAt: null,
    };
  }
}

async function fetchTrustedAsset(
  initialUrl: string,
  userAgent: string,
  timeoutMs: number,
): Promise<Response> {
  let currentUrl = initialUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (!isTrustedGithubAssetUrl(currentUrl)) {
      throw new Error('URL de download fora da lista confiável do GitHub.');
    }
    const res = await fetch(currentUrl, {
      redirect: 'manual',
      headers: { 'User-Agent': userAgent },
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) {
        throw new Error(`Redirecionamento inválido (${res.status}) ao baixar atualização.`);
      }
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }

    if (res.url && !isTrustedGithubAssetUrl(res.url)) {
      throw new Error('Destino final do download fora da lista confiável do GitHub.');
    }
    return res;
  }
  throw new Error('Excesso de redirecionamentos ao baixar atualização.');
}

async function resolveExpectedSha256(
  asset: GithubAsset,
  allAssets: GithubAsset[],
  userAgent: string,
): Promise<string | null> {
  if (typeof asset.digest === 'string') {
    const hex = asset.digest.trim().replace(/^sha256:/i, '').toLowerCase();
    if (HEX64_RE.test(hex)) return hex;
  }

  const sidecarName = `${asset.name}.sha256`.toLowerCase();
  const candidates = allAssets.filter((a) => {
    const lower = a.name.toLowerCase();
    return (
      lower === sidecarName ||
      lower === 'sha256sums-utilities.txt' ||
      lower === 'sha256sums.txt' ||
      lower === 'sha256sums'
    );
  });

  // Prioriza sidecar específico e SHA256SUMS-utilities.txt
  candidates.sort((a, b) => {
    const rank = (name: string) => {
      const lower = name.toLowerCase();
      if (lower === sidecarName) return 0;
      if (lower === 'sha256sums-utilities.txt') return 1;
      if (lower === 'sha256sums.txt') return 2;
      return 3;
    };
    return rank(a.name) - rank(b.name);
  });

  for (const checksumAsset of candidates) {
    if (!isTrustedGithubAssetUrl(checksumAsset.browser_download_url)) continue;
    try {
      const res = await fetchTrustedAsset(
        checksumAsset.browser_download_url,
        userAgent,
        API_TIMEOUT_MS,
      );
      if (!res.ok) continue;
      const text = await res.text();
      if (Buffer.byteLength(text, 'utf8') > MAX_CHECKSUM_BYTES) continue;
      const hash = parseSha256Sums(text, asset.name);
      if (hash) return hash;
    } catch {
      /* tenta próximo arquivo de checksum */
    }
  }

  return null;
}

function runExtractorProcess(command: string, args: string[]): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: 'ignore',
      windowsHide: true,
    });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('Tempo esgotado ao extrair pacote de atualização.'));
    }, EXTRACT_TIMEOUT_MS);
    timer.unref();

    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`Falha ao extrair atualização (${command} saiu com código ${code ?? -1}).`));
    });
  });
}

async function extractArchive(archivePath: string, targetDir: string): Promise<void> {
  await fs.rm(targetDir, { recursive: true, force: true });
  await fs.mkdir(targetDir, { recursive: true });

  try {
    await runExtractorProcess('tar', ['-xf', archivePath, '-C', targetDir]);
  } catch (tarErr) {
    if (process.platform === 'win32' && archivePath.toLowerCase().endsWith('.zip')) {
      await fs.rm(targetDir, { recursive: true, force: true });
      await fs.mkdir(targetDir, { recursive: true });
      const psExe = path.join(
        process.env.SystemRoot || process.env.windir || 'C:\\Windows',
        'System32',
        'WindowsPowerShell',
        'v1.0',
        'powershell.exe',
      );
      await new Promise<void>((resolve, reject) => {
        const child = spawn(
          psExe,
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            'Expand-Archive -LiteralPath $env:BP_ARCHIVE -DestinationPath $env:BP_TARGET -Force',
          ],
          {
            stdio: 'ignore',
            windowsHide: true,
            env: { ...process.env, BP_ARCHIVE: archivePath, BP_TARGET: targetDir },
          },
        );
        child.on('error', reject);
        child.on('close', (code) =>
          code === 0 ? resolve() : reject(new Error(`Expand-Archive saiu com código ${code}`)),
        );
      });
      return;
    }
    throw tarErr;
  }
}

async function locateExtractedRoot(
  extractedBaseDir: string,
  exeName: string,
): Promise<string | null> {
  const realBase = await fs.realpath(extractedBaseDir);
  const candidates: string[] = [extractedBaseDir];

  try {
    const entries = await fs.readdir(extractedBaseDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory()) {
        candidates.push(path.join(extractedBaseDir, entry.name));
      }
    }
  } catch {
    return null;
  }

  for (const dir of candidates) {
    const exePath = path.join(dir, exeName);
    const appEntry = path.join(dir, 'app', 'dist', 'index.js');
    if (!fsSync.existsSync(exePath) || !fsSync.existsSync(appEntry)) continue;

    const realDir = await fs.realpath(dir);
    const realExe = await fs.realpath(exePath);
    const realEntry = await fs.realpath(appEntry);
    const insideBase = (target: string) =>
      target === realBase || target.startsWith(`${realBase}${path.sep}`);
    if (insideBase(realDir) && insideBase(realExe) && insideBase(realEntry)) {
      return realDir;
    }
  }

  return null;
}

async function inspectExecutableFile(
  filePath: string,
  platform: NodeJS.Platform = process.platform,
): Promise<{ validMagic: boolean; sha256: string }> {
  const bytes = await fs.readFile(filePath);
  const validMagic = hasValidExecutableMagic(bytes, platform);
  const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
  return { validMagic, sha256 };
}

function isSafeSingleFileName(name: string): boolean {
  return (
    name.length > 0 &&
    name !== '.' &&
    name !== '..' &&
    !name.includes('/') &&
    !name.includes('\\') &&
    !name.includes('\0')
  );
}

function isDirectoryWritable(dirPath: string): boolean {
  if (!dirPath) return false;
  try {
    if (!fsSync.existsSync(dirPath) || !fsSync.statSync(dirPath).isDirectory()) return false;
    const probe = path.join(dirPath, `.bp-write-probe-${process.pid}-${Date.now()}`);
    fsSync.writeFileSync(probe, 'ok', 'utf8');
    fsSync.rmSync(probe, { force: true });
    return true;
  } catch {
    return false;
  }
}

export function detectUpdateCapability(platform: NodeJS.Platform = process.platform): {
  capability: UpdateCapability;
  installDir: string;
  writable: boolean;
} {
  const inTauri = process.env.BALACOPAPO_UTIL_TAURI === '1';
  const installDir = process.env.BALACOPAPO_UTIL_INSTALL_DIR?.trim() || '';
  if (!inTauri) {
    return { capability: 'manual', installDir, writable: false };
  }
  const writable = isDirectoryWritable(installDir);
  if (writable) {
    return { capability: 'auto', installDir, writable: true };
  }
  if (platform === 'win32') {
    return { capability: 'installer', installDir, writable: false };
  }
  return { capability: 'manual', installDir, writable: false };
}

export class AutoUpdater {
  private readonly home: string;
  private readonly log: (msg: string) => void;
  private readonly buildInfo: BuildInfo;
  private channel: UpdateChannel;
  private snapshot: UpdateSnapshot;
  private initialTimer: ReturnType<typeof setTimeout> | null = null;
  private intervalTimer: ReturnType<typeof setInterval> | null = null;
  private inFlightCheck: Promise<UpdateSnapshot> | null = null;

  constructor(home: string, initialChannel?: UpdateChannel, log?: (msg: string) => void) {
    this.home = home;
    this.log = log ?? (() => undefined);
    this.buildInfo = readBuildInfo();
    this.channel = initialChannel ?? this.buildInfo.channel;
    const cap = detectUpdateCapability();
    this.snapshot = {
      phase: 'idle',
      currentVersion: this.buildInfo.version,
      currentCommit: this.buildInfo.commit,
      channel: this.channel,
      capability: cap.capability,
      checkedAt: null,
      version: null,
      percent: null,
      releaseUrl: null,
      message: null,
      canAutoApply: cap.capability === 'auto' || cap.capability === 'installer',
    };
  }

  private updatesDir(): string {
    return path.join(this.home, 'updates');
  }

  private stagedDir(): string {
    return path.join(this.updatesDir(), 'staged');
  }

  private extractedBaseDir(): string {
    return path.join(this.updatesDir(), 'staged-extracted');
  }

  private readyFilePath(): string {
    return path.join(this.updatesDir(), 'ready.json');
  }

  getSnapshot(): UpdateSnapshot {
    const cap = detectUpdateCapability();
    return {
      ...this.snapshot,
      capability: cap.capability,
      canAutoApply: cap.capability === 'auto' || cap.capability === 'installer',
    };
  }

  setChannel(channel: UpdateChannel): void {
    const normalized: UpdateChannel = channel === 'alpha' ? 'alpha' : 'stable';
    const changed = this.channel !== normalized;
    this.channel = normalized;
    this.snapshot = { ...this.snapshot, channel: normalized };

    if (
      changed &&
      (this.snapshot.phase === 'idle' ||
        this.snapshot.phase === 'up-to-date' ||
        this.snapshot.phase === 'failed')
    ) {
      void this.checkNow().catch(() => undefined);
    }
  }

  startScheduler(): void {
    this.stopScheduler();
    this.initialTimer = setTimeout(() => {
      this.initialTimer = null;
      void this.checkNow().catch(() => undefined);
    }, INITIAL_CHECK_DELAY_MS);
    this.initialTimer.unref();

    this.intervalTimer = setInterval(() => {
      void this.checkNow().catch(() => undefined);
    }, CHECK_INTERVAL_MS);
    this.intervalTimer.unref();
  }

  stopScheduler(): void {
    if (this.initialTimer) {
      clearTimeout(this.initialTimer);
      this.initialTimer = null;
    }
    if (this.intervalTimer) {
      clearInterval(this.intervalTimer);
      this.intervalTimer = null;
    }
  }

  checkNow(): Promise<UpdateSnapshot> {
    if (this.inFlightCheck) return this.inFlightCheck;
    this.inFlightCheck = this.runCheck().finally(() => {
      this.inFlightCheck = null;
    });
    return this.inFlightCheck;
  }

  private setSnapshot(patch: Partial<UpdateSnapshot>): UpdateSnapshot {
    const cap = detectUpdateCapability();
    this.snapshot = {
      ...this.snapshot,
      ...patch,
      channel: this.channel,
      capability: cap.capability,
      canAutoApply: cap.capability === 'auto' || cap.capability === 'installer',
    };
    return this.getSnapshot();
  }

  private async writePendingApplyManifest(ready: ReadyMetadata): Promise<boolean> {
    const installDir = process.env.BALACOPAPO_UTIL_INSTALL_DIR?.trim() || '';
    if (!isDirectoryWritable(installDir) || ready.mode === 'installer') return false;
    try {
      const applyManifest = {
        extractedDir: ready.extractedDir,
        exeName: ready.exeName,
        exeSha256: ready.exeSha256,
        version: ready.version,
      };
      const applyFile = path.join(installDir, '.apply-update.json');
      await fs.writeFile(applyFile, JSON.stringify(applyManifest, null, 2), 'utf8');
      return true;
    } catch {
      return false;
    }
  }

  private async hasValidStagedReady(
    version: string,
    archiveSha256: string,
    mode: 'in-place' | 'installer' = 'in-place',
  ): Promise<ReadyMetadata | null> {
    try {
      const raw = JSON.parse(await fs.readFile(this.readyFilePath(), 'utf8')) as Partial<ReadyMetadata>;
      const rawMode = raw.mode === 'installer' ? 'installer' : 'in-place';
      if (
        rawMode !== mode ||
        raw.version !== version ||
        raw.archiveSha256 !== archiveSha256 ||
        typeof raw.exeName !== 'string' ||
        typeof raw.exeSha256 !== 'string' ||
        !isSafeSingleFileName(raw.exeName) ||
        !HEX64_RE.test(raw.exeSha256)
      ) {
        return null;
      }
      if (mode === 'installer') {
        if (typeof raw.installerPath !== 'string' || !fsSync.existsSync(raw.installerPath)) return null;
        const { validMagic, sha256 } = await inspectExecutableFile(raw.installerPath);
        if (!validMagic || sha256 !== raw.exeSha256.toLowerCase()) return null;
        return raw as ReadyMetadata;
      }
      if (typeof raw.extractedDir !== 'string') return null;
      const exePath = path.join(raw.extractedDir, raw.exeName);
      if (!fsSync.existsSync(exePath)) return null;
      const { validMagic, sha256 } = await inspectExecutableFile(exePath);
      if (!validMagic || sha256 !== raw.exeSha256.toLowerCase()) return null;
      return raw as ReadyMetadata;
    } catch {
      return null;
    }
  }

  private async runCheck(): Promise<UpdateSnapshot> {
    const userAgent = `Balacopapo-Utilidades/${this.buildInfo.version}`;
    this.setSnapshot({
      phase: 'checking',
      checkedAt: Date.now(),
      percent: null,
      message: null,
    });

    let releases: GithubRelease[];
    try {
      const res = await fetch(DEFAULT_RELEASES_API, {
        headers: {
          'User-Agent': userAgent,
          Accept: 'application/vnd.github+json',
        },
        signal: AbortSignal.timeout(API_TIMEOUT_MS),
      });
      if (!res.ok) {
        return this.setSnapshot({
          phase: 'failed',
          message: `GitHub HTTP ${res.status}`,
        });
      }
      const data: unknown = await res.json();
      if (!Array.isArray(data)) {
        return this.setSnapshot({
          phase: 'failed',
          message: 'Resposta inválida da API de releases do GitHub.',
        });
      }
      releases = data as GithubRelease[];
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      return this.setSnapshot({
        phase: 'failed',
        message: `Sem acesso ao GitHub: ${detail}`,
      });
    }

    const candidate = selectUpdateCandidate(
      releases,
      this.buildInfo.version,
      this.buildInfo.commit,
      this.channel,
    );

    if (!candidate) {
      return this.setSnapshot({
        phase: 'up-to-date',
        version: null,
        percent: null,
        releaseUrl: null,
        message: null,
      });
    }

    const cap = detectUpdateCapability();
    const useInstallerMode = cap.capability === 'installer' && Boolean(candidate.installerAsset);
    const chosenAsset = useInstallerMode ? candidate.installerAsset! : candidate.asset;

    if (!chosenAsset) {
      return this.setSnapshot({
        phase: 'manual',
        version: candidate.version,
        percent: null,
        releaseUrl: candidate.releaseUrl,
        message: 'Atualização disponível para download manual.',
      });
    }

    if (!isTrustedGithubAssetUrl(chosenAsset.browser_download_url)) {
      return this.setSnapshot({
        phase: 'manual',
        version: candidate.version,
        percent: null,
        releaseUrl: candidate.releaseUrl,
        message: 'URL do artefato fora dos domínios confiáveis do GitHub.',
      });
    }

    const expectedSha256 = await resolveExpectedSha256(
      chosenAsset,
      candidate.release.assets ?? [],
      userAgent,
    );
    if (!expectedSha256) {
      return this.setSnapshot({
        phase: 'manual',
        version: candidate.version,
        percent: null,
        releaseUrl: candidate.releaseUrl,
        message: 'Digest SHA-256 ausente nesta release; baixe manualmente.',
      });
    }

    const stageMode: 'in-place' | 'installer' = useInstallerMode ? 'installer' : 'in-place';
    const alreadyReady = await this.hasValidStagedReady(candidate.version, expectedSha256, stageMode);
    if (alreadyReady) {
      if (stageMode === 'in-place') {
        await this.writePendingApplyManifest(alreadyReady);
      }
      return this.setSnapshot({
        phase: 'ready',
        version: candidate.version,
        percent: 100,
        releaseUrl: candidate.releaseUrl,
        message: null,
      });
    }

    if (!isSafeSingleFileName(chosenAsset.name)) {
      return this.setSnapshot({
        phase: 'manual',
        version: candidate.version,
        percent: null,
        releaseUrl: candidate.releaseUrl,
        message: 'Nome de arquivo da release inválido.',
      });
    }

    this.log(`Baixando atualização ${candidate.version}...`);
    this.setSnapshot({
      phase: 'downloading',
      version: candidate.version,
      percent: 0,
      releaseUrl: candidate.releaseUrl,
      message: null,
    });

    const archivePath = path.join(this.stagedDir(), chosenAsset.name);
    try {
      await fs.mkdir(this.stagedDir(), { recursive: true });
      const actualSha = await this.downloadAndHash(
        chosenAsset.browser_download_url,
        archivePath,
        userAgent,
      );

      if (actualSha !== expectedSha256) {
        await fs.rm(archivePath, { force: true });
        return this.setSnapshot({
          phase: 'failed',
          version: candidate.version,
          percent: null,
          releaseUrl: candidate.releaseUrl,
          message: 'Verificação SHA-256 do pacote baixado falhou.',
        });
      }

      if (stageMode === 'installer') {
        const { validMagic, sha256: installerSha } = await inspectExecutableFile(archivePath);
        if (!validMagic || installerSha !== expectedSha256) {
          await fs.rm(archivePath, { force: true });
          return this.setSnapshot({
            phase: 'failed',
            version: candidate.version,
            percent: null,
            releaseUrl: candidate.releaseUrl,
            message: 'Instalador baixado inválido ou corrompido.',
          });
        }

        const ready: ReadyMetadata = {
          mode: 'installer',
          version: candidate.version,
          extractedDir: this.stagedDir(),
          exeName: chosenAsset.name,
          exeSha256: installerSha,
          archiveSha256: expectedSha256,
          installerPath: archivePath,
          releaseUrl: candidate.releaseUrl,
          stagedAt: Date.now(),
        };
        await fs.mkdir(this.updatesDir(), { recursive: true });
        await fs.writeFile(this.readyFilePath(), JSON.stringify(ready, null, 2), 'utf8');

        this.log(`Instalador ${candidate.version} verificado e pronto para atualizar.`);
        return this.setSnapshot({
          phase: 'ready',
          version: candidate.version,
          percent: 100,
          releaseUrl: candidate.releaseUrl,
          message: null,
        });
      }

      await extractArchive(archivePath, this.extractedBaseDir());
      await fs.rm(archivePath, { force: true });

      const exeName = expectedExecutableName(process.platform);
      const extractedDir = await locateExtractedRoot(this.extractedBaseDir(), exeName);
      if (!extractedDir) {
        await fs.rm(this.extractedBaseDir(), { recursive: true, force: true });
        return this.setSnapshot({
          phase: 'failed',
          version: candidate.version,
          percent: null,
          releaseUrl: candidate.releaseUrl,
          message: 'Pacote de atualização incompleto (executável ou app/dist/index.js ausente).',
        });
      }

      const exePath = path.join(extractedDir, exeName);
      const { validMagic, sha256: exeSha256 } = await inspectExecutableFile(exePath);
      if (!validMagic) {
        await fs.rm(this.extractedBaseDir(), { recursive: true, force: true });
        return this.setSnapshot({
          phase: 'failed',
          version: candidate.version,
          percent: null,
          releaseUrl: candidate.releaseUrl,
          message: 'Cabeçalho executável inválido no pacote baixado.',
        });
      }

      const ready: ReadyMetadata = {
        mode: 'in-place',
        version: candidate.version,
        extractedDir,
        exeName,
        exeSha256,
        archiveSha256: expectedSha256,
        releaseUrl: candidate.releaseUrl,
        stagedAt: Date.now(),
      };
      await fs.mkdir(this.updatesDir(), { recursive: true });
      await fs.writeFile(this.readyFilePath(), JSON.stringify(ready, null, 2), 'utf8');
      await this.writePendingApplyManifest(ready);

      this.log(`Atualização ${candidate.version} pronta para reiniciar e aplicar.`);
      return this.setSnapshot({
        phase: 'ready',
        version: candidate.version,
        percent: 100,
        releaseUrl: candidate.releaseUrl,
        message: null,
      });
    } catch (err) {
      await fs.rm(archivePath, { force: true }).catch(() => undefined);
      const detail = err instanceof Error ? err.message : String(err);
      return this.setSnapshot({
        phase: 'failed',
        version: candidate.version,
        percent: null,
        releaseUrl: candidate.releaseUrl,
        message: `Falha ao preparar atualização: ${detail}`,
      });
    }
  }

  private async downloadAndHash(
    url: string,
    destPath: string,
    userAgent: string,
  ): Promise<string> {
    const res = await fetchTrustedAsset(url, userAgent, DOWNLOAD_TIMEOUT_MS);
    if (!res.ok) {
      throw new Error(`Download retornou HTTP ${res.status}`);
    }

    const contentLengthHeader = res.headers.get('content-length');
    const totalBytes = contentLengthHeader ? Number(contentLengthHeader) : 0;
    if (Number.isFinite(totalBytes) && totalBytes > MAX_UPDATE_BYTES) {
      throw new Error('Pacote de atualização excede o limite de 200 MB.');
    }

    const hasher = crypto.createHash('sha256');
    const out = fsSync.createWriteStream(destPath);
    let received = 0;

    const writeChunk = (chunk: Uint8Array): Promise<void> =>
      new Promise((resolve, reject) => {
        if (out.write(chunk)) {
          resolve();
        } else {
          const onDrain = () => {
            out.off('error', onError);
            resolve();
          };
          const onError = (err: Error) => {
            out.off('drain', onDrain);
            reject(err);
          };
          out.once('drain', onDrain);
          out.once('error', onError);
        }
      });

    try {
      if (res.body) {
        const reader = res.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;
          received += value.byteLength;
          if (received > MAX_UPDATE_BYTES) {
            await reader.cancel().catch(() => undefined);
            throw new Error('Pacote de atualização excede o limite de 200 MB.');
          }
          hasher.update(value);
          await writeChunk(value);
          if (Number.isFinite(totalBytes) && totalBytes > 0) {
            const pct = Math.min(99, Math.floor((received * 100) / totalBytes));
            if (pct !== this.snapshot.percent) {
              this.snapshot = { ...this.snapshot, percent: pct };
            }
          }
        }
      } else {
        const buf = new Uint8Array(await res.arrayBuffer());
        if (buf.byteLength > MAX_UPDATE_BYTES) {
          throw new Error('Pacote de atualização excede o limite de 200 MB.');
        }
        hasher.update(buf);
        await writeChunk(buf);
      }

      await new Promise<void>((resolve, reject) => {
        out.end();
        out.once('finish', resolve);
        out.once('error', reject);
      });
    } catch (err) {
      out.destroy();
      await fs.rm(destPath, { force: true }).catch(() => undefined);
      throw err;
    }

    return hasher.digest('hex');
  }

  async requestApplyAndRestart(): Promise<{
    ok: boolean;
    restarting: boolean;
    manualRestart?: boolean;
  }> {
    let ready: ReadyMetadata;
    try {
      const parsed = JSON.parse(
        await fs.readFile(this.readyFilePath(), 'utf8'),
      ) as Partial<ReadyMetadata>;
      if (
        typeof parsed.extractedDir !== 'string' ||
        typeof parsed.exeName !== 'string' ||
        typeof parsed.exeSha256 !== 'string' ||
        typeof parsed.version !== 'string' ||
        !isSafeSingleFileName(parsed.exeName) ||
        !HEX64_RE.test(parsed.exeSha256)
      ) {
        throw new Error('Metadados de atualização inválidos.');
      }
      ready = parsed as ReadyMetadata;
    } catch (err) {
      if (err instanceof Error && err.message === 'Metadados de atualização inválidos.') {
        throw err;
      }
      throw new Error('Nenhuma atualização pronta para aplicar.');
    }

    if (ready.mode === 'installer') {
      if (typeof ready.installerPath !== 'string' || !fsSync.existsSync(ready.installerPath)) {
        await fs.rm(this.readyFilePath(), { force: true }).catch(() => undefined);
        throw new Error('Instalador preparado não encontrado.');
      }
      const realStagedDir = await fs.realpath(this.stagedDir());
      const realInstaller = await fs.realpath(ready.installerPath);
      if (!realInstaller.startsWith(`${realStagedDir}${path.sep}`)) {
        await fs.rm(this.readyFilePath(), { force: true }).catch(() => undefined);
        throw new Error('Instalador fora da área segura.');
      }
      const { validMagic, sha256 } = await inspectExecutableFile(realInstaller);
      if (!validMagic || sha256 !== ready.exeSha256.toLowerCase()) {
        await fs.rm(this.readyFilePath(), { force: true }).catch(() => undefined);
        throw new Error('Integridade SHA-256 do instalador preparado falhou.');
      }
      await fs.rm(this.readyFilePath(), { force: true }).catch(() => undefined);
      if (process.platform === 'win32') {
        this.log(`Iniciando instalador oficial ${ready.version} para atualizar...`);
        const child = spawn(realInstaller, ['/SILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/SP-', '/LAUNCH=1'], {
          stdio: 'ignore',
          detached: true,
        });
        child.unref();
        if (process.env.BALACOPAPO_UTIL_TAURI === '1') {
          setTimeout(() => {
            process.exit(0);
          }, 250);
          return { ok: true, restarting: true };
        }
      }
      return { ok: true, restarting: false, manualRestart: true };
    }

    const realExtractedBase = await fs.realpath(this.extractedBaseDir());
    const realExtractedDir = await fs.realpath(ready.extractedDir);
    if (
      realExtractedDir !== realExtractedBase &&
      !realExtractedDir.startsWith(`${realExtractedBase}${path.sep}`)
    ) {
      await fs.rm(this.readyFilePath(), { force: true }).catch(() => undefined);
      throw new Error('Diretório da atualização fora da área segura.');
    }

    const stagedExePath = path.join(realExtractedDir, ready.exeName);
    const { validMagic, sha256 } = await inspectExecutableFile(stagedExePath);
    if (!validMagic || sha256 !== ready.exeSha256.toLowerCase()) {
      await fs.rm(this.readyFilePath(), { force: true }).catch(() => undefined);
      throw new Error('Integridade SHA-256 do executável preparado falhou.');
    }

    const cap = detectUpdateCapability();
    const manifestWritten = await this.writePendingApplyManifest({
      ...ready,
      extractedDir: realExtractedDir,
      exeSha256: sha256,
    });

    if (cap.capability === 'auto' && manifestWritten) {
      this.log(`Reiniciando para aplicar atualização ${ready.version}...`);
      setTimeout(() => {
        process.exit(UPDATE_RESTART_EXIT_CODE);
      }, 250);
      return { ok: true, restarting: true };
    }

    return { ok: true, restarting: false, manualRestart: true };
  }
}
