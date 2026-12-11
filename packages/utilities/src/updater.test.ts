import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AutoUpdater,
  detectUpdateCapability,
  hasValidExecutableMagic,
  isNewerSemver,
  isTrustedGithubAssetUrl,
  parseSemver,
  parseSha256Sums,
  readBuildInfo,
  selectUpdateCandidate,
  type GithubRelease,
} from './updater.js';

const FAKE_HASH_WIN = 'a'.repeat(64);
const FAKE_HASH_LINUX = 'b'.repeat(64);

function makeWinPeBuffer(extra = 'payload'): Buffer {
  const buf = Buffer.alloc(128, 0);
  buf[0] = 0x4d; // M
  buf[1] = 0x5a; // Z
  buf.write(extra, 64, 'utf8');
  return buf;
}

function makeElfBuffer(extra = 'payload'): Buffer {
  const buf = Buffer.alloc(128, 0);
  buf[0] = 0x7f;
  buf[1] = 0x45; // E
  buf[2] = 0x4c; // L
  buf[3] = 0x46; // F
  buf.write(extra, 64, 'utf8');
  return buf;
}

describe('parseSemver & isNewerSemver', () => {
  it('interpreta versões padrão e com prefixo utilities-v', () => {
    expect(parseSemver('1.3.0')).toEqual([1, 3, 0]);
    expect(parseSemver('v1.3.1')).toEqual([1, 3, 1]);
    expect(parseSemver('utilities-v1.4.2')).toEqual([1, 4, 2]);
    expect(parseSemver('utilities-v2.0.0-alpha.1')).toEqual([2, 0, 0]);
    expect(parseSemver('v1.5.0-rc.2')).toEqual([1, 5, 0]);
  });

  it('rejeita tags inválidas ou de outros alvos', () => {
    expect(parseSemver('utilities-edge')).toBeNull();
    expect(parseSemver('desktop-v1.4.0')).toBeNull();
    expect(parseSemver('1.3')).toBeNull();
    expect(parseSemver('1.3.0.1')).toBeNull();
    expect(parseSemver('')).toBeNull();
  });

  it('compara versões corretamente', () => {
    expect(isNewerSemver('1.3.0', 'utilities-v1.3.1')).toBe(true);
    expect(isNewerSemver('1.3.0', 'v1.4.0')).toBe(true);
    expect(isNewerSemver('1.3.0', '2.0.0-alpha.1')).toBe(true);
    expect(isNewerSemver('1.3.0', 'utilities-v1.3.0')).toBe(false);
    expect(isNewerSemver('1.3.0', 'utilities-v1.2.9')).toBe(false);
    expect(isNewerSemver('1.3.0', 'utilities-edge')).toBe(false);
  });
});

describe('isTrustedGithubAssetUrl', () => {
  it('aceita URLs oficiais HTTPS do GitHub', () => {
    expect(
      isTrustedGithubAssetUrl(
        'https://github.com/RichardDavid7/balacopapo/releases/download/utilities-edge/balacopapo-utilidades-windows-x64.zip',
      ),
    ).toBe(true);
    expect(
      isTrustedGithubAssetUrl(
        'https://github.com/richarddavid7/balacopapo/releases/download/utilities-v1.4.0/SHA256SUMS-utilities.txt',
      ),
    ).toBe(true);
    expect(
      isTrustedGithubAssetUrl(
        'https://objects.githubusercontent.com/github-production-release-asset-2e65be/12345/asset',
      ),
    ).toBe(true);
    expect(
      isTrustedGithubAssetUrl(
        'https://release-assets.githubusercontent.com/github-production-release-asset-2e65be/12345/asset',
      ),
    ).toBe(true);
  });

  it('bloqueia HTTP, outros repositórios, travessia, credenciais e domínios externos', () => {
    expect(
      isTrustedGithubAssetUrl(
        'http://github.com/RichardDavid7/balacopapo/releases/download/utilities-edge/a.zip',
      ),
    ).toBe(false);
    expect(
      isTrustedGithubAssetUrl(
        'https://github.com/outro/balacopapo/releases/download/utilities-edge/a.zip',
      ),
    ).toBe(false);
    expect(
      isTrustedGithubAssetUrl(
        'https://github.com/RichardDavid7/balacopapo/raw/main/a.zip',
      ),
    ).toBe(false);
    expect(
      isTrustedGithubAssetUrl(
        'https://github.com/RichardDavid7/balacopapo/releases/download/../../evil/a.zip',
      ),
    ).toBe(false);
    expect(
      isTrustedGithubAssetUrl(
        'https://user:pass@github.com/RichardDavid7/balacopapo/releases/download/utilities-edge/a.zip',
      ),
    ).toBe(false);
    expect(
      isTrustedGithubAssetUrl(
        'https://objects.githubusercontent.com.evil.example/asset',
      ),
    ).toBe(false);
    expect(isTrustedGithubAssetUrl('not-a-url')).toBe(false);
  });
});

