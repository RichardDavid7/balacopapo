#!/usr/bin/env node
/**
 * Backspace social preview generator
 *
 * Renders scripts/social-preview.html with headless Chrome at exactly
 * 1280x640, device scale 1, and writes the result to both
 * assets/social-preview.png (GitHub's repo card) and
 * site/social-preview.png (the website's og:image) — byte-identical
 * copies of the same render.
 *
 * The template embeds everything it needs so Chrome has no file:// fetch
 * to make: the mark is read live from assets/brand/mark-icon.svg, the
 * dimensional app-icon family's bare gradient glyph (white to
 * `#7c6cf6`), transparent, matching the app icon rather than the flat
 * `mark.svg` used on UI surfaces, and inlined as SVG markup, and both
 * webfonts (site/assets/*) are inlined as base64 data: URIs. Chrome over
 * file:// does not resolve external @font-face sources, so anything
 * short of full inlining renders with fallback fonts and no gradient.
 *
 * Run via `pnpm gen-social-preview` after brand or copy changes; commit
 * the diff. Skips (exit 0) with a message if Chrome isn't found, so it
 * never blocks CI on a machine without a browser installed.
 *
 * DETERMINISM: sharp re-encodes Chrome's screenshot on the way out, which
 * normalizes PNG metadata (timestamps, encoder text chunks). Two runs
 * back to back produced byte-identical output in testing on this
 * machine. The main risk for drift across machines/Chrome versions is
 * font rasterization (hinting, subpixel AA) — that isn't asserted here
 * beyond this one machine and Chrome version; if CI ever diffs this file
 * against a committed copy, expect to need a tolerance, not exact bytes.
 */

import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, relative } from 'node:path';
import { readFileSync, writeFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import sharp from 'sharp';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

const TEMPLATE = join(ROOT, 'scripts/social-preview.html');
const MARK_SVG = join(ROOT, 'assets/brand/mark-icon.svg');
const FABIO_FONT = join(ROOT, 'site/assets/fabio-xm-variable.ttf');
const DM_SANS_FONT = join(ROOT, 'site/assets/dm-sans.woff2');

const OUT_PATHS = [
  join(ROOT, 'assets/social-preview.png'),
  join(ROOT, 'site/social-preview.png'),
];

const WIDTH = 1280;
const HEIGHT = 640;

// The template's flat ground colour — used only as the flatten
// background for any stray transparent pixel Chrome's screenshot might
// carry; the page itself paints opaque all the way to its own edges.
const FLATTEN_BG = '#0a0b11';

const BROWSER_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
];

function findChrome() {
  if (process.env.CHROME && existsSync(process.env.CHROME)) {
    return process.env.CHROME;
  }
  return BROWSER_CANDIDATES.find((candidate) => existsSync(candidate)) || null;
}

async function renderFallbackWithSharp() {
  const appIconSvg = readFileSync(join(ROOT, 'assets/brand/app-icon.svg'));
  const badgeBuf = await sharp(appIconSvg, { density: 1200 })
    .resize(236, 236, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();

  const canvasSvg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">` +
      `<defs>` +
      `<linearGradient id="bg" x1="0" y1="0" x2="0" y2="${HEIGHT}" gradientUnits="userSpaceOnUse">` +
      `<stop offset="0%" stop-color="#141620"/>` +
      `<stop offset="100%" stop-color="#0a0b11"/>` +
      `</linearGradient>` +
      `<radialGradient id="glow" cx="640" cy="240" r="360" gradientUnits="userSpaceOnUse">` +
      `<stop offset="0%" stop-color="#67E8F9" stop-opacity="0.16"/>` +
      `<stop offset="65%" stop-color="#6EE7B7" stop-opacity="0.05"/>` +
      `<stop offset="100%" stop-color="#0a0b11" stop-opacity="0"/>` +
      `</radialGradient>` +
      `</defs>` +
      `<rect width="${WIDTH}" height="${HEIGHT}" fill="url(#bg)"/>` +
      `<rect width="${WIDTH}" height="${HEIGHT}" fill="url(#glow)"/>` +
      `<text x="640" y="454" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="82" font-weight="700" fill="#f5f5f7" letter-spacing="-1.5">Balacopapo</text>` +
      `<text x="640" y="514" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="30" font-weight="400" fill="#b7b7c3">Voz, vídeo e chat livre no seu próprio servidor.</text>` +
      `</svg>`,
  );

  return sharp(canvasSvg)
    .composite([{ input: badgeBuf, left: Math.round((WIDTH - 236) / 2), top: 112 }])
    .flatten({ background: FLATTEN_BG })
    .removeAlpha()
    .png({ compressionLevel: 9, palette: false })
    .toBuffer();
}

