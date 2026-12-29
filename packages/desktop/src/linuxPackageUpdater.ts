import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { app } from 'electron';

export type LinuxPackageFormat = 'deb' | 'rpm';

interface GitHubReleaseAsset {
  name?: unknown;
  browser_download_url?: unknown;
  size?: unknown;
}

interface GitHubRelease {
  tag_name?: unknown;
  draft?: unknown;
  prerelease?: unknown;
  assets?: unknown;
}

export interface LinuxPackageCandidate {
  version: string;
  assetName: string;
  downloadUrl: string;
  size: number;
  checksumUrl?: string | null;
}

const GITHUB_OWNER = 'RichardDavid7';
const GITHUB_REPO = 'balacopapo';
const ALLOWED_DOWNLOAD_HOSTS = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
]);

export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

export function parseSemver(raw: string): ParsedSemver | null {
  const cleaned = raw.trim().replace(/^v/i, '');
  const match = cleaned.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split('.') : [],
  };
}

/**
 * Standard SemVer 2.0 comparison: returns >0 when `a > b`, <0 when `a < b`, 0 when equal.
 */
export function compareSemver(aRaw: string, bRaw: string): number {
  const a = parseSemver(aRaw);
  const b = parseSemver(bRaw);
  if (!a || !b) return 0;

  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;

  const aPre = a.prerelease;
  const bPre = b.prerelease;
  if (aPre.length === 0 && bPre.length === 0) return 0;
  if (aPre.length === 0) return 1; // release > prerelease
  if (bPre.length === 0) return -1;

  const len = Math.max(aPre.length, bPre.length);
  for (let i = 0; i < len; i++) {
    const ai = aPre[i];
    const bi = bPre[i];
    if (ai === undefined) return -1;
    if (bi === undefined) return 1;
    if (ai === bi) continue;
    const aNum = /^\d+$/.test(ai) ? Number(ai) : null;
    const bNum = /^\d+$/.test(bi) ? Number(bi) : null;
    if (aNum !== null && bNum !== null) return aNum - bNum;
    if (aNum !== null) return -1;
    if (bNum !== null) return 1;
    return ai < bi ? -1 : 1;
  }
  return 0;
}

export function isTrustedReleaseDownloadUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    return ALLOWED_DOWNLOAD_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function expectedAssetSuffixes(format: LinuxPackageFormat, arch: string): string[] {
  if (format === 'deb') {
    if (arch === 'arm64' || arch === 'aarch64') return ['-linux-arm64.deb'];
    return ['-linux-amd64.deb', '-linux-x86_64.deb'];
  }
  if (arch === 'arm64' || arch === 'aarch64') return ['-linux-aarch64.rpm', '-linux-arm64.rpm'];
  return ['-linux-x86_64.rpm', '-linux-x64.rpm'];
}

export function selectLinuxReleaseCandidate(
  releases: readonly GitHubRelease[],
  opts: {
    currentVersion: string;
    format: LinuxPackageFormat;
    arch: string;
    allowPrerelease: boolean;
    allowDowngrade: boolean;
  },
): LinuxPackageCandidate | null {
  const suffixes = expectedAssetSuffixes(opts.format, opts.arch);
  for (const rel of releases) {
    if (!rel || typeof rel !== 'object') continue;
    if (rel.draft === true) continue;
    if (!opts.allowPrerelease && rel.prerelease === true) continue;
    if (typeof rel.tag_name !== 'string') continue;

    const version = rel.tag_name.replace(/^v/i, '').trim();
    if (!parseSemver(version)) continue;

    const cmp = compareSemver(version, opts.currentVersion);
    if (cmp === 0) return null;
    if (cmp < 0 && !opts.allowDowngrade) continue;

    const assets = Array.isArray(rel.assets) ? (rel.assets as GitHubReleaseAsset[]) : [];
    const match = assets.find((asset) => {
      if (typeof asset?.name !== 'string' || typeof asset?.browser_download_url !== 'string') return false;
      const lower = asset.name.toLowerCase();
      return suffixes.some((suffix) => lower.endsWith(suffix))
        && isTrustedReleaseDownloadUrl(asset.browser_download_url);
    });

    if (!match || typeof match.name !== 'string' || typeof match.browser_download_url !== 'string') {
      continue;
    }

    const checksumAsset = assets.find((asset) => {
      if (typeof asset?.name !== 'string' || typeof asset?.browser_download_url !== 'string') return false;
      const lower = asset.name.toLowerCase();
      return (lower === 'sha256sums-desktop.txt' || lower === 'sha256sums.txt')
        && isTrustedReleaseDownloadUrl(asset.browser_download_url);
    });

    return {
      version,
      assetName: path.basename(match.name),
      downloadUrl: match.browser_download_url,
      size: typeof match.size === 'number' && Number.isFinite(match.size) ? match.size : 0,
      checksumUrl: typeof checksumAsset?.browser_download_url === 'string'
        ? checksumAsset.browser_download_url
        : null,
    };
  }
  return null;
}

