import { describe, expect, it } from 'vitest';
import {
  applyCameraUvc,
  buildCameraUvcApplyArgs,
  probeCameraUvc,
  resolveCameraUvcBinary,
} from './cameraUvc';

describe('cameraUvc', () => {
  it('resolves explicit env override when binary exists on supported platforms', () => {
    const found = resolveCameraUvcBinary({
      platform: 'win32',
      envPath: 'C:\\tools\\balacopapo-camera-uvc.exe',
      existsSync: (p) => p === 'C:\\tools\\balacopapo-camera-uvc.exe',
    });
    expect(found).toBe('C:\\tools\\balacopapo-camera-uvc.exe');
  });

  it('returns null on unsupported platforms like darwin', () => {
    const found = resolveCameraUvcBinary({
      platform: 'darwin',
      envPath: '/usr/local/bin/balacopapo-camera-uvc',
      existsSync: () => true,
    });
    expect(found).toBeNull();
  });

  it('builds sanitized CLI arguments and rejects empty action payloads', () => {
    expect(buildCameraUvcApplyArgs({})).toBeNull();
    expect(
      buildCameraUvcApplyArgs({
        deviceLabel: 'HD Pro Webcam C920 (046d:082d)\r\n',
        flicker: '60hz',
        lowLightCompensation: false,
        autoFocus: true,
      }),
    ).toEqual([
      '--apply',
      '--device',
      'HD Pro Webcam C920 (046d:082d)',
      '--flicker',
      '60hz',
      '--low-light-comp',
      'off',
      '--auto-focus',
      'on',
    ]);
  });

  it('gracefully reports unavailable when helper binary is missing', async () => {
    const probe = await probeCameraUvc(null);
    expect(probe.available).toBe(false);
    expect(probe.devices).toEqual([]);

    const res = await applyCameraUvc({ flicker: '50hz' }, null);
    expect(res.ok).toBe(false);
    expect(res.available).toBe(false);
  });

  it('supports auto and off flicker flags and omits whitespace-only device labels', () => {
    expect(
      buildCameraUvcApplyArgs({
        deviceLabel: '   \r\n  ',
        flicker: 'auto',
      }),
    ).toEqual(['--apply', '--flicker', 'auto']);

    expect(
      buildCameraUvcApplyArgs({
        deviceLabel: 'USB Camera',
        flicker: 'off',
      }),
    ).toEqual(['--apply', '--device', 'USB Camera', '--flicker', 'off']);
  });

  it('returns ok:false with available:true when binary exists but no actions are specified', async () => {
    const res = await applyCameraUvc({}, 'C:\\tools\\balacopapo-camera-uvc.exe');
    expect(res.ok).toBe(false);
    expect(res.available).toBe(true);
    expect(res.appliedPowerLine).toBe(false);
  });
});