describe('hasValidExecutableMagic', () => {
  it('valida PE (MZ) no Windows e ELF no Linux com tamanho > 64 bytes', () => {
    const pe = makeWinPeBuffer();
    const elf = makeElfBuffer();

    expect(hasValidExecutableMagic(pe, 'win32')).toBe(true);
    expect(hasValidExecutableMagic(pe, 'linux')).toBe(false);

    expect(hasValidExecutableMagic(elf, 'linux')).toBe(true);
    expect(hasValidExecutableMagic(elf, 'win32')).toBe(false);
  });

  it('rejeita arquivos vazios, truncados ou corrompidos', () => {
    expect(hasValidExecutableMagic(Buffer.from(''), 'win32')).toBe(false);
    expect(hasValidExecutableMagic(Buffer.from('MZ'), 'win32')).toBe(false);
    expect(hasValidExecutableMagic(Buffer.from('\x7fELF'), 'linux')).toBe(false);
    expect(
      hasValidExecutableMagic(Buffer.from('<html>'.repeat(20)), 'win32'),
    ).toBe(false);
    expect(
      hasValidExecutableMagic(Buffer.from('<html>'.repeat(20)), 'linux'),
    ).toBe(false);
  });
});

describe('parseSha256Sums', () => {
  it('resolve hashes no formato GNU, binário (*), com caminho relativo e BSD', () => {
    const content = [
      '# checksums',
      `${FAKE_HASH_WIN.toUpperCase()}  balacopapo-utilidades-windows-x64.zip`,
      `${FAKE_HASH_LINUX} *./balacopapo-utilidades-linux-x64.tar.gz`,
      `SHA256 (Balacopapo-Utilidades-Setup-windows-x64.exe) = ${'c'.repeat(64)}`,
    ].join('\n');

    expect(parseSha256Sums(content, 'balacopapo-utilidades-windows-x64.zip')).toBe(FAKE_HASH_WIN);
    expect(parseSha256Sums(content, 'balacopapo-utilidades-linux-x64.tar.gz')).toBe(FAKE_HASH_LINUX);
    expect(parseSha256Sums(content, 'Balacopapo-Utilidades-Setup-windows-x64.exe')).toBe(
      'c'.repeat(64),
    );
    expect(parseSha256Sums(content, 'inexistente.zip')).toBeNull();
  });

  it('aceita arquivo sidecar contendo apenas um hash SHA-256 puro', () => {
    expect(parseSha256Sums(`  ${FAKE_HASH_WIN.toUpperCase()}\n`, 'qualquer.zip')).toBe(
      FAKE_HASH_WIN,
    );
  });

  it('não confunde sufixos parciais de nomes de arquivo', () => {
    const content = `${FAKE_HASH_WIN}  setup-balacopapo-utilidades-windows-x64.zip\n`;
    expect(parseSha256Sums(content, 'balacopapo-utilidades-windows-x64.zip')).toBeNull();
  });
});

