#!/usr/bin/env node
/**
 * Generates NSIS MUI2 164x314 24-bit uncompressed Windows BMP sidebars for
 * Balacopapo Desktop:
 *  - packages/desktop/build/installerSidebar.bmp (cheerful mascot with headphones)
 *  - packages/desktop/build/uninstallerSidebar.bmp (sad capybara with teardrops & broken heart)
 *
 * Usage:
 *   node scripts/gen-installer-bitmaps.mjs [--preview-dir=/abs/path]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const buildDir = path.join(repoRoot, 'packages', 'desktop', 'build');

const WIDTH = 164;
const HEIGHT = 314;

/**
 * Encodes raw 24-bit RGB buffer (top-to-bottom) into an uncompressed Windows
 * 24-bit BMP (BITMAPFILEHEADER 14B + BITMAPINFOHEADER 40B, bottom-up BGR rows).
 */
function encodeBmp24(rgb, width, height) {
  const rowStride = Math.ceil((width * 3) / 4) * 4;
  const pixelDataSize = rowStride * height;
  const fileSize = 54 + pixelDataSize;
  const buf = Buffer.alloc(fileSize);

  // BITMAPFILEHEADER (14 bytes)
  buf.write('BM', 0, 'ascii');
  buf.writeUInt32LE(fileSize, 2);
  buf.writeUInt32LE(0, 6);
  buf.writeUInt32LE(54, 10);

  // BITMAPINFOHEADER (40 bytes)
  buf.writeUInt32LE(40, 14);
  buf.writeInt32LE(width, 18);
  buf.writeInt32LE(height, 22); // positive = bottom-up rows
  buf.writeUInt16LE(1, 26); // planes
  buf.writeUInt16LE(24, 28); // bits per pixel
  buf.writeUInt32LE(0, 30); // BI_RGB (uncompressed)
  buf.writeUInt32LE(pixelDataSize, 34);
  buf.writeInt32LE(2835, 38); // 72 DPI X
  buf.writeInt32LE(2835, 42); // 72 DPI Y
  buf.writeUInt32LE(0, 46);
  buf.writeUInt32LE(0, 50);

  for (let y = 0; y < height; y++) {
    const srcRow = (height - 1 - y) * width * 3;
    const dstRow = 54 + y * rowStride;
    for (let x = 0; x < width; x++) {
      const s = srcRow + x * 3;
      const d = dstRow + x * 3;
      buf[d] = rgb[s + 2];     // B
      buf[d + 1] = rgb[s + 1]; // G
      buf[d + 2] = rgb[s];     // R
    }
  }

  return buf;
}

const uninstallerSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
  <defs>
    <linearGradient id="bgSad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#0d0d16"/>
      <stop offset="55%" stop-color="#171426"/>
      <stop offset="100%" stop-color="#11101d"/>
    </linearGradient>
    <radialGradient id="haloSad" cx="50%" cy="54%" r="48%">
      <stop offset="0%" stop-color="#60a5fa" stop-opacity="0.22"/>
      <stop offset="65%" stop-color="#7c6cf6" stop-opacity="0.08"/>
      <stop offset="100%" stop-color="#0d0d16" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="furSad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#b88b67"/>
      <stop offset="100%" stop-color="#8b6244"/>
    </linearGradient>
    <linearGradient id="snoutSad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#d7b494"/>
      <stop offset="100%" stop-color="#b58d6b"/>
    </linearGradient>
    <linearGradient id="tearGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#bae6fd"/>
      <stop offset="100%" stop-color="#38bdf8"/>
    </linearGradient>
  </defs>

  <!-- Background -->
  <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#bgSad)"/>
  <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#haloSad)"/>

  <!-- Subtle stars -->
  <circle cx="24" cy="34" r="1.2" fill="#94a3b8" opacity="0.45"/>
  <circle cx="142" cy="48" r="1.4" fill="#94a3b8" opacity="0.35"/>
  <circle cx="132" cy="112" r="1" fill="#c4b5fd" opacity="0.4"/>
  <circle cx="22" cy="240" r="1.2" fill="#94a3b8" opacity="0.3"/>

  <!-- Top sad raincloud -->
  <g transform="translate(82, 56)">
    <path d="M-32 10 C-40 10 -45 4 -45 -3 C-45 -10 -39 -15 -32 -15 C-29 -24 -19 -29 -9 -26 C-3 -33 10 -33 17 -25 C25 -26 33 -20 34 -12 C41 -11 45 -5 45 2 C45 7 40 10 34 10 Z" fill="#334155" stroke="#475569" stroke-width="1.5"/>
    <!-- Soft raindrops -->
    <path d="M-24 18 Q-27 25 -24 27 Q-21 25 -24 18 Z" fill="#38bdf8" opacity="0.8"/>
    <path d="M-6 22 Q-9 29 -6 31 Q-3 29 -6 22 Z" fill="#60a5fa" opacity="0.75"/>
    <path d="M12 17 Q9 24 12 26 Q15 24 12 17 Z" fill="#38bdf8" opacity="0.8"/>
    <path d="M27 23 Q24 30 27 32 Q30 30 27 23 Z" fill="#60a5fa" opacity="0.7"/>
  </g>

  <!-- Ground shadow -->
  <ellipse cx="82" cy="252" rx="48" ry="11" fill="#07070d" opacity="0.65"/>

  <!-- Cute Sad Capybara Character -->
  <g transform="translate(82, 174)">
    <!-- Body -->
    <ellipse cx="0" cy="42" rx="40" ry="38" fill="url(#furSad)" stroke="#6d4b33" stroke-width="2"/>
    <ellipse cx="0" cy="47" rx="25" ry="24" fill="#c9a282" opacity="0.45"/>

    <!-- Droopy sad ears -->
    <ellipse cx="-37" cy="-24" rx="13" ry="9" transform="rotate(-38 -37 -24)" fill="#8b6244" stroke="#6d4b33" stroke-width="2"/>
    <ellipse cx="-36" cy="-23" rx="7" ry="4.5" transform="rotate(-38 -36 -23)" fill="#d6a38d" opacity="0.7"/>
    <ellipse cx="37" cy="-24" rx="13" ry="9" transform="rotate(38 37 -24)" fill="#8b6244" stroke="#6d4b33" stroke-width="2"/>
    <ellipse cx="36" cy="-23" rx="7" ry="4.5" transform="rotate(38 36 -23)" fill="#d6a38d" opacity="0.7"/>

    <!-- Head -->
    <rect x="-39" y="-44" width="78" height="68" rx="34" fill="url(#furSad)" stroke="#6d4b33" stroke-width="2"/>

    <!-- Snout -->
    <ellipse cx="0" cy="5" rx="25" ry="18" fill="url(#snoutSad)"/>

    <!-- Sad eyebrows (slanted upwards toward center) -->
    <path d="M-27 -24 Q-19 -28 -11 -31" fill="none" stroke="#4a301e" stroke-width="2.6" stroke-linecap="round"/>
    <path d="M27 -24 Q19 -28 11 -31" fill="none" stroke="#4a301e" stroke-width="2.6" stroke-linecap="round"/>

    <!-- Big glossy watery eyes -->
    <circle cx="-18" cy="-13" r="8.5" fill="#18121e"/>
    <circle cx="18" cy="-13" r="8.5" fill="#18121e"/>
    <!-- Eye watery shine -->
    <circle cx="-20.5" cy="-16" r="3" fill="#ffffff"/>
    <circle cx="-14.5" cy="-10" r="1.6" fill="#bae6fd"/>
    <path d="M-25 -7 Q-18 -3 -11 -7" fill="none" stroke="#38bdf8" stroke-width="2" stroke-linecap="round" opacity="0.85"/>
    <circle cx="15.5" cy="-16" r="3" fill="#ffffff"/>
    <circle cx="21.5" cy="-10" r="1.6" fill="#bae6fd"/>
    <path d="M11 -7 Q18 -3 25 -7" fill="none" stroke="#38bdf8" stroke-width="2" stroke-linecap="round" opacity="0.85"/>

    <!-- Teardrops rolling down cheeks -->
    <path d="M-23 -3 C-28 5 -27 12 -22 12 C-17 12 -16 5 -23 -3 Z" fill="url(#tearGrad)"/>
    <circle cx="-23.5" cy="7" r="1.2" fill="#ffffff" opacity="0.8"/>
    <path d="M23 -2 C18 6 19 13 24 13 C29 13 30 6 23 -2 Z" fill="url(#tearGrad)"/>
    <circle cx="22.5" cy="8" r="1.2" fill="#ffffff" opacity="0.8"/>

    <!-- Cute nose -->
    <path d="M-6 -2 Q0 -5 6 -2 Q4 4 0 5 Q-4 4 -6 -2 Z" fill="#3f2718"/>
    <!-- Trembling sad frown -->
    <path d="M-11 15 Q0 7 11 15" fill="none" stroke="#3f2718" stroke-width="2.5" stroke-linecap="round"/>

    <!-- Little paws holding a cracked broken heart -->
    <g transform="translate(0, 44)">
      <!-- Left half of broken heart -->
      <path d="M-2 -6 C-7 -15 -20 -13 -20 -2 C-20 8 -8 16 -2 21 L-4 12 L0 6 L-4 0 Z" fill="#fb7185" stroke="#be123c" stroke-width="1.3"/>
      <!-- Right half of broken heart (slightly split) -->
      <path d="M3 -6 C8 -15 21 -13 21 -2 C21 8 9 16 3 21 L1 12 L5 6 L1 0 Z" fill="#f43f5e" stroke="#be123c" stroke-width="1.3"/>
    </g>

    <!-- Paws -->
    <ellipse cx="-24" cy="48" rx="11" ry="8" transform="rotate(20 -24 48)" fill="#9c704e" stroke="#6d4b33" stroke-width="1.8"/>
    <ellipse cx="24" cy="48" rx="11" ry="8" transform="rotate(-20 24 48)" fill="#9c704e" stroke="#6d4b33" stroke-width="1.8"/>

    <!-- Feet -->
    <ellipse cx="-20" cy="76" rx="13" ry="7" fill="#7a5439" stroke="#5c3d28" stroke-width="1.5"/>
    <ellipse cx="20" cy="76" rx="13" ry="7" fill="#7a5439" stroke="#5c3d28" stroke-width="1.5"/>
  </g>

  <!-- Subtle bottom accent bar -->
  <rect x="22" y="276" width="120" height="2" rx="1" fill="#fb7185" opacity="0.4"/>
  <text x="82" y="296" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="11" font-weight="600" fill="#cbd5e1" letter-spacing="0.4">Balacopapo</text>
