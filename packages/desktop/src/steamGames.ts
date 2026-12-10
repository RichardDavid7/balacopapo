import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

/**
 * Local Steam game source.
 *
 * Resolves any installed Steam title — native or Proton — from the local
 * library metadata, no dictionary needed:
 *   <root>/steamapps/libraryfolders.vdf  → every library (any disk)
 *   <lib>/steamapps/appmanifest_*.acf    → appid, name, installdir, StateFlags
 *   <lib>/steamapps/common/<installdir>/ → install directory a running
 *                                          process' exe path must live under
 *
 * Proton and native games match identically: the /proc exe symlink of a
 * Proton-launched title resolves to the Windows .exe under
 * steamapps/common/<installdir>/ via Wine's Z: drive, so a plain path-prefix
 * check covers both. Prefixes under steamapps/compatdata are NOT install
 * directories and are not matched.
 */

export interface SteamGame {
  appId: number;
  name: string;
  /** Absolute path of <lib>/steamapps/common/<installdir> */
  installDir: string;
}

const INDEX_TTL_MS = 60_000;

let indexCache: { at: number; games: SteamGame[] } | null = null;
let inflightIndexPromise: Promise<SteamGame[]> | null = null;
let rootsCache: { at: number; roots: string[] } | null = null;
let accountIdCache: { at: number; accountId: string | null } | null = null;

// ─── VDF / ACF parsing ──────────────────────────────────────────────────────

/**
 * Extract every library path from libraryfolders.vdf.
 * Each library block carries exactly one "path" key; values may contain
 * spaces and are returned unescaped.
 */
export function parseLibraryFoldersVdf(text: string): string[] {
  const libs: string[] = [];
  const re = /"path"\s+"((?:[^"\\]|\\.)*)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const raw = m[1];
    if (raw !== undefined) libs.push(unescapeVdfString(raw));
  }
  return libs;
}

/** Read a single quoted value for a key from an ACF/manifest body. */
function acfValue(text: string, key: string): string | null {
  const keyIdx = text.indexOf(`"${key}"`);
  if (keyIdx === -1) return null;
  const rest = text.slice(keyIdx + key.length + 2);
  const m = rest.match(/^\s*"((?:[^"\\]|\\.)*)"/);
  const value = m?.[1];
  return value === undefined ? null : unescapeVdfString(value);
}

function unescapeVdfString(s: string): string {
  return s.replace(/\\(.)/g, '$1');
}

export interface ParsedAppManifest {
  appId: number;
  name: string;
  installdir: string;
  fullyInstalled: boolean;
}

/**
 * Parse an appmanifest_*.acf. Returns null when required fields are missing
 * or the app is not fully installed (StateFlags bit 4).
 */
export function parseAppManifest(text: string): ParsedAppManifest | null {
  const appId = Number(acfValue(text, 'appid'));
  const name = acfValue(text, 'name');
  const installdir = acfValue(text, 'installdir');
  const stateFlags = acfValue(text, 'StateFlags');

  if (!Number.isFinite(appId) || appId <= 0 || !name || !installdir || stateFlags === null) {
    return null;
  }

  const flags = Number(stateFlags);
  if (!Number.isFinite(flags)) return null;

  return {
    appId,
    name,
    installdir,
    // StateFlags is a bitmask; bit 4 (value 4) = FullyInstalled
    fullyInstalled: (flags & 4) !== 0,
  };
}

// ─── Windows Registry Cache & Parsers ───────────────────────────────────────

let cachedWinSteamRoots: string[] = [];
let cachedWinActiveUser: string | null = null;
let cachedWinRunningAppIds: number[] = [];
let winRegistryRefreshPromise: Promise<void> | null = null;

function execRegQuery(args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      'reg',
      args,
      { encoding: 'utf8', windowsHide: true, timeout: 2500, maxBuffer: 1024 * 1024 },
      (err, stdout) => {
        if (err || typeof stdout !== 'string') {
          resolve(null);
          return;
        }
        resolve(stdout);
      },
    );
  });
}

function parseWinSteamPathReg(stdout: string): string | null {
  const match = /\bSteamPath\s+REG_(?:SZ|EXPAND_SZ)\s+(.+)/i.exec(stdout);
  const raw = match?.[1]?.trim();
  if (!raw) return null;
  return path.normalize(raw);
}

