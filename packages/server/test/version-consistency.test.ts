import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// @ts-expect-error -- plain ESM helper shared with the release script; it has no
// type declarations and adding a .d.ts for one exported function is not worth it.
import {
  EXTRA_VERSIONED_TARGETS,
  findVersionedManifests,
  REPO_ROOT,
} from '../../../scripts/bump-version.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = REPO_ROOT as string;

interface ExtraVersionedTarget {
  path: string;
  pattern: RegExp;
}

function versionOf(relative: string): string {
  const raw = readFileSync(path.join(repoRoot, relative), 'utf8');
  return (JSON.parse(raw) as { version?: string }).version ?? '';
}

function parseSemverTuple(raw: string): [number, number, number] {
  const cleaned = raw.trim().replace(/^[~^>=<]+/, '');
  const match = /^(\d+)\.(\d+)(?:\.(\d+))?/.exec(cleaned);
  if (!match) {
    throw new Error(`Unable to parse semver tuple from "${raw}"`);
  }
  return [Number(match[1]), Number(match[2]), Number(match[3] ?? '0')];
}

function compareSemver(a: string, b: string): number {
  const ta = parseSemverTuple(a);
  const tb = parseSemverTuple(b);
  for (let i = 0; i < 3; i += 1) {
    if (ta[i] !== tb[i]) return ta[i] - tb[i];
  }
  return 0;
}

function readJsonFile(relative: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path.join(repoRoot, relative), 'utf8')) as Record<string, unknown>;
}

