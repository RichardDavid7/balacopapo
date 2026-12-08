import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  findSteamGameForLaunch,
  findSteamGameForProcess,
  getActiveSteamAccountId,
  getSteamRoots,
  loadSteamIndex,
  parseAppManifest,
  parseLibraryFoldersVdf,
  parseLinuxSteamRegistryRunningAppId,
  parseLoginUsersVdf,
  parseWinSteamActiveUserReg,
  parseWinSteamRunningAppsReg,
  resetSteamIndexCache,
  steam64ToAccountId,
} from './steamGames';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.restoreAllMocks();
  resetSteamIndexCache();
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Steam VDF/ACF & library discovery', () => {
  it('parses libraryfolders.vdf and appmanifest_*.acf while excluding Steam tools', () => {
    const root = makeTempDir('bs-steam-lib-');
    const steamapps = path.join(root, 'steamapps');
    const gameDir = path.join(steamapps, 'common', 'Counter-Strike Global Offensive');
    fs.mkdirSync(gameDir, { recursive: true });
    fs.writeFileSync(
      path.join(steamapps, 'libraryfolders.vdf'),
      `"libraryfolders"\n{\n\t"0"\n\t{\n\t\t"path"\t\t"${root.replace(/\\/g, '\\\\')}"\n\t}\n}\n`,
    );
    fs.writeFileSync(
      path.join(steamapps, 'appmanifest_730.acf'),
      `"AppState"\n{\n\t"appid"\t\t"730"\n\t"name"\t\t"Counter-Strike 2"\n\t"StateFlags"\t\t"4"\n\t"installdir"\t\t"Counter-Strike Global Offensive"\n}\n`,
    );
    fs.writeFileSync(
      path.join(steamapps, 'appmanifest_228980.acf'),
      `"AppState"\n{\n\t"appid"\t\t"228980"\n\t"name"\t\t"Steamworks Common Redistributables"\n\t"StateFlags"\t\t"4"\n\t"installdir"\t\t"Steamworks Shared"\n}\n`,
    );

    const libs = parseLibraryFoldersVdf(fs.readFileSync(path.join(steamapps, 'libraryfolders.vdf'), 'utf8'));
    expect(libs).toEqual([root]);

    const parsed = parseAppManifest(fs.readFileSync(path.join(steamapps, 'appmanifest_730.acf'), 'utf8'));
    expect(parsed).toEqual({
      appId: 730,
      name: 'Counter-Strike 2',
      installdir: 'Counter-Strike Global Offensive',
      fullyInstalled: true,
    });

    const games = loadSteamIndex([root], true);
    expect(games).toHaveLength(1);
    expect(games[0]).toMatchObject({ appId: 730, name: 'Counter-Strike 2' });

    const exe = path.join(gameDir, 'game', 'bin', 'win64', 'cs2.exe');
    expect(findSteamGameForProcess(exe, games)?.appId).toBe(730);
    expect(findSteamGameForLaunch('reaper SteamLaunch AppId=730 -- cs2.exe', games)?.appId).toBe(730);
  });

  it('discovers Steam roots for Linux, macOS, and Windows synthetic paths', () => {
    const fakeHome = makeTempDir('bs-steam-roots-');
    const linuxRoot = path.join(fakeHome, '.local', 'share', 'Steam');
    const macRoot = path.join(fakeHome, 'Library', 'Application Support', 'Steam');
    const winRoot = makeTempDir('bs-win-steam-');
    fs.mkdirSync(linuxRoot, { recursive: true });
    fs.mkdirSync(macRoot, { recursive: true });

    expect(getSteamRoots(fakeHome, 'linux')).toContain(fs.realpathSync(linuxRoot));
    expect(getSteamRoots(fakeHome, 'darwin')).toContain(fs.realpathSync(macRoot));
    expect(getSteamRoots(fakeHome, 'win32', [winRoot])).toContain(fs.realpathSync(winRoot));
  });

  it('matches install directories across Windows, POSIX, and mixed path separators without prefix collisions', () => {
    const games = [
      {
        appId: 730,
        name: 'Counter-Strike 2',
        installDir: 'C:\\Steam\\steamapps\\common\\Counter-Strike Global Offensive',
      },
      {
        appId: 70,
        name: 'Half-Life',
        installDir: '/home/player/.local/share/Steam/steamapps/common/Half-Life',
      },
      {
        appId: 570,
        name: 'Dota 2',
        installDir: 'C:/Steam/steamapps/common/dota 2 beta/',
      },
    ];

    // Windows backslash paths (must work on Linux/macOS CI too)
    expect(
      findSteamGameForProcess(
        'C:\\Steam\\steamapps\\common\\Counter-Strike Global Offensive\\game\\bin\\win64\\cs2.exe',
        games,
      )?.appId,
    ).toBe(730);

    // POSIX paths
    expect(
      findSteamGameForProcess(
        '/home/player/.local/share/Steam/steamapps/common/Half-Life/hl_linux',
        games,
      )?.appId,
    ).toBe(70);

    // Mixed forward/backslash paths (e.g. Windows Registry SteamPath + exe path)
    expect(
      findSteamGameForProcess(
        'C:\\Steam\\steamapps\\common\\dota 2 beta\\game\\bin\\win64\\dota2.exe',
        games,
      )?.appId,
    ).toBe(570);

    // Must not collide on partial directory name prefixes
    expect(
      findSteamGameForProcess(
        '/home/player/.local/share/Steam/steamapps/common/Half-Life 2/hl2_linux',
        games,
      ),
    ).toBeNull();
  });
});