/**
 * Parse `reg query HKCU\Software\Valve\Steam\ActiveProcess /v ActiveUser` output.
 * Accepts both hex (`0x...`) and decimal positive integers; returns null for `0x0` / `0`.
 */
export function parseWinSteamActiveUserReg(stdout: string): string | null {
  const match = /\bActiveUser\s+REG_DWORD\s+(0x[0-9a-fA-F]+|\d+)/i.exec(stdout);
  const raw = match?.[1];
  if (!raw) return null;
  const num = raw.toLowerCase().startsWith('0x') ? Number.parseInt(raw.slice(2), 16) : Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(num) || num <= 0 || num > 0xffffffff) return null;
  return String(num);
}

/**
 * Parse `reg query HKCU\Software\Valve\Steam\Apps /s /v Running` output,
 * returning deduplicated appIds where `Running REG_DWORD 0x1` (or `1`).
 */
export function parseWinSteamRunningAppsReg(stdout: string): number[] {
  const appIds: number[] = [];
  const seen = new Set<number>();
  let currentAppId: number | null = null;

  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      currentAppId = null;
      continue;
    }
    const keyMatch = /\\Apps\\(\d+)$/i.exec(line);
    if (keyMatch) {
      const parsed = Number(keyMatch[1]);
      currentAppId = Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
      continue;
    }
    if (currentAppId !== null) {
      const valMatch = /\bRunning\s+REG_DWORD\s+(0x[0-9a-fA-F]+|\d+)/i.exec(line);
      if (valMatch?.[1]) {
        const val = valMatch[1].toLowerCase().startsWith('0x')
          ? Number.parseInt(valMatch[1].slice(2), 16)
          : Number.parseInt(valMatch[1], 10);
        if (val === 1 && !seen.has(currentAppId)) {
          seen.add(currentAppId);
          appIds.push(currentAppId);
        }
      }
    }
  }
  return appIds;
}

/** Parse `RunningAppID` from Linux `~/.steam/registry.vdf`. */
export function parseLinuxSteamRegistryRunningAppId(vdfText: string): number | null {
  const match = /"RunningAppID"\s+"(\d+)"/i.exec(vdfText);
  if (!match?.[1]) return null;
  const appId = Number(match[1]);
  return Number.isSafeInteger(appId) && appId > 0 ? appId : null;
}

/** Read Linux `~/.steam/registry.vdf` (best-effort) for the currently running Steam appId. */
export function getLinuxSteamRunningAppId(home: string = os.homedir()): number | null {
  try {
    const text = fs.readFileSync(path.join(home, '.steam', 'registry.vdf'), 'utf-8');
    return parseLinuxSteamRegistryRunningAppId(text);
  } catch {
    return null;
  }
}

export function getCachedWinSteamRoots(): string[] {
  return cachedWinSteamRoots;
}

export function getCachedWinActiveUser(): string | null {
  return cachedWinActiveUser;
}

export function getCachedWinRunningAppIds(): number[] {
  return cachedWinRunningAppIds;
}

/**
 * Refresh cached Windows Steam registry values asynchronously without blocking
 * the Electron main thread. Safe no-op on non-Windows platforms.
 */
export async function refreshWinSteamRegistryCache(): Promise<void> {
  if (process.platform !== 'win32') return;
  if (winRegistryRefreshPromise) return winRegistryRefreshPromise;

  winRegistryRefreshPromise = (async () => {
    try {
      const [steamPathOut, activeUserOut, runningAppsOut] = await Promise.all([
        execRegQuery(['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath']),
        execRegQuery(['query', 'HKCU\\Software\\Valve\\Steam\\ActiveProcess', '/v', 'ActiveUser']),
        execRegQuery(['query', 'HKCU\\Software\\Valve\\Steam\\Apps', '/s', '/v', 'Running']),
      ]);

      let rootsChanged = false;
      let activeUserChanged = false;
      if (steamPathOut !== null) {
        const parsedRoot = parseWinSteamPathReg(steamPathOut);
        const nextRoots = parsedRoot ? [parsedRoot] : [];
        if (
          nextRoots.length !== cachedWinSteamRoots.length ||
          nextRoots.some((root, i) => root !== cachedWinSteamRoots[i])
        ) {
          cachedWinSteamRoots = nextRoots;
          rootsChanged = true;
        }
      }
      if (activeUserOut !== null) {
        const nextUser = parseWinSteamActiveUserReg(activeUserOut);
        if (nextUser !== cachedWinActiveUser) {
          cachedWinActiveUser = nextUser;
          activeUserChanged = true;
        }
      }
      if (rootsChanged || activeUserChanged) {
        rootsCache = null;
        accountIdCache = null;
      }
      cachedWinRunningAppIds = runningAppsOut !== null ? parseWinSteamRunningAppsReg(runningAppsOut) : [];
    } finally {
      winRegistryRefreshPromise = null;
    }
  })();

  return winRegistryRefreshPromise;
}