describe('selectUpdateCandidate', () => {
  const baseAssets = [
    {
      name: 'balacopapo-utilidades-windows-x64.zip',
      browser_download_url:
        'https://github.com/RichardDavid7/balacopapo/releases/download/utilities-v1.4.0/balacopapo-utilidades-windows-x64.zip',
    },
    {
      name: 'balacopapo-utilidades-linux-x64.tar.gz',
      browser_download_url:
        'https://github.com/RichardDavid7/balacopapo/releases/download/utilities-v1.4.0/balacopapo-utilidades-linux-x64.tar.gz',
    },
  ];

  const releases: GithubRelease[] = [
    {
      tag_name: 'desktop-edge',
      name: 'Balacopapo Desktop (Edge — fff9999)',
      prerelease: true,
      html_url: 'https://github.com/RichardDavid7/balacopapo/releases/tag/desktop-edge',
      assets: [
        {
          name: 'Balacopapo-Desktop-windows-x64.exe',
          browser_download_url:
            'https://github.com/RichardDavid7/balacopapo/releases/download/desktop-edge/Balacopapo-Desktop-windows-x64.exe',
        },
      ],
    },
    {
      tag_name: 'v2.0.0',
      name: 'Balacopapo Server 2.0.0',
      prerelease: false,
      html_url: 'https://github.com/RichardDavid7/balacopapo/releases/tag/v2.0.0',
      assets: [
        {
          name: 'Balacopapo-Setup-2.0.0.exe',
          browser_download_url:
            'https://github.com/RichardDavid7/balacopapo/releases/download/v2.0.0/Balacopapo-Setup-2.0.0.exe',
        },
      ],
    },
    {
      tag_name: 'utilities-edge',
      name: 'Balacopapo Utilidades (Edge — def5678)',
      prerelease: true,
      target_commitish: 'def567890abcdef1234567890abcdef123456789',
      html_url: 'https://github.com/RichardDavid7/balacopapo/releases/tag/utilities-edge',
      assets: baseAssets,
    },
    {
      tag_name: 'utilities-v1.3.1',
      name: 'Balacopapo Utilidades (utilities-v1.3.1)',
      prerelease: false,
      html_url: 'https://github.com/RichardDavid7/balacopapo/releases/tag/utilities-v1.3.1',
      assets: baseAssets,
    },
    {
      tag_name: 'utilities-v1.4.0',
      name: 'Balacopapo Utilidades (utilities-v1.4.0)',
      prerelease: false,
      html_url: 'https://github.com/RichardDavid7/balacopapo/releases/tag/utilities-v1.4.0',
      assets: baseAssets,
    },
  ];

  it('filtra pré-releases no canal stable e escolhe a maior semver de utilities', () => {
    const win = selectUpdateCandidate(releases, '1.3.0', 'abc1234', 'stable', 'win32');
    expect(win?.version).toBe('utilities-v1.4.0');
    expect(win?.asset?.name).toBe('balacopapo-utilidades-windows-x64.zip');

    const lin = selectUpdateCandidate(releases, '1.3.0', 'abc1234', 'stable', 'linux');
    expect(lin?.version).toBe('utilities-v1.4.0');
    expect(lin?.asset?.name).toBe('balacopapo-utilidades-linux-x64.tar.gz');
  });

  it('ignora desktop-edge e releases de servidor sem artefatos do Utilidades', () => {
    const onlyOther = releases.slice(0, 2);
    expect(selectUpdateCandidate(onlyOther, '1.3.0', 'abc1234', 'alpha', 'win32')).toBeNull();
    expect(selectUpdateCandidate(onlyOther, '1.3.0', 'abc1234', 'stable', 'win32')).toBeNull();
  });

  it('detecta atualização edge no canal alpha quando SHA difere e ignora quando SHA coincide', () => {
    const edgeOnly = [releases[2]!];
    const diff = selectUpdateCandidate(edgeOnly, '1.3.0', 'abc1234', 'alpha', 'win32');
    expect(diff?.version).toBe('Balacopapo Utilidades (Edge — def5678)');
    expect(diff?.asset?.name).toBe('balacopapo-utilidades-windows-x64.zip');

    // Mesmo commit no título -> já atualizado
    expect(selectUpdateCandidate(edgeOnly, '1.3.0', 'DEF5678', 'alpha', 'win32')).toBeNull();

    // Commit desconhecido (build local dev) -> não entra em loop de edge
    expect(selectUpdateCandidate(edgeOnly, '1.3.0', null, 'alpha', 'win32')).toBeNull();

    // Canal stable nunca seleciona utilities-edge
    expect(selectUpdateCandidate(edgeOnly, '1.3.0', 'abc1234', 'stable', 'win32')).toBeNull();
  });

  it('retorna candidato com asset=null quando release estável não tem pacote para a plataforma', () => {
    const noWin: GithubRelease[] = [
      {
        tag_name: 'utilities-v1.5.0',
        prerelease: false,
        html_url: 'https://github.com/RichardDavid7/balacopapo/releases/tag/utilities-v1.5.0',
        assets: [baseAssets[1]!],
      },
    ];
    const cand = selectUpdateCandidate(noWin, '1.3.0', null, 'stable', 'win32');
    expect(cand?.version).toBe('utilities-v1.5.0');
    expect(cand?.asset).toBeNull();
  });
});