</svg>`;

const installerSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
  <defs>
    <linearGradient id="bgHappy" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#0d0d16"/>
      <stop offset="52%" stop-color="#17162a"/>
      <stop offset="100%" stop-color="#0f121e"/>
    </linearGradient>
    <radialGradient id="haloHappy" cx="50%" cy="50%" r="48%">
      <stop offset="0%" stop-color="#86efac" stop-opacity="0.22"/>
      <stop offset="60%" stop-color="#7c6cf6" stop-opacity="0.14"/>
      <stop offset="100%" stop-color="#0d0d16" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="furHappy" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#c4956e"/>
      <stop offset="100%" stop-color="#966a48"/>
    </linearGradient>
    <linearGradient id="snoutHappy" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#e3c2a4"/>
      <stop offset="100%" stop-color="#c19975"/>
    </linearGradient>
  </defs>

  <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#bgHappy)"/>
  <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#haloHappy)"/>

  <!-- Decorative sparkles & sound waves -->
  <circle cx="28" cy="44" r="2" fill="#86efac" opacity="0.7"/>
  <circle cx="136" cy="54" r="1.6" fill="#a78bfa" opacity="0.75"/>
  <path d="M52 54 Q82 36 112 54" fill="none" stroke="#86efac" stroke-width="2" stroke-linecap="round" opacity="0.5"/>
  <path d="M62 66 Q82 54 102 66" fill="none" stroke="#7c6cf6" stroke-width="2" stroke-linecap="round" opacity="0.65"/>

  <!-- Ground shadow -->
  <ellipse cx="82" cy="252" rx="48" ry="11" fill="#07070d" opacity="0.6"/>

  <!-- Happy Capybara with Gaming Headset -->
  <g transform="translate(82, 174)">
    <!-- Body -->
    <ellipse cx="0" cy="42" rx="40" ry="38" fill="url(#furHappy)" stroke="#704d34" stroke-width="2"/>
    <ellipse cx="0" cy="47" rx="25" ry="24" fill="#d8b596" opacity="0.45"/>

    <!-- Perky ears -->
    <ellipse cx="-32" cy="-37" rx="11" ry="9" transform="rotate(-20 -32 -37)" fill="#966a48" stroke="#704d34" stroke-width="2"/>
    <ellipse cx="32" cy="-37" rx="11" ry="9" transform="rotate(20 32 -37)" fill="#966a48" stroke="#704d34" stroke-width="2"/>

    <!-- Headset headband -->
    <path d="M-43 -12 C-43 -54 43 -54 43 -12" fill="none" stroke="#7c6cf6" stroke-width="7" stroke-linecap="round"/>
    <path d="M-43 -12 C-43 -50 43 -50 43 -12" fill="none" stroke="#a78bfa" stroke-width="2" stroke-linecap="round" opacity="0.8"/>

    <!-- Head -->
    <rect x="-39" y="-42" width="78" height="66" rx="34" fill="url(#furHappy)" stroke="#704d34" stroke-width="2"/>

    <!-- Headset earcups -->
    <rect x="-47" y="-22" width="12" height="26" rx="6" fill="#272440" stroke="#86efac" stroke-width="1.8"/>
    <rect x="35" y="-22" width="12" height="26" rx="6" fill="#272440" stroke="#86efac" stroke-width="1.8"/>

    <!-- Snout -->
    <ellipse cx="0" cy="5" rx="25" ry="18" fill="url(#snoutHappy)"/>

    <!-- Happy sparkling eyes -->
    <circle cx="-17" cy="-13" r="6.8" fill="#18121e"/>
    <circle cx="17" cy="-13" r="6.8" fill="#18121e"/>
    <circle cx="-19" cy="-15.5" r="2.4" fill="#ffffff"/>
    <circle cx="15" cy="-15.5" r="2.4" fill="#ffffff"/>

    <!-- Rosy cheeks -->
    <ellipse cx="-26" cy="-1" rx="6" ry="3.5" fill="#fb7185" opacity="0.35"/>
    <ellipse cx="26" cy="-1" rx="6" ry="3.5" fill="#fb7185" opacity="0.35"/>

    <!-- Nose & warm smile -->
    <path d="M-6 -2 Q0 -5 6 -2 Q4 4 0 5 Q-4 4 -6 -2 Z" fill="#3f2718"/>
    <path d="M-9 10 Q0 18 9 10" fill="none" stroke="#3f2718" stroke-width="2.4" stroke-linecap="round"/>

    <!-- Paws & feet -->
    <ellipse cx="-25" cy="45" rx="10" ry="8" transform="rotate(15 -25 45)" fill="#a57855" stroke="#704d34" stroke-width="1.8"/>
    <ellipse cx="25" cy="45" rx="10" ry="8" transform="rotate(-15 25 45)" fill="#a57855" stroke="#704d34" stroke-width="1.8"/>
    <ellipse cx="-20" cy="76" rx="13" ry="7" fill="#7d563b" stroke="#5c3d28" stroke-width="1.5"/>
    <ellipse cx="20" cy="76" rx="13" ry="7" fill="#7d563b" stroke="#5c3d28" stroke-width="1.5"/>
  </g>

  <rect x="22" y="276" width="120" height="2" rx="1" fill="#86efac" opacity="0.55"/>
  <text x="82" y="296" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="11" font-weight="600" fill="#e2e8f0" letter-spacing="0.4">Balacopapo</text>
</svg>`;