// ─── Account discovery ──────────────────────────────────────────────────────

const STEAM64_BASE = 76561197960265728n;

/** Convert a 64-bit SteamID string to a 32-bit Steam accountId decimal string. */
export function steam64ToAccountId(steam64: string): string | null {
  const trimmed = steam64.trim();
  if (!/^\d{1,20}$/.test(trimmed)) return null;
  try {
    const account = BigInt(trimmed) - STEAM64_BASE;
    if (account <= 0n || account > 0xffffffffn) return null;
    return account.toString();
  } catch {
    return null;
  }
}

/**
 * Parse Steam's `config/loginusers.vdf` and return the most recent Steam32
 * accountId string (`MostRecent == "1"` preferred, then highest `Timestamp`).
 */
export function parseLoginUsersVdf(text: string): string | null {
  const blockRe = /"(\d{1,20})"\s*\{([^}]*)\}/g;
  let best: { accountId: string; mostRecent: boolean; timestamp: number } | null = null;
  let m: RegExpExecArray | null;
  while ((m = blockRe.exec(text)) !== null) {
    const steam64 = m[1];
    const body = m[2];
    if (!steam64 || body === undefined) continue;
    const accountId = steam64ToAccountId(steam64);
    if (!accountId) continue;
    const mostRecent = acfValue(body, 'MostRecent') === '1';
    const rawTs = Number(acfValue(body, 'Timestamp') ?? '0');
    const timestamp = Number.isFinite(rawTs) ? rawTs : 0;
    if (
      !best ||
      (mostRecent && !best.mostRecent) ||
      (mostRecent === best.mostRecent && timestamp > best.timestamp)
    ) {
      best = { accountId, mostRecent, timestamp };
    }
  }
  return best?.accountId ?? null;
}

/**
 * Resolve the active Steam32 accountId from the Windows registry ActiveUser
 * (when provided/cached) or from `<root>/config/loginusers.vdf`.
 */
export function getActiveSteamAccountId(
  roots?: string[],
  winActiveUser?: string | null,
): string | null {
  const useCache = roots === undefined && winActiveUser === undefined;
  if (useCache && accountIdCache && Date.now() - accountIdCache.at < INDEX_TTL_MS) {
    return accountIdCache.accountId;
  }

  const effectiveActiveUser = winActiveUser !== undefined ? winActiveUser : cachedWinActiveUser;
  let resolved: string | null = null;
  if (effectiveActiveUser && /^[1-9]\d{0,11}$/.test(effectiveActiveUser.trim())) {
    resolved = effectiveActiveUser.trim();
  } else {
    const effectiveRoots = roots !== undefined ? roots : getSteamRoots();
    for (const root of effectiveRoots) {
      try {
        const text = fs.readFileSync(path.join(root, 'config', 'loginusers.vdf'), 'utf-8');
        const accountId = parseLoginUsersVdf(text);
        if (accountId) {
          resolved = accountId;
          break;
        }
      } catch {
        // Missing or unreadable loginusers.vdf in this root
      }
    }
  }

  if (useCache) {
    accountIdCache = { at: Date.now(), accountId: resolved };
  }
  return resolved;
}

// ─── Root discovery ─────────────────────────────────────────────────────────

/**
 * Candidate Steam roots on Linux, macOS, and Windows.
 * Realpath-deduplicated so symlinks collapse into a single root, and
 * nonexistent candidates are dropped.
 */