describe('readBuildInfo', () => {
  const dirs: string[] = [];

  afterEach(async () => {
    vi.unstubAllEnvs();
    for (const d of dirs.splice(0)) {
      await fs.rm(d, { recursive: true, force: true });
    }
  });

  it('lê build-info.json quando presente em distDir', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bp-util-buildinfo-'));
    dirs.push(tmp);
    const dist = path.join(tmp, 'dist');
    await fs.mkdir(dist, { recursive: true });
    await fs.writeFile(
      path.join(dist, 'build-info.json'),
      JSON.stringify({
        version: '1.3.0',
        commit: 'a1b2c3d',
        channel: 'alpha',
        builtAt: '2026-12-06T00:00:00.000Z',
      }),
    );

    const info = readBuildInfo(dist);
    expect(info).toEqual({
      version: '1.3.0',
      commit: 'a1b2c3d',
      channel: 'alpha',
      builtAt: '2026-12-06T00:00:00.000Z',
    });
  });

  it('usa fallback para ../package.json e BALACOPAPO_BUILD_SHA', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bp-util-fallback-'));
    dirs.push(tmp);
    const dist = path.join(tmp, 'dist');
    await fs.mkdir(dist, { recursive: true });
    await fs.writeFile(path.join(tmp, 'package.json'), JSON.stringify({ version: '1.3.0' }));
    vi.stubEnv('BALACOPAPO_BUILD_SHA', '7654321');

    const info = readBuildInfo(dist);
    expect(info).toEqual({
      version: '1.3.0',
      commit: '7654321',
      channel: 'stable',
      builtAt: null,
    });
  });
});

