import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyCameraFlickerConstraint,
  clearCameraOverdriveTimers,
  getCameraCaptureSpec,
} from './screenShare';

afterEach(() => {
  clearCameraOverdriveTimers();
  delete (window as Window & { backspace?: unknown }).backspace;
});

describe('camera capture spec & native UVC hardware control', () => {
  it('preserves full 30/60 fps across 50Hz and 60Hz anti-flicker modes and supports 1080p60', () => {
    const spec50 = getCameraCaptureSpec('1080p30', '50hz');
    expect(spec50.resolution).toEqual({ width: 1920, height: 1080 });
    expect(spec50.encoding.maxFramerate).toBe(30);
    expect(spec50.encoding.maxBitrate).toBe(6_500_000);

    const spec1080p60 = getCameraCaptureSpec('1080p60', '60hz');
    expect(spec1080p60.resolution).toEqual({ width: 1920, height: 1080 });
    expect(spec1080p60.encoding.maxFramerate).toBe(60);
    expect(spec1080p60.encoding.maxBitrate).toBe(9_000_000);
  });

  it('prefers Electron native UVC hardware IPC over ignored browser constraints', async () => {
    const applyCameraUvc = vi.fn().mockResolvedValue({
      ok: true,
      available: true,
      supported: true,
      matched: 1,
      appliedPowerLine: true,
      appliedLowLightComp: true,
      appliedAutoFocus: false,
      devices: ['HD Pro Webcam C920'],
    });
    (window as Window & { backspace?: unknown }).backspace = { applyCameraUvc };

    const applyConstraints = vi.fn().mockResolvedValue(undefined);
    const fakeTrack = {
      label: 'HD Pro Webcam C920 (046d:082d)',
      applyConstraints,
    } as unknown as MediaStreamTrack;

    const res = await applyCameraFlickerConstraint(fakeTrack, '50hz', {
      lowLightCompensation: false,
    });

    expect(applyCameraUvc).toHaveBeenCalledWith({
      deviceLabel: 'HD Pro Webcam C920 (046d:082d)',
      flicker: '50hz',
      lowLightCompensation: false,
    });
    expect(res).toEqual({
      nativeAvailable: true,
      appliedPowerLine: true,
      appliedLowLightComp: true,
    });
    expect(applyConstraints).not.toHaveBeenCalled();
  });

  it('falls back to W3C applyConstraints when running in a standard browser', async () => {
    const applyConstraints = vi.fn().mockResolvedValue(undefined);
    const fakeTrack = {
      label: 'USB Camera',
      applyConstraints,
    } as unknown as MediaStreamTrack;

    const res = await applyCameraFlickerConstraint(fakeTrack, '60hz');
    expect(applyConstraints).toHaveBeenCalledWith({
      advanced: [{ powerLineFrequency: 60 }],
    });
    expect(res.nativeAvailable).toBe(false);
    expect(res.appliedPowerLine).toBe(true);
  });
});
