import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: {
    getVersion: () => '1.3.0',
    quit: vi.fn(),
  },
}));

import {
  compareSemver,
  expectedAssetSuffixes,
  isTrustedReleaseDownloadUrl,
  parseSemver,
  resolveLinuxInstallCommand,
  selectLinuxReleaseCandidate,
} from './linuxPackageUpdater';

describe('linuxPackageUpdater helpers', () => {
  it('compares stable and prerelease semver versions accurately', () => {
    expect(parseSemver('v1.3.0-alpha.2')).toEqual({
      major: 1,
      minor: 3,
      patch: 0,
      prerelease: ['alpha', '2'],
    });
    expect(compareSemver('1.3.1', '1.3.0')).toBeGreaterThan(0);
    expect(compareSemver('1.3.0', '1.3.0-alpha.5')).toBeGreaterThan(0);
    expect(compareSemver('1.3.0-alpha.10', '1.3.0-alpha.2')).toBeGreaterThan(0);
    expect(compareSemver('1.3.0', '1.3.0')).toBe(0);
    expect(compareSemver('1.2.9', '1.3.0')).toBeLessThan(0);
  });

  it('validates only HTTPS GitHub release download hosts', () => {
    expect(
      isTrustedReleaseDownloadUrl(
        'https://github.com/RichardDavid7/balacopapo/releases/download/v1.3.1/Balacopapo-1.3.1-linux-amd64.deb',
      ),
    ).toBe(true);
    expect(
      isTrustedReleaseDownloadUrl('https://objects.githubusercontent.com/some-asset'),
    ).toBe(true);
    expect(isTrustedReleaseDownloadUrl('http://github.com/RichardDavid7/balacopapo/file.deb')).toBe(false);
    expect(isTrustedReleaseDownloadUrl('https://evil.example/Balacopapo-1.3.1-linux-amd64.deb')).toBe(false);
  });

  it('selects the matching .deb or .rpm asset and respects stable/alpha channels', () => {
    const releases = [
      {
        tag_name: 'v1.4.0-alpha.1',
        draft: false,
        prerelease: true,
        assets: [
          {
            name: 'Balacopapo-1.4.0-alpha.1-linux-amd64.deb',
            browser_download_url:
              'https://github.com/RichardDavid7/balacopapo/releases/download/v1.4.0-alpha.1/Balacopapo-1.4.0-alpha.1-linux-amd64.deb',
            size: 90_000_000,
          },
          {
            name: 'Balacopapo-1.4.0-alpha.1-linux-x86_64.rpm',
            browser_download_url:
              'https://github.com/RichardDavid7/balacopapo/releases/download/v1.4.0-alpha.1/Balacopapo-1.4.0-alpha.1-linux-x86_64.rpm',
            size: 91_000_000,
          },
        ],
      },
      {
        tag_name: 'v1.3.1',
        draft: false,
        prerelease: false,
        assets: [
          {
            name: 'Balacopapo-1.3.1-linux-amd64.deb',
            browser_download_url:
              'https://github.com/RichardDavid7/balacopapo/releases/download/v1.3.1/Balacopapo-1.3.1-linux-amd64.deb',
            size: 88_000_000,
          },
          {
            name: 'Balacopapo-1.3.1-linux-x86_64.rpm',
            browser_download_url:
              'https://github.com/RichardDavid7/balacopapo/releases/download/v1.3.1/Balacopapo-1.3.1-linux-x86_64.rpm',
            size: 89_000_000,
          },
        ],
      },
    ];

    const stableDeb = selectLinuxReleaseCandidate(releases, {
      currentVersion: '1.3.0',
      format: 'deb',
      arch: 'x64',
      allowPrerelease: false,
      allowDowngrade: false,
    });
    expect(stableDeb?.version).toBe('1.3.1');
    expect(stableDeb?.assetName).toBe('Balacopapo-1.3.1-linux-amd64.deb');

    const alphaRpm = selectLinuxReleaseCandidate(releases, {
      currentVersion: '1.3.1',
      format: 'rpm',
      arch: 'x64',
      allowPrerelease: true,
      allowDowngrade: false,
    });
    expect(alphaRpm?.version).toBe('1.4.0-alpha.1');
    expect(alphaRpm?.assetName).toBe('Balacopapo-1.4.0-alpha.1-linux-x86_64.rpm');

    const upToDate = selectLinuxReleaseCandidate(releases, {
      currentVersion: '1.3.1',
      format: 'deb',
      arch: 'x64',
      allowPrerelease: false,
      allowDowngrade: false,
    });
    expect(upToDate).toBeNull();
  });

  it('resolves pkexec install commands for apt-get/dpkg and dnf/zypper/rpm', () => {
    expect(expectedAssetSuffixes('deb', 'x64')).toContain('-linux-amd64.deb');
    expect(expectedAssetSuffixes('rpm', 'x64')).toContain('-linux-x86_64.rpm');

    const aptCmd = resolveLinuxInstallCommand('deb', '/tmp/balacopapo.deb', (p) =>
      p === '/usr/bin/pkexec' || p === '/usr/bin/apt-get',
    );
    expect(aptCmd).toEqual({
      bin: '/usr/bin/pkexec',
      args: ['/usr/bin/apt-get', 'install', '-y', '--allow-downgrades', '/tmp/balacopapo.deb'],
    });

    const dnfCmd = resolveLinuxInstallCommand('rpm', '/tmp/balacopapo.rpm', (p) =>
      p === '/usr/bin/pkexec' || p === '/usr/bin/dnf',
    );
    expect(dnfCmd).toEqual({
      bin: '/usr/bin/pkexec',
      args: ['/usr/bin/dnf', 'install', '-y', '/tmp/balacopapo.rpm'],
    });

    const noPkexec = resolveLinuxInstallCommand('deb', '/tmp/balacopapo.deb', () => false);
    expect(noPkexec).toBeNull();
  });
});