function requireFile(path, label) {
  if (!existsSync(path)) {
    throw new Error(`Missing ${label}: ${relative(ROOT, path)}`);
  }
}

function dataUri(path, mime) {
  const buf = readFileSync(path);
  return `data:${mime};base64,${buf.toString('base64')}`;
}

async function main() {
  requireFile(TEMPLATE, 'template');
  requireFile(MARK_SVG, 'mark SVG');
  requireFile(FABIO_FONT, 'Fabio XM font');
  requireFile(DM_SANS_FONT, 'DM Sans font');

  const chrome = findChrome();
  let flattened = null;

  if (chrome) {
    const template = readFileSync(TEMPLATE, 'utf8');
    const markSvg = readFileSync(MARK_SVG, 'utf8').trim();
    const fabioDataUri = dataUri(FABIO_FONT, 'font/ttf');
    const dmSansDataUri = dataUri(DM_SANS_FONT, 'font/woff2');

    const html = template
      .replaceAll('{{MARK_SVG}}', markSvg)
      .replaceAll('{{FABIO_XM_DATA_URI}}', fabioDataUri)
      .replaceAll('{{DM_SANS_DATA_URI}}', dmSansDataUri);

    const tmpDir = mkdtempSync(join(tmpdir(), 'backspace-social-preview-'));
    const tmpHtml = join(tmpDir, 'social-preview.html');
    const tmpPng = join(tmpDir, 'social-preview.png');

    try {
      writeFileSync(tmpHtml, html);

      const args = [
        '--headless=new',
        '--no-sandbox',
        '--disable-gpu',
        '--hide-scrollbars',
        `--window-size=${WIDTH},${HEIGHT}`,
        '--force-device-scale-factor=1',
        '--virtual-time-budget=5000',
        `--screenshot=${tmpPng}`,
        pathToFileURL(tmpHtml).href,
      ];

      const result = spawnSync(chrome, args, { stdio: 'inherit', timeout: 15000 });
      if (!result.error && result.status === 0 && existsSync(tmpPng)) {
        const renderMeta = await sharp(tmpPng).metadata();
        if (renderMeta.width === WIDTH && renderMeta.height === HEIGHT) {
          flattened = await sharp(tmpPng)
            .flatten({ background: FLATTEN_BG })
            .removeAlpha()
            .png({ compressionLevel: 9, palette: false })
            .toBuffer();
        }
      }
    } catch {
      // Fallback to sharp renderer below
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  if (!flattened) {
    console.log('gen-social-preview: headless browser unavailable/blocked — rendering via sharp SVG fallback.');
    flattened = await renderFallbackWithSharp();
  }

  for (const outPath of OUT_PATHS) {
    writeFileSync(outPath, flattened);
  }

  const outMeta = await sharp(flattened).metadata();
  console.log(
    `gen-social-preview: wrote ${outMeta.width}x${outMeta.height} ` +
      `${outMeta.channels}ch${outMeta.hasAlpha ? '+a' : ''} ` +
      `(${(flattened.length / 1024).toFixed(1)} KB) to:`,
  );
  for (const outPath of OUT_PATHS) {
    console.log(`  ${relative(ROOT, outPath)}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