export function resolveLinuxInstallCommand(
  format: LinuxPackageFormat,
  packagePath: string,
  existsSync: (p: string) => boolean = fs.existsSync,
): { bin: string; args: string[] } | null {
  const pkexec = existsSync('/usr/bin/pkexec') ? '/usr/bin/pkexec' : null;
  if (!pkexec) return null;

  if (format === 'deb') {
    if (existsSync('/usr/bin/apt-get')) {
      return {
        bin: pkexec,
        args: ['/usr/bin/apt-get', 'install', '-y', '--allow-downgrades', packagePath],
      };
    }
    if (existsSync('/usr/bin/dpkg')) {
      return {
        bin: pkexec,
        args: ['/usr/bin/dpkg', '-i', packagePath],
      };
    }
    return null;
  }

  if (existsSync('/usr/bin/dnf')) {
    return {
      bin: pkexec,
      args: ['/usr/bin/dnf', 'install', '-y', packagePath],
    };
  }
  if (existsSync('/usr/bin/zypper')) {
    return {
      bin: pkexec,
      args: ['/usr/bin/zypper', '--non-interactive', 'install', packagePath],
    };
  }
  if (existsSync('/usr/bin/rpm')) {
    return {
      bin: pkexec,
      args: ['/usr/bin/rpm', '-Uvh', '--replacepkgs', packagePath],
    };
  }
  return null;
}

export interface LinuxPackageUpdaterDeps {
  format: LinuxPackageFormat;
  currentVersion?: string;
  arch?: string;
  tempDir?: string;
  fetchFn?: typeof fetch;
  spawnFn?: typeof spawn;
  existsSync?: (p: string) => boolean;
  relaunchAndQuit?: () => void;
}

/**
 * In-app updater for native Linux `.deb` (Debian/Ubuntu/Mint) and `.rpm`
 * (Fedora/openSUSE/RHEL) installations where `electron-updater`'s AppImageUpdater
 * cannot operate.
 *
 * Implements the same event/method surface consumed by `main.ts` and `recovery.ts`:
 *   events: `checking-for-update`, `update-available`, `update-not-available`,
 *           `download-progress`, `update-downloaded`, `error`
 *   methods: `checkForUpdates()`, `quitAndInstall()`, `setFeedURL()`
 */
export class LinuxPackageUpdater extends EventEmitter {
  public channel: string | null = 'latest';
  public allowPrerelease = false;
  public allowDowngrade = false;
  public autoDownload = true;
  public autoInstallOnAppQuit = false;
  public autoRunAppAfterInstall = true;

  private readonly format: LinuxPackageFormat;
  private readonly currentVersion: string;
  private readonly arch: string;
  private readonly tempDir: string;
  private readonly fetchFn: typeof fetch;
  private readonly spawnFn: typeof spawn;
  private readonly existsSync: (p: string) => boolean;
  private readonly relaunchAndQuit: () => void;

  private owner = GITHUB_OWNER;
  private repo = GITHUB_REPO;
  private checking = false;
  private installing = false;
  private downloadedFile: { version: string; filePath: string; sha256: string } | null = null;

  constructor(deps: LinuxPackageUpdaterDeps) {
    super();
    this.format = deps.format;
    this.currentVersion = deps.currentVersion ?? app.getVersion();
    this.arch = deps.arch ?? process.arch;
    // Security (CRIT-7): Stage updates inside user-owned 0700 userData directory
    // instead of predictable shared /tmp to prevent local root LPE via symlink/race.
    const defaultStagingBase = (() => {
      try {
        return path.join(app.getPath('userData'), 'linux-updates');
      } catch {
        return path.join(os.homedir(), '.cache', 'balacopapo-linux-updates');
      }
    })();
    this.tempDir = deps.tempDir ?? defaultStagingBase;
    this.fetchFn = deps.fetchFn ?? fetch;
    this.spawnFn = deps.spawnFn ?? spawn;
    this.existsSync = deps.existsSync ?? fs.existsSync;
    this.relaunchAndQuit = deps.relaunchAndQuit ?? (() => {
      try {
        const child = this.spawnFn(process.execPath, [], {
          detached: true,
          stdio: 'ignore',
        });
        child.unref?.();
      } catch {
        // Best effort relaunch
      }
      app.quit();
    });
  }

