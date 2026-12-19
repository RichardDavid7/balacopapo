import { app } from 'electron';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Whether this build can install its own updates.
 *
 * `auto`     — the app can download and apply an update in place (NSIS on
 *              Windows, AppImage or native `.deb`/`.rpm` package updater on Linux,
 *              or Developer-ID signed macOS bundle).
 * `manual`   — it cannot, so the user must be sent to the download page instead.
 * `external` — the package manager owns updates; the app must not check or install.
 */
export type UpdateCapability = 'auto' | 'manual' | 'external';

/**
 * How the Linux desktop build was installed, which determines which update
 * mechanism can actually apply an update in place.
 */
export type LinuxInstallKind = 'flatpak' | 'appimage' | 'deb' | 'rpm' | 'unknown';

/**
 * How the running macOS bundle is signed, as far as Squirrel.Mac cares.
 *
 * `adhoc`      — the designated requirement is a literal cdhash of this exact
 *                binary. No other build can ever satisfy it.
 * `identified` — the requirement is anchored to a certificate, so later builds
 *                signed by the same identity satisfy it.
 * `unknown`    — no requirement could be read (unsigned, codesign missing,
 *                unparseable output).
 */
export type SignatureClass = 'adhoc' | 'identified' | 'unknown';

/**
 * Whether the desktop app is running inside a package sandbox.
 *
 * Keep this separate from update capability: an immutable package may delegate
 * updates without necessarily preventing host login-item registration. Flatpak
 * currently answers both questions the same way, but they are not the same
 * capability and must not become coupled at their call sites.
 */
export function isSandboxed(): boolean {
  return Boolean(process.env.FLATPAK_ID);
}

/**
 * Detects how this Linux installation was deployed so we never pretend an
 * unpackaged tarball or non-AppImage binary can run `AppImageUpdater`.
 */
export function detectLinuxInstallKind(opts?: {
  env?: NodeJS.ProcessEnv;
  execPath?: string;
  existsSync?: (p: string) => boolean;
  probeOwningPackage?: (tool: 'dpkg' | 'rpm', targetPath: string) => boolean;
}): LinuxInstallKind {
  const env = opts?.env ?? process.env;
  const execPath = opts?.execPath ?? process.execPath;
  const existsSync = opts?.existsSync ?? fs.existsSync;

  if (env.FLATPAK_ID) return 'flatpak';
  if (env.APPIMAGE) return 'appimage';

  const probe = opts?.probeOwningPackage ?? ((tool: 'dpkg' | 'rpm', targetPath: string): boolean => {
    try {
      const bin = tool === 'dpkg' ? '/usr/bin/dpkg-query' : '/usr/bin/rpm';
      if (!existsSync(bin)) return false;
      const args = tool === 'dpkg' ? ['-S', targetPath] : ['-qf', targetPath];
      const res = spawnSync(bin, args, { encoding: 'utf8', timeout: 3_000, windowsHide: true });
      return !res.error && res.status === 0;
    } catch {
      return false;
    }
  });

  if (existsSync('/usr/bin/pkexec')) {
    if (probe('dpkg', execPath)) return 'deb';
    if (probe('rpm', execPath)) return 'rpm';
  }

  return 'unknown';
}

/**
 * Classifies the designated requirement printed by `codesign -d -r- <bundle>`.
 *
 * This is the property that decides whether macOS auto-update can ever work.
 * Squirrel.Mac validates a staged update against the *running* app's designated
 * requirement before installing it. An ad-hoc signature has no stable identity,
 * so codesign derives the requirement from the binary's own code directory hash:
 *
 *   # designated => cdhash H"4a9e49fe20f82802702a4e9d752748e990909659"
 *
 * A different build has a different cdhash, so it cannot satisfy that. Not
 * "usually fails". It is arithmetically impossible for every future release.
 *
 * A Developer ID signed bundle instead reports something anchored to the
 * certificate, which every later build from the same team satisfies:
 *
 *   # designated => identifier "com.backspace.desktop" and anchor apple generic
 *     and certificate leaf[subject.OU] = "TEAMID"
 *
 * Universal binaries report one cdhash term per slice, joined by `or`, so the
 * check is "mentions cdhash and nothing certificate-shaped" rather than an
 * exact-match on a single term.
 */
