import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const desktopRoot = path.resolve(__dirname, '..');
const buildDir = path.join(desktopRoot, 'build');

function readBmpHeader(filePath: string) {
  const buf = fs.readFileSync(filePath);
  return {
    length: buf.length,
    signature: buf.toString('ascii', 0, 2),
    fileSize: buf.readUInt32LE(2),
    pixelOffset: buf.readUInt32LE(10),
    dibSize: buf.readUInt32LE(14),
    width: buf.readInt32LE(18),
    height: buf.readInt32LE(22),
    planes: buf.readUInt16LE(26),
    bitCount: buf.readUInt16LE(28),
    compression: buf.readUInt32LE(30),
  };
}

describe('Windows NSIS installer assets', () => {
  it('wires installerSidebar, uninstallerSidebar, and maintenance include in electron-builder.yml', () => {
    const yml = fs.readFileSync(path.join(desktopRoot, 'electron-builder.yml'), 'utf8');
    expect(yml).toContain('installerSidebar: ./build/installerSidebar.bmp');
    expect(yml).toContain('uninstallerSidebar: ./build/uninstallerSidebar.bmp');
    expect(yml).toContain('include: ./build/installer.nsh');
  });

  it.each(['installerSidebar.bmp', 'uninstallerSidebar.bmp'])(
    'ships valid 164x314 24-bit uncompressed BMP for %s',
    (filename) => {
      const fullPath = path.join(buildDir, filename);
      expect(fs.existsSync(fullPath)).toBe(true);
      const header = readBmpHeader(fullPath);
      expect(header).toEqual({
        length: 154542,
        signature: 'BM',
        fileSize: 154542,
        pixelOffset: 54,
        dibSize: 40,
        width: 164,
        height: 314,
        planes: 1,
        bitCount: 24,
        compression: 0,
      });
    },
  );

  it('defines NSIS maintenance page (Update / Repair / Uninstall) that skips silent auto-updates', () => {
    const nsh = fs.readFileSync(path.join(buildDir, 'installer.nsh'), 'utf8');
    expect(nsh).toContain('!macro customWelcomePage');
    expect(nsh).toContain('Function balaMaintenanceCreate');
    expect(nsh).toContain('Function balaMaintenanceLeave');
    expect(nsh).toContain('!macro customInstallMode');
    expect(nsh).toContain('${Silent}');
    expect(nsh).toContain('${isUpdated}');
    expect(nsh).toContain('${UNINSTALL_FILENAME}');
  });
});