  setFeedURL(options: { owner?: string; repo?: string } | string): void {
    if (options && typeof options === 'object') {
      if (typeof options.owner === 'string' && /^[A-Za-z0-9_.-]+$/.test(options.owner)) {
        this.owner = options.owner;
      }
      if (typeof options.repo === 'string' && /^[A-Za-z0-9_.-]+$/.test(options.repo)) {
        this.repo = options.repo;
      }
    }
  }

  async checkForUpdates(): Promise<void> {
    if (this.checking || this.installing) return;
    this.checking = true;
    this.emit('checking-for-update');

    try {
      const apiUrl = this.allowPrerelease
        ? `https://api.github.com/repos/${this.owner}/${this.repo}/releases?per_page=10`
        : `https://api.github.com/repos/${this.owner}/${this.repo}/releases/latest`;

      const res = await this.fetchFn(apiUrl, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `Balacopapo/${this.currentVersion}`,
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(15_000),
      });

      if (!res.ok) {
        throw new Error(`GitHub Releases returned HTTP ${res.status}`);
      }

      const data = (await res.json()) as GitHubRelease | GitHubRelease[];
      const releases = Array.isArray(data) ? data : [data];
      const candidate = selectLinuxReleaseCandidate(releases, {
        currentVersion: this.currentVersion,
        format: this.format,
        arch: this.arch,
        allowPrerelease: this.allowPrerelease,
        allowDowngrade: this.allowDowngrade,
      });

      if (!candidate) {
        this.emit('update-not-available', { version: this.currentVersion });
        return;
      }

      this.emit('update-available', { version: candidate.version });

      if (!this.autoDownload) return;
      await this.downloadCandidate(candidate);
    } catch (err) {
      this.emit('error', err instanceof Error ? err : new Error(String(err)));
    } finally {
      this.checking = false;
    }
  }

  private async fetchTrustedWithManualRedirects(url: string, timeoutMs: number): Promise<Response> {
    let current = url;
    for (let hop = 0; hop <= 5; hop++) {
      if (!isTrustedReleaseDownloadUrl(current)) {
        throw new Error(`Refused untrusted update download URL: ${current}`);
      }
      const res = await this.fetchFn(current, {
        headers: { 'User-Agent': `Balacopapo/${this.currentVersion}` },
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) throw new Error('Update download redirect missing Location header');
        current = new URL(location, current).toString();
        continue;
      }
      return res;
    }
    throw new Error('Too many redirects while downloading update');
  }

  private async fetchExpectedSha256(candidate: LinuxPackageCandidate): Promise<string | null> {
    if (!candidate.checksumUrl) return null;
    try {
      const res = await this.fetchTrustedWithManualRedirects(candidate.checksumUrl, 15_000);
      if (!res.ok) return null;
      const text = await res.text();
      for (const line of text.split(/\r?\n/)) {
        const m = /^([a-fA-F0-9]{64})\s+\*?(.+)$/.exec(line.trim());
        if (m && path.basename(m[2]!.trim()) === candidate.assetName) {
          return m[1]!.toLowerCase();
        }
      }
    } catch {
      return null;
    }
    return null;
  }

  private async downloadCandidate(candidate: LinuxPackageCandidate): Promise<void> {
    fs.mkdirSync(this.tempDir, { recursive: true, mode: 0o700 });
    const baseStat = fs.lstatSync(this.tempDir);
    if (baseStat.isSymbolicLink() || !baseStat.isDirectory()) {
      throw new Error('Update staging directory is not a safe directory');
    }
    if (typeof process.getuid === 'function' && baseStat.uid !== process.getuid()) {
      throw new Error('Update staging directory is not owned by the current user');
    }
    const runDir = fs.mkdtempSync(path.join(this.tempDir, 'pkg-'));
    try { fs.chmodSync(runDir, 0o700); } catch { /* ignore */ }
    const safeName = candidate.assetName.replace(/[^A-Za-z0-9._-]/g, '_');
    const destPath = path.join(runDir, safeName);
    const partPath = `${destPath}.part`;

    const expectedSha256 = await this.fetchExpectedSha256(candidate);
    // Security (CRIT-7): fail CLOSED when SHA-256 checksum manifest is absent
    // or does not list the downloaded package — never install an unverified
    // package as root via pkexec.
    if (!expectedSha256) {
      try { fs.rmSync(runDir, { recursive: true, force: true }); } catch { /* ignore */ }
      throw new Error(`Refused update ${safeName}: SHA-256 checksum manifest missing or asset not listed`);
    }
    const res = await this.fetchTrustedWithManualRedirects(candidate.downloadUrl, 5 * 60_000);

    if (!res.ok || !res.body) {
      throw new Error(`Failed to download ${safeName} (HTTP ${res.status})`);
    }

    const headerTotal = Number(res.headers.get('content-length') ?? '0');
    const totalBytes = headerTotal > 0 ? headerTotal : candidate.size;
    const out = fs.createWriteStream(partPath, { mode: 0o600, flags: 'wx' });
    const hasher = crypto.createHash('sha256');
    const reader = res.body.getReader();

    let downloaded = 0;
    let lastEmitAt = Date.now();
    let lastEmitBytes = 0;

    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          const buf = Buffer.from(value);
          hasher.update(buf);
          out.write(buf);
          downloaded += value.byteLength;
          const now = Date.now();
          if (now - lastEmitAt >= 200) {
            const elapsedSec = Math.max(0.05, (now - lastEmitAt) / 1000);
            const bytesPerSecond = Math.round((downloaded - lastEmitBytes) / elapsedSec);
            const percent = totalBytes > 0 ? Math.min(99, Math.round((downloaded / totalBytes) * 100)) : 0;
            this.emit('download-progress', { percent, bytesPerSecond, transferred: downloaded, total: totalBytes });
            lastEmitAt = now;
            lastEmitBytes = downloaded;
          }
        }
      }
      await new Promise<void>((resolve, reject) => {
        out.end(() => resolve());
        out.on('error', reject);
      });
      if (downloaded === 0) {
        throw new Error('Downloaded package file is empty.');
      }
      const actualSha256 = hasher.digest('hex').toLowerCase();
      if (actualSha256 !== expectedSha256) {
        throw new Error(`Package SHA-256 mismatch for ${safeName}`);
      }
      fs.renameSync(partPath, destPath);
      this.downloadedFile = { version: candidate.version, filePath: destPath, sha256: actualSha256 };
      this.emit('download-progress', { percent: 100, bytesPerSecond: 0, transferred: downloaded, total: downloaded });
      this.emit('update-downloaded', { version: candidate.version });
    } catch (err) {
      try { out.destroy(); } catch { /* ignore */ }
      try { fs.rmSync(runDir, { recursive: true, force: true }); } catch { /* ignore */ }
      throw err;
    }
  }

  quitAndInstall(isSilent = false, isForceRunAfter = true): void {
    void isSilent;
    if (this.installing) return;
    const staged = this.downloadedFile;
    if (!staged || !this.existsSync(staged.filePath)) {
      this.emit('error', new Error('No downloaded Linux package is ready to install.'));
      return;
    }
    try {
      const st = fs.lstatSync(staged.filePath);
      if (st.isSymbolicLink() || !st.isFile()) {
        this.emit('error', new Error('Staged update package failed safety verification.'));
        return;
      }
      if (typeof process.getuid === 'function' && st.uid !== process.getuid()) {
        this.emit('error', new Error('Staged update package is not owned by the current user.'));
        return;
      }
      // Security (CRIT-7): re-hash staged file right before elevating via pkexec
      // to close any TOCTOU window between download and install.
      const rehash = crypto.createHash('sha256').update(fs.readFileSync(staged.filePath)).digest('hex').toLowerCase();
      if (rehash !== staged.sha256) {
        this.emit('error', new Error('Staged update package SHA-256 changed before installation.'));
        return;
      }
    } catch {
      this.emit('error', new Error('Unable to verify staged update package.'));
      return;
    }

    const cmd = resolveLinuxInstallCommand(this.format, staged.filePath, this.existsSync);
    if (!cmd) {
      this.emit(
        'error',
        new Error('pkexec or a supported package manager was not found. Please install the update manually.'),
      );
      return;
    }

    this.installing = true;
    const child: ChildProcess = this.spawnFn(cmd.bin, cmd.args, {
      stdio: 'ignore',
    });

    child.once('error', (err) => {
      this.installing = false;
      this.emit('error', err);
    });

    child.once('exit', (code) => {
      this.installing = false;
      if (code === 0) {
        try { fs.rmSync(staged.filePath, { force: true }); } catch { /* ignore */ }
        this.downloadedFile = null;
        if (isForceRunAfter) {
          this.relaunchAndQuit();
        } else {
          app.quit();
        }
        return;
      }
      const message = code === 126 || code === 127
        ? 'Authentication was cancelled. You can retry or download the installer manually.'
        : `Package installation failed (exit code ${String(code ?? 'unknown')}).`;
      this.emit('error', new Error(message));
    });
  }
}
