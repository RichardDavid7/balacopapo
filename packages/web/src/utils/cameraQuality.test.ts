import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyCameraFlickerConstraint,
  clearCameraOverdriveTimers,
  getCameraCaptureSpec,
  scheduleCameraFlickerReapply,
} from './screenShare';

afterEach(() => {
  vi.useRealTimers();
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

  it('reports appliedPowerLine: false when standard browser track lacks powerLineFrequency support', async () => {
    const applyConstraints = vi.fn().mockResolvedValue(undefined);
    const fakeTrack = {
      label: 'USB Camera',
      applyConstraints,
      getCapabilities: () => ({ width: { max: 1920 } }),
      getSettings: () => ({ width: 1920 }),
    } as unknown as MediaStreamTrack;

    const res = await applyCameraFlickerConstraint(fakeTrack, '60hz');
    expect(applyConstraints).toHaveBeenCalledWith({
      advanced: [{ powerLineFrequency: 60 }],
    });
    expect(res.nativeAvailable).toBe(false);
    expect(res.appliedPowerLine).toBe(false);
  });

  it('reports appliedPowerLine: true in browser only when capabilities or settings confirm powerLineFrequency support', async () => {
    const applyConstraints = vi.fn().mockResolvedValue(undefined);
    const capTrack = {
      label: 'USB Camera',
      applyConstraints,
      getCapabilities: () => ({ powerLineFrequency: [0, 50, 60] }),
    } as unknown as MediaStreamTrack;

    const capRes = await applyCameraFlickerConstraint(capTrack, '50hz');
    expect(capRes.nativeAvailable).toBe(false);
    expect(capRes.appliedPowerLine).toBe(true);

    const settingTrack = {
      label: 'USB Camera',
      applyConstraints,
      getSettings: () => ({ powerLineFrequency: 60 }),
    } as unknown as MediaStreamTrack;

    const settingRes = await applyCameraFlickerConstraint(settingTrack, '60hz');
    expect(settingRes.nativeAvailable).toBe(false);
    expect(settingRes.appliedPowerLine).toBe(true);

    const mismatchTrack = {
      label: 'USB Camera',
      applyConstraints,
      getCapabilities: () => ({ powerLineFrequency: [0, 50, 60] }),
      getSettings: () => ({ powerLineFrequency: 50 }),
    } as unknown as MediaStreamTrack;

    const mismatchRes = await applyCameraFlickerConstraint(mismatchTrack, '60hz');
    expect(mismatchRes.appliedPowerLine).toBe(false);
  });

  it('re-applies camera flicker across settle delays (0ms, 400ms, 1200ms) and stops on cancel or track end', async () => {
    vi.useFakeTimers();
    const applyCameraUvc = vi.fn().mockResolvedValue({
      ok: true,
      available: true,
      supported: true,
      matched: 1,
      appliedPowerLine: true,
      appliedLowLightComp: false,
      appliedAutoFocus: false,
      devices: ['HD Pro Webcam C920'],
    });
    (window as Window & { backspace?: unknown }).backspace = { applyCameraUvc };

    const track = {
      label: 'HD Pro Webcam C920 (046d:082d)',
      readyState: 'live' as MediaStreamTrackState,
    } as unknown as MediaStreamTrack;

    const cancel = scheduleCameraFlickerReapply(track, '60hz', {
      lowLightCompensation: false,
    });

    expect(applyCameraUvc).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(399);
    expect(applyCameraUvc).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(applyCameraUvc).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(800);
    expect(applyCameraUvc).toHaveBeenCalledTimes(3);
    cancel();

    // Cancellation prevents remaining settle re-applies
    applyCameraUvc.mockClear();
    const cancelEarly = scheduleCameraFlickerReapply(track, '50hz');
    expect(applyCameraUvc).toHaveBeenCalledTimes(1);
    cancelEarly();
    await vi.advanceTimersByTimeAsync(1500);
    expect(applyCameraUvc).toHaveBeenCalledTimes(1);

    // Track ending prevents subsequent settle re-applies
    applyCameraUvc.mockClear();
    const mutableTrack = {
      label: 'HD Pro Webcam C920 (046d:082d)',
      readyState: 'live' as MediaStreamTrackState,
    };
    const cancelEnded = scheduleCameraFlickerReapply(
      mutableTrack as unknown as MediaStreamTrack,
      'off',
    );
    expect(applyCameraUvc).toHaveBeenCalledTimes(1);
    mutableTrack.readyState = 'ended';
    await vi.advanceTimersByTimeAsync(1500);
    expect(applyCameraUvc).toHaveBeenCalledTimes(1);
    cancelEnded();
  });
});