describe('AutoUpdater (integração com fetch mockado)', () => {
  const dirs: string[] = [];

  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    for (const d of dirs.splice(0)) {
      await fs.rm(d, { recursive: true, force: true });
    }
  });

  it('retorna manual quando a release não possui SHA-256 verificável', async () => {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), 'bp-util-upd-manual-'));
    dirs.push(home);
    const assetName =
      process.platform === 'win32'
        ? 'balacopapo-utilidades-windows-x64.zip'
        : 'balacopapo-utilidades-linux-x64.tar.gz';

    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify([
            {
              tag_name: 'utilities-v9.9.9',
              prerelease: false,
              html_url: 'https://github.com/RichardDavid7/balacopapo/releases/tag/utilities-v9.9.9',
              assets: [
                {
                  name: assetName,
                  browser_download_url: `https://github.com/RichardDavid7/balacopapo/releases/download/utilities-v9.9.9/${assetName}`,
                },
              ],
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      ),
    );

    const updater = new AutoUpdater(home, 'stable');
    const snap = await updater.checkNow();
    expect(snap.phase).toBe('manual');
    expect(snap.version).toBe('utilities-v9.9.9');
    expect(snap.releaseUrl).toBe(
      'https://github.com/RichardDavid7/balacopapo/releases/tag/utilities-v9.9.9',
    );
  });

  it('baixa, valida SHA-256, extrai, grava ready.json e prepara .apply-update.json', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bp-util-upd-e2e-'));
    dirs.push(tmp);
    const home = path.join(tmp, 'home');
    const installDir = path.join(tmp, 'install');
    const pkgSrc = path.join(tmp, 'pkg');
    const pkgFolderName =
      process.platform === 'win32'
        ? 'balacopapo-utilidades-windows-x64'
        : 'balacopapo-utilidades-linux-x64';
    const exeName =
      process.platform === 'win32' ? 'Balacopapo-Utilidades.exe' : 'balacopapo-utilidades';
    const assetName =
      process.platform === 'win32'
        ? 'balacopapo-utilidades-windows-x64.zip'
        : 'balacopapo-utilidades-linux-x64.tar.gz';

    await fs.mkdir(installDir, { recursive: true });
    await fs.mkdir(path.join(pkgSrc, pkgFolderName, 'app', 'dist'), { recursive: true });
    const exeBytes = process.platform === 'win32' ? makeWinPeBuffer('v999') : makeElfBuffer('v999');
    const expectedExeSha = crypto.createHash('sha256').update(exeBytes).digest('hex');
    await fs.writeFile(path.join(pkgSrc, pkgFolderName, exeName), exeBytes);
    await fs.writeFile(
      path.join(pkgSrc, pkgFolderName, 'app', 'dist', 'index.js'),
      'console.log("ok");\n',
    );

    const archivePath = path.join(tmp, assetName);
    if (process.platform === 'win32') {
      execFileSync('tar', ['-a', '-cf', archivePath, '-C', pkgSrc, pkgFolderName]);
    } else {
      execFileSync('tar', ['-czf', archivePath, '-C', pkgSrc, pkgFolderName]);
    }
    const archiveBytes = await fs.readFile(archivePath);
    const archiveSha = crypto.createHash('sha256').update(archiveBytes).digest('hex');

    const assetUrl = `https://github.com/RichardDavid7/balacopapo/releases/download/utilities-v9.9.9/${assetName}`;
    const sumsUrl =
      'https://github.com/RichardDavid7/balacopapo/releases/download/utilities-v9.9.9/SHA256SUMS-utilities.txt';

    vi.stubEnv('BALACOPAPO_UTIL_TAURI', '0');
    vi.stubEnv('BALACOPAPO_UTIL_INSTALL_DIR', installDir);

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const url = String(input);
        if (url.includes('/repos/RichardDavid7/balacopapo/releases')) {
          return new Response(
            JSON.stringify([
              {
                tag_name: 'utilities-v9.9.9',
                prerelease: false,
                html_url:
                  'https://github.com/RichardDavid7/balacopapo/releases/tag/utilities-v9.9.9',
                assets: [
                  { name: assetName, browser_download_url: assetUrl },
                  { name: 'SHA256SUMS-utilities.txt', browser_download_url: sumsUrl },
                ],
              },
            ]),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (url === sumsUrl) {
          return new Response(`${archiveSha}  ${assetName}\n`, { status: 200 });
        }
        if (url === assetUrl) {
          return new Response(new Uint8Array(archiveBytes), {
            status: 200,
            headers: { 'content-length': String(archiveBytes.byteLength) },
          });
        }
        return new Response('not found', { status: 404 });
      }),
    );

    const updater = new AutoUpdater(home, 'stable');
    const snap = await updater.checkNow();
    expect(snap.phase).toBe('ready');
    expect(snap.version).toBe('utilities-v9.9.9');
    expect(snap.percent).toBe(100);
    expect(snap.canAutoApply).toBe(false);

    const applyRes = await updater.requestApplyAndRestart();
    expect(applyRes).toEqual({ ok: true, restarting: false, manualRestart: true });

    const manifestRaw = await fs.readFile(path.join(installDir, '.apply-update.json'), 'utf8');
    const manifest = JSON.parse(manifestRaw) as {
      extractedDir: string;
      exeName: string;
      exeSha256: string;
      version: string;
    };
    expect(manifest.exeName).toBe(exeName);
    expect(manifest.exeSha256).toBe(expectedExeSha);
    expect(manifest.version).toBe('utilities-v9.9.9');
  });

  it('expõe installerAsset em utilities-edge e detecta capacidade auto/installer/manual', async () => {
    const edgeRelease: GithubRelease = {
      tag_name: 'utilities-edge',
      name: 'Balacopapo Utilidades (Edge — abc1234)',
      prerelease: true,
      target_commitish: 'abc1234567890',
      html_url: 'https://github.com/RichardDavid7/balacopapo/releases/tag/utilities-edge',
      assets: [
        {
          name: 'balacopapo-utilidades-windows-x64.zip',
          browser_download_url:
            'https://github.com/RichardDavid7/balacopapo/releases/download/utilities-edge/balacopapo-utilidades-windows-x64.zip',
        },
        {
          name: 'Balacopapo-Utilidades-Setup-windows-x64.exe',
          browser_download_url:
            'https://github.com/RichardDavid7/balacopapo/releases/download/utilities-edge/Balacopapo-Utilidades-Setup-windows-x64.exe',
        },
      ],
    };

    const cand = selectUpdateCandidate([edgeRelease], '1.3.0', 'old9999', 'alpha', 'win32');
    expect(cand).not.toBeNull();
    expect(cand?.installerAsset?.name).toBe('Balacopapo-Utilidades-Setup-windows-x64.exe');

    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bp-util-cap-'));
    try {
      vi.stubEnv('BALACOPAPO_UTIL_TAURI', '1');
      vi.stubEnv('BALACOPAPO_UTIL_INSTALL_DIR', tmp);
      expect(detectUpdateCapability('win32').capability).toBe('auto');

      vi.stubEnv('BALACOPAPO_UTIL_INSTALL_DIR', path.join(tmp, 'does-not-exist-readonly'));
      expect(detectUpdateCapability('win32').capability).toBe('installer');
      expect(detectUpdateCapability('linux').capability).toBe('manual');

      vi.stubEnv('BALACOPAPO_UTIL_TAURI', '0');
      expect(detectUpdateCapability('win32').capability).toBe('manual');
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  });
});
