import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: {
    getPath: () => os.tmpdir(),
    getFileIcon: vi.fn(),
  },
}));

import { __testResetGameIconCache, findGameIcon, getGameIcon, warmGameIcon } from './gameIcons';
import { resetSteamIndexCache } from './steamGames';

const tempDirs: string[] = [];
const originalPlatformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform');

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);
const VALID_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);

afterEach(() => {
  __testResetGameIconCache();
  resetSteamIndexCache();
  if (originalPlatformDescriptor) {
    Object.defineProperty(process, 'platform', originalPlatformDescriptor);
  }
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  vi.restoreAllMocks();
});

describe('gameIcons Steam librarycache resolution', () => {
  it('resolves <appId>_icon.jpg from Steam librarycache', async () => {
    const fakeHome = makeTempDir('bs-icons-1-');
    const cacheDir = path.join(fakeHome, '.local', 'share', 'Steam', 'appcache', 'librarycache');
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(path.join(cacheDir, '730_icon.jpg'), VALID_JPEG);

    const icon = await findGameIcon(
      { id: 'steam-730', name: 'Counter-Strike 2', exe: null, cmdline: '' },
      fakeHome,
    );

    expect(icon).not.toBeNull();
    expect(icon?.mime).toBe('image/jpeg');
  });

  it('resolves <appId>/icon.png and <appId>/header.jpg from modern Steam librarycache layouts', async () => {
    const fakeHomePng = makeTempDir('bs-icons-2-');
    const appDirPng = path.join(fakeHomePng, '.local', 'share', 'Steam', 'appcache', 'librarycache', '570');
    fs.mkdirSync(appDirPng, { recursive: true });
    fs.writeFileSync(path.join(appDirPng, 'icon.png'), VALID_PNG);

    const pngIcon = await findGameIcon({ id: 'steam-570', name: 'Dota 2', exe: null, cmdline: '' }, fakeHomePng);
    expect(pngIcon?.mime).toBe('image/png');

    const fakeHomeHeader = makeTempDir('bs-icons-3-');
    const appDirHeader = path.join(fakeHomeHeader, '.local', 'share', 'Steam', 'appcache', 'librarycache', '1091500');
    fs.mkdirSync(appDirHeader, { recursive: true });
    fs.writeFileSync(path.join(appDirHeader, 'header.jpg'), VALID_JPEG);

    const headerIcon = await findGameIcon(
      { id: 'steam-1091500', name: 'Cyberpunk 2077', exe: null, cmdline: '' },
      fakeHomeHeader,
    );
    expect(headerIcon?.mime).toBe('image/jpeg');
  });

  it('does not permanently cache null on win32 when target.exe is initially null', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
    const fakeHome = makeTempDir('bs-icons-win-');
    const gameDir = makeTempDir('bs-win-game-');
    const exePath = path.join(gameDir, 'MyGame.exe');
    fs.writeFileSync(exePath, Buffer.from('MZ'));
    fs.writeFileSync(path.join(gameDir, 'icon.png'), VALID_PNG);

    // Poll 1: winExePathCache has not resolved exe yet -> null, must NOT lock cache
    await warmGameIcon({ id: 'manual:mygame.exe', name: 'MyGame', exe: null, cmdline: 'MyGame.exe' }, fakeHome);
    expect(getGameIcon('MyGame')).toBeNull();

    // Poll 2: exe path is now resolved -> finds sibling icon.png and caches it
    await warmGameIcon({ id: 'manual:mygame.exe', name: 'MyGame', exe: exePath, cmdline: exePath }, fakeHome);
    const resolved = getGameIcon('MyGame');
    expect(resolved).not.toBeNull();
    expect(resolved?.mime).toBe('image/png');
  });
});