export function classifyDesignatedRequirement(codesignOutput: string): SignatureClass {
  if (!codesignOutput) return 'unknown';

  const marker = 'designated =>';
  const idx = codesignOutput.indexOf(marker);
  if (idx === -1) return 'unknown';

  // The requirement can wrap across lines. Take everything after the marker up
  // to the next line that starts a new codesign field (`Something=value`), which
  // is how codesign delimits its -d output.
  const rest = codesignOutput.slice(idx + marker.length);
  const lines = rest.split(/\r?\n/);
  const parts: string[] = [lines[0] ?? ''];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();
    if (trimmed === '') break;
    if (/^[A-Za-z][A-Za-z0-9]*=/.test(trimmed)) break;
    parts.push(line);
  }

  const requirement = parts.join(' ').trim().toLowerCase();
  if (requirement === '') return 'unknown';

  // Anchored to a certificate of some kind. Later builds from the same identity
  // satisfy it, so Squirrel can install them.
  if (requirement.includes('anchor ') || requirement.includes('certificate')) {
    return 'identified';
  }

  // Only cdhash terms. This is the ad-hoc case.
  if (requirement.includes('cdhash')) return 'adhoc';

  return 'unknown';
}

/**
 * Resolves the .app bundle root from the main executable path.
 *
 * `/Applications/Backspace.app/Contents/MacOS/Backspace`
 *   -> `/Applications/Backspace.app`
 *
 * Exported for tests; the shape is fixed by the macOS bundle layout.
 */
export function macAppBundlePath(execPath: string): string {
  // This function always receives a macOS path, including when its unit tests
  // run on Windows. Use POSIX semantics explicitly so the result is independent
  // of the machine running the test suite.
  return path.posix.resolve(path.posix.dirname(execPath), '..', '..');
}

/**
 * Runs `codesign -d -r-` against the bundle and returns its combined output.
 *
 * codesign writes its -d report to stderr, and prints a usable requirement even
 * on some non-zero exits, so both streams are returned and the exit status is
 * deliberately ignored. A spawn failure yields an empty string, which
 * classifies as `unknown`, which resolves to `manual`.
 */
function readDesignatedRequirement(bundlePath: string): string {
  try {
    const result = spawnSync('/usr/bin/codesign', ['-d', '-r-', bundlePath], {
      encoding: 'utf8',
      timeout: 5_000,
      windowsHide: true,
    });
    if (result.error) return '';
    return `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
  } catch {
    return '';
  }
}

let cached: UpdateCapability | null = null;
let cachedLinuxKind: LinuxInstallKind | null = null;

export function getLinuxInstallKind(): LinuxInstallKind {
  if (process.platform !== 'linux') return 'unknown';
  if (cachedLinuxKind === null) {
    cachedLinuxKind = detectLinuxInstallKind();
  }
  return cachedLinuxKind;
}

/**
 * Whether this build can install its own updates. Computed once, then cached.
 *
 * Every uncertain path resolves to `manual` on purpose. A download link always
 * works, so guessing "manual" wrongly costs the user one extra click, while
 * guessing "auto" wrongly gives them a button that does nothing, which is the
 * exact defect this module exists to remove.
 *
 * Nothing here hardcodes "macOS cannot update". It measures the signature, so
 * the day CI signs with a Developer ID, this returns `auto` with no code change.
 */
export function getUpdateCapability(): UpdateCapability {
  if (cached !== null) return cached;

  // Flatpak deployments are immutable. Updates are installed atomically by
  // Flatpak, so neither electron-updater nor a manual GitHub download is an
  // appropriate action inside the sandbox.
  if (isSandboxed()) {
    cached = 'external';
    return cached;
  }

  // A dev build has no update feed and must never offer to install anything.
  if (!app.isPackaged) {
    cached = 'manual';
    return cached;
  }

  // Windows NSIS applies unsigned updates without complaint.
  if (process.platform === 'win32') {
    cached = 'auto';
    return cached;
  }

  // Linux: AppImage uses electron-updater in-place; `.deb` and `.rpm` use our
  // native LinuxPackageUpdater via pkexec. Standalone extracted binaries fall
  // back honestly to `manual` instead of failing with APPIMAGE errors.
  if (process.platform === 'linux') {
    const kind = getLinuxInstallKind();
    cached = kind === 'appimage' || kind === 'deb' || kind === 'rpm' ? 'auto' : 'manual';
    console.log(`[update] capability=${cached} (linux install kind=${kind})`);
    return cached;
  }

  const bundlePath = macAppBundlePath(process.execPath);
  const signatureClass = classifyDesignatedRequirement(readDesignatedRequirement(bundlePath));
  cached = signatureClass === 'identified' ? 'auto' : 'manual';

  console.log(
    `[update] capability=${cached} (macOS signature classified as ${signatureClass})`,
  );
  return cached;
}

/** Test seam. Clears the memoised value so each case probes fresh. */
export function resetUpdateCapabilityForTest(): void {
  cached = null;
  cachedLinuxKind = null;
}
