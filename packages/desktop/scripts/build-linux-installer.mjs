#!/usr/bin/env node
/**
 * Builds the self-extracting universal Linux installer (`Balacopapo-<ver>-linux-x86_64.run`)
 * from the electron-builder AppImage output in `packages/desktop/dist-electron/`.
 *
 * Usage:
 *   node scripts/build-linux-installer.mjs [distDir]
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(process.argv[2] || path.join(scriptDir, '..', 'dist-electron'));
const stubPath = path.join(scriptDir, 'linux-installer-stub.sh');

if (!fs.existsSync(distDir)) {
  console.error(`[build-linux-installer] Dist directory not found: ${distDir}`);
  process.exit(1);
}

const appImages = fs
  .readdirSync(distDir)
  .filter((name) => name.endsWith('.AppImage'))
  .sort();

if (appImages.length === 0) {
  console.error(`[build-linux-installer] No .AppImage found in ${distDir}`);
  process.exit(1);
}

const stubTemplate = fs.readFileSync(stubPath, 'utf8').replace(/\r\n/g, '\n');

for (const filename of appImages) {
  const appImagePath = path.join(distDir, filename);
  const stat = fs.statSync(appImagePath);
  const payload = fs.readFileSync(appImagePath);
  const sha256 = crypto.createHash('sha256').update(payload).digest('hex');

  const versionMatch = filename.match(/^Balacopapo-(.+)-linux-[^.]+\.AppImage$/i);
  const version = versionMatch ? versionMatch[1] : 'unknown';

  const header = stubTemplate
    .replaceAll('__BALACOPAPO_VERSION__', version)
    .replaceAll('__BALACOPAPO_SHA256__', sha256)
    .replaceAll('__BALACOPAPO_SIZE__', String(stat.size));

  const outFilename = filename.replace(/\.AppImage$/i, '.run');
  const outPath = path.join(distDir, outFilename);

  const headerBuf = Buffer.from(header.endsWith('\n') ? header : `${header}\n`, 'utf8');
  fs.writeFileSync(outPath, Buffer.concat([headerBuf, payload]));
  fs.chmodSync(outPath, 0o755);

  console.log(
    `[build-linux-installer] Created ${outFilename} (${Math.round((headerBuf.length + payload.length) / 1048576)} MB, sha256=${sha256.slice(0, 12)}...)`,
  );
}