describe('Steam accountId & running app registry parsers', () => {
  it('converts Steam64 IDs to Steam32 accountIds', () => {
    expect(steam64ToAccountId('76561198000000000')).toBe('39734272');
    expect(steam64ToAccountId('invalid')).toBeNull();
    expect(steam64ToAccountId('100')).toBeNull();
  });

  it('parses loginusers.vdf preferring MostRecent user and falling back to latest Timestamp', () => {
    const vdfMostRecent = `"users"
{
  "76561198000000001"
  {
    "AccountName" "older"
    "MostRecent" "0"
    "Timestamp" "1700000900"
  }
  "76561198000000000"
  {
    "AccountName" "active"
    "MostRecent" "1"
    "Timestamp" "1700000100"
  }
}`;
    expect(parseLoginUsersVdf(vdfMostRecent)).toBe('39734272');

    const vdfByTimestamp = `"users"
{
  "76561198000000001"
  {
    "AccountName" "older"
    "Timestamp" "1700000100"
  }
  "76561198000000002"
  {
    "AccountName" "newer"
    "Timestamp" "1700000900"
  }
}`;
    expect(parseLoginUsersVdf(vdfByTimestamp)).toBe('39734274');
  });

  it('resolves getActiveSteamAccountId from winActiveUser or loginusers.vdf', () => {
    const root = makeTempDir('bs-steam-account-');
    fs.mkdirSync(path.join(root, 'config'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'config', 'loginusers.vdf'),
      `"users"\n{\n  "76561198000000000"\n  {\n    "MostRecent" "1"\n  }\n}\n`,
    );

    expect(getActiveSteamAccountId([root], '999999')).toBe('999999');
    expect(getActiveSteamAccountId([root], null)).toBe('39734272');
  });

  it('parses Windows Registry ActiveUser (hex, decimal, and 0x0 logged-out)', () => {
    expect(
      parseWinSteamActiveUserReg(
        'HKEY_CURRENT_USER\\Software\\Valve\\Steam\\ActiveProcess\r\n    ActiveUser    REG_DWORD    0x25e4c00\r\n',
      ),
    ).toBe('39734272');
    expect(
      parseWinSteamActiveUserReg(
        'HKEY_CURRENT_USER\\Software\\Valve\\Steam\\ActiveProcess\r\n    ActiveUser    REG_DWORD    123456\r\n',
      ),
    ).toBe('123456');
    expect(
      parseWinSteamActiveUserReg(
        'HKEY_CURRENT_USER\\Software\\Valve\\Steam\\ActiveProcess\r\n    ActiveUser    REG_DWORD    0x0\r\n',
      ),
    ).toBeNull();
  });

  it('parses Windows Registry Apps Running=1 and Linux registry.vdf RunningAppID', () => {
    const winStdout = [
      'HKEY_CURRENT_USER\\Software\\Valve\\Steam\\Apps\\730',
      '    Running    REG_DWORD    0x1',
      '',
      'HKEY_CURRENT_USER\\Software\\Valve\\Steam\\Apps\\570',
      '    Running    REG_DWORD    0x0',
      '',
      'HKEY_CURRENT_USER\\Software\\Valve\\Steam\\Apps\\1091500',
      '    Running    REG_DWORD    1',
    ].join('\r\n');
    expect(parseWinSteamRunningAppsReg(winStdout)).toEqual([730, 1091500]);

    const linuxRegistry = `"Registry"
{
  "HKCU"
  {
    "Software"
    {
      "Valve"
      {
        "Steam"
        {
          "RunningAppID" "730"
        }
      }
    }
  }
}`;
    expect(parseLinuxSteamRegistryRunningAppId(linuxRegistry)).toBe(730);
    expect(parseLinuxSteamRegistryRunningAppId('"RunningAppID" "0"')).toBeNull();
  });

  it('caches default-argument getSteamRoots and getActiveSteamAccountId, invalidates on resetSteamIndexCache, and never caches custom args', () => {
    // 1. Default-arg getSteamRoots caches realpathSync within TTL and resetSteamIndexCache invalidates it
    const realpathSpy = vi.spyOn(fs, 'realpathSync');
    getSteamRoots();
    const afterFirstCall = realpathSpy.mock.calls.length;
    expect(afterFirstCall).toBeGreaterThan(0);

    getSteamRoots();
    expect(realpathSpy.mock.calls.length).toBe(afterFirstCall);

    resetSteamIndexCache();
    getSteamRoots();
    expect(realpathSpy.mock.calls.length).toBeGreaterThan(afterFirstCall);
    realpathSpy.mockRestore();

    // 2. Custom-arg getSteamRoots(fakeHome, 'linux') always bypasses cache
    const fakeHome = makeTempDir('bs-steam-uncached-');
    expect(getSteamRoots(fakeHome, 'linux')).toEqual([]);
    const linuxRoot = path.join(fakeHome, '.local', 'share', 'Steam');
    fs.mkdirSync(linuxRoot, { recursive: true });
    expect(getSteamRoots(fakeHome, 'linux')).toContain(fs.realpathSync(linuxRoot));

    // 3. Default-arg getActiveSteamAccountId caches loginusers.vdf reads and resets on resetSteamIndexCache
    const fakeRoot = makeTempDir('bs-steam-acct-cache-');
    fs.mkdirSync(path.join(fakeRoot, 'config'), { recursive: true });
    const loginUsersPath = path.join(fakeRoot, 'config', 'loginusers.vdf');
    fs.writeFileSync(
      loginUsersPath,
      `"users"\n{\n  "76561198000000000"\n  {\n    "MostRecent" "1"\n  }\n}\n`,
    );

    resetSteamIndexCache();
    let returnedOnce = false;
    vi.spyOn(fs, 'realpathSync').mockImplementation(() => {
      if (!returnedOnce) {
        returnedOnce = true;
        return fakeRoot;
      }
      throw new Error('ENOENT');
    });
    const readSpy = vi.spyOn(fs, 'readFileSync');

    expect(getActiveSteamAccountId()).toBe('39734272');
    const readsAfterFirst = readSpy.mock.calls.length;
    expect(readsAfterFirst).toBe(1);

    // Update file on disk: default-arg call stays cached; custom-arg call reads fresh value
    fs.writeFileSync(
      loginUsersPath,
      `"users"\n{\n  "76561198000000002"\n  {\n    "MostRecent" "1"\n  }\n}\n`,
    );
    expect(getActiveSteamAccountId()).toBe('39734272');
    expect(readSpy.mock.calls.length).toBe(readsAfterFirst);
    expect(getActiveSteamAccountId([fakeRoot], null)).toBe('39734274');

    // Resetting cache causes default-arg getActiveSteamAccountId to re-read
    resetSteamIndexCache();
    returnedOnce = false;
    expect(getActiveSteamAccountId()).toBe('39734274');
  });
});