async function writeSidebarBmp(svg, outPath, previewPngPath) {
  const pipeline = sharp(Buffer.from(svg, 'utf8')).resize(WIDTH, HEIGHT);
  const rawRgb = await pipeline.clone().removeAlpha().raw().toBuffer();
  const bmp = encodeBmp24(rawRgb, WIDTH, HEIGHT);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, bmp);
  if (previewPngPath) {
    fs.mkdirSync(path.dirname(previewPngPath), { recursive: true });
    await pipeline.clone().png().toFile(previewPngPath);
  }
  console.log(`Generated ${path.relative(repoRoot, outPath)} (${bmp.length} bytes, ${WIDTH}x${HEIGHT} 24-bit BMP)`);
}

async function main() {
  const previewArg = process.argv.find((arg) => arg.startsWith('--preview-dir='));
  const previewDir = previewArg ? previewArg.slice('--preview-dir='.length) : null;

  await writeSidebarBmp(
    installerSvg,
    path.join(buildDir, 'installerSidebar.bmp'),
    previewDir ? path.join(previewDir, 'installer-sidebar-preview.png') : null,
  );
  await writeSidebarBmp(
    uninstallerSvg,
    path.join(buildDir, 'uninstallerSidebar.bmp'),
    previewDir ? path.join(previewDir, 'sad-animal-uninstaller-preview.png') : null,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
