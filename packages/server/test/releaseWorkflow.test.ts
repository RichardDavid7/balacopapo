import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../../');
const releaseWorkflowPath = path.join(repoRoot, '.github/workflows/release.yml');

function readReleaseWorkflow(): string {
  return readFileSync(releaseWorkflowPath, 'utf8').replace(/\r\n/g, '\n');
}

function extractJobsMap(yaml: string): Record<string, string> {
  const lines = yaml.split('\n');
  const jobsIdx = lines.findIndex((line) => /^jobs:\s*$/.test(line));
  expect(jobsIdx, 'release.yml must declare a top-level jobs: mapping').toBeGreaterThanOrEqual(0);

  const jobs: Record<string, string> = {};
  let currentJob: string | null = null;
  let currentLines: string[] = [];

  for (let i = jobsIdx + 1; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (/^\S/.test(line) && !line.trimStart().startsWith('#')) {
      break;
    }
    const jobHeader = /^ {2}([a-zA-Z0-9_-]+):\s*(?:#.*)?$/.exec(line);
    if (jobHeader) {
      if (currentJob) {
        jobs[currentJob] = currentLines.join('\n');
      }
      currentJob = jobHeader[1]!;
      currentLines = [];
      continue;
    }
    if (currentJob) {
      currentLines.push(line);
    }
  }
  if (currentJob) {
    jobs[currentJob] = currentLines.join('\n');
  }
  return jobs;
}

function extractJobSteps(jobBlock: string): Array<{ name?: string; raw: string }> {
  const lines = jobBlock.split('\n');
  const stepsIdx = lines.findIndex((line) => /^ {4}steps:\s*$/.test(line));
  if (stepsIdx === -1) return [];

  const steps: Array<{ name?: string; raw: string }> = [];
  let current: string[] = [];

  for (let i = stepsIdx + 1; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (/^ {4}\S/.test(line) && !line.trimStart().startsWith('#')) {
      break;
    }
    if (/^ {6}- /.test(line)) {
      if (current.length > 0) {
        const raw = current.join('\n');
        const nameMatch = /(?:^|\n) {6}(?:- | {2})name:\s*(.+)/.exec(raw);
        steps.push({ name: nameMatch?.[1]?.trim(), raw });
      }
      current = [line];
    } else if (current.length > 0) {
      current.push(line);
    }
  }
  if (current.length > 0) {
    const raw = current.join('\n');
    const nameMatch = /(?:^|\n) {6}(?:- | {2})name:\s*(.+)/.exec(raw);
    steps.push({ name: nameMatch?.[1]?.trim(), raw });
  }

  return steps;
}

describe('.github/workflows/release.yml acceptance structure (R1)', () => {
  const yaml = readReleaseWorkflow();
  const jobs = extractJobsMap(yaml);

  it('keeps prepare-release metadata-only without invoking softprops/action-gh-release prematurely', () => {
    const prepare = jobs['prepare-release'];
    expect(prepare, 'prepare-release job must exist').toBeDefined();
    expect(prepare).not.toContain('softprops/action-gh-release');

    expect(prepare).toMatch(/outputs:\s*\n[\s\S]*\btag_name:/);
    expect(prepare).toMatch(/outputs:\s*\n[\s\S]*\bversion:/);
    expect(prepare).toMatch(/outputs:\s*\n[\s\S]*\bversion_code:/);
    expect(prepare).toMatch(/outputs:\s*\n[\s\S]*\bis_prerelease:/);
  });

  it('publishes the GitHub Release atomically in publish-release only after all build jobs complete', () => {
    const publish = jobs['publish-release'];
    expect(publish, 'publish-release job must exist').toBeDefined();

    // Must wait for prepare-release, server-docker, desktop-clients, and android-client
    const needsMatch = /^ {4}needs:\s*\[([^\]]+)\]/m.exec(publish!);
    expect(needsMatch, 'publish-release must declare needs: [...]').not.toBeNull();
    const needs = needsMatch![1]!.split(',').map((s) => s.trim());
    expect(needs).toEqual(
      expect.arrayContaining(['prepare-release', 'server-docker', 'desktop-clients', 'android-client']),
    );

    // Must hold contents: write permission
    expect(publish).toMatch(/^ {4}permissions:\s*\n {6}contents:\s*write/m);

    // Must download artifacts before publishing
    const steps = extractJobSteps(publish!);
    const downloadStep = steps.find((s) => /uses:\s*actions\/download-artifact@/.test(s.raw));
    expect(downloadStep, 'publish-release must download build artifacts').toBeDefined();

    // softprops/action-gh-release must appear exactly once across the whole workflow and inside publish-release
    const globalMatches = yaml.match(/softprops\/action-gh-release@/g) ?? [];
    expect(globalMatches).toHaveLength(1);

    const releaseSteps = steps.filter((s) => /uses:\s*softprops\/action-gh-release@/.test(s.raw));
    expect(releaseSteps).toHaveLength(1);
    const releaseStep = releaseSteps[0]!.raw;

    expect(releaseStep).toMatch(/^\s+draft:\s*false\s*$/m);
    expect(releaseStep).toMatch(
      /^\s+prerelease:\s*\$\{\{\s*needs\.prepare-release\.outputs\.is_prerelease == 'true'\s*\}\}\s*$/m,
    );

    for (const pattern of [
      '*.exe',
      '*.blockmap',
      'latest*.yml',
      'alpha*.yml',
      '*.AppImage',
      '*.deb',
      '*.apk',
      'SHA256SUMS-android.txt',
      'obtainium.json',
    ]) {
      expect(releaseStep).toContain(pattern);
    }
  });

  it('performs bidirectional prerelease manifest sync in desktop-clients when is_prerelease == true', () => {
    const desktop = jobs['desktop-clients'];
    expect(desktop, 'desktop-clients job must exist').toBeDefined();
    expect(desktop).not.toContain('softprops/action-gh-release');

    const steps = extractJobSteps(desktop!);
    const syncStep = steps.find(
      (s) => s.raw.includes('latest.yml') && s.raw.includes('alpha.yml'),
    );
    expect(syncStep, 'desktop-clients must have a prerelease manifest sync step').toBeDefined();

    expect(syncStep!.raw).toMatch(
      /^\s+if:\s*needs\.prepare-release\.outputs\.is_prerelease == 'true'\s*$/m,
    );
    expect(syncStep!.raw).toMatch(/working-directory:\s*packages\/desktop\/dist-electron/);

    // Bidirectional Windows metadata sync: latest.yml <-> alpha.yml
    expect(syncStep!.raw).toMatch(/cp\s+latest\.yml\s+alpha\.yml/);
    expect(syncStep!.raw).toMatch(/cp\s+alpha\.yml\s+latest\.yml/);

    // Bidirectional Linux metadata sync: latest-linux.yml <-> alpha-linux.yml
    expect(syncStep!.raw).toMatch(/cp\s+latest-linux\.yml\s+alpha-linux\.yml/);
    expect(syncStep!.raw).toMatch(/cp\s+alpha-linux\.yml\s+latest-linux\.yml/);

    const uploadStep = steps.find((s) => /uses:\s*actions\/upload-artifact@/.test(s.raw));
    expect(uploadStep, 'desktop-clients must upload artifacts').toBeDefined();
    expect(uploadStep!.raw).toContain('packages/desktop/dist-electron/latest*.yml');
    expect(uploadStep!.raw).toContain('packages/desktop/dist-electron/alpha*.yml');
  });

  it('copies clients/android/obtainium.json into clients/android/dist/obtainium.json and uploads it for publish-release', () => {
    const android = jobs['android-client'];
    expect(android, 'android-client job must exist').toBeDefined();
    expect(android).not.toContain('softprops/action-gh-release');
    expect(android).toMatch(/working-directory:\s*clients\/android/);

    const steps = extractJobSteps(android!);
    const packageStep = steps.find((s) => s.raw.includes('obtainium.json'));
    expect(packageStep, 'android-client must copy obtainium.json into dist/').toBeDefined();
    expect(packageStep!.raw).toMatch(/cp\s+obtainium\.json\s+dist\/obtainium\.json/);

    const uploadStep = steps.find((s) => /uses:\s*actions\/upload-artifact@/.test(s.raw));
    expect(uploadStep, 'android-client must upload artifacts').toBeDefined();
    expect(uploadStep!.raw).toContain('clients/android/dist/*.apk');
    expect(uploadStep!.raw).toContain('clients/android/dist/SHA256SUMS-android.txt');
    expect(uploadStep!.raw).toContain('clients/android/dist/obtainium.json');
  });
});