describe('release version consistency', () => {
  const manifests: string[] = findVersionedManifests();

  it('finds every workspace manifest, so none can be silently left behind', () => {
    // Discovery rather than a hand-written list is the point: adding a package
    // must not require anyone to remember this file exists. If this count ever
    // changes, a package was added or removed and that is worth noticing.
    expect(manifests).toContain('package.json');
    expect(manifests).toContain('packages/server/package.json');
    expect(manifests).toContain('packages/desktop/package.json');
    expect(manifests.length).toBeGreaterThanOrEqual(6);
  });

  it('holds the same version in every manifest', () => {
    // The repo releases these in lockstep. Bumping some and not others is what
    // produces a desktop app and a server image that claim different versions
    // of the same release. scripts/bump-version.mjs writes them all at once.
    const versions = Object.fromEntries(manifests.map((m) => [m, versionOf(m)]));
    const distinct = [...new Set(Object.values(versions))];
    expect(distinct, `manifests disagree: ${JSON.stringify(versions, null, 2)}`).toHaveLength(1);
  });

  it('holds the same version in native Rust, Tauri, Inno Setup and Android manifests', () => {
    const expected = versionOf('package.json');
    const targets = EXTRA_VERSIONED_TARGETS as ExtraVersionedTarget[];
    expect(targets.length).toBeGreaterThanOrEqual(5);

    for (const target of targets) {
      const raw = readFileSync(path.join(repoRoot, target.path), 'utf8');
      const match = target.pattern.exec(raw);
      expect(match, `missing version marker in ${target.path}`).not.toBeNull();
      expect(match?.[2], `${target.path} version drifted from package.json (${expected})`).toBe(
        expected,
      );
    }
  });

  it('reports the version the server package actually declares', async () => {
    // The guard against the specific bug this replaces: routes/instance.ts held
    // a hardcoded '1.0.0' that stayed put through 1.0.1 and 1.0.2 while every
    // manifest moved. config.version is now read from the manifest, so the two
    // cannot disagree, and this asserts the value rather than its type.
    const { config } = await import('../src/config.js');
    expect(config.version).toBe(versionOf('packages/server/package.json'));
    expect(config.version).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('resolves the manifest the runtime image actually ships', () => {
    // config.ts reads ../package.json relative to src/. If the server source
    // ever moves, this catches it before an instance boots unable to state its
    // own version, which is half of the AGPL section 13 source offer.
    const fromConfigPerspective = path.resolve(__dirname, '../src', '../package.json');
    expect(fromConfigPerspective).toBe(path.join(repoRoot, 'packages/server/package.json'));
  });
});

describe('dependency and workflow monotonic version floors', () => {
  it('blocks regressed GitHub Action tags and stale SHAs in .github/workflows', () => {
    const workflowsDir = path.join(repoRoot, '.github/workflows');
    const files = readdirSync(workflowsDir).filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'));
    expect(files.length).toBeGreaterThan(0);

    const forbiddenPatterns: Array<{ label: string; regex: RegExp }> = [
      { label: 'actions/checkout < v7', regex: /actions\/checkout@v[1-6]\b/ },
      { label: 'pnpm/action-setup < v6', regex: /pnpm\/action-setup@v[1-5]\b/ },
      { label: 'actions/setup-node < v7', regex: /actions\/setup-node@v[1-6]\b/ },
      { label: 'docker/setup-qemu-action < v4', regex: /docker\/setup-qemu-action@v[1-3]\b/ },
      { label: 'docker/setup-buildx-action < v4', regex: /docker\/setup-buildx-action@v[1-3]\b/ },
      { label: 'docker/login-action < v4', regex: /docker\/login-action@v[1-3]\b/ },
      { label: 'docker/metadata-action < v6', regex: /docker\/metadata-action@v[1-5]\b/ },
      { label: 'docker/build-push-action < v7', regex: /docker\/build-push-action@v[1-6]\b/ },
      { label: 'actions/upload-artifact < v7', regex: /actions\/upload-artifact@v[1-6]\b/ },
      { label: 'actions/download-artifact < v8', regex: /actions\/download-artifact@v[1-7]\b/ },
      {
        label: 'stale upload-artifact v4.6.2 SHA',
        regex: /actions\/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02/,
      },
      {
        label: 'stale download-artifact v4.3.0 SHA',
        regex: /actions\/download-artifact@d3f86a106a0bac45b974a628896c90dbdf5c8093/,
      },
    ];

    const violations: string[] = [];
    for (const file of files) {
      const content = readFileSync(path.join(workflowsDir, file), 'utf8');
      for (const { label, regex } of forbiddenPatterns) {
        if (regex.test(content)) {
          violations.push(`${file}: ${label}`);
        }
      }
    }

    expect(violations, `Workflow action version regressions:\n${violations.join('\n')}`).toEqual([]);

    const utilitiesWorkflow = readFileSync(path.join(workflowsDir, 'utilities-release.yml'), 'utf8');
    const npmInstallLines = utilitiesWorkflow
      .split(/\r?\n/)
      .filter((line) => /\bnpm install\b/.test(line) && !line.trim().startsWith('#'));
    expect(
      npmInstallLines,
      'utilities-release.yml must not run unpinned npm install; use lockfile-pinned pnpm deploy --ignore-scripts',
    ).toEqual([]);
    expect(utilitiesWorkflow).toContain(
      'pnpm --filter @backspace/utilities --prod --legacy --ignore-scripts',
    );
    expect(utilitiesWorkflow).toContain('deploy dist/pkg/app');
  });

  it('enforces monotonic minimum version floors for critical JS dependencies and overrides', () => {
    const rootPkg = readJsonFile('package.json');
    const serverPkg = readJsonFile('packages/server/package.json');
    const webPkg = readJsonFile('packages/web/package.json');
    const desktopPkg = readJsonFile('packages/desktop/package.json');

    const rootDev = (rootPkg.devDependencies ?? {}) as Record<string, string>;
    const overrides = ((rootPkg.pnpm as { overrides?: Record<string, string> } | undefined)
      ?.overrides ?? {}) as Record<string, string>;
    const serverDeps = (serverPkg.dependencies ?? {}) as Record<string, string>;
    const serverDev = (serverPkg.devDependencies ?? {}) as Record<string, string>;
    const webDeps = (webPkg.dependencies ?? {}) as Record<string, string>;
    const webDev = (webPkg.devDependencies ?? {}) as Record<string, string>;
    const desktopDev = (desktopPkg.devDependencies ?? {}) as Record<string, string>;

    const floors: Array<[string, string | undefined, string]> = [
      ['root.devDependencies.eslint', rootDev.eslint, '10.17.0'],
      ['root.devDependencies.typescript-eslint', rootDev['typescript-eslint'], '8.75.0'],
      ['root.pnpm.overrides.@electron/asar', overrides['@electron/asar'], '4.3.4'],
      ['root.pnpm.overrides.glob@^14', overrides['glob@^14'], '14.0.6'],
      ['root.pnpm.overrides.minimatch@^11', overrides['minimatch@^11'], '11.0.10'],
      ['root.pnpm.overrides.semver@^5', overrides['semver@^5'], '5.7.3'],
      ['root.pnpm.overrides.semver@^7', overrides['semver@^7'], '7.8.6'],
      ['root.pnpm.overrides.zod@^4', overrides['zod@^4'], '4.6.6'],
      ['server.dependencies.fastify', serverDeps.fastify, '5.12.9'],
      ['server.dependencies.@fastify/static', serverDeps['@fastify/static'], '11.0.0'],
      ['server.dependencies.better-sqlite3', serverDeps['better-sqlite3'], '13.2.0'],
      ['server.dependencies.drizzle-orm', serverDeps['drizzle-orm'], '0.45.4'],
      ['server.dependencies.dotenv', serverDeps.dotenv, '18.0.10'],
      ['server.dependencies.livekit-server-sdk', serverDeps['livekit-server-sdk'], '2.20.1'],
      ['server.devDependencies.vitest', serverDev.vitest, '4.1.12'],
      ['web.dependencies.i18next', webDeps.i18next, '27.2.12'],
      ['web.dependencies.react-i18next', webDeps['react-i18next'], '18.0.3'],
      ['web.dependencies.livekit-client', webDeps['livekit-client'], '2.26.2'],
      ['web.devDependencies.vite', webDev.vite, '8.4.1'],
      ['web.devDependencies.vitest', webDev.vitest, '4.1.12'],
      ['desktop.devDependencies.electron', desktopDev.electron, '43.9.1'],
      ['desktop.devDependencies.electron-builder', desktopDev['electron-builder'], '26.18.0'],
      ['desktop.devDependencies.vitest', desktopDev.vitest, '4.1.12'],
    ];

    for (const [label, actual, floor] of floors) {
      expect(actual, `${label} missing`).toBeDefined();
      expect(
        compareSemver(actual ?? '0.0.0', floor),
        `${label} regressed to ${actual} (floor: ${floor})`,
      ).toBeGreaterThanOrEqual(0);
    }

    // Security overrides must use a caret floor so future patch fixes are never blocked.
    for (const key of ['minimatch@^11', 'glob@^14', '@electron/asar', 'semver@^5', 'semver@^7']) {
      expect(
        overrides[key]?.startsWith('^'),
        `pnpm.overrides["${key}"] should use a caret floor (^), got "${overrides[key]}"`,
      ).toBe(true);
    }

    // Keep strict lint enforcement while preventing CI exit-code-2 failures whenever
    // code cleanups make legacy entries in eslint-suppressions.json obsolete.
    const rootScripts = (rootPkg.scripts ?? {}) as Record<string, string>;
    expect(rootScripts.lint).toContain('--max-warnings 0');
    expect(rootScripts.lint).toContain('--pass-on-unpruned-suppressions');
  });

  it('enforces monotonic minimum version floors for Rust desktop and Android manifests', () => {
    const rustCargo = readFileSync(path.join(repoRoot, 'clients/desktop/Cargo.toml'), 'utf8');
    const icedMatch = /^iced\s*=\s*\{[^}]*version\s*=\s*"([^"]+)"/m.exec(rustCargo);
    expect(icedMatch, 'iced dependency missing in clients/desktop/Cargo.toml').not.toBeNull();
    expect(compareSemver(icedMatch?.[1] ?? '0.0.0', '0.13.0')).toBeGreaterThanOrEqual(0);

    const libsVersions = readFileSync(
      path.join(repoRoot, 'clients/android/gradle/libs.versions.toml'),
      'utf8',
    );
    const kotlinMatch = /^kotlin\s*=\s*"([^"]+)"/m.exec(libsVersions);
    const agpMatch = /^agp\s*=\s*"([^"]+)"/m.exec(libsVersions);
    expect(kotlinMatch, 'kotlin version missing in libs.versions.toml').not.toBeNull();
    expect(agpMatch, 'agp version missing in libs.versions.toml').not.toBeNull();
    expect(compareSemver(kotlinMatch?.[1] ?? '0.0.0', '2.0.21')).toBeGreaterThanOrEqual(0);
    expect(compareSemver(agpMatch?.[1] ?? '0.0.0', '8.7.3')).toBeGreaterThanOrEqual(0);
  });
});
