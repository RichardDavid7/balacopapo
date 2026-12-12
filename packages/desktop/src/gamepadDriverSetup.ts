import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const VIGEMBUS_VERSION = '1.22.0';
export const VIGEMBUS_RELEASE_PAGE_URL =
  'https://github.com/nefarius/ViGEmBus/releases/tag/v1.22.0';
export const VIGEMBUS_INSTALLER_FILENAME = 'ViGEmBus_1.22.0_x64_x86_arm64.exe';
export const VIGEMBUS_INSTALLER_URL =
  `https://github.com/nefarius/ViGEmBus/releases/download/v${VIGEMBUS_VERSION}/${VIGEMBUS_INSTALLER_FILENAME}`;
export const VIGEMBUS_INSTALLER_SHA256 =
  '89220a7865076b342892f98865f3499fb7c4cfd673159e89d352c360fd014c6a';

const MAX_INSTALLER_BYTES = 32 * 1024 * 1024; // 32 MB safety cap
const MAX_REDIRECTS = 5;
const DOWNLOAD_TIMEOUT_MS = 60_000;

const ALLOWED_DOWNLOAD_HOSTS = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
]);

export type GamepadDriverInstallErrorCode =
  | 'unsupported_platform'
  | 'already_in_progress'
  | 'download_failed'
  | 'integrity_mismatch'
  | 'launch_failed';

export interface GamepadDriverInstallResult {
  ok: boolean;
  launched?: boolean;
  version?: string;
  filePath?: string;
  errorCode?: GamepadDriverInstallErrorCode;
  message?: string;
}

export function isAllowedDriverDownloadUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    return ALLOWED_DOWNLOAD_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export interface DownloadAndLaunchDeps {
  platform?: NodeJS.Platform;
  tempDir?: string;
  installerUrl?: string;
  expectedSha256?: string;
  fetchFn?: typeof fetch;
  openPathFn: (filePath: string) => Promise<string>;
}

async function downloadVerifiedBytes(
  startUrl: string,
  fetchFn: typeof fetch,
): Promise<Buffer> {
  let currentUrl = startUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!isAllowedDriverDownloadUrl(currentUrl)) {
      throw new Error(`Disallowed download host: ${currentUrl}`);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetchFn(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'Balacopapo-Desktop-GamepadSetup',
        },
      });
    } finally {
      clearTimeout(timer);
    }

    if (response.status >= 300 && response.status < 400) {
      const loc = response.headers.get('location');
      if (!loc) {
        throw new Error(`Redirect (${response.status}) missing Location header`);
      }
      currentUrl = new URL(loc, currentUrl).toString();
      continue;
    }

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const contentLength = Number(response.headers.get('content-length') ?? '0');
    if (Number.isFinite(contentLength) && contentLength > MAX_INSTALLER_BYTES) {
      throw new Error('Installer exceeds maximum allowed size');
    }

    const ab = await response.arrayBuffer();
    if (ab.byteLength === 0 || ab.byteLength > MAX_INSTALLER_BYTES) {
      throw new Error('Invalid installer payload size');
    }
    return Buffer.from(ab);
  }

  throw new Error('Too many redirects while downloading installer');
}

/**
 * Downloads the official Microsoft WHQL-signed ViGEmBus v1.22.0 installer from
 * GitHub, verifies its PE header and SHA-256 digest, writes it to a temporary
 * folder, and launches it via OS shell (triggering the standard Windows UAC
 * prompt showing Nefarius Software Solutions e.U.).
 */
export async function downloadAndLaunchViGEmBusInstaller(
  deps: DownloadAndLaunchDeps,
): Promise<GamepadDriverInstallResult> {
  const platform = deps.platform ?? process.platform;
  if (platform !== 'win32') {
    return {
      ok: false,
      errorCode: 'unsupported_platform',
      message: 'Virtual gamepad driver installer is only available on Windows.',
    };
  }

  const installerUrl = deps.installerUrl ?? VIGEMBUS_INSTALLER_URL;
  const expectedSha256 = (deps.expectedSha256 ?? VIGEMBUS_INSTALLER_SHA256).toLowerCase();
  const fetchFn = deps.fetchFn ?? fetch;
  const baseTempDir = deps.tempDir ?? os.tmpdir();
  const targetDir = path.join(baseTempDir, 'balacopapo-drivers');
  const destPath = path.join(targetDir, VIGEMBUS_INSTALLER_FILENAME);
  const tmpPath = `${destPath}.${process.pid}.${Date.now()}.tmp`;

  let bytes: Buffer;
  try {
    bytes = await downloadVerifiedBytes(installerUrl, fetchFn);
  } catch (err) {
    return {
      ok: false,
      errorCode: 'download_failed',
      message: err instanceof Error ? err.message : 'Download failed',
    };
  }

  // Verify PE magic header ("MZ") and exact SHA-256 checksum before touching disk/executing.
  const isPeBinary = bytes.length >= 2 && bytes[0] === 0x4d && bytes[1] === 0x5a;
  const actualSha256 = crypto.createHash('sha256').update(bytes).digest('hex').toLowerCase();
  if (!isPeBinary || actualSha256 !== expectedSha256) {
    return {
      ok: false,
      errorCode: 'integrity_mismatch',
      message: 'Installer checksum verification failed.',
    };
  }

  try {
    await fs.mkdir(targetDir, { recursive: true });
    await fs.writeFile(tmpPath, bytes);
    await fs.rename(tmpPath, destPath);
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => {});
    return {
      ok: false,
      errorCode: 'launch_failed',
      message: err instanceof Error ? err.message : 'Failed to save installer',
    };
  }

  try {
    const openError = await deps.openPathFn(destPath);
    if (openError && openError.trim().length > 0) {
      return {
        ok: false,
        errorCode: 'launch_failed',
        message: openError.trim(),
      };
    }
    return {
      ok: true,
      launched: true,
      version: VIGEMBUS_VERSION,
      filePath: destPath,
    };
  } catch (err) {
    return {
      ok: false,
      errorCode: 'launch_failed',
      message: err instanceof Error ? err.message : 'Failed to open installer',
    };
  }
}