export function getSteamRoots(
  home?: string,
  platform?: NodeJS.Platform,
  extraWinRoots?: string[],
): string[] {
  const useCache =
    (home === undefined && platform === undefined && extraWinRoots === undefined) ||
    (home === os.homedir() && platform === process.platform && extraWinRoots === undefined);
  if (useCache && rootsCache && Date.now() - rootsCache.at < INDEX_TTL_MS) {
    return rootsCache.roots;
  }

  const effectiveHome = home ?? os.homedir();
  const effectivePlatform = platform ?? process.platform;
  let candidates: string[];
  if (effectivePlatform === 'win32') {
    candidates = [
      ...(extraWinRoots ?? getCachedWinSteamRoots()),
      path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Steam'),
      path.join(process.env['ProgramFiles'] || 'C:\\Program Files', 'Steam'),
    ];
  } else if (effectivePlatform === 'darwin') {
    candidates = [
      path.join(effectiveHome, 'Library', 'Application Support', 'Steam'),
    ];
  } else {
    candidates = [
      path.join(effectiveHome, '.steam', 'steam'),
      path.join(effectiveHome, '.local', 'share', 'Steam'),
      path.join(effectiveHome, '.var', 'app', 'com.valvesoftware.Steam', '.local', 'share', 'Steam'),
      path.join(effectiveHome, 'snap', 'steam', 'common', '.local', 'share', 'Steam'),
    ];
  }

  const roots: string[] = [];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (!candidate) continue;
    let real: string;
    try {
      real = fs.realpathSync(candidate);
    } catch {
      continue; // Not installed from this packaging
    }
    if (!seen.has(real)) {
      seen.add(real);
      roots.push(real);
    }
  }
  if (useCache) {
    rootsCache = { at: Date.now(), roots };
  }
  return roots;
}

/** Library directories for a root: the vdf list, or the root itself. */
function libraryPathsForRoot(root: string): string[] {
  const vdfPath = path.join(root, 'steamapps', 'libraryfolders.vdf');
  let libs: string[] = [];
  try {
    libs = parseLibraryFoldersVdf(fs.readFileSync(vdfPath, 'utf-8'));
  } catch {
    // No vdf (very old install, partial copy) — the root is the only library
  }

  const resolved: string[] = [];
  const seen = new Set<string>();
  for (const lib of [...libs, root]) {
    let real: string;
    try {
      real = fs.realpathSync(lib);
    } catch {
      continue; // Library on an unmounted disk
    }
    if (!seen.has(real)) {
      seen.add(real);
      resolved.push(real);
    }
  }
  return resolved;
}

/**
 * Steam installs its own plumbing as "apps" next to the games: the Linux
 * runtimes every Proton game runs inside, the Proton builds themselves, the
 * redistributables. They are in steamapps/common too, and their processes run
 * whenever any game (or just Steam) does, so indexing them makes the activity
 * "Steam Linux Runtime 3.0 (sniper)" instead of the game. The manifest carries
 * no "tool" flag, so they are told apart by their fixed names.
 */
const TOOL_NAMES = /^(steam linux runtime\b|proton\b|steamworks common redistributables\b)/i;
const TOOL_INSTALL_DIRS = /^(steamlinuxruntime|proton\b|steamworks shared$)/i;

export function isSteamToolApp(name: string, installdir: string): boolean {
  return TOOL_NAMES.test(name.trim()) || TOOL_INSTALL_DIRS.test(installdir.trim());
}

function readManifests(lib: string): SteamGame[] {
  const appsDir = path.join(lib, 'steamapps');
  let files: string[];
  try {
    files = fs.readdirSync(appsDir);
  } catch {
    return [];
  }

  const games: SteamGame[] = [];
  for (const file of files) {
    if (!file.startsWith('appmanifest_') || !file.endsWith('.acf')) continue;
    let text: string;
    try {
      text = fs.readFileSync(path.join(appsDir, file), 'utf-8');
    } catch {
      continue;
    }
    const manifest = parseAppManifest(text);
    if (!manifest || !manifest.fullyInstalled) continue;
    if (isSteamToolApp(manifest.name, manifest.installdir)) continue;
    games.push({
      appId: manifest.appId,
      name: manifest.name,
      installDir: path.join(appsDir, 'common', manifest.installdir),
    });
  }
  return games;
}

/** Drop the index cache (test hook; also used after library changes). */
export function resetSteamIndexCache(): void {
  indexCache = null;
  inflightIndexPromise = null;
  rootsCache = null;
  accountIdCache = null;
  realpathCache.clear();
}

