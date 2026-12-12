import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  downloadAndLaunchViGEmBusInstaller,
  isAllowedDriverDownloadUrl,
  VIGEMBUS_INSTALLER_FILENAME,
  VIGEMBUS_INSTALLER_URL,
} from './gamepadDriverSetup';

describe('gamepadDriverSetup', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'backspace-gp-driver-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('allows only official HTTPS GitHub release hosts', () => {
    expect(isAllowedDriverDownloadUrl(VIGEMBUS_INSTALLER_URL)).toBe(true);
    expect(isAllowedDriverDownloadUrl('https://release-assets.githubusercontent.com/file.exe')).toBe(true);
    expect(isAllowedDriverDownloadUrl('https://objects.githubusercontent.com/file.exe')).toBe(true);
    expect(isAllowedDriverDownloadUrl('http://github.com/nefarius/ViGEmBus/releases/download/v1.22.0/file.exe')).toBe(false);
    expect(isAllowedDriverDownloadUrl('https://evil.example/ViGEmBus.exe')).toBe(false);
  });

  it('rejects non-Windows platforms before touching network', async () => {
    const fetchFn = vi.fn();
    const openPathFn = vi.fn();
    const res = await downloadAndLaunchViGEmBusInstaller({
      platform: 'linux',
      tempDir: tmpDir,
      fetchFn: fetchFn as unknown as typeof fetch,
      openPathFn,
    });
    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe('unsupported_platform');
    expect(fetchFn).not.toHaveBeenCalled();
    expect(openPathFn).not.toHaveBeenCalled();
  });

  it('follows allowed GitHub redirect, verifies PE header + SHA-256, writes file, and launches installer', async () => {
    const fakePe = Buffer.concat([Buffer.from('MZ'), Buffer.from('fake-vigembus-installer-bytes')]);
    const expectedSha = crypto.createHash('sha256').update(fakePe).digest('hex');

    const fetchFn = vi.fn()
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: 'https://objects.githubusercontent.com/vigem/ViGEmBus.exe' },
        }),
      )
      .mockResolvedValueOnce(new Response(fakePe, { status: 200 }));
    const openPathFn = vi.fn().mockResolvedValue('');

    const res = await downloadAndLaunchViGEmBusInstaller({
      platform: 'win32',
      tempDir: tmpDir,
      expectedSha256: expectedSha,
      fetchFn: fetchFn as unknown as typeof fetch,
      openPathFn,
    });

    expect(res.ok).toBe(true);
    expect(res.launched).toBe(true);
    const expectedDest = path.join(tmpDir, 'balacopapo-drivers', VIGEMBUS_INSTALLER_FILENAME);
    expect(res.filePath).toBe(expectedDest);
    expect(fs.readFileSync(expectedDest).equals(fakePe)).toBe(true);
    expect(openPathFn).toHaveBeenCalledWith(expectedDest);
  });

  it('blocks redirects to untrusted hosts', async () => {
    const fetchFn = vi.fn().mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { location: 'https://malicious.example/fake.exe' },
      }),
    );
    const openPathFn = vi.fn();

    const res = await downloadAndLaunchViGEmBusInstaller({
      platform: 'win32',
      tempDir: tmpDir,
      fetchFn: fetchFn as unknown as typeof fetch,
      openPathFn,
    });

    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe('download_failed');
    expect(openPathFn).not.toHaveBeenCalled();
  });

  it('refuses to save or launch installer on SHA-256 mismatch', async () => {
    const tamperedPe = Buffer.concat([Buffer.from('MZ'), Buffer.from('tampered-bytes')]);
    const fetchFn = vi.fn().mockResolvedValueOnce(new Response(tamperedPe, { status: 200 }));
    const openPathFn = vi.fn();

    const res = await downloadAndLaunchViGEmBusInstaller({
      platform: 'win32',
      tempDir: tmpDir,
      expectedSha256: '0'.repeat(64),
      fetchFn: fetchFn as unknown as typeof fetch,
      openPathFn,
    });

    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe('integrity_mismatch');
    expect(openPathFn).not.toHaveBeenCalled();
    expect(fs.existsSync(path.join(tmpDir, 'balacopapo-drivers', VIGEMBUS_INSTALLER_FILENAME))).toBe(false);
  });
});
