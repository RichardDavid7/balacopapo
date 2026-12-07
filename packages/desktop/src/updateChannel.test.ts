import { describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createRequire } from 'module';
import { GitHubProvider } from 'electron-updater/out/providers/GitHubProvider';
import {
  applyUpdaterChannel,
  defaultUpdateChannelForVersion,
  loadUpdateChannel,
  parseUpdateChannelFile,
  resolveUpdaterSettings,
  saveUpdateChannel,
  type UpdaterChannelTarget,
} from './updateChannel';

const desktopRequire = createRequire(__filename);
const electronUpdaterRequire = createRequire(desktopRequire.resolve('electron-updater'));
const { HttpError } = electronUpdaterRequire('builder-util-runtime') as {
  HttpError: new (statusCode: number, message?: string) => Error;
};
const semver = electronUpdaterRequire('semver') as {
  parse: (version: string) => unknown;
};

vi.mock('electron', () => ({
  app: {
    getPath: () => '/nonexistent-userdata',
    getVersion: () => '1.0.0',
  },
}));

describe('updateChannel', () => {
  it('defaults to alpha when running an alpha/beta/rc build and stable for final releases', () => {
    expect(defaultUpdateChannelForVersion('0.24.1-alpha')).toBe('alpha');
    expect(defaultUpdateChannelForVersion('1.2.0-rc.1')).toBe('alpha');
    expect(defaultUpdateChannelForVersion('1.2.0')).toBe('stable');
  });

  it('persists and reloads the chosen update channel cleanly', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bp-upd-ch-'));
    const file = path.join(tmpDir, 'update-channel.json');
    try {
      expect(loadUpdateChannel(file, '1.0.0')).toBe('stable');
      saveUpdateChannel('alpha', file);
      expect(loadUpdateChannel(file, '1.0.0')).toBe('alpha');
      saveUpdateChannel('stable', file);
      expect(loadUpdateChannel(file, '0.24.1-alpha')).toBe('stable');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('falls back safely on corrupted JSON', () => {
    expect(parseUpdateChannelFile('{not-json', 'stable')).toBe('stable');
    expect(parseUpdateChannelFile('{"channel":"nightly"}', 'alpha')).toBe('alpha');
  });

  describe('resolveUpdaterSettings', () => {
    it('configures alpha channel with allowPrerelease=true and allowDowngrade=false', () => {
      expect(resolveUpdaterSettings('alpha', '1.5.4')).toEqual({
        channel: 'alpha',
        allowPrerelease: true,
        allowDowngrade: false,
      });
      expect(resolveUpdaterSettings('alpha', '1.5.3-alpha')).toEqual({
        channel: 'alpha',
        allowPrerelease: true,
        allowDowngrade: false,
      });
    });

    it('configures stable channel with channel=latest, allowPrerelease=false, and allowDowngrade only from prerelease builds', () => {
      expect(resolveUpdaterSettings('stable', '1.5.4')).toEqual({
        channel: 'latest',
        allowPrerelease: false,
        allowDowngrade: false,
      });
      expect(resolveUpdaterSettings('stable', '1.5.3-alpha')).toEqual({
        channel: 'latest',
        allowPrerelease: false,
        allowDowngrade: true,
      });
      expect(resolveUpdaterSettings('stable', '1.5.3-beta.1')).toEqual({
        channel: 'latest',
        allowPrerelease: false,
        allowDowngrade: true,
      });
      expect(resolveUpdaterSettings('stable', '1.5.3-rc.2')).toEqual({
        channel: 'latest',
        allowPrerelease: false,
        allowDowngrade: true,
      });
    });
  });

  describe('applyUpdaterChannel', () => {
    function createUpdaterDouble(currentVersion: string) {
      let internalChannel: string | null = null;
      const setFeedURL = vi.fn();
      const updater: UpdaterChannelTarget & {
        currentVersion: unknown;
        fullChangelog: boolean;
      } = {
        get channel() {
          return internalChannel;
        },
        set channel(value: string | null) {
          internalChannel = value;
          // Mirror electron-updater AppUpdater.set channel side effect:
          // setting .channel mutates allowDowngrade = true.
          updater.allowDowngrade = true;
        },
        allowPrerelease: false,
        allowDowngrade: false,
        setFeedURL,
        currentVersion: semver.parse(currentVersion),
        fullChangelog: false,
      };
      return { updater, setFeedURL };
    }

    it('sets channel=alpha and restores allowDowngrade=false after channel setter side effect', () => {
      const { updater, setFeedURL } = createUpdaterDouble('1.5.4');
      const applied = applyUpdaterChannel(updater, 'alpha', '1.5.4');

      expect(applied).toEqual({
        channel: 'alpha',
        allowPrerelease: true,
        allowDowngrade: false,
      });
      expect(updater.channel).toBe('alpha');
      expect(updater.allowPrerelease).toBe(true);
      expect(updater.allowDowngrade).toBe(false);
      expect(setFeedURL).toHaveBeenCalledWith({
        provider: 'github',
        owner: 'RichardDavid7',
        repo: 'balacopapo',
      });
    });

    it('allows downgrade back to stable only when currently running a prerelease build', () => {
      const stableBuild = createUpdaterDouble('1.5.4');
      applyUpdaterChannel(stableBuild.updater, 'stable', '1.5.4');
      expect(stableBuild.updater.channel).toBe('latest');
      expect(stableBuild.updater.allowPrerelease).toBe(false);
      expect(stableBuild.updater.allowDowngrade).toBe(false);

      const alphaBuild = createUpdaterDouble('1.5.3-alpha');
      applyUpdaterChannel(alphaBuild.updater, 'stable', '1.5.3-alpha');
      expect(alphaBuild.updater.channel).toBe('latest');
      expect(alphaBuild.updater.allowPrerelease).toBe(false);
      expect(alphaBuild.updater.allowDowngrade).toBe(true);
    });

    it('keeps packaged feed safely if setFeedURL throws and still enforces allowDowngrade', () => {
      const { updater } = createUpdaterDouble('1.5.4');
      updater.setFeedURL = () => {
        throw new Error('packaged feed locked');
      };
      expect(() => applyUpdaterChannel(updater, 'alpha', '1.5.4')).not.toThrow();
      expect(updater.channel).toBe('alpha');
      expect(updater.allowPrerelease).toBe(true);
      expect(updater.allowDowngrade).toBe(false);
    });
  });

  describe('GitHubProvider integration', () => {
    function buildAtomFeed(tags: string[]): string {
      const entries = tags
        .map(
          (tag) => `
  <entry>
    <id>tag:github.com,2008:Repository/1/${tag}</id>
    <updated>2026-12-07T08:50:00Z</updated>
    <link rel="alternate" type="text/html" href="https://github.com/RichardDavid7/balacopapo/releases/tag/${tag}"/>
    <title>Balacopapo ${tag}</title>
    <content type="html"></content>
  </entry>`,
        )
        .join('');
      return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="en-US">
  <title>Release notes from balacopapo</title>${entries}
</feed>`;
    }

    function createProvider(
      updater: UpdaterChannelTarget & { currentVersion: unknown; fullChangelog: boolean },
      routes: Record<string, string>,
      platform: 'win32' | 'linux' = 'win32',
    ) {
      const requestedPaths: string[] = [];
      const executor = {
        request: vi.fn(async (options: { path?: string }) => {
          const reqPath = options.path ?? '';
          requestedPaths.push(reqPath);
          if (reqPath in routes) {
            return routes[reqPath];
          }
          throw new HttpError(404, `Not Found: ${reqPath}`);
        }),
      };

      const provider = new GitHubProvider(
        { provider: 'github', owner: 'RichardDavid7', repo: 'balacopapo' },
        updater as never,
        {
          isUseMultipleRangeRequest: false,
          platform,
          executor: executor as never,
        },
      );
      return { provider, requestedPaths };
    }

    function createMockUpdater(version: string) {
      let internalChannel: string | null = null;
      const updater: UpdaterChannelTarget & {
        currentVersion: unknown;
        fullChangelog: boolean;
      } = {
        get channel() {
          return internalChannel;
        },
        set channel(value: string | null) {
          internalChannel = value;
          updater.allowDowngrade = true;
        },
        allowPrerelease: false,
        allowDowngrade: false,
        setFeedURL: vi.fn(),
        currentVersion: semver.parse(version),
        fullChangelog: false,
      };
      return updater;
    }

    it('resolves stable latest.yml via /releases/latest on stable channel', async () => {
      const updater = createMockUpdater('1.5.1');
      applyUpdaterChannel(updater, 'stable', '1.5.1');

      const { provider, requestedPaths } = createProvider(updater, {
        '/RichardDavid7/balacopapo/releases.atom': buildAtomFeed(['v1.5.5-alpha', 'v1.5.4']),
        '/RichardDavid7/balacopapo/releases/latest': JSON.stringify({ tag_name: 'v1.5.4' }),
        '/RichardDavid7/balacopapo/releases/download/v1.5.4/latest.yml':
          'version: 1.5.4\npath: Balacopapo-1.5.4-win-x64.exe\nsha512: abc\n',
      });

      const info = await provider.getLatestVersion();
      expect(info.version).toBe('1.5.4');
      expect(info.tag).toBe('v1.5.4');
      expect(requestedPaths).toContain('/RichardDavid7/balacopapo/releases/download/v1.5.4/latest.yml');
    });

    it('resolves alpha prereleases with alpha.yml and alpha-linux.yml on alpha channel', async () => {
      const updaterWin = createMockUpdater('1.5.1');
      applyUpdaterChannel(updaterWin, 'alpha', '1.5.1');

      const win = createProvider(
        updaterWin,
        {
          '/RichardDavid7/balacopapo/releases.atom': buildAtomFeed(['v1.5.5-alpha', 'v1.5.4', 'v1.5.3-alpha']),
          '/RichardDavid7/balacopapo/releases/download/v1.5.5-alpha/alpha.yml':
            'version: 1.5.5-alpha\npath: Balacopapo-1.5.5-alpha-win-x64.exe\nsha512: win\n',
        },
        'win32',
      );
      const winInfo = await win.provider.getLatestVersion();
      expect(winInfo.version).toBe('1.5.5-alpha');
      expect(win.requestedPaths).toEqual([
        '/RichardDavid7/balacopapo/releases.atom',
        '/RichardDavid7/balacopapo/releases/download/v1.5.5-alpha/alpha.yml',
      ]);

      const updaterLinux = createMockUpdater('1.5.1');
      applyUpdaterChannel(updaterLinux, 'alpha', '1.5.1');
      const linux = createProvider(
        updaterLinux,
        {
          '/RichardDavid7/balacopapo/releases.atom': buildAtomFeed(['v1.5.5-alpha', 'v1.5.4']),
          '/RichardDavid7/balacopapo/releases/download/v1.5.5-alpha/alpha-linux.yml':
            'version: 1.5.5-alpha\npath: Balacopapo-1.5.5-alpha-linux-x86_64.AppImage\nsha512: lin\n',
        },
        'linux',
      );
      const linuxInfo = await linux.provider.getLatestVersion();
      expect(linuxInfo.version).toBe('1.5.5-alpha');
      expect(linux.requestedPaths).toEqual([
        '/RichardDavid7/balacopapo/releases.atom',
        '/RichardDavid7/balacopapo/releases/download/v1.5.5-alpha/alpha-linux.yml',
      ]);
    });

    it('does not fail with ERR_UPDATER_NO_PUBLISHED_VERSIONS on alpha channel when latest feed entry is stable', async () => {
      const feed = buildAtomFeed(['v1.5.4', 'v1.5.3-alpha', 'v1.5.2-alpha', 'v1.5.1']);
      const routes = {
        '/RichardDavid7/balacopapo/releases.atom': feed,
        '/RichardDavid7/balacopapo/releases/download/v1.5.4/alpha.yml':
          'version: 1.5.4\npath: Balacopapo-1.5.4-win-x64.exe\nsha512: abc\n',
        '/RichardDavid7/balacopapo/releases/download/v1.5.4/latest.yml':
          'version: 1.5.4\npath: Balacopapo-1.5.4-win-x64.exe\nsha512: abc\n',
      };

      // Verify old buggy configuration (channel='latest', allowPrerelease=true) reproduces the bug
      const buggyUpdater = createMockUpdater('1.5.1');
      buggyUpdater.channel = 'latest';
      buggyUpdater.allowPrerelease = true;
      const buggy = createProvider(buggyUpdater, routes);
      await expect(buggy.provider.getLatestVersion()).rejects.toThrow(/No published versions on GitHub/);

      // Verify fixed applyUpdaterChannel('alpha') succeeds cleanly (including fallback to latest.yml)
      const fixedUpdater = createMockUpdater('1.5.1');
      applyUpdaterChannel(fixedUpdater, 'alpha', '1.5.1');
      const fixed = createProvider(fixedUpdater, {
        '/RichardDavid7/balacopapo/releases.atom': feed,
        '/RichardDavid7/balacopapo/releases/download/v1.5.4/latest.yml':
          'version: 1.5.4\npath: Balacopapo-1.5.4-win-x64.exe\nsha512: abc\n',
      });
      const info = await fixed.provider.getLatestVersion();
      expect(info.version).toBe('1.5.4');
    });
  });
});