async function libraryPathsForRootAsync(root: string): Promise<string[]> {
  const vdfPath = path.join(root, 'steamapps', 'libraryfolders.vdf');
  let libs: string[] = [];
  try {
    libs = parseLibraryFoldersVdf(await fs.promises.readFile(vdfPath, 'utf-8'));
  } catch {
    // No vdf — the root is the only library
  }

  const resolved: string[] = [];
  const seen = new Set<string>();
  for (const lib of [...libs, root]) {
    let real: string;
    try {
      real = await fs.promises.realpath(lib);
    } catch {
      continue;
    }
    if (!seen.has(real)) {
      seen.add(real);
      resolved.push(real);
    }
  }
  return resolved;
}

async function readManifestsAsync(lib: string): Promise<SteamGame[]> {
  const appsDir = path.join(lib, 'steamapps');
  let files: string[];
  try {
    files = await fs.promises.readdir(appsDir);
  } catch {
    return [];
  }

  const acfFiles = files.filter((f) => f.startsWith('appmanifest_') && f.endsWith('.acf'));
  const games: SteamGame[] = [];
  for (const file of acfFiles) {
    let text: string;
    try {
      text = await fs.promises.readFile(path.join(appsDir, file), 'utf-8');
    } catch {
      continue;
    }
    const manifest = parseAppManifest(text);
    if (!manifest || !manifest.fullyInstalled) continue;
    if (isSteamToolApp(manifest.name, manifest.installdir)) continue;
    games.push({
      appId: manifest.appId,
      name: manifest.name,
      installDir: path.join(appsDir, 'common', manifest.installdir),
    });
  }
  return games;
}

/**
 * Non-blocking version of `loadSteamIndex` for periodic polling on the Electron
 * main thread so reading dozens/hundreds of Steam `.acf` manifests never freezes
 * UI input or window compositing.
 */
export async function loadSteamIndexAsync(roots?: string[], force = false): Promise<SteamGame[]> {
  if (!force && indexCache && Date.now() - indexCache.at < INDEX_TTL_MS) {
    return indexCache.games;
  }
  if (!roots && !force && inflightIndexPromise) {
    return inflightIndexPromise;
  }

  const work = (async (): Promise<SteamGame[]> => {
    const effectiveRoots = roots ?? getSteamRoots();
    const games: SteamGame[] = [];
    const seenAppIds = new Set<number>();
    for (const root of effectiveRoots) {
      const libs = await libraryPathsForRootAsync(root);
      for (const lib of libs) {
        const manifests = await readManifestsAsync(lib);
        for (const game of manifests) {
          if (seenAppIds.has(game.appId)) continue;
          seenAppIds.add(game.appId);
          games.push(game);
        }
      }
    }
    indexCache = { at: Date.now(), games };
    await primeSteamRealpathCacheAsync(games.map((g) => g.installDir));
    return games;
  })();

  if (!roots && !force) {
    inflightIndexPromise = work;
    work.finally(() => {
      if (inflightIndexPromise === work) inflightIndexPromise = null;
    });
  }

  return work;
}

/**
 * All installed Steam games across every library of every root.
 * Cached for 60 seconds — a poll every 15s reuses the index instead of
 * re-reading manifests, while installs/uninstalls still show up within a
 * minute. Pass force=true to bypass.
 */
export function loadSteamIndex(roots?: string[], force = false): SteamGame[] {
  if (!force && indexCache && Date.now() - indexCache.at < INDEX_TTL_MS) {
    return indexCache.games;
  }

  const effectiveRoots = roots ?? getSteamRoots();
  const games: SteamGame[] = [];
  const seenAppIds = new Set<number>();
  for (const root of effectiveRoots) {
    for (const lib of libraryPathsForRoot(root)) {
      for (const game of readManifests(lib)) {
        if (seenAppIds.has(game.appId)) continue; // Same library via two roots
        seenAppIds.add(game.appId);
        games.push(game);
      }
    }
  }

  indexCache = { at: Date.now(), games };
  return games;
}

// ─── Matching ───────────────────────────────────────────────────────────────

const REALPATH_CACHE_TTL_MS = 60_000;
const MAX_REALPATH_CACHE_ENTRIES = 1024;
const realpathCache = new Map<string, { at: number; real: string | null }>();

function normalizePathForPrefix(p: string): string {
  const slashed = p.replace(/\\/g, '/').toLowerCase();
  return slashed.length > 1 ? slashed.replace(/\/+$/, '') : slashed;
}

function writeRealpathCache(key: string, real: string | null, now: number): void {
  if (realpathCache.size >= MAX_REALPATH_CACHE_ENTRIES && !realpathCache.has(key)) {
    const oldestKey = realpathCache.keys().next().value;
    if (oldestKey !== undefined) realpathCache.delete(oldestKey);
  }
  realpathCache.set(key, { at: now, real });
}

function cachedRealpath(p: string): string | null {
  const now = Date.now();
  const hit = realpathCache.get(p);
  if (hit && now - hit.at < REALPATH_CACHE_TTL_MS) {
    return hit.real;
  }
  let real: string | null = null;
  try {
    real = normalizePathForPrefix(fs.realpathSync(p));
  } catch {
    real = null;
  }
  writeRealpathCache(p, real, now);
  return real;
}

/**
 * Asynchronously warms the `realpath` cache for a batch of paths (game install
 * dirs and running process executables) so `findSteamGameForProcess` never
 * executes synchronous `fs.realpathSync` syscalls on the Electron main thread.
 */
export async function primeSteamRealpathCacheAsync(paths: readonly string[]): Promise<void> {
  const now = Date.now();
  const pending: string[] = [];
  const seen = new Set<string>();
  for (const p of paths) {
    if (!p || seen.has(p)) continue;
    seen.add(p);
    const hit = realpathCache.get(p);
    if (hit && now - hit.at < REALPATH_CACHE_TTL_MS) continue;
    pending.push(p);
  }
  if (pending.length === 0) return;

  const CHUNK_SIZE = 24;
  for (let i = 0; i < pending.length; i += CHUNK_SIZE) {
    const chunk = pending.slice(i, i + CHUNK_SIZE);
    await Promise.all(
      chunk.map(async (p) => {
        let real: string | null = null;
        try {
          real = normalizePathForPrefix(await fs.promises.realpath(p));
        } catch {
          real = null;
        }
        writeRealpathCache(p, real, Date.now());
      }),
    );
  }
}

function isPrefixMatch(normExe: string, normDir: string): boolean {
  return normDir.length > 0 && (normExe === normDir || normExe.startsWith(normDir === '/' ? '/' : `${normDir}/`));
}

/**
 * The installed Steam game whose install directory contains the running
 * process' executable — native and Proton alike. Returns null when the exe
 * path is unavailable or belongs to no install directory.
 */
export function findSteamGameForProcess(exe: string | null, games: SteamGame[]): SteamGame | null {
  if (!exe || games.length === 0) return null;
  const normExe = normalizePathForPrefix(exe);
  for (const game of games) {
    if (isPrefixMatch(normExe, normalizePathForPrefix(game.installDir))) {
      return game;
    }
  }
  // Symlink / junction fallback: resolve `exe` at most ONCE across all games,
  // hitting the async-warmed TTL cache so steady-state polls do zero syscalls.
  const realExe = cachedRealpath(exe);
  if (!realExe) return null;
  for (const game of games) {
    const realDir = cachedRealpath(game.installDir);
    if (realDir && isPrefixMatch(realExe, realDir)) {
      return game;
    }
  }
  return null;
}

/** `SteamLaunch AppId=<id>` as Steam writes it on the command line of the `reaper` process that supervises a game. */
const STEAM_LAUNCH = /(?:^|\s)SteamLaunch\s+AppId=(\d+)(?=\s|$)/;

/**
 * The installed game Steam launched, read from the launch command of its
 * supervising `reaper` process. Every game Steam starts, native or Proton,
 * runs under one, and it names the app id outright: the game's own processes
 * (a wine binary inside the Proton directory) say nothing about it. Null when
 * the command line is no launch, or names an app that is not in `games`.
 */
export function findSteamGameForLaunch(cmdline: string, games: SteamGame[]): SteamGame | null {
  const match = STEAM_LAUNCH.exec(cmdline);
  if (!match) return null;
  const appId = Number(match[1]);
  return games.find((game) => game.appId === appId) ?? null;
}
